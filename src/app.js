// Wires the parts together. The dashboard, the scheduled check and the tests
// all build the app through this one function, so they run the same code.
import { createCrmClient } from './crm/client.js';
import { CrmSimulator, SIMULATOR_TOKEN } from './crm/simulator.js';
import { describeMode } from './config.js';
import { openStore } from './review/store.js';
import { buildState } from './review/state.js';
import { applyAction, LOCAL_ACTIONS } from './review/apply.js';
import { runCheck } from './pipeline.js';
import { scrapeBellhaven } from './site/bellhaven.js';

const SCRAPERS = { bellhaven: scrapeBellhaven };

export class UserError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export async function createApp(config, { simPort = config.simPort, simulator = null, fetchText, crm: crmOverride = null } = {}) {
  const operator = config.operator;
  const store = openStore(config.dbPath);
  const mode = describeMode(config);
  let sim = null;
  let crm = crmOverride;

  if (config.target === 'simulator') {
    sim = simulator ?? new CrmSimulator({ storePath: config.simStorePath });
    const port = await sim.listen(simPort);
    // Writes are allowed here because this address is always this computer.
    crm = createCrmClient({ baseUrl: `http://127.0.0.1:${port}/api/v1`, token: SIMULATOR_TOKEN, allowWrites: true, label: 'simulated CRM' });
    sim.browserUrl = `http://127.0.0.1:${port}/`;
  } else if (!crm) {
    crm = createCrmClient({ baseUrl: config.liveCrm.baseUrl, token: config.liveCrm.token, allowWrites: config.liveWritesEnabled, label: 'live CRM' });
  }

  // One thing at a time: a check and a decision never interleave.
  let queue = Promise.resolve();
  const exclusive = (work) => {
    const result = queue.then(work);
    queue = result.catch(() => {});
    return result;
  };

  const readState = () => buildState({ operator, snapshot: store.getSnapshot(operator.key), decisions: store.decisions(operator.key), target: config.target });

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

  // The same function runs for the Run Check button and for the schedule.
  const runCheckNow = (trigger) => exclusive(async () => {
    if (sim && !sim.isSeeded) return { status: 'failed', error: 'The simulated CRM is empty. Run "npm run sim:seed" once to copy the CRM into it (read-only).' };
    const readSite = () => SCRAPERS[operator.scraper]({ baseUrl: config.siteUrl, ...(fetchText ? { fetchText } : {}) });
    return runCheck({ operator, readSite, crm, store, trigger, target: config.target });
  });

  const decide = ({ key, fingerprint, decision, reason }) => exclusive(async () => {
    const item = readState().items.find((i) => i.key === key);
    if (!item) throw new UserError(404, 'That item no longer exists. Refresh the page.');
    if (item.fingerprint !== fingerprint) throw new UserError(409, 'The evidence for this item changed since it was shown. Refresh and review it again.');
    if (!['approve', 'reject', 'unresolved'].includes(decision)) throw new UserError(400, 'Unknown decision.');
    const why = String(reason ?? '').trim().slice(0, 2000);
    if (item.status === 'waiting') throw new UserError(400, 'This item is waiting on another decision and cannot be decided yet.');
    if (decision !== 'approve' && !why) throw new UserError(400, 'A reason is required to reject an item or mark it unresolved.');
    if (decision === 'approve' && item.stance === 'none') {
      if (item.action.type === 'none') throw new UserError(400, 'Nothing is proposed here, so there is nothing to approve. Reject it or mark it unresolved.');
      if (!why) throw new UserError(400, 'The tool does not recommend this on its own evidence, so approving it needs your reason.');
    }

    // An approval is carried out in the same step as the click, against the
    // CRM this app points at right now, or not at all. Nothing ever sends a
    // saved approval later.
    let apply = { status: 'none', steps: [] };
    if (decision === 'approve') {
      if (LOCAL_ACTIONS.has(item.action.type)) apply = { status: 'local', steps: ['Recorded locally. No CRM change is involved.'] };
      else if (!crm.allowWrites) apply = { status: 'not_sent', steps: ['Writes to the live CRM are switched off. Nothing was sent.'] };
      else apply = await applyAction(item.action, crm);
    }
    const { records, ...log } = apply;
    const { status, decision: _d, previous, reopened, ...shown } = item;
    store.addDecision({ operator: operator.key, item: shown, decision, reason: why, target: config.target, apply: log });
    if (records) store.patchSnapshot(operator.key, records);
    return { apply: log };
  });

  async function close() {
    await queue;
    if (sim) await sim.close();
    store.close();
  }

  return { config, operator, store, crm, sim, mode, getState, runCheckNow, decide, close };
}
