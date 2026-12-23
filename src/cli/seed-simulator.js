// Fills the simulated CRM.
//   npm run sim:seed    copies accounts and contacts from the real CRM. Read-only: GET requests only.
//   npm run sim:reset   puts the simulated CRM back to that copy and sets the
//                       decision database aside (renamed, not deleted) for a clean rehearsal.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { loadConfig } from '../config.js';
import { createCrmClient } from '../crm/client.js';
import { CrmSimulator } from '../crm/simulator.js';

const config = loadConfig({ ...process.env, CRM_TARGET: 'simulator' });
const reset = process.argv.includes('--reset');

const portInUse = await new Promise((resolve) => {
  const probe = net.createConnection({ port: config.simPort, host: '127.0.0.1' });
  probe.once('connect', () => { probe.destroy(); resolve(true); });
  probe.once('error', () => resolve(false));
});
if (portInUse) {
  console.error('The dashboard appears to be running. Stop it first, then run this again.');
  process.exit(1);
}

const sim = new CrmSimulator({ storePath: config.simStorePath });
if (reset) {
  if (!sim.isSeeded) {
    console.error('The simulated CRM has not been seeded yet. Run "npm run sim:seed" first.');
    process.exit(1);
  }
  sim.reset();
  if (fs.existsSync(config.dbPath)) {
    const aside = path.join(config.dataDir, `review.${new Date().toISOString().replace(/[:.]/g, '-')}.bak.db`);
    fs.renameSync(config.dbPath, aside);
    for (const suffix of ['-wal', '-shm']) if (fs.existsSync(config.dbPath + suffix)) fs.rmSync(config.dbPath + suffix);
    console.log(`Decisions set aside as ${path.relative(process.cwd(), aside)}.`);
  }
  console.log(`Simulated CRM reset to its seeded copy (${sim.accounts.size} accounts, ${sim.contacts.size} contacts).`);
} else {
  // allowWrites is false: this client cannot send anything but GET.
  const live = createCrmClient({ baseUrl: config.liveCrm.baseUrl, token: config.liveCrm.token, allowWrites: false, label: 'live CRM' });
  const [accounts, contacts] = await Promise.all([live.listAccounts(), live.listContacts()]);
  sim.seed({ accounts, contacts });
  console.log(`Simulated CRM seeded from the live CRM (read-only): ${accounts.length} accounts, ${contacts.length} contacts.`);
}
