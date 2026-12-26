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
//   different  the evidence supports ruling this record out as another facility.
//              It is only an item once a reviewer has answered about the record.
//              Until then the record is ruled out here and listed in ruledOut.
//   none    the evidence is not enough for a recommendation; a person decides
//   wait    cannot be acted on until another item has been applied
//
// about is the one line the Review Queue shows: what to decide, then the main
// evidence. "Confirm" is a recommendation, "Decide" is an open question.
import { createHash } from 'node:crypto';
import { signals, conflicts, looksDifferent, linkStrength, describeBasis, evidenceCount } from './link.js';
import { normStreet, normName, normPhone, normPerson, isPoBox, sameText, distinctivePhrase, tenDigits } from './normalize.js';

const fingerprint = (material) => createHash('sha256').update(JSON.stringify(material)).digest('hex').slice(0, 16);
const money = (n) => `$${Number(n || 0).toLocaleString('en-US')}`;
const address = (street, city, state, zip) => `${street}, ${city}, ${state} ${zip}`;
const accountAddress = (a) => address(a.billing_street, a.billing_city, a.billing_state, a.billing_zip);
const listingAddress = (l) => address(l.street, l.city, l.state, l.zip);
const parentLabel = (a) => (a.parent_name || '').replace(/\s*\(Parent Account\)\s*$/, '') || 'no parent';
const listed = (parts) => (parts.length > 2 ? `${parts.slice(0, -1).join(', ')}, and ${parts.at(-1)}` : parts.join(' and '));
const contactLabel = (c) => `${c.name} (${c.title || 'no title'})`;

// What a match question comes down to. A detail that cannot be compared is only
// mentioned when nothing that can be compared differs.
function aboutMatch({ sig, against, different, contested, anchor, sameBareName, samePhone }) {
  if (different) return 'Confirm whether these are different facilities. The street address, phone, and administrator all differ.';
  if (contested) return `Decide whether this is a different facility. The record is already linked to ${contested.name}.`;
  const matches = [sig.address && 'street address', sig.name && 'name', !sig.name && sameBareName && "name (apart from the operator's)", (sig.phone || samePhone) && 'phone', sig.administrator && 'administrator'].filter(Boolean);
  const differs = [against.address && 'street address', !sig.name && !sameBareName && matches.length > 0 && 'name', against.phone && 'phone', against.administrator && 'administrator'].filter(Boolean);
  const unknown = [!sig.address && !against.address && 'street address', !sig.phone && !samePhone && !against.phone && 'phone', !sig.administrator && !against.administrator && 'administrator'].filter(Boolean);
  const verb = (parts, one, many) => `${listed(parts)} ${parts.length > 1 ? many : one}`;
  const same = matches.length ? `The ${verb(matches, 'matches', 'match')}` : 'Only the city and a similar name match';
  const rest = differs.length ? `, but the ${verb(differs, 'differs', 'differ')}` : unknown.length ? `, and the ${listed(unknown)} cannot be compared` : '';
  return `Decide whether ${anchor ? 'this is a second record of the same facility' : 'these are the same facility'}. ${same}${rest}.`;
}

// The billing rule from the CRM procedure: an account with revenue history AND
// an unpaid balance must be kept as it is when its facility changes owner.
export const hasBillingHold = (a) => Number(a.lifetime_revenue) > 0 && Number(a.outstanding_ar) > 0;

// The note the tool adds when it flags an account that is not on the website.
// The same text is looked for later, to tell the tool's own flag from a flag
// someone set for another reason.
export const notListedNote = (operator) => `Not on the ${operator.name} website. Operator unverified; confirm before outreach.`;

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

  // Text with no digits in it ("Coming soon") is not a phone number.
  const sitePhone = normPhone(listing.phone);
  rows.push({
    field: 'phone', label: 'Phone', site: listing.phone || '(not published)', crm: account.phone || '(none)',
    result: !sitePhone ? 'na' : sitePhone === normPhone(account.phone) ? 'agree' : 'differ',
    note: listing.phone && !sitePhone ? 'The website text is not a phone number, so it is not compared' : '',
  });

  const person = normPerson(listing.administrator);
  const named = person ? contacts.find((c) => normPerson(c.name) === person) : null;
  // The person is a contact, but nothing says they are the administrator.
  const untitled = named && !String(named.title ?? '').trim() ? named : null;
  const existingAdmins = contacts.filter((c) => /administrator/i.test(c.title || '')).map((c) => c.name);
  rows.push({
    field: 'administrator', label: 'Administrator', site: listing.administrator || '(not published)',
    crm: contacts.length ? contacts.map(contactLabel).join('; ') : '(no contacts)',
    result: !person ? 'na' : named && !untitled ? 'agree' : 'differ',
    note: !person || (named && !untitled) ? ''
      : untitled ? `${untitled.name} is a contact on the account but has no title`
        : existingAdmins.length ? `The CRM lists ${existingAdmins.join(', ')} as Administrator` : 'No Administrator contact in the CRM',
    existingAdmins, untitled,
  });

  const unmapped = listing.care.filter((offering) => !operator.careTypeMap[offering]);
  const mapped = listing.care.map((offering) => operator.careTypeMap[offering]).filter(Boolean);
  let careResult = 'differ';
  let careNote = mapped.length > 1 ? 'The CRM value matches none of the published offerings' : '';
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
    phone: normPhone(listing.phone) ? listing.phone : '',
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

// identity: the reviewer's rulings on candidates, by "listing|account": 'same',
// 'different', or 'unresolved' for one that stays with the reviewer.
// keep: the record the reviewer chose to keep where a listing has several, by listing.
export function evaluate({ operator, listings, accounts, contacts, siteContext = [], identity = new Map(), keep = new Map() }) {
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
  // Records the evidence alone rules out. A matching result, so nobody is asked.
  const ruledOutRecords = [];
  const accountInfo = new Map();
  const listingInfo = [];
  const comparisons = {};
  // When a record is a candidate for two listings, the one with no confirmed
  // account yet is the one it is shown under.
  const LINK_RANK = { linked: 4, unconfirmed: 3, unverified: 2, ruled_out: 1 };
  const note = (accountId, info) => {
    const current = accountInfo.get(accountId);
    if (!current || LINK_RANK[info.link] > LINK_RANK[current.link]) accountInfo.set(accountId, info);
  };
  const add = (item, list = items) => {
    const { material, ...rest } = item;
    list.push({ evidence: [], caveat: null, waitingOn: null, blockedBy: null, valueLabels: ['CRM', 'Website'], ...rest, fingerprint: fingerprint(material) });
  };

  const score = (r) => evidenceCount(r.sig);
  // Which of several linked records is the one to keep: most evidence first,
  // then a record that is still Active, then one already under the operator.
  const rank = (x, y) => score(y) - score(x)
    || (y.a.status === 'Active') - (x.a.status === 'Active')
    || (y.a.parent_id === operatorParentId) - (x.a.parent_id === operatorParentId)
    || contactsOf(y.a.account_id).length - contactsOf(x.a.account_id).length
    || x.a.account_id.localeCompare(y.a.account_id);

  // What a non-linked record has in common with a listing, in words.
  const sharedWith = (r) => {
    if (r.similarName) return 'has a similar name in the same city';
    const parts = [];
    if (r.sig.address) parts.push('street address');
    if (r.sig.name) parts.push('name');
    if (r.sig.phone) parts.push('phone');
    if (r.sig.administrator) parts.push('administrator');
    return `shares the ${parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]}`;
  };

  // A candidate record is one of two things, told apart by whether its
  // listing already has a confirmed CRM account:
  //   unconfirmed  nothing is confirmed for the listing yet, and this record
  //                is one of the accounts that might be it
  //   unverified   the listing has its confirmed account, and this is another
  //                record that shares details with it
  // Neither says the record is the same facility. One address can be used by
  // more than one facility, so the wording leaves that open.
  const MATCH = {
    unconfirmed: { role: 'unconfirmed match', explanation: "Some details match this website listing, but we haven't confirmed which CRM account represents the facility." },
    unverified: { role: 'relationship unverified', explanation: "This listing already has a confirmed CRM account. This record shares details with it, but we don't know whether it represents the same facility." },
  };
  const inWords = (parts) => (parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]);
  // anchor: the listing's confirmed account, if it has one.
  const matchStatus = (r, anchor) => {
    const kind = anchor ? 'unverified' : 'unconfirmed';
    const shared = ['address', 'name', 'phone', 'administrator'].filter((k) => r.sig[k]);
    const whom = anchor ? 'linked facility' : 'the website listing';
    return {
      kind, ...MATCH[kind], shared,
      // The record's own reason, for example "Shares address with linked facility".
      reason: shared.length ? `Shares ${inWords(shared)} with ${whom}` : `Has a similar name to ${whom}, in the same city`,
      linkedAccountId: anchor?.a.account_id ?? null, linkedAccountName: anchor?.a.name ?? null,
    };
  };

  // Step 1. The evidence between every listing and every account in use.
  const tables = listings.map((listing) => active.map((a) => {
    const sig = signals(listing, a, contactsOf(a.account_id));
    return { a, sig, strength: linkStrength(sig) };
  }));

  // Step 2. One CRM record stands for at most one community.
  const claimsOn = (wanted) => {
    const map = new Map();
    tables.forEach((rows, index) => {
      for (const r of rows) {
        if (!wanted(r)) continue;
        if (!map.has(r.a.account_id)) map.set(r.a.account_id, []);
        map.get(r.a.account_id).push({ r, index });
      }
    });
    return map;
  };
  // The listing that loses a record gets a question that cannot be answered
  // "same facility", instead of a second set of proposals for one record.
  const contest = (r, winner) => { r.strength = 'candidate'; r.confirmed = null; r.contested = winner; };

  // 2a. A record the evidence links to two listings stays with the listing it
  //     matches on more points.
  const owner = new Map();
  for (const [accountId, list] of claimsOn((r) => r.strength === 'linked')) {
    list.sort((x, y) => score(y.r) - score(x.r) || x.index - y.index);
    owner.set(accountId, listings[list[0].index]);
    for (const { r } of list.slice(1)) contest(r, listings[list[0].index]);
  }
  // 2b. A record elsewhere in the same city whose name contains the community's
  //     own name is worth a question when nothing is linked to the listing.
  const similarlyNamed = (rows, listing) => {
    const phrase = distinctivePhrase(listing.name, operator.brandWords);
    if (!phrase || phrase === normName(listing.city)) return [];
    return rows.filter((r) => !r.strength && r.sig.sameCity && ` ${normName(r.a.name)} `.includes(` ${phrase} `));
  };
  tables.forEach((rows, index) => {
    if (rows.some((r) => r.strength === 'linked')) return;
    for (const r of similarlyNamed(rows, listings[index])) {
      r.strength = 'candidate';
      r.similarName = true;
    }
  });
  // 2c. A weaker match on a record that the evidence already gives to another
  //     community is contested from the start, before anyone can confirm it.
  tables.forEach((rows, index) => {
    for (const r of rows) {
      const winner = owner.get(r.a.account_id);
      if (r.strength === 'candidate' && !r.contested && winner && winner !== listings[index]) contest(r, winner);
    }
  });
  // 2d. A reviewer's ruling on a candidate replaces the missing evidence.
  //     "Same facility" is not accepted for a contested record. A clear mismatch
  //     that no reviewer has answered about is ruled out by the evidence itself.
  tables.forEach((rows, index) => {
    for (const r of rows) {
      if (r.strength !== 'candidate') continue;
      r.candidate = true;
      const people = contactsOf(r.a.account_id);
      r.against = conflicts(listings[index], r.a, people);
      r.different = !!r.similarName && !r.contested && looksDifferent(r.sig, r.against);
      const ruling = identity.get(`${listings[index].id}|${r.a.account_id}`) ?? (r.different ? { ruling: 'different', reason: '', at: null, automatic: true } : null);
      if (ruling?.ruling === 'same' && !r.contested) { r.strength = 'linked'; r.confirmed = ruling; }
      if (ruling?.ruling === 'different') { r.strength = 'ruled_out'; r.ruledOut = ruling; }
    }
  });
  // 2e. One record confirmed for two listings: the first keeps it.
  for (const [, list] of claimsOn((r) => r.strength === 'linked')) {
    if (list.length < 2) continue;
    list.sort((x, y) => score(y.r) - score(x.r) || x.index - y.index);
    for (const { r } of list.slice(1)) contest(r, listings[list[0].index]);
  }

  // 2f. A clear mismatch is still shown once the listing has its account, so the
  //     result does not disappear when the account it led to is created. It stays
  //     a result only: a record that belongs to another listing, or that a
  //     reviewer has answered about, is left as it is.
  const linkedAnywhere = new Set(claimsOn((r) => r.strength === 'linked').keys());
  tables.forEach((rows, index) => {
    if (!rows.some((r) => r.strength === 'linked')) return;
    for (const r of similarlyNamed(rows, listings[index])) {
      const against = conflicts(listings[index], r.a, contactsOf(r.a.account_id));
      if (linkedAnywhere.has(r.a.account_id) || identity.has(`${listings[index].id}|${r.a.account_id}`) || !looksDifferent(r.sig, against)) continue;
      Object.assign(r, { strength: 'ruled_out', candidate: true, similarName: true, different: true, against, ruledOut: { ruling: 'different', reason: '', at: null, automatic: true } });
    }
  });

  listings.forEach((listing, listingIndex) => {
    const facility = { facilityKey: listing.id, facilityName: listing.name, facilityPlace: `${listing.city}, ${listing.state}`, listingId: listing.id };
    const rows = tables[listingIndex];

    const linked = rows.filter((r) => r.strength === 'linked');
    const candidates = rows.filter((r) => r.candidate);
    const openCandidates = rows.filter((r) => r.strength === 'candidate');

    // An account that must be kept for billing is never a "duplicate". It gets
    // the keep-and-create ownership change instead.
    const held = linked.filter((r) => r.a.parent_id !== operatorParentId && hasBillingHold(r.a));
    const ranked = linked.filter((r) => !held.includes(r)).sort(rank);
    // The reviewer's choice of which record to keep comes before the ranking.
    const chosen = ranked.length > 1 ? ranked.find((r) => r.a.account_id === keep.get(listing.id)) ?? null : null;
    const primary = chosen ?? ranked[0] ?? null;
    const extras = ranked.filter((r) => r !== primary);
    const againstRanking = !!chosen && chosen !== ranked[0];
    // The listing's confirmed account, if it has one.
    const anchor = primary ?? held[0] ?? null;
    const basisOf = (r) => (r.confirmed
      ? `Confirmed as this community by the reviewer${r.confirmed.reason ? `: ${r.confirmed.reason}` : '.'}`
      : `${describeBasis(r.sig, { nameWritten: r.sig.name && !sameText(listing.name, r.a.name) })}.`);
    const ruledOutRole = (r) => (r.ruledOut.automatic ? 'ruled out automatically' : 'ruled out');
    const candidateBasis = (r) => (r.contested ? `${describeBasis(r.sig)}, but it is already linked to ${r.contested.name}.`
      : r.similarName ? `Similar name in the same city${r.different ? ', but the street address, phone, and administrator all differ.' : '. Nothing else matches.'}`
        : `${describeBasis(r.sig)}; nothing else does.`);

    comparisons[listing.id] = {
      listing,
      // The records that could be the one to keep, the best supported first.
      keepOptions: ranked.map((r) => r.a.account_id),
      records: [...linked, ...candidates.filter((r) => r.strength !== 'linked')].map((r) => {
        const match = r.strength === 'candidate' ? matchStatus(r, anchor) : null;
        return {
          account: r.a,
          contacts: contactsOf(r.a.account_id),
          role: held.includes(r) ? 'kept for billing' : r === primary ? 'linked' : extras.includes(r) ? 'duplicate' : r.strength === 'ruled_out' ? ruledOutRole(r) : match.role,
          ...(match ? { match } : {}),
          basis: r.strength === 'linked' ? basisOf(r) : candidateBasis(r),
          fields: compareFields(listing, r.a, contactsOf(r.a.account_id), operator, operatorParentId),
        };
      }),
    };

    // 1. Differences on the linked account, one item per field.
    let differences = 0;
    if (primary) {
      const a = primary.a;
      const fields = compareFields(listing, a, contactsOf(a.account_id), operator, operatorParentId);
      // A record that is not Active counts as a difference too, so it is never shown as "all fields agree".
      differences = fields.filter((f) => !['agree', 'na'].includes(f.result)).length + (a.status === 'Active' ? 0 : 1);
      note(a.account_id, { link: 'linked', role: 'linked', listingId: listing.id, listingName: listing.name, differences });
      const base = { ...facility, accountId: a.account_id, accountName: a.name, basis: basisOf(primary) };
      const row = Object.fromEntries(fields.map((f) => [f.field, f]));

      if (row.parent.result === 'differ') {
        add({
          ...base, key: `parent|${a.account_id}`, kind: 'parent', stance: 'change',
          title: a.parent_id ? 'Filed under a different parent' : 'No parent company',
          about: `Confirm the parent as ${operator.name}. Its website lists this community, but the CRM has ${a.parent_id ? `it under ${parentLabel(a)}` : 'no parent company'}.`,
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
          about: `Confirm the ${row.name.note === 'Different name' ? 'name' : 'spelling'} "${listing.name}". The website uses it, but the CRM has "${a.name}".`,
          crmValue: a.name, siteValue: listing.name,
          effect: `Rename this account to "${listing.name}". Nothing else on the account changes.`,
          action: { type: 'update_account', accountId: a.account_id, set: { name: listing.name }, expect: { name: a.name } },
          material: ['name', a.account_id, a.name, listing.name],
        });
      }
      if (row.address.result === 'kept') {
        add({
          ...base, key: `address|${a.account_id}`, kind: 'address', stance: 'keep',
          about: "Confirm keeping the CRM address. It is a billing PO Box, so it should not be replaced by the website's street address.",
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
          about: row.address.streetSame
            ? `Confirm the ${listed(row.address.parts)} as ${Object.values(set).join(', ')}. The street matches, but the CRM has ${Object.keys(set).map((k) => a[k] || 'a blank').join(', ')}.`
            : `Decide whether to use the website's address. ${a.billing_street ? `It has ${listing.street}, but the CRM has ${a.billing_street}, which could be a separate billing address` : `It has ${listing.street}, but the CRM has no street`}.`,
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
          about: `Confirm the phone as ${listing.phone}. The website publishes it, but the CRM has ${a.phone || 'none'}.`,
          title: 'Phone differs', crmValue: a.phone || '(none)', siteValue: listing.phone,
          effect: `${a.phone ? `Replace the account phone ${a.phone} with` : 'Set the account phone to'} the published number ${listing.phone}. The previous number stays in this tool's decision history.`,
          caveat: UNVERIFIED_WRITE,
          action: { type: 'update_account', accountId: a.account_id, set: { phone: listing.phone }, expect: { phone: a.phone } },
          material: ['phone', a.account_id, a.phone, listing.phone],
        });
      }
      if (row.administrator.result === 'differ' && row.administrator.untitled) {
        const person = row.administrator.untitled;
        add({
          ...base, key: `administrator|${a.account_id}`, kind: 'administrator', stance: 'change',
          title: 'Administrator contact has no title',
          about: `Confirm ${person.name} as Administrator. The website names them, but their CRM contact has no title.`,
          crmValue: `${person.name} (no title)`, siteValue: `${listing.administrator} (Administrator)`,
          evidence: [{ tone: 'info', text: `${person.name} is already a contact on this account, so no contact is created. Only the title is missing.` }],
          effect: `Set the title of the existing contact ${person.name} to Administrator. No contact is created and nothing else on the contact changes.`,
          caveat: UNVERIFIED_WRITE,
          action: { type: 'update_contact', contactId: person.contact_id, accountId: a.account_id, set: { title: 'Administrator' }, expect: { title: person.title ?? '' } },
          material: ['administrator', a.account_id, listing.administrator, 'title', person.contact_id],
        });
      } else if (row.administrator.result === 'differ') {
        const existing = row.administrator.existingAdmins;
        add({
          ...base, key: `administrator|${a.account_id}`, kind: 'administrator', stance: 'change',
          title: existing.length ? 'Administrator differs' : 'Administrator missing',
          about: `Confirm adding ${listing.administrator} as Administrator. The website names them, but the CRM has ${existing.length ? listed(existing) : 'no Administrator contact'}.`,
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
          about: row.care.result === 'partial' ? `Confirm keeping care type "${a.care_type}". The website lists more offerings, but the CRM holds one value and this is among them.`
            : single ? `Confirm the care type as "${row.care.mapped[0]}". The website lists "${row.care.site}", but the CRM has ${a.care_type ? `"${a.care_type}"` : 'none'}.`
              : row.care.result === 'uncertain' ? `Decide what the care type should be. The website lists "${row.care.site}", which has no set CRM equivalent.`
                : `Decide which care type to record. The website lists several, and the CRM value${a.care_type ? ` "${a.care_type}"` : ''} matches none of them.`,
          title: row.care.result === 'partial' ? 'Website lists more care offerings than the CRM can hold' : 'Care type differs',
          crmValue: row.care.crm, siteValue: row.care.site,
          evidence: row.care.note ? [{ tone: row.care.result === 'partial' ? 'info' : 'unknown', text: `${row.care.note}.` }] : [],
          effect: single ? `Change care_type to "${row.care.mapped[0]}".`
            : row.care.result === 'partial' ? 'No CRM change. The care_type field holds a single value and it matches one of the published offerings, so the other offering stays visible here only.'
              : row.care.result === 'uncertain' ? 'No CRM change is proposed. The website wording has no configured CRM equivalent, so a person decides what the field should say.'
                : 'No CRM change is proposed. The website lists several offerings and the CRM value matches none of them. The field holds one value, so a person chooses which.',
          action: single ? { type: 'update_account', accountId: a.account_id, set: { care_type: row.care.mapped[0] }, expect: { care_type: a.care_type } } : { type: 'none' },
          material: ['care', a.account_id, a.care_type, listing.care, row.care.result],
        });
      }
      if (a.status !== 'Active') {
        // The way back from a "Needs Review" flag: the community is listed (again).
        const ownFlag = a.status === 'Needs Review' && String(a.note ?? '').includes(notListedNote(operator));
        add({
          ...base, key: `status|${a.account_id}`, kind: 'status', stance: ownFlag ? 'change' : 'none',
          title: 'Listed on the website, not Active in the CRM',
          about: ownFlag ? 'Confirm setting this account back to Active. It was set to Needs Review when it was missing from the website, and it is listed again.'
            : `Decide whether this account should be Active. The website lists the community, but the CRM says ${a.status || 'nothing'} without a reason.`,
          crmValue: a.status, siteValue: 'Listed as a current community',
          evidence: [ownFlag
            ? { tone: 'info', text: 'Its note shows this tool set it to Needs Review when it was missing from the website. It is listed now, so the reason for that is gone.' }
            : { tone: 'unknown', text: `Nothing in the record says why it is ${a.status}. The website shows the operator advertises the community today. It does not show whether the account should be worked.` }],
          effect: `Set status to "Active". ${ownFlag ? 'The note stays on the record as history.' : 'Nothing else on the account changes.'}`,
          action: { type: 'update_account', accountId: a.account_id, set: { status: 'Active' }, expect: { status: a.status } },
          material: ['status', a.account_id, a.status, ownFlag],
        });
      }
    }

    // 2. Ownership change where the existing account must be kept for billing.
    for (const r of held) {
      const a = r.a;
      note(a.account_id, { link: 'linked', role: 'kept for billing', listingId: listing.id, listingName: listing.name, differences: 1 });
      const billing = { tone: 'info', text: `Billing check: lifetime revenue ${money(a.lifetime_revenue)} and an unpaid balance of ${money(a.outstanding_ar)}. Both are present, so this account, its parent and its billing history are kept.` };
      const common = {
        ...facility, accountId: a.account_id, accountName: a.name, basis: basisOf(r),
        key: `parent|${a.account_id}`, kind: 'parent',
        title: 'Ownership change on an account with billing history',
        crmValue: parentLabel(a), siteValue: operator.name,
      };
      // The community's account under the operator may exist already. Then
      // nothing is created: the kept account is only pointed at it.
      if (primary && primary.a.parent_id === operatorParentId) {
        add({
          ...common, stance: 'change',
          about: `Confirm linking this account to ${primary.a.name} (${primary.a.account_id}). Its revenue history and unpaid balance of ${money(a.outstanding_ar)} mean it is kept as it is.`,
          evidence: [billing, { tone: 'agree', text: `An account for this community already exists under ${operator.name}: ${primary.a.name} (${primary.a.account_id}). Nothing is created.` }],
          effect: `Set chow_current_account on this account to ${primary.a.account_id} (${primary.a.name}). This account keeps its parent (${parentLabel(a)}), its status and its billing history. No account is created, because the one under ${operator.name} already exists.`,
          action: { type: 'update_account', accountId: a.account_id, set: { chow_current_account: primary.a.account_id }, expect: { chow_current_account: '', parent_id: a.parent_id }, requireBillingHold: true },
          material: ['parent', a.account_id, a.parent_id, operatorParentId, 'chow-link', primary.a.account_id],
        });
        continue;
      }
      if (primary) {
        add({
          ...common, stance: 'wait',
          about: `Waiting for the parent of ${primary.a.name} to be corrected. This account is kept for its unpaid balance and then links to it.`,
          evidence: [billing],
          waitingOn: `Waiting for the parent of ${primary.a.name} (${primary.a.account_id}) to be corrected. That record then becomes the account this one points to.`,
          blockedBy: `parent|${primary.a.account_id}`,
          effect: `Once ${primary.a.name} is under ${operator.name}: set chow_current_account on this account to it. This account keeps its parent, its status and its billing history, and no account is created.`,
          action: { type: 'none' },
          material: ['parent', a.account_id, a.parent_id, operatorParentId, 'chow-wait', primary.a.account_id],
        });
        continue;
      }
      const spec = newAccountSpec(listing, operator, operatorParentId);
      // Other accounts kept for billing for this same community: they carry
      // its name and address on purpose and are not a reason to stop.
      const alsoKept = held.filter((x) => x !== r).map((x) => x.a.account_id).sort();
      add({
        ...common, stance: 'change',
        about: `Confirm the ownership change to ${operator.name}. Revenue history and an unpaid balance of ${money(a.outstanding_ar)} mean this account is kept and a new one is created.`,
        evidence: [
          billing,
          { tone: 'info', text: `The published phone (${listing.phone || 'none published'}) goes on the new account. This account keeps its own phone (${a.phone || 'none'}) and its contacts.` },
        ],
        effect: `1. Create a new account "${listing.name}" under ${operator.name} with the published address, care type and phone. 2. Set chow_current_account on this account to the new account's ID. This account keeps its parent (${parentLabel(a)}), its status and its billing history. If a matching account already exists under ${operator.name} it is reused, so a retry cannot create a second one.`,
        caveat: UNVERIFIED_WRITE,
        action: { type: 'chow', oldAccountId: a.account_id, expect: { parent_id: a.parent_id }, account: spec, ...(alsoKept.length ? { alsoKept } : {}) },
        material: ['parent', a.account_id, a.parent_id, operatorParentId, 'chow', spec, ...(alsoKept.length ? [alsoKept] : [])],
      });
    }

    // 3. Extra linked accounts are duplicates of the best supported one.
    for (const r of extras) {
      const a = r.a;
      note(a.account_id, { link: 'linked', role: 'duplicate', listingId: listing.id, listingName: listing.name, differences: 1 });
      const proven = (r.sig.name && r.sig.address) || !!r.confirmed;
      const balance = Number(a.outstanding_ar) > 0;
      const tie = score(r) === score(primary);
      // Marking this one would leave the community with no Active record.
      const survivorIdle = primary.a.status !== 'Active' && a.status === 'Active';
      const lonely = contactsOf(a.account_id).filter((c) => !contactsOf(primary.a.account_id).some((p) => normPerson(p.name) === normPerson(c.name)));
      add({
        ...facility, accountId: a.account_id, accountName: a.name, basis: basisOf(r),
        key: `duplicate|${a.account_id}`, kind: 'duplicate',
        stance: proven && !balance && !tie && !survivorIdle && !againstRanking ? 'change' : 'none',
        about: againstRanking ? 'Decide which record to keep. The one chosen earlier is not the one the evidence ranks first.'
          : survivorIdle ? `Decide which record to keep. The better match is ${primary.a.status}, and marking the other as a duplicate would leave no Active record.`
            : balance ? `Decide which record to keep. Both match this community, and the likely duplicate has an unpaid balance of ${money(a.outstanding_ar)}.`
              : tie ? 'Decide which record to keep. Both match this community equally well.'
                : proven ? `Confirm which record to keep. Both match this community, but ${primary.a.account_id} matches the website on more details.`
                  : `Decide whether this is a duplicate. ${describeBasis(r.sig)}, but ${r.sig.name ? 'its street address' : 'its name'} does not.`,
        title: 'Duplicate record', valueLabels: ['This record', 'Record to keep'],
        crmValue: `${a.name} · ${a.phone || 'no phone'}`, siteValue: `${primary.a.name} · ${primary.a.phone || 'no phone'}`,
        evidence: [
          { tone: 'agree', text: `The record to keep is supported by: ${describeBasis(primary.sig).toLowerCase()}.` },
          ...(againstRanking ? [{ tone: 'unknown', text: `The reviewer chose to keep ${primary.a.name} (${primary.a.account_id}). The evidence ranks ${ranked[0].a.name} (${ranked[0].a.account_id}) first.` }] : []),
          { tone: proven ? 'agree' : 'unknown', text: `This record: ${basisOf(r).replace(/\.$/, '').toLowerCase()}.` },
          ...(tie ? [{ tone: 'unknown', text: 'Both records are equally supported, so the tool does not choose a survivor.' }] : []),
          ...(survivorIdle ? [{ tone: 'unknown', text: `The record to keep is ${primary.a.status} and this one is Active. Marking this one as the duplicate would leave the community with no Active record. Decide which record should survive first.` }] : []),
          ...(balance ? [{ tone: 'unknown', text: `This record has an unpaid balance of ${money(a.outstanding_ar)}. Decide which record should keep the billing history.` }] : []),
          ...(a.phone && normPhone(a.phone) !== normPhone(primary.a.phone) ? [{ tone: 'info', text: `Its phone (${a.phone}) is not the published number. Nothing in either record says where it came from; it stays on this record.` }] : []),
          ...(lonely.length ? [{ tone: 'info', text: `${lonely.map(contactLabel).join('; ')} is attached only to this record. Moving that contact is a separate decision below.` }] : []),
        ],
        effect: `Set duplicate_of_account on this record to ${primary.a.account_id} (${primary.a.name}) and set its status to Inactive. Nothing is deleted: the record, its phone and its contacts stay in the CRM.`,
        // requireNoBalance: the write stops if an unpaid balance appeared after the review.
        action: { type: 'update_account', accountId: a.account_id, set: { duplicate_of_account: primary.a.account_id, status: 'Inactive' }, expect: { duplicate_of_account: '' }, ...(balance ? {} : { requireNoBalance: true }) },
        material: ['duplicate', a.account_id, primary.a.account_id, proven, balance, tie, ...(survivorIdle ? ['survivor-not-active'] : [])],
      });
      for (const c of lonely) {
        add({
          ...facility, accountId: a.account_id, accountName: a.name, basis: basisOf(r),
          key: `contact_move|${c.contact_id}`, kind: 'contact_move', stance: 'wait',
          about: `Waiting for the duplicate decision. ${c.name} is a contact only on the likely duplicate and may need to move.`,
          title: 'Contact attached only to the duplicate', valueLabels: ['This record', 'Record to keep'],
          crmValue: contactLabel(c), siteValue: '(not a contact there)',
          waitingOn: `Waiting for the duplicate decision on ${a.name} to be applied.`,
          blockedBy: `duplicate|${a.account_id}`,
          effect: `After the duplicate is marked: move ${c.name} to ${primary.a.name} so the contact is not left on an inactive record.`,
          caveat: UNVERIFIED_WRITE,
          action: { type: 'none' },
          material: ['contact_move', c.contact_id, a.account_id, primary.a.account_id, 'wait'],
        });
      }
    }

    // 4. Candidates: the reviewer is asked, nothing is proposed for the CRM. The
    //    tool takes a position only when the record came up on a similar name and
    //    everything else that can be compared says it is another facility.
    for (const r of candidates) {
      const a = r.a;
      // Which of the two questions this record raises. While it is still a
      // candidate, this is the status the CRM Accounts tab shows for it. Once
      // the reviewer has ruled, it is the question that was put to them, so
      // the item keeps its type in the Review Queue. A record is never its
      // own confirmed account, hence the "other than this one".
      const match = matchStatus(r, [primary, ...held].find((x) => x && x !== r) ?? null);
      if (r.strength === 'candidate') note(a.account_id, { link: match.kind, role: match.role, listingId: listing.id, listingName: listing.name, match });
      if (r.strength === 'ruled_out') note(a.account_id, { link: 'ruled_out', role: ruledOutRole(r), listingId: listing.id, listingName: listing.name, shared: sharedWith(r), ruledOutReason: r.ruledOut.reason });
      const people = contactsOf(a.account_id);
      // A sentence about the record's current parent is only context when that parent is another operator.
      const mention = a.parent_id === operatorParentId ? null : operatorMention(a, siteContext);
      const careAgrees = listing.care.some((offering) => operator.careTypeMap[offering] === a.care_type);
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
      const onlyOperatorRecordHere = r.sig.address && a.parent_id === operatorParentId && !anchor
        && rows.filter((x) => x.sig.address && x.a.parent_id === operatorParentId).length === 1;
      // Every line below is worked out from the two records, never assumed.
      const sameCity = sameText(listing.city, a.billing_city) && sameText(listing.state, a.billing_state);
      const where = sameCity
        ? (listing.zip === a.billing_zip ? 'Same city and ZIP.' : `Same city, different ZIP (CRM ${a.billing_zip || 'none'}, website ${listing.zip}).`)
        : `Different city (CRM ${a.billing_city || 'none'}, ${a.billing_state || 'no state'}; website ${listing.city}, ${listing.state}).`;
      const title = r.contested ? 'Record already linked to another community'
        : r.sig.address ? 'Another record at this address'
          : r.sig.name && r.sig.sameCity ? 'Record with the same name in this city'
            : r.sig.phone ? 'Record with the published phone number'
              : r.sig.administrator ? 'Record that lists the published administrator'
                : 'Similarly named record in the same city';
      const { against, different } = r;
      const automatic = !!r.ruledOut?.automatic;
      // A detail that is missing or only written differently is shown as unknown, not as a difference.
      const apart = (field) => (against[field] ? 'differ' : 'unknown');
      const contested = r.contested
        ? { tone: 'unknown', text: `This record is already linked to ${r.contested.name}, which it matches on at least as many points. One CRM record cannot stand for two communities.` }
        : null;
      add({
        ...facility, accountId: a.account_id, accountName: a.name, basis: null,
        key: `possible_match|${listing.id}|${a.account_id}`, kind: 'possible_match', stance: different ? 'different' : 'none',
        title,
        about: aboutMatch({ sig: r.sig, against, different, contested: r.contested, anchor, sameBareName, samePhone: !!tenDigits(listing.phone) && tenDigits(listing.phone) === tenDigits(a.phone) }),
        // Display only, and deliberately not part of `material` below: the
        // label can change (another record gets confirmed) without the
        // question changing, so an answer already given still stands.
        match, matchOpen: r.strength === 'candidate',
        crmValue: `${a.name} · ${accountAddress(a)}`, siteValue: `${listing.name} · ${listingAddress(listing)}`,
        // A ruling on who this record is survives the corrections it unlocks:
        // it is tied to the listing, the record and the published location.
        identityFingerprint: fingerprint(['identity', listing.id, a.account_id, normStreet(listing.street), listing.zip, r.contested ? r.contested.id : null]),
        // The evidence at the time of the ruling. "Same facility" stands while
        // none of it has gone; "different facility" stands while none is added.
        // against: whether the tool recommended "different facility" on it.
        identityEvidence: { address: r.sig.address, name: r.sig.name, phone: r.sig.phone, administrator: r.sig.administrator, against: different },
        evidence: [
          ...(contested ? [contested] : []),
          ...(different ? [{ tone: 'differ', text: `${automatic ? 'Ruled out as a different facility.' : 'Recommended answer: Different facility.'} Only a similar name in the same city brought this record up. The street address, phone number and administrator are known on both sides, and all three differ.` }] : []),
          r.sig.address
            ? { tone: 'agree', text: 'Street address matches the website.' }
            : { tone: apart('address'), text: `${isPoBox(a.billing_street) || !a.billing_street ? 'Street address cannot be compared' : 'Street address differs'}: the CRM has ${a.billing_street || 'none'}, the website has ${listing.street}. ${where}` },
          { tone: careAgrees ? 'agree' : 'differ', text: `Care type ${careAgrees ? 'agrees' : 'differs'}: CRM "${a.care_type || 'none'}", website "${listing.care.join('; ')}".` },
          r.sig.name
            ? { tone: 'agree', text: `Name matches: CRM "${a.name}", website "${listing.name}".` }
            : sameBareName
              ? { tone: 'agree', text: `Apart from the operator's name, the two names are the same: CRM "${a.name}", website "${listing.name}".` }
              : { tone: 'differ', text: `Name differs: CRM "${a.name}", website "${listing.name}".` },
          !normPhone(listing.phone)
            ? { tone: 'unknown', text: listing.phone ? `The website shows "${listing.phone}" where a phone number would be, so the phone cannot be compared.` : 'The website publishes no phone for this community, so the phone cannot be compared.' }
            : r.sig.phone
              ? { tone: 'agree', text: `Phone matches: ${listing.phone}.` }
              : { tone: apart('phone'), text: `${against.phone ? 'Phone differs' : tenDigits(a.phone) && tenDigits(listing.phone) ? 'Phone is the same number, written differently' : 'Phone cannot be compared'}: CRM ${a.phone || 'none'}, website ${listing.phone}.` },
          !listing.administrator
            ? { tone: 'unknown', text: 'The website publishes no administrator for this community, so the contacts cannot be compared.' }
            : r.sig.administrator
              ? { tone: 'agree', text: `Its contacts include the published administrator, ${listing.administrator}.` }
              : people.length
                ? { tone: apart('administrator'), text: `Its contacts do not include the published administrator: ${people.map(contactLabel).join('; ')}.` }
                : { tone: 'unknown', text: 'It has no contacts, so the administrator cannot be compared.' },
          onlyOperatorRecordHere
            ? { tone: 'info', text: `Already filed under ${parentLabel(a)}, and it is the only record under that parent at this address. The parent alone does not link it, because the parent is what is under review.` }
            : { tone: 'info', text: `Filed under ${parentLabel(a)}. The parent is not used as evidence because it is what is under review.` },
          ...(mention ? [{ tone: 'info', text: `Website context (${mention.page}): "${mention.sentence}" This is about the operator, not about this record.` }] : []),
          ...(anchor && !automatic ? [{ tone: 'info', text: `The listing is already linked to ${anchor.a.name}. If this is the same facility, it is a duplicate of that record.` }] : []),
        ],
        effect: r.contested
          ? `No CRM change either way. "Same facility" is not offered, because the record already stands for ${r.contested.name}. "Different facility" records that it is not ${listing.name}; a new account is then proposed for this community. Choose "Leave unresolved for further investigation" if the two listings may be one facility.`
          : `${different ? 'The tool recommends "Different facility". ' : ''}No CRM change either way. "Same facility" records your confirmation that this is ${listing.name}; ${anchor ? 'it is then proposed as a duplicate of that record, as its own choice' : 'its corrections are then proposed, each as its own choice'}. "Different facility" records that it is another one and leaves it untouched${anchor ? '' : '; once every candidate is ruled out, a new account is proposed'}. "Leave unresolved for further investigation" keeps the question open until there is more evidence.`,
        action: r.contested ? { type: 'none' } : { type: 'confirm_identity', listingId: listing.id, accountId: a.account_id },
        material: ['possible_match', listing.id, a.account_id, r.sig, !!r.similarName, a.name, a.parent_id, a.phone, a.care_type, listing.name, listingAddress(listing), people.map((c) => c.name).sort(), sameBareName, ...(r.contested ? ['contested', r.contested.id] : []), ...(different ? ['different'] : [])],
      }, automatic ? ruledOutRecords : items);
    }

    // 5. No account at all: propose one, unless a candidate is still open.
    if (!linked.length && !openCandidates.length) {
      const spec = newAccountSpec(listing, operator, operatorParentId);
      // Same name, and by the rules above nothing else: a different city, address and phone.
      const namesakes = rows.filter((r) => r.sig.name && !r.candidate);
      const ruledOut = candidates.filter((r) => r.ruledOut);
      const supersededHere = facilities.filter((a) => isRetired(a) && signals(listing, a).address);
      const notAccounts = ruledOut.map((r) => r.a.account_id).sort();
      // The published administrator is added to the account by the same choice, so it is part of what is approved.
      const administrator = normPerson(listing.administrator) ? listing.administrator : null;
      add({
        ...facility, accountId: null, accountName: null, basis: null,
        key: `create_account|${listing.id}`, kind: 'create_account', stance: 'change',
        about: `Confirm creating an account. ${ruledOut.length ? `No CRM record is linked to this community, and ${ruledOut.length > 1 ? `the ${ruledOut.length} possible matches were` : 'the only possible match was'} ruled out${ruledOut.every((r) => r.ruledOut.automatic) ? ' because the street address, phone, and administrator all differ' : ''}` : 'No CRM record in use has its street address or phone, and none in this city has its name or administrator'}.`,
        title: 'No CRM account for this community', crmValue: '(no account)', siteValue: `${listing.name} · ${listingAddress(listing)}`,
        evidence: [
          ruledOut.length
            ? { tone: 'differ', text: `No CRM record is linked to this community. Every record that had something in common with it was ruled out by ${[ruledOut.some((r) => r.ruledOut.automatic) && 'the evidence', ruledOut.some((r) => !r.ruledOut.automatic) && 'the reviewer'].filter(Boolean).join(' or ')} (${ruledOut.length} below).` }
            : { tone: 'differ', text: 'Nothing in the CRM matches this community: no record in use shares its street address or its phone, and none in this city has its name or lists its administrator.' },
          ...ruledOut.map((r) => ({ tone: 'info', text: r.ruledOut.automatic
            ? `Ruled out by the evidence: ${r.a.name}, which ${sharedWith(r)}. Its street address (${r.a.billing_street}), phone (${r.a.phone}) and contacts (${contactsOf(r.a.account_id).map(contactLabel).join('; ')}) all differ from the website's ${listing.street}, ${listing.phone} and ${listing.administrator}. That record is not changed.`
            : `Ruled out by the reviewer: ${r.a.name}, which ${sharedWith(r)}.${r.ruledOut.reason ? ` ${r.ruledOut.reason}` : ''}` })),
          ...namesakes.map((r) => ({ tone: 'info', text: `"${r.a.name}" in ${r.a.billing_city}, ${r.a.billing_state} has the same name but is in a different city, and neither its address nor its phone matches. It is treated as a different facility and is not changed.` })),
          ...supersededHere.map((a) => ({ tone: 'info', text: `"${a.name}" (${a.account_id}) is at this address but was already settled by an earlier correction and points to another account. It is not reused.` })),
        ],
        effect: `Create an account "${listing.name}" under ${operator.name} with the published address, care type "${spec.care_type}", phone and status Active. An existing match under ${operator.name} is looked for first, so approving twice cannot create two.${administrator ? ` Once the account is confirmed, ${administrator} is added to it as a contact with the title Administrator.` : ''}`,
        caveat: UNVERIFIED_WRITE,
        action: { type: 'create_account', account: spec, ...(notAccounts.length ? { notAccounts } : {}) },
        material: ['create_account', listing.id, spec, ...(administrator ? [administrator] : [])],
      });
    }

    // The published administrator of the account that an ownership change creates.
    // A new account with no ownership change brings its administrator with it (step 5).
    if (normPerson(listing.administrator) && !primary && held.length) {
      add({
        ...facility, accountId: null, accountName: null, basis: null,
        key: `administrator|new|${listing.id}`, kind: 'administrator', stance: 'wait',
        about: `Waiting for the new account. ${listing.administrator}, the published administrator, can then be added to it.`,
        title: 'Administrator for the new account', crmValue: '(account not created yet)', siteValue: listing.administrator,
        waitingOn: 'Waiting for the new account to be created.',
        blockedBy: `parent|${held[0].a.account_id}`,
        effect: `Once the new account exists, adding ${listing.administrator} as its Administrator contact becomes its own choice.`,
        caveat: UNVERIFIED_WRITE,
        action: { type: 'none' },
        material: ['administrator', 'new', listing.id, listing.administrator],
      });
    }

    listingInfo.push({
      listingId: listing.id,
      link: linked.length ? 'linked' : openCandidates.length ? 'unconfirmed' : 'missing',
      accountIds: [...linked, ...openCandidates].map((r) => r.a.account_id),
      accountNames: [...linked, ...openCandidates].map((r) => r.a.name),
      differences: primary ? differences : null,
    });
  });

  // 6. Accounts that an earlier correction already settled. Each points to
  // another account, and which field it points through says what it is:
  // duplicate_of_account marks a duplicate of the account that was kept, and
  // chow_current_account marks an earlier account retained for billing whose
  // current account is under the new operator. A record with both set is shown
  // as a duplicate, because that is the one that takes it out of use.
  for (const a of facilities.filter((x) => x.duplicate_of_account)) {
    const survivor = byId.get(a.duplicate_of_account);
    accountInfo.set(a.account_id, { link: 'duplicate', role: 'marked duplicate', pointsTo: a.duplicate_of_account, pointsToName: survivor?.name ?? '(unknown account)' });
    if (!survivor) continue;
    const home = accountInfo.get(survivor.account_id);
    // Only this operator's records: another operator's duplicates are not this review's business.
    if (home?.link !== 'linked' && survivor.parent_id !== operatorParentId && a.parent_id !== operatorParentId) continue;
    for (const c of contactsOf(a.account_id)) {
      if (contactsOf(survivor.account_id).some((p) => normPerson(p.name) === normPerson(c.name))) continue;
      add({
        facilityKey: home?.listingId ?? `account:${survivor.account_id}`, facilityName: home?.listingName ?? survivor.name,
        facilityPlace: `${survivor.billing_city}, ${survivor.billing_state}`, listingId: home?.listingId ?? null,
        accountId: a.account_id, accountName: a.name, basis: `This record is marked as a duplicate of ${survivor.name}.`,
        key: `contact_move|${c.contact_id}`, kind: 'contact_move', stance: 'change',
        about: `Confirm moving ${c.name} to ${survivor.name}. They are a contact only on the record marked as its duplicate.`,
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
    accountInfo.set(a.account_id, { link: 'legacy', role: 'kept for billing', pointsTo: a.chow_current_account, pointsToName: byId.get(a.chow_current_account)?.name ?? '(unknown account)' });
    // The account it points to was later marked as a duplicate, so it has to follow to the one that was kept.
    const target = byId.get(a.chow_current_account);
    const survivor = byId.get(target?.duplicate_of_account);
    const home = accountInfo.get(survivor?.account_id);
    if (!survivor || survivor.duplicate_of_account || home?.link !== 'linked') continue;
    add({
      facilityKey: home.listingId, facilityName: home.listingName, facilityPlace: `${survivor.billing_city}, ${survivor.billing_state}`, listingId: home.listingId,
      accountId: a.account_id, accountName: a.name, basis: `This account is kept for billing and points to ${target.name} (${target.account_id}).`,
      key: `parent|${a.account_id}`, kind: 'parent', stance: 'change',
      about: `Confirm pointing this account to ${survivor.name} (${survivor.account_id}). The account it points to now was marked as a duplicate.`,
      title: 'Kept account points to a duplicate', valueLabels: ['Points to now', 'Record that was kept'],
      crmValue: `${target.name} (${target.account_id})`, siteValue: `${survivor.name} (${survivor.account_id})`,
      evidence: [{ tone: 'info', text: `${target.name} (${target.account_id}) is marked as a duplicate of ${survivor.name} (${survivor.account_id}), so it is no longer the current account.` }],
      effect: `Set chow_current_account on this account to ${survivor.account_id} (${survivor.name}). This account keeps its parent, its status and its billing history.`,
      action: { type: 'update_account', accountId: a.account_id, set: { chow_current_account: survivor.account_id }, expect: { chow_current_account: target.account_id } },
      material: ['parent', a.account_id, 'repoint', target.account_id, survivor.account_id],
    });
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
      // With another operator's record at the address, that question comes
      // first: its answer decides whether a flag is the right change at all.
      const settleFirst = sameAddress.length > 0;
      add({
        ...facility, key: `not_listed|${a.account_id}`, kind: 'not_listed', stance: settleFirst ? 'none' : 'change',
        title: 'Under this operator in the CRM, not on its website',
        about: settleFirst
          ? `Decide whether this needs further investigation. The CRM lists it under ${operator.name}, its published list does not, and another operator's record at the address is an ownership lead to verify.`
          : `Confirm that this needs further investigation. The CRM lists it under ${operator.name}, but its published list does not, so the current operator needs verification.`,
        crmValue: `${parentLabel(a)} · ${a.status}`, siteValue: '(no listing)',
        evidence: [
          { tone: 'differ', text: `The CRM currently lists this facility under ${operator.name}. It is not among the ${listings.length} communities ${operator.name} publishes.` },
          info?.link === 'ruled_out'
            ? { tone: 'differ', text: `No website listing is linked to this account. It ${info.shared} with ${info.listingName}, and ${info.role === 'ruled out automatically' ? 'was ruled out as a different facility because the street address, phone, and administrator all differ' : 'the reviewer ruled that it is a different facility'}${info.ruledOutReason ? `: ${info.ruledOutReason}` : '.'}` }
            : { tone: 'differ', text: `None of the ${listings.length} website listings shares its street address or its phone, and none in its city has its name or names one of its contacts as administrator.` },
          { tone: 'unknown', text: 'A missing listing shows the operator no longer advertises it. It does not show who operates it now, or whether it closed, so the current operator needs verification.' },
          ...(hasBillingHold(a) ? [{ tone: 'info', text: `It has lifetime revenue of ${money(a.lifetime_revenue)} and an unpaid balance of ${money(a.outstanding_ar)}, so it must not be re-parented or made Inactive.` }] : []),
          ...(settleFirst ? [{ tone: 'unknown', text: `Ownership lead: another operator has a record at this address (${sameAddress.map((s) => s.name).join('; ')}). A shared address does not prove that operator took over. Settle that question first, in the item below: if it did, linking the two records is the correction and further investigation may not be needed.` }] : []),
        ],
        effect: `Set the CRM status from "${a.status}" to "Needs Review", append the ownership-verification note "${notListedNote(operator)}" with the date, and keep the existing parent, ${operator.name}. Nothing else on the account changes.`,
        action: { type: 'update_account', accountId: a.account_id, set: { status: 'Needs Review' }, noteAppend: notListedNote(operator), expect: { status: a.status, parent_id: a.parent_id } },
        material: ['not_listed', a.account_id, a.status, a.parent_id, ...(settleFirst ? [sameAddress.map((s) => s.account_id).sort()] : [])],
      });
    }
    for (const s of sameAddress) {
      // The other operator's record is part of this facility's review, not "unrelated".
      if (!accountInfo.has(s.account_id)) accountInfo.set(s.account_id, { link: 'successor', role: 'possible new operator', facilityKey: facility.facilityKey, pointsToName: a.name });
      const hold = hasBillingHold(a);
      const people = contactsOf(s.account_id);
      add({
        ...facility, key: `possible_successor|${a.account_id}|${s.account_id}`, kind: 'possible_successor', stance: 'none',
        about: `Decide whether ${s.parent_id ? parentLabel(s) : 'another operator'} now runs this facility. Its record ${s.name} has the same street address, but the name and phone differ.`,
        title: 'Another operator has a record at this address', valueLabels: ['This record', 'Other record'],
        crmValue: `${a.name} · ${parentLabel(a)} · ${a.phone || 'no phone'}`, siteValue: `${s.name} · ${parentLabel(s)} · ${s.phone || 'no phone'}`,
        evidence: [
          { tone: 'agree', text: `Both records are at ${accountAddress(a)}.` },
          { tone: sameText(a.care_type, s.care_type) ? 'agree' : 'differ', text: `Care type ${sameText(a.care_type, s.care_type) ? 'agrees' : 'differs'}: "${a.care_type}" and "${s.care_type}".` },
          { tone: 'differ', text: 'Name and phone differ.' },
          { tone: 'unknown', text: `${people.length ? `The other record's contacts (${people.map(contactLabel).join('; ')})` : 'The other record has no contacts, so nothing'} ties it to this one beyond the address.` },
          { tone: 'unknown', text: 'The website cannot say who operates the facility now. The shared address makes the other operator an ownership lead, not a finding.' },
        ],
        effect: hold
          ? `Set chow_current_account on ${a.name} to ${s.account_id} (${s.name}). ${a.name} keeps its parent, status and billing history, and nothing is created, because the other operator's account already exists.`
          : 'No CRM change is proposed. Without an unpaid balance the procedure is to move this account to the new parent, which would leave two records for one facility. Decide after the operator is confirmed.',
        action: hold
          ? { type: 'update_account', accountId: a.account_id, set: { chow_current_account: s.account_id }, expect: { chow_current_account: '', parent_id: a.parent_id }, requireBillingHold: true }
          : { type: 'none' },
        material: ['possible_successor', a.account_id, s.account_id, hold, s.name, s.parent_id],
      });
    }
  }

  const ORDER = ['parent', 'duplicate', 'create_account', 'name', 'address', 'phone', 'administrator', 'care', 'status', 'contact_move', 'possible_match', 'not_listed', 'possible_successor'];
  items.sort((x, y) => x.facilityName.localeCompare(y.facilityName) || ORDER.indexOf(x.kind) - ORDER.indexOf(y.kind) || x.key.localeCompare(y.key));

  return {
    operatorParentId,
    items,
    ruledOut: ruledOutRecords,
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
