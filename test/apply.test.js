import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { applyAction } from '../src/review/apply.js';
import { world, fakeSite, seededSimulator, testConfig, find } from './helpers/world.js';

async function setup() {
  const data = world();
  const sim = seededSimulator(data);
  const app = await createApp(testConfig(), { simulator: sim, fetchText: fakeSite(data.listings).fetchText });
  await app.runCheckNow('manual');
  return { app, sim };
}
import { decide } from './helpers/decide.js';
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
  // Once it points to the new account it is shown as a legacy account, with the new account as its destination.
  assert.equal(state.accounts.find((a) => a.account_id === 'A-TIFFIN').link, 'legacy');
  assert.equal(state.accounts.find((a) => a.account_id === 'A-TIFFIN').pointsTo, fresh.account_id);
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
  // A half-finished change is never shown as a duplicate to clean up. What is
  // left is shown as what it now is: point the kept account at the new one.
  const state = app.getState();
  const left = find(state, 'parent|A-TIFFIN');
  assert.equal(left.status, 'open');
  assert.match(left.reopened, /did not complete/);
  assert.equal(left.previous.applyStatus, 'failed');
  assert.equal(left.action.type, 'update_account', 'nothing is left to create');
  assert.match(left.effect, /No account is created/);
  assert.ok(!state.items.some((i) => i.kind === 'duplicate' && i.facilityKey === 'bellhaven-of-tiffin'));

  const retry = await decide(app, 'parent|A-TIFFIN');
  assert.equal(retry.apply.status, 'applied');
  assertTiffinDone(sim);
  assert.equal(writes(sim).filter((w) => w.startsWith('POST')).length, 1, 'only one create was ever sent');
});

test('retry after the link was saved but its answer was lost sends nothing more', async (t) => {
  const { app, sim } = await setup();
  t.after(() => app.close());
  sim.failNext({ method: 'PATCH', path: '/api/v1/accounts/A-TIFFIN', when: 'after' });
  assert.equal((await decide(app, 'parent|A-TIFFIN')).apply.status, 'failed');
  const sent = writes(sim).length;
  // Approving again finds the link already in place and sends nothing.
  const retry = await decide(app, 'parent|A-TIFFIN');
  assert.equal(retry.apply.status, 'applied');
  assert.ok(retry.apply.steps.some((s) => /already in the CRM\. Nothing was sent/.test(s)));
  assert.equal(writes(sim).length, sent, 'the retry sent no write');
  assertTiffinDone(sim);
  // And a full check agrees: the item is gone.
  await app.runCheckNow('manual');
  assert.equal(find(app.getState(), 'parent|A-TIFFIN'), undefined);
  assert.equal(writes(sim).length, sent);
});

test('a full check after a half-finished change still offers a safe retry', async (t) => {
  const { app, sim } = await setup();
  t.after(() => app.close());
  sim.failNext({ method: 'PATCH', path: '/api/v1/accounts/A-TIFFIN', when: 'before' });
  await decide(app, 'parent|A-TIFFIN');
  await app.runCheckNow('schedule');
  const item = find(app.getState(), 'parent|A-TIFFIN');
  assert.equal(item.status, 'open', 'what is left needs its own approval');
  assert.equal(item.action.type, 'update_account');
  assert.equal((await decide(app, 'parent|A-TIFFIN')).apply.status, 'applied');
  assertTiffinDone(sim);
  assert.equal(writes(sim).filter((w) => w.startsWith('POST')).length, 1, 'only one create was ever sent');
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
  // Its administrator came with it, once.
  assert.equal([...sim.contacts.values()].filter((c) => c.account_id === batavia[0].account_id).length, 1);
  assert.equal(find(app.getState(), `administrator|${batavia[0].account_id}`), undefined);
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
  // With another operator's record at the address the tool does not recommend
  // the flag by itself. The reviewer can still choose it.
  assert.equal(find(app.getState(), 'not_listed|A-SAND').stance, 'none');
  assert.equal((await decide(app, 'not_listed|A-SAND', 'approve', 'Flag it while the operator is being confirmed.')).apply.status, 'applied');
  const a = sim.accounts.get('A-SAND');
  assert.equal(a.status, 'Needs Review');
  assert.equal(app.getState().history[0].summary, 'Needs further investigation', 'the choice keeps its own name');
  assert.ok(app.getState().history[0].changes.some((c) => c.before === 'Active' && c.after === 'Needs Review'), 'and the stored value is shown as it is');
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

// ---- a create is sent at most once per approval ----

const named = (sim, name) => [...sim.accounts.values()].filter((a) => a.name === name);

test('a create whose read-back does not match is not repeated: the account is kept and its gap becomes an item', async (t) => {
  const { app, sim } = await setup();
  t.after(() => app.close());
  // The CRM accepts the request and silently does not store the phone.
  sim.ignoreFields = ['phone'];
  const first = await decide(app, 'create_account|bellhaven-of-batavia');
  assert.equal(first.apply.status, 'failed');
  assert.match(first.apply.error, /Read-back did not confirm the new account: phone/);
  const [created] = named(sim, 'Bellhaven of Batavia');
  assert.deepEqual(first.apply.created, [{ type: 'account', id: created.account_id }], 'the new ID is kept in the decision log');

  // The account exists, so nothing offers to create it again. What the CRM did not store is its own item.
  const state = app.getState();
  assert.equal(find(state, 'create_account|bellhaven-of-batavia'), undefined);
  assert.equal(find(state, `phone|${created.account_id}`).status, 'open');
  assert.equal(named(sim, 'Bellhaven of Batavia').length, 1);
  assert.equal(writes(sim).filter((w) => w.startsWith('POST')).length, 1);
});

test('a create that lost its parent is not repeated: the account is found by name and address and its parent becomes an item', async (t) => {
  const { app, sim } = await setup();
  t.after(() => app.close());
  sim.ignoreFields = ['parent_id'];
  assert.equal((await decide(app, 'create_account|bellhaven-of-batavia')).apply.status, 'failed');
  const [created] = named(sim, 'Bellhaven of Batavia');
  assert.equal(created.parent_id, '');
  const state = app.getState();
  assert.equal(find(state, 'create_account|bellhaven-of-batavia'), undefined);
  assert.equal(find(state, `parent|${created.account_id}`).title, 'No parent company');
  assert.equal(named(sim, 'Bellhaven of Batavia').length, 1);

  // The second approval is of the parent item, and it creates nothing.
  sim.ignoreFields = [];
  assert.equal((await decide(app, `parent|${created.account_id}`)).apply.status, 'applied');
  assert.equal(sim.accounts.get(created.account_id).parent_id, 'P-BELL');
  assert.equal(named(sim, 'Bellhaven of Batavia').length, 1);
  assert.equal(writes(sim).filter((w) => w.startsWith('POST')).length, 1, 'one create, ever');
});

test('a create whose read-back could not be read is retried by ID, even when the account cannot be found by name and address', async (t) => {
  const { app, sim } = await setup();
  t.after(() => app.close());
  // Stored without its address, so a search by name and address cannot find it,
  // and the read-back fails three times, so the local copy never hears of it.
  sim.ignoreFields = ['billing_street', 'billing_city', 'billing_zip'];
  for (let i = 0; i < 3; i += 1) sim.failNext({ method: 'GET', path: '/api/v1/accounts/001', when: 'before' });
  const first = await decide(app, 'create_account|bellhaven-of-batavia');
  assert.equal(first.apply.status, 'failed');
  assert.equal(first.apply.created.length, 1, 'the ID was kept although the read-back failed');
  assert.equal(find(app.getState(), 'create_account|bellhaven-of-batavia').status, 'apply_failed');

  // Approving again looks the ID up, reports what the CRM did not store, and creates nothing.
  const retry = await decide(app, 'create_account|bellhaven-of-batavia');
  assert.equal(retry.apply.status, 'failed');
  assert.equal(retry.apply.stale, true);
  assert.match(retry.apply.error, /earlier attempt already created account .* did not store billing_street, billing_city, billing_zip as sent\. A second account was not created/);
  assert.equal(named(sim, 'Bellhaven of Batavia').length, 1);
  assert.equal(writes(sim).filter((w) => w.startsWith('POST')).length, 1, 'one create, ever');
});

test('a create whose read-back could not be read succeeds on retry without a second create', async (t) => {
  const { app, sim } = await setup();
  t.after(() => app.close());
  for (let i = 0; i < 3; i += 1) sim.failNext({ method: 'GET', path: '/api/v1/accounts/001', when: 'before' });
  assert.equal((await decide(app, 'create_account|bellhaven-of-batavia')).apply.status, 'failed');
  const retry = await decide(app, 'create_account|bellhaven-of-batavia');
  assert.equal(retry.apply.status, 'applied');
  assert.ok(retry.apply.steps.some((s) => /Found the account an earlier attempt created/.test(s)));
  assert.equal(named(sim, 'Bellhaven of Batavia').length, 1);
  assert.equal(writes(sim).filter((w) => w === 'POST /api/v1/accounts').length, 1);
});

test('a contact stored without its title stays on the worklist and is not created twice', async (t) => {
  const { app, sim } = await setup();
  t.after(() => app.close());
  const lias = () => [...sim.contacts.values()].filter((c) => c.name === 'Lia New');
  const posts = () => writes(sim).filter((w) => w === 'POST /api/v1/contacts').length;
  sim.ignoreFields = ['title'];
  const first = await decide(app, 'administrator|A-LIMA');
  assert.equal(first.apply.status, 'failed');
  assert.match(first.apply.error, /Read-back did not confirm the new contact: title/);
  assert.equal(lias().length, 1);

  // The contact exists now. What is missing is its title, and that is the item.
  const item = find(app.getState(), 'administrator|A-LIMA');
  assert.equal(item.title, 'Administrator contact has no title');
  assert.equal(item.status, 'open');
  assert.equal(item.action.type, 'update_contact');

  // While the CRM still drops the title, approving again fails again and creates nothing.
  const second = await decide(app, 'administrator|A-LIMA');
  assert.equal(second.apply.status, 'failed');
  assert.match(second.apply.error, /Read-back did not confirm the update to Lia New: title/);
  assert.equal(find(app.getState(), 'administrator|A-LIMA').status, 'apply_failed');
  assert.equal(posts(), 1);

  // A full check does not lose it either.
  await app.runCheckNow('manual');
  assert.equal(find(app.getState(), 'administrator|A-LIMA').title, 'Administrator contact has no title');

  // Once the CRM keeps the title, the same approval settles it.
  sim.ignoreFields = [];
  assert.equal((await decide(app, 'administrator|A-LIMA')).apply.status, 'applied');
  assert.equal(lias().length, 1);
  assert.equal(lias()[0].title, 'Administrator');
  assert.equal(find(app.getState(), 'administrator|A-LIMA'), undefined);
  assert.equal(posts(), 1, 'one create, ever');
});

test('a contact whose read-back could not be read is found again, checked, and not created twice', async (t) => {
  const { app, sim } = await setup();
  t.after(() => app.close());
  const posts = () => writes(sim).filter((w) => w === 'POST /api/v1/contacts').length;
  // Stored without its title, and the read-back fails, so the local copy never hears of it.
  sim.ignoreFields = ['title'];
  for (let i = 0; i < 3; i += 1) sim.failNext({ method: 'GET', path: '/api/v1/contacts/003', when: 'before' });
  const first = await decide(app, 'administrator|A-LIMA');
  assert.equal(first.apply.status, 'failed');
  assert.equal(first.apply.created.length, 1, 'the ID was kept although the read-back failed');
  assert.equal(find(app.getState(), 'administrator|A-LIMA').action.type, 'create_contact', 'the item is unchanged');

  // The retry finds the contact, holds it to the comparison it never passed, and creates nothing.
  const retry = await decide(app, 'administrator|A-LIMA');
  assert.equal(retry.apply.status, 'failed');
  assert.match(retry.apply.error, /Read-back did not confirm the contact an earlier attempt created .*: title/);
  assert.equal(posts(), 1, 'one create, ever');
});

// ---- the billing rules are checked on the record as it is at the moment of writing ----

test('a direct parent change stops if an unpaid balance appeared after the review', async (t) => {
  const { app, sim } = await setup();
  t.after(() => app.close());
  sim.accounts.get('A-LIMA').outstanding_ar = 5100; // it already has revenue, so both are now present
  const { apply } = await decide(app, 'parent|A-LIMA');
  assert.equal(apply.status, 'failed');
  assert.equal(apply.stale, true);
  assert.match(apply.error, /Its parent must not be changed: the account is kept and a new one is created instead/);
  assert.deepEqual(writes(sim), []);
  assert.equal(sim.accounts.get('A-LIMA').parent_id, 'P-HARB');
  // A new check then proposes the right change.
  await app.runCheckNow('manual');
  assert.equal(find(app.getState(), 'parent|A-LIMA').action.type, 'chow');
});

test('marking a duplicate stops if an unpaid balance appeared after the review', async (t) => {
  const { app, sim } = await setup();
  t.after(() => app.close());
  sim.accounts.get('A-OWO-2').outstanding_ar = 700;
  const { apply } = await decide(app, 'duplicate|A-OWO-2');
  assert.equal(apply.status, 'failed');
  assert.equal(apply.stale, true);
  assert.match(apply.error, /now has an unpaid balance of \$700/);
  assert.deepEqual(writes(sim), []);
  assert.equal(sim.accounts.get('A-OWO-2').status, 'Active');
});

test('linking to another operator\'s record stops if the billing reason for keeping the account is gone', async (t) => {
  const { app, sim } = await setup();
  t.after(() => app.close());
  sim.accounts.get('A-SAND').outstanding_ar = 0;
  const { apply } = await decide(app, 'possible_successor|A-SAND|A-SAND-NEW', 'approve', 'Confirmed by phone.');
  assert.equal(apply.status, 'failed');
  assert.equal(apply.stale, true);
  assert.deepEqual(writes(sim), []);
});

test('an ownership change points at the account that already exists instead of creating one', async (t) => {
  const data = world();
  // Someone already created the Bellhaven account for Tiffin by hand.
  data.accounts.push({ ...data.accounts.find((a) => a.account_id === 'A-MAPLE'), account_id: 'A-TIFFIN-NEW', name: 'Bellhaven of Tiffin', billing_street: '50 St Agnes Dr', billing_city: 'Tiffin', billing_zip: '44005', care_type: 'Skilled Nursing', phone: '(555) 010-0005' });
  const sim = seededSimulator(data);
  const app = await createApp(testConfig(), { simulator: sim, fetchText: fakeSite(data.listings).fetchText });
  t.after(() => app.close());
  await app.runCheckNow('manual');
  const item = find(app.getState(), 'parent|A-TIFFIN');
  assert.deepEqual(item.action, { type: 'update_account', accountId: 'A-TIFFIN', set: { chow_current_account: 'A-TIFFIN-NEW' }, expect: { chow_current_account: '', parent_id: 'P-CEDAR' }, requireBillingHold: true });
  assert.equal((await decide(app, 'parent|A-TIFFIN')).apply.status, 'applied');
  assert.deepEqual(writes(sim), ['PATCH /api/v1/accounts/A-TIFFIN'], 'nothing was created');
  const old = sim.accounts.get('A-TIFFIN');
  assert.equal(old.chow_current_account, 'A-TIFFIN-NEW');
  assert.equal(old.parent_id, 'P-CEDAR');
  assert.equal(named(sim, 'Bellhaven of Tiffin').length, 2);
});

// ---- found by the second independent review ----

test('two accounts kept for billing for one community: one new account, and both end up pointing at it', async (t) => {
  const data = world();
  data.accounts.push({ ...data.accounts.find((a) => a.account_id === 'A-TIFFIN'), account_id: 'A-TIFFIN-B', parent_id: 'P-HARB', parent_name: 'Harborview Care Group (Parent Account)' });
  const sim = seededSimulator(data);
  const app = await createApp(testConfig(), { simulator: sim, fetchText: fakeSite(data.listings).fetchText });
  t.after(() => app.close());
  await app.runCheckNow('manual');

  const first = await decide(app, 'parent|A-TIFFIN');
  assert.equal(first.apply.status, 'applied', first.apply.error);
  const fresh = tiffinAccounts(sim).find((a) => a.parent_id === 'P-BELL');
  assert.equal(sim.accounts.get('A-TIFFIN').chow_current_account, fresh.account_id);

  // The second kept account is now only pointed at the account that exists.
  const second = find(app.getState(), 'parent|A-TIFFIN-B');
  assert.equal(second.action.type, 'update_account');
  assert.equal((await decide(app, 'parent|A-TIFFIN-B')).apply.status, 'applied');
  assert.equal(sim.accounts.get('A-TIFFIN-B').chow_current_account, fresh.account_id);
  assert.equal(sim.accounts.get('A-TIFFIN-B').parent_id, 'P-HARB', 'and keeps its own parent');
  assert.equal(tiffinAccounts(sim).length, 3, 'two kept accounts and exactly one new one');
});

test('a record the reviewer ruled out is not reported as the account that was created', async (t) => {
  const data = world();
  // The website lists the same community twice, under two addresses of its own.
  data.listings.push({ ...data.listings.find((l) => l.id === 'bellhaven-of-maplewood'), id: 'bellhaven-of-maplewood-2' });
  const sim = seededSimulator(data);
  const app = await createApp(testConfig(), { simulator: sim, fetchText: fakeSite(data.listings).fetchText });
  t.after(() => app.close());
  await app.runCheckNow('manual');
  await decide(app, 'possible_match|bellhaven-of-maplewood-2|A-MAPLE', 'reject', 'A second licence, billed separately.');
  const create = find(app.getState(), 'create_account|bellhaven-of-maplewood-2');
  assert.deepEqual(create.action.notAccounts, ['A-MAPLE']);
  const { apply } = await decide(app, 'create_account|bellhaven-of-maplewood-2');
  assert.equal(apply.status, 'applied', apply.error);
  assert.ok(apply.steps.some((s) => /^Creating account/.test(s)), 'it says what it did: it created an account');
  assert.ok(!apply.steps.some((s) => /Found the account already in the CRM/.test(s)));
  assert.equal([...sim.accounts.values()].filter((a) => a.name === 'Bellhaven of Maplewood').length, 2);
});

test('a record made for an older proposal is not mistaken for this approval\'s own', async (t) => {
  const data = world();
  const sim = seededSimulator(data);
  const app = await createApp(testConfig(), { simulator: sim, fetchText: fakeSite(data.listings).fetchText });
  t.after(() => app.close());
  await app.runCheckNow('manual');
  assert.equal((await decide(app, 'create_account|bellhaven-of-batavia')).apply.status, 'applied');
  const [old] = named(sim, 'Bellhaven of Batavia');

  // The community moves. The reviewer rules that the old record is the old building.
  Object.assign(data.listings.find((l) => l.id === 'bellhaven-of-batavia'), { street: '71 New Site Rd', phone: '(555) 010-0077', administrator: '' });
  await app.runCheckNow('manual');
  await decide(app, `possible_match|bellhaven-of-batavia|${old.account_id}`, 'reject', 'The old building. It stays open under another name.');
  const { apply } = await decide(app, 'create_account|bellhaven-of-batavia');
  assert.equal(apply.status, 'applied', apply.error);
  assert.equal(named(sim, 'Bellhaven of Batavia').length, 2);
  assert.equal(named(sim, 'Bellhaven of Batavia').find((a) => a.account_id !== old.account_id).billing_street, '71 New Site Rd');
});

test('a billing rule that cannot be checked does not pass', async () => {
  // The single-record read leaves the billing figures out.
  const crm = { getAccount: async () => ({ account_id: 'X', name: 'Somewhere', parent_id: 'P-OLD', status: 'Active' }), updateAccount: async () => { throw new Error('must not be sent'); } };
  for (const action of [
    { type: 'update_account', accountId: 'X', set: { parent_id: 'P-NEW' }, expect: { parent_id: 'P-OLD' } },
    { type: 'update_account', accountId: 'X', set: { duplicate_of_account: 'Y', status: 'Inactive' }, expect: {}, requireNoBalance: true },
  ]) {
    const result = await applyAction(action, crm);
    assert.equal(result.status, 'failed');
    assert.equal(result.stale, true);
    assert.match(result.error, /did not return the billing figures for Somewhere, so the billing rule could not be checked\. Nothing was sent\./);
  }
});
