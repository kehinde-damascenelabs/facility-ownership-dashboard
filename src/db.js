'use strict';
// Local storage: run history, the last successful snapshot, and proposals with their decisions.
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const PROPOSALS = name => `CREATE TABLE IF NOT EXISTS ${name} (
  fingerprint TEXT PRIMARY KEY, identity TEXT NOT NULL, data TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','approved','rejected','unresolved','applied','superseded')),
  reopened INTEGER NOT NULL DEFAULT 0, choice TEXT, note TEXT, decided_at TEXT, current INTEGER NOT NULL DEFAULT 1
);`;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS runs (
  id INTEGER PRIMARY KEY, started_at TEXT NOT NULL, finished_at TEXT, status TEXT NOT NULL, message TEXT, summary TEXT
);
CREATE TABLE IF NOT EXISTS snapshot (id INTEGER PRIMARY KEY CHECK (id = 1), run_id INTEGER NOT NULL, data TEXT NOT NULL);
${PROPOSALS('proposals')}
CREATE TABLE IF NOT EXISTS decisions (
  id INTEGER PRIMARY KEY, fingerprint TEXT NOT NULL, listing TEXT, account_ids TEXT NOT NULL, title TEXT NOT NULL,
  change TEXT NOT NULL, decision TEXT NOT NULL, choice TEXT, note TEXT, decided_at TEXT NOT NULL
);`;

const DECIDED = ['approved', 'rejected', 'unresolved'];
// "applied" is never chosen by a person: it means a later read showed the CRM already holds an approved change.

/** Brings a database made by an earlier version up to date without losing decisions. */
function migrate(db) {
  const columns = db.prepare('PRAGMA table_info(proposals)').all().map(c => c.name);
  if (!columns.includes('current')) db.exec('ALTER TABLE proposals ADD COLUMN current INTEGER NOT NULL DEFAULT 1');
  const { sql } = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'proposals'").get();
  if (sql.includes("'applied'")) return;
  const hadHistory = sql.includes("'unresolved'");
  const all = 'fingerprint, identity, data, status, reopened, choice, note, decided_at, current';
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(PROPOSALS('proposals_new'));
    db.exec(`INSERT INTO proposals_new (${all}) SELECT ${all} FROM proposals ORDER BY rowid`);
    db.exec('DROP TABLE proposals');
    db.exec('ALTER TABLE proposals_new RENAME TO proposals');
    // Decisions made before history was kept.
    if (!hadHistory) for (const row of db.prepare("SELECT * FROM proposals WHERE status IN ('approved','rejected')").all()) logDecision(db, JSON.parse(row.data), row);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function logDecision(db, data, row) {
  db.prepare(`INSERT INTO decisions (fingerprint, listing, account_ids, title, change, decision, choice, note, decided_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(row.fingerprint ?? data.fingerprint ?? '', data.listing ?? null, JSON.stringify(data.accountIds ?? []), data.title ?? '', data.change ?? '',
      row.status, row.choice ?? null, row.note ?? null, row.decided_at ?? new Date().toISOString());
}

// A run left "running" for this long was interrupted.
const STALE_RUN_MS = 5 * 60 * 1000;

function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);
  migrate(db);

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

  /**
   * Saves a successful run. A person's decision is never altered here, with one addition: an approved change that is no
   * longer needed because `isApplied` finds it in the CRM is marked applied, and asked again if the CRM later reverts.
   */
  const finishRun = (id, snapshot, proposals, isApplied = () => false) => transaction(() => {
    const before = new Map(db.prepare('SELECT fingerprint, status FROM proposals').all().map(r => [r.fingerprint, r.status]));
    const decided = new Set(db.prepare("SELECT identity FROM proposals WHERE status IN ('approved','rejected','unresolved','applied')").all().map(r => r.identity));
    db.exec('UPDATE proposals SET current = 0');
    let added = 0;
    for (const p of proposals) {
      if (!before.has(p.fingerprint)) {
        db.prepare("INSERT INTO proposals (fingerprint, identity, data, status, reopened) VALUES (?, ?, ?, 'pending', ?)")
          .run(p.fingerprint, p.identity, JSON.stringify(p), decided.has(p.identity) ? 1 : 0);
        added++;
      } else {
        const returning = ['superseded', 'applied'].includes(before.get(p.fingerprint));
        db.prepare('UPDATE proposals SET data = ?, current = 1 WHERE fingerprint = ?').run(JSON.stringify(p), p.fingerprint);
        if (returning) {
          db.prepare("UPDATE proposals SET status = 'pending', choice = NULL, note = NULL, decided_at = NULL, reopened = MAX(reopened, ?) WHERE fingerprint = ?")
            .run(decided.has(p.identity) ? 1 : 0, p.fingerprint);
        }
      }
    }
    const current = new Set(proposals.map(p => p.fingerprint));
    for (const [fingerprint, status] of before) {
      if (status === 'pending' && !current.has(fingerprint)) db.prepare("UPDATE proposals SET status = 'superseded' WHERE fingerprint = ?").run(fingerprint);
    }
    for (const row of db.prepare("SELECT * FROM proposals WHERE status IN ('approved','applied') AND current = 0").all()) {
      const data = JSON.parse(row.data);
      const inCrm = isApplied(data, row.choice);
      // The CRM has since moved on to some other value; the decision stays in the history.
      if (row.status === 'applied' && !inCrm) db.prepare("UPDATE proposals SET status = 'superseded' WHERE fingerprint = ?").run(row.fingerprint);
      if (row.status === 'applied' || !inCrm) continue;
      db.prepare("UPDATE proposals SET status = 'applied' WHERE fingerprint = ?").run(row.fingerprint);
      logDecision(db, data, { ...row, status: 'applied', decided_at: new Date().toISOString() });
    }
    db.prepare('INSERT INTO snapshot (id, run_id, data) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET run_id = excluded.run_id, data = excluded.data')
      .run(id, JSON.stringify(snapshot));
    const pending = db.prepare("SELECT COUNT(*) AS n FROM proposals WHERE status = 'pending'").get().n;
    const summary = { communities: snapshot.communities.length, accounts: snapshot.accounts.length, pending, added };
    db.prepare("UPDATE runs SET status = 'success', finished_at = ?, summary = ? WHERE id = ?")
      .run(new Date().toISOString(), JSON.stringify(summary), id);
    return summary;
  });

  /** Earlier decisions about the same listing or the same records, newest first. */
  function historyFor(p, log) {
    return log.filter(d => (p.listing ? d.listing === p.listing : false) || JSON.parse(d.account_ids).some(id => p.accountIds.includes(id)))
      .map(d => ({ id: d.id, fingerprint: d.fingerprint, sameProposal: d.fingerprint === p.fingerprint, decision: d.decision, change: d.change, note: d.note, choice: d.choice, decidedAt: d.decided_at }));
  }

  function listProposals() {
    const log = db.prepare('SELECT * FROM decisions ORDER BY id DESC').all();
    return db.prepare("SELECT * FROM proposals WHERE status <> 'superseded' ORDER BY rowid").all().map(r => {
      const data = JSON.parse(r.data);
      return {
        compare: {}, separate: [], related: [], evidence: [], reviewOnly: false, choices: null, accountIds: [], ...data, status: r.status, outdated: !r.current, reopened: Boolean(r.reopened), choice: r.choice, note: r.note,
        decidedAt: r.decided_at, history: historyFor({ accountIds: [], ...data }, log),
      };
    });
  }

  /** Records a local decision. Nothing here talks to the CRM. */
  function decide(fingerprint, decision, { choice = null, note = '' } = {}) {
    if (!['pending', ...DECIDED].includes(decision)) throw new Error('Unknown decision');
    return transaction(() => {
      const row = db.prepare('SELECT data, status, current FROM proposals WHERE fingerprint = ?').get(fingerprint);
      if (!row || row.status === 'superseded') throw new Error('This proposal is no longer current. Reload the page.');
      if (decision !== 'pending' && row.status !== 'pending') throw new Error('This proposal was already decided. Reload the page.');
      if (row.status === 'applied') throw new Error('This change is already in the CRM, so its decision can no longer be edited');
      const data = JSON.parse(row.data);
      const reason = String(note ?? '').trim().slice(0, 500);
      if (decision === 'approved' && data.reviewOnly) throw new Error('This finding proposes no change, so there is nothing to approve');
      if (decision === 'unresolved' && !data.reviewOnly) throw new Error('Only review-only findings can be recorded as unresolved');
      if (decision === 'unresolved' && !reason) throw new Error('Say why it is unresolved');
      if (decision === 'rejected' && data.field && !reason) throw new Error('Say why the CRM value should stay');
      let chosen = null;
      if (decision === 'approved' && data.choices) {
        chosen = choice ?? data.choices.defaultKey;
        if (!data.choices.options.some(o => o.key === chosen)) throw new Error('Choose a record before approving');
      }
      const saved = {
        fingerprint,
        // Withdrawing a decision on out-of-date data must not put the old change back up for approval.
        status: decision === 'pending' && !row.current ? 'superseded' : decision,
        choice: chosen,
        note: decision === 'rejected' || decision === 'unresolved' ? reason : null,
        decided_at: decision === 'pending' ? null : new Date().toISOString(),
      };
      db.prepare('UPDATE proposals SET status = ?, choice = ?, note = ?, decided_at = ? WHERE fingerprint = ?')
        .run(saved.status, saved.choice, saved.note, saved.decided_at, fingerprint);
      logDecision(db, data, { ...saved, status: decision === 'pending' ? 'withdrawn' : decision, decided_at: saved.decided_at ?? new Date().toISOString() });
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
