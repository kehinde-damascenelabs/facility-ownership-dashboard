// The dashboard shows one review at a time: the saved one, or a rehearsal.
//
// A rehearsal has its own copy of everything a review keeps, in its own folder:
// a simulated CRM put back to the seeded copy, and an empty decision database.
// The saved review is a different set of files. Preparing a rehearsal only
// reads it, and nothing done in a rehearsal reaches it. The dashboard always
// starts on the saved review.
import fs from 'node:fs';
import path from 'node:path';
import { createApp, UserError } from './app.js';
import { CrmSimulator } from './crm/simulator.js';

export function createReviews(saved, { fetchText } = {}) {
  const folder = path.join(saved.config.dataDir, 'rehearsals');
  let rehearsal = null;
  let made = 0;

  // One switch at a time.
  let queue = Promise.resolve();
  const exclusive = (work) => {
    const result = queue.then(work);
    queue = result.catch(() => {});
    return result;
  };

  const current = () => rehearsal?.app ?? saved;
  const currentId = () => rehearsal?.id ?? 'saved';
  const available = () => saved.config.target === 'simulator' && saved.sim.isSeeded;

  // A page says which review it is showing. A click made on one review is never
  // recorded in another, for example from a tab left open across a switch.
  const on = (id = 'saved') => {
    if (id !== currentId()) throw new UserError(409, 'The dashboard has moved to a different review since this page was drawn. Nothing was recorded. Look again and repeat it.');
    return current();
  };

  // Folders of earlier rehearsals. One still open elsewhere is left for later.
  const tidy = (keep) => {
    if (!fs.existsSync(folder)) return;
    for (const name of fs.readdirSync(folder)) {
      if (name === keep) continue;
      try { fs.rmSync(path.join(folder, name), { recursive: true, force: true }); } catch { /* removed at a later reset */ }
    }
  };

  async function prepare() {
    if (saved.config.target !== 'simulator') throw new UserError(400, 'Reset review only works with the simulated CRM.');
    if (!saved.sim.isSeeded) throw new UserError(400, 'The simulated CRM is empty. Run "npm run sim:seed" first.');
    const id = `rehearsal-${Date.now()}-${made += 1}`;
    const dir = path.join(folder, id);
    const config = { ...saved.config, dataDir: dir, dbPath: path.join(dir, 'review.db'), simStorePath: path.join(dir, 'crm-simulator.json') };
    const sim = new CrmSimulator({ storePath: config.simStorePath, label: 'rehearsal copy' });
    sim.seed(saved.sim.baseline, saved.sim.seededAt);
    const app = await createApp(config, { simPort: 0, simulator: sim, fetchText });
    // The findings are worked out from the website as the saved review last read
    // it and from the CRM as it was before any decision.
    const seen = saved.store.getSnapshot(saved.operator.key);
    const readSite = seen && (async () => ({ listings: seen.listings, siteContext: seen.siteContext, checks: seen.siteChecks }));
    const result = await app.runCheckNow('reset', { readSite });
    if (result.status !== 'ok') {
      await app.close();
      throw new UserError(502, `The rehearsal could not be prepared: ${result.error} Nothing was changed.`);
    }
    return { id, app };
  }

  return {
    getState: () => ({ ...current().getState(), review: { id: currentId(), rehearsal: !!rehearsal, canReset: available() } }),
    runCheckNow: (trigger, review) => on(review).runCheckNow(trigger),
    decide: (input) => on(input?.review).decide(input),
    previewReview: async (input) => on(input?.review).previewReview(input),
    submitReview: async (input) => on(input?.review).submitReview(input),

    // Starts a new rehearsal. The one before it, if any, is thrown away.
    reset: () => exclusive(async () => {
      const next = await prepare();
      const old = rehearsal;
      rehearsal = next;
      await old?.app.close();
      tidy(next.id);
    }),

    returnToSaved: () => exclusive(async () => {
      const old = rehearsal;
      rehearsal = null;
      await old?.app.close();
    }),

    // Closes the rehearsal. The saved review belongs to whoever opened it.
    close: () => exclusive(async () => {
      const old = rehearsal;
      rehearsal = null;
      await old?.app.close();
    }),
  };
}
