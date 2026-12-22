'use strict';
// The server is started on a loopback port; every outbound request is answered by a fake fetch.
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createServer } = require('../src/server');
const { openDb } = require('../src/db');
const { runCheck, sources } = require('../src/pipeline');
const { operator, account, elsewhere, links, directoryPage, communityPage } = require('./fixtures');

const TOKEN = 'invented-token-5f3a9c';
const CONFIG = { siteUrl: 'https://site.invalid', crmBase: 'https://crm.invalid/api/v1', crmToken: TOKEN };

/** Replaces global fetch with an invented website and CRM, recording every call. */
function fakeOutside(t, { crmStatus = 200, crmError } = {}) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url, ...init });
    const { host, pathname } = new URL(url);
    let body;
    if (host === 'crm.invalid') {
      if (crmError) throw new Error(crmError);
      if (crmStatus !== 200) return { ok: false, status: crmStatus, text: async () => `bad token ${TOKEN}` };
      const data = pathname.endsWith('/accounts') ? [operator(), account({ ...elsewhere })] : [];
      body = JSON.stringify({ data, total: data.length });
    } else if (pathname === '/communities') body = directoryPage(['fernhollow']);
    else if (pathname === '/communities/fernhollow') body = communityPage();
    else body = links(['fernhollow']);
    return { ok: true, status: 200, text: async () => body };
  });
  return calls;
}

async function start(t, source = sources(CONFIG)) {
  const db = openDb(':memory:');
  const server = createServer({ db, source });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    db.close();
  });
  const { port } = server.address();
  const host = `127.0.0.1:${port}`;

  function request(path, { method = 'GET', headers = {}, body } = {}) {
    return new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, path, method, headers: { Host: host, ...headers }, agent: false }, res => {
        let text = '';
        res.on('data', chunk => { text += chunk; });
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
      });
      req.on('error', reject);
      req.end(body);
    });
  }
  const post = (path, payload, headers = {}) => request(path, {
    method: 'POST', body: JSON.stringify(payload),
    headers: { Origin: `http://${host}`, 'Content-Type': 'application/json', ...headers },
  });
  return { db, host, port, request, post };
}

/** Lets a run started through the API finish. */
async function finished(app) {
  for (let i = 0; i < 1000; i++) {
    const state = JSON.parse((await app.request('/api/state')).text);
    if (!state.step && state.lastRun && state.lastRun.status !== 'running') return state;
    await new Promise(resolve => setImmediate(resolve));
  }
  throw new Error('run did not finish');
}

async function seeded(t) {
  const calls = fakeOutside(t);
  const app = await start(t);
  await runCheck(app.db, sources(CONFIG));
  calls.length = 0;
  return { app, calls, fingerprint: app.db.listProposals()[0].fingerprint };
}

describe('POST protection', () => {
  const refused = [
    ['no Origin', { 'Content-Type': 'application/json' }],
    ['a foreign Origin', { Origin: 'http://attacker.invalid', 'Content-Type': 'application/json' }],
    ['the "null" Origin', { Origin: 'null', 'Content-Type': 'application/json' }],
    ['an https Origin', { Origin: 'https://HOST', 'Content-Type': 'application/json' }],
    ['no content type', { Origin: 'http://HOST' }],
    ['a form content type', { Origin: 'http://HOST', 'Content-Type': 'application/x-www-form-urlencoded' }],
    ['a plain text content type', { Origin: 'http://HOST', 'Content-Type': 'text/plain' }],
  ];
  for (const [title, template] of refused) {
    test(`refuses ${title} and changes nothing`, async t => {
      const { app, calls, fingerprint } = await seeded(t);
      const headers = Object.fromEntries(Object.entries(template).map(([k, v]) => [k, v.replace('HOST', app.host)]));
      const before = app.db.state();
      for (const path of ['/api/decision', '/api/run']) {
        const res = await app.request(path, { method: 'POST', headers, body: JSON.stringify({ fingerprint, decision: 'approved' }) });
        assert.equal(res.status, 403, path);
      }
      assert.deepEqual(app.db.state(), before);
      assert.equal(calls.length, 0);
    });
  }

  test('a same-origin JSON approval is saved locally and sends nothing outward', async t => {
    const { app, calls, fingerprint } = await seeded(t);
    const res = await app.post('/api/decision', { fingerprint, decision: 'approved' });
    assert.equal(res.status, 200);
    assert.equal(app.db.listProposals()[0].status, 'approved');
    assert.equal(calls.length, 0);
  });

  for (const [title, payload] of [
    ['an unknown proposal', { fingerprint: 'nope', decision: 'approved' }],
    ['an unknown decision', { fingerprint: 'nope', decision: 'delete' }],
    ['an oversized body', { fingerprint: 'x'.repeat(5000), decision: 'approved' }],
  ]) {
    test(`answers 409 to ${title}`, async t => {
      const app = await start(t);
      assert.equal((await app.post('/api/decision', payload)).status, 409);
    });
  }

  test('a run started over the API reads with GET only, and a second is refused', async t => {
    const calls = fakeOutside(t);
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const real = sources(CONFIG);
    const app = await start(t, { ...real, listings: async () => { await gate; return real.listings(); } });
    assert.equal((await app.post('/api/run', {})).status, 202);
    assert.equal((await app.post('/api/run', {})).status, 409);
    release();
    assert.equal((await finished(app)).lastRun.status, 'success');
    assert.ok(calls.some(c => c.url.startsWith(CONFIG.crmBase)));
    assert.deepEqual([...new Set(calls.map(c => c.method))], ['GET']);
    assert.ok(calls.every(c => c.body === undefined));
  });

  test('the token is sent to the CRM only, never to the website', async t => {
    const calls = fakeOutside(t);
    const app = await start(t);
    await runCheck(app.db, sources(CONFIG));
    for (const call of calls) {
      const isCrm = new URL(call.url).host === 'crm.invalid';
      assert.equal(call.headers?.Authorization, isCrm ? `Bearer ${TOKEN}` : undefined, call.url);
    }
  });
});

describe('Host header', () => {
  for (const [title, host] of [
    ['a foreign name', () => 'attacker.invalid'],
    ['a foreign name with the right port', port => `attacker.invalid:${port}`],
    ['the wrong port', port => `127.0.0.1:${port + 1}`],
    ['no port', () => '127.0.0.1'],
  ]) {
    test(`refuses ${title}`, async t => {
      const app = await start(t);
      const headers = { Host: host(app.port) };
      for (const path of ['/', '/api/state']) assert.equal((await app.request(path, { headers })).status, 403, path);
      const res = await app.post('/api/run', {}, { ...headers, Origin: `http://${headers.Host}` });
      assert.equal(res.status, 403);
      assert.equal(app.db.state().lastRun, null);
    });
  }

  test('accepts localhost on the listening port', async t => {
    const app = await start(t);
    assert.equal((await app.request('/api/state', { headers: { Host: `localhost:${app.port}` } })).status, 200);
  });
});

describe('what is served', () => {
  test('/api/state has no token after a successful run', async t => {
    const { app } = await seeded(t);
    const res = await app.request('/api/state');
    assert.equal(res.status, 200);
    assert.equal(JSON.parse(res.text).lastRun.status, 'success');
    assert.ok(!res.text.includes(TOKEN));
    assert.ok(!/authorization|bearer/i.test(res.text));
  });

  for (const [title, outside, message] of [
    ['the CRM rejects the token', { crmStatus: 401 }, /HTTP 401/],
    ['the request error quotes the token', { crmError: `header Bearer ${TOKEN} invalid` }, /network error/],
  ]) {
    test(`/api/state has no token when ${title}`, async t => {
      fakeOutside(t, outside);
      t.mock.timers.enable({ apis: ['setTimeout'] });
      const app = await start(t);
      let done = false;
      const run = runCheck(app.db, sources(CONFIG)).finally(() => { done = true; });
      while (!done) { // skip the retry pauses without waiting in real time
        t.mock.timers.tick(2000);
        await new Promise(resolve => setImmediate(resolve));
      }
      await run;
      const res = await app.request('/api/state');
      assert.match(JSON.parse(res.text).lastRun.message, message);
      assert.ok(!res.text.includes(TOKEN));
    });
  }

  test('pages carry a same-origin content security policy', async t => {
    const app = await start(t);
    const res = await app.request('/');
    assert.equal(res.status, 200);
    assert.match(res.headers['content-security-policy'], /default-src 'self'/);
  });

  for (const path of ['/.env', '/../.env', '/%2e%2e/.env', '/src/config.js', '/constructor']) {
    test(`does not serve ${path}`, async t => {
      const app = await start(t);
      assert.equal((await app.request(path)).status, 404);
    });
  }
});
