// Turns one website snapshot and one CRM snapshot into review items.
//
// evaluate() is a pure function: same inputs, same items. It reads nothing and
// writes nothing, which is what makes reruns predictable and the rules testable.
//
// Every item is ONE question with ONE exact effect. A facility with a wrong
// parent, a wrong phone and a missing administrator gets three items, so
// settling one never hides the others.
//
// stance is the tool's own position on an item:
//   change  the evidence supports the proposed change
//   keep    a real difference, but the CRM value should stay
//   none    the evidence is not enough for a recommendation; a person decides
//   wait    cannot be acted on until another item has been applied
import { createHash } from 'node:crypto';
import { signals, linkStrength, describeBasis } from './link.js';
import { normStreet, normName, normPhone, normPerson, isPoBox, sameText, distinctivePhrase } from './normalize.js';

const fingerprint = (material) => createHash('sha256').update(JSON.stringify(material)).digest('hex').slice(0, 16);
const money = (n) => `$${Number(n || 0).toLocaleString('en-US')}`;
const address = (street, city, state, zip) => `${street}, ${city}, ${state} ${zip}`;
const accountAddress = (a) => address(a.billing_street, a.billing_city, a.billing_state, a.billing_zip);
const listingAddress = (l) => address(l.street, l.city, l.state, l.zip);
const parentLabel = (a) => (a.parent_name || '').replace(/\s*\(Parent Account\)\s*$/, '') || 'no parent';
const contactLabel = (c) => `${c.name} (${c.title || 'no title'})`;

// The billing rule from the CRM procedure: an account with revenue history AND
// an unpaid balance must be kept as it is when its facility changes owner.
export const hasBillingHold = (a) => Number(a.lifetime_revenue) > 0 && Number(a.outstanding_ar) > 0;

const UNVERIFIED_WRITE = "The CRM's published API description does not list the fields this write needs. It is proven against the local simulated CRM; the first authorised live write must be read back to confirm it.";

// Field-by-field comparison of one listing with one linked account.
// The same rows feed the side-by-side view and the review items.
export function compareFields(listing, account, contacts, operator, operatorParentId) {
  const rows = [];

  const sameName = sameText(listing.name, account.name);
  rows.push({
    field: 'name', label: 'Name', site: listing.name, crm: account.name,
    result: sameName ? 'agree' : 'differ',
    note: sameName ? '' : normName(listing.name) === normName(account.name) ? 'Same name, written differently' : 'Different name',
  });

  rows.push({
    field: 'parent', label: 'Parent company', site: operator.name, crm: parentLabel(account),
    result: account.parent_id === operatorParentId ? 'agree' : 'differ', note: '',
  });

  const streetSame = normStreet(listing.street) === normStreet(account.billing_street);
  const parts = [];
  if (!streetSame) parts.push('street');
  if (!sameText(listing.city, account.billing_city)) parts.push('city');
  if (!sameText(listing.state, account.billing_state)) parts.push('state');
  if (listing.zip !== account.billing_zip) parts.push('ZIP');
  const poBox = isPoBox(account.billing_street);
  rows.push({
    field: 'address', label: 'Address', site: listingAddress(listing), crm: accountAddress(account),
    result: !parts.length ? 'agree' : poBox ? 'kept' : 'differ',
    note: !parts.length ? '' : poBox ? 'The CRM holds a billing PO Box, which serves a different purpose' : `Differs in: ${parts.join(', ')}`,
    parts, streetSame,
  });

  rows.push({
    field: 'phone', label: 'Phone', site: listing.phone || '(not published)', crm: account.phone || '(none)',
    result: !listing.phone ? 'na' : normPhone(listing.phone) === normPhone(account.phone) ? 'agree' : 'differ', note: '',
  });

  const named = listing.administrator && contacts.find((c) => normPerson(c.name) === normPerson(listing.administrator));
  const existingAdmins = contacts.filter((c) => /administrator/i.test(c.title || '')).map((c) => c.name);
  rows.push({
    field: 'administrator', label: 'Administrator', site: listing.administrator || '(not published)',
    crm: contacts.length ? contacts.map(contactLabel).join('; ') : '(no contacts)',
    result: !listing.administrator ? 'na' : named ? 'agree' : 'differ',
    note: !listing.administrator || named ? '' : existingAdmins.length ? `The CRM lists ${existingAdmins.join(', ')} as Administrator` : 'No Administrator contact in the CRM',
    existingAdmins,
  });

  const unmapped = listing.care.filter((offering) => !operator.careTypeMap[offering]);
  const mapped = listing.care.map((offering) => operator.careTypeMap[offering]).filter(Boolean);
  let careResult = 'differ';
  let careNote = '';
  if (unmapped.length) {
    careResult = 'uncertain';
    careNote = `No CRM equivalent is configured for "${unmapped.join('", "')}"`;
  } else if (mapped.includes(account.care_type)) {
    careResult = mapped.length === 1 ? 'agree' : 'partial';
    careNote = mapped.length === 1
      ? (sameText(listing.care[0], account.care_type) ? '' : 'Equivalent wording')
      : 'The CRM field holds one value; it matches one of the published offerings';
  }
  rows.push({ field: 'care', label: 'Care type', site: listing.care.join('; '), crm: account.care_type || '(none)', result: careResult, note: careNote, mapped });

  return rows;
}

// The account that would be created for a listing (new community, or the new
// side of an ownership change with billing history).
function newAccountSpec(listing, operator, operatorParentId) {
  return {
    name: listing.name,
    parent_id: operatorParentId,
    billing_street: listing.street,
    billing_city: listing.city,
    billing_state: listing.state,
    billing_zip: listing.zip,
    care_type: operator.careTypeMap[listing.care[0]] ?? '',
    phone: listing.phone || '',
    status: 'Active',
  };
}

// A sentence from the operator's own site that mentions the record's current
// parent, for example an acquisition announcement. Context only: it is about
// the operator, not about the record.
function operatorMention(account, siteContext) {
  const words = parentLabel(account).split(' ');
  for (let n = words.length; n >= 1; n -= 1) {
    const phrase = words.slice(0, n).join(' ');
    if (phrase.length < 5 || phrase === 'no parent') break;
    for (const page of siteContext) {
      const sentence = page.text.split(/(?<=[.!?])\s+/).find((s) => s.toLowerCase().includes(phrase.toLowerCase()));
      if (sentence) return { phrase, sentence: sentence.trim(), page: page.path };
    }
  }
  return null;
}

export function evaluate({ operator, listings, accounts, contacts, siteContext = [], identity = new Map() }) {
  const operatorParents = accounts.filter((a) => a.name === operator.crmParentName);
  if (operatorParents.length !== 1) {
    throw new Error(`Expected exactly one CRM account named "${operator.crmParentName}", found ${operatorParents.length}.`);
  }
  const operatorParentId = operatorParents[0].account_id;

  const referencedAsParent = new Set(accounts.map((a) => a.parent_id).filter(Boolean));
  const isParentAccount = (a) => referencedAsParent.has(a.account_id) || /\(Parent Account\)\s*$/.test(a.name);
  const facilities = accounts.filter((a) => !isParentAccount(a));
  const byId = new Map(accounts.map((a) => [a.account_id, a]));
  const contactsBy = new Map();
  for (const c of contacts) {
    if (!contactsBy.has(c.account_id)) contactsBy.set(c.account_id, []);
    contactsBy.get(c.account_id).push(c);
  }
  const contactsOf = (id) => contactsBy.get(id) ?? [];

  // An account an earlier correction already pointed somewhere else is settled:
  // it is not matched again and never proposed for another change.
  const isRetired = (a) => !!(a.duplicate_of_account || a.chow_current_account);
  const active = facilities.filter((a) => !isRetired(a));

  const items = [];
  const accountInfo = new Map();
  const listingInfo = [];
  const comparisons = {};
  const LINK_RANK = { linked: 3, possible: 2, ruled_out: 1 };
  const note = (accountId, info) => {
    const current = accountInfo.get(accountId);
    if (!current || LINK_RANK[info.link] > LINK_RANK[current.link]) accountInfo.set(accountId, info);
  };
  const add = (item) => {
    const { material, ...rest } = item;
    items.push({ evidence: [], caveat: null, waitingOn: null, valueLabels: ['CRM', 'Website'], ...rest, fingerprint: fingerprint(material) });
  };

  const score = (r) => ['name', 'address', 'phone', 'administrator'].filter((k) => r.sig[k]).length;
  const rank = (x, y) => score(y) - score(x)
    || (y.a.parent_id === operatorParentId) - (x.a.parent_id === operatorParentId)
    || contactsOf(y.a.account_id).length - contactsOf(x.a.account_id).length
    || x.a.account_id.localeCompare(y.a.account_id);

  for (const listing of listings) {
    const facility = { facilityKey: listing.id, facilityName: listing.name, facilityPlace: `${listing.city}, ${listing.state}`, listingId: listing.id };
    const rows = active.map((a) => {
      const sig = signals(listing, a, contactsOf(a.account_id));
      return { a, sig, strength: linkStrength(sig) };
    });

    // A record elsewhere in the same city whose name contains the community's
    // own name is worth a question when nothing else is linked.
    if (!rows.some((r) => r.strength === 'linked')) {
      const phrase = distinctivePhrase(listing.name, operator.brandWords);
      if (phrase && phrase !== normName(listing.city)) {
        for (const r of rows) {
          if (!r.strength && r.sig.sameCity && ` ${normName(r.a.name)} `.includes(` ${phrase} `)) {
            r.strength = 'candidate';
            r.similarName = true;
          }
        }
      }
    }

    // A reviewer's ruling on a candidate replaces the missing evidence.
    for (const r of rows) {
      if (r.strength !== 'candidate') continue;
      r.candidate = true;
      const ruling = identity.get(`${listing.id}|${r.a.account_id}`);
      if (ruling?.ruling === 'same') { r.strength = 'linked'; r.confirmed = ruling; }
      if (ruling?.ruling === 'different') { r.strength = 'ruled_out'; r.ruledOut = ruling; }
    }

    const linked = rows.filter((r) => r.strength === 'linked');
    const candidates = rows.filter((r) => r.candidate);
    const openCandidates = rows.filter((r) => r.strength === 'candidate');

    // An account that must be kept for billing is never a "duplicate". It gets
    // the keep-and-create ownership change instead.
    const held = linked.filter((r) => r.a.parent_id !== operatorParentId && hasBillingHold(r.a));
    const others = linked.filter((r) => !held.includes(r)).sort(rank);
    const primary = others[0] ?? null;
    const extras = others.slice(1);
    const basisOf = (r) => (r.confirmed
      ? `Confirmed as this community by the reviewer: ${r.confirmed.reason}`
      : `${describeBasis(r.sig)}.`);

    comparisons[listing.id] = {
      listing,
      records: [...linked, ...candidates.filter((r) => r.strength !== 'linked')].map((r) => ({
        account: r.a,
        contacts: contactsOf(r.a.account_id),
        role: held.includes(r) ? 'kept for billing' : r === primary ? 'linked' : extras.includes(r) ? 'duplicate' : r.strength === 'ruled_out' ? 'ruled out' : 'possible match',
        basis: r.strength === 'linked' ? basisOf(r) : r.similarName ? 'Similar name in the same city. The street address is different.' : 'Street address matches. Nothing else does.',
        fields: compareFields(listing, r.a, contactsOf(r.a.account_id), operator, operatorParentId),
      })),
    };

    // 1. Differences on the linked account, one item per field.
    let differences = 0;
    if (primary) {
      const a = primary.a;
      const fields = compareFields(listing, a, contactsOf(a.account_id), operator, operatorParentId);
      differences = fields.filter((f) => !['agree', 'na'].includes(f.result)).length;
      note(a.account_id, { link: 'linked', role: 'linked', listingId: listing.id, listingName: listing.name, differences });
      const base = { ...facility, accountId: a.account_id, accountName: a.name, basis: basisOf(primary) };
      const row = Object.fromEntries(fields.map((f) => [f.field, f]));

      if (row.parent.result === 'differ') {
        add({
          ...base, key: `parent|${a.account_id}`, kind: 'parent', stance: 'change',
          title: a.parent_id ? 'Filed under a different parent' : 'No parent company',
          crmValue: parentLabel(a), siteValue: operator.name,
          evidence: [{ tone: 'info', text: `Billing check: lifetime revenue ${money(a.lifetime_revenue)}, unpaid balance ${money(a.outstanding_ar)}. The keep-and-create rule needs both, so this account is updated directly.` }],
          effect: `Set this account's parent to ${operator.name}. The account, its billing history and its contacts stay as they are.`,
          action: { type: 'update_account', accountId: a.account_id, set: { parent_id: operatorParentId }, expect: { parent_id: a.parent_id } },
          material: ['parent', a.account_id, a.parent_id, operatorParentId, 'direct'],
        });
      }
      if (row.name.result === 'differ') {
        add({
          ...base, key: `name|${a.account_id}`, kind: 'name', stance: 'change',
          title: row.name.note === 'Different name' ? 'Name differs' : 'Name is written differently',
          crmValue: a.name, siteValue: listing.name,
          effect: `Rename this account to "${listing.name}". Nothing else on the account changes.`,
          action: { type: 'update_account', accountId: a.account_id, set: { name: listing.name }, expect: { name: a.name } },
          material: ['name', a.account_id, a.name, listing.name],
        });
      }
      if (row.address.result === 'kept') {
        add({
          ...base, key: `address|${a.account_id}`, kind: 'address', stance: 'keep',
          title: 'Address is a billing PO Box', crmValue: row.address.crm, siteValue: row.address.site,
          evidence: [{ tone: 'info', text: 'The CRM has one address field and it is a billing address. A PO Box there is deliberate, so it is not overwritten with the street address.' }],
          effect: 'No CRM change. The billing PO Box is kept.',
          action: { type: 'none' },
          material: ['address', a.account_id, row.address.crm, row.address.site, 'keep'],
        });
      } else if (row.address.result === 'differ') {
        const set = {};
        if (!row.address.streetSame) set.billing_street = listing.street;
        if (!sameText(listing.city, a.billing_city)) set.billing_city = listing.city;
        if (!sameText(listing.state, a.billing_state)) set.billing_state = listing.state;
        if (listing.zip !== a.billing_zip) set.billing_zip = listing.zip;
        add({
          ...base, key: `address|${a.account_id}`, kind: 'address',
          // Same street with a different ZIP or city is a typo. A different
          // street could be a separate billing address, so a person decides.
          stance: row.address.streetSame ? 'change' : 'none',
          title: `Address differs (${row.address.parts.join(', ')})`, crmValue: row.address.crm, siteValue: row.address.site,
          evidence: row.address.streetSame ? [] : [{ tone: 'unknown', text: 'The street itself is different. It could be a separate billing address rather than an error.' }],
          effect: `Change ${Object.keys(set).map((k) => k.replace('billing_', '')).join(', ')} to the published value: ${Object.values(set).join(', ')}.`,
          action: { type: 'update_account', accountId: a.account_id, set, expect: Object.fromEntries(Object.keys(set).map((k) => [k, a[k]])) },
          material: ['address', a.account_id, row.address.crm, set],
        });
      }
      if (row.phone.result === 'differ') {
        add({
          ...base, key: `phone|${a.account_id}`, kind: 'phone', stance: 'change',
          title: 'Phone differs', crmValue: a.phone || '(none)', siteValue: listing.phone,
          effect: `${a.phone ? `Replace the account phone ${a.phone} with` : 'Set the account phone to'} the published number ${listing.phone}. The previous number stays in this tool's decision history.`,
          caveat: UNVERIFIED_WRITE,
          action: { type: 'update_account', accountId: a.account_id, set: { phone: listing.phone }, expect: { phone: a.phone } },
          material: ['phone', a.account_id, a.phone, listing.phone],
        });
      }
      if (row.administrator.result === 'differ') {
        const existing = row.administrator.existingAdmins;
        add({
          ...base, key: `administrator|${a.account_id}`, kind: 'administrator', stance: 'change',
          title: existing.length ? 'Administrator differs' : 'Administrator missing',
          crmValue: existing.length ? `${existing.join(', ')} (Administrator)` : '(no Administrator contact)', siteValue: listing.administrator,
          effect: `Add ${listing.administrator} as a contact with the title Administrator. Existing contacts are not changed${existing.length ? `, including ${existing.join(', ')}, who may no longer hold the role` : ''}.`,
          caveat: UNVERIFIED_WRITE,
          action: { type: 'create_contact', accountId: a.account_id, contact: { name: listing.administrator, title: 'Administrator' } },
          material: ['administrator', a.account_id, listing.administrator, [...existing].sort()],
        });
      }
      if (['partial', 'differ', 'uncertain'].includes(row.care.result)) {
        const single = row.care.result === 'differ' && row.care.mapped.length === 1;
        add({
          ...base, key: `care|${a.account_id}`, kind: 'care',
          stance: row.care.result === 'partial' ? 'keep' : single ? 'change' : 'none',
          title: row.care.result === 'partial' ? 'Website lists more care offerings than the CRM can hold' : 'Care type differs',
          crmValue: row.care.crm, siteValue: row.care.site,
          evidence: row.care.note ? [{ tone: row.care.result === 'partial' ? 'info' : 'unknown', text: `${row.care.note}.` }] : [],
          effect: single ? `Change care_type to "${row.care.mapped[0]}".` : 'No CRM change. The care_type field holds a single value, so the extra offering stays visible here only.',
          action: single ? { type: 'update_account', accountId: a.account_id, set: { care_type: row.care.mapped[0] }, expect: { care_type: a.care_type } } : { type: 'none' },
          material: ['care', a.account_id, a.care_type, listing.care, row.care.result],
        });
      }
    }

    // 2. Ownership change where the existing account must be kept for billing.
    for (const r of held) {
      const a = r.a;
      note(a.account_id, { link: 'linked', role: 'kept for billing', listingId: listing.id, listingName: listing.name, differences: 1 });
      const spec = newAccountSpec(listing, operator, operatorParentId);
      add({
        ...facility, accountId: a.account_id, accountName: a.name, basis: basisOf(r),
        key: `parent|${a.account_id}`, kind: 'parent', stance: 'change',
        title: 'Ownership change on an account with billing history',
        crmValue: parentLabel(a), siteValue: operator.name,
        evidence: [
          { tone: 'info', text: `Billing check: lifetime revenue ${money(a.lifetime_revenue)} and an unpaid balance of ${money(a.outstanding_ar)}. Both are present, so this account, its parent and its billing history are kept.` },
          { tone: 'info', text: 'The published phone goes on the new account. This account keeps its own phone and contacts.' },
        ],
        effect: `1. Create a new account "${listing.name}" under ${operator.name} with the published address, care type and phone. 2. Set chow_current_account on this account to the new account's ID. This account keeps its parent (${parentLabel(a)}), its status and its billing history. If a matching account already exists under ${operator.name} it is reused, so a retry cannot create a second one.`,
        caveat: UNVERIFIED_WRITE,
        action: { type: 'chow', oldAccountId: a.account_id, expect: { parent_id: a.parent_id }, account: spec },
        material: ['parent', a.account_id, a.parent_id, operatorParentId, 'chow', spec],
      });
    }

    // 3. Extra linked accounts are duplicates of the best supported one.
    for (const r of extras) {
      const a = r.a;
      note(a.account_id, { link: 'linked', role: 'duplicate', listingId: listing.id, listingName: listing.name, differences: 1 });
      const proven = (r.sig.name && r.sig.address) || !!r.confirmed;
      const balance = Number(a.outstanding_ar) > 0;
      const tie = score(r) === score(primary);
      const lonely = contactsOf(a.account_id).filter((c) => !contactsOf(primary.a.account_id).some((p) => normPerson(p.name) === normPerson(c.name)));
      add({
        ...facility, accountId: a.account_id, accountName: a.name, basis: basisOf(r),
        key: `duplicate|${a.account_id}`, kind: 'duplicate',
        stance: proven && !balance && !tie ? 'change' : 'none',
        title: 'Duplicate record', valueLabels: ['This record', 'Record to keep'],
        crmValue: `${a.name} · ${a.phone || 'no phone'}`, siteValue: `${primary.a.name} · ${primary.a.phone || 'no phone'}`,
        evidence: [
          { tone: 'agree', text: `The record to keep is supported by: ${describeBasis(primary.sig).toLowerCase()}.` },
          { tone: proven ? 'agree' : 'unknown', text: `This record: ${basisOf(r).replace(/\.$/, '').toLowerCase()}.` },
          ...(tie ? [{ tone: 'unknown', text: 'Both records are equally supported, so the tool does not choose a survivor.' }] : []),
          ...(balance ? [{ tone: 'unknown', text: `This record has an unpaid balance of ${money(a.outstanding_ar)}. Decide which record should keep the billing history.` }] : []),
          ...(a.phone && normPhone(a.phone) !== normPhone(primary.a.phone) ? [{ tone: 'info', text: `Its phone (${a.phone}) is not the published number. Nothing in either record says where it came from; it stays on this record.` }] : []),
          ...(lonely.length ? [{ tone: 'info', text: `${lonely.map(contactLabel).join('; ')} is attached only to this record. Moving that contact is a separate decision below.` }] : []),
        ],
        effect: `Set duplicate_of_account on this record to ${primary.a.account_id} (${primary.a.name}) and set its status to Inactive. Nothing is deleted: the record, its phone and its contacts stay in the CRM.`,
        action: { type: 'update_account', accountId: a.account_id, set: { duplicate_of_account: primary.a.account_id, status: 'Inactive' }, expect: { duplicate_of_account: '' } },
        material: ['duplicate', a.account_id, primary.a.account_id, proven, balance, tie],
      });
      for (const c of lonely) {
        add({
          ...facility, accountId: a.account_id, accountName: a.name, basis: basisOf(r),
          key: `contact_move|${c.contact_id}`, kind: 'contact_move', stance: 'wait',
          title: 'Contact attached only to the duplicate', valueLabels: ['This record', 'Record to keep'],
          crmValue: contactLabel(c), siteValue: '(not a contact there)',
          waitingOn: 'Waiting for the duplicate decision above to be applied.',
          effect: `After the duplicate is marked: move ${c.name} to ${primary.a.name} so the contact is not left on an inactive record.`,
          caveat: UNVERIFIED_WRITE,
          action: { type: 'none' },
          material: ['contact_move', c.contact_id, a.account_id, primary.a.account_id, 'wait'],
        });
      }
    }

    // 4. Candidates: the reviewer is asked, nothing is proposed for the CRM.
    for (const r of candidates) {
      const a = r.a;
      if (r.strength === 'candidate') note(a.account_id, { link: 'possible', role: 'possible match', listingId: listing.id, listingName: listing.name });
      if (r.strength === 'ruled_out') note(a.account_id, { link: 'ruled_out', role: 'ruled out', listingId: listing.id, listingName: listing.name });
      const people = contactsOf(a.account_id);
      // A sentence about the record's current parent is only context when that parent is another operator.
      const mention = a.parent_id === operatorParentId ? null : operatorMention(a, siteContext);
      const careAgrees = listing.care.some((offering) => operator.careTypeMap[offering] === a.care_type);
      const anchor = primary ?? held[0] ?? null;
      // "Harborview Shores of Erie" and "Bellhaven Shores of Erie" are the same
      // name once each operator's own name is set aside. Shown as evidence for
      // the reviewer; it does not link the record by itself.
      const ownWords = distinctivePhrase(listing.name, operator.brandWords).split(' ').filter(Boolean);
      const cityWords = normName(listing.city).split(' ');
      const recordWords = normName(a.name).split(' ');
      const parentWords = normName(parentLabel(a)).split(' ');
      const sameBareName = ownWords.some((w) => !cityWords.includes(w))
        && ownWords.every((w) => recordWords.includes(w))
        && recordWords.filter((w) => !ownWords.includes(w)).every((w) => parentWords.includes(w));
      const onlyOperatorRecordHere = a.parent_id === operatorParentId && !anchor
        && rows.filter((x) => x.sig.address && x.a.parent_id === operatorParentId).length === 1;
      add({
        ...facility, accountId: a.account_id, accountName: a.name, basis: null,
        key: `possible_match|${listing.id}|${a.account_id}`, kind: 'possible_match', stance: 'none',
        title: r.similarName ? 'Similarly named record in the same city' : 'Another record at this address',
        crmValue: `${a.name} · ${accountAddress(a)}`, siteValue: `${listing.name} · ${listingAddress(listing)}`,
        evidence: [
          r.similarName
            ? { tone: 'differ', text: `Street address differs: the CRM has ${a.billing_street}, the website has ${listing.street}. Same city and ZIP.` }
            : { tone: 'agree', text: 'Street address matches the website.' },
          { tone: careAgrees ? 'agree' : 'differ', text: `Care type ${careAgrees ? 'agrees' : 'differs'}: CRM "${a.care_type || 'none'}", website "${listing.care.join('; ')}".` },
          sameBareName
            ? { tone: 'agree', text: `Apart from the operator's name, the two names are the same: CRM "${a.name}", website "${listing.name}".` }
            : { tone: 'differ', text: `Name differs: CRM "${a.name}", website "${listing.name}".` },
          { tone: 'differ', text: `Phone differs: CRM ${a.phone || 'none'}, website ${listing.phone || 'not published'}.` },
          people.length
            ? { tone: 'differ', text: `Its contacts do not include the published administrator: ${people.map(contactLabel).join('; ')}.` }
            : { tone: 'unknown', text: 'It has no contacts, so the administrator cannot be compared.' },
          onlyOperatorRecordHere
            ? { tone: 'info', text: `Already filed under ${parentLabel(a)}, and it is the only record under that parent at this address. The parent alone does not link it, because the parent is what is under review.` }
            : { tone: 'info', text: `Filed under ${parentLabel(a)}. The parent is not used as evidence because it is what is under review.` },
          ...(mention ? [{ tone: 'info', text: `Website context (${mention.page}): "${mention.sentence}" This is about the operator, not about this record.` }] : []),
          ...(anchor ? [{ tone: 'info', text: `The listing is already linked to ${anchor.a.name}. If this is the same facility, it is a duplicate of that record.` }] : []),
        ],
        effect: `No CRM change either way. Approve records your confirmation that this is ${listing.name}; ${anchor ? 'it is then proposed as a duplicate of that record, as its own decision' : 'its corrections are then proposed, each as its own decision'}. Reject records that it is a different facility and leaves it untouched${anchor ? '' : '; once every candidate is ruled out, a new account is proposed'}.`,
        action: { type: 'confirm_identity', listingId: listing.id, accountId: a.account_id },
        material: ['possible_match', listing.id, a.account_id, r.sig, !!r.similarName, a.name, a.parent_id, a.phone, a.care_type, listing.name, listingAddress(listing), people.map((c) => c.name).sort(), sameBareName],
      });
    }

    // 5. No account at all: propose one, unless a candidate is still open.
    if (!linked.length && !openCandidates.length) {
      const spec = newAccountSpec(listing, operator, operatorParentId);
      const namesakes = active.filter((a) => normName(a.name) === normName(listing.name));
      add({
        ...facility, accountId: null, accountName: null, basis: null,
        key: `create_account|${listing.id}`, kind: 'create_account', stance: 'change',
        title: 'No CRM account for this community', crmValue: '(no account)', siteValue: `${listing.name} · ${listingAddress(listing)}`,
        evidence: [
          { tone: 'differ', text: 'No CRM record shares this street address, and none in this city matches the name, phone or administrator.' },
          ...namesakes.map((a) => ({ tone: 'info', text: `"${a.name}" in ${a.billing_city}, ${a.billing_state} has the same name but a different address, phone and parent. It is treated as a different facility and is not changed.` })),
          ...candidates.filter((r) => r.ruledOut).map((r) => ({ tone: 'info', text: `Ruled out by the reviewer: ${r.a.name}. ${r.ruledOut.reason}` })),
        ],
        effect: `Create an account "${listing.name}" under ${operator.name} with the published address, care type "${spec.care_type}", phone and status Active. An existing match under ${operator.name} is looked for first, so approving twice cannot create two.`,
        caveat: UNVERIFIED_WRITE,
        action: { type: 'create_account', account: spec },
        material: ['create_account', listing.id, spec],
      });
    }

    // The published administrator of an account that does not exist yet.
    if (listing.administrator && !primary && (held.length || (!linked.length && !openCandidates.length))) {
      add({
        ...facility, accountId: null, accountName: null, basis: null,
        key: `administrator|new|${listing.id}`, kind: 'administrator', stance: 'wait',
        title: 'Administrator for the new account', crmValue: '(account not created yet)', siteValue: listing.administrator,
        waitingOn: 'Waiting for the new account to be created.',
        effect: `Once the new account exists, adding ${listing.administrator} as its Administrator contact becomes its own decision.`,
        caveat: UNVERIFIED_WRITE,
        action: { type: 'none' },
        material: ['administrator', 'new', listing.id, listing.administrator],
      });
    }

    listingInfo.push({
      listingId: listing.id,
      link: linked.length ? 'linked' : openCandidates.length ? 'possible' : 'missing',
      accountIds: [...linked, ...openCandidates].map((r) => r.a.account_id),
      accountNames: [...linked, ...openCandidates].map((r) => r.a.name),
      differences: primary ? differences : null,
    });
  }

  // 6. Accounts already marked as duplicates: contacts left behind on them.
  for (const a of facilities.filter((x) => x.duplicate_of_account)) {
    const survivor = byId.get(a.duplicate_of_account);
    accountInfo.set(a.account_id, { link: 'superseded', role: 'marked duplicate', pointsTo: a.duplicate_of_account, pointsToName: survivor?.name ?? '(unknown account)' });
    if (!survivor) continue;
    const home = accountInfo.get(survivor.account_id);
    for (const c of contactsOf(a.account_id)) {
      if (contactsOf(survivor.account_id).some((p) => normPerson(p.name) === normPerson(c.name))) continue;
      add({
        facilityKey: home?.listingId ?? `account:${survivor.account_id}`, facilityName: home?.listingName ?? survivor.name,
        facilityPlace: `${survivor.billing_city}, ${survivor.billing_state}`, listingId: home?.listingId ?? null,
        accountId: a.account_id, accountName: a.name, basis: `This record is marked as a duplicate of ${survivor.name}.`,
        key: `contact_move|${c.contact_id}`, kind: 'contact_move', stance: 'change',
        title: 'Contact attached only to the duplicate', valueLabels: ['Duplicate record', 'Record that was kept'],
        crmValue: contactLabel(c), siteValue: '(not a contact there)',
        evidence: [{ tone: 'info', text: 'The duplicate is Inactive. A contact left on it is easy to miss; moving it keeps the person and their details with the active record.' }],
        effect: `Move ${c.name} to ${survivor.name} by changing the contact's account. The contact record itself, with its phone and email, is unchanged.`,
        caveat: UNVERIFIED_WRITE,
        action: { type: 'move_contact', contactId: c.contact_id, fromAccountId: a.account_id, toAccountId: survivor.account_id },
        material: ['contact_move', c.contact_id, a.account_id, survivor.account_id, 'change'],
      });
    }
  }
  for (const a of facilities.filter((x) => x.chow_current_account && !x.duplicate_of_account)) {
    accountInfo.set(a.account_id, { link: 'superseded', role: 'kept for billing', pointsTo: a.chow_current_account, pointsToName: byId.get(a.chow_current_account)?.name ?? '(unknown account)' });
  }

  // 7. Under the operator in the CRM, absent from its website.
  for (const a of active.filter((x) => x.parent_id === operatorParentId)) {
    const info = accountInfo.get(a.account_id);
    if (info && info.link !== 'ruled_out') continue;
    accountInfo.set(a.account_id, { link: 'not_listed', role: a.status === 'Needs Review' ? 'flagged for review' : 'not on website' });
    const facility = { facilityKey: `account:${a.account_id}`, facilityName: a.name, facilityPlace: `${a.billing_city}, ${a.billing_state}`, listingId: null, accountId: a.account_id, accountName: a.name, basis: null };
    const sameAddress = active.filter((s) => s.account_id !== a.account_id && s.parent_id !== operatorParentId
      && normStreet(s.billing_street) === normStreet(a.billing_street) && sameText(s.billing_state, a.billing_state)
      && (sameText(s.billing_city, a.billing_city) || s.billing_zip === a.billing_zip));

    if (a.status === 'Active') {
      add({
        ...facility, key: `not_listed|${a.account_id}`, kind: 'not_listed', stance: 'change',
        title: 'Under this operator in the CRM, not on its website',
        crmValue: `${parentLabel(a)} · ${a.status}`, siteValue: '(no listing)',
        evidence: [
          { tone: 'differ', text: `None of the ${listings.length} website listings matches this account by address, name, phone or administrator.` },
          { tone: 'unknown', text: 'A missing listing shows the operator no longer advertises it. It does not show who operates it now, or whether it closed.' },
          ...(hasBillingHold(a) ? [{ tone: 'info', text: `It has lifetime revenue of ${money(a.lifetime_revenue)} and an unpaid balance of ${money(a.outstanding_ar)}, so it must not be re-parented or made Inactive.` }] : []),
        ],
        effect: `Set status to "Needs Review" and add the note "Not on the ${operator.name} website. Operator unverified; confirm before outreach." with the date. The parent stays ${operator.name} until the operator is confirmed.`,
        action: { type: 'update_account', accountId: a.account_id, set: { status: 'Needs Review' }, noteAppend: `Not on the ${operator.name} website. Operator unverified; confirm before outreach.`, expect: { status: a.status, parent_id: a.parent_id } },
        material: ['not_listed', a.account_id, a.status, a.parent_id],
      });
    }
    for (const s of sameAddress) {
      const hold = hasBillingHold(a);
      const people = contactsOf(s.account_id);
      add({
        ...facility, key: `possible_successor|${a.account_id}|${s.account_id}`, kind: 'possible_successor', stance: 'none',
        title: 'Another operator has a record at this address', valueLabels: ['This record', 'Other record'],
        crmValue: `${a.name} · ${parentLabel(a)} · ${a.phone || 'no phone'}`, siteValue: `${s.name} · ${parentLabel(s)} · ${s.phone || 'no phone'}`,
        evidence: [
          { tone: 'agree', text: `Both records are at ${accountAddress(a)}.` },
          { tone: sameText(a.care_type, s.care_type) ? 'agree' : 'differ', text: `Care type ${sameText(a.care_type, s.care_type) ? 'agrees' : 'differs'}: "${a.care_type}" and "${s.care_type}".` },
          { tone: 'differ', text: 'Name and phone differ.' },
          { tone: 'unknown', text: `${people.length ? `The other record's contacts (${people.map(contactLabel).join('; ')})` : 'The other record has no contacts, so nothing'} ties it to this one beyond the address.` },
          { tone: 'unknown', text: 'The website cannot say who operates the facility now. The shared address makes the other operator a lead, not a finding.' },
        ],
        effect: hold
          ? `Set chow_current_account on ${a.name} to ${s.account_id} (${s.name}). ${a.name} keeps its parent, status and billing history, and nothing is created, because the other operator's account already exists.`
          : 'No CRM change is proposed. Without an unpaid balance the procedure is to move this account to the new parent, which would leave two records for one facility. Decide after the operator is confirmed.',
        action: hold
          ? { type: 'update_account', accountId: a.account_id, set: { chow_current_account: s.account_id }, expect: { chow_current_account: '' } }
          : { type: 'none' },
        material: ['possible_successor', a.account_id, s.account_id, hold, s.name, s.parent_id],
      });
    }
  }

  const ORDER = ['parent', 'duplicate', 'create_account', 'name', 'address', 'phone', 'administrator', 'care', 'contact_move', 'possible_match', 'not_listed', 'possible_successor'];
  items.sort((x, y) => x.facilityName.localeCompare(y.facilityName) || ORDER.indexOf(x.kind) - ORDER.indexOf(y.kind) || x.key.localeCompare(y.key));

  return {
    operatorParentId,
    items,
    comparisons,
    listings: listings.map((l, i) => ({ ...l, ...listingInfo[i] })),
    accounts: facilities.map((a) => ({
      ...a,
      contactCount: contactsOf(a.account_id).length,
      underOperator: a.parent_id === operatorParentId,
      billingHold: hasBillingHold(a),
      ...(accountInfo.get(a.account_id) ?? { link: 'unrelated', role: 'not related to this operator' }),
    })),
    parentAccounts: accounts.filter(isParentAccount).length,
  };
}
