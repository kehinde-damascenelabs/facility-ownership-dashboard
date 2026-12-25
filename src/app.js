// Wires the parts together. The dashboard, the scheduled check and the tests
// all build the app through this one function, so they run the same code.
import { createCrmClient } from './crm/client.js';
import { CrmSimulator } from './crm/simulator.js';
import { describeMode } from './config.js';
import { openStore } from './review/store.js';
import { buildState } from './review/state.js';
import { applyAction, LOCAL_ACTIONS } from './review/apply.js';
import { plan, preview, blockedBy, realise, unsent } from './review/submit.js';
import { UserError } from './errors.js';
import { runCheck } from './pipeline.js';
import { scrapeBellhaven } from './site/bellhaven.js';

const SCRAPERS = { bellhaven: scrapeBellhaven };

export { UserError };

const sameNewAccount = (a, b) => a?.type === 'create_account' && b.type === 'create_account' && JSON.stringify(a.account) === JSON.stringify(b.account);

// crmFetch is for tests only: it stands in for the network under the live CRM client.
export async function createApp(config, { simPort = config.simPort, simulator = null, fetchText, crm: crmOverride = null, crmFetch } = {}) {
  const operator = config.operator;
  const store = openStore(config.dbPath);
  const mode = describeMode(config);
  let sim = null;
  let crm = crmOverride;

  if (config.target === 'simulator') {
    sim = simulator ?? new CrmSimulator({ storePath: config.simStorePath });
    let port;
    try {
      port = await sim.listen(simPort);
    } catch (error) {
      store.close();
      if (error.code === 'EADDRINUSE') throw new UserError(500, `Port ${simPort} (SIM_PORT) is already in use. The dashboard may already be running. Close it, or set SIM_PORT to a free port.`);
      throw error;
    }
    // Writes are allowed here because this address is always this computer.
    // The token is made up when the simulator starts and never leaves this process.
    crm = createCrmClient({ baseUrl: `http://127.0.0.1:${port}/api/v1`, token: sim.token, allowWrites: true, label: 'simulated CRM' });
    sim.browserUrl = `http://127.0.0.1:${port}/`;
  } else if (!crm) {
    // The one place the live-write switch takes effect.
    crm = createCrmClient({ baseUrl: config.liveCrm.baseUrl, token: config.liveCrm.token, allowWrites: config.liveWritesEnabled, label: 'live CRM', ...(crmFetch ? { fetchImpl: crmFetch } : {}) });
  }

  // One thing at a time: a check and a decision never interleave.
  let queue = Promise.resolve();
  const exclusive = (work) => {
    const result = queue.then(work);
    queue = result.catch(() => {});
    return result;
  };

  // Works out several versions of one review from a single read of the store.
  const stateReader = () => {
    const snapshot = store.getSnapshot(operator.key);
    const decisions = store.decisions(operator.key);
    const memo = {};
    return (pending) => buildState({ operator, snapshot, decisions, target: config.target, pending, memo });
  };
  const readState = () => stateReader()();

  function getState() {
    return {
      operator: { key: operator.key, name: operator.name },
      operators: config.operators,
      mode,
      simulator: sim ? { seeded: sim.isSeeded, seededAt: sim.seededAt, browserUrl: sim.browserUrl } : null,
      latestRun: store.latestRun(operator.key),
      lastGoodRun: store.latestGoodRun(operator.key),
      runs: store.recentRuns(operator.key, 8),
      ...readState(),
    };
  }

  // The same function runs for the Run Check button and for the schedule. A
  // rehearsal passes readSite to start from the website as already read.
  const runCheckNow = (trigger, { readSite = null } = {}) => exclusive(async () => {
    if (sim && !sim.isSeeded) return { status: 'failed', error: 'The simulated CRM is empty. Run "npm run sim:seed" once to copy the CRM into it (read-only).' };
    const scrape = () => SCRAPERS[operator.scraper]({ baseUrl: config.siteUrl, ...(fetchText ? { fetchText } : {}) });
    return runCheck({ operator, readSite: readSite || scrape, crm, store, trigger, target: config.target });
  });

  // Carries out one decision and saves it with its result. blocked is the reason
  // it must not be attempted, when an earlier step of its submission failed.
  // gone means an earlier step already left nothing to do.
  async function carryOut(item, decision, why, { submission, blocked = null, gone = false }) {
    // An approval is carried out in the same step as the click, against the
    // CRM this app points at right now, or not at all. Nothing ever sends a
    // saved approval later.
    let apply = { status: 'none', steps: [] };
    if (blocked) apply = { status: 'not_attempted', steps: [`Not attempted. ${blocked}`], error: blocked };
    else if (gone) apply = { status: 'not_needed', steps: ['No longer needed. The CRM already agrees after the earlier steps, so nothing was sent.'] };
    else if (decision === 'approve') {
      if (LOCAL_ACTIONS.has(item.action.type)) apply = { status: 'local', steps: ['Recorded locally. No CRM change is involved.'] };
      else if (!crm.allowWrites) apply = { status: 'not_sent', steps: ['Writes to the live CRM are switched off. Nothing was sent.'] };
      else {
        // Records that earlier attempts of this same approval created, so a
        // create is never sent a second time. "Same approval" means the same
        // item with the same proposal, or the same new account when only the
        // administrator to add to it differs: a record made for an older, different
        // proposal is found by its name and address instead, or not at all.
        const priorCreated = store.decisions(operator.key)
          .filter((d) => d.item_key === item.key && d.target === config.target && (d.fingerprint === item.fingerprint || sameNewAccount(d.item.action, item.action)))
          .flatMap((d) => d.apply_detail?.created ?? []);
        apply = await applyAction(item.action, crm, { priorCreated });
      }
    }
    const { records, ...log } = apply;
    const { status, decision: _d, previous, reopened, when, change, reviewKey, reviewName, reviewPlace, after, metBy, brings, ...shown } = item;
    store.addDecision({ operator: operator.key, item: shown, decision, reason: why, target: config.target, apply: { ...log, submission } });
    if (records) store.patchSnapshot(operator.key, records);
    return log;
  }

  // What unsaved answers would open up for a facility. Reads only.
  const previewReview = async (input) => preview(stateReader(), input);

  // Everything chosen for one facility, checked together and then carried out
  // one step at a time. A step that fails does not stop the ones that do not
  // rely on it. A step that relies on another is looked up again once that one is
  // confirmed, and is carried out only if it is still what was approved.
  const submitReview = (input) => exclusive(async () => {
    const id = String(input?.id ?? '');
    if (!/^[\w-]{8,64}$/.test(id)) throw new UserError(400, 'A submission needs its own ID.');
    // The same submission sent twice, for example after a lost answer, is not carried out twice.
    // If it was interrupted, the choices that were not reached are still open, and the answer says how many.
    const earlier = store.decisions(operator.key).filter((d) => d.apply_detail?.submission?.id === id);
    if (earlier.length) return { submission: { id, repeated: true, missing: Math.max(0, (earlier[0].apply_detail.submission.steps ?? 0) - earlier.length) } };
    const { facility, name, keep, answered, note, steps, left } = plan(stateReader(), input);
    const at = new Date().toISOString();
    const done = [];
    const asChosen = answered === null ? {} : { keep: new Map([[facility, keep]]) };
    for (const step of steps) {
      const submission = { id, at, facility, name, choice: step.choice, keep, left, steps: steps.length };
      let turn = { item: step.item, blocked: blockedBy(step, done) };
      if (step.item.after) {
        const first = done.find((d) => d.item.key === step.item.after);
        turn = turn.blocked ? { ...turn, item: unsent(step.item) }
          : realise(step, first.account, stateReader()(asChosen));
      } else if (step.choice === 'keep' && done.some((d) => d.status === 'applied')) {
        // Leaving something as it is was decided knowing what else was chosen, so it is
        // saved as it stands after those changes. Otherwise they would reopen it at once.
        const now = stateReader()(asChosen).items.find((i) => i.key === step.item.key);
        if (now && JSON.stringify(now.action) === JSON.stringify(step.item.action)) turn = { ...turn, item: now };
      }
      const log = await carryOut(turn.item, step.decision, note, { submission, blocked: turn.blocked, gone: turn.gone });
      done.push({ item: step.item, status: log.status, billing: !!log.billing, stale: !!log.stale, created: log.created, account: log.account });
    }
    return { submission: { id, repeated: false, missing: 0 } };
  });

  async function close() {
    await queue;
    if (sim) await sim.close();
    store.close();
  }

  return { config, operator, store, crm, sim, mode, getState, runCheckNow, previewReview, submitReview, close };
}
