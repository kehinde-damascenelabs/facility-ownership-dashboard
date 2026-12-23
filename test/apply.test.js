import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { world, fakeSite, seededSimulator, testConfig, find } from './helpers/world.js';

async function setup() {
  const data = world();
  const sim = seededSimulator(data);
  const app = await createApp(testConfig(), { simulator: sim, fetchText: fakeSite(data.listings).fetchText });
  await app.runCheckNow('manual');
  return { app, sim };
}
const decide = (app, key, decision = 'approve', reason = '') => app.decide({ key, fingerprint: find(app.getState(), key).fingerprint, decision, reason });
const tiffinAccounts = (sim) => [...sim.accounts.values()].filter((a) => a.name === 'Bellhaven of Tiffin');
const writes = (sim) => sim.requests.filter((r) => r.method !== 'GET').map((r) => `${r.method} ${r.path}`);

function assertTiffinDone(sim) {
  const all = tiffinAccounts(sim);
  assert.equal(all.length, 2, 'exactly one new account beside the old one');
  const old = sim.accounts.get('A-TIFFIN');
  const fresh = all.find((a) => a.account_id !== 'A-TIFFIN');
  assert.equal(old.parent_id, 'P-CEDAR', 'the old account keeps its parent');
  assert.equal(old.status, 'Active');
  assert.equal(old.lifetime_revenue, 80000);
  assert.equal(old.outstanding_ar, 9100);
  assert.equal(old.phone, '(555) 020-0005', 'the old account keeps its own phone');
  assert.equal(old.chow_current_account, fresh.account_id);
  assert.equal(fresh.parent_id, 'P-BELL');
  assert.equal(fresh.phone, '(555) 010-0005', 'the new account carries the published phone');
  assert.equal(fresh.billing_street, '50 St Agnes Dr');
  return fresh;
}

test('ownership change with billing: creates the new account and links the old one', async (t) => {
  const { app, sim } = await setup();
  t.after(() => app.close());
  const { apply } = await decide(app, 'parent|A-TIFFIN');
  assert.equal(apply.status, 'applied');
  const fresh = assertTiffinDone(sim);
  assert.deepEqual(writes(sim), ['POST /api/v1/accounts', 'PATCH /api/v1/accounts/A-TIFFIN']);

  // The new account is now the linked record, and its administrator became a real decision.
  const state = app.getState();
  assert.equal(find(state, 'parent|A-TIFFIN'), undefined);
  assert.equal(find(state, `administrator|${fresh.account_id}`).status, 'open');
  assert.equal(state.accounts.find((a) => a.account_id === 'A-TIFFIN').role, 'kept for billing');
  assert.ok(!state.items.some((i) => i.kind === 'duplicate' && i.facilityKey === 'bellhaven-of-tiffin'), 'the kept account is never proposed as a duplicate');
});

test('retry after the create succeeded but its answer was lost does not create a second account', async (t) => {
  const { app, sim } = await setup();
  t.after(() => app.close());
  sim.failNext({ method: 'POST', path: '/api/v1/accounts', when: 'after' });
  const first = await decide(app, 'parent|A-TIFFIN');
  assert.equal(first.apply.status, 'failed');
  assert.equal(tiffinAccounts(sim).length, 2, 'the account was created even though the answer was lost');
  assert.equal(sim.accounts.get('A-TIFFIN').chow_current_account, '', 'and the old account is not linked yet');
  assert.equal(find(app.getState(), 'parent|A-TIFFIN').status, 'apply_failed');

  const retry = await decide(app, 'parent|A-TIFFIN');
  assert.equal(retry.apply.status, 'applied');
  assert.ok(retry.apply.steps.some((s) => /already in the CRM/.test(s)));
  assertTiffinDone(sim);
  assert.equal(writes(sim).filter((w) => w.startsWith('POST')).length, 1, 'only one create was ever sent');
});

test('retry after the link step failed reuses the account that was created', async (t) => {
  const { app, sim } = await setup();
  t.after(() => app.close());
  sim.failNext({ method: 'PATCH', path: '/api/v1/accounts/A-TIFFIN', when: 'before' });
  const first = await decide(app, 'parent|A-TIFFIN');
  assert.equal(first.apply.status, 'failed');
  // A half-finished change is shown as failed, never as a duplicate to clean up.
  const state = app.getState();
  assert.equal(find(state, 'parent|A-TIFFIN').status, 'apply_failed');
  assert.ok(!state.items.some((i) => i.kind === 'duplicate' && i.facilityKey === 'bellhaven-of-tiffin'));

  const retry = await decide(app, 'parent|A-TIFFIN');
  assert.equal(retry.apply.status, 'applied');
  assertTiffinDone(sim);
});

test('retry after the link was saved but its answer was lost sends nothing more', async (t) => {
  const { app, sim } = await setup();
  t.after(() => app.close());
  sim.failNext({ method: 'PATCH', path: '/api/v1/accounts/A-TIFFIN', when: 'after' });
  assert.equal((await decide(app, 'parent|A-TIFFIN')).apply.status, 'failed');
  const sent = writes(sim).length;
  // A full check sees the finished link, so the item is simply gone.
  await app.runCheckNow('manual');
  assert.equal(find(app.getState(), 'parent|A-TIFFIN'), undefined);
  assertTiffinDone(sim);
  assert.equal(writes(sim).length, sent);
});

test('a full check after a half-finished change still offers a safe retry', async (t) => {
  const { app, sim } = await setup();
  t.after(() => app.close());
  sim.failNext({ method: 'PATCH', path: '/api/v1/accounts/A-TIFFIN', when: 'before' });
  await decide(app, 'parent|A-TIFFIN');
  await app.runCheckNow('schedule');
  const item = find(app.getState(), 'parent|A-TIFFIN');
  assert.equal(item.status, 'apply_failed', 'same proposal, so the failed approval is still attached');
  assert.equal((await decide(app, 'parent|A-TIFFIN')).apply.status, 'applied');
  assertTiffinDone(sim);
});

test('stale evidence stops the write: the parent changed in the CRM after the review', async (t) => {
  const { app, sim } = await setup();
  t.after(() => app.close());
  sim.accounts.get('A-TIFFIN').parent_id = 'P-OTHER';
  const { apply } = await decide(app, 'parent|A-TIFFIN');
  assert.equal(apply.status, 'failed');
  assert.match(apply.error, /different parent than when this was reviewed/);
  assert.deepEqual(writes(sim), []);
});

test('the billing rule is checked again at the moment of writing', async (t) => {
  const { app, sim } = await setup();
  t.after(() => app.close());
  sim.accounts.get('A-TIFFIN').outstanding_ar = 0;
  const { apply } = await decide(app, 'parent|A-TIFFIN');
  assert.equal(apply.status, 'failed');
  assert.match(apply.error, /keep-and-create rule may not apply/);
  assert.deepEqual(writes(sim), []);
});

test('a simple update is read back, and approving something already in place sends nothing', async (t) => {
  const { app, sim } = await setup();
  t.after(() => app.close());
  sim.accounts.get('A-GOSHEN').phone = '(555) 010-0003';
  const { apply } = await decide(app, 'phone|A-GOSHEN');
  assert.equal(apply.status, 'applied');
  assert.match(apply.steps[0], /already in the CRM/);
  assert.deepEqual(writes(sim), []);
});

test('creating a missing account twice cannot produce two', async (t) => {
  const { app, sim } = await setup();
  t.after(() => app.close());
  sim.failNext({ method: 'POST', path: '/api/v1/accounts', when: 'after' });
  assert.equal((await decide(app, 'create_account|bellhaven-of-batavia')).apply.status, 'failed');
  assert.equal((await decide(app, 'create_account|bellhaven-of-batavia')).apply.status, 'applied');
  const batavia = [...sim.accounts.values()].filter((a) => a.name === 'Bellhaven of Batavia');
  assert.equal(batavia.length, 1);
  assert.equal(batavia[0].parent_id, 'P-BELL');
  // Its administrator is now a real, separate decision.
  assert.equal(find(app.getState(), `administrator|${batavia[0].account_id}`).status, 'open');
});

test('Owosso: the duplicate is marked, nothing is deleted, and its contact can then be moved', async (t) => {
  const { app, sim } = await setup();
  t.after(() => app.close());
  assert.equal(find(app.getState(), 'contact_move|C-OWO-2').status, 'waiting');
  assert.equal((await decide(app, 'duplicate|A-OWO-2')).apply.status, 'applied');
  const extra = sim.accounts.get('A-OWO-2');
  assert.equal(extra.status, 'Inactive');
  assert.equal(extra.duplicate_of_account, 'A-OWO-1');
  assert.equal(extra.phone, '(555) 030-0006', 'its phone stays on the record');
  assert.equal(sim.contacts.get('C-OWO-2').account_id, 'A-OWO-2', 'its contact is not moved by the duplicate step');

  const move = find(app.getState(), 'contact_move|C-OWO-2');
  assert.equal(move.status, 'open');
  assert.equal((await decide(app, 'contact_move|C-OWO-2')).apply.status, 'applied');
  const moved = sim.contacts.get('C-OWO-2');
  assert.equal(moved.account_id, 'A-OWO-1');
  assert.equal(moved.email, 'ollie@example.com', 'the contact itself is unchanged');
  assert.equal(app.getState().items.filter((i) => i.facilityKey === 'bellhaven-of-owosso').length, 0);
});

test('Sandusky: the review flag changes status and note, and leaves the parent alone', async (t) => {
  const { app, sim } = await setup();
  t.after(() => app.close());
  assert.equal((await decide(app, 'not_listed|A-SAND')).apply.status, 'applied');
  const a = sim.accounts.get('A-SAND');
  assert.equal(a.status, 'Needs Review');
  assert.equal(a.parent_id, 'P-BELL');
  assert.match(a.note, /Not on the Bellhaven Senior Living website\. Operator unverified; confirm before outreach\. \(\d{4}-\d{2}-\d{2}\)/);
  const state = app.getState();
  assert.equal(find(state, 'not_listed|A-SAND'), undefined, 'not proposed again once flagged');
  assert.equal(find(state, 'possible_successor|A-SAND|A-SAND-NEW').status, 'open', 'the lead about the other operator stays a separate question');
});

test('a write the CRM refuses is reported as failed, not as done', async (t) => {
  const { app, sim } = await setup();
  t.after(() => app.close());
  sim.failNext({ method: 'PATCH', path: '/api/v1/accounts/A-GOSHEN', when: 'before' });
  const { apply } = await decide(app, 'phone|A-GOSHEN');
  assert.equal(apply.status, 'failed');
  assert.equal(sim.accounts.get('A-GOSHEN').phone, '(555) 020-0003');
  assert.equal(find(app.getState(), 'phone|A-GOSHEN').status, 'apply_failed');
});
