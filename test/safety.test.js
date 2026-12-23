'use strict';
// Nothing in this project may be able to write to the CRM.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { get } = require('../src/http');
const { crmReader } = require('../src/crm');

const SRC = path.join(__dirname, '..', 'src');
const sourceFiles = () => fs.readdirSync(SRC, { recursive: true })
  .filter(file => /\.(c|m)?[jt]s$/.test(file))
  .map(file => ({ file: file.replaceAll('\\', '/'), code: fs.readFileSync(path.join(SRC, file), 'utf8') }));
const filesMatching = pattern => sourceFiles().filter(s => pattern.test(s.code)).map(s => s.file);

const ok = body => ({ ok: true, status: 200, text: async () => body });

test('get sends GET with the caller headers', async () => {
  const calls = [];
  await get('https://crm.invalid/api/v1/accounts', {
    headers: { Authorization: 'Bearer test-token' },
    fetchImpl: async (url, init) => { calls.push(init); return ok('{}'); },
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'GET');
  assert.equal(calls[0].body, undefined);
  assert.deepEqual(calls[0].headers, { Authorization: 'Bearer test-token' });
});

test('get cannot be talked into another method or a body', async () => {
  let init;
  await get('https://crm.invalid/api/v1/accounts', {
    method: 'DELETE', body: '{"status":"Inactive"}',
    fetchImpl: async (url, options) => { init = options; return ok(''); },
  });
  assert.equal(init.method, 'GET');
  assert.equal(init.body, undefined);
});

test('get stays on GET when it retries', async () => {
  const methods = [];
  await assert.rejects(get('https://crm.invalid/x', {
    retryDelayMs: 0,
    fetchImpl: async (url, init) => { methods.push(init.method); return { ok: false, status: 503 }; },
  }));
  assert.deepEqual(methods, ['GET', 'GET', 'GET']);
});

test('only src/http.js refers to fetch', () => {
  assert.deepEqual(filesMatching(/\bfetch\b/), ['http.js']);
});

test('src loads no other module that could send a request', () => {
  const allowed = new Set(['node:path', 'node:fs', 'node:crypto', 'node:sqlite', 'node:http']);
  for (const { file, code } of sourceFiles()) {
    for (const [, specifier] of code.matchAll(/require\(\s*([^)]*?)\s*\)/g)) {
      const name = specifier.replace(/^['"]|['"]$/g, '');
      assert.ok(name.startsWith('./') || allowed.has(name), `${file} requires ${specifier}`);
    }
  }
  assert.deepEqual(filesMatching(/\bimport\s*\(|^\s*import\s|\b(XMLHttpRequest|WebSocket|EventSource)\b/m), []);
});

test('node:http is used only by the local server, and only to listen', () => {
  assert.deepEqual(filesMatching(/require\(\s*['"]node:http['"]\s*\)/), ['server.js']);
  const server = sourceFiles().find(s => s.file === 'server.js').code;
  const used = [...server.matchAll(/(?<![\w.\/])http\.(\w+)/g)].map(m => m[1]);
  assert.deepEqual([...new Set(used)], ['createServer']);
});

test('crmReader exposes read methods only', () => {
  const reader = crmReader({ crmBase: 'https://crm.invalid/api/v1', crmToken: 'test-token' }, async () => '');
  assert.deepEqual(Object.keys(reader).sort(), ['accounts', 'contacts']);
});
