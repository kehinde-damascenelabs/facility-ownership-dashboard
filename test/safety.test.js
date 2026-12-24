import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';
import { createCrmClient, WriteBlockedError } from '../src/crm/client.js';
import { loadConfig, describeMode, configProblems } from '../src/config.js';
import { request } from '../src/http.js';
import { world, fakeSite, seededSimulator, liveClient, directFetch, testConfig, find } from './helpers/world.js';

const decide = (app, key, decision = 'approve', reason = '') => app.decide({ key, fingerprint: find(app.getState(), key).fingerprint, decision, reason });

test('a client without write permission refuses every write before any network call', async () => {
  let calls = 0;
  const crm = createCrmClient({ baseUrl: 'http://crm.invalid/api/v1', token: 't', allowWrites: false, fetchImpl: async () => { calls += 1; throw new Error('should not be reached'); } });
  await assert.rejects(() => crm.createAccount({ name: 'x' }), WriteBlockedError);
  await assert.rejects(() => crm.updateAccount('A', { phone: 'x' }), WriteBlockedError);
  await assert.rejects(() => crm.createContact({ name: 'x' }), WriteBlockedError);
  await assert.rejects(() => crm.updateContact('C', { name: 'x' }), WriteBlockedError);
  assert.equal(calls, 0);
});

test('live writes need both the live target and the exact switch value', () => {
  const on = (env) => loadConfig(env).liveWritesEnabled;
  assert.equal(on({}), false, 'default is the simulator');
  assert.equal(loadConfig({}).target, 'simulator');
  assert.equal(on({ CRM_TARGET: 'live' }), false);
  assert.equal(on({ CRM_TARGET: 'live', CRM_LIVE_WRITES: 'true' }), false);
  assert.equal(on({ CRM_TARGET: 'live', CRM_LIVE_WRITES: 'on' }), false);
  assert.equal(on({ CRM_TARGET: 'simulator', CRM_LIVE_WRITES: 'enabled' }), false);
  assert.equal(on({ CRM_TARGET: 'live', CRM_LIVE_WRITES: 'enabled' }), true);
  assert.throws(() => loadConfig({ CRM_TARGET: 'production' }));
  assert.equal(describeMode(loadConfig({ CRM_TARGET: 'live' })).writes, false);
});

test('simulator and live keep their decisions in different folders', () => {
  const sim = loadConfig({ DATA_DIR: 'data' });
  const live = loadConfig({ DATA_DIR: 'data', CRM_TARGET: 'live' });
  assert.notEqual(sim.dbPath, live.dbPath);
  assert.match(sim.dbPath, /simulator/);
  assert.match(live.dbPath, /live/);
});

test('live CRM, writes off: an approval is saved, nothing is sent, and it must be approved again', async (t) => {
  const data = world();
  const log = [];
  const crm = liveClient(seededSimulator(data), log, { allowWrites: false });
  const app = await createApp(testConfig({ target: 'live' }), { crm, fetchText: fakeSite(data.listings).fetchText });
  t.after(() => app.close());
  assert.equal((await app.runCheckNow('manual')).status, 'ok');
  const { apply } = await decide(app, 'phone|A-GOSHEN');
  assert.equal(apply.status, 'not_sent');
  assert.deepEqual(log.filter((r) => r.method !== 'GET'), []);
  const item = find(app.getState(), 'phone|A-GOSHEN');
  assert.equal(item.status, 'open', 'it is not treated as done');
  assert.match(item.reopened, /never sent later/);
});

test('an approval saved in the experiment is not sent, or even counted, when the app later points at the live CRM with writes on', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-'));
  const dbPath = path.join(dir, 'shared.db');
  const data = world();

  // 1. The experiment: approve against the simulated CRM.
  const experiment = await createApp(testConfig({ dbPath }), { simulator: seededSimulator(data), fetchText: fakeSite(data.listings).fetchText });
  await experiment.runCheckNow('manual');
  await decide(experiment, 'phone|A-GOSHEN');
  await decide(experiment, 'parent|A-TIFFIN');
  await decide(experiment, 'possible_match|bellhaven-of-port-clinton|A-PC-OLD', 'approve', 'Confirmed in the rehearsal.');
  await experiment.close();

  // 2. Later: the same database, now pointed at a "live" CRM with writes enabled.
  const liveData = world();
  const log = [];
  const live = await createApp(testConfig({ dbPath, target: 'live', liveWritesEnabled: true }), { crm: liveClient(seededSimulator(liveData), log, { allowWrites: true }), fetchText: fakeSite(liveData.listings).fetchText });
  t.after(async () => { await live.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  await live.runCheckNow('manual');
  await live.runCheckNow('schedule');
  const state = live.getState();

  assert.deepEqual(log.filter((r) => r.method !== 'GET'), [], 'starting up and running checks sends no write');
  const phone = find(state, 'phone|A-GOSHEN');
  assert.equal(phone.status, 'open');
  assert.match(phone.reopened, /decided against the simulator CRM/);
  assert.equal(find(state, 'parent|A-TIFFIN').status, 'open');
  // Even a local confirmation from the rehearsal does not carry over.
  assert.equal(find(state, 'possible_match|bellhaven-of-port-clinton|A-PC-OLD').status, 'open');
  assert.ok(!state.items.some((i) => i.kind === 'duplicate' && i.accountId === 'A-PC-OLD'));

  // 3. Only a fresh click in the live environment sends anything.
  const { apply } = await decide(live, 'phone|A-GOSHEN');
  assert.equal(apply.status, 'applied');
  assert.deepEqual(log.filter((r) => r.method !== 'GET').map((r) => `${r.method} ${r.path}`), ['PATCH /api/v1/accounts/A-GOSHEN']);
});

test('the simulator is the only target that is written to by default', async (t) => {
  const data = world();
  const app = await createApp(testConfig(), { simulator: seededSimulator(data), fetchText: fakeSite(data.listings).fetchText });
  t.after(() => app.close());
  assert.equal(app.crm.allowWrites, true);
  assert.equal(app.mode.key, 'simulator');
  assert.match(app.sim.browserUrl, /^http:\/\/127\.0\.0\.1:\d+\/$/);
});

test('an empty simulator refuses to run a check and says how to fill it', async (t) => {
  const { CrmSimulator } = await import('../src/crm/simulator.js');
  const app = await createApp(testConfig(), { simulator: new CrmSimulator(), fetchText: fakeSite(world().listings).fetchText });
  t.after(() => app.close());
  const result = await app.runCheckNow('manual');
  assert.equal(result.status, 'failed');
  assert.match(result.error, /npm run sim:seed/);
});

// ---- the live-write switch, through the app's own wiring ----

// No client is handed in here: the app builds the live client itself, from the
// configuration, exactly as it does when started for real.
async function liveApp(t, liveWritesEnabled) {
  const data = world();
  const log = [];
  const config = testConfig({ target: 'live', liveWritesEnabled, liveCrm: { baseUrl: 'https://crm.invalid/api/v1', token: 'test-token' } });
  const app = await createApp(config, { crmFetch: directFetch(seededSimulator(data), log), fetchText: fakeSite(data.listings).fetchText });
  t.after(() => app.close());
  assert.equal((await app.runCheckNow('manual')).status, 'ok');
  return { app, sent: () => log.filter((r) => r.method !== 'GET').map((r) => `${r.method} ${r.path}`) };
}

test('with the switch off, the app\'s own live client cannot send a write', async (t) => {
  const { app, sent } = await liveApp(t, false);
  assert.equal(app.crm.allowWrites, false);
  assert.equal(app.mode.key, 'live-readonly');
  assert.equal((await decide(app, 'phone|A-GOSHEN')).apply.status, 'not_sent');
  assert.equal((await decide(app, 'parent|A-TIFFIN')).apply.status, 'not_sent');
  assert.deepEqual(sent(), []);
});

test('with the switch on, one approval sends exactly its own write', async (t) => {
  const { app, sent } = await liveApp(t, true);
  assert.equal(app.crm.allowWrites, true);
  assert.equal(app.mode.key, 'live-writes');
  assert.deepEqual(sent(), [], 'starting and checking sends nothing');
  assert.equal((await decide(app, 'phone|A-GOSHEN')).apply.status, 'applied');
  assert.deepEqual(sent(), ['PATCH /api/v1/accounts/A-GOSHEN']);
});

// ---- the token never reaches a message ----

const TOKEN = 'tok-SECRET-0123456789';

test('an error from the network library is never passed on, because it can quote a header', async () => {
  const fetchImpl = async () => { throw new TypeError(`Headers.append: "Bearer ${TOKEN}" is an invalid header value.`); };
  const failure = await request('https://crm.invalid/api/v1/accounts', { headers: { Authorization: `Bearer ${TOKEN}` }, fetchImpl, retries: 0, secrets: [TOKEN] }).catch((e) => e);
  assert.ok(!failure.message.includes(TOKEN));
  assert.ok(!failure.message.includes('crm.invalid'), 'nor the address');
  assert.match(failure.message, /^GET \/api\/v1\/accounts could not be reached \(the address or a request header is not valid; check the settings\)$/);
});

test('an error page that repeats the token or the address back is blanked before it is shown', async () => {
  const fetchImpl = async () => ({ ok: false, status: 401, text: async () => `Bad credentials: Bearer ${TOKEN} for https://crm.invalid/api` });
  const failure = await request('https://crm.invalid/api/v1/me', { fetchImpl, secrets: [TOKEN] }).catch((e) => e);
  assert.ok(!failure.message.includes(TOKEN));
  assert.ok(!failure.message.includes('crm.invalid'));
  assert.match(failure.message, /^GET \/api\/v1\/me answered 401: Bad credentials: Bearer \[hidden\] for https:\/\/\[hidden\]\/api$/);
});

test('a token far into a long, pretty-printed error page is still blanked, not cut in half', async () => {
  // 290 characters of padding put the token across the point where the text used to be cut.
  const body = `{\n  "detail": "${'x'.repeat(270)}",\n  "token": "${TOKEN}"\n}`;
  const fetchImpl = async () => ({ ok: false, status: 403, text: async () => body });
  const failure = await request('https://crm.invalid/api/v1/me', { fetchImpl, secrets: [TOKEN] }).catch((e) => e);
  for (let cut = 6; cut <= TOKEN.length; cut += 1) assert.ok(!failure.message.includes(TOKEN.slice(0, cut)), `no ${cut}-character piece of the token`);
  assert.ok(failure.message.length < 260);
});

test('the host is blanked with or without its port, in any letter case', async () => {
  const fetchImpl = async () => ({ ok: false, status: 502, text: async () => 'Upstream CRM.Invalid:8443 failed; retry at crm.invalid or CRM.INVALID' });
  const failure = await request('https://crm.invalid:8443/api/v1/me', { fetchImpl, retries: 0 }).catch((e) => e);
  assert.ok(!/crm\.invalid/i.test(failure.message), failure.message);
  assert.match(failure.message, /^GET \/api\/v1\/me answered 502: Upstream \[hidden\] failed; retry at \[hidden\] or \[hidden\]$/);
});

test('a refused connection is described by its code, without the address', async () => {
  const fetchImpl = async () => { throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('connect ECONNREFUSED 203.0.113.9:443'), { code: 'ECONNREFUSED' }) }); };
  const failure = await request('https://crm.invalid/api/v1/accounts', { fetchImpl, retries: 0 }).catch((e) => e);
  assert.equal(failure.message, 'GET /api/v1/accounts could not be reached (ECONNREFUSED)');
});

// ---- settings are checked before anything runs ----

test('settings problems name the setting and never repeat its value', () => {
  const problems = (env, needs) => configProblems(loadConfig(env), needs);
  const good = { BELLHAVEN_SITE_URL: 'https://site.invalid', CRM_API_BASE: 'https://crm.invalid/api/v1', CRM_API_TOKEN: TOKEN };
  assert.deepEqual(problems(good, { liveCrm: true }), []);
  assert.deepEqual(problems({ BELLHAVEN_SITE_URL: 'https://site.invalid' }), [], 'the simulator needs no CRM settings to run a check');

  // The values straight out of .env.example are not accepted as real ones.
  const example = problems({ BELLHAVEN_SITE_URL: 'https://example.com', CRM_API_BASE: 'https://example.com/api/v1', CRM_API_TOKEN: 'CHANGE_ME' }, { liveCrm: true });
  assert.equal(example.length, 3);
  assert.ok(example.every((p) => /still holds the example value/.test(p)));

  assert.match(problems({}, { liveCrm: true }).join(' | '), /BELLHAVEN_SITE_URL is not set.*CRM_API_BASE is not set.*CRM_API_TOKEN is not set/);
  assert.match(problems({ ...good, CRM_API_BASE: 'crm.invalid/api/v1' }, { liveCrm: true })[0], /^CRM_API_BASE is not a web address/);
  assert.match(problems({ ...good, CRM_API_BASE: 'http://crm.invalid/api/v1' }, { liveCrm: true })[0], /^CRM_API_BASE must start with https:\/\/, because the API token is sent/);
  assert.deepEqual(problems({ ...good, CRM_API_BASE: 'http://127.0.0.1:8123/api/v1' }, { liveCrm: true }), [], 'this computer may use http');
  assert.match(problems({ ...good, PORT: 'abc' })[0], /^PORT must be a whole number/);
  assert.match(problems({ ...good, SIM_PORT: '70000' })[0], /^SIM_PORT must be a whole number/);

  const broken = problems({ ...good, CRM_API_TOKEN: `${TOKEN}\n` }, { liveCrm: true });
  assert.match(broken[0], /^CRM_API_TOKEN contains a space, a line break/);
  assert.ok(!broken.join(' ').includes(TOKEN), 'the token is not repeated');
  assert.ok(!problems({ ...good, CRM_API_BASE: 'http://private-host.invalid/x' }, { liveCrm: true }).join(' ').includes('private-host'), 'nor an address');
});

test('the live CRM needs its settings; a check against the simulator does not ask for them', () => {
  const live = loadConfig({ CRM_TARGET: 'live', BELLHAVEN_SITE_URL: 'https://site.invalid' });
  assert.equal(configProblems(live).length, 2);
});

// ---- the simulated CRM is closed to everything but the dashboard that started it ----

test('the simulated CRM refuses requests without its own token or from another host name', async (t) => {
  const data = world();
  const app = await createApp(testConfig(), { simulator: seededSimulator(data), fetchText: fakeSite(data.listings).fetchText });
  t.after(() => app.close());
  const base = app.sim.browserUrl;
  assert.equal((await fetch(`${base}api/v1/accounts`)).status, 401, 'no token');
  assert.equal((await fetch(`${base}api/v1/accounts`, { headers: { Authorization: 'Bearer simulator-token' } })).status, 401, 'a guessed token');
  const written = await fetch(`${base}api/v1/accounts/A-GOSHEN`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer simulator-token' }, body: '{"phone":"x"}' });
  assert.equal(written.status, 401);
  assert.equal((await fetch(`${base}api/v1/accounts`, { headers: { Authorization: `Bearer ${app.sim.token}` } })).status, 200, 'the token of this run');
  assert.match(app.sim.token, /^[0-9a-f]{48}$/);

  const { default: http } = await import('node:http');
  const viaHost = (host) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: new URL(base).port, path: '/', headers: { Host: host } }, (res) => { res.resume(); resolve(res.statusCode); });
    req.on('error', reject);
    req.end();
  });
  assert.equal(await viaHost('evil.invalid'), 403);
  assert.equal(await viaHost(`127.0.0.1:${new URL(base).port}`), 200);
});
