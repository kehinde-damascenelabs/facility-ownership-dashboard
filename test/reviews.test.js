// Reset review and Return to saved review, on real files in a temporary folder.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';
import { createReviews } from '../src/reviews.js';
import { createServer } from '../src/server.js';
import { CrmSimulator } from '../src/crm/simulator.js';
import { world, fakeSite, testConfig, find } from './helpers/world.js';
import { decide } from './helpers/decide.js';

const PHONE = 'phone|A-GOSHEN';
const LOOKALIKE = 'possible_match|bellhaven-at-union-square|A-UNION';
const CREATE = 'create_account|bellhaven-at-union-square';

function filesFor(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-'));
  const config = testConfig({ dataDir: dir, dbPath: path.join(dir, 'review.db'), simStorePath: path.join(dir, 'crm-simulator.json') });
  const data = world();
  // With no phone to compare, the look-alike record is a question and not a clear mismatch.
  data.accounts.find((a) => a.account_id === 'A-UNION').phone = '';
  const seeding = new CrmSimulator({ storePath: config.simStorePath });
  seeding.seed({ accounts: data.accounts, contacts: data.contacts });
  // Everything opened on these files is closed before they are removed.
  const open = [];
  t.after(async () => {
    for (const close of open.reverse()) await close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { dir, config, open, fetchText: fakeSite(data.listings).fetchText };
}

async function launch({ config, fetchText, open }) {
  const app = await createApp(config, { fetchText });
  const reviews = createReviews(app, { fetchText });
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    await reviews.close();
    await app.close();
  };
  open.push(close);
  return { app, reviews, close };
}

const statuses = (state) => state.items.map((i) => `${i.key} ${i.status}`).sort();
const goshen = (state) => state.accounts.find((a) => a.account_id === 'A-GOSHEN').phone;
// Everything a review holds. The check's own records are left out of nothing.
const held = ({ items, history, accounts, latestRun }) => JSON.stringify({ items, history, accounts, latestRun });

async function decidedReview(t) {
  const files = filesFor(t);
  const first = await launch(files);
  await first.app.runCheckNow('manual');
  const pristine = statuses(first.reviews.getState());
  const originalPhone = goshen(first.reviews.getState());
  await decide(first.reviews, PHONE, 'approve');
  await decide(first.reviews, LOOKALIKE, 'reject', 'Different street, phone and administrator.');
  await decide(first.reviews, CREATE, 'approve');
  await decide(first.reviews, 'phone|A-LIMA', 'reject', 'Waiting to hear back.');
  return { files, ...first, pristine, originalPhone };
}

test('a launch opens the saved review; a reset opens a rehearsal from before any decision', async (t) => {
  const { reviews, pristine, originalPhone } = await decidedReview(t);
  const saved = reviews.getState();
  assert.deepEqual(saved.review, { id: 'saved', rehearsal: false, canReset: true });
  assert.equal(saved.history.length, 5);
  assert.notEqual(goshen(saved), originalPhone);

  await reviews.reset();
  const rehearsal = reviews.getState();
  assert.equal(rehearsal.review.rehearsal, true);
  assert.deepEqual(rehearsal.history, [], 'a rehearsal starts with no History');
  assert.deepEqual(statuses(rehearsal), pristine, 'approved, rejected and unresolved items are open again and dependants wait');
  assert.equal(goshen(rehearsal), originalPhone);
  assert.equal(rehearsal.simulator.seededAt, saved.simulator.seededAt);
});

test('what is decided in a rehearsal stays there, and returning brings back the saved review exactly', async (t) => {
  const { app, reviews, files, originalPhone } = await decidedReview(t);
  const before = held(reviews.getState());
  const crmBefore = fs.readFileSync(files.config.simStorePath, 'utf8');

  await reviews.reset();
  // Changes and a create made before can be rehearsed again.
  assert.equal((await decide(reviews, PHONE, 'approve')).apply.status, 'applied');
  await decide(reviews, LOOKALIKE, 'reject', 'Rehearsing the same answer.');
  const create = await decide(reviews, CREATE, 'approve');
  assert.equal(create.apply.status, 'applied');
  assert.match(create.apply.steps.join(' '), /Creating account/);
  assert.equal(reviews.getState().history.length, 4);
  assert.notEqual(goshen(reviews.getState()), originalPhone);
  assert.equal(app.store.decisions('bellhaven').length, 5, 'the saved decisions are untouched');
  assert.equal(fs.readFileSync(files.config.simStorePath, 'utf8'), crmBefore, 'and so is the saved CRM file');

  await reviews.reset();
  assert.deepEqual(reviews.getState().history, [], 'resetting again clears the rehearsal History');
  await reviews.returnToSaved();
  assert.equal(held(reviews.getState()), before);
  assert.equal(fs.readFileSync(files.config.simStorePath, 'utf8'), crmBefore);
});

test('a fresh launch after a rehearsal opens the saved review', async (t) => {
  const { reviews, close, files } = await decidedReview(t);
  const before = held(reviews.getState());
  await reviews.reset();
  await decide(reviews, PHONE, 'approve');
  await close();

  const second = await launch(files);
  assert.equal(second.reviews.getState().review.id, 'saved');
  assert.equal(held(second.reviews.getState()), before);
  await second.reviews.reset();
  assert.equal(fs.readdirSync(path.join(files.dir, 'rehearsals')).length, 1, 'folders of earlier rehearsals are removed');
});

test('a page drawn for one review cannot record in another', async (t) => {
  const { reviews } = await decidedReview(t);
  const item = find(reviews.getState(), 'phone|A-LIMA');
  const input = { id: 'from-an-old-tab', facility: item.reviewKey, choices: [{ key: item.key, fingerprint: item.fingerprint, choice: 'keep' }], note: 'From an old tab.' };
  await reviews.reset();
  const rehearsalId = reviews.getState().review.id;
  await assert.rejects(async () => reviews.submitReview({ ...input, review: 'saved' }), { status: 409 });
  await assert.rejects(async () => reviews.submitReview(input), { status: 409 });
  assert.throws(() => reviews.runCheckNow('manual', 'saved'), { status: 409 });
  await reviews.returnToSaved();
  await assert.rejects(async () => reviews.submitReview({ ...input, review: rehearsalId }), { status: 409 });
  assert.equal(reviews.getState().history.length, 5);
});

test('reset and return work over HTTP, and only from the dashboard page', async (t) => {
  const { app, reviews, files } = await decidedReview(t);
  const server = createServer(app, reviews);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  files.open.push(async () => { server.closeAllConnections(); server.close(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (url, headers = { 'X-Requested-With': 'dashboard' }) => fetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: '{}' });

  assert.equal((await post('/api/review/reset', {})).status, 403);
  assert.equal(reviews.getState().review.id, 'saved');
  const reset = await (await post('/api/review/reset')).json();
  assert.equal(reset.state.review.rehearsal, true);
  assert.equal(reset.state.history.length, 0);
  const returned = await (await post('/api/review/return')).json();
  assert.equal(returned.state.review.id, 'saved');
  assert.equal(returned.state.history.length, 5);
});

test('there is no reset for the live CRM', async (t) => {
  const app = await createApp(testConfig({ target: 'live' }), { crm: { allowWrites: false } });
  const reviews = createReviews(app);
  t.after(async () => { await reviews.close(); await app.close(); });
  assert.equal(reviews.getState().review.canReset, false);
  await assert.rejects(reviews.reset(), { status: 400 });
});
