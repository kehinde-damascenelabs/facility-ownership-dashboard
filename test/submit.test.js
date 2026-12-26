// One review and one submission per facility: what an answer would open up, what
// a submission carries out, and what each choice comes to.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { createReviews } from '../src/reviews.js';
import { createServer } from '../src/server.js';
import { realise } from '../src/review/submit.js';
import { world, fakeSite, seededSimulator, liveClient, testConfig, find } from './helpers/world.js';

const WILLOW = 'bellhaven-willow-creek';
const PC = 'bellhaven-of-port-clinton';

// Willow Creek: one record at the address, already under the operator, with
// another name and phone and no contacts.
function withWillow(data) {
  data.listings.push({ id: WILLOW, name: 'Bellhaven Willow Creek', street: '15 Willow Creek Ln', city: 'Portage', state: 'MI', zip: '49024', care: ['Memory Support'], administrator: 'Wes New', phone: '(555) 010-0015' });
  data.accounts.push({ ...data.accounts.find((a) => a.account_id === 'A-MAPLE'), account_id: 'A-WILLOW', name: 'Sunny Acres Retirement Home', billing_street: '15 Willow Creek Lane', billing_city: 'Portage', billing_state: 'MI', billing_zip: '49024', care_type: 'Memory Care', phone: '(555) 020-0015' });
}

async function setup(t, change = () => {}) {
  const data = world();
  withWillow(data);
  change(data);
  const sim = seededSimulator(data);
  const app = await createApp(testConfig(), { simulator: sim, fetchText: fakeSite(data.listings).fetchText });
  t.after(() => app.close());
  assert.equal((await app.runCheckNow('manual')).status, 'ok');
  return { app, sim, data };
}

let made = 0;
// answers: { accountId: answer }. choices: { itemKey: choice }. Fingerprints are
// taken from what is on screen, the way the page does it.
async function build(app, facility, { answers = {}, choices = {}, keep = null, note = '', id = `submission-${made += 1}` } = {}) {
  const seen = await app.previewReview({ facility, answers, keep });
  const state = app.getState();
  return {
    id, facility, keep, note,
    answers: Object.entries(answers).map(([accountId, answer]) => ({ accountId, answer, fingerprint: find(state, `possible_match|${facility}|${accountId}`).fingerprint })),
    choices: Object.entries(choices).map(([key, choice]) => ({ key, choice, fingerprint: seen.items.find((i) => i.key === key).fingerprint })),
  };
}
const submit = async (app, facility, what) => app.submitReview(await build(app, facility, what));
const writes = (sim) => sim.requests.filter((r) => r.method !== 'GET');
const mine = (app, facility) => app.getState().items.filter((i) => i.reviewKey === facility);
const statuses = (app, facility) => Object.fromEntries(mine(app, facility).map((i) => [i.kind, i.status]));
const outcomes = (app) => Object.fromEntries(app.getState().history.map((d) => [d.key, d.applyStatus]));
const WILLOW_CHOICES = { 'name|A-WILLOW': 'keep', 'phone|A-WILLOW': 'update', 'administrator|A-WILLOW': 'update' };

test('a preview shows what either answer would open up and saves nothing', async (t) => {
  const { app, sim } = await setup(t);
  const before = JSON.stringify(app.getState());
  const sent = sim.requests.length;
  const seen = await app.previewReview({ facility: WILLOW, answers: {} });
  assert.deepEqual(seen.items.map((i) => i.kind), ['possible_match']);
  const { same, different } = seen.whatIf['A-WILLOW'];
  assert.deepEqual(same.map((i) => i.kind), ['name', 'phone', 'administrator']);
  assert.deepEqual(different.map((i) => [i.kind, i.when]), [['create_account', 'now'], ['not_listed', 'now']]);
  assert.equal(different[0].brings.siteValue, 'Wes New', 'the administrator comes with the account');
  const confirmed = await app.previewReview({ facility: WILLOW, answers: { 'A-WILLOW': 'same' } });
  assert.deepEqual(confirmed.items.map((i) => i.kind).sort(), ['administrator', 'name', 'phone', 'possible_match']);
  assert.equal(JSON.stringify(app.getState()), before);
  assert.equal(sim.requests.length, sent, 'and the CRM is not even read');
});

test('a match and its field choices are submitted once, with a result each and no new items', async (t) => {
  const { app, sim } = await setup(t);
  const others = app.getState().items.filter((i) => i.reviewKey !== WILLOW).map((i) => i.key);
  await submit(app, WILLOW, { answers: { 'A-WILLOW': 'same' }, choices: WILLOW_CHOICES, note: 'Locals know it by the old name.' });

  const crm = sim.accounts.get('A-WILLOW');
  assert.equal(crm.name, 'Sunny Acres Retirement Home');
  assert.equal(crm.phone, '(555) 010-0015');
  assert.deepEqual([...sim.contacts.values()].filter((c) => c.account_id === 'A-WILLOW').map((c) => [c.name, c.title]), [['Wes New', 'Administrator']]);

  const state = app.getState();
  assert.deepEqual(state.items.filter((i) => i.reviewKey !== WILLOW).map((i) => i.key), others);
  assert.equal(mine(app, WILLOW).some((i) => i.status === 'open'), false);
  assert.equal(new Set(state.history.map((d) => d.submission.id)).size, 1);
  assert.deepEqual(state.history.map((d) => [d.kind, d.submission.choice, d.applyStatus]).reverse(), [
    ['possible_match', 'same', 'local'], ['name', 'keep', 'none'], ['phone', 'update', 'applied'], ['administrator', 'update', 'applied']]);
  assert.ok(state.history.filter((d) => d.applyStatus === 'applied').every((d) => d.steps.some((s) => /^Read back and confirmed/.test(s))));

  const rerun = await app.runCheckNow('schedule');
  assert.equal(rerun.summary.newlyOpen, 0);
  assert.equal(mine(app, WILLOW).some((i) => i.status === 'open'), false);
});

test('an unresolved match needs a note, sends nothing and stays unresolved on a rerun', async (t) => {
  const { app, sim } = await setup(t);
  await assert.rejects(submit(app, WILLOW, { answers: { 'A-WILLOW': 'unresolved' } }), { status: 400, message: /note/ });
  assert.equal(app.getState().history.length, 0);
  await submit(app, WILLOW, { answers: { 'A-WILLOW': 'unresolved' }, note: 'Asked the account owner.' });
  assert.deepEqual(statuses(app, WILLOW), { possible_match: 'unresolved' });
  assert.equal(writes(sim).length, 0);
  assert.equal((await app.runCheckNow('schedule')).summary.newlyOpen, 0);
  assert.deepEqual(statuses(app, WILLOW), { possible_match: 'unresolved' });
});

test('choices left out stay open and do not hold back the ones that were made', async (t) => {
  const { app } = await setup(t);
  await submit(app, WILLOW, { answers: { 'A-WILLOW': 'same' }, choices: { 'phone|A-WILLOW': 'update' } });
  assert.deepEqual(statuses(app, WILLOW), { name: 'open', administrator: 'open' }, 'with the phone matching too, the evidence links the record by itself');
  assert.deepEqual(app.getState().history[0].submission.left.map((i) => i.key).sort(), ['administrator|A-WILLOW', 'name|A-WILLOW']);
  // Later, on its own, without answering the match again.
  await submit(app, WILLOW, { choices: { 'administrator|A-WILLOW': 'update' } });
  assert.deepEqual(statuses(app, WILLOW), { name: 'open' });
});

test('keeping a value against a recommendation needs a note; keeping one the tool also keeps does not', async (t) => {
  const { app } = await setup(t);
  await assert.rejects(submit(app, 'bellhaven-of-goshen', { choices: { 'phone|A-GOSHEN': 'keep' } }), { status: 400, message: /recommendation/ });
  assert.equal(app.getState().history.length, 0);
  await submit(app, 'bellhaven-of-ashtabula', { choices: { 'address|A-ASH': 'keep' } });
  assert.equal(find(app.getState(), 'address|A-ASH').status, 'approved');
});

for (const when of ['before', 'after']) {
  test(`one failed change does not stop the others, and a retry sends only what is missing (failed ${when} it was saved)`, async (t) => {
    const { app, sim } = await setup(t);
    sim.failNext({ method: 'PATCH', path: '/api/v1/accounts/A-WILLOW', when });
    await submit(app, WILLOW, { answers: { 'A-WILLOW': 'same' }, choices: WILLOW_CHOICES, note: 'Keeps its old name.' });
    assert.deepEqual(outcomes(app), { [`possible_match|${WILLOW}|A-WILLOW`]: 'local', 'name|A-WILLOW': 'none', 'phone|A-WILLOW': 'failed', 'administrator|A-WILLOW': 'applied' });
    assert.deepEqual(statuses(app, WILLOW), { name: 'rejected', phone: 'apply_failed' });

    const sent = writes(sim).length;
    await submit(app, WILLOW, { choices: { 'phone|A-WILLOW': 'update' } });
    assert.equal(writes(sim).length - sent, when === 'before' ? 1 : 0, 'a value already in the CRM is not written again');
    assert.equal(sim.accounts.get('A-WILLOW').phone, '(555) 010-0015');
    assert.equal([...sim.contacts.values()].filter((c) => c.account_id === 'A-WILLOW').length, 1);
    assert.deepEqual(statuses(app, WILLOW), { name: 'rejected' });
  });
}

test('a rerun reopens only the choice whose evidence changed', async (t) => {
  const { app, data } = await setup(t);
  await submit(app, WILLOW, { answers: { 'A-WILLOW': 'same' }, choices: { 'name|A-WILLOW': 'keep', 'phone|A-WILLOW': 'keep', 'administrator|A-WILLOW': 'keep' }, note: 'All three confirmed with the site.' });
  data.listings.find((l) => l.id === WILLOW).phone = '(555) 010-7777';
  assert.equal((await app.runCheckNow('schedule')).summary.newlyOpen, 1);
  assert.deepEqual(statuses(app, WILLOW), { name: 'rejected', phone: 'open', administrator: 'rejected', possible_match: 'approved' });
});

const CREATE = `create_account|${WILLOW}`;
const RULED_OUT = { answers: { 'A-WILLOW': 'different' }, choices: { [CREATE]: 'update', 'not_listed|A-WILLOW': 'update' } };
const madeHere = (sim) => [...sim.accounts.values()].filter((a) => a.created_by_candidate);
const peopleOn = (sim, id) => [...sim.contacts.values()].filter((c) => c.account_id === id).map((c) => [c.name, c.title]);
// The stand-in ID used on screen must never reach the CRM or the saved history.
const noStandIns = (app, sim) => {
  assert.doesNotMatch(JSON.stringify(app.store.decisions('bellhaven')), /new:bellhaven/);
  assert.doesNotMatch(JSON.stringify([...sim.accounts.values(), ...sim.contacts.values()]), /new:bellhaven/);
};

test('"different facility" creates the account and then adds its administrator, in one submission', async (t) => {
  const { app, sim } = await setup(t);
  await submit(app, WILLOW, RULED_OUT);
  const [fresh, ...more] = madeHere(sim);
  assert.equal(more.length, 0);
  assert.deepEqual([fresh.name, fresh.parent_id, fresh.phone], ['Bellhaven Willow Creek', 'P-BELL', '(555) 010-0015']);
  assert.deepEqual(peopleOn(sim, fresh.account_id), [['Wes New', 'Administrator']]);
  assert.equal(sim.accounts.get('A-WILLOW').status, 'Needs Review');

  const state = app.getState();
  assert.equal(new Set(state.history.map((d) => d.submission.id)).size, 1);
  assert.deepEqual(state.history.map((d) => [d.key, d.applyStatus]).reverse(), [
    [`possible_match|${WILLOW}|A-WILLOW`, 'none'], [CREATE, 'applied'], [`administrator|${fresh.account_id}`, 'applied'], ['not_listed|A-WILLOW', 'applied']]);
  assert.ok(state.history.every((d) => d.reviewKey === WILLOW));
  assert.deepEqual(statuses(app, WILLOW), { possible_match: 'rejected' });
  noStandIns(app, sim);
  assert.equal((await app.runCheckNow('schedule')).summary.newlyOpen, 0);
});

const TIFFIN = 'bellhaven-of-tiffin';
const TIFFIN_ADMIN = `administrator|new:${TIFFIN}`;

test('a dependent step cannot be chosen without the one it relies on, and is listed as left open when only that one is', async (t) => {
  const { app, sim } = await setup(t);
  await assert.rejects(submit(app, TIFFIN, { choices: { [TIFFIN_ADMIN]: 'update' } }), { status: 400, message: /relies on "Record ownership change"/ });
  await assert.rejects(submit(app, TIFFIN, { choices: { 'parent|A-TIFFIN': 'keep', [TIFFIN_ADMIN]: 'update' }, note: 'n' }), { status: 400, message: /relies on/ });
  assert.equal(app.getState().history.length, 0);
  assert.equal(writes(sim).length, 0);

  await submit(app, TIFFIN, { choices: { 'parent|A-TIFFIN': 'update' } });
  assert.deepEqual(app.getState().history[0].submission.left.map((i) => [i.key, i.accountId]), [[`administrator|new|${TIFFIN}`, null]]);
  assert.deepEqual(statuses(app, TIFFIN), { administrator: 'open' });
  noStandIns(app, sim);
});

for (const when of ['before', 'after']) {
  test(`when the account is not confirmed its administrator is not attempted, and a retry makes one of each (failed ${when} it was saved)`, async (t) => {
    const { app, sim } = await setup(t);
    sim.failNext({ method: 'POST', path: '/api/v1/accounts', when });
    await submit(app, WILLOW, RULED_OUT);
    assert.deepEqual(outcomes(app), { [`possible_match|${WILLOW}|A-WILLOW`]: 'none', [CREATE]: 'failed', [`administrator|new|${WILLOW}`]: 'not_attempted', 'not_listed|A-WILLOW': 'applied' });
    assert.match(app.getState().history.find((d) => d.kind === 'administrator').error, /relies on "Create account", and that change did not complete/);
    assert.equal(sim.requests.some((r) => r.method === 'POST' && r.path.includes('/contacts')), false);
    noStandIns(app, sim);

    await submit(app, WILLOW, { choices: { [CREATE]: 'update' } });
    assert.equal(madeHere(sim).length, 1, 'never a second account');
    assert.deepEqual(peopleOn(sim, madeHere(sim)[0].account_id), [['Wes New', 'Administrator']]);
    assert.deepEqual(statuses(app, WILLOW), { possible_match: 'rejected' });
    assert.equal((await app.runCheckNow('schedule')).summary.newlyOpen, 0);
  });
}

for (const when of ['before', 'after']) {
  test(`a failed administrator keeps the new account, and a retry finishes only the contact (failed ${when} it was saved)`, async (t) => {
    const { app, sim } = await setup(t);
    sim.failNext({ method: 'POST', path: '/api/v1/contacts', when });
    await submit(app, WILLOW, RULED_OUT);
    const [fresh] = madeHere(sim);
    const ADMIN = `administrator|${fresh.account_id}`;
    assert.deepEqual([outcomes(app)[CREATE], outcomes(app)[ADMIN]], ['applied', 'failed'], 'each write has its own result');
    assert.equal(app.getState().history.find((d) => d.key === CREATE).accountId, fresh.account_id, 'the ID of the new account is kept');
    assert.deepEqual(statuses(app, WILLOW), { administrator: 'apply_failed', possible_match: 'rejected' }, 'the account is not offered again');

    // A check in between does not lose what is left to do.
    await app.runCheckNow('schedule');
    const left = mine(app, WILLOW).find((i) => i.kind === 'administrator');
    if (left) await submit(app, WILLOW, { choices: { [ADMIN]: 'update' } });
    assert.equal(!!left, when === 'before', 'a contact that was saved after all is found by the check');
    assert.equal(madeHere(sim).length, 1);
    assert.equal(writes(sim).filter((r) => r.method === 'POST' && r.path.endsWith('/accounts')).length, 1);
    assert.deepEqual(peopleOn(sim, fresh.account_id), [['Wes New', 'Administrator']]);
    assert.deepEqual(statuses(app, WILLOW), { possible_match: 'rejected' });
  });
}

test('a contact that was saved although its write failed is used by the retry, not added again', async (t) => {
  const { app, sim } = await setup(t);
  sim.failNext({ method: 'POST', path: '/api/v1/contacts', when: 'after' });
  await submit(app, WILLOW, RULED_OUT);
  const [fresh] = madeHere(sim);
  await submit(app, WILLOW, { choices: { [`administrator|${fresh.account_id}`]: 'update' } });
  assert.deepEqual(peopleOn(sim, fresh.account_id), [['Wes New', 'Administrator']]);
  assert.equal(madeHere(sim).length, 1);
});

test('the administrator of a new account is not a choice of its own, and declining the account declines both', async (t) => {
  const { app, sim } = await setup(t);
  const { items } = await app.previewReview({ facility: WILLOW, answers: RULED_OUT.answers });
  assert.equal(items.some((i) => i.kind === 'administrator'), false);
  assert.deepEqual(items.find((i) => i.key === CREATE).brings.action.contact, { name: 'Wes New', title: 'Administrator' });
  await assert.rejects(app.submitReview({ id: 'by-hand-1', facility: WILLOW, answers: (await build(app, WILLOW, { answers: RULED_OUT.answers })).answers, choices: [{ key: `administrator|new:${WILLOW}`, choice: 'update', fingerprint: 'x' }] }), { status: 409 });
  await submit(app, WILLOW, { answers: RULED_OUT.answers, choices: { [CREATE]: 'keep' }, note: 'Opens next year.' });
  assert.equal(writes(sim).length, 0);
  assert.deepEqual(statuses(app, WILLOW), { create_account: 'rejected', possible_match: 'rejected', not_listed: 'open' });
});

test('a listing with no published administrator gets an account and no contact', async (t) => {
  const { app, sim } = await setup(t, (data) => { data.listings.find((l) => l.id === WILLOW).administrator = ''; });
  await submit(app, WILLOW, RULED_OUT);
  const [fresh] = madeHere(sim);
  assert.equal(outcomes(app)[CREATE], 'applied');
  assert.deepEqual(peopleOn(sim, fresh.account_id), []);
  assert.equal(app.getState().history.length, 3);
  assert.deepEqual(statuses(app, WILLOW), { possible_match: 'rejected' });
});

test('an account whose creation could not be confirmed is found again when the website names another administrator', async (t) => {
  const { app, sim, data } = await setup(t);
  // Stored without its address or phone, so no check can recognise it and only its ID can find it, and the read-back fails.
  sim.ignoreFields = ['billing_street', 'billing_city', 'billing_zip', 'phone'];
  for (let i = 0; i < 3; i += 1) sim.failNext({ method: 'GET', path: '/api/v1/accounts/001', when: 'before' });
  await submit(app, WILLOW, RULED_OUT);
  assert.equal(outcomes(app)[CREATE], 'failed');
  data.listings.find((l) => l.id === WILLOW).administrator = 'Una Later';
  await app.runCheckNow('schedule');
  await submit(app, WILLOW, { choices: { [CREATE]: 'update' } });
  assert.equal(madeHere(sim).length, 1, 'never a second account');
});

test('declining the administrator of an account an ownership change creates is recorded on that account and stays declined', async (t) => {
  const { app, sim } = await setup(t);
  const choices = { 'parent|A-TIFFIN': 'update', [TIFFIN_ADMIN]: 'keep' };
  await assert.rejects(submit(app, TIFFIN, { choices }), { status: 400, message: /recommendation/ });
  await submit(app, TIFFIN, { choices, note: 'Leaves next week.' });
  assert.deepEqual(peopleOn(sim, madeHere(sim)[0].account_id), []);
  await app.runCheckNow('schedule');
  assert.equal(statuses(app, TIFFIN).administrator, 'rejected');
});

test('a declined step that was never reached does not count as decided later', async (t) => {
  const { app, sim } = await setup(t);
  sim.failNext({ method: 'PATCH', path: '/api/v1/accounts/A-OWO-2', when: 'before' });
  await submit(app, 'bellhaven-of-owosso', { keep: 'A-OWO-1', choices: { 'duplicate|A-OWO-2': 'update', 'contact_move|C-OWO-2': 'keep' }, note: 'Ollie has left.' });
  assert.equal(outcomes(app)['contact_move|C-OWO-2'], 'not_attempted');
  await submit(app, 'bellhaven-of-owosso', { keep: 'A-OWO-1', choices: { 'duplicate|A-OWO-2': 'update' } });
  assert.deepEqual(statuses(app, 'bellhaven-of-owosso'), { contact_move: 'open' });
});

test('marking a duplicate and moving its contact go together', async (t) => {
  const { app, sim } = await setup(t);
  const choices = { 'duplicate|A-OWO-2': 'update', 'contact_move|C-OWO-2': 'update' };
  await submit(app, 'bellhaven-of-owosso', { keep: 'A-OWO-1', choices });
  assert.equal(sim.accounts.get('A-OWO-2').duplicate_of_account, 'A-OWO-1');
  assert.equal(sim.contacts.get('C-OWO-2').account_id, 'A-OWO-1');
  assert.deepEqual([sim.contacts.get('C-OWO-2').phone, sim.contacts.get('C-OWO-2').email], ['(555) 040-0006', 'ollie@example.com']);
  assert.deepEqual(app.getState().history.map((d) => d.kind), ['contact_move', 'duplicate']);
  const after = await app.previewReview({ facility: 'bellhaven-of-owosso' });
  assert.deepEqual([after.items, after.comparison.records.length], [[], 1], 'a settled facility can still be opened');
  assert.deepEqual(mine(app, 'bellhaven-of-owosso'), []);
});

test('a contact on a duplicate stays where it is when the duplicate could not be marked', async (t) => {
  const { app, sim } = await setup(t);
  sim.failNext({ method: 'PATCH', path: '/api/v1/accounts/A-OWO-2', when: 'before' });
  await submit(app, 'bellhaven-of-owosso', { keep: 'A-OWO-1', choices: { 'duplicate|A-OWO-2': 'update', 'contact_move|C-OWO-2': 'update' } });
  assert.deepEqual(outcomes(app), { 'duplicate|A-OWO-2': 'failed', 'contact_move|C-OWO-2': 'not_attempted' });
  assert.equal(sim.contacts.get('C-OWO-2').account_id, 'A-OWO-2');
  assert.equal(writes(sim).length, 1);
});

test('an administrator who arrives by moving a contact is not added a second time', async (t) => {
  const { app, sim } = await setup(t);
  const picked = { answers: { 'A-PC-OLD': 'same' }, keep: 'A-PC-OLD', note: 'The older record holds the contract.' };
  const seen = await app.previewReview({ facility: PC, ...picked });
  assert.equal(seen.items.find((i) => i.key === 'administrator|A-PC-OLD').metBy, 'contact_move|C-PC');
  await submit(app, PC, { ...picked, choices: { 'duplicate|A-PC': 'update', 'parent|A-PC-OLD': 'update', 'contact_move|C-PC': 'update', 'administrator|A-PC-OLD': 'update' } });
  assert.deepEqual(peopleOn(sim, 'A-PC-OLD'), [['Pat Same', 'Administrator']]);
  assert.deepEqual(peopleOn(sim, 'A-PC'), []);
  assert.equal(outcomes(app)['administrator|A-PC-OLD'], 'applied');
});

test('an ownership change on an account kept for billing carries its administrator with it', async (t) => {
  const { app, sim } = await setup(t);
  await submit(app, TIFFIN, { choices: { 'parent|A-TIFFIN': 'update', [`administrator|new:${TIFFIN}`]: 'update' } });
  const old = sim.accounts.get('A-TIFFIN');
  assert.deepEqual([old.parent_id, old.status, old.outstanding_ar], ['P-CEDAR', 'Active', 9100]);
  assert.deepEqual(peopleOn(sim, old.chow_current_account), [['Tia New', 'Administrator']]);
  assert.deepEqual(peopleOn(sim, 'A-TIFFIN'), []);
  assert.deepEqual(mine(app, TIFFIN), []);
  noStandIns(app, sim);
});

test('when billing stops an ownership change, no account and no administrator are made', async (t) => {
  const { app, sim } = await setup(t);
  const input = await build(app, TIFFIN, { choices: { 'parent|A-TIFFIN': 'update', [`administrator|new:${TIFFIN}`]: 'update' } });
  sim.accounts.get('A-TIFFIN').outstanding_ar = 0;
  await app.submitReview(input);
  assert.deepEqual(outcomes(app), { 'parent|A-TIFFIN': 'failed', [`administrator|new|${TIFFIN}`]: 'not_attempted' });
  assert.equal(writes(sim).length, 0);
});

test('an account kept for billing is linked once the existing account has the right parent', async (t) => {
  const { app, sim } = await setup(t, (data) => {
    data.accounts.push({ ...data.accounts.find((a) => a.account_id === 'A-TIFFIN'), account_id: 'A-TIFFIN-2', lifetime_revenue: 0, outstanding_ar: 0 });
  });
  await submit(app, TIFFIN, { choices: { 'parent|A-TIFFIN-2': 'update', 'parent|A-TIFFIN': 'update' } });
  assert.equal(sim.accounts.get('A-TIFFIN-2').parent_id, 'P-BELL');
  assert.deepEqual([sim.accounts.get('A-TIFFIN').parent_id, sim.accounts.get('A-TIFFIN').chow_current_account], ['P-CEDAR', 'A-TIFFIN-2']);
  assert.equal(madeHere(sim).length, 0);
});

test('an account and an administrator that someone added in the meantime are used, not repeated', async (t) => {
  const { app, sim } = await setup(t);
  const input = await build(app, WILLOW, RULED_OUT);
  // Someone made the account, with an administrator, between the review and the click.
  const spec = (await app.previewReview({ facility: WILLOW, answers: RULED_OUT.answers })).items.find((i) => i.key === CREATE).action.account;
  const theirs = sim.route('POST', new URL('http://x/api/v1/accounts'), spec)[1];
  sim.route('POST', new URL('http://x/api/v1/contacts'), { account_id: theirs.account_id, name: 'Wes New', title: 'Administrator' });
  await app.submitReview(input);
  assert.deepEqual([outcomes(app)[CREATE], outcomes(app)[`administrator|${theirs.account_id}`]], ['applied', 'not_needed']);
  assert.equal(writes(sim).filter((r) => r.method === 'POST').length, 0);
  assert.equal([...sim.accounts.values()].filter((a) => a.name === spec.name).length, 1, 'the one already there is used');
  assert.deepEqual(peopleOn(sim, theirs.account_id), [['Wes New', 'Administrator']]);
});

test('an administrator is not added when the account found already has another one', async (t) => {
  const { app, sim } = await setup(t);
  const input = await build(app, WILLOW, RULED_OUT);
  const spec = (await app.previewReview({ facility: WILLOW, answers: RULED_OUT.answers })).items.find((i) => i.key === CREATE).action.account;
  const theirs = sim.route('POST', new URL('http://x/api/v1/accounts'), spec)[1];
  sim.route('POST', new URL('http://x/api/v1/contacts'), { account_id: theirs.account_id, name: 'Jo Other', title: 'Administrator' });
  await app.submitReview(input);
  assert.equal(outcomes(app)[`administrator|${theirs.account_id}`], 'not_attempted');
  assert.deepEqual(peopleOn(sim, theirs.account_id), [['Jo Other', 'Administrator']]);
});

test('two accounts kept for billing never lead to two new accounts, even when the first is not stored as sent', async (t) => {
  const { app, sim } = await setup(t, (data) => { data.accounts.push({ ...data.accounts.find((a) => a.account_id === 'A-TIFFIN'), account_id: 'A-TIFFIN-2' }); });
  const both = { 'parent|A-TIFFIN': 'update', 'parent|A-TIFFIN-2': 'update' };
  sim.ignoreFields = ['billing_street'];
  await submit(app, 'bellhaven-of-tiffin', { choices: both });
  assert.deepEqual(outcomes(app), { 'parent|A-TIFFIN': 'failed', 'parent|A-TIFFIN-2': 'not_attempted' });
  assert.equal(madeHere(sim).length, 1);
});

test('an account kept for billing follows when the account it points to is marked as a duplicate', async (t) => {
  const OWOSSO = 'bellhaven-of-owosso';
  const { app, sim } = await setup(t, (data) => { data.accounts.push({ ...data.accounts.find((a) => a.account_id === 'A-OWO-1'), account_id: 'A-OWO-H', parent_id: 'P-CEDAR', lifetime_revenue: 500, outstanding_ar: 70 }); });
  await submit(app, OWOSSO, { choices: { 'parent|A-OWO-H': 'update' } });
  assert.equal(sim.accounts.get('A-OWO-H').chow_current_account, 'A-OWO-1');
  await submit(app, OWOSSO, { keep: 'A-OWO-2', note: 'This one has the contract.', choices: { 'duplicate|A-OWO-1': 'update', 'parent|A-OWO-H': 'update' } });
  assert.equal(sim.accounts.get('A-OWO-1').duplicate_of_account, 'A-OWO-2');
  assert.deepEqual([sim.accounts.get('A-OWO-H').chow_current_account, sim.accounts.get('A-OWO-H').parent_id], ['A-OWO-2', 'P-CEDAR']);
});

test('an interrupted submission sent again says what was not carried out', async (t) => {
  const { app, sim } = await setup(t);
  const input = await build(app, 'bellhaven-crossings-of-lima', { choices: { 'parent|A-LIMA': 'update', 'phone|A-LIMA': 'update', 'administrator|A-LIMA': 'update' } });
  const { addDecision } = app.store;
  let saved = 0;
  app.store.addDecision = (d) => { if (saved += 1, saved === 2) throw new Error('stopped'); return addDecision(d); };
  await assert.rejects(app.submitReview(input), /stopped/);
  app.store.addDecision = addDecision;
  assert.deepEqual((await app.submitReview(input)).submission, { id: input.id, repeated: true, missing: 2 });
  assert.deepEqual(statuses(app, 'bellhaven-crossings-of-lima'), { phone: 'open', administrator: 'open' });
  await submit(app, 'bellhaven-crossings-of-lima', { choices: { 'phone|A-LIMA': 'update', 'administrator|A-LIMA': 'update' } });
  assert.equal(peopleOn(sim, 'A-LIMA').filter(([name]) => name === 'Lia New').length, 1);
});

test('what was left as it is stays decided when another change in the same submission alters its evidence', async (t) => {
  const { app, data } = await setup(t, (d) => { d.accounts.find((a) => a.account_id === 'A-OWO-1').phone = '(555) 099-0000'; d.contacts = d.contacts.filter((c) => !/OWO/.test(c.contact_id)); });
  assert.ok(data);
  await submit(app, 'bellhaven-of-owosso', { keep: 'both', note: 'Two licences.', choices: { 'duplicate|A-OWO-2': 'keep', 'phone|A-OWO-1': 'update' } });
  assert.equal(find(app.getState(), 'duplicate|A-OWO-2').status, 'rejected');
  assert.equal((await app.runCheckNow('schedule')).summary.newlyOpen, 0);
});

test('after a billing stop no contact is moved onto that account either', async (t) => {
  const { app, sim } = await setup(t, (d) => {
    Object.assign(d.accounts.find((a) => a.account_id === 'A-OWO-2'), { duplicate_of_account: 'A-OWO-1', status: 'Inactive' });
    d.accounts.find((a) => a.account_id === 'A-OWO-1').parent_id = 'P-HARB';
  });
  const input = await build(app, 'bellhaven-of-owosso', { choices: { 'parent|A-OWO-1': 'update', 'contact_move|C-OWO-2': 'update' } });
  Object.assign(sim.accounts.get('A-OWO-1'), { lifetime_revenue: 900, outstanding_ar: 40 });
  await app.submitReview(input);
  assert.deepEqual(outcomes(app), { 'parent|A-OWO-1': 'failed', 'contact_move|C-OWO-2': 'not_attempted' });
  assert.equal(writes(sim).length, 0);
});

test('"leave both" replaces an earlier choice of the record to keep, also for a dependent step', async (t) => {
  const OWOSSO = 'bellhaven-of-owosso';
  const { app, sim } = await setup(t, (d) => {
    const one = d.accounts.find((a) => a.account_id === 'A-OWO-1');
    d.accounts.push({ ...one, account_id: 'A-OWO-H', parent_id: 'P-CEDAR', lifetime_revenue: 500, outstanding_ar: 70 });
    one.parent_id = 'P-HARB';
  });
  sim.failNext({ method: 'PATCH', path: '/api/v1/accounts/A-OWO-1', when: 'before' });
  await submit(app, OWOSSO, { keep: 'A-OWO-2', note: 'n', choices: { 'duplicate|A-OWO-1': 'update' } });
  const seen = await app.previewReview({ facility: OWOSSO, keep: 'both' });
  const link = seen.items.find((i) => i.key === 'parent|A-OWO-H');
  assert.equal(link.after, 'parent|A-OWO-1');
  await submit(app, OWOSSO, { keep: 'both', note: 'n', choices: { 'duplicate|A-OWO-2': 'keep', 'parent|A-OWO-1': 'update', 'parent|A-OWO-H': 'update' } });
  assert.deepEqual([sim.accounts.get('A-OWO-1').parent_id, sim.accounts.get('A-OWO-H').chow_current_account], ['P-BELL', 'A-OWO-1']);
});

test('a record already confirmed for another community is not offered as this one', async (t) => {
  const { app } = await setup(t, (d) => {
    const l = (id) => d.listings.find((x) => x.id === id);
    const batavia = l('bellhaven-of-batavia');
    d.accounts.push({ ...d.accounts.find((a) => a.account_id === 'A-OTHER'), account_id: 'A-SHARED', name: 'Clinic House', billing_street: batavia.street, billing_city: batavia.city, billing_state: batavia.state, billing_zip: batavia.zip, phone: l('bellhaven-at-union-square').phone });
  });
  await submit(app, 'bellhaven-at-union-square', { answers: { 'A-SHARED': 'same' } });
  const seen = await app.previewReview({ facility: 'bellhaven-of-batavia' });
  assert.equal(seen.whatIf['A-SHARED'].same, null);
  await assert.rejects(app.previewReview({ facility: 'bellhaven-of-batavia', answers: { 'A-SHARED': 'same' } }), { message: /already/ });
});

test('a dependent step is carried out only while it is still what was approved', () => {
  const asked = { key: 'administrator|new:x', listingId: 'x', stance: 'change', crmValue: '(none)', siteValue: 'Wes', action: { type: 'create_contact', accountId: 'new:x', contact: { name: 'Wes' } } };
  const real = { ...asked, key: 'administrator|A-1', action: { ...asked.action, accountId: 'A-1' } };
  assert.equal(realise({ item: asked }, 'A-1', { items: [real] }).item, real);
  assert.deepEqual(realise({ item: asked }, 'A-1', { items: [] }), { item: real, gone: true });
  assert.match(realise({ item: asked }, 'A-1', { items: [{ ...real, crmValue: 'Someone Else (Administrator)' }] }).blocked, /different now/);
});

test('a duplicate is marked only with an explicit choice of the record to keep', async (t) => {
  const { app, sim } = await setup(t);
  const OLD = 'duplicate|A-PC-OLD';
  const seen = await app.previewReview({ facility: PC, answers: { 'A-PC-OLD': 'same' } });
  assert.deepEqual(seen.keep, { options: ['A-PC', 'A-PC-OLD'], recommended: 'A-PC' });
  await assert.rejects(submit(app, PC, { answers: { 'A-PC-OLD': 'same' }, choices: { [OLD]: 'update' } }), { status: 400, message: /which record to keep/ });
  await submit(app, PC, { answers: { 'A-PC-OLD': 'same' }, keep: 'A-PC', choices: { [OLD]: 'update', 'phone|A-PC': 'update' } });
  assert.deepEqual([sim.accounts.get('A-PC-OLD').duplicate_of_account, sim.accounts.get('A-PC-OLD').status], ['A-PC', 'Inactive']);
  assert.equal(sim.accounts.get('A-PC').phone, '(555) 010-0004');
  assert.deepEqual(mine(app, PC), []);
});

test('keeping the record the evidence ranks second moves the field choices to it', async (t) => {
  const { app, sim } = await setup(t);
  const picked = { answers: { 'A-PC-OLD': 'same' }, keep: 'A-PC-OLD' };
  const seen = await app.previewReview({ facility: PC, ...picked });
  assert.deepEqual(seen.items.filter((i) => i.when === 'now' && i.kind !== 'possible_match').map((i) => i.key).sort(), ['administrator|A-PC-OLD', 'duplicate|A-PC', 'name|A-PC-OLD', 'parent|A-PC-OLD', 'phone|A-PC-OLD']);
  const choices = { 'duplicate|A-PC': 'update', 'parent|A-PC-OLD': 'update' };
  await assert.rejects(submit(app, PC, { ...picked, choices }), { status: 400, message: /recommendation/ });
  await submit(app, PC, { ...picked, choices, note: 'The older record holds the contract.' });
  assert.equal(sim.accounts.get('A-PC').duplicate_of_account, 'A-PC-OLD');
  assert.equal(sim.accounts.get('A-PC-OLD').parent_id, 'P-BELL');
});

test('a duplicate is not attempted when the record to keep could not be corrected, and the choice of record is remembered', async (t) => {
  const { app, sim } = await setup(t);
  sim.failNext({ method: 'PATCH', path: '/api/v1/accounts/A-PC-OLD', when: 'before' });
  await submit(app, PC, { answers: { 'A-PC-OLD': 'same' }, keep: 'A-PC-OLD', note: 'The older record holds the contract.', choices: { 'duplicate|A-PC': 'update', 'parent|A-PC-OLD': 'update', 'phone|A-PC-OLD': 'update' } });
  const result = outcomes(app);
  assert.deepEqual([result['parent|A-PC-OLD'], result['phone|A-PC-OLD'], result['duplicate|A-PC']], ['failed', 'applied', 'not_attempted']);
  assert.equal(sim.accounts.get('A-PC').duplicate_of_account, '');

  await app.runCheckNow('schedule');
  const left = find(app.getState(), 'duplicate|A-PC');
  assert.equal(left.status, 'open');
  assert.match(left.reopened, /not attempted/);
  await submit(app, PC, { keep: 'A-PC-OLD', note: 'Second try.', choices: { 'duplicate|A-PC': 'update', 'parent|A-PC-OLD': 'update' } });
  assert.equal(sim.accounts.get('A-PC').duplicate_of_account, 'A-PC-OLD');
});

test('when billing stops a parent change, nothing else is written to that account', async (t) => {
  const { app, sim } = await setup(t);
  const input = await build(app, 'bellhaven-crossings-of-lima', { choices: { 'parent|A-LIMA': 'update', 'phone|A-LIMA': 'update', 'administrator|A-LIMA': 'update' } });
  // An unpaid balance appears between the review and the click.
  sim.accounts.get('A-LIMA').outstanding_ar = 500;
  await app.submitReview(input);
  assert.deepEqual(outcomes(app), { 'parent|A-LIMA': 'failed', 'phone|A-LIMA': 'not_attempted', 'administrator|A-LIMA': 'not_attempted' });
  assert.equal(writes(sim).length, 0);
});

test('an account with billing history is offered only the keep-and-create change', async (t) => {
  const { app, sim } = await setup(t);
  const seen = await app.previewReview({ facility: 'bellhaven-of-tiffin', answers: {} });
  assert.deepEqual(seen.items.map((i) => [i.action.type, i.when]), [['chow', 'now'], ['create_contact', 'with']]);
  await submit(app, 'bellhaven-of-tiffin', { choices: { 'parent|A-TIFFIN': 'update' } });
  const old = sim.accounts.get('A-TIFFIN');
  assert.equal(old.parent_id, 'P-CEDAR');
  assert.equal(sim.accounts.get(old.chow_current_account).parent_id, 'P-BELL');
  assert.deepEqual(mine(app, 'bellhaven-of-tiffin').map((i) => [i.kind, i.status]), [['administrator', 'open']]);
});

test('flagging an account and linking it to a new operator cannot both be chosen', async (t) => {
  const { app } = await setup(t);
  const both = { 'not_listed|A-SAND': 'update', 'possible_successor|A-SAND|A-SAND-NEW': 'update' };
  await assert.rejects(submit(app, 'account:A-SAND', { choices: both }), { status: 400, message: /"Needs further investigation".*not both/ });
  await submit(app, 'account:A-SAND', { choices: { 'possible_successor|A-SAND|A-SAND-NEW': 'unresolved', 'not_listed|A-SAND': 'update' }, note: 'Asked the new operator.' });
  assert.deepEqual(statuses(app, 'account:A-SAND'), { possible_successor: 'unresolved' });
});

test('a submission that is out of date is refused whole', async (t) => {
  const { app, sim, data } = await setup(t);
  const input = await build(app, WILLOW, { answers: { 'A-WILLOW': 'same' }, choices: WILLOW_CHOICES, note: 'n' });
  data.listings.find((l) => l.id === WILLOW).administrator = 'Someone Else';
  await app.runCheckNow('schedule');
  await assert.rejects(app.submitReview(input), { status: 409 });
  assert.equal(app.getState().history.length, 0);
  assert.equal(writes(sim).length, 0);
});

test('the same submission sent twice is carried out once', async (t) => {
  const { app, sim } = await setup(t);
  const input = await build(app, WILLOW, { answers: { 'A-WILLOW': 'same' }, choices: WILLOW_CHOICES, note: 'n' });
  const [first, second] = await Promise.all([app.submitReview(input), app.submitReview(input)]);
  assert.deepEqual([first.submission.repeated, second.submission.repeated], [false, true]);
  assert.equal(app.getState().history.length, 4);
  assert.equal(writes(sim).length, 2);
});

test('with writes switched off nothing is sent, then or later', async (t) => {
  const data = world();
  withWillow(data);
  const log = [];
  const app = await createApp(testConfig({ target: 'live' }), { crm: liveClient(seededSimulator(data), log), fetchText: fakeSite(data.listings).fetchText });
  t.after(() => app.close());
  await app.runCheckNow('manual');
  await submit(app, WILLOW, { answers: { 'A-WILLOW': 'same' }, choices: WILLOW_CHOICES, note: 'n' });
  await app.runCheckNow('schedule');
  assert.deepEqual(outcomes(app), { [`possible_match|${WILLOW}|A-WILLOW`]: 'local', 'name|A-WILLOW': 'none', 'phone|A-WILLOW': 'not_sent', 'administrator|A-WILLOW': 'not_sent' });
  assert.deepEqual(statuses(app, WILLOW), { name: 'rejected', phone: 'open', administrator: 'open', possible_match: 'approved' });
  assert.ok(log.every((r) => r.method === 'GET'));
});

test('with writes switched off a dependent step is not attempted, and nothing is sent', async (t) => {
  const data = world();
  withWillow(data);
  const log = [];
  const app = await createApp(testConfig({ target: 'live' }), { crm: liveClient(seededSimulator(data), log), fetchText: fakeSite(data.listings).fetchText });
  t.after(() => app.close());
  await app.runCheckNow('manual');
  await submit(app, WILLOW, RULED_OUT);
  assert.deepEqual([outcomes(app)[CREATE], outcomes(app)[`administrator|new|${WILLOW}`]], ['not_sent', 'not_attempted']);
  assert.match(app.getState().history.find((d) => d.kind === 'administrator').error, /nothing was sent/);
  assert.ok(log.every((r) => r.method === 'GET'));
});

test('over HTTP: only from the dashboard page, only for the review on screen, and bad input gets an answer', async (t) => {
  const { app } = await setup(t);
  const reviews = createReviews(app);
  const server = createServer(app, reviews);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const post = async (path, body, headers = { 'X-Requested-With': 'dashboard' }) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  const input = await build(app, WILLOW, { answers: { 'A-WILLOW': 'same' } });
  assert.equal((await post('/api/review/submit', input, {})).status, 403);
  assert.equal((await post('/api/review/submit', { ...input, review: 'rehearsal-1' })).status, 409);
  for (const body of [null, [], 'text', { facility: 'nope' }, { ...input, answers: 'x' }, { ...input, answers: [null] }, { ...input, answers: [{ ...input.answers[0], accountId: ['A-WILLOW'] }] }, { ...input, answers: [], choices: [] }, { ...input, id: '' }]) {
    const { status } = await post('/api/review/submit', body);
    assert.ok(status >= 400 && status < 500, `${JSON.stringify(body)} gave ${status}`);
  }
  for (const body of [null, {}, { facility: WILLOW, answers: [] }, { facility: WILLOW, answers: { 'A-WILLOW': 'maybe' } }, { facility: WILLOW, keep: 'A-WILLOW' }]) {
    const { status } = await post('/api/review/preview', body);
    assert.ok(status >= 400 && status < 500, `${JSON.stringify(body)} gave ${status}`);
  }
  assert.equal(app.getState().history.length, 0);
  const ok = await post('/api/review/submit', { ...input, review: 'saved' });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.state.history.length, 1);
});
