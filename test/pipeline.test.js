'use strict';
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../src/db');
const { runCheck } = require('../src/pipeline');
const { operator, account, elsewhere, fakeSource } = require('./fixtures');

const wrongParent = () => fakeSource({ accounts: [operator(), account({ ...elsewhere })] });
const fail = message => async () => { throw new Error(message); };

async function seeded(t) {
  const db = openDb(':memory:');
  t.after(() => db.close());
  await runCheck(db, wrongParent());
  return db;
}

test('a successful run saves the snapshot and proposals', async t => {
  const db = await seeded(t);
  const state = db.state();
  assert.equal(state.lastRun.status, 'success');
  assert.deepEqual(state.lastRun.summary, { communities: 1, accounts: 1, pending: 1, added: 1 });
  assert.equal(state.proposals.length, 1);
});

describe('a failed run changes no proposals or snapshot', () => {
  const cases = [
    ['website read', { listings: fail('site down') }, /reading the Bellhaven website: site down/],
    ['account read', { accounts: fail('crm down') }, /reading CRM accounts: crm down/],
    ['contact read', { contacts: fail('contacts down') }, /reading CRM accounts: contacts down/],
    ['empty website', { listings: async () => [] }, /matching: No website communities/],
    ['missing operator record', { accounts: async () => [account()] }, /matching: Expected one/],
  ];
  for (const [title, override, message] of cases) {
    test(title, async t => {
      const db = await seeded(t);
      const before = db.state();
      const result = await runCheck(db, { ...fakeSource(), ...override });
      const after = db.state();
      assert.equal(result.status, 'failed');
      assert.match(result.message, message);
      assert.equal(after.lastRun.status, 'failed');
      assert.deepEqual(after.lastSuccess, before.lastSuccess);
      assert.deepEqual(after.snapshot, before.snapshot);
      assert.deepEqual(after.proposals, before.proposals);
    });
  }
});

test('a concurrent run returns busy without reading any source', async t => {
  const db = openDb(':memory:');
  t.after(() => db.close());
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const source = fakeSource();
  const first = runCheck(db, { ...source, listings: async () => { await gate; return source.listings(); } });

  let reads = 0;
  const second = await runCheck(db, { ...source, listings: async () => { reads++; return []; } });
  assert.deepEqual(second, { status: 'busy' });
  assert.equal(reads, 0);

  release();
  assert.equal((await first).status, 'success');
  assert.equal((await runCheck(db, source)).status, 'success');
});
