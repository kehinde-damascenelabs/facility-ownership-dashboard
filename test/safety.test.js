import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';
import { createCrmClient, WriteBlockedError } from '../src/crm/client.js';
import { loadConfig, describeMode } from '../src/config.js';
import { world, fakeSite, seededSimulator, liveClient, testConfig, find } from './helpers/world.js';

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
