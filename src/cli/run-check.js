// The scheduled entry point. It runs the same check as the dashboard's
// Run Check button and ends with exit code 0 on success or 1 on failure, so a
// scheduler can tell the two apart.
//
// The exit code is set and the program is left to finish by itself. Forcing it
// to stop while the database and the network are still closing can crash Node
// on Windows after the result has already been printed.
import { loadConfig, settingsAreUsable } from '../config.js';
import { createApp } from '../app.js';

async function main() {
  const stamp = new Date().toISOString();
  let config;
  try {
    config = loadConfig();
  } catch (error) {
    console.error(`${stamp} FAILED: Setup problem: ${error.message}`);
    return 1;
  }
  if (!settingsAreUsable(config)) {
    console.error(`${stamp} FAILED: the settings above must be fixed first. Findings are unchanged.`);
    return 1;
  }
  // Port 0 lets this run beside an open dashboard without a port clash.
  const app = await createApp(config, { simPort: 0 });
  try {
    const result = await app.runCheckNow('schedule');
    if (result.status === 'ok') {
      const s = result.summary;
      console.log(`${stamp} OK (${app.mode.label}): ${s.listings} listings, ${s.facilityAccounts} facility accounts, ${s.items} items, ${s.open} need a decision (${s.newlyOpen} new), ${s.unresolved} unresolved.`);
      return 0;
    }
    console.error(`${stamp} ${result.status.toUpperCase()} (${app.mode.label}): ${String(result.error).replace(/[.\s]*$/, '.')} Findings are unchanged.`);
    return 1;
  } finally {
    await app.close();
  }
}

try {
  process.exitCode = await main();
} catch (error) {
  console.error(`${new Date().toISOString()} FAILED: ${error.message}`);
  process.exitCode = 1;
}
