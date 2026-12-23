'use strict';
// Each difference is its own item: it stays open until it is itself corrected or decided.
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { analyse } = require('../src/match');
const { openDb } = require('../src/db');
const { runCheck } = require('../src/pipeline');
const { OPERATOR_ID, operator, account, elsewhere, listing, fakeSource } = require('./fixtures');

const ID = 'acc-fern-10001';
const PARENT = { parent_id: OPERATOR_ID, parent_name: 'Bellhaven Senior Living (Parent Account)' };
const web = overrides => listing({ administrator: 'Pat Example', ...overrides });
const person = (name, overrides) => ({ contact_id: `con-${name}`, account_id: ID, name, title: 'Administrator', is_active: true, ...overrides });
const pat = person('Pat Example');
const look = ({ listings = [web()], accounts = [account()], contacts = [pat] } = {}) => analyse({ listings, accounts: [operator(), ...accounts], contacts });
const types = result => result.proposals.map(p => p.type);

/** A dashboard database plus a CRM that the test can edit between checks. */
function desk(t, crm) {
  const db = openDb(':memory:');
  t.after(() => db.close());
  const world = { listings: [web()], accounts: [account()], contacts: [pat], ...crm };
  return {
    db, world,
    check: async () => {
      const result = await runCheck(db, fakeSource({ ...world, accounts: [operator(), ...world.accounts] }));
      assert.equal(result.status, 'success', result.message);
      return db.state().snapshot.communities[0].status;
    },
    items: status => db.listProposals().filter(p => p.status === status).map(p => p.type).sort(),
    item: type => db.listProposals().find(p => p.type === type),
  };
}

describe('reruns', () => {
  const lima = () => ({ accounts: [account({ ...elsewhere, phone: '(555) 010-9999', lifetime_revenue: 47000 })], contacts: [person('Former Person')] });

  test('Lima: correcting the parent leaves phone and administrator open', async t => {
    const d = desk(t, lima());
    await d.check();
    assert.deepEqual(d.items('pending'), ['administrator', 'parent', 'phone']);
    d.db.decide(d.item('parent').fingerprint, 'approved');

    Object.assign(d.world.accounts[0], PARENT); // the approved change now shows in the CRM
    assert.notEqual(await d.check(), 'matched', 'must not look fully reconciled');
    assert.deepEqual(d.items('pending'), ['administrator', 'phone']);
    assert.deepEqual(d.items('applied'), ['parent']);
  });

  test('Lima: becomes reconciled only when every item is corrected', async t => {
    const d = desk(t, lima());
    await d.check();
    for (const type of ['parent', 'phone', 'administrator']) d.db.decide(d.item(type).fingerprint, 'approved');
    const note = d.item('phone').effects.default.ops[0].appendNote;
    Object.assign(d.world.accounts[0], PARENT, { phone: '555-010-1000', note });
    d.world.contacts = [pat, person('Former Person', { is_active: false })];
    assert.equal(await d.check(), 'matched');
    assert.deepEqual(d.items('applied'), ['administrator', 'parent', 'phone']);
    assert.deepEqual(d.items('pending'), []);
  });

  test('an approved parent is not reopened when the website phone changes', async t => {
    const d = desk(t, lima());
    await d.check();
    const { fingerprint } = d.item('parent');
    d.db.decide(fingerprint, 'approved');
    d.world.listings = [web({ phone: '555-010-2222' })];
    await d.check();
    const parents = d.db.listProposals().filter(p => p.type === 'parent');
    assert.deepEqual(parents.map(p => [p.fingerprint, p.status, p.outdated]), [[fingerprint, 'approved', false]]);
  });

  test('an approved change the CRM did not take stays approved, never applied', async t => {
    const d = desk(t, lima());
    await d.check();
    d.db.decide(d.item('phone').fingerprint, 'approved');
    await d.check();
    assert.deepEqual([d.items('approved'), d.items('applied')], [['phone'], []]);
  });

  test('a change nobody approved is not called applied', async t => {
    const d = desk(t, lima());
    await d.check();
    Object.assign(d.world.accounts[0], PARENT);
    await d.check();
    assert.deepEqual(d.items('applied'), []);
  });

  test('an applied change that the CRM later reverts is asked again, without the old approval', async t => {
    const d = desk(t, { accounts: [account({ phone: '(555) 010-9999' })] });
    await d.check();
    d.db.decide(d.item('phone').fingerprint, 'approved');
    const note = d.item('phone').effects.default.ops[0].appendNote;
    Object.assign(d.world.accounts[0], { phone: '(555) 010-1000', note });
    await d.check();
    assert.throws(() => d.db.decide(d.item('phone').fingerprint, 'pending'), /already in the CRM/);
    d.world.accounts[0].phone = '(555) 010-9999';
    await d.check();
    const again = d.item('phone');
    assert.deepEqual([again.status, again.reopened, again.decidedAt], ['pending', true, null]);
    assert.deepEqual(again.history.map(h => h.decision), ['applied', 'approved']);
  });

  test('a preserved account: the new record is complete, so nothing is left open', async t => {
    const d = desk(t, { accounts: [account({ ...elsewhere, phone: '(555) 010-9999', lifetime_revenue: 10, outstanding_ar: 10 })], contacts: [] });
    await d.check();
    assert.deepEqual(d.items('pending'), ['parent']);
    const parent = d.item('parent');
    d.db.decide(parent.fingerprint, 'approved');
    const [create, link, contact] = parent.effects.default.ops;
    d.world.accounts.push(account({ ...create.fields, account_id: 'acc-new-1', parent_name: PARENT.parent_name }));
    d.world.contacts = [{ ...contact.fields, contact_id: 'con-new', account_id: 'acc-new-1' }];
    await d.check();
    assert.deepEqual(d.items('applied'), [], 'created but not linked is not applied');
    assert.deepEqual(link.fields, { chow_current_account: '<new>' });
    d.world.accounts[0].chow_current_account = 'acc-new-1';
    assert.equal(await d.check(), 'matched');
    assert.deepEqual([d.items('applied'), d.items('pending')], [['parent'], []]);
  });
});

test('an applied change stops being reported as in the CRM once the CRM holds something else', async t => {
  const d = desk(t, { accounts: [account({ ...elsewhere })] });
  await d.check();
  d.db.decide(d.item('parent').fingerprint, 'approved');
  Object.assign(d.world.accounts[0], PARENT);
  await d.check();
  assert.deepEqual(d.items('applied'), ['parent']);
  Object.assign(d.world.accounts[0], { parent_id: 'acc-third-1', parent_name: 'Third Group (Parent Account)' });
  await d.check();
  assert.deepEqual([d.items('applied'), d.items('pending')], [[], ['parent']]);
});

test('adding a left-behind contact cannot reopen an approved duplicate', async t => {
  const twin = account({ account_id: 'acc-twin-2', phone: '' });
  const sam = person('Sam Sample', { account_id: 'acc-twin-2', title: 'Admissions Director' });
  const d = desk(t, { accounts: [account(), twin], contacts: [pat, sam] });
  await d.check();
  d.db.decide(d.item('dup').fingerprint, 'approved', { choice: ID });
  await d.check();
  assert.deepEqual(d.items('pending'), []);
  Object.assign(twin, { duplicate_of_account: ID, status: 'Inactive' });
  await d.check();
  assert.deepEqual([d.items('applied'), d.items('pending')], [['dup'], ['contact']]);
  d.db.decide(d.item('contact').fingerprint, 'approved');
  d.world.contacts.push({ ...d.item('contact').effects.default.ops[0].fields, contact_id: 'con-new', account_id: ID });
  assert.equal(await d.check(), 'matched');
  assert.deepEqual([d.items('applied'), d.items('pending')], [['contact', 'dup'], []]);
});

describe('one item per difference', () => {
  test('contact information is the only difference', () => {
    const result = look({ accounts: [account({ phone: '(555) 010-9999' })] });
    assert.deepEqual(types(result), ['phone']);
    assert.equal(result.communities[0].status, 'change');
    const [op] = result.proposals[0].effects.default.ops;
    assert.deepEqual(op.fields, { phone: '555-010-1000' });
    assert.match(op.appendNote, /\(555\) 010-9999/, 'the old number is not lost');
  });

  test('a blank CRM phone or administrator is a difference when the website publishes one', () => {
    assert.deepEqual(types(look({ accounts: [account({ phone: '' })], contacts: [] })), ['phone', 'administrator']);
  });

  test('a phone or administrator the website does not state is not a difference', () => {
    assert.deepEqual(types(look({ listings: [listing({ phone: '', administrator: '' })] })), []);
  });

  test('nothing is raised when every published field agrees', () => {
    const result = look();
    assert.deepEqual([result.proposals, result.communities[0].status], [[], 'matched']);
  });

  test('a city that differs at the same street and ZIP is its own item', () => {
    const [p] = look({ accounts: [account({ billing_city: 'Fern Hollow Twp' })] }).proposals;
    assert.deepEqual(p.effects.default.ops[0].fields, { billing_city: 'Fernhollow' });
  });

  test('two published offerings: review only; one different offering: a correction', () => {
    const [part] = look({ listings: [web({ care: ['Assisted Living', 'Memory Support'] })] }).proposals;
    assert.deepEqual([part.type, part.reviewOnly], ['care', true]);
    const [other] = look({ listings: [web({ care: ['Memory Support'] })] }).proposals;
    assert.deepEqual(other.effects.default.ops[0].fields, { care_type: 'Memory Care' });
  });

  test('a preserved record keeps its own values, with the reason stated', () => {
    const result = look({ accounts: [account({ ...elsewhere, phone: '(555) 010-9999', lifetime_revenue: 1, outstanding_ar: 1 })], contacts: [] });
    assert.deepEqual(types(result), ['parent']);
    assert.deepEqual(result.communities[0].kept.map(t => t.split(':')[0]), ['Phone', 'Administrator']);
    assert.match(result.communities[0].kept[0], /preserved for its billing history/);
  });

  test('new accounts carry the published phone and administrator', () => {
    const [p] = look({ accounts: [], contacts: [] }).proposals;
    assert.equal(p.type, 'create');
    assert.equal(p.effects.default.ops[0].fields.phone, '555-010-1000');
    assert.deepEqual(p.effects.default.ops[1].fields, { name: 'Pat Example', title: 'Administrator', is_active: true });
  });

  test('a proven record gets its own items while another record at the address stays under review', () => {
    const stray = account({ account_id: 'acc-stray-2', name: 'Fernhollow Manor', phone: '(555) 099-2000', ...elsewhere });
    const before = look({ accounts: [account({ phone: '(555) 010-9999' }), stray] });
    assert.deepEqual(types(before), ['phone', 'dup']);
    const after = look({ accounts: [account(), stray] });
    assert.equal(after.proposals[0].fingerprint, before.proposals[1].fingerprint, 'fixing the phone does not reopen the duplicate question');
  });
});

describe('contacts', () => {
  test('a new administrator is added and the previous one is never overwritten', () => {
    const [p] = look({ contacts: [person('Former Person')] }).proposals;
    assert.deepEqual(p.effects.default.ops.map(o => [o.method, o.resource, o.fields.name]), [['POST', 'contacts', 'Pat Example']]);
  });

  test('a person already on the record under another title is updated, not added twice', () => {
    const [p] = look({ contacts: [person('Pat Example', { title: 'Director of Nursing' })] }).proposals;
    assert.deepEqual(p.effects.default.ops.map(o => [o.method, o.contact, o.fields]), [['PATCH', 'con-Pat Example', { title: 'Administrator', is_active: true }]]);
  });

  test('a previous administrator is raised for review once the published one is on the record', () => {
    const [p, ...rest] = look({ contacts: [pat, person('Former Person')] }).proposals;
    assert.deepEqual([p.type, p.strength, rest], ['previous', 'review', []]);
    assert.deepEqual(p.effects.default.ops.map(o => [o.contact, o.fields]), [['con-Former Person', { is_active: false }]]);
  });

  const twin = overrides => account({ account_id: 'acc-twin-2', phone: '', ...overrides });
  const retired = overrides => twin({ duplicate_of_account: ID, status: 'Inactive', ...overrides });
  const onTwin = (name, overrides) => person(name, { account_id: 'acc-twin-2', title: 'Admissions Director', ...overrides });

  test('a contact only on a duplicate is mentioned at once, but asked about only after the duplicate is settled', () => {
    const contacts = [pat, onTwin('Sam Sample')];
    const before = look({ accounts: [account(), twin()], contacts });
    assert.deepEqual(types(before), ['dup']);
    assert.ok(before.proposals[0].separate.some(t => t.startsWith('Sam Sample is a contact only on')));
    const after = look({ accounts: [account(), retired()], contacts });
    assert.deepEqual(types(after), ['contact']);
    assert.deepEqual(after.proposals[0].effects.default.ops.map(o => [o.account, o.fields.name]), [[ID, 'Sam Sample']]);
  });

  test('nobody is added twice', () => {
    const third = retired({ account_id: 'acc-twin-3' });
    const contacts = [person('Sam Sample', { is_active: false, title: 'Billing' }), onTwin('Pat Example', { title: 'Administrator' }), onTwin('Sam Sample'),
      onTwin('Lee Listed'), onTwin('Lee Listed', { contact_id: 'con-lee-3', account_id: 'acc-twin-3' })];
    const adds = look({ accounts: [account(), retired(), third], contacts }).proposals.flatMap(p => p.effects.default.ops).filter(o => o.method === 'POST');
    assert.deepEqual(adds.map(o => o.fields.name), ['Pat Example', 'Lee Listed']);
  });

  test('a former administrator on a duplicate does not bring the title along', () => {
    const [p] = look({ accounts: [account(), retired()], contacts: [pat, onTwin('Former Person', { title: 'Administrator' })] }).proposals;
    assert.equal(p.type, 'contact');
    assert.equal(p.effects.default.ops[0].fields.title, undefined);
  });

  test('people are not added to a preserved record; they follow to the account that replaces it', () => {
    const billed = account({ ...elsewhere, lifetime_revenue: 5, outstanding_ar: 5 });
    const contacts = [pat, onTwin('Sam Sample')];
    const before = look({ accounts: [billed, retired()], contacts });
    assert.deepEqual(types(before), ['parent']);
    assert.ok(before.communities[0].kept.some(t => t.startsWith('Sam Sample')));
    const fresh = account({ account_id: 'acc-new-1' });
    const after = look({ accounts: [{ ...billed, chow_current_account: 'acc-new-1' }, retired(), fresh], contacts: [...contacts, person('Pat Example', { contact_id: 'c9', account_id: 'acc-new-1' })] });
    assert.deepEqual(after.proposals.map(p => [p.type, p.effects.default.ops[0].account]), [['contact', 'acc-new-1']]);
  });

  test('the order the CRM returns contacts in does not matter', () => {
    const two = [person('Al First'), person('Bo Second')];
    const print = contacts => look({ contacts }).proposals.find(p => p.type === 'administrator').fingerprint;
    assert.equal(print(two), print([...two].reverse()));
  });
});

describe('cases that cannot be corrected with confidence', () => {
  test('care wordings that mean the same are not a difference; unknown wording is review only', () => {
    const care = (published, crm) => look({ listings: [web({ care: published })], accounts: [account({ care_type: crm })] }).proposals;
    assert.deepEqual(care(['Short-Term Rehabilitation & Nursing', 'Skilled Nursing'], 'Skilled Nursing'), []);
    assert.deepEqual(care(['Respite Stays'], 'Assisted Living').map(p => [p.type, p.reviewOnly]), [['care', true]]);
  });

  test('one record that matches two listings is linked to neither', () => {
    const result = look({ listings: [web(), web({ slug: 'second', name: 'Bellhaven of Fernhollow East' })], accounts: [account({ ...elsewhere })] });
    assert.deepEqual(result.proposals.map(p => [p.listing, p.reviewOnly]), [['fernhollow', true], ['second', true]]);
    assert.equal(new Set(result.proposals.map(p => p.identity)).size, 2);
  });

  test('blank ZIP codes do not make two towns the same address', () => {
    const at = (id, city, overrides) => account({ account_id: id, name: `Home of ${city}`, billing_street: '3 Oak Road', billing_city: city, billing_zip: '', phone: '', ...overrides });
    const [p] = look({ accounts: [account(), at('acc-a', 'Elm Ridge'), at('acc-b', 'Farville', elsewhere)] }).proposals;
    assert.deepEqual(p.related, []);
  });
});

test('an unlisted account shows another record at the same address', () => {
  const here = { billing_street: '3 Oak Road', billing_city: 'Elm Ridge', phone: '' };
  const gone = account({ account_id: 'acc-gone-1', name: 'Bellhaven of Elm Ridge', ...here });
  const next = account({ account_id: 'acc-next-1', name: 'Orchard Care of Elm Ridge', ...here, ...elsewhere });
  const [p] = look({ accounts: [account(), gone, next] }).proposals;
  assert.deepEqual([p.type, p.strength, p.accountIds, p.related], ['offsite', 'review', ['acc-gone-1'], ['acc-next-1']]);
  assert.ok(p.evidence.some(([, text]) => text.includes('Orchard Care of Elm Ridge')));
  const noted = look({ accounts: [account(), { ...gone, note: p.effects.default.ops[0].appendNote }, next] }).proposals;
  assert.deepEqual(noted.map(x => [x.type, x.reviewOnly]), [['offsite', true]], 'the note does not settle who runs it');
});

describe('decisions', () => {
  test('keeping a CRM value needs a reason', async t => {
    const d = desk(t, { accounts: [account({ phone: '(555) 010-9999' })] });
    await d.check();
    const { fingerprint } = d.item('phone');
    assert.throws(() => d.db.decide(fingerprint, 'rejected', { note: ' ' }), /Say why/);
    d.db.decide(fingerprint, 'rejected', { note: 'Direct line, confirmed.' });
    await d.check();
    assert.deepEqual([d.items('rejected'), d.items('pending')], [['phone'], []]);
  });

  test('a second-version database keeps its approval and does not repeat its history', t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ownership-test-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const file = path.join(dir, 'v2.db');
    const old = new DatabaseSync(file);
    old.exec(`CREATE TABLE proposals (fingerprint TEXT PRIMARY KEY, identity TEXT NOT NULL, data TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('pending','approved','rejected','unresolved','superseded')),
      reopened INTEGER NOT NULL DEFAULT 0, choice TEXT, note TEXT, decided_at TEXT, current INTEGER NOT NULL DEFAULT 1);
      CREATE TABLE decisions (id INTEGER PRIMARY KEY, fingerprint TEXT NOT NULL, listing TEXT, account_ids TEXT NOT NULL, title TEXT NOT NULL,
      change TEXT NOT NULL, decision TEXT NOT NULL, choice TEXT, note TEXT, decided_at TEXT NOT NULL);
      INSERT INTO proposals (fingerprint, identity, data, status, choice, decided_at) VALUES ('abc', 'x|y', '{"listing":"x","accountIds":["y"]}', 'approved', 'y', '2026-01-01');
      INSERT INTO decisions VALUES (1, 'abc', 'x', '["y"]', 'X', 'Keep one', 'approved', 'y', NULL, '2026-01-01');`);
    old.close();
    const db = openDb(file);
    try {
      const [p] = db.listProposals();
      assert.deepEqual([p.status, p.choice, p.history.length], ['approved', 'y', 1]);
    } finally {
      db.close();
    }
  });
});

// The exact inputs a duplicate decision is tied to. If this changes, approvals already saved would be asked again.
test('the fingerprint of a duplicate finding is stable across versions', () => {
  const twin = account({ account_id: 'acc-twin-2', phone: '' });
  const p = look({ accounts: [account(), twin] }).proposals.find(x => x.type === 'dup');
  assert.equal(p.fingerprint, '47dc5e6e019785b8f638');
});
