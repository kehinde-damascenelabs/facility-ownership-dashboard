// Local storage (SQLite, built into Node). Three things are kept:
//   runs       every check, successful or not
//   snapshots  the latest complete copy of website listings and CRM records
//   decisions  every approve / reject / unresolved, never edited or deleted
// Review items are not stored: they are recomputed from the snapshot, and each
// is matched to its latest decision by key and fingerprint.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const iso = () => new Date().toISOString();

export function openStore(dbPath) {
  if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS runs (
      id INTEGER PRIMARY KEY, operator TEXT NOT NULL, trigger TEXT NOT NULL, target TEXT NOT NULL,
      started_at TEXT NOT NULL, finished_at TEXT, status TEXT NOT NULL, error TEXT, summary TEXT);
    CREATE TABLE IF NOT EXISTS snapshots (
      operator TEXT PRIMARY KEY, run_id INTEGER NOT NULL, taken_at TEXT NOT NULL, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS decisions (
      id INTEGER PRIMARY KEY, operator TEXT NOT NULL, item_key TEXT NOT NULL, fingerprint TEXT NOT NULL,
      decision TEXT NOT NULL, reason TEXT NOT NULL, decided_at TEXT NOT NULL, target TEXT NOT NULL,
      item TEXT NOT NULL, apply_status TEXT NOT NULL, apply_detail TEXT, applied_at TEXT);
    CREATE INDEX IF NOT EXISTS decisions_by_key ON decisions (operator, item_key, id);
  `);

  const parseRun = (row) => row && { ...row, summary: row.summary ? JSON.parse(row.summary) : null };
  const parseDecision = (row) => row && { ...row, item: JSON.parse(row.item), apply_detail: row.apply_detail ? JSON.parse(row.apply_detail) : null };

  return {
    // Folding the write-ahead log back into the main file on close keeps the
    // database a single file that can be copied or set aside safely.
    close() {
      try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch { /* another process has it open; its own close does this */ }
      db.close();
    },

    // A run that is still marked "running" long after it started was interrupted.
    startRun({ operator, trigger, target }) {
      const stale = new Date(Date.now() - 10 * 60 * 1000).toISOString();
      db.prepare("UPDATE runs SET status = 'failed', finished_at = ?, error = 'Interrupted before it finished.' WHERE status = 'running' AND started_at < ?").run(iso(), stale);
      if (db.prepare("SELECT 1 FROM runs WHERE status = 'running' AND operator = ?").get(operator)) return null;
      return Number(db.prepare("INSERT INTO runs (operator, trigger, target, started_at, status) VALUES (?, ?, ?, ?, 'running')").run(operator, trigger, target, iso()).lastInsertRowid);
    },

    // Success: the new snapshot and the run result are saved together or not at all.
    // unlessWrittenAfter: the newest decision that existed when the check began
    // reading. If a change reached the CRM after that (from the dashboard, while
    // a scheduled check was running), the copy just read may predate it, so the
    // check is refused instead of saving an out-of-date picture.
    completeRun(runId, operator, snapshot, summary, { unlessWrittenAfter = null } = {}) {
      db.exec('BEGIN IMMEDIATE');
      try {
        if (unlessWrittenAfter !== null && db.prepare("SELECT 1 FROM decisions WHERE operator = ? AND id > ? AND apply_status IN ('applied', 'failed')").get(operator, unlessWrittenAfter)) {
          throw new Error('A change was sent to the CRM while this check was reading it, so what was read may already be out of date. Nothing was saved. Run the check again.');
        }
        const takenAt = iso();
        db.prepare('INSERT INTO snapshots (operator, run_id, taken_at, data) VALUES (?, ?, ?, ?) ON CONFLICT(operator) DO UPDATE SET run_id = excluded.run_id, taken_at = excluded.taken_at, data = excluded.data')
          .run(operator, runId, takenAt, JSON.stringify(snapshot));
        db.prepare("UPDATE runs SET status = 'ok', finished_at = ?, summary = ? WHERE id = ?").run(takenAt, JSON.stringify(summary), runId);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },

    // Failure: only the run row changes. The previous snapshot stays in place.
    failRun(runId, message) {
      db.prepare("UPDATE runs SET status = 'failed', finished_at = ?, error = ? WHERE id = ?").run(iso(), String(message).slice(0, 500), runId);
    },

    setRunSummary(runId, summary) {
      db.prepare('UPDATE runs SET summary = ? WHERE id = ?').run(JSON.stringify(summary), runId);
    },

    latestRun: (operator) => parseRun(db.prepare('SELECT * FROM runs WHERE operator = ? ORDER BY id DESC LIMIT 1').get(operator)),
    latestGoodRun: (operator) => parseRun(db.prepare("SELECT * FROM runs WHERE operator = ? AND status = 'ok' ORDER BY id DESC LIMIT 1").get(operator)),
    previousGoodRun: (operator, beforeId) => parseRun(db.prepare("SELECT * FROM runs WHERE operator = ? AND status = 'ok' AND id < ? ORDER BY id DESC LIMIT 1").get(operator, beforeId)),
    recentRuns: (operator, limit = 10) => db.prepare('SELECT * FROM runs WHERE operator = ? ORDER BY id DESC LIMIT ?').all(operator, limit).map(parseRun),

    getSnapshot(operator) {
      const row = db.prepare('SELECT * FROM snapshots WHERE operator = ?').get(operator);
      return row ? { runId: row.run_id, takenAt: row.taken_at, ...JSON.parse(row.data) } : null;
    },

    // After a confirmed write, the records that were read back replace their
    // old copies, so the next view reflects the CRM without a full re-check.
    // Read, change and save happen in one transaction, so a check finishing in
    // another process cannot slip in between.
    patchSnapshot(operator, { accounts = [], contacts = [] }) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const row = db.prepare('SELECT data FROM snapshots WHERE operator = ?').get(operator);
        if (row) {
          const data = JSON.parse(row.data);
          for (const a of accounts) {
            const i = data.accounts.findIndex((x) => x.account_id === a.account_id);
            if (i >= 0) data.accounts[i] = a; else data.accounts.push(a);
          }
          for (const c of contacts) {
            const i = data.contacts.findIndex((x) => x.contact_id === c.contact_id);
            if (i >= 0) data.contacts[i] = c; else data.contacts.push(c);
          }
          db.prepare('UPDATE snapshots SET data = ? WHERE operator = ?').run(JSON.stringify(data), operator);
        }
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },

    lastDecisionId: (operator) => Number(db.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM decisions WHERE operator = ?').get(operator).id),

    addDecision({ operator, item, decision, reason, target, apply }) {
      const at = iso();
      return Number(db.prepare(`INSERT INTO decisions (operator, item_key, fingerprint, decision, reason, decided_at, target, item, apply_status, apply_detail, applied_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(operator, item.key, item.fingerprint, decision, reason, at, target, JSON.stringify(item), apply.status, JSON.stringify(apply), apply.status === 'applied' ? at : null).lastInsertRowid);
    },

    decisions: (operator) => db.prepare('SELECT * FROM decisions WHERE operator = ? ORDER BY id').all(operator).map(parseDecision),
  };
}
