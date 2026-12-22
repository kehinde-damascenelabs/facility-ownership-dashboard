'use strict';
// Request helper, CRM paging and settings.
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const { get } = require('../src/http');
const { crmReader } = require('../src/crm');
const { loadConfig, port } = require('../src/config');

const answering = (...responses) => {
  const calls = [];
  const fetchImpl = async url => {
    calls.push(url);
    const next = responses[Math.min(calls.length, responses.length) - 1];
    if (next instanceof Error) throw next;
    return { ok: next === 200, status: next, text: async () => 'body' };
  };
  return { calls, fetchImpl };
};
const URL_WITH_QUERY = 'https://crm.invalid/api/v1/accounts?secret=abc';

describe('get', () => {
  for (const [title, first] of [['500', 500], ['429', 429], ['network error', new Error('boom')]]) {
    test(`retries after ${title}`, async () => {
      const { calls, fetchImpl } = answering(first, 200);
      assert.equal(await get(URL_WITH_QUERY, { fetchImpl, retryDelayMs: 0 }), 'body');
      assert.equal(calls.length, 2);
    });
  }

  for (const status of [401, 404]) {
    test(`does not retry ${status}, and reports the path without the query`, async () => {
      const { calls, fetchImpl } = answering(status);
      await assert.rejects(get(URL_WITH_QUERY, { fetchImpl, retryDelayMs: 0 }),
        { message: `GET /api/v1/accounts failed: HTTP ${status}` });
      assert.equal(calls.length, 1);
    });
  }

  test('gives up after three timeouts', async () => {
    const timeout = Object.assign(new Error('slow'), { name: 'TimeoutError' });
    const { calls, fetchImpl } = answering(timeout);
    await assert.rejects(get(URL_WITH_QUERY, { fetchImpl, retryDelayMs: 0 }), /failed: timed out/);
    assert.equal(calls.length, 3);
  });
});

describe('crmReader', () => {
  const config = { crmBase: 'https://crm.invalid/api/v1', crmToken: 'test-token' };
  const paging = (...pages) => {
    const urls = [];
    const fetchText = async url => { urls.push(url); return JSON.stringify(pages[urls.length - 1]); };
    return { urls, reader: crmReader(config, fetchText) };
  };

  const rows = (...ids) => ids.map(id => ({ account_id: id }));

  test('collects every page', async () => {
    const { urls, reader } = paging({ data: rows('a', 'b'), total: 3 }, { data: rows('c'), total: 3 });
    assert.deepEqual(await reader.accounts(), rows('a', 'b', 'c'));
    assert.deepEqual(urls, [1, 2].map(n => `${config.crmBase}/accounts?page=${n}&page_size=200`));
  });

  test('reads contacts from their own resource', async () => {
    const { urls, reader } = paging({ data: [], total: 0 });
    assert.deepEqual(await reader.contacts(), []);
    assert.match(urls[0], /\/contacts\?page=1/);
  });

  test('throws when the CRM runs out of rows early', async () => {
    const { reader } = paging({ data: rows('a'), total: 3 }, { data: [], total: 3 });
    await assert.rejects(reader.accounts(), /returned 1 of 3 accounts/);
  });

  for (const [title, second] of [['a repeated row', rows('b', 'c')], ['more rows than the total', rows('c', 'd')]]) {
    test(`throws when overlapping pages give ${title}`, async () => {
      const { reader } = paging({ data: rows('a', 'b'), total: 3 }, { data: second, total: 3 });
      await assert.rejects(reader.accounts(), /repeated accounts/);
    });
  }

  for (const [title, body] of [['no data list', { total: 1 }], ['no total', { data: [] }]]) {
    test(`throws on a response with ${title}`, async () => {
      await assert.rejects(paging(body).reader.accounts(), /Unexpected accounts response/);
    });
  }

  test('throws on a response that is not JSON', async () => {
    await assert.rejects(crmReader(config, async () => '<html>').accounts(), SyntaxError);
  });
});

describe('loadConfig', () => {
  const env = { BELLHAVEN_SITE_URL: 'https://site.invalid/', CRM_API_BASE: ' https://crm.invalid/api/v1// ', CRM_API_TOKEN: 'test-token' };

  test('trims spaces and trailing slashes', () => {
    assert.deepEqual(loadConfig(env), { siteUrl: 'https://site.invalid', crmBase: 'https://crm.invalid/api/v1', crmToken: 'test-token' });
  });

  for (const name of Object.keys(env)) {
    test(`names ${name} when it is blank`, () => {
      assert.throws(() => loadConfig({ ...env, [name]: '  ' }), new RegExp(`^Error: ${name} is not set`));
    });
    test(`refuses the example value for ${name}`, () => {
      assert.throws(() => loadConfig({ ...env, [name]: 'CHANGE_ME' }), /still has the example value/);
    });
  }

  test('refuses plain http to another computer, so the token is not sent in clear', () => {
    assert.throws(() => loadConfig({ ...env, CRM_API_BASE: 'http://crm.invalid/api/v1' }), /must start with https/);
  });

  test('allows plain http on this computer', () => {
    assert.equal(loadConfig({ ...env, CRM_API_BASE: 'http://127.0.0.1:9/api' }).crmBase, 'http://127.0.0.1:9/api');
  });

  test('refuses text that is not a web address', () => {
    assert.throws(() => loadConfig({ ...env, BELLHAVEN_SITE_URL: 'site' }), /not a web address/);
  });
});

describe('port', () => {
  const withPort = (t, value) => {
    const before = process.env.PORT;
    t.after(() => { if (before === undefined) delete process.env.PORT; else process.env.PORT = before; });
    process.env.PORT = value;
  };

  for (const [value, expected] of [['', 4310], ['0', 0], ['65535', 65535]]) {
    test(`PORT "${value}" gives ${expected}`, t => {
      withPort(t, value);
      assert.equal(port(), expected);
    });
  }

  for (const value of ['abc', '-1', '65536', '1.5']) {
    test(`PORT "${value}" is refused`, t => {
      withPort(t, value);
      assert.throws(port, /PORT must be/);
    });
  }
});
