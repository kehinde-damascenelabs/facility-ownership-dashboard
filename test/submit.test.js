// One review and one submission per facility: what an answer would open up, what
// a submission carries out, and what each choice comes to.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { createReviews } from '../src/reviews.js';
import { createServer } from '../src/server.js';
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
  assert.deepEqual(different.map((i) => [i.kind, i.when]), [['create_account', 'next'], ['administrator', 'later'], ['not_listed', 'now']]);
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

test('"different facility" keeps its follow-up in the same row and leaves the new account for the next step', async (t) => {
  const { app, sim } = await setup(t);
  const CREATE = `create_account|${WILLOW}`;
  await assert.rejects(submit(app, WILLOW, { answers: { 'A-WILLOW': 'different' }, choices: { [CREATE]: 'update' } }), { status: 400, message: /depends on another step/ });
  assert.equal(app.getState().history.length, 0, 'the answer is not recorded either');

  await submit(app, WILLOW, { answers: { 'A-WILLOW': 'different' }, choices: { 'not_listed|A-WILLOW': 'update' } });
  assert.equal(sim.accounts.get('A-WILLOW').status, 'Needs Review');
  assert.deepEqual(statuses(app, WILLOW), { create_account: 'open', administrator: 'waiting', possible_match: 'rejected' });
  assert.ok(app.getState().history.every((d) => d.reviewKey === WILLOW));

  await submit(app, WILLOW, { choices: { [CREATE]: 'update' } });
  assert.deepEqual(statuses(app, WILLOW), { administrator: 'open', possible_match: 'rejected' });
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
  assert.deepEqual(seen.items.map((i) => [i.action.type, i.when]), [['chow', 'now'], ['none', 'later']]);
  await submit(app, 'bellhaven-of-tiffin', { choices: { 'parent|A-TIFFIN': 'update' } });
  const old = sim.accounts.get('A-TIFFIN');
  assert.equal(old.parent_id, 'P-CEDAR');
  assert.equal(sim.accounts.get(old.chow_current_account).parent_id, 'P-BELL');
  assert.deepEqual(mine(app, 'bellhaven-of-tiffin').map((i) => [i.kind, i.status]), [['administrator', 'open']]);
});

test('flagging an account and linking it to a new operator cannot both be chosen', async (t) => {
  const { app } = await setup(t);
  const both = { 'not_listed|A-SAND': 'update', 'possible_successor|A-SAND|A-SAND-NEW': 'update' };
  await assert.rejects(submit(app, 'account:A-SAND', { choices: both }), { status: 400, message: /not both/ });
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
  for (const body of [null, [], 'text', { facility: 'nope' }, { ...input, answers: 'x' }, { ...input, answers: [null] }, { ...input, answers: [], choices: [] }, { ...input, id: '' }]) {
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
