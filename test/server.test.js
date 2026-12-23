import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { createServer } from '../src/server.js';
import { world, fakeSite, seededSimulator, testConfig, find } from './helpers/world.js';

async function start(t) {
  const data = world();
  const app = await createApp(testConfig(), { simulator: seededSimulator(data), fetchText: fakeSite(data.listings).fetchText });
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await new Promise((resolve) => server.close(resolve)); await app.close(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (path, body, headers = { 'X-Requested-With': 'dashboard' }) => fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  return { app, base, post };
}

test('the dashboard serves its page and its state', async (t) => {
  const { base } = await start(t);
  const page = await fetch(base + '/');
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Review Queue/);
  const state = await (await fetch(base + '/api/state')).json();
  assert.equal(state.hasSnapshot, false);
  assert.equal(state.mode.key, 'simulator');
  assert.equal((await fetch(base + '/../package.json')).status, 404);
  assert.equal((await fetch(base + '/%2e%2e/package.json')).status, 404);
});

test('Run Check and a decision work over HTTP', async (t) => {
  const { base, post } = await start(t);
  const run = await (await post('/api/run', {})).json();
  assert.equal(run.result.status, 'ok');
  assert.equal(run.state.items.length, 16);
  const item = find(run.state, 'phone|A-GOSHEN');
  const decided = await post('/api/decide', { key: item.key, fingerprint: item.fingerprint, decision: 'approve' });
  assert.equal(decided.status, 200);
  const body = await decided.json();
  assert.equal(body.apply.status, 'applied');
  assert.equal(find(body.state, 'phone|A-GOSHEN'), undefined);
  assert.equal(body.state.history[0].key, 'phone|A-GOSHEN');
  assert.equal((await fetch(base + '/api/state')).status, 200);
});

test('requests that do not come from the dashboard page are refused', async (t) => {
  const { post } = await start(t);
  assert.equal((await post('/api/run', {}, {})).status, 403);
  assert.equal((await post('/api/decide', { key: 'x' }, {})).status, 403);
});

test('bad input gets a clear answer, not a crash', async (t) => {
  const { post } = await start(t);
  await post('/api/run', {});
  const missing = await post('/api/decide', { key: 'nope', fingerprint: 'x', decision: 'approve' });
  assert.equal(missing.status, 404);
  const noReason = await post('/api/decide', { key: 'phone|A-GOSHEN', fingerprint: 'x', decision: 'reject' });
  assert.equal(noReason.status, 409);
  assert.match((await noReason.json()).error, /evidence for this item changed/);
});
