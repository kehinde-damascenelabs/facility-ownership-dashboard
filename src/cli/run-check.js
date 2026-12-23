// The scheduled entry point. It runs the same check as the dashboard's
// Run Check button and exits with 0 on success or 1 on failure, so a
// scheduler can tell the two apart.
import { loadConfig } from '../config.js';
import { createApp } from '../app.js';

const config = loadConfig();
// Port 0 lets this run beside an open dashboard without a port clash.
const app = await createApp(config, { simPort: 0 });
const result = await app.runCheckNow('schedule');
const stamp = new Date().toISOString();
if (result.status === 'ok') {
  const s = result.summary;
  console.log(`${stamp} OK (${app.mode.label}): ${s.listings} listings, ${s.facilityAccounts} facility accounts, ${s.items} items, ${s.open} need a decision (${s.newlyOpen} new), ${s.unresolved} unresolved.`);
} else {
  console.error(`${stamp} ${result.status.toUpperCase()} (${app.mode.label}): ${String(result.error).replace(/[.\s]*$/, '.')} Findings are unchanged.`);
}
await app.close();
process.exit(result.status === 'ok' ? 0 : 1);
