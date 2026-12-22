'use strict';
// Command-line entry used by the daily schedule.
const { loadConfig, dbPath } = require('./config');
const { openDb } = require('./db');
const { runCheck, sources } = require('./pipeline');

(async () => {
  const db = openDb(dbPath());
  const result = await runCheck(db, sources(loadConfig()), step => console.log(`… ${step}`));
  db.close();
  console.log(JSON.stringify(result));
  process.exitCode = result.status === 'success' ? 0 : 1;
})().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
