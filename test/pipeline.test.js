import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { createApp } from '../src/app.js';
import { createCrmClient } from '../src/crm/client.js';
import { world, fakeSite, seededSimulator, directFetch, testConfig, find } from './helpers/world.js';

async function setup(change = () => {}) {
  const data = world();
  change(data);
  const sim = seededSimulator(data);
  const site = fakeSite(data.listings);
  const app = await createApp(testConfig(), { simulator: sim, fetchText: site.fetchText });
  return { app, sim, site, data };
}
import { decide } from './helpers/decide.js';
// With no phone to compare, the look-alike record is a question and not a clear mismatch.
const noPhone = (d) => { d.accounts.find((a) => a.account_id === 'A-UNION').phone = ''; };
const writes = (sim) => sim.requests.filter((r) => r.method !== 'GET');

test('a first check finds the expected items and a second identical check asks nothing new', async (t) => {
  const { app } = await setup();
  t.after(() => app.close());
  const first = await app.runCheckNow('manual');
  assert.equal(first.status, 'ok');
  assert.deepEqual({ listings: first.summary.listings, items: first.summary.items, open: first.summary.open, waiting: first.summary.waiting }, { listings: 9, items: 15, open: 13, waiting: 2 });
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

test('only the latest decision on an item is the standing one', async (t) => {
  const { app } = await setup();
  t.after(() => app.close());
  await app.runCheckNow('manual');
  await decide(app, 'phone|A-GOSHEN', 'reject', 'Checking with the account owner.');
  await decide(app, 'phone|A-GOSHEN', 'approve');
  const rows = app.getState().history.filter((h) => h.key === 'phone|A-GOSHEN');
  assert.deepEqual(rows.map((h) => [h.decision, h.standing]), [['approve', true], ['reject', false]]);
  assert.equal(rows[0].applyStatus, 'applied');
  assert.equal(rows[0].facilityKey, 'bellhaven-of-goshen', 'an applied approval can still be filed under its facility');
});

test('every past decision names the account it belongs to, so the queue can group by account', async (t) => {
  const { app, sim } = await setup(noPhone);
  t.after(() => app.close());
  await app.runCheckNow('manual');
  await decide(app, 'phone|A-GOSHEN', 'approve');
  // The new account is offered only once the look-alike record has been ruled out.
  await decide(app, 'possible_match|bellhaven-at-union-square|A-UNION', 'reject', 'Different street, phone and administrator.');
  await decide(app, 'create_account|bellhaven-at-union-square', 'approve');
  const [administrator, created, ruledOut, phone] = app.getState().history;
  assert.equal(administrator.accountId, created.accountId, 'and so does the contact added to it');
  assert.equal(ruledOut.accountId, 'A-UNION');
  assert.equal(phone.accountId, 'A-GOSHEN');
  assert.equal(phone.summary, 'Update phone');
  assert.deepEqual(phone.changes.map((c) => c.field), ['Phone']);
  assert.ok(phone.changes[0].before && phone.changes[0].after !== phone.changes[0].before);
  assert.ok(sim.accounts.has(created.accountId), 'a create belongs to the account it made');
  assert.equal(created.summary, 'Create account');
  assert.match(created.changes[0].after, new RegExp(created.accountId));
  assert.equal(created.here, true);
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
  await decide(app, 'phone|A-GOSHEN', 'reject', 'Waiting to hear back.');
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
  const applied = state.history.find((h) => h.key === 'parent|A-LIMA');
  assert.equal(applied.applyStatus, 'applied');
  assert.ok(applied.basis && applied.evidence.length, 'history keeps the evidence the decision was made on');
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
  await assert.rejects(() => decide(app, key, 'unresolved'), /Add a note that says why this is left unresolved/);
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

test('ruling a candidate out records "different facility" and unlocks the create proposal', async (t) => {
  const { app, sim } = await setup(noPhone);
  t.after(() => app.close());
  await app.runCheckNow('manual');
  assert.equal(find(app.getState(), 'create_account|bellhaven-at-union-square'), undefined);
  await decide(app, 'possible_match|bellhaven-at-union-square|A-UNION', 'reject', 'Different street, phone, administrator and parent.');
  const created = find(app.getState(), 'create_account|bellhaven-at-union-square');
  assert.equal(created.status, 'open');
  assert.deepEqual(writes(sim), []);
  assert.equal(sim.accounts.get('A-UNION').name, 'Union Square Senior Living', 'the other record is untouched');
});

test('a decision against stale evidence is refused', async (t) => {
  const { app } = await setup();
  t.after(() => app.close());
  await app.runCheckNow('manual');
  await assert.rejects(() => app.submitReview({ id: 'stale-one', facility: 'bellhaven-of-goshen', choices: [{ key: 'phone|A-GOSHEN', fingerprint: 'not-the-current-one', choice: 'update' }] }), /evidence for one of these choices changed/);
});

// ---- a CRM read that is incomplete in a way that looks like success ----

// A CRM whose answers can be tampered with on the way back, to stand in for a
// read that returns fewer rows than it claims, nothing at all, or half a picture.
async function withTamperedCrm(t, tamper) {
  const data = world();
  const sim = seededSimulator(data);
  const plain = directFetch(sim);
  let on = false;
  const fetchImpl = async (url, init) => {
    const res = await plain(url, init);
    if (!on) return res;
    const body = JSON.parse(await res.text());
    return { ...res, text: async () => JSON.stringify(tamper(new URL(url).pathname, body) ?? body) };
  };
  const crm = createCrmClient({ baseUrl: 'http://crm.invalid/api/v1', token: 'test-token', allowWrites: false, label: 'live CRM', fetchImpl });
  const app = await createApp(testConfig({ target: 'live' }), { crm, fetchText: fakeSite(data.listings).fetchText });
  t.after(() => app.close());
  assert.equal((await app.runCheckNow('manual')).status, 'ok');
  const before = JSON.stringify(app.getState().items);
  on = true;
  const failed = await app.runCheckNow('schedule');
  assert.equal(failed.status, 'failed');
  assert.equal(JSON.stringify(app.getState().items), before, 'findings are exactly as before');
  assert.equal(app.getState().lastGoodRun.id, 1);
  return failed.error;
}

test('a CRM list that returns fewer accounts than it says it has changes nothing', async (t) => {
  const error = await withTamperedCrm(t, (path, body) => (path.endsWith('/accounts') ? { ...body, data: body.data.slice(0, -3) } : null));
  assert.match(error, /^CRM: live CRM: read 15 of 18 accounts; the list is incomplete\.$/);
});

test('a CRM that answers with no accounts at all changes nothing', async (t) => {
  const error = await withTamperedCrm(t, (path, body) => (path.endsWith('/accounts') ? { ...body, data: [], total: 0 } : null));
  assert.match(error, /The CRM returned no accounts/);
});

test('contacts that point to accounts missing from the same read change nothing', async (t) => {
  const error = await withTamperedCrm(t, (path, body) => (path.endsWith('/accounts') ? { ...body, data: body.data.filter((a) => a.account_id !== 'A-GOSHEN'), total: body.total - 1 } : null));
  assert.match(error, /1 contacts point to accounts that were not in the CRM read; the read is inconsistent/);
});

test('a failed check names the source that failed and the request', async (t) => {
  const { app, site } = await setup();
  t.after(() => app.close());
  site.fail('/about');
  const failed = await app.runCheckNow('manual');
  assert.match(failed.error, /^Website: GET \/about timed out$/);
});

test('a website that cannot be reached is reported without its address, through the real request code', async (t) => {
  // No stand-in website here: the app's own reader and its own request code run
  // against a local port where nothing is listening.
  const closed = await new Promise((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
  const app = await createApp({ ...testConfig(), siteUrl: `http://127.0.0.1:${closed}` }, { simulator: seededSimulator(world()) });
  t.after(() => app.close());
  const failed = await app.runCheckNow('manual');
  assert.equal(failed.status, 'failed');
  assert.match(failed.error, /^Website: GET \/communities could not be reached \([A-Z_]+\)$/);
  assert.ok(!failed.error.includes('127.0.0.1') && !failed.error.includes(String(closed)), 'neither the host nor the port is in the message');
  assert.equal(app.getState().hasSnapshot, false, 'and nothing was saved');
});

// ---- a check and a change to the CRM that overlap ----

test('a check that was reading while a change was applied is refused instead of saving an out-of-date picture', async (t) => {
  const data = world();
  const sim = seededSimulator(data);
  const site = fakeSite(data.listings);
  let duringRead = null;
  const fetchText = async (url) => {
    const page = await site.fetchText(url);
    if (duringRead) { const work = duringRead; duringRead = null; work(); }
    return page;
  };
  const app = await createApp(testConfig(), { simulator: sim, fetchText });
  t.after(() => app.close());
  await app.runCheckNow('manual');
  const item = find(app.getState(), 'phone|A-GOSHEN');
  const { status, decision: _d, previous, reopened, ...shown } = item;
  // Another process (the dashboard, while the scheduled check runs) records an applied change.
  duringRead = () => app.store.addDecision({ operator: 'bellhaven', item: shown, decision: 'approve', reason: '', target: 'simulator', apply: { status: 'applied', steps: [] } });
  const overlapped = await app.runCheckNow('schedule');
  assert.equal(overlapped.status, 'failed');
  assert.match(overlapped.error, /A change was sent to the CRM while this check was reading it/);
  assert.equal(app.getState().lastGoodRun.id, 1, 'the earlier picture is kept');
  assert.equal((await app.runCheckNow('schedule')).status, 'ok', 'the next check goes through');
});

// ---- rulings and reconciled facilities ----

test('confirming a possible match holds while its corrections are applied one by one', async (t) => {
  const { app, sim } = await setup((d) => {
    d.listings.push({ id: 'bellhaven-willow-creek', name: 'Bellhaven Willow Creek', street: '8 Alder Creek Ln', city: 'Portage', state: 'MI', zip: '49001', care: ['Memory Support'], administrator: 'Wes New', phone: '(555) 010-0016' });
    // Same address, nothing else in common, and filed under another operator.
    d.accounts.push({ ...d.accounts.find((x) => x.account_id === 'A-PC-OLD'), account_id: 'A-SUNNY', name: 'Sunny Acres Retirement Home', billing_street: '8 Alder Creek Lane', billing_city: 'Portage', billing_state: 'MI', billing_zip: '49001', care_type: 'Memory Care', phone: '(555) 030-0016' });
  });
  t.after(() => app.close());
  await app.runCheckNow('manual');
  const key = 'possible_match|bellhaven-willow-creek|A-SUNNY';
  await decide(app, key, 'approve', 'Same building, renamed after the acquisition.');
  const kinds = () => app.getState().items.filter((i) => i.facilityKey === 'bellhaven-willow-creek' && i.status === 'open').map((i) => i.kind).sort();
  assert.deepEqual(kinds(), ['administrator', 'name', 'parent', 'phone']);
  const asked = find(app.getState(), key).fingerprint;

  // The parent goes first. The record now looks different, and still nothing
  // but the address ties it to the listing. Who it is has not changed.
  assert.equal((await decide(app, 'parent|A-SUNNY', 'approve')).apply.status, 'applied');
  assert.equal(sim.accounts.get('A-SUNNY').parent_id, 'P-BELL');
  const question = find(app.getState(), key);
  assert.notEqual(question.fingerprint, asked, 'the evidence on the question is different now');
  assert.equal(question.status, 'approved', 'and it is not asked again');
  assert.deepEqual(kinds(), ['administrator', 'name', 'phone'], 'the remaining corrections are still on offer');
  assert.equal(app.getState().listings.find((l) => l.id === 'bellhaven-willow-creek').link, 'linked');

  // A full check keeps the ruling too.
  await app.runCheckNow('schedule');
  assert.deepEqual(kinds(), ['administrator', 'name', 'phone']);
  assert.equal(find(app.getState(), key).status, 'approved');

  // Once a correction makes the evidence speak for itself, the question is simply gone.
  assert.equal((await decide(app, 'phone|A-SUNNY', 'approve')).apply.status, 'applied');
  assert.equal(find(app.getState(), key), undefined);
  assert.deepEqual(kinds(), ['administrator', 'name']);
});

test('an unresolved question is asked again when its evidence changes, unlike a ruling', async (t) => {
  const { app, sim } = await setup();
  t.after(() => app.close());
  await app.runCheckNow('manual');
  const key = 'possible_match|bellhaven-of-port-clinton|A-PC-OLD';
  await decide(app, key, 'unresolved', 'Waiting for the account owner.');
  sim.accounts.get('A-PC-OLD').phone = '(555) 077-0000';
  await app.runCheckNow('schedule');
  const item = find(app.getState(), key);
  assert.equal(item.status, 'open');
  assert.equal(item.previous.decision, 'unresolved');
});

test('a facility counts as reconciled once every difference has a decision', async (t) => {
  const { app } = await setup();
  t.after(() => app.close());
  await app.runCheckNow('manual');
  assert.equal(app.getState().counts.reconciled, 0);
  await decide(app, 'address|A-ASH', 'approve');
  const state = app.getState();
  assert.equal(state.listings.find((l) => l.id === 'bellhaven-of-ashtabula').review, 'reconciled');
  assert.equal(state.accounts.find((a) => a.account_id === 'A-ASH').review, 'reconciled');
  assert.equal(state.counts.reconciled, 1);
});

// ---- found by the second independent review ----

test('a "different facility" ruling stands through unrelated changes and is asked again when new evidence points to the record', async (t) => {
  const { app, sim } = await setup(noPhone);
  t.after(() => app.close());
  await app.runCheckNow('manual');
  const key = 'possible_match|bellhaven-at-union-square|A-UNION';
  const create = 'create_account|bellhaven-at-union-square';
  await decide(app, key, 'reject', 'Different street, phone and administrator.');
  assert.equal(find(app.getState(), create).status, 'open');

  // The record changes in a way that says nothing about who it is.
  sim.accounts.get('A-UNION').care_type = 'Skilled Nursing';
  await app.runCheckNow('schedule');
  assert.equal(find(app.getState(), key).status, 'rejected', 'the ruling stands');
  assert.equal(find(app.getState(), create).status, 'open');

  // Then it gains the published phone. That is new evidence the ruling never weighed.
  sim.accounts.get('A-UNION').phone = '(555) 010-0008';
  await app.runCheckNow('schedule');
  const question = find(app.getState(), key);
  assert.equal(question.status, 'open');
  assert.match(question.reopened, /needs a fresh decision/);
  assert.equal(question.previous.reason, 'Different street, phone and administrator.', 'the old answer is shown as history');
  assert.equal(find(app.getState(), create), undefined, 'and nothing is created while it is open');
  assert.deepEqual(writes(sim), []);
});

test('a "same facility" ruling is asked again when the evidence it rested on is gone', async (t) => {
  const { app, sim } = await setup();
  t.after(() => app.close());
  await app.runCheckNow('manual');
  const key = 'possible_match|bellhaven-of-port-clinton|A-PC-OLD';
  await decide(app, key, 'approve', 'Old record of the same building.');
  assert.equal(find(app.getState(), 'duplicate|A-PC-OLD').status, 'open');
  // The answer rested on the shared address. The record then moves to another
  // street, and is a question again only because it now carries the published phone.
  Object.assign(sim.accounts.get('A-PC-OLD'), { billing_street: '9 Other Way', phone: '(555) 010-0004' });
  await app.runCheckNow('schedule');
  const question = find(app.getState(), key);
  assert.equal(question.title, 'Record with the published phone number');
  assert.equal(question.status, 'open', 'the old answer does not carry over to different evidence');
  assert.equal(find(app.getState(), 'duplicate|A-PC-OLD'), undefined, 'and no duplicate is proposed on the strength of it');
});

test('a record that already stands for one community cannot be approved as a second one, and the listing is not shown as settled', async (t) => {
  const { app } = await setup((d) => {
    d.listings.push({ id: 'bellhaven-annex', name: 'Bellhaven Annex', street: '10 Larch Ln', city: 'Maplewood', state: 'OH', zip: '44001', care: ['Memory Support'], administrator: 'Mia Other', phone: '(555) 010-0099' });
  });
  t.after(() => app.close());
  await app.runCheckNow('manual');
  const key = 'possible_match|bellhaven-annex|A-MAPLE';
  await assert.rejects(() => decide(app, key, 'approve', 'Same campus.'), /already stands for another community/);
  assert.equal(app.getState().listings.find((l) => l.id === 'bellhaven-annex').review, 'needs_decision');
  await decide(app, key, 'reject', 'A separate building with its own licence.');
  assert.equal(find(app.getState(), 'create_account|bellhaven-annex').status, 'open');
});

// ---- the two kinds of candidate record ----

test('the dashboard state counts unconfirmed matches and unverified relationships separately, and an answer already given still stands', async (t) => {
  const { app, sim } = await setup(noPhone);
  t.after(() => app.close());
  await app.runCheckNow('manual');
  const key = 'possible_match|bellhaven-of-port-clinton|A-PC-OLD';
  await decide(app, key, 'unresolved', 'Waiting for the account owner.');
  const state = app.getState();
  // Port Clinton has its confirmed account, so the Harborview record is "relationship unverified".
  assert.deepEqual(state.accounts.filter((a) => a.link === 'unverified').map((a) => a.account_id), ['A-PC-OLD']);
  // Union Square has no confirmed account, so its one candidate is an "unconfirmed match".
  assert.deepEqual(state.accounts.filter((a) => a.link === 'unconfirmed').map((a) => a.account_id), ['A-UNION']);
  assert.equal(state.counts.accountsUnverified, 1);
  assert.equal(state.counts.accountsUnconfirmed, 1);
  assert.equal(state.counts.listingsUnconfirmed, 1);
  assert.equal(state.comparisons['bellhaven-of-port-clinton'].records.find((r) => r.account.account_id === 'A-PC-OLD').match.reason, 'Shares address with linked facility');
  // The label is display only. The decision is where it was, and nothing was sent.
  assert.equal(find(state, key).status, 'unresolved');
  assert.deepEqual(writes(sim), []);
});

// ---- a recommended "different facility" ----

const UNION = 'possible_match|bellhaven-at-union-square|A-UNION';
const NEW_ACCOUNT = 'create_account|bellhaven-at-union-square';

// A record is only asked about with a recommendation once a reviewer has left it
// open and the details that were missing turn out to differ.
async function askedAgain(t) {
  const { app, sim } = await setup(noPhone);
  t.after(() => app.close());
  await app.runCheckNow('manual');
  await decide(app, UNION, 'unresolved', 'Waiting for the phone number.');
  sim.accounts.get('A-UNION').phone = '(555) 030-0008';
  await app.runCheckNow('schedule');
  return { app, sim };
}

test('a clear mismatch goes straight to a create proposal, and running the check again changes nothing', async (t) => {
  const { app, sim } = await setup();
  t.after(() => app.close());
  await app.runCheckNow('manual');
  const queue = () => app.getState().items.filter((i) => i.reviewKey === 'bellhaven-at-union-square').map((i) => [i.key, i.status, i.fingerprint]);
  const first = queue();
  assert.deepEqual(first.map(([key, status]) => [key, status]), [[NEW_ACCOUNT, 'open']]);
  const [record] = app.getState().ruledOut;
  assert.deepEqual([record.key, record.reviewKey], [UNION, 'bellhaven-at-union-square']);
  assert.ok(!('status' in record) && !('decision' in record), 'it is a result, not a decision');
  assert.deepEqual(app.getState().history, [], 'and nobody is recorded as having made one');
  assert.deepEqual(writes(sim), [], 'nothing is created without an approval');

  const again = await app.runCheckNow('schedule');
  assert.equal(again.summary.newlyOpen, 0);
  assert.deepEqual(queue(), first);
  assert.equal(app.getState().ruledOut.length, 1);

  const untouched = JSON.stringify(sim.accounts.get('A-UNION'));
  await decide(app, NEW_ACCOUNT, 'approve');
  await app.runCheckNow('schedule');
  assert.equal(find(app.getState(), NEW_ACCOUNT), undefined, 'and once it exists it is not proposed again');
  assert.equal([...sim.accounts.values()].filter((a) => a.name === 'Bellhaven at Union Square').length, 1);
  assert.equal([...sim.accounts.values()].find((a) => a.name === 'Bellhaven at Union Square').parent_id, 'P-BELL');
  assert.equal(JSON.stringify(sim.accounts.get('A-UNION')), untouched);
  // The result that led to the account can still be read, and still asks nothing.
  const after = app.getState();
  assert.deepEqual(after.ruledOut.map((r) => [r.key, r.reviewKey]), [[UNION, 'bellhaven-at-union-square']]);
  assert.equal(after.accounts.find((a) => a.account_id === 'A-UNION').role, 'ruled out automatically');
  assert.deepEqual(after.items.filter((i) => i.reviewKey === 'bellhaven-at-union-square'), []);
});

test('a declined create proposal stays declined after another check', async (t) => {
  const { app } = await setup();
  t.after(() => app.close());
  await app.runCheckNow('manual');
  await decide(app, NEW_ACCOUNT, 'reject', 'Opening is postponed.');
  await app.runCheckNow('schedule');
  assert.equal(find(app.getState(), NEW_ACCOUNT).status, 'rejected');
});

test('a clear mismatch becomes a question when a detail no longer differs', async (t) => {
  const { app, sim } = await setup();
  t.after(() => app.close());
  await app.runCheckNow('manual');
  sim.accounts.get('A-UNION').phone = '(555) 010-0008';
  await app.runCheckNow('schedule');
  assert.deepEqual([find(app.getState(), UNION).stance, find(app.getState(), UNION).status], ['none', 'open']);
  assert.equal(find(app.getState(), NEW_ACCOUNT), undefined);
  assert.deepEqual(app.getState().ruledOut, []);
});

test('a record a reviewer left unresolved is not settled over their answer', async (t) => {
  const { app } = await askedAgain(t);
  const item = find(app.getState(), UNION);
  assert.deepEqual([item.stance, item.status, item.previous.reason], ['different', 'open', 'Waiting for the phone number.']);
  assert.deepEqual(app.getState().ruledOut, []);
  // Left unresolved again on the same evidence, it stays that way.
  await decide(app, UNION, 'unresolved', 'Still waiting.');
  await app.runCheckNow('schedule');
  assert.equal(find(app.getState(), UNION).status, 'unresolved');
  assert.equal(find(app.getState(), NEW_ACCOUNT), undefined);
});

test('agreeing that a record is a different facility is an approval that writes nothing', async (t) => {
  const { app, sim } = await askedAgain(t);
  assert.equal(find(app.getState(), UNION).stance, 'different');
  await decide(app, UNION, 'approve');
  const state = app.getState();
  const item = find(state, UNION);
  assert.equal(item.status, 'approved');
  assert.deepEqual([item.decision.decision, item.decision.choice, item.decision.applyStatus], ['approve', 'different', 'local']);
  assert.equal(state.history[0].summary, 'Confirm different facility');
  assert.match(state.history[0].evidence[0].text, /Recommended answer: Different facility/, 'the reasons are kept with the decision');
  assert.deepEqual(writes(sim), []);
  // The account is its own choice, and the record that was ruled out is remembered on it.
  const create = find(state, NEW_ACCOUNT);
  assert.equal(create.status, 'open');
  assert.deepEqual(create.action.notAccounts, ['A-UNION']);
  await decide(app, NEW_ACCOUNT, 'approve');
  assert.ok(writes(sim).length > 0);
});

test('"different facility" on a neutral question is still filed under rejected', async (t) => {
  const { app, sim } = await setup();
  t.after(() => app.close());
  await app.runCheckNow('manual');
  await decide(app, 'possible_match|bellhaven-of-port-clinton|A-PC-OLD', 'reject', 'Another licence.');
  const item = find(app.getState(), 'possible_match|bellhaven-of-port-clinton|A-PC-OLD');
  assert.deepEqual([item.status, item.decision.decision, item.decision.choice], ['rejected', 'reject', 'different']);
  assert.deepEqual(writes(sim), []);
});

test('"same facility" against the recommendation needs a note and is a decline that still counts as the answer', async (t) => {
  const { app } = await askedAgain(t);
  await assert.rejects(decide(app, UNION, 'reject'), /going against a recommendation/);
  await decide(app, UNION, 'reject', 'The community moved and changed its number.');
  const state = app.getState();
  assert.deepEqual([find(state, UNION).status, find(state, UNION).decision.choice], ['rejected', 'same']);
  assert.equal(state.accounts.find((a) => a.account_id === 'A-UNION').link, 'linked');
  assert.equal(find(state, NEW_ACCOUNT), undefined, 'no account is offered for a community that has one');
  assert.equal(find(state, 'phone|A-UNION').status, 'open');
});

test('an approved recommendation is asked again once the evidence no longer supports it', async (t) => {
  const { app, sim } = await askedAgain(t);
  await decide(app, UNION, 'approve');
  sim.accounts.get('A-UNION').phone = '(555) 030-0099';
  await app.runCheckNow('schedule');
  assert.equal(find(app.getState(), UNION).status, 'approved', 'another number that still differs changes nothing');
  sim.accounts.get('A-UNION').billing_street = 'PO Box 12';
  await app.runCheckNow('schedule');
  const item = find(app.getState(), UNION);
  assert.deepEqual([item.stance, item.status], ['none', 'open']);
  assert.equal(item.previous.choice, 'different');
  assert.equal(find(app.getState(), NEW_ACCOUNT), undefined);
});

test('"same facility" is asked again once new details say it is a different one', async (t) => {
  const { app, sim } = await setup((d) => { d.accounts.find((a) => a.account_id === 'A-UNION').phone = ''; });
  t.after(() => app.close());
  await app.runCheckNow('manual');
  await decide(app, UNION, 'approve', 'The same community.');
  assert.equal(find(app.getState(), UNION).status, 'approved');
  sim.accounts.get('A-UNION').phone = '(555) 030-0008';
  await app.runCheckNow('schedule');
  assert.deepEqual([find(app.getState(), UNION).stance, find(app.getState(), UNION).status], ['different', 'open']);
});

test('answers given before the tool made recommendations stand as they were recorded', async (t) => {
  for (const [decision, choice, status, link] of [['reject', 'different', 'rejected', 'ruled_out'], ['reject', undefined, 'rejected', 'ruled_out'], ['approve', 'same', 'approved', 'linked'], ['approve', undefined, 'approved', 'linked']]) {
    const { app } = await setup();
    t.after(() => app.close());
    await app.runCheckNow('manual');
    // The item as it was saved then: neutral, with no word on a recommendation.
    const item = app.getState().ruledOut.find((r) => r.key === UNION);
    const { against, ...identityEvidence } = item.identityEvidence;
    app.store.addDecision({
      operator: 'bellhaven', item: { ...item, stance: 'none', fingerprint: 'as-it-was-then', identityEvidence }, decision, reason: 'Decided earlier.', target: 'simulator',
      apply: { status: decision === 'approve' ? 'local' : 'none', steps: [], ...(choice ? { submission: { id: 'earlier', choice, left: [], steps: 1 } } : {}) },
    });
    const state = app.getState();
    const now = find(state, UNION);
    assert.deepEqual([now.status, now.decision.decision, now.decision.reason], [status, decision, 'Decided earlier.'], `${decision} ${choice}`);
    assert.equal(state.history[0].stance, 'none', 'history shows the neutral question that was answered');
    assert.equal(state.accounts.find((a) => a.account_id === 'A-UNION').link, link);
  }
});
