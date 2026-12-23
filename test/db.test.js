'use strict';
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { openDb } = require('../src/db');
const { analyse } = require('../src/match');
const { operator, account, elsewhere, listing } = require('./fixtures');

function database(t) {
  const db = openDb(':memory:');
  t.after(() => db.close());
  return db;
}

/** Saves one successful run built from the given CRM facilities. */
function save(db, accounts, listings = [listing()]) {
  const result = analyse({ listings, accounts: [operator(), ...accounts] });
  const summary = db.finishRun(db.startRun(), result, result.proposals);
  return { proposals: result.proposals, summary };
}

const wrongParent = () => [account({ ...elsewhere })];
const materiallyDifferent = () => [account({ ...elsewhere, lifetime_revenue: 100, outstanding_ar: 100 })];
const dupNoDefault = () => [account({ account_id: 'acc-dup-1', ...elsewhere }), account({ account_id: 'acc-dup-2', ...elsewhere })];

describe('remembering decisions', () => {
  for (const decision of ['approved', 'rejected']) {
    test(`${decision} proposal is not proposed again by an identical run`, t => {
      const db = database(t);
      const [{ fingerprint }] = save(db, wrongParent()).proposals;
      db.decide(fingerprint, decision, { note: 'reviewed' });
      const { summary } = save(db, wrongParent());
      assert.equal(summary.added, 0);
      assert.equal(summary.pending, 0);
      assert.deepEqual(db.listProposals().map(p => [p.fingerprint, p.status]), [[fingerprint, decision]]);
    });
  }

  test('a change that writes nothing new (revenue figure only) stays decided', t => {
    const db = database(t);
    const [{ fingerprint }] = save(db, wrongParent()).proposals;
    db.decide(fingerprint, 'rejected', { note: 'reviewed' });
    assert.equal(save(db, [account({ ...elsewhere, lifetime_revenue: 123 })]).summary.pending, 0);
  });

  test('a materially different proposal returns as pending and reopened after a rejection', t => {
    const db = database(t);
    const [first] = save(db, wrongParent()).proposals;
    db.decide(first.fingerprint, 'rejected', { note: 'not ours' });
    const [second] = save(db, materiallyDifferent()).proposals;
    assert.notEqual(second.fingerprint, first.fingerprint);
    const stored = db.listProposals();
    assert.deepEqual(stored.map(p => [p.status, p.reopened]), [['rejected', false], ['pending', true]]);
    assert.equal(stored[0].note, 'not ours');
  });

  test('after an approval, a materially different proposal is also pending and reopened', t => {
    const db = database(t);
    const [first] = save(db, wrongParent()).proposals;
    db.decide(first.fingerprint, 'approved');
    save(db, materiallyDifferent());
    assert.deepEqual(db.listProposals().map(p => [p.status, p.reopened, p.outdated]),
      [['approved', false, true], ['pending', true, false]]);
  });

  test('a proposal that no longer applies is superseded', t => {
    const db = database(t);
    save(db, wrongParent());
    const { summary } = save(db, [account()]);
    assert.equal(summary.pending, 0);
    assert.deepEqual(db.listProposals(), []);
  });

  test('a superseded proposal that applies again returns to pending', t => {
    const db = database(t);
    const [{ fingerprint }] = save(db, wrongParent()).proposals;
    save(db, [account()]);
    save(db, wrongParent());
    assert.deepEqual(db.listProposals().map(p => [p.fingerprint, p.status]), [[fingerprint, 'pending']]);
  });

  test('a revived proposal is marked reopened when a different one was rejected meanwhile', t => {
    const db = database(t);
    save(db, wrongParent());
    const [other] = save(db, materiallyDifferent()).proposals;
    db.decide(other.fingerprint, 'rejected', { note: 'reviewed' });
    const [revived] = save(db, wrongParent()).proposals;
    const stored = db.listProposals().find(p => p.fingerprint === revived.fingerprint);
    assert.equal(stored.status, 'pending');
    assert.equal(stored.reopened, true);
  });
});

describe('decide', () => {
  const stale = /no longer current/;

  test('rejects an unknown fingerprint', t => {
    assert.throws(() => database(t).decide('nope', 'approved'), stale);
  });

  test('rejects a superseded fingerprint', t => {
    const db = database(t);
    const [{ fingerprint }] = save(db, wrongParent()).proposals;
    save(db, materiallyDifferent());
    for (const decision of ['approved', 'rejected', 'pending']) assert.throws(() => db.decide(fingerprint, decision), stale);
  });

  test('rejects a second decision and keeps the first', t => {
    const db = database(t);
    const [{ fingerprint }] = save(db, wrongParent()).proposals;
    db.decide(fingerprint, 'approved');
    assert.throws(() => db.decide(fingerprint, 'rejected'), /already decided/);
    assert.equal(db.listProposals()[0].status, 'approved');
  });

  test('rejects an unknown decision word', t => {
    assert.throws(() => database(t).decide('x', 'superseded'), /Unknown decision/);
  });

  for (const [title, choice] of [['no choice', undefined], ['a choice that is not offered', 'acc-elsewhere']]) {
    test(`refuses approval with ${title} when a choice is required`, t => {
      const db = database(t);
      const [{ fingerprint }] = save(db, dupNoDefault()).proposals;
      assert.throws(() => db.decide(fingerprint, 'approved', { choice }), /Choose a record/);
      assert.equal(db.listProposals()[0].status, 'pending');
    });
  }

  test('stores the chosen record', t => {
    const db = database(t);
    const [{ fingerprint }] = save(db, dupNoDefault()).proposals;
    db.decide(fingerprint, 'approved', { choice: 'acc-dup-2' });
    assert.equal(db.listProposals()[0].choice, 'acc-dup-2');
  });

  test('a rejection needs no choice and truncates a long note', t => {
    const db = database(t);
    const [{ fingerprint }] = save(db, dupNoDefault()).proposals;
    db.decide(fingerprint, 'rejected', { note: 'x'.repeat(900) });
    assert.equal(db.listProposals()[0].note.length, 500);
  });

  test('moving back to pending clears the decision', t => {
    const db = database(t);
    const [{ fingerprint }] = save(db, wrongParent()).proposals;
    db.decide(fingerprint, 'rejected', { note: 'why' });
    db.decide(fingerprint, 'pending');
    const [p] = db.listProposals();
    assert.deepEqual([p.status, p.note, p.choice, p.decidedAt], ['pending', null, null, null]);
  });

  test('an out-of-date decision cannot be undone and then approved', t => {
    const db = database(t);
    const [{ fingerprint }] = save(db, wrongParent()).proposals;
    db.decide(fingerprint, 'approved');
    save(db, materiallyDifferent()); // the old direct re-parent is no longer what the data calls for
    assert.throws(() => {
      db.decide(fingerprint, 'pending');
      db.decide(fingerprint, 'approved');
    }, stale);
  });
});

describe('runs', () => {
  test('an old run still marked running is reported as interrupted', t => {
    const db = database(t);
    db.startRun(new Date(0));
    assert.equal(db.state().lastRun.status, 'failed');
  });

  test('a run that just started is reported as running', t => {
    const db = database(t);
    db.startRun();
    assert.equal(db.state().lastRun.status, 'running');
  });

  const at = minutes => new Date(Date.UTC(2026, 0, 1, 12, minutes));

  test('a second run cannot start while one is active', t => {
    const db = database(t);
    assert.ok(db.startRun(at(0)));
    assert.equal(db.startRun(at(4)), null);
  });

  test('a run left running for five minutes is marked interrupted and replaced', t => {
    const db = database(t);
    const first = db.startRun(at(0));
    const second = db.startRun(at(5));
    assert.ok(second > first);
    assert.equal(db.startRun(at(6)), null);
  });
});

test('a database created before the "current" column is upgraded and keeps its decisions', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ownership-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'old.db');
  const old = new DatabaseSync(file);
  old.exec(`CREATE TABLE proposals (fingerprint TEXT PRIMARY KEY, identity TEXT NOT NULL, data TEXT NOT NULL, status TEXT NOT NULL,
    reopened INTEGER NOT NULL DEFAULT 0, choice TEXT, note TEXT, decided_at TEXT);
    INSERT INTO proposals (fingerprint, identity, data, status) VALUES ('abc', 'x|y', '{"fingerprint":"abc"}', 'approved');`);
  old.close();
  const db = openDb(file);
  try {
    assert.deepEqual(db.listProposals().map(p => [p.status, p.outdated]), [['approved', false]]);
  } finally {
    db.close();
  }
});

test('review-only findings can be recorded as unresolved, never approved; history survives a change', t => {
  const { analyse } = require('../src/match');
  const { operator, account, elsewhere, listing } = require('./fixtures');
  const db = openDb(':memory:');
  t.after(() => db.close());
  const save = accounts => {
    const result = analyse({ listings: [listing()], accounts: [operator(), ...accounts], contacts: [] });
    db.finishRun(db.startRun(), { communities: result.communities, accounts: result.accounts }, result.proposals);
  };
  const stray = phone => account({ account_id: 'acc-dup-90002', name: 'Fernhollow Manor', phone, ...elsewhere });

  save([account(), stray('(555) 099-0001')]);
  const [first] = db.listProposals();
  assert.equal(first.reviewOnly, true);
  assert.throws(() => db.decide(first.fingerprint, 'approved'), /nothing to approve/);
  assert.throws(() => db.decide(first.fingerprint, 'unresolved', { note: '  ' }), /Say why/);
  db.decide(first.fingerprint, 'unresolved', { note: 'Waiting to phone the site.' });

  save([account(), stray('(555) 099-0001')]);
  assert.deepEqual(db.listProposals().map(p => [p.status, p.note]), [['unresolved', 'Waiting to phone the site.']]);

  save([account(), stray('(555) 099-0002')]);
  const fresh = db.listProposals().find(p => p.status === 'pending');
  assert.equal(fresh.reopened, true);
  assert.deepEqual(fresh.history.map(h => [h.decision, h.note, h.sameProposal]), [['unresolved', 'Waiting to phone the site.', false]]);
});

test('a finding that proposes a change cannot be recorded as unresolved', t => {
  const { analyse } = require('../src/match');
  const { operator, account, elsewhere, listing } = require('./fixtures');
  const db = openDb(':memory:');
  t.after(() => db.close());
  const result = analyse({ listings: [listing()], accounts: [operator(), account({ ...elsewhere })], contacts: [] });
  db.finishRun(db.startRun(), { communities: [], accounts: [] }, result.proposals);
  assert.throws(() => db.decide(result.proposals[0].fingerprint, 'unresolved', { note: 'x' }), /review-only/);
});
