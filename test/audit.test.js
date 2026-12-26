// CRM data quality findings and operator scopes, on the invented data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { world, fakeSite, seededSimulator, testConfig } from './helpers/world.js';
import { decide } from './helpers/decide.js';

const base = world().accounts.find((a) => a.account_id === 'A-OTHER');
// An account that has nothing to do with the website, under Pinecrest unless told otherwise.
const extra = (account_id, name, change = {}) => ({ ...base, account_id, name, billing_street: `${account_id} Some Rd`, phone: '', ...change });
const person = (contact_id, account_id, name, title, change = {}) => ({ ...world().contacts[0], contact_id, account_id, name, title, ...change });

async function check(t, change = () => {}) {
  const data = world();
  change(data);
  const sim = seededSimulator(data);
  const app = await createApp(testConfig(), { simulator: sim, fetchText: fakeSite(data.listings).fetchText });
  t.after(() => app.close());
  const run = await app.runCheckNow('manual');
  assert.equal(run.status, 'ok');
  return { app, sim, run, state: app.getState() };
}
const keys = (state, kind) => state.audit.filter((f) => f.kind === kind).map((f) => f.key);
const of = (state, kind, id) => state.audit.find((f) => f.key === `audit|${kind}|${id}`);
const inScope = (state, key) => state.accounts.filter((a) => key === 'all' || a.scopes.includes(key)).map((a) => a.account_id).sort();

test('an inactive account with an outstanding balance is high priority and proposes nothing', async (t) => {
  const { state } = await check(t, (d) => d.accounts.push(
    extra('A-HILL', 'Quarry Hill', { status: 'Inactive', lifetime_revenue: 700, outstanding_ar: 300 }),
    extra('A-PAID', 'Quarry Brook', { status: 'Inactive', lifetime_revenue: 700 }),
    extra('A-OWES', 'Quarry Lake', { outstanding_ar: 300 }),
  ));
  assert.deepEqual(keys(state, 'inactive_balance'), ['audit|inactive_balance|A-HILL']);
  const finding = of(state, 'inactive_balance', 'A-HILL');
  assert.equal(finding.priority, 'high');
  assert.equal(state.audit[0], finding, 'and it comes first');
  assert.match(finding.evidence[0].text, /Inactive, and \$300 is still outstanding/);
  assert.equal(finding.about, 'Verify whether the balance is still owed. The account is Inactive with $300 outstanding.');
  assert.match(finding.confirm, /Billing confirms .* stay as they are/);
  for (const f of state.audit) assert.ok(!('action' in f) && !('fingerprint' in f), 'a finding has nothing to approve');
});

test('an active account with no contact is a gap, more pressing when there is money involved', async (t) => {
  const { state } = await check(t, (d) => {
    d.accounts.push(
      extra('A-EARNS', 'Quarry Hill', { lifetime_revenue: 500 }),
      extra('A-OWES', 'Quarry Brook', { lifetime_revenue: 0, outstanding_ar: 300 }),
      extra('A-BOTH', 'Quarry Park', { lifetime_revenue: 500, outstanding_ar: 300 }),
      extra('A-LEFT', 'Quarry Lake', { lifetime_revenue: 0, outstanding_ar: 0 }),
      extra('A-CREDIT', 'Quarry View', { lifetime_revenue: '', outstanding_ar: -20 }),
      extra('A-SHUT', 'Quarry Glen', { status: 'Inactive' }),
    );
    d.contacts.push(person('C-LEFT', 'A-LEFT', 'Gone Now', 'Administrator', { is_active: false }));
  });
  const why = (rest, contact = 'no contact') => `Verify who the main contact is. This Active account has ${contact}, ${rest}.`;
  const nothing = 'and no positive lifetime revenue or outstanding balance recorded';
  assert.deepEqual(['A-EARNS', 'A-OWES', 'A-BOTH', 'A-LEFT', 'A-CREDIT'].map((id) => { const f = of(state, 'missing_contact', id); return [f.title, f.priority, f.about]; }), [
    ['Active account with no contact', 'medium', why('but it has lifetime revenue')],
    ['Active account with no contact', 'medium', why('but it has an outstanding balance')],
    ['Active account with no contact', 'medium', why('but it has lifetime revenue and an outstanding balance')],
    ['Active account with no contact', 'low', why(nothing, 'no active contact')],
    ['Active account with no contact', 'low', why(nothing)],
  ]);
  assert.equal(of(state, 'missing_contact', 'A-EARNS').signal, 'gap');
  assert.match(of(state, 'missing_contact', 'A-LEFT').evidence[0].text, /None of its 1 contact is active/);
  assert.equal(of(state, 'missing_contact', 'A-SHUT'), undefined, 'an inactive account needs no contact');
});

test('what the website review already asks is not asked again', async (t) => {
  const { app, state } = await check(t, (d) => { d.contacts = d.contacts.filter((c) => c.contact_id !== 'C-LIMA'); });
  assert.ok(state.items.some((i) => i.key === 'administrator|A-LIMA'));
  assert.equal(of(state, 'missing_contact', 'A-LIMA'), undefined);
  assert.equal(of(state, 'missing_contact', 'A-TIFFIN'), undefined, 'the ownership change says what happens to it');
  await decide(app, 'parent|A-TIFFIN', 'approve');
  assert.equal(of(app.getState(), 'missing_contact', 'A-TIFFIN'), undefined, 'and once replaced it is settled');
  // An open identity question is said in the finding, which stays with that facility.
  const old = of(state, 'missing_contact', 'A-PC-OLD');
  assert.equal(old.reviewKey, 'bellhaven-of-port-clinton');
  assert.match(old.evidence.at(-1).text, /open question in source reconciliation/);
});

test('a name, or a contact on an inactive account, is no reason for a finding', async (t) => {
  const { state } = await check(t, (d) => {
    d.accounts.push(
      extra('A-REHAB', 'Quarry Nursing & Rehabilitation', { status: 'Inactive' }),
      extra('A-BRAND', 'Millrace Village', { status: 'Inactive' }),
      extra('A-HILL', 'Quarry Hill', { status: 'Inactive', outstanding_ar: 300 }),
    );
    d.contacts.push(person('C-REHAB', 'A-REHAB', 'Still Here', 'Director of Nursing'), person('C-HILL', 'A-HILL', 'Also Here', 'Administrator'));
    d.accounts.find((a) => a.account_id === 'A-GOSHEN').care_type = 'Independent Living';
  });
  const about = (id) => state.audit.filter((f) => f.accountIds.includes(id)).map((f) => f.kind);
  assert.deepEqual([about('A-REHAB'), about('A-BRAND')], [[], []]);
  assert.deepEqual(about('A-HILL'), ['inactive_balance'], 'an unpaid balance is still raised, contact or not');
  assert.equal(of(state, 'inactive_balance', 'A-HILL').priority, 'high');
  // What the website publishes is evidence, so those comparisons are untouched.
  for (const key of ['care|A-GOSHEN', 'parent|A-LIMA']) assert.ok(state.items.some((i) => i.key === key), key);
});

test('a blank parent, several administrators and a shared email address are no reason for a finding', async (t) => {
  const { state } = await check(t, (d) => {
    d.accounts.push(extra('A-ALONE', 'Quarry Hill', { parent_id: '', parent_name: '' }));
    d.contacts.push(
      person('C-ONE', 'A-ALONE', 'First Admin', 'Administrator', { email: 'office@example.com' }),
      person('C-TWO', 'A-ALONE', 'Second Admin', 'Administrator', { email: 'office@example.com' }),
    );
    d.accounts.find((a) => a.account_id === 'A-LIMA').parent_id = '';
  });
  assert.deepEqual(state.audit.filter((f) => f.accountIds.includes('A-ALONE')), []);
  assert.deepEqual([...new Set(state.audit.map((f) => f.kind))], ['missing_contact']);
  assert.ok(state.items.some((i) => i.key === 'parent|A-LIMA'), 'the website still says who the parent of a listed facility is');
});

test('a figure the CRM leaves out is not shown as a zero', async (t) => {
  const { state } = await check(t, (d) => d.accounts.push(extra('A-BLANK', 'Quarry Hill', { lifetime_revenue: null, outstanding_ar: null })));
  assert.match(of(state, 'missing_contact', 'A-BLANK').evidence[1].text, /revenue not available, outstanding balance not available/);
});

test('repeated checks show the same findings once, and say none is new', async (t) => {
  const { app, run, state } = await check(t, (d) => d.accounts.push(extra('A-HILL', 'Quarry Hill', { status: 'Inactive', outstanding_ar: 300 })));
  assert.ok(state.audit.length > 1);
  assert.equal(new Set(state.audit.map((f) => f.key)).size, state.audit.length);
  assert.deepEqual([run.summary.audit, run.summary.newAudit], [state.audit.length, state.audit.length]);
  for (let i = 0; i < 2; i += 1) {
    const again = await app.runCheckNow('schedule');
    assert.deepEqual([again.summary.audit, again.summary.newAudit, again.summary.newlyOpen], [state.audit.length, 0, 0]);
    assert.deepEqual(app.getState().audit, state.audit);
  }
});

test('a finding cannot be submitted, and nothing is written for it', async (t) => {
  const { app, sim, state } = await check(t, (d) => d.accounts.push(extra('A-HILL', 'Quarry Hill', { status: 'Inactive', outstanding_ar: 300 })));
  const before = JSON.stringify(sim.accounts.get('A-HILL'));
  const choices = [{ key: 'audit|inactive_balance|A-HILL', choice: 'update', fingerprint: 'x' }];
  await assert.rejects(app.submitReview({ id: 'audit-try-1', facility: 'account:A-HILL', choices }), /nothing to review/);
  // Nor can it ride along with a facility that has a review.
  const pc = state.items.find((i) => i.reviewKey === 'bellhaven-of-port-clinton');
  await assert.rejects(app.submitReview({ id: 'audit-try-2', facility: pc.reviewKey, choices: [{ ...choices[0], key: 'audit|missing_contact|A-PC-OLD' }] }));
  assert.equal(app.getState().history.length, 0);
  assert.equal(sim.requests.filter((r) => r.method !== 'GET').length, 0);
  assert.equal(JSON.stringify(sim.accounts.get('A-HILL')), before);
});

test('operators: every parent company, All operators and No operator, with each account reachable', async (t) => {
  const { state } = await check(t, (d) => {
    d.accounts.push(extra('A-ALONE', 'Quarry Hill', { parent_id: '', parent_name: '' }), extra('P-EMPTY', 'Quiet Holdings (Parent Account)', { parent_id: '' }));
  });
  assert.deepEqual(state.operators.map((o) => [o.key, o.name, o.source]), [
    ['all', 'All operators', true], ['bellhaven', 'Bellhaven Senior Living', true],
    ['P-CEDAR', 'Cedar Trail Communities', false], ['P-HARB', 'Harborview Care Group', false], ['P-MILL', 'Millrace Health Partners', false],
    ['P-OTHER', 'Pinecrest Healthcare', false], ['P-EMPTY', 'Quiet Holdings', false], ['none', 'No operator', false],
  ]);
  for (const o of state.operators) assert.equal(o.accounts, inScope(state, o.key).length, o.name);
  assert.equal(new Set(inScope(state, 'all')).size, state.counts.facilityAccounts, 'All operators counts an account once');
  const reached = new Set(state.operators.slice(1).flatMap((o) => inScope(state, o.key)));
  assert.equal(reached.size, state.counts.facilityAccounts);
  assert.deepEqual(inScope(state, 'P-HARB'), ['A-LIMA', 'A-PC-OLD']);
  assert.deepEqual(inScope(state, 'none'), ['A-ALONE']);
});

test('the operator with a website covers accounts tied to it under other parents, and no unrelated one', async (t) => {
  const { app, state } = await check(t);
  const mine = inScope(state, 'bellhaven');
  for (const id of ['A-LIMA', 'A-PC-OLD', 'A-TIFFIN', 'A-UNION', 'A-SAND-NEW']) assert.ok(mine.includes(id), id);
  assert.ok(!mine.includes('A-OTHER'));
  assert.deepEqual(state.accounts.filter((a) => a.link === 'unrelated' && a.scopes.includes('bellhaven')), []);
  const other = of(state, 'missing_contact', 'A-OTHER');
  assert.deepEqual(other.scopes, ['P-OTHER']);
  assert.deepEqual(of(state, 'missing_contact', 'A-SAND-NEW').scopes, ['P-MILL', 'bellhaven']);
  // A corrected parent moves the account to its operator, and it is still counted once.
  await decide(app, 'parent|A-LIMA', 'approve');
  const after = app.getState();
  assert.deepEqual(after.accounts.find((a) => a.account_id === 'A-LIMA').scopes, ['bellhaven']);
  assert.deepEqual(inScope(after, 'P-HARB'), ['A-PC-OLD']);
});

test('the findings leave the review items and their decisions as they were', async (t) => {
  const { app, state } = await check(t);
  assert.equal(state.items.length, 15);
  assert.ok(state.items.every((i) => !i.key.startsWith('audit|')));
  assert.equal(state.counts.open, 13);
  await decide(app, 'phone|A-GOSHEN', 'reject', 'A direct line.');
  await app.runCheckNow('schedule');
  assert.equal(app.getState().items.find((i) => i.key === 'phone|A-GOSHEN').status, 'rejected');
  assert.equal(app.getState().history.length, 1);
});
