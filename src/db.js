'use strict';
// Local storage: run history, the last successful snapshot, and proposals with their decisions.
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS runs (
  id INTEGER PRIMARY KEY, started_at TEXT NOT NULL, finished_at TEXT, status TEXT NOT NULL, message TEXT, summary TEXT
);
CREATE TABLE IF NOT EXISTS snapshot (id INTEGER PRIMARY KEY CHECK (id = 1), run_id INTEGER NOT NULL, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS proposals (
  fingerprint TEXT PRIMARY KEY, identity TEXT NOT NULL, data TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','approved','rejected','superseded')),
  reopened INTEGER NOT NULL DEFAULT 0, choice TEXT, note TEXT, decided_at TEXT, current INTEGER NOT NULL DEFAULT 1
);`;

// A run left "running" for this long was interrupted.
const STALE_RUN_MS = 5 * 60 * 1000;

function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);
  // Databases created before "current" was tracked.
  if (!db.prepare('PRAGMA table_info(proposals)').all().some(c => c.name === 'current')) {
    db.exec('ALTER TABLE proposals ADD COLUMN current INTEGER NOT NULL DEFAULT 1');
  }

  function transaction(work) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  /** Returns the new run id, or null when another run (button or schedule) is already going. */
  const startRun = (now = new Date()) => transaction(() => {
    const active = db.prepare("SELECT id, started_at FROM runs WHERE status = 'running'").all();
    for (const run of active) {
      if (now - new Date(run.started_at) < STALE_RUN_MS) return null;
      db.prepare("UPDATE runs SET status = 'failed', message = 'Interrupted', finished_at = ? WHERE id = ?").run(now.toISOString(), run.id);
    }
    return Number(db.prepare("INSERT INTO runs (started_at, status) VALUES (?, 'running')").run(now.toISOString()).lastInsertRowid);
  });

  const failRun = (id, message) => db.prepare("UPDATE runs SET status = 'failed', message = ?, finished_at = ? WHERE id = ?")
    .run(message, new Date().toISOString(), id);

  /** Saves a successful run. Decisions are never altered here. */
  const finishRun = (id, snapshot, proposals) => transaction(() => {
    const before = new Map(db.prepare('SELECT fingerprint, status FROM proposals').all().map(r => [r.fingerprint, r.status]));
    const decided = new Set(db.prepare("SELECT identity FROM proposals WHERE status IN ('approved','rejected')").all().map(r => r.identity));
    db.exec('UPDATE proposals SET current = 0');
    let added = 0;
    for (const p of proposals) {
      if (!before.has(p.fingerprint)) {
        db.prepare("INSERT INTO proposals (fingerprint, identity, data, status, reopened) VALUES (?, ?, ?, 'pending', ?)")
          .run(p.fingerprint, p.identity, JSON.stringify(p), decided.has(p.identity) ? 1 : 0);
        added++;
      } else {
        const returning = before.get(p.fingerprint) === 'superseded';
        db.prepare("UPDATE proposals SET data = ?, current = 1, status = CASE status WHEN 'superseded' THEN 'pending' ELSE status END, reopened = MAX(reopened, ?) WHERE fingerprint = ?")
          .run(JSON.stringify(p), returning && decided.has(p.identity) ? 1 : 0, p.fingerprint);
      }
    }
    const current = new Set(proposals.map(p => p.fingerprint));
    for (const [fingerprint, status] of before) {
      if (status === 'pending' && !current.has(fingerprint)) db.prepare("UPDATE proposals SET status = 'superseded' WHERE fingerprint = ?").run(fingerprint);
    }
    db.prepare('INSERT INTO snapshot (id, run_id, data) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET run_id = excluded.run_id, data = excluded.data')
      .run(id, JSON.stringify(snapshot));
    const pending = db.prepare("SELECT COUNT(*) AS n FROM proposals WHERE status = 'pending'").get().n;
    const summary = { communities: snapshot.communities.length, accounts: snapshot.accounts.length, pending, added };
    db.prepare("UPDATE runs SET status = 'success', finished_at = ?, summary = ? WHERE id = ?")
      .run(new Date().toISOString(), JSON.stringify(summary), id);
    return summary;
  });

  const listProposals = () => db.prepare("SELECT * FROM proposals WHERE status <> 'superseded' ORDER BY rowid").all()
    .map(r => ({ ...JSON.parse(r.data), status: r.status, outdated: !r.current, reopened: Boolean(r.reopened), choice: r.choice, note: r.note, decidedAt: r.decided_at }));

  /** Records a local decision. Nothing here talks to the CRM. */
  function decide(fingerprint, decision, { choice = null, note = '' } = {}) {
    if (!['approved', 'rejected', 'pending'].includes(decision)) throw new Error('Unknown decision');
    return transaction(() => {
      const row = db.prepare('SELECT data, status, current FROM proposals WHERE fingerprint = ?').get(fingerprint);
      if (!row || row.status === 'superseded') throw new Error('This proposal is no longer current. Reload the page.');
      if (decision !== 'pending' && row.status !== 'pending') throw new Error('This proposal was already decided. Reload the page.');
      const data = JSON.parse(row.data);
      let chosen = null;
      if (decision === 'approved' && data.choices) {
        chosen = choice ?? data.choices.defaultKey;
        if (!data.choices.options.some(o => o.key === chosen)) throw new Error('Choose a record before approving');
      }
      db.prepare('UPDATE proposals SET status = ?, choice = ?, note = ?, decided_at = ? WHERE fingerprint = ?')
        // Withdrawing a decision on out-of-date data must not put the old change back up for approval.
        .run(decision === 'pending' && !row.current ? 'superseded' : decision, chosen, decision === 'rejected' ? String(note).slice(0, 500) : null,
          decision === 'pending' ? null : new Date().toISOString(), fingerprint);
    });
  }

  function state() {
    const run = row => row && { id: row.id, startedAt: row.started_at, finishedAt: row.finished_at, status: row.status, message: row.message, summary: row.summary ? JSON.parse(row.summary) : null };
    const snapshot = db.prepare('SELECT data FROM snapshot WHERE id = 1').get();
    const lastRun = run(db.prepare('SELECT * FROM runs ORDER BY id DESC LIMIT 1').get()) ?? null;
    if (lastRun?.status === 'running' && Date.now() - new Date(lastRun.startedAt) >= STALE_RUN_MS) {
      Object.assign(lastRun, { status: 'failed', message: 'The run was interrupted.', finishedAt: lastRun.startedAt });
    }
    return {
      lastRun,
      lastSuccess: run(db.prepare("SELECT * FROM runs WHERE status = 'success' ORDER BY id DESC LIMIT 1").get()) ?? null,
      snapshot: snapshot ? JSON.parse(snapshot.data) : null,
      proposals: listProposals(),
    };
  }

  return { startRun, failRun, finishRun, decide, listProposals, state, close: () => db.close() };
}

module.exports = { openDb };
