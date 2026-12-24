// Fills the simulated CRM.
//   npm run sim:seed    copies accounts and contacts from the real CRM. Read-only: GET requests only.
//   npm run sim:reset   puts the simulated CRM back to that copy and sets the
//                       decision database aside (renamed, not deleted) for a clean rehearsal.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { loadConfig, settingsAreUsable } from '../config.js';
import { createCrmClient } from '../crm/client.js';
import { CrmSimulator } from '../crm/simulator.js';

const portInUse = (port) => new Promise((resolve) => {
  const probe = net.createConnection({ port, host: '127.0.0.1' });
  probe.once('connect', () => { probe.destroy(); resolve(true); });
  probe.once('error', () => resolve(false));
});

// Sets the decision database aside without losing anything. SQLite keeps the
// most recent writes in a second file beside the database (the write-ahead
// log). They are folded into the main file first; if a side file is still
// there afterwards it is moved along with the database, never deleted.
function setAside(dbPath, dataDir) {
  const db = new DatabaseSync(dbPath);
  try {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  } finally {
    db.close();
  }
  const aside = path.join(dataDir, `review.${new Date().toISOString().replace(/[:.]/g, '-')}.bak.db`);
  fs.renameSync(dbPath, aside);
  for (const suffix of ['-wal', '-shm']) if (fs.existsSync(dbPath + suffix)) fs.renameSync(dbPath + suffix, aside + suffix);
  return aside;
}

async function main() {
  const config = loadConfig({ ...process.env, CRM_TARGET: 'simulator' });
  const reset = process.argv.includes('--reset');
  if (!settingsAreUsable(config, { site: false, liveCrm: !reset })) return 1;

  if (await portInUse(config.simPort)) {
    console.error('The dashboard appears to be running. Stop it first, then run this again.');
    return 1;
  }

  const sim = new CrmSimulator({ storePath: config.simStorePath });
  if (reset) {
    if (!sim.isSeeded) {
      console.error('The simulated CRM has not been seeded yet. Run "npm run sim:seed" first.');
      return 1;
    }
    // Decisions first: if the file is in use and cannot be moved, this stops
    // here with the simulated CRM untouched, not half reset.
    const aside = fs.existsSync(config.dbPath) ? setAside(config.dbPath, config.dataDir) : null;
    sim.reset();
    if (aside) console.log(`Decisions set aside as ${path.relative(process.cwd(), aside)}.`);
    console.log(`Simulated CRM reset to its seeded copy (${sim.accounts.size} accounts, ${sim.contacts.size} contacts).`);
    return 0;
  }

  // allowWrites is false: this client cannot send anything but GET.
  const live = createCrmClient({ baseUrl: config.liveCrm.baseUrl, token: config.liveCrm.token, allowWrites: false, label: 'live CRM' });
  const [accounts, contacts] = await Promise.all([live.listAccounts(), live.listContacts()]);
  if (!accounts.length) throw new Error('The CRM returned no accounts, so the simulated CRM was left as it was.');
  sim.seed({ accounts, contacts });
  console.log(`Simulated CRM seeded from the live CRM (read-only): ${accounts.length} accounts, ${contacts.length} contacts.`);
  return 0;
}

try {
  process.exitCode = await main();
} catch (error) {
  // The message names the request path and a short reason, never the address.
  console.error(`Could not finish: ${error.message}`);
  process.exitCode = 1;
}
