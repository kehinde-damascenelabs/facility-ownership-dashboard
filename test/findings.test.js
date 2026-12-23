import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluate } from '../src/match/findings.js';
import { world, operator } from './helpers/world.js';

const run = (change = () => {}, identity) => {
  const data = world();
  change(data);
  return evaluate({ operator, ...data, identity });
};
const keys = (ev, facilityKey) => ev.items.filter((i) => i.facilityKey === facilityKey).map((i) => `${i.kind}:${i.stance}`).sort();
const get = (ev, key) => ev.items.find((i) => i.key === key);

test('a facility whose fields all agree produces no items and is still marked linked', () => {
  const ev = run();
  assert.deepEqual(keys(ev, 'bellhaven-of-maplewood'), []);
  const a = ev.accounts.find((x) => x.account_id === 'A-MAPLE');
  assert.equal(a.link, 'linked');
  assert.equal(a.differences, 0);
});

test('Lima: parent, phone and administrator are three separate items', () => {
  const ev = run();
  assert.deepEqual(keys(ev, 'bellhaven-crossings-of-lima'), ['administrator:change', 'parent:change', 'phone:change']);
  const parent = get(ev, 'parent|A-LIMA');
  // Revenue but no unpaid balance: the existing account is updated directly.
  assert.deepEqual(parent.action, { type: 'update_account', accountId: 'A-LIMA', set: { parent_id: 'P-BELL' }, expect: { parent_id: 'P-HARB' } });
  // The published administrator is added; the existing contact is not touched.
  assert.deepEqual(get(ev, 'administrator|A-LIMA').action, { type: 'create_contact', accountId: 'A-LIMA', contact: { name: 'Lia New', title: 'Administrator' } });
  assert.match(get(ev, 'administrator|A-LIMA').effect, /Existing contacts are not changed/);
});

test('Goshen: a phone difference alone puts an otherwise clean facility in the queue', () => {
  const ev = run();
  assert.deepEqual(keys(ev, 'bellhaven-of-goshen'), ['phone:change']);
  const a = ev.accounts.find((x) => x.account_id === 'A-GOSHEN');
  assert.equal(a.link, 'linked');
  assert.equal(a.differences, 1, 'linked, but not "all fields agree"');
});

test('Port Clinton: the address-only record is a question, with no inactivation proposed', () => {
  const ev = run();
  assert.deepEqual(keys(ev, 'bellhaven-of-port-clinton'), ['phone:change', 'possible_match:none']);
  const question = get(ev, 'possible_match|bellhaven-of-port-clinton|A-PC-OLD');
  assert.equal(question.action.type, 'confirm_identity', 'approving it changes nothing in the CRM');
  assert.ok(!ev.items.some((i) => i.kind === 'duplicate' && i.accountId === 'A-PC-OLD'));
  assert.equal(ev.accounts.find((x) => x.account_id === 'A-PC-OLD').link, 'possible');
  // The proven record's own phone difference does not wait for that question.
  assert.equal(get(ev, 'phone|A-PC').stance, 'change');
});

test('Port Clinton: only a reviewer confirmation turns the candidate into a proposed duplicate', () => {
  const identity = new Map([['bellhaven-of-port-clinton|A-PC-OLD', { ruling: 'same', reason: 'Confirmed by phone.' }]]);
  const dup = get(run(undefined, identity), 'duplicate|A-PC-OLD');
  assert.equal(dup.stance, 'change');
  assert.deepEqual(dup.action.set, { duplicate_of_account: 'A-PC', status: 'Inactive' });
});

test('the current parent is not evidence: a differently named record under the operator at the address stays a candidate', () => {
  const ev = run((d) => { d.accounts.find((a) => a.account_id === 'A-PC-OLD').parent_id = 'P-BELL'; });
  assert.equal(get(ev, 'possible_match|bellhaven-of-port-clinton|A-PC-OLD').stance, 'none');
});

test('Tiffin: revenue and an unpaid balance mean keep the account, create a new one and link them', () => {
  const ev = run();
  assert.deepEqual(keys(ev, 'bellhaven-of-tiffin'), ['administrator:wait', 'parent:change']);
  const { action } = get(ev, 'parent|A-TIFFIN');
  assert.equal(action.type, 'chow');
  assert.equal(action.oldAccountId, 'A-TIFFIN');
  assert.deepEqual(action.account, { name: 'Bellhaven of Tiffin', parent_id: 'P-BELL', billing_street: '50 St Agnes Dr', billing_city: 'Tiffin', billing_state: 'OH', billing_zip: '44005', care_type: 'Skilled Nursing', phone: '(555) 010-0005', status: 'Active' });
});

test('the billing rule needs both conditions', () => {
  const noBalance = run((d) => { d.accounts.find((a) => a.account_id === 'A-TIFFIN').outstanding_ar = 0; });
  assert.equal(get(noBalance, 'parent|A-TIFFIN').action.type, 'update_account');
  const noRevenue = run((d) => { d.accounts.find((a) => a.account_id === 'A-TIFFIN').lifetime_revenue = 0; });
  assert.equal(get(noRevenue, 'parent|A-TIFFIN').action.type, 'update_account');
});

test('Owosso: the record without the published phone and administrator is the duplicate', () => {
  const ev = run();
  assert.deepEqual(keys(ev, 'bellhaven-of-owosso'), ['contact_move:wait', 'duplicate:change']);
  const dup = get(ev, 'duplicate|A-OWO-2');
  assert.deepEqual(dup.action, { type: 'update_account', accountId: 'A-OWO-2', set: { duplicate_of_account: 'A-OWO-1', status: 'Inactive' }, expect: { duplicate_of_account: '' } });
  assert.match(dup.effect, /Nothing is deleted/);
});

test('a duplicate with an unpaid balance is not recommended automatically', () => {
  const ev = run((d) => { Object.assign(d.accounts.find((a) => a.account_id === 'A-OWO-2'), { lifetime_revenue: 9300, outstanding_ar: 500 }); });
  assert.equal(get(ev, 'duplicate|A-OWO-2').stance, 'none');
});

test('a listing with no CRM record at all gets a create proposal', () => {
  const ev = run();
  assert.deepEqual(keys(ev, 'bellhaven-of-batavia'), ['administrator:wait', 'create_account:change']);
  assert.equal(ev.listings.find((l) => l.id === 'bellhaven-of-batavia').link, 'missing');
});

test('Union Square: a similar name at another street blocks creation until the reviewer rules it out', () => {
  const open = run();
  assert.deepEqual(keys(open, 'bellhaven-at-union-square'), ['possible_match:none']);
  const ruledOut = run(undefined, new Map([['bellhaven-at-union-square|A-UNION', { ruling: 'different', reason: 'Different street, phone and administrator.' }]]));
  assert.deepEqual(keys(ruledOut, 'bellhaven-at-union-square'), ['administrator:wait', 'create_account:change', 'possible_match:none']);
  assert.equal(ruledOut.accounts.find((a) => a.account_id === 'A-UNION').link, 'ruled_out');
});

test('a billing PO Box is kept, and the difference still needs a recorded disposition', () => {
  const item = get(run(), 'address|A-ASH');
  assert.equal(item.stance, 'keep');
  assert.equal(item.action.type, 'none');
});

test('a wrong ZIP on the right street is a correction; a different street is a question', () => {
  const zip = get(run((d) => { d.accounts.find((a) => a.account_id === 'A-GOSHEN').billing_zip = '46100'; }), 'address|A-GOSHEN');
  assert.equal(zip.stance, 'change');
  assert.deepEqual(zip.action.set, { billing_zip: '46001' });
  const street = get(run((d) => { d.accounts.find((a) => a.account_id === 'A-ASH').billing_street = '5 Other Way'; }), 'address|A-ASH');
  assert.equal(street.stance, 'none');
});

test('Sandusky: flagged for review, and the other operator at the address is a lead, not a finding', () => {
  const ev = run();
  assert.deepEqual(keys(ev, 'account:A-SAND'), ['not_listed:change', 'possible_successor:none']);
  const flag = get(ev, 'not_listed|A-SAND');
  assert.deepEqual(flag.action.set, { status: 'Needs Review' }, 'the parent is not changed');
  const lead = get(ev, 'possible_successor|A-SAND|A-SAND-NEW');
  // Revenue and an unpaid balance: if confirmed, the old account is linked, never re-parented.
  assert.deepEqual(lead.action.set, { chow_current_account: 'A-SAND-NEW' });
});

test('care offerings: equivalent wording agrees, an extra offering is kept, an unknown one is a question', () => {
  const extra = get(run((d) => { d.listings[0].care = ['Assisted Living', 'Memory Support']; }), 'care|A-MAPLE');
  assert.equal(extra.stance, 'keep');
  const unknown = get(run((d) => { d.listings[0].care = ['Hospice']; }), 'care|A-MAPLE');
  assert.equal(unknown.stance, 'none');
  const wrong = get(run((d) => { d.accounts.find((a) => a.account_id === 'A-MAPLE').care_type = 'Independent Living'; }), 'care|A-MAPLE');
  assert.deepEqual(wrong.action.set, { care_type: 'Assisted Living' });
});

test('records already settled by an earlier correction are not proposed again', () => {
  const ev = run((d) => {
    d.accounts.find((a) => a.account_id === 'A-OWO-2').duplicate_of_account = 'A-OWO-1';
    d.accounts.find((a) => a.account_id === 'A-OWO-2').status = 'Inactive';
  });
  assert.ok(!get(ev, 'duplicate|A-OWO-2'));
  // The contact left on the duplicate is now actionable.
  assert.deepEqual(get(ev, 'contact_move|C-OWO-2').action, { type: 'move_contact', contactId: 'C-OWO-2', fromAccountId: 'A-OWO-2', toAccountId: 'A-OWO-1' });
});

test('the run stops if the operator parent account cannot be identified', () => {
  assert.throws(() => run((d) => { d.accounts = d.accounts.filter((a) => a.account_id !== 'P-BELL'); }), /Expected exactly one CRM account/);
});

test('same inputs give the same fingerprints; a material change gives a new one', () => {
  const a = get(run(), 'phone|A-GOSHEN').fingerprint;
  assert.equal(get(run(), 'phone|A-GOSHEN').fingerprint, a);
  const changed = get(run((d) => { d.listings.find((l) => l.id === 'bellhaven-of-goshen').phone = '(555) 010-9999'; }), 'phone|A-GOSHEN').fingerprint;
  assert.notEqual(changed, a);
  // Billing amounts drift every day; they must not reopen a decided parent item.
  const billing = get(run((d) => { d.accounts.find((x) => x.account_id === 'A-LIMA').lifetime_revenue = 41000; }), 'parent|A-LIMA').fingerprint;
  assert.equal(billing, get(run(), 'parent|A-LIMA').fingerprint);
});

test('a same-address record whose name differs only by the operator name says so, and is still only a possible match', () => {
  const ev = run((d) => {
    d.listings.push({ id: 'bellhaven-shores-of-erie', name: 'Bellhaven Shores of Erie', street: '15 W Pond Rd', city: 'Erie', state: 'PA', zip: '16001', care: ['Assisted Living'], administrator: 'Eve Same', phone: '(555) 010-0015' });
    d.accounts.push({ ...d.accounts.find((x) => x.account_id === 'A-MAPLE'), account_id: 'A-ERIE', name: 'Bellhaven Shores of Erie', billing_street: '15 W Pond Rd', billing_city: 'Erie', billing_state: 'PA', billing_zip: '16001', phone: '(555) 010-0015' });
    d.accounts.push({ ...d.accounts.find((x) => x.account_id === 'A-PC-OLD'), account_id: 'A-ERIE-OLD', name: 'Harborview Shores of Erie', billing_street: '15 West Pond Road', billing_city: 'Erie', billing_state: 'PA', billing_zip: '16001' });
  });
  const erie = get(ev, 'possible_match|bellhaven-shores-of-erie|A-ERIE-OLD');
  assert.equal(erie.stance, 'none', 'shown as evidence; the reviewer still decides');
  assert.ok(erie.evidence.some((e) => e.tone === 'agree' && /Apart from the operator's name, the two names are the same/.test(e.text)));
  assert.ok(!ev.items.some((i) => i.key === 'duplicate|A-ERIE-OLD'), 'nothing is proposed for the CRM before the reviewer confirms');

  // Port Clinton shares only the city with the listing's name, which adds nothing to the address.
  const portClinton = get(ev, 'possible_match|bellhaven-of-port-clinton|A-PC-OLD');
  assert.ok(portClinton.evidence.some((e) => e.tone === 'differ' && /^Name differs/.test(e.text)));
});

test('a same-address record already under the operator is described as such, without being linked by its parent', () => {
  const ev = run((d) => {
    d.listings.push({ id: 'bellhaven-willow-creek', name: 'Bellhaven Willow Creek', street: '8 Alder Creek Ln', city: 'Portage', state: 'MI', zip: '49001', care: ['Memory Support'], administrator: 'Wes New', phone: '(555) 010-0016' });
    d.accounts.push({ ...d.accounts.find((x) => x.account_id === 'A-MAPLE'), account_id: 'A-SUNNY', name: 'Sunny Acres Retirement Home', billing_street: '8 Alder Creek Lane', billing_city: 'Portage', billing_state: 'MI', billing_zip: '49001', care_type: 'Memory Care', phone: '(555) 030-0016' });
  });
  const item = get(ev, 'possible_match|bellhaven-willow-creek|A-SUNNY');
  assert.equal(item.stance, 'none');
  assert.ok(item.evidence.some((e) => /only record under that parent at this address/.test(e.text)));
  assert.equal(ev.accounts.find((x) => x.account_id === 'A-SUNNY').link, 'possible');
  assert.ok(!ev.items.some((i) => i.key === 'create_account|bellhaven-willow-creek'), 'no new account while the question is open');
});
