import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { world, fakeSite, seededSimulator, testConfig, find } from './helpers/world.js';

async function setup(change = () => {}) {
  const data = world();
  change(data);
  const sim = seededSimulator(data);
  const site = fakeSite(data.listings);
  const app = await createApp(testConfig(), { simulator: sim, fetchText: site.fetchText });
  return { app, sim, site, data };
}
const decide = (app, key, decision, reason = '') => app.decide({ key, fingerprint: find(app.getState(), key).fingerprint, decision, reason });
const writes = (sim) => sim.requests.filter((r) => r.method !== 'GET');

test('a first check finds the expected items and a second identical check asks nothing new', async (t) => {
  const { app } = await setup();
  t.after(() => app.close());
  const first = await app.runCheckNow('manual');
  assert.equal(first.status, 'ok');
  assert.deepEqual({ listings: first.summary.listings, items: first.summary.items, open: first.summary.open, waiting: first.summary.waiting }, { listings: 9, items: 16, open: 13, waiting: 3 });
  assert.equal(first.summary.newlyOpen, 13);
  const second = await app.runCheckNow('schedule');
  assert.equal(second.summary.newlyOpen, 0);
  assert.equal(second.summary.open, 13);
});

test('unchanged decisions are not asked again on a rerun', async (t) => {
  const { app } = await setup();
  t.after(() => app.close());
  await app.runCheckNow('manual');
  await decide(app, 'phone|A-GOSHEN', 'reject', 'The CRM number is a direct line we rely on.');
  await decide(app, 'address|A-ASH', 'approve');
  const rerun = await app.runCheckNow('schedule');
  assert.equal(rerun.summary.newlyOpen, 0);
  const state = app.getState();
  assert.equal(find(state, 'phone|A-GOSHEN').status, 'rejected');
  assert.equal(find(state, 'address|A-ASH').status, 'approved', 'a "keep" disposition holds');
});

test('a decision is asked again when the evidence changes, and the old one stays visible', async (t) => {
  const { app, data, site } = await setup();
  t.after(() => app.close());
  await app.runCheckNow('manual');
  await decide(app, 'phone|A-GOSHEN', 'reject', 'The CRM number is a direct line we rely on.');
  // The website now publishes a different number: the rejected proposal is not the same proposal.
  data.listings.find((l) => l.id === 'bellhaven-of-goshen').phone = '(555) 010-7777';
  const rerun = await app.runCheckNow('schedule');
  assert.equal(rerun.summary.newlyOpen, 1);
  const item = find(app.getState(), 'phone|A-GOSHEN');
  assert.equal(item.status, 'open');
  assert.equal(item.previous.decision, 'reject');
  assert.match(item.reopened, /fresh decision/);
  assert.ok(site.requested.length > 0);
});

test('a change to one field does not reopen a decision about another', async (t) => {
  const { app, data } = await setup();
  t.after(() => app.close());
  await app.runCheckNow('manual');
  await decide(app, 'phone|A-LIMA', 'reject', 'Keeping the CRM number for now.');
  data.listings.find((l) => l.id === 'bellhaven-crossings-of-lima').administrator = 'Someone Else';
  await app.runCheckNow('schedule');
  const state = app.getState();
  assert.equal(find(state, 'phone|A-LIMA').status, 'rejected');
  assert.equal(find(state, 'administrator|A-LIMA').status, 'open');
});

test('a failed website fetch changes nothing', async (t) => {
  const { app, site } = await setup();
  t.after(() => app.close());
  await app.runCheckNow('manual');
  await decide(app, 'phone|A-GOSHEN', 'unresolved', 'Waiting to hear back.');
  const before = JSON.stringify(app.getState().items);
  site.fail('/communities?page=2');
  const failed = await app.runCheckNow('schedule');
  assert.equal(failed.status, 'failed');
  assert.match(failed.error, /timed out/);
  const state = app.getState();
  assert.equal(JSON.stringify(state.items), before, 'items and decisions are exactly as before');
  assert.equal(state.latestRun.status, 'failed');
  assert.equal(state.lastGoodRun.id, 1, 'the last good check is still the one shown');
});

test('an incomplete website (a community page missing its address) changes nothing', async (t) => {
  const { app, site } = await setup();
  t.after(() => app.close());
  await app.runCheckNow('manual');
  const before = JSON.stringify(app.getState().items);
  site.override('/communities/bellhaven-of-goshen', '<h1>Bellhaven of Goshen</h1><dl class="detail"></dl>');
  assert.equal((await app.runCheckNow('schedule')).status, 'failed');
  assert.equal(JSON.stringify(app.getState().items), before);
});

test('a first check that fails leaves no findings at all', async (t) => {
  const { app, site } = await setup();
  t.after(() => app.close());
  site.fail('/');
  assert.equal((await app.runCheckNow('manual')).status, 'failed');
  const state = app.getState();
  assert.equal(state.hasSnapshot, false);
  assert.equal(state.items.length, 0);
});

test('an incomplete CRM read changes nothing', async (t) => {
  const { app, sim } = await setup();
  t.after(() => app.close());
  await app.runCheckNow('manual');
  const before = JSON.stringify(app.getState().items);
  sim.failNext({ method: 'GET', path: '/api/v1/contacts', when: 'before' });
  sim.failNext({ method: 'GET', path: '/api/v1/contacts', when: 'before' });
  sim.failNext({ method: 'GET', path: '/api/v1/contacts', when: 'before' });
  const failed = await app.runCheckNow('schedule');
  assert.equal(failed.status, 'failed');
  assert.equal(JSON.stringify(app.getState().items), before);
});

test('Lima rerun: after the parent is corrected, phone and administrator are still open', async (t) => {
  const { app, sim } = await setup();
  t.after(() => app.close());
  await app.runCheckNow('manual');
  const { apply } = await decide(app, 'parent|A-LIMA', 'approve');
  assert.equal(apply.status, 'applied');
  assert.equal(sim.accounts.get('A-LIMA').parent_id, 'P-BELL', 'the simulated CRM has the new parent');
  assert.match(apply.steps.at(-1), /Read back and confirmed/);

  const rerun = await app.runCheckNow('schedule');
  assert.equal(rerun.status, 'ok');
  const state = app.getState();
  assert.equal(find(state, 'parent|A-LIMA'), undefined, 'the parent difference is gone because the CRM now agrees');
  assert.equal(find(state, 'phone|A-LIMA').status, 'open');
  assert.equal(find(state, 'administrator|A-LIMA').status, 'open');
  assert.equal(state.listings.find((l) => l.id === 'bellhaven-crossings-of-lima').review, 'needs_decision', 'the facility is not reconciled yet');
  assert.equal(state.history.find((h) => h.key === 'parent|A-LIMA').applyStatus, 'applied');
  // The existing contact was preserved throughout.
  assert.equal(sim.contacts.get('C-LIMA').account_id, 'A-LIMA');
});

test('Lima: the facility is reconciled only when every difference has a disposition', async (t) => {
  const { app, sim } = await setup();
  t.after(() => app.close());
  await app.runCheckNow('manual');
  await decide(app, 'parent|A-LIMA', 'approve');
  await decide(app, 'phone|A-LIMA', 'approve');
  assert.equal(app.getState().listings.find((l) => l.id === 'bellhaven-crossings-of-lima').review, 'needs_decision');
  await decide(app, 'administrator|A-LIMA', 'approve');
  assert.equal(app.getState().listings.find((l) => l.id === 'bellhaven-crossings-of-lima').review, 'no_items');
  const contacts = [...sim.contacts.values()].filter((c) => c.account_id === 'A-LIMA').map((c) => c.name).sort();
  assert.deepEqual(contacts, ['Lia New', 'Lou Old'], 'the published administrator was added and the existing contact kept');
});

test('Port Clinton: unresolved is recorded with its reason and nothing is sent to the CRM', async (t) => {
  const { app, sim } = await setup();
  t.after(() => app.close());
  await app.runCheckNow('manual');
  const key = 'possible_match|bellhaven-of-port-clinton|A-PC-OLD';
  await assert.rejects(() => decide(app, key, 'unresolved'), /reason is required/);
  await assert.rejects(() => decide(app, key, 'approve'), /needs your reason/);
  await decide(app, key, 'unresolved', 'Shares the address only. Call the published number to confirm.');
  assert.deepEqual(writes(sim), [], 'no write of any kind');
  assert.equal(sim.accounts.get('A-PC-OLD').status, 'Active');

  await app.runCheckNow('schedule');
  const state = app.getState();
  const item = find(state, key);
  assert.equal(item.status, 'unresolved');
  assert.equal(item.decision.reason, 'Shares the address only. Call the published number to confirm.');
  assert.ok(!state.items.some((i) => i.kind === 'duplicate' && i.accountId === 'A-PC-OLD'), 'no inactivation is proposed');
  // Still open separately: the proven record's phone.
  assert.equal(find(state, 'phone|A-PC').status, 'open');
  assert.equal(state.counts.unresolved, 1);
});

test('rejecting a candidate records "different facility" and unlocks the create proposal', async (t) => {
  const { app, sim } = await setup();
  t.after(() => app.close());
  await app.runCheckNow('manual');
  assert.equal(find(app.getState(), 'create_account|bellhaven-at-union-square'), undefined);
  await decide(app, 'possible_match|bellhaven-at-union-square|A-UNION', 'reject', 'Different street, phone, administrator and parent.');
  const created = find(app.getState(), 'create_account|bellhaven-at-union-square');
  assert.equal(created.status, 'open');
  assert.deepEqual(writes(sim), []);
  assert.equal(sim.accounts.get('A-UNION').name, 'Union Square Senior Living', 'the other record is untouched');
});

test('a waiting item cannot be decided', async (t) => {
  const { app } = await setup();
  t.after(() => app.close());
  await app.runCheckNow('manual');
  await assert.rejects(() => decide(app, 'administrator|new|bellhaven-of-tiffin', 'approve'), /waiting on another decision/);
});

test('a decision against stale evidence is refused', async (t) => {
  const { app } = await setup();
  t.after(() => app.close());
  await app.runCheckNow('manual');
  await assert.rejects(() => app.decide({ key: 'phone|A-GOSHEN', fingerprint: 'not-the-current-one', decision: 'approve' }), /evidence for this item changed/);
});
