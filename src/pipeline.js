// Run Check: the one pipeline behind both the dashboard button and the
// scheduled run.
//
//   read the website  ->  read the CRM  ->  check both reads are complete
//   ->  work out the review items  ->  save
//
// Nothing is saved until every step has succeeded. If the website or the CRM
// cannot be read completely, the run is recorded as failed and the previous
// snapshot, and therefore every finding and decision, stays exactly as it was.
import { evaluate } from './match/findings.js';
import { buildState } from './review/state.js';

export async function runCheck({ operator, readSite, crm, store, trigger, target }) {
  const runId = store.startRun({ operator: operator.key, trigger, target });
  if (runId === null) return { status: 'busy', error: 'A check is already running.' };
  try {
    const decisionsAtStart = store.lastDecisionId(operator.key);
    // Say which source failed, so a failed run can be acted on.
    const from = (source) => (error) => { throw new Error(`${source}: ${error.message}`); };
    const [site, accounts, contacts] = await Promise.all([
      readSite().catch(from('Website')), crm.listAccounts().catch(from('CRM')), crm.listContacts().catch(from('CRM')),
    ]);
    if (!site.listings.length) throw new Error('The website returned no communities.');
    if (!accounts.length) throw new Error('The CRM returned no accounts.');
    const orphans = contacts.filter((c) => !accounts.some((a) => a.account_id === c.account_id));
    if (orphans.length) throw new Error(`${orphans.length} contacts point to accounts that were not in the CRM read; the read is inconsistent.`);

    const snapshot = { listings: site.listings, siteContext: site.siteContext, siteChecks: site.checks, accounts, contacts };
    // Fails here, before anything is saved, if the operator's parent account cannot be identified.
    evaluate({ operator, ...snapshot });

    const before = store.getSnapshot(operator.key);
    const previous = before ? buildState({ operator, snapshot: before, decisions: store.decisions(operator.key), target }) : { items: [], audit: [] };
    const previousOpen = openKeys(previous);
    const previousAudit = new Set(previous.audit.map((f) => f.key));
    store.completeRun(runId, operator.key, snapshot, {}, { unlessWrittenAfter: decisionsAtStart });
    const state = buildState({ operator, snapshot: store.getSnapshot(operator.key), decisions: store.decisions(operator.key), target });
    const nowOpen = openKeys(state);
    const summary = {
      listings: site.listings.length, site: site.checks, facilityAccounts: state.counts.facilityAccounts, contacts: contacts.length,
      items: state.counts.items, open: state.counts.open, unresolved: state.counts.unresolved, waiting: state.counts.waiting,
      // Items that need a decision now and did not before this run.
      newlyOpen: [...nowOpen].filter((k) => !previousOpen.has(k)).length,
      // CRM data quality findings, which are to be verified and not decided.
      audit: state.audit.length,
      newAudit: state.audit.filter((f) => !previousAudit.has(f.key)).length,
      firstRun: !before,
    };
    store.setRunSummary(runId, summary);
    return { status: 'ok', runId, summary };
  } catch (error) {
    store.failRun(runId, error.message);
    return { status: 'failed', runId, error: error.message };
  }
}

const openKeys = (state) => new Set(state.items.filter((i) => ['open', 'apply_failed'].includes(i.status)).map((i) => `${i.key}#${i.fingerprint}`));
