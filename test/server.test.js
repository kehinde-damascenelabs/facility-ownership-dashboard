import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import http from 'node:http';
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
});

// fetch() tidies a path before sending it, so these go out as raw requests.
const raw = (base, path, headers = {}) => new Promise((resolve, reject) => {
  const { hostname, port } = new URL(base);
  const req = http.request({ host: hostname, port, path, headers }, (res) => {
    let body = '';
    res.on('data', (chunk) => { body += chunk; });
    res.on('end', () => resolve({ status: res.statusCode, body }));
  });
  req.on('error', reject);
  req.end();
});

test('files outside the dashboard\'s own folder are never served', async (t) => {
  const { base } = await start(t);
  for (const path of ['/../package.json', '/..%2fpackage.json', '/%2e%2e/package.json', '/../src/config.js', '/..\\package.json', '/app.js/../../package.json']) {
    const res = await raw(base, path);
    assert.equal(res.status, 404, path);
    assert.ok(!res.body.includes('facility-ownership-review'), path);
  }
  assert.equal((await raw(base, '/app.js')).status, 200, 'its own files are');
});

test('a request addressed to another host name is refused', async (t) => {
  const { base } = await start(t);
  assert.equal((await raw(base, '/api/state', { Host: 'evil.invalid' })).status, 403);
  assert.equal((await raw(base, '/', { Host: 'evil.invalid:4320' })).status, 403);
  assert.equal((await raw(base, '/api/state', { Host: `localhost:${new URL(base).port}` })).status, 200);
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
  // Valid JSON that is not an object used to crash the request.
  for (const body of [null, [], 'text', 7]) {
    const res = await post('/api/decide', body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.match((await res.json()).error, /needs an item, its fingerprint and a decision/);
  }
});
