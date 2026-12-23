'use strict';
// Command-line entry used by the daily schedule.
const { loadConfig, dbPath } = require('./config');
const { openDb } = require('./db');
const { runCheck, sources } = require('./pipeline');

(async () => {
  const db = openDb(dbPath());
  // A scheduled run with bad settings must still show up as a failed run on the dashboard.
  let source;
  try {
    source = sources(loadConfig());
  } catch (error) {
    const id = db.startRun();
    if (id !== null) db.failRun(id, `Failed while reading settings: ${error.message}`);
    db.close();
    throw error;
  }
  const result = await runCheck(db, source, step => console.log(`… ${step}`));
  db.close();
  console.log(JSON.stringify(result));
  process.exitCode = result.status === 'success' ? 0 : 1;
})().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
