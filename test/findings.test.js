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
  assert.match(question.effect, /"Leave unresolved for further investigation" keeps the question open until there is more evidence\.$/);
  assert.ok(!ev.items.some((i) => i.kind === 'duplicate' && i.accountId === 'A-PC-OLD'));
  assert.equal(ev.accounts.find((x) => x.account_id === 'A-PC-OLD').link, 'unverified');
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
  assert.deepEqual(dup.action, { type: 'update_account', accountId: 'A-OWO-2', set: { duplicate_of_account: 'A-OWO-1', status: 'Inactive' }, expect: { duplicate_of_account: '' }, requireNoBalance: true });
  assert.match(dup.effect, /Nothing is deleted/);
});

test('a duplicate with an unpaid balance is not recommended automatically', () => {
  const ev = run((d) => { Object.assign(d.accounts.find((a) => a.account_id === 'A-OWO-2'), { lifetime_revenue: 9300, outstanding_ar: 500 }); });
  assert.equal(get(ev, 'duplicate|A-OWO-2').stance, 'none');
});

test('a listing with no CRM record at all gets a create proposal', () => {
  const ev = run();
  assert.deepEqual(keys(ev, 'bellhaven-of-batavia'), ['create_account:change']);
  assert.equal(ev.listings.find((l) => l.id === 'bellhaven-of-batavia').link, 'missing');
});

test('the administrator is part of what a new account proposes, and a listing without one proposes none', () => {
  const create = (change) => get(run(change), 'create_account|bellhaven-of-batavia');
  const listing = (d) => d.listings.find((l) => l.id === 'bellhaven-of-batavia');
  const name = listing(world()).administrator;
  assert.match(create().effect, new RegExp(`${name} is added to it as a contact with the title Administrator`));
  const other = create((d) => { listing(d).administrator = 'Someone Else'; });
  assert.notEqual(other.fingerprint, create().fingerprint, 'another administrator is another proposal');
  assert.doesNotMatch(create((d) => { listing(d).administrator = ''; }).effect, /Administrator/);
});

test('Union Square: a similar name that cannot be fully compared blocks creation until the reviewer rules it out', () => {
  const noPhone = (d) => { d.accounts.find((a) => a.account_id === 'A-UNION').phone = ''; };
  const open = run(noPhone);
  assert.deepEqual(keys(open, 'bellhaven-at-union-square'), ['possible_match:none']);
  const ruledOut = run(noPhone, new Map([['bellhaven-at-union-square|A-UNION', { ruling: 'different', reason: 'Different street, phone and administrator.' }]]));
  assert.deepEqual(keys(ruledOut, 'bellhaven-at-union-square'), ['create_account:change', 'possible_match:none']);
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
  // With another operator's record at the address, the flag is a judgment call
  // too: who operates the facility is settled first.
  assert.deepEqual(keys(ev, 'account:A-SAND'), ['not_listed:none', 'possible_successor:none']);
  const flag = get(ev, 'not_listed|A-SAND');
  assert.deepEqual(flag.action.set, { status: 'Needs Review' }, 'the parent is not changed');
  assert.ok(flag.evidence.some((e) => /^Ownership lead: .*Millrace Care of Sandusky.*does not prove.*Settle that question first/.test(e.text)));
  assert.ok(flag.evidence.some((e) => /^The CRM currently lists this facility under Bellhaven Senior Living\. It is not among the 9 communities/.test(e.text)));
  assert.ok(flag.evidence.some((e) => /so the current operator needs verification/.test(e.text)));
  assert.match(flag.about, /^Decide whether this needs further investigation\..*an ownership lead to verify\.$/);
  // The choice has its own name. What it does is said with the exact CRM values.
  assert.match(flag.effect, /^Set the CRM status from "Active" to "Needs Review", append the ownership-verification note ".*" with the date, and keep the existing parent, Bellhaven Senior Living\./);
  const lead = get(ev, 'possible_successor|A-SAND|A-SAND-NEW');
  // Revenue and an unpaid balance: if confirmed, the old account is linked, never re-parented.
  assert.deepEqual(lead.action.set, { chow_current_account: 'A-SAND-NEW' });
  assert.equal(lead.action.requireBillingHold, true);
  // The other operator's record is shown as part of this review, not as unrelated.
  const other = ev.accounts.find((a) => a.account_id === 'A-SAND-NEW');
  assert.equal(other.link, 'successor');
  assert.equal(other.facilityKey, 'account:A-SAND');

  // Without the other record there is nothing to settle first, and the flag is recommended.
  const alone = run((d) => { d.accounts = d.accounts.filter((a) => a.account_id !== 'A-SAND-NEW'); });
  assert.deepEqual(keys(alone, 'account:A-SAND'), ['not_listed:change']);
  assert.match(get(alone, 'not_listed|A-SAND').about, /^Confirm that this needs further investigation\..*so the current operator needs verification\.$/);
  assert.ok(!tones(get(alone, 'not_listed|A-SAND')).some((t) => /Ownership lead/.test(t)));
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
  assert.equal(ev.accounts.find((x) => x.account_id === 'A-SUNNY').link, 'unconfirmed');
  assert.ok(!ev.items.some((i) => i.key === 'create_account|bellhaven-willow-creek'), 'no new account while the question is open');
});

// ---- evidence lines say only what was worked out ----

const tones = (item) => item.evidence.map((e) => `${e.tone}: ${e.text}`);

test('the same name in the same city at another address is a question, and no account is created meanwhile', () => {
  const add = (d) => d.accounts.push({ ...d.accounts.find((a) => a.account_id === 'A-OTHER'), account_id: 'A-BAT-OLD', name: 'Bellhaven of Batavia', billing_street: 'PO Box 7', billing_city: 'Batavia', billing_state: 'OH', billing_zip: '44007', phone: '(555) 030-0007' });
  const open = run(add);
  assert.deepEqual(keys(open, 'bellhaven-of-batavia'), ['possible_match:none']);
  const question = get(open, 'possible_match|bellhaven-of-batavia|A-BAT-OLD');
  assert.equal(question.title, 'Record with the same name in this city');
  assert.ok(tones(question).some((line) => /^agree: Name matches/.test(line)));
  assert.ok(tones(question).some((line) => /^unknown: Street address cannot be compared: the CRM has PO Box 7, the website has 70 Clinic Dr\. Same city and ZIP\./.test(line)));
  assert.equal(open.listings.find((l) => l.id === 'bellhaven-of-batavia').link, 'unconfirmed');

  // Ruled out: the create proposal says so instead of claiming nothing matched.
  const ruledOut = run(add, new Map([['bellhaven-of-batavia|A-BAT-OLD', { ruling: 'different', reason: 'A billing office, not the facility.' }]]));
  const create = get(ruledOut, 'create_account|bellhaven-of-batavia');
  assert.equal(create.stance, 'change');
  assert.ok(tones(create).some((line) => /Every record that had something in common with it was ruled out by the reviewer/.test(line)));
  assert.ok(tones(create).some((line) => /Ruled out by the reviewer: Bellhaven of Batavia, which shares the name\. A billing office/.test(line)));
  assert.ok(!tones(create).some((line) => /Nothing in the CRM matches/.test(line)));
});

test('a record with only the published phone, or only the published administrator, is a question', () => {
  const phone = run((d) => { Object.assign(d.accounts.find((a) => a.account_id === 'A-OTHER'), { phone: '(555) 010-0007' }); });
  const byPhone = get(phone, 'possible_match|bellhaven-of-batavia|A-OTHER');
  assert.equal(byPhone.title, 'Record with the published phone number');
  assert.ok(tones(byPhone).some((line) => /^agree: Phone matches/.test(line)));
  assert.ok(tones(byPhone).some((line) => /Different city \(CRM Canton, OH; website Batavia, OH\)/.test(line)));
  assert.ok(!get(phone, 'create_account|bellhaven-of-batavia'), 'no account is proposed while the question is open');

  const admin = run((d) => {
    Object.assign(d.accounts.find((a) => a.account_id === 'A-OTHER'), { billing_city: 'Batavia', billing_zip: '44099' });
    d.contacts.push({ contact_id: 'C-OTHER', account_id: 'A-OTHER', name: 'Bea New', title: 'Administrator', email: '', phone: '', is_active: true });
  });
  const byAdmin = get(admin, 'possible_match|bellhaven-of-batavia|A-OTHER');
  assert.equal(byAdmin.title, 'Record that lists the published administrator');
  assert.ok(tones(byAdmin).some((line) => /^agree: Its contacts include the published administrator, Bea New/.test(line)));
  assert.ok(tones(byAdmin).some((line) => /Same city, different ZIP \(CRM 44099, website 44007\)/.test(line)));
});

test('what the website does not publish is reported as not comparable, never as a difference', () => {
  const ev = run((d) => { Object.assign(d.listings.find((l) => l.id === 'bellhaven-of-port-clinton'), { phone: '', administrator: '' }); });
  // Without a phone or an administrator the proven record is only at the same address with the same name.
  const question = get(ev, 'possible_match|bellhaven-of-port-clinton|A-PC-OLD');
  assert.ok(tones(question).some((line) => /^unknown: The website publishes no phone/.test(line)));
  assert.ok(tones(question).some((line) => /^unknown: The website publishes no administrator/.test(line)));
  assert.ok(!tones(question).some((line) => /^differ: Phone differs/.test(line)));
});

test('a namesake in another city is described by what was checked', () => {
  const ev = run((d) => { d.accounts.push({ ...d.accounts.find((a) => a.account_id === 'A-OTHER'), account_id: 'A-BAT-CO', name: 'Bellhaven of Batavia', billing_city: 'Batavia', billing_state: 'IL', billing_zip: '60510' }); });
  const create = get(ev, 'create_account|bellhaven-of-batavia');
  assert.equal(create.stance, 'change');
  assert.ok(tones(create).some((line) => /"Bellhaven of Batavia" in Batavia, IL has the same name but is in a different city, and neither its address nor its phone matches/.test(line)));
  assert.equal(ev.accounts.find((a) => a.account_id === 'A-BAT-CO').link, 'unrelated');
});

test('a ruled-out record under the operator says why it is not linked', () => {
  const ev = run((d) => { d.accounts.find((a) => a.account_id === 'A-PC-OLD').parent_id = 'P-BELL'; },
    new Map([['bellhaven-of-port-clinton|A-PC-OLD', { ruling: 'different', reason: 'A separate wing with its own licence.' }]]));
  const flag = get(ev, 'not_listed|A-PC-OLD');
  assert.ok(tones(flag).some((line) => /It shares the street address with Bellhaven of Port Clinton, and the reviewer ruled that it is a different facility: A separate wing/.test(line)));
  assert.ok(!tones(flag).some((line) => /None of the/.test(line)));
});

// ---- a ruling on who a record is survives the corrections it unlocks ----

test('the identity of a question does not change when the record is corrected, only when the published location does', () => {
  const key = 'possible_match|bellhaven-of-port-clinton|A-PC-OLD';
  const base = get(run(), key);
  const corrected = get(run((d) => { Object.assign(d.accounts.find((a) => a.account_id === 'A-PC-OLD'), { parent_id: 'P-BELL', phone: '(555) 099-0000', care_type: 'Memory Care' }); }), key);
  assert.notEqual(corrected.fingerprint, base.fingerprint, 'the evidence shown is different');
  assert.equal(corrected.identityFingerprint, base.identityFingerprint, 'the question is the same question');
  const moved = get(run((d) => {
    d.listings.find((l) => l.id === 'bellhaven-of-port-clinton').street = '41 Heron Point Dr';
    d.accounts.find((a) => a.account_id === 'A-PC-OLD').billing_street = '41 Heron Point Dr';
  }), key);
  assert.notEqual(moved.identityFingerprint, base.identityFingerprint);
});

// ---- one record stands for one community ----

test('a record that matches two listings is linked to one, and the other gets a question it cannot approve', () => {
  const ev = run((d) => {
    // A second listing at the Maplewood address, sharing its phone: a campus listed twice.
    d.listings.push({ id: 'bellhaven-maplewood-memory', name: 'Bellhaven Memory Care of Maplewood', street: '10 Larch Ln', city: 'Maplewood', state: 'OH', zip: '44001', care: ['Memory Support'], administrator: 'Mia Other', phone: '(555) 010-0001' });
  });
  assert.equal(new Set(ev.items.map((i) => i.key)).size, ev.items.length, 'every item key is unique');
  assert.equal(ev.accounts.find((a) => a.account_id === 'A-MAPLE').listingId, 'bellhaven-of-maplewood', 'the listing it matches on more points keeps it');
  assert.deepEqual(keys(ev, 'bellhaven-of-maplewood'), [], 'no contradictory proposals on the linked record');
  const question = get(ev, 'possible_match|bellhaven-maplewood-memory|A-MAPLE');
  assert.equal(question.title, 'Record already linked to another community');
  assert.equal(question.action.type, 'none', 'approving is not offered');
  assert.ok(tones(question).some((line) => /already linked to Bellhaven of Maplewood/.test(line)));
  assert.ok(!get(ev, 'create_account|bellhaven-maplewood-memory'), 'nothing is created while the question is open');

  const ruled = run((d) => {
    d.listings.push({ id: 'bellhaven-maplewood-memory', name: 'Bellhaven Memory Care of Maplewood', street: '10 Larch Ln', city: 'Maplewood', state: 'OH', zip: '44001', care: ['Memory Support'], administrator: 'Mia Other', phone: '(555) 010-0001' });
  }, new Map([['bellhaven-maplewood-memory|A-MAPLE', { ruling: 'different', reason: 'Separate licence on the same campus.' }]]));
  assert.equal(get(ruled, 'create_account|bellhaven-maplewood-memory').stance, 'change');
  assert.equal(ruled.accounts.find((a) => a.account_id === 'A-MAPLE').link, 'linked');
});

// ---- ownership change when the operator's account already exists ----

test('an ownership change waits while the community\'s other record is still under another parent', () => {
  const ev = run((d) => {
    d.accounts.push({ ...d.accounts.find((a) => a.account_id === 'A-TIFFIN'), account_id: 'A-TIFFIN-2', lifetime_revenue: 0, outstanding_ar: 0, phone: '(555) 010-0005' });
  });
  const kept = get(ev, 'parent|A-TIFFIN');
  assert.equal(kept.stance, 'wait');
  assert.equal(kept.action.type, 'none');
  assert.match(kept.waitingOn, /Waiting for the parent of Bellhaven of Tiffin \(A-TIFFIN-2\) to be corrected/);
  // The record without the unpaid balance is re-parented directly; nothing is created.
  assert.deepEqual(get(ev, 'parent|A-TIFFIN-2').action.set, { parent_id: 'P-BELL' });
  assert.ok(!ev.items.some((i) => i.action.type === 'chow'));
  assert.equal(kept.blockedBy, 'parent|A-TIFFIN-2');
});

test('every waiting item names an item that is there to be decided first', () => {
  const ev = run();
  const waiting = ev.items.filter((i) => i.stance === 'wait');
  assert.ok(waiting.length);
  for (const item of waiting) assert.ok(get(ev, item.blockedBy), `${item.key} waits on ${item.blockedBy}`);
});

// ---- smaller rules ----

test('of two equally supported records the one that is still Active is kept', () => {
  const ev = run((d) => {
    Object.assign(d.accounts.find((a) => a.account_id === 'A-OWO-1'), { status: 'Inactive', phone: '(555) 030-0001' });
    d.contacts = d.contacts.filter((c) => c.contact_id !== 'C-OWO-1');
  });
  assert.equal(ev.accounts.find((a) => a.account_id === 'A-OWO-2').role, 'linked');
  assert.equal(get(ev, 'duplicate|A-OWO-1').action.set.duplicate_of_account, 'A-OWO-2');
});

test('contacts left on another operator\'s duplicate are not this review\'s business', () => {
  const ev = run((d) => {
    d.accounts.push({ ...d.accounts.find((a) => a.account_id === 'A-OTHER'), account_id: 'A-OTHER-DUP', duplicate_of_account: 'A-OTHER', status: 'Inactive' });
    d.contacts.push({ contact_id: 'C-OTHER-DUP', account_id: 'A-OTHER-DUP', name: 'Not Ours', title: 'Administrator', email: '', phone: '', is_active: true });
  });
  assert.ok(!get(ev, 'contact_move|C-OTHER-DUP'));
  assert.equal(ev.accounts.find((a) => a.account_id === 'A-OTHER-DUP').link, 'duplicate');
});

test('a listed community whose record is not Active gets a status item, and the tool\'s own flag is offered back', () => {
  const flagged = run((d) => { Object.assign(d.accounts.find((a) => a.account_id === 'A-MAPLE'), { status: 'Needs Review', note: 'Not on the Bellhaven Senior Living website. Operator unverified; confirm before outreach. (2026-01-05)' }); });
  const undo = get(flagged, 'status|A-MAPLE');
  assert.equal(undo.stance, 'change');
  assert.deepEqual(undo.action, { type: 'update_account', accountId: 'A-MAPLE', set: { status: 'Active' }, expect: { status: 'Needs Review' } });
  assert.equal(flagged.accounts.find((a) => a.account_id === 'A-MAPLE').differences, 1, 'not shown as "all fields agree"');

  // Flagged or made inactive by someone else, for a reason the tool cannot see: a person decides.
  const other = run((d) => { d.accounts.find((a) => a.account_id === 'A-MAPLE').status = 'Inactive'; });
  assert.equal(get(other, 'status|A-MAPLE').stance, 'none');
  assert.ok(!get(run(), 'status|A-MAPLE'));
});

test('care type: several published offerings and none matching is a question worded as such', () => {
  const item = get(run((d) => {
    d.listings[0].care = ['Assisted Living', 'Memory Support'];
    d.accounts.find((a) => a.account_id === 'A-MAPLE').care_type = 'Skilled Nursing';
  }), 'care|A-MAPLE');
  assert.equal(item.stance, 'none');
  assert.match(item.effect, /the CRM value matches none of them/);
  assert.ok(tones(item).some((line) => /matches none of the published offerings/.test(line)));
});

test('the reason for a link notes a name that only matches once spelling is set aside', () => {
  const ev = run((d) => { Object.assign(d.accounts.find((a) => a.account_id === 'A-GOSHEN'), { name: 'The Bellhaven of Goshen' }); });
  assert.match(get(ev, 'phone|A-GOSHEN').basis, /^Name \(written differently\), street address and administrator match the website\.$/);
});

// ---- found by the second independent review ----

const annex = { id: 'bellhaven-annex', name: 'Bellhaven Annex', street: '10 Larch Ln', city: 'Maplewood', state: 'OH', zip: '44001', care: ['Memory Support'], administrator: 'Mia Other', phone: '(555) 010-0099' };

test('a record that already stands for one community cannot be confirmed as a second one', () => {
  // Only the address ties A-MAPLE to the annex. To Maplewood it is tied by everything.
  const key = 'possible_match|bellhaven-annex|A-MAPLE';
  const ev = run((d) => { d.listings.push(annex); });
  const question = get(ev, key);
  assert.equal(question.title, 'Record already linked to another community');
  assert.equal(question.action.type, 'none', 'approving is not offered, from the start');
  assert.ok(tones(question).some((line) => /already linked to Bellhaven of Maplewood/.test(line)));

  // Even a saved "same facility" answer is not accepted for it.
  const forced = run((d) => { d.listings.push(annex); }, new Map([['bellhaven-annex|A-MAPLE', { ruling: 'same', reason: 'Looks the same to me.' }]]));
  assert.equal(forced.accounts.find((a) => a.account_id === 'A-MAPLE').listingId, 'bellhaven-of-maplewood');
  assert.equal(get(forced, key).action.type, 'none');
  assert.equal(forced.listings.find((l) => l.id === 'bellhaven-annex').link, 'unconfirmed', 'the listing is never shown as settled without an account');
  assert.deepEqual(keys(forced, 'bellhaven-of-maplewood'), []);

  // Ruling it out is the way forward: then the annex gets its own account.
  const ruled = run((d) => { d.listings.push(annex); }, new Map([['bellhaven-annex|A-MAPLE', { ruling: 'different', reason: 'Separate building.' }]]));
  assert.equal(get(ruled, 'create_account|bellhaven-annex').stance, 'change');
});

test('one record confirmed for two listings stays with the first, and the second answer is asked again', () => {
  const second = { id: 'bellhaven-harbor-house', name: 'Bellhaven Harbor House', street: '40 Heron Point Dr', city: 'Port Clinton', state: 'OH', zip: '44004', care: ['Assisted Living'], administrator: 'Hal Other', phone: '(555) 010-0098' };
  const key = 'possible_match|bellhaven-harbor-house|A-PC-OLD';
  const asked = get(run((d) => { d.listings.push(second); }), key);
  assert.equal(asked.action.type, 'confirm_identity', 'nothing links the record yet, so the question can be answered either way');

  const both = run((d) => { d.listings.push(second); }, new Map([
    ['bellhaven-of-port-clinton|A-PC-OLD', { ruling: 'same', reason: 'Old record of the same building.' }],
    ['bellhaven-harbor-house|A-PC-OLD', { ruling: 'same', reason: 'Old record of the same building.' }],
  ]));
  assert.equal(both.accounts.find((a) => a.account_id === 'A-PC-OLD').listingId, 'bellhaven-of-port-clinton');
  const again = get(both, key);
  assert.equal(again.title, 'Record already linked to another community');
  assert.equal(again.action.type, 'none');
  assert.notEqual(again.identityFingerprint, asked.identityFingerprint, 'so the earlier "same facility" answer no longer counts');
});

test('website text that is not a phone number matches nothing and is never written as a phone', () => {
  const ev = run((d) => {
    d.listings.find((l) => l.id === 'bellhaven-of-goshen').phone = 'Coming soon';
    d.listings.find((l) => l.id === 'bellhaven-of-batavia').phone = 'Coming soon';
    d.accounts.find((a) => a.account_id === 'A-OTHER').phone = '';
    d.accounts.find((a) => a.account_id === 'A-UNION').phone = '';
  });
  assert.ok(!ev.items.some((i) => i.kind === 'possible_match' && ['A-OTHER'].includes(i.accountId)), 'a record with no phone is not a match for it');
  assert.equal(get(ev, 'phone|A-GOSHEN'), undefined, 'and it is not proposed as the new phone');
  const row = ev.comparisons['bellhaven-of-goshen'].records[0].fields.find((f) => f.field === 'phone');
  assert.equal(row.result, 'na');
  assert.equal(row.site, 'Coming soon', 'the text is still shown');
  assert.match(row.note, /not a phone number/);
  assert.equal(get(ev, 'create_account|bellhaven-of-batavia').action.account.phone, '');
});

test('the published administrator as a contact with no title is a difference, settled by setting the title', () => {
  const ev = run((d) => { d.contacts.find((c) => c.contact_id === 'C-GOSHEN').title = ''; });
  const item = get(ev, 'administrator|A-GOSHEN');
  assert.equal(item.title, 'Administrator contact has no title');
  assert.equal(item.stance, 'change');
  assert.deepEqual(item.action, { type: 'update_contact', contactId: 'C-GOSHEN', accountId: 'A-GOSHEN', set: { title: 'Administrator' }, expect: { title: '' } });
  assert.match(item.effect, /No contact is created/);
  assert.equal(ev.accounts.find((a) => a.account_id === 'A-GOSHEN').differences, 2, 'phone and the missing title');
  // With a title, any title, the person is on the account and nothing is proposed.
  const titled = run((d) => { d.contacts.find((c) => c.contact_id === 'C-GOSHEN').title = 'Executive Director'; });
  assert.equal(get(titled, 'administrator|A-GOSHEN'), undefined);
});

test('a duplicate is not recommended when marking it would leave no Active record', () => {
  const ev = run((d) => { d.accounts.find((a) => a.account_id === 'A-OWO-1').status = 'Inactive'; });
  const dup = get(ev, 'duplicate|A-OWO-2');
  assert.equal(dup.stance, 'none');
  assert.ok(tones(dup).some((line) => /would leave the community with no Active record/.test(line)));
  assert.notEqual(dup.fingerprint, get(run(), 'duplicate|A-OWO-2').fingerprint);
});

test('two accounts kept for billing for one community do not stand in each other\'s way', () => {
  const ev = run((d) => {
    d.accounts.push({ ...d.accounts.find((a) => a.account_id === 'A-TIFFIN'), account_id: 'A-TIFFIN-B', parent_id: 'P-HARB', parent_name: 'Harborview Care Group (Parent Account)' });
  });
  assert.deepEqual(get(ev, 'parent|A-TIFFIN').action.alsoKept, ['A-TIFFIN-B']);
  assert.deepEqual(get(ev, 'parent|A-TIFFIN-B').action.alsoKept, ['A-TIFFIN']);
  assert.equal(get(run(), 'parent|A-TIFFIN').action.alsoKept, undefined, 'absent in the usual case');
});

test('a question is titled by what actually matches', () => {
  const ev = run((d) => {
    // Same name, another city, and the published phone: a question about the phone.
    d.accounts.push({ ...d.accounts.find((a) => a.account_id === 'A-OTHER'), account_id: 'A-BAT-FAR', name: 'Bellhaven of Batavia', billing_street: '5 Far Rd', billing_city: 'Dayton', billing_zip: '45400', phone: '(555) 010-0007', parent_id: 'P-BELL' });
  });
  const question = get(ev, 'possible_match|bellhaven-of-batavia|A-BAT-FAR');
  assert.equal(question.title, 'Record with the published phone number');
  assert.ok(!tones(question).some((line) => /only record under that parent at this address/.test(line)));
});

// ---- the two kinds of candidate record ----

const account = (ev, id) => ev.accounts.find((a) => a.account_id === id);
const record = (ev, listingId, id) => ev.comparisons[listingId].records.find((r) => r.account.account_id === id);

test('a record that shares details with a listing that already has its confirmed account is "relationship unverified"', () => {
  const ev = run();
  // Port Clinton has its confirmed account (A-PC). A-PC-OLD only shares the address.
  const extra = account(ev, 'A-PC-OLD');
  assert.equal(extra.link, 'unverified');
  assert.equal(extra.role, 'relationship unverified');
  assert.equal(extra.listingId, 'bellhaven-of-port-clinton');
  assert.equal(extra.match.reason, 'Shares address with linked facility');
  assert.equal(extra.match.explanation, "This listing already has a confirmed CRM account. This record shares details with it, but we don't know whether it represents the same facility.");
  assert.equal(extra.match.linkedAccountId, 'A-PC');
  assert.equal(account(ev, 'A-PC').link, 'linked', 'the confirmed account is still linked');
  assert.equal(ev.listings.find((l) => l.id === 'bellhaven-of-port-clinton').link, 'linked');
  // The comparison view says the same thing about the same record.
  const shown = record(ev, 'bellhaven-of-port-clinton', 'A-PC-OLD');
  assert.equal(shown.role, 'relationship unverified');
  assert.deepEqual(shown.match, extra.match);
  assert.equal(record(ev, 'bellhaven-of-port-clinton', 'A-PC').match, undefined);
  assert.ok(!/duplicate|same facility\b(?! )/i.test(extra.match.reason), 'the reason does not claim it is the same facility');
});

test('a candidate for a listing with no confirmed account is an "unconfirmed match", and so is every other candidate for it', () => {
  const ev = run((d) => {
    d.listings.push({ id: 'bellhaven-of-kettle', name: 'Bellhaven of Kettle', street: '5 Forge Rd', city: 'Kettle', state: 'OH', zip: '44020', care: ['Assisted Living'], administrator: 'Kit New', phone: '(555) 010-0020' });
    const base = d.accounts.find((a) => a.account_id === 'A-OTHER');
    // Three records, each with one thing in common with the listing and nothing more.
    d.accounts.push({ ...base, account_id: 'A-KET-1', name: 'Forge Road Care', billing_street: '5 Forge Road', billing_city: 'Kettle', billing_zip: '44020', phone: '(555) 030-0021' });
    d.accounts.push({ ...base, account_id: 'A-KET-2', name: 'Kettle Senior Home', billing_street: '5 Forge Rd', billing_city: 'Kettle', billing_zip: '44020', phone: '(555) 030-0022', parent_id: 'P-BELL' });
    d.accounts.push({ ...base, account_id: 'A-KET-3', name: 'Lakeside Home', billing_street: '9 Other Way', billing_city: 'Dayton', billing_zip: '45400', phone: '(555) 010-0020' });
  });
  assert.equal(ev.listings.find((l) => l.id === 'bellhaven-of-kettle').link, 'unconfirmed');
  for (const id of ['A-KET-1', 'A-KET-2', 'A-KET-3']) {
    const a = account(ev, id);
    assert.equal(a.link, 'unconfirmed', id);
    assert.equal(a.role, 'unconfirmed match');
    assert.equal(a.match.explanation, "Some details match this website listing, but we haven't confirmed which CRM account represents the facility.");
    assert.equal(a.match.linkedAccountId, null, 'no account is confirmed for the listing');
    assert.deepEqual(record(ev, 'bellhaven-of-kettle', id).match, a.match);
  }
  // Each record carries its own reason.
  assert.equal(account(ev, 'A-KET-1').match.reason, 'Shares address with the website listing');
  assert.equal(account(ev, 'A-KET-3').match.reason, 'Shares phone with the website listing');
});

test('a similar name alone is given as the reason, and confirming one candidate turns the others into "relationship unverified"', () => {
  const similar = account(run((d) => { d.accounts.find((a) => a.account_id === 'A-UNION').phone = ''; }), 'A-UNION');
  assert.equal(similar.link, 'unconfirmed');
  assert.equal(similar.match.reason, 'Has a similar name to the website listing, in the same city');

  const two = (identity) => run((d) => {
    d.listings.push({ id: 'bellhaven-of-kettle', name: 'Bellhaven of Kettle', street: '5 Forge Rd', city: 'Kettle', state: 'OH', zip: '44020', care: ['Assisted Living'], administrator: 'Kit New', phone: '(555) 010-0020' });
    const base = d.accounts.find((a) => a.account_id === 'A-OTHER');
    d.accounts.push({ ...base, account_id: 'A-KET-1', name: 'Forge Road Care', billing_street: '5 Forge Road', billing_city: 'Kettle', billing_zip: '44020', phone: '(555) 030-0021' });
    d.accounts.push({ ...base, account_id: 'A-KET-2', name: 'Kettle Senior Home', billing_street: '5 Forge Rd', billing_city: 'Kettle', billing_zip: '44020', phone: '(555) 030-0022' });
  }, identity);
  const before = two();
  const after = two(new Map([['bellhaven-of-kettle|A-KET-1', { ruling: 'same', reason: 'Confirmed by phone.' }]]));
  assert.equal(account(after, 'A-KET-1').link, 'linked');
  assert.equal(account(after, 'A-KET-2').link, 'unverified');
  assert.equal(account(after, 'A-KET-2').match.reason, 'Shares address with linked facility');
  assert.equal(account(after, 'A-KET-2').match.linkedAccountId, 'A-KET-1');
  // The label is display only: the question itself, and so any saved answer to it, is unchanged.
  const key = 'possible_match|bellhaven-of-kettle|A-KET-2';
  assert.equal(get(before, key).identityFingerprint, get(after, key).identityFingerprint);
});

test('a record that is a candidate for two listings is shown under the one that has no confirmed account', () => {
  const ev = run((d) => {
    // A second community at the Port Clinton address, with no account of its own.
    d.listings.push({ id: 'bellhaven-harbor-house', name: 'Bellhaven Harbor House', street: '40 Heron Point Dr', city: 'Port Clinton', state: 'OH', zip: '44004', care: ['Assisted Living'], administrator: 'Hal Other', phone: '(555) 010-0098' });
  });
  const shared = account(ev, 'A-PC-OLD');
  assert.equal(shared.link, 'unconfirmed');
  assert.equal(shared.listingId, 'bellhaven-harbor-house');
  // In each listing's own comparison it is described from that listing's side.
  assert.equal(record(ev, 'bellhaven-harbor-house', 'A-PC-OLD').role, 'unconfirmed match');
  assert.equal(record(ev, 'bellhaven-of-port-clinton', 'A-PC-OLD').role, 'relationship unverified');
});

test('a possible match is filed in the Review Queue under the same label as its Website link status', () => {
  // Port Clinton: the listing has its confirmed account, so the extra record's item is "relationship unverified".
  const ev = run();
  const extra = get(ev, 'possible_match|bellhaven-of-port-clinton|A-PC-OLD');
  assert.equal(extra.kind, 'possible_match', 'the item itself is the same kind of item as before');
  assert.equal(extra.matchOpen, true);
  assert.equal(extra.match.kind, 'unverified');
  assert.deepEqual(extra.match, account(ev, 'A-PC-OLD').match, 'the queue and the CRM Accounts tab describe the record the same way');

  const kettle = (identity) => run((d) => {
    d.listings.push({ id: 'bellhaven-of-kettle', name: 'Bellhaven of Kettle', street: '5 Forge Rd', city: 'Kettle', state: 'OH', zip: '44020', care: ['Assisted Living'], administrator: 'Kit New', phone: '(555) 010-0020' });
    const base = d.accounts.find((a) => a.account_id === 'A-OTHER');
    d.accounts.push({ ...base, account_id: 'A-KET-1', name: 'Forge Road Care', billing_street: '5 Forge Road', billing_city: 'Kettle', billing_zip: '44020', phone: '(555) 030-0021' });
    d.accounts.push({ ...base, account_id: 'A-KET-2', name: 'Kettle Senior Home', billing_street: '5 Forge Rd', billing_city: 'Kettle', billing_zip: '44020', phone: '(555) 030-0022' });
  }, identity);
  const key = (id) => `possible_match|bellhaven-of-kettle|${id}`;

  // No account is confirmed for the listing: both candidates are "unconfirmed match".
  const before = kettle();
  for (const id of ['A-KET-1', 'A-KET-2']) {
    assert.equal(get(before, key(id)).match.kind, 'unconfirmed', id);
    assert.equal(get(before, key(id)).matchOpen, true, id);
    assert.deepEqual(get(before, key(id)).match, account(before, id).match, id);
  }

  // Confirm the first. The second is now an additional record beside a confirmed account.
  const oneConfirmed = kettle(new Map([['bellhaven-of-kettle|A-KET-1', { ruling: 'same', reason: 'Confirmed by phone.' }]]));
  const second = get(oneConfirmed, key('A-KET-2'));
  assert.equal(second.match.kind, 'unverified');
  assert.equal(second.matchOpen, true);
  assert.deepEqual(second.match, account(oneConfirmed, 'A-KET-2').match);
  // Its label changed and its question did not, so an answer already given to it (even "unresolved") still stands.
  assert.equal(second.fingerprint, get(before, key('A-KET-2')).fingerprint);
  assert.equal(second.identityFingerprint, get(before, key('A-KET-2')).identityFingerprint);

  // Answered items keep the type of the question that was asked, and are no longer shown as an open status.
  const bothAnswered = kettle(new Map([
    ['bellhaven-of-kettle|A-KET-1', { ruling: 'same', reason: 'Confirmed by phone.' }],
    ['bellhaven-of-kettle|A-KET-2', { ruling: 'different', reason: 'A separate home at the same address.' }],
  ]));
  const confirmed = get(bothAnswered, key('A-KET-1'));
  assert.equal(confirmed.matchOpen, false);
  assert.equal(confirmed.match.kind, 'unconfirmed', 'a record is never described as an extra beside itself');
  const ruledOut = get(bothAnswered, key('A-KET-2'));
  assert.equal(ruledOut.matchOpen, false);
  assert.equal(ruledOut.match.kind, 'unverified');
  // Every possible-match item has a label, so none falls back to an unlabelled type.
  for (const item of [...ev.items, ...before.items, ...bothAnswered.items].filter((i) => i.kind === 'possible_match')) {
    assert.ok(['unconfirmed', 'unverified'].includes(item.match.kind), item.key);
  }
});

// ---- earlier records that point to another account ----

test('the CRM field an earlier record points through decides its label: legacy account or duplicate', () => {
  const ev = run((d) => {
    const base = d.accounts.find((a) => a.account_id === 'A-OTHER');
    // Kept for billing after a change of operator: points to the current account.
    d.accounts.push({ ...base, account_id: 'A-OLD-OP', name: 'Old Operator Home', chow_current_account: 'A-OTHER' });
    // Marked as a duplicate: points to the account that was kept.
    d.accounts.push({ ...base, account_id: 'A-COPY', name: 'Other Home (copy)', duplicate_of_account: 'A-OTHER', status: 'Inactive' });
    // Both fields set, pointing to different accounts.
    d.accounts.push({ ...base, account_id: 'A-BOTH', name: 'Other Home (both)', chow_current_account: 'A-OLD-OP', duplicate_of_account: 'A-OTHER', status: 'Inactive' });
  });
  const kept = account(ev, 'A-OTHER');

  const legacy = account(ev, 'A-OLD-OP');
  assert.equal(legacy.link, 'legacy');
  assert.equal(legacy.pointsTo, 'A-OTHER', 'the destination is the account named in chow_current_account');
  assert.equal(legacy.pointsToName, kept.name);

  const duplicate = account(ev, 'A-COPY');
  assert.equal(duplicate.link, 'duplicate');
  assert.equal(duplicate.pointsTo, 'A-OTHER', 'the destination is the account named in duplicate_of_account');
  assert.equal(duplicate.pointsToName, kept.name);

  // A record with both is a duplicate, and its destination is the account that was kept.
  const both = account(ev, 'A-BOTH');
  assert.equal(both.link, 'duplicate');
  assert.equal(both.pointsTo, 'A-OTHER');

  // The account they point to is not relabelled by being pointed at, and the old label is gone.
  assert.equal(kept.link, 'unrelated');
  assert.ok(!ev.accounts.some((a) => a.link === 'superseded'));
});

test('a second linked record is not labelled a duplicate until the CRM marks it as one', () => {
  // Owosso has two records that both match the listing. Neither is marked yet.
  const before = run();
  assert.equal(account(before, 'A-OWO-1').link, 'linked');
  assert.equal(account(before, 'A-OWO-2').link, 'linked');
  const extra = [account(before, 'A-OWO-1'), account(before, 'A-OWO-2')].find((a) => a.role === 'duplicate');
  assert.ok(extra, 'one of the two is the record proposed as a duplicate');
  const keep = extra.account_id === 'A-OWO-1' ? 'A-OWO-2' : 'A-OWO-1';

  // Mark it the way an approved duplicate decision does.
  const after = run((d) => Object.assign(d.accounts.find((a) => a.account_id === extra.account_id), { duplicate_of_account: keep, status: 'Inactive' }));
  assert.equal(account(after, extra.account_id).link, 'duplicate');
  assert.equal(account(after, extra.account_id).pointsTo, keep);
  assert.equal(account(after, keep).link, 'linked', 'the account that was kept stays linked to the listing');
});

// ---- recommending "different facility" ----

const UNION = 'possible_match|bellhaven-at-union-square|A-UNION';

const settled = (ev, key = UNION) => ev.ruledOut.find((r) => r.key === key);

test('a similar name is ruled out by itself when the street, phone and administrator all differ, and the account is proposed', () => {
  const ev = run();
  assert.deepEqual(keys(ev, 'bellhaven-at-union-square'), ['create_account:change'], 'there is no identity question');
  const create = get(ev, 'create_account|bellhaven-at-union-square');
  assert.equal(create.action.account.parent_id, 'P-BELL');
  assert.deepEqual(create.action.notAccounts, ['A-UNION'], 'the record that was ruled out is never taken for the new account');
  assert.match(create.about, /the only possible match was ruled out because the street address, phone, and administrator all differ\.$/);
  assert.ok(tones(create).some((t) => /Ruled out by the evidence: Union Square Senior Living, .*12 Commerce Pkwy.*\(555\) 030-0008.*Uri Other.*80 Union Green Dr, \(555\) 010-0008 and Una New/.test(t)), tones(create).join('\n'));
  assert.ok(!tones(create).some((t) => /reviewer/.test(t)), 'nobody is said to have decided it');
  const record = ev.accounts.find((a) => a.account_id === 'A-UNION');
  assert.deepEqual([record.link, record.role], ['ruled_out', 'ruled out automatically']);
  assert.equal(ev.listings.find((l) => l.id === 'bellhaven-at-union-square').link, 'missing');
  assert.ok(!ev.items.some((i) => i.accountId === 'A-UNION'), 'and nothing is proposed for that record');
  assert.equal(ev.comparisons['bellhaven-at-union-square'].records[0].role, 'ruled out automatically');
});

test('the evidence for a rule-out is kept with it, with the parent as context only', () => {
  const item = settled(run());
  assert.equal(item.evidence[0].tone, 'differ');
  assert.match(item.evidence[0].text, /^Ruled out as a different facility\. .*all three differ/);
  for (const line of [/^differ: Street address differs/, /^differ: Phone differs/, /^differ: Its contacts do not include/]) assert.ok(tones(item).some((t) => line.test(t)), String(line));
  assert.ok(tones(item).some((t) => /^info: Filed under .*not used as evidence/.test(t)));
  const underBellhaven = run((d) => { d.accounts.find((a) => a.account_id === 'A-UNION').parent_id = 'P-BELL'; });
  assert.ok(settled(underBellhaven), 'the parent does not change the result');
});

test('a clear mismatch does not settle another record that is still in question', () => {
  const ev = run((d) => d.accounts.push({ ...d.accounts.find((a) => a.account_id === 'A-OTHER'), account_id: 'A-GREEN', name: 'Green Court', billing_street: '80 Union Green Dr', billing_city: 'New Albany', billing_zip: '44008' }));
  assert.ok(settled(ev));
  assert.deepEqual(keys(ev, 'bellhaven-at-union-square'), ['possible_match:none'], 'no account is proposed while a candidate is open');
});

test('a reviewer who has answered about the record comes before the evidence', () => {
  const answered = (ruling) => run(undefined, new Map([['bellhaven-at-union-square|A-UNION', { ruling, reason: 'Asked.' }]]));
  assert.deepEqual(keys(answered('unresolved'), 'bellhaven-at-union-square'), ['possible_match:different']);
  assert.equal(answered('same').accounts.find((a) => a.account_id === 'A-UNION').link, 'linked');
  assert.equal(answered('different').accounts.find((a) => a.account_id === 'A-UNION').role, 'ruled out');
  for (const r of ['unresolved', 'same', 'different']) assert.deepEqual(answered(r).ruledOut, []);
});

test('the rule-out is about the evidence, not about one community', () => {
  const ev = run((d) => {
    d.accounts.push({ ...d.accounts.find((a) => a.account_id === 'A-OTHER'), account_id: 'A-GROVE', name: 'Larkspur Grove House', billing_street: '3 Quarry Rd', billing_city: 'Dayton', billing_state: 'OH', billing_zip: '44055', phone: '(555) 030-0055' });
    d.contacts.push({ contact_id: 'C-GROVE', account_id: 'A-GROVE', name: 'Gil Third', title: 'Administrator', email: '', phone: '', is_active: true });
    d.listings.push({ ...d.listings[0], id: 'bellhaven-larkspur-grove', name: 'Bellhaven Larkspur Grove', street: '700 Orchard Ave', city: 'Dayton', zip: '44056', administrator: 'Lara Published', phone: '(555) 010-0055' });
  });
  assert.ok(settled(ev, 'possible_match|bellhaven-larkspur-grove|A-GROVE'));
  assert.equal(get(ev, 'create_account|bellhaven-larkspur-grove').stance, 'change');
});

test('missing data and formatting are not conflicts, so the question stays neutral', () => {
  const union = (d) => d.accounts.find((a) => a.account_id === 'A-UNION');
  const listing = (d) => d.listings.find((l) => l.id === 'bellhaven-at-union-square');
  const contact = (d) => d.contacts.find((c) => c.contact_id === 'C-UNION');
  const cases = {
    'no phone in the CRM': (d) => { union(d).phone = ''; },
    'no phone on the website': (d) => { listing(d).phone = 'Coming soon'; },
    'half a phone number': (d) => { union(d).phone = '030-0008'; },
    'the same phone with a country code and an extension': (d) => { union(d).phone = '+1 555.010.0008 ext. 4'; },
    'no street in the CRM': (d) => { union(d).billing_street = ''; },
    'a billing PO Box': (d) => { union(d).billing_street = 'P.O. Box 12'; },
    'another number on the same street': (d) => { union(d).billing_street = '12 Union Green Drive, Suite 3'; },
    'a street with no house number': (d) => { union(d).billing_street = 'Commerce Parkway'; },
    'no contacts': (d) => { d.contacts = d.contacts.filter((c) => c !== contact(d)); },
    'no contact titled Administrator': (d) => { contact(d).title = 'Billing Coordinator'; },
    'no administrator on the website': (d) => { listing(d).administrator = ''; },
    'an administrator who shares a name': (d) => { contact(d).name = 'U. New'; },
  };
  for (const [what, change] of Object.entries(cases)) {
    const item = get(run(change), UNION);
    assert.equal(item.stance, 'none', what);
    assert.doesNotMatch(item.evidence.map((e) => e.text).join(' '), /Recommended answer|Ruled out/, what);
    assert.ok(!get(run(change), 'create_account|bellhaven-at-union-square'), what);
  }
  const missing = tones(get(run(cases['no phone in the CRM']), UNION));
  assert.ok(missing.some((t) => /^unknown: Phone cannot be compared/.test(t)), missing.join('\n'));
  const written = tones(get(run(cases['the same phone with a country code and an extension']), UNION));
  assert.ok(written.some((t) => /^unknown: Phone is the same number, written differently/.test(t)), written.join('\n'));
});

test('a shared address is never ruled out, whatever else differs', () => {
  const ev = run((d) => { d.contacts.push({ contact_id: 'C-PC-OLD', account_id: 'A-PC-OLD', name: 'Olga Former', title: 'Administrator', email: '', phone: '', is_active: true }); });
  const item = get(ev, 'possible_match|bellhaven-of-port-clinton|A-PC-OLD');
  assert.equal(item.stance, 'none');
  assert.ok(tones(item).some((t) => /^agree: Street address matches/.test(t)));
});

// ---- the line the queue shows for each finding ----

test('every finding says in one line what to decide and why, and the line is not part of its fingerprint', () => {
  const ev = run();
  const opens = { change: /^Confirm /, keep: /^Confirm keeping /, different: /^Confirm whether /, none: /^Decide (whether|which|what) /, wait: /^Waiting for / };
  for (const item of ev.items) {
    assert.match(item.about, opens[item.stance], item.key);
    assert.match(item.about, /^[^\n]+\. [^\n]+\.$/, `${item.key}: what to do, then why`);
    assert.doesNotMatch(item.about, /undefined|null|\[object/, item.key);
    assert.ok(item.about.length <= 210, `${item.key}: ${item.about.length} characters`);
  }
});

test('a match question names what matches, what differs and what cannot be compared', () => {
  const union = (change) => get(run((d) => change?.(d.accounts.find((a) => a.account_id === 'A-UNION'), d)), UNION).about;
  const asked = run(undefined, new Map([['bellhaven-at-union-square|A-UNION', { ruling: 'unresolved' }]]));
  assert.equal(get(asked, UNION).about, 'Confirm whether these are different facilities. The street address, phone, and administrator all differ.');
  assert.equal(union((a) => { a.phone = ''; }), 'Decide whether these are the same facility. Only the city and a similar name match, but the street address and administrator differ.');
  assert.equal(union((a, d) => { Object.assign(a, { phone: '', billing_street: 'PO Box 1' }); d.contacts = []; }), 'Decide whether these are the same facility. Only the city and a similar name match, and the street address, phone, and administrator cannot be compared.');
  assert.match(union((a) => { a.phone = '+1 (555) 010-0008 ext. 2'; }), /The phone matches, but the street address, name, and administrator differ\.$/);
  assert.equal(get(run(), 'possible_match|bellhaven-of-port-clinton|A-PC-OLD').about, 'Decide whether this is a second record of the same facility. The street address matches, but the name and phone differ.');
});

test('the line carries the values and the reason behind each kind of finding', () => {
  const ev = run();
  assert.match(get(ev, 'parent|A-LIMA').about, /Its website lists this community, but the CRM has it under Harborview Care Group\.$/);
  assert.match(get(ev, 'phone|A-LIMA').about, /\(555\) 010-0002.*the CRM has \(555\) 020-0002\.$/);
  assert.match(get(ev, 'administrator|A-LIMA').about, /adding Lia New as Administrator.*the CRM has Lou Old\.$/);
  assert.match(get(ev, 'parent|A-TIFFIN').about, /unpaid balance of \$9,100 mean this account is kept and a new one is created\.$/);
  assert.match(get(ev, 'address|A-ASH').about, /^Confirm keeping the CRM address\. It is a billing PO Box/);
  assert.match(get(ev, 'duplicate|A-OWO-2').about, /^Confirm which record to keep\..*A-OWO-1 matches the website on more details\.$/);
  assert.match(get(ev, 'create_account|bellhaven-of-batavia').about, /^Confirm creating an account\. No CRM record in use/);
  const ruledOut = run(undefined, new Map([['bellhaven-at-union-square|A-UNION', { ruling: 'different', reason: '' }]]));
  assert.match(get(ruledOut, 'create_account|bellhaven-at-union-square').about, /the only possible match was ruled out\.$/);
  const zip = run((d) => { d.accounts.find((a) => a.account_id === 'A-GOSHEN').billing_zip = '46100'; });
  assert.equal(get(zip, 'address|A-GOSHEN').about, 'Confirm the ZIP as 46001. The street matches, but the CRM has 46100.');
  const blank = run((d) => { Object.assign(d.accounts.find((a) => a.account_id === 'A-GOSHEN'), { phone: '', parent_id: '', status: 'Inactive' }); });
  assert.match(get(blank, 'phone|A-GOSHEN').about, /but the CRM has none\.$/);
  assert.match(get(blank, 'parent|A-GOSHEN').about, /but the CRM has no parent company\.$/);
  assert.match(get(blank, 'status|A-GOSHEN').about, /^Decide whether this account should be Active\..*the CRM says Inactive without a reason\.$/);
});

test('once a listing has its account, a similar name is shown only when it is a clear mismatch, and never as a question', () => {
  const withAccount = (change = () => {}, identity) => run((d) => {
    const l = d.listings.find((x) => x.id === 'bellhaven-at-union-square');
    d.accounts.push({ ...d.accounts.find((a) => a.account_id === 'A-MAPLE'), account_id: 'A-NEW', name: l.name, billing_street: l.street, billing_city: l.city, billing_zip: l.zip, phone: l.phone });
    d.contacts.push({ contact_id: 'C-NEW', account_id: 'A-NEW', name: l.administrator, title: 'Administrator', email: '', phone: '', is_active: true });
    change(d);
  }, identity);
  assert.ok(settled(withAccount()));
  assert.ok(!tones(settled(withAccount())).some((t) => /duplicate of that record/.test(t)), 'a record that was ruled out is not suggested as a duplicate');
  assert.deepEqual(keys(withAccount(), 'bellhaven-at-union-square'), []);
  const noPhone = withAccount((d) => { d.accounts.find((a) => a.account_id === 'A-UNION').phone = ''; });
  assert.deepEqual([noPhone.ruledOut, keys(noPhone, 'bellhaven-at-union-square')], [[], []]);
  const answered = withAccount(undefined, new Map([['bellhaven-at-union-square|A-UNION', { ruling: 'different', reason: 'Asked.' }]]));
  assert.deepEqual(answered.ruledOut, [], 'a reviewer who settled it is not replaced by the tool');
});
