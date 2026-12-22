'use strict';
// Deterministic matching and classification. No network, clock or randomness: the same input gives the same output.
const crypto = require('node:crypto');
const N = require('./normalize');

const OPERATOR = 'Bellhaven Senior Living';
const PARENT_SUFFIX = '(Parent Account)';
const SIMILAR_NAME = 0.5;
const NOT_LISTED_NOTE = 'Not listed on the Bellhaven website. Verify ownership before changing the parent.';

// Website care wording to CRM care_type values.
const CARE = {
  'assisted living': 'Assisted Living', 'memory support': 'Memory Care', 'memory care': 'Memory Care',
  'short-term rehabilitation & nursing': 'Skilled Nursing', 'skilled nursing': 'Skilled Nursing',
  'independent living': 'Independent Living',
};
const careTypes = listing => listing.care.map(c => CARE[c.toLowerCase()] ?? c);

const isParentRecord = a => a.name.includes(PARENT_SUFFIX);
// Already resolved by an earlier correction, so it is history rather than a candidate.
const isSuperseded = a => Boolean(a.duplicate_of_account || a.chow_current_account);
const money = n => '$' + Number(n || 0).toLocaleString('en-US');
const parentLabel = (a, none = 'none') => a.parent_name ? a.parent_name.replace(` ${PARENT_SUFFIX}`, '') : none;
const digits = v => String(v ?? '').replace(/\D/g, '');
const short = a => `${a.name} (…${a.account_id.slice(-5)})`;

/** Ignores wording differences such as "of" versus "at", "&" versus "and", or "Centre" versus "Center". */
const nameKey = value => N.name(value)
  .replace(/\bhealth care\b/g, 'healthcare')
  .replace(/\brehabilitation\b/g, 'rehab')
  .replace(/\bcentre\b/g, 'center')
  .split(' ').filter(w => !['of', 'at', 'the'].includes(w)).join(' ');

const sameState = (a, l) => a.billing_state.toUpperCase() === l.state;
const sameCity = (a, l) => N.place(a.billing_city) === N.place(l.city);
const sameZip = (a, l) => N.zip(a.billing_zip) === l.zip;
const sameAddress = (a, l) => sameState(a, l) && N.street(a.billing_street) === N.street(l.street) && (sameCity(a, l) || sameZip(a, l));
// Name alone never matches across cities: facilities in different states can share a name.
const similarNameNearby = (a, l) => sameState(a, l) && sameCity(a, l) && N.nameSimilarity(a.name, l.name) >= SIMILAR_NAME;

function corroboration(account, listing, contacts) {
  const found = [];
  if (digits(listing.phone) && digits(account.phone) === digits(listing.phone)) found.push('Phone number matches the website');
  const admin = N.name(listing.administrator);
  if (admin && contacts.some(c => c.account_id === account.account_id && c.title === 'Administrator' && c.is_active !== false && N.name(c.name) === admin)) {
    found.push(`CRM administrator contact matches the website (${listing.administrator})`);
  }
  return found;
}

/** Candidates for one listing. An address match outranks any name-only resemblance. */
function candidatesFor(listing, facilities, claimed = new Set()) {
  const byAddress = facilities.filter(a => sameAddress(a, listing));
  if (byAddress.length) return { how: 'address', accounts: byAddress };
  const byName = facilities.filter(a => !claimed.has(a.account_id) && similarNameNearby(a, listing));
  return { how: byName.length ? 'name' : 'none', accounts: byName };
}

/* ---------- planned operations (displayed now, executed only in Phase 3 after approval) ---------- */

const patch = (account, fields, text) => ({ method: 'PATCH', account, fields, text });
// The write step must add this line to the note already on the record, never replace it.
const addNote = (account, line, text) => ({ method: 'PATCH', account, fields: {}, appendNote: line, text });
const hasNote = (account, line) => String(account.note ?? '').includes(line);

function createOps(listing, operatorId) {
  return [{
    method: 'POST', account: '<new>',
    fields: {
      name: listing.name, parent_id: operatorId, billing_street: listing.street, billing_city: listing.city,
      billing_state: listing.state, billing_zip: listing.zip, care_type: careTypes(listing)[0], status: 'Active',
    },
    text: `Create account "${listing.name}" at ${listing.street}, ${listing.city}, ${listing.state} ${listing.zip}, under ${OPERATOR}.`,
  }];
}

function createEffect(listing, operatorId) {
  return { ops: createOps(listing, operatorId), keeps: 'CRM writes are not built yet. That step must look for this facility again before creating it, so a retry cannot create a second account.' };
}

/** Bring one existing record in line with its listing, following the ownership-change SOP. */
function correctionEffect(account, listing, operatorId, { updateAddress = false, keepAddress = false } = {}) {
  const changes = {};
  const texts = [];
  if (nameKey(account.name) !== nameKey(listing.name)) {
    changes.name = listing.name;
    texts.push(`name "${account.name}" becomes "${listing.name}"`);
  }
  if (updateAddress && N.street(account.billing_street) !== N.street(listing.street)) {
    changes.billing_street = listing.street;
    texts.push(`street "${account.billing_street}" becomes "${listing.street}"`);
  }
  if (!keepAddress && N.zip(account.billing_zip) !== listing.zip) {
    changes.billing_zip = listing.zip;
    texts.push(`ZIP ${account.billing_zip} becomes ${listing.zip}`);
  }

  if (account.parent_id === operatorId) {
    const ops = texts.length ? [patch(account.account_id, changes, `Update ${short(account)}: ${texts.join('; ')}.`)] : [];
    return { ops, keeps: ops.length ? 'Parent and billing history stay the same.' : 'This record needs no change.' };
  }

  const revenue = account.lifetime_revenue > 0;
  const owed = account.outstanding_ar > 0;
  const check = {
    account: account.account_id, lifetimeRevenue: account.lifetime_revenue, outstandingAr: account.outstanding_ar, preserve: revenue && owed,
  };
  if (check.preserve) {
    return {
      check,
      ops: [
        ...createOps(listing, operatorId),
        patch(account.account_id, { chow_current_account: '<new>' }, `On ${short(account)}, set chow_current_account to the new account's ID.`),
      ],
      keeps: `${short(account)} keeps its parent (${parentLabel(account)}), name and billing history.`,
    };
  }
  return {
    check,
    ops: [patch(account.account_id, { parent_id: operatorId, ...changes },
      `Update ${short(account)}: parent "${parentLabel(account)}" becomes "${OPERATOR}"${texts.length ? '; ' + texts.join('; ') : ''}.`)],
    keeps: 'No new account. Billing fields are not touched.',
  };
}

/** One record survives; the others are marked as its duplicates and Inactive. Nothing is deleted. */
function survivorEffect(survivor, group, listing, operatorId) {
  const correction = correctionEffect(survivor, listing, operatorId);
  const target = correction.check?.preserve ? '<new>' : survivor.account_id;
  const losers = group.filter(a => a !== survivor);
  const billed = losers.filter(a => a.lifetime_revenue > 0 || a.outstanding_ar > 0);
  return {
    check: correction.check,
    warning: billed.length ? `Retiring a record with billing history: ${billed.map(a => `${short(a)}, revenue ${money(a.lifetime_revenue)}, owed ${money(a.outstanding_ar)}`).join('; ')}.` : '',
    ops: [
      ...correction.ops,
      ...losers.map(a => patch(a.account_id, { duplicate_of_account: target, status: 'Inactive' },
        `On ${short(a)}, set duplicate_of_account to ${target === '<new>' ? "the new account's ID" : short(survivor)} and status to Inactive.`)),
    ],
    keeps: target === '<new>'
      ? `The new account becomes the surviving record. ${short(survivor)} is kept for its billing history. Nothing is deleted or merged.`
      : `${short(survivor)} survives. Nothing is deleted or merged.`,
  };
}

/* ---------- proposals ---------- */

const hash = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 20);

function proposal(p) {
  const accountIds = [...p.accountIds].sort();
  const identity = `${p.listing ?? ''}|${accountIds.join(',')}`;
  // Only what would actually be written decides whether a proposal is "materially different".
  const writes = Object.keys(p.effects).sort().map(key => [key, p.effects[key].ops.map(o => [o.method, o.account, o.fields, o.appendNote ?? ''])]);
  return { ...p, accountIds, identity, fingerprint: hash([identity, writes]) };
}

function compareEvidence(account, listing, extra) {
  const ev = [];
  const exactStreet = account.billing_street === listing.street;
  if (N.street(account.billing_street) === N.street(listing.street)) {
    ev.push(['ok', exactStreet ? 'Street address is identical' : `Street matches after normalizing "${account.billing_street}" and "${listing.street}"`]);
  } else {
    ev.push(['warn', `Street differs: CRM "${account.billing_street}", website "${listing.street}"`]);
  }
  ev.push(sameZip(account, listing) ? ['ok', 'City, state and ZIP match'] : ['warn', `ZIP differs: CRM ${account.billing_zip}, website ${listing.zip}`]);
  if (nameKey(account.name) === nameKey(listing.name)) ev.push(['ok', 'Name matches']);
  else ev.push(['warn', `Name differs: CRM "${account.name}", website "${listing.name}"`]);
  extra.forEach(text => ev.push(['ok', text]));
  if (account.care_type && !careTypes(listing).includes(account.care_type)) {
    ev.push(['warn', `Care type differs: CRM "${account.care_type}", website "${listing.care.join(', ')}" (not changed)`]);
  }
  return ev;
}

function singleMatch(listing, account, how, context) {
  const { operatorId, contacts } = context;
  const corroborated = corroboration(account, listing, contacts);
  const base = { listing: listing.slug, accountIds: [account.account_id], title: listing.name };
  const ev = compareEvidence(account, listing, corroborated);
  const parentWrong = account.parent_id !== operatorId;

  if (how === 'name' && !corroborated.length) {
    return proposal({
      ...base, type: 'multi', strength: 'review',
      why: 'A record in the same city has a similar name, but its street address conflicts.',
      change: 'Choose: it is this record, or the facility is missing from the CRM',
      evidence: [...ev, ['bad', 'No phone or administrator contact confirms this is the same building']],
      choices: { label: 'Is this the same facility?', defaultKey: null, options: [
        { key: account.account_id, label: account.name, detail: `${account.billing_street} · ${parentLabel(account, 'No parent')}` },
        { key: 'none', label: 'No, a different facility', detail: 'Treat the listing as missing from the CRM' },
      ] },
      effects: { [account.account_id]: correctionEffect(account, listing, operatorId, { updateAddress: true }), none: createEffect(listing, operatorId) },
    });
  }

  if (how === 'name') {
    // Confirmed by phone or contact. A billing address may be a mailing box, so record the street instead of replacing it.
    const line = `Website street address: ${listing.street}, ${listing.city}, ${listing.state} ${listing.zip}. Billing address left unchanged.`;
    const effect = parentWrong ? correctionEffect(account, listing, operatorId, { keepAddress: true }) : { ops: [], keeps: '' };
    const preserve = Boolean(effect.check?.preserve);
    // A preserved record is left as it is; the new account already carries the website address.
    if (!preserve) {
      if (!hasNote(account, line)) effect.ops.push(addNote(account.account_id, line, `On ${short(account)}, add a note with the website street address.`));
      effect.keeps = `The billing address "${account.billing_street}" is not overwritten.`;
    }
    if (!effect.ops.length) return null;
    return proposal({
      ...base, strength: 'review', evidence: ev, choices: null, effects: { default: effect },
      type: !parentWrong ? 'address' : account.parent_id ? 'parent' : 'noparent',
      why: parentWrong ? `Same facility by phone or contact, but the CRM parent is ${parentLabel(account)} and the address differs.`
        : 'Same facility by phone or contact, but the CRM address differs from the website.',
      change: preserve ? 'Create a new record under Bellhaven and link the old one to it'
        : parentWrong ? `Set parent to ${OPERATOR} and note the website address` : 'Add a note with the website address; keep the billing address',
    });
  }

  const effect = correctionEffect(account, listing, operatorId);
  if (!effect.ops.length) return null; // clean match
  const nameChanged = nameKey(account.name) !== nameKey(listing.name);
  const type = !account.parent_id ? 'noparent' : parentWrong ? 'parent' : nameChanged ? 'name' : 'address';
  const why = {
    noparent: 'Matches a listing but has no parent company.',
    parent: `Matches a listing, but the CRM files it under ${parentLabel(account)}.`,
    name: 'Same address, but the website uses a different name.',
    address: 'Same street, but the ZIP code differs.',
  }[type];
  const change = effect.check?.preserve ? 'Create a new record under Bellhaven and link the old one to it'
    : parentWrong ? `Set parent to ${OPERATOR}${nameChanged ? ` and rename to "${listing.name}"` : ''}`
    : nameChanged ? `Rename to "${listing.name}"` : `Change ZIP to ${listing.zip}`;
  return proposal({
    ...base, type, why, change,
    strength: !nameChanged || corroborated.length ? 'strong' : 'review',
    evidence: effect.check?.preserve ? [...ev, ['warn', 'Revenue history and an unpaid balance: the old record must be preserved']] : ev,
    choices: null, effects: { default: effect },
  });
}

function duplicateGroup(listing, group, context) {
  const { operatorId, contacts } = context;
  const ownedAndNamed = group.filter(a => a.parent_id === operatorId && nameKey(a.name) === nameKey(listing.name));
  // Suggest a survivor only when the records already under Bellhaven point to one clear choice.
  const billed = a => a.lifetime_revenue + a.outstanding_ar;
  const suggested = [...ownedAndNamed].sort((a, b) => billed(b) - billed(a) || a.account_id.localeCompare(b.account_id))[0];
  return proposal({
    type: 'dup', strength: 'review', listing: listing.slug, accountIds: group.map(a => a.account_id), title: listing.name,
    why: `${group.length} CRM records share this community's address.`,
    change: 'Keep one record; mark the others as its duplicates and Inactive',
    evidence: [
      ['ok', `All ${group.length} records match the street address after normalizing`],
      ...group.map(a => {
        const extra = corroboration(a, listing, contacts);
        return [extra.length ? 'ok' : 'warn', `${short(a)}: ${parentLabel(a, 'no parent')}, revenue ${money(a.lifetime_revenue)}${extra.length ? '. ' + extra.join('. ') : ''}`];
      }),
      suggested ? ['ok', `Suggested survivor: ${short(suggested)}, already under Bellhaven with a matching name`]
        : ['bad', 'No record is under Bellhaven with this name, so you choose the survivor'],
    ],
    choices: {
      label: 'Which record survives?', defaultKey: suggested?.account_id ?? null,
      options: group.map(a => ({ key: a.account_id, label: a.name, detail: `…${a.account_id.slice(-5)} · ${parentLabel(a, 'No parent')}` })),
    },
    effects: Object.fromEntries(group.map(a => [a.account_id, survivorEffect(a, group, listing, operatorId)])),
  });
}

/** Several records with a similar name at other addresses. They are not duplicates of each other. */
function whichRecord(listing, group, context) {
  const { operatorId } = context;
  return proposal({
    type: 'multi', strength: 'review', listing: listing.slug, accountIds: group.map(a => a.account_id), title: listing.name,
    why: `${group.length} records in this city have a similar name, but none is at the website address.`,
    change: 'Choose: it is one of these records, or the facility is missing from the CRM',
    evidence: [
      ...group.map(a => ['warn', `${short(a)}: ${a.billing_street}, ${parentLabel(a, 'no parent')}`]),
      ['bad', 'No single record is confirmed by phone or administrator contact'],
    ],
    choices: { label: 'Which record is this facility?', defaultKey: null, options: [
      ...group.map(a => ({ key: a.account_id, label: a.name, detail: `${a.billing_street} · ${parentLabel(a, 'No parent')}` })),
      { key: 'none', label: 'None of these', detail: 'Treat the listing as missing from the CRM' },
    ] },
    effects: {
      ...Object.fromEntries(group.map(a => [a.account_id, correctionEffect(a, listing, operatorId, { updateAddress: true })])),
      none: createEffect(listing, operatorId),
    },
  });
}

function missingRecord(listing, facilities, context) {
  const namesakes = facilities.filter(a => N.nameSimilarity(a.name, listing.name) === 1).slice(0, 3);
  return proposal({
    type: 'create', strength: 'none', listing: listing.slug, accountIds: [], title: listing.name,
    why: 'Listed on the website, but no CRM account matches its address or name in that city.',
    change: 'Create a new account under Bellhaven',
    evidence: [
      ['bad', `All ${facilities.length} facility accounts searched by address, and by name within ${listing.city}, ${listing.state}: no match`],
      ...namesakes.map(a => ['warn', `Ruled out: ${short(a)} has a similar name but is in ${a.billing_city}, ${a.billing_state}`]),
    ],
    choices: null, effects: { default: createEffect(listing, context.operatorId) },
  });
}

function notListed(account, listings) {
  return proposal({
    type: 'offsite', strength: 'none', listing: null, accountIds: [account.account_id], title: account.name,
    why: 'Filed under Bellhaven, but the website does not list it.',
    change: 'Add a "verify ownership" note; parent stays as is',
    evidence: [
      ['warn', `All ${listings.length} website communities searched by address and name: no match`],
      ['ok', 'The website was read completely, so this is not a partial-read gap'],
      ['warn', 'A missing listing does not say who owns the facility now'],
      ...(account.outstanding_ar > 0 ? [['warn', `Unpaid balance of ${money(account.outstanding_ar)}`]] : []),
    ],
    choices: null,
    effects: { default: {
      ops: hasNote(account, NOT_LISTED_NOTE) ? [] : [addNote(account.account_id, NOT_LISTED_NOTE, `On ${short(account)}, add the note "${NOT_LISTED_NOTE}"`)],
      keeps: 'Parent and status stay the same. No new owner is assumed.',
    } },
  });
}

function findOperator(accounts) {
  const found = accounts.filter(a => a.name === `${OPERATOR} ${PARENT_SUFFIX}`);
  if (found.length !== 1) throw new Error(`Expected one "${OPERATOR}" parent account, found ${found.length}`);
  return found[0].account_id;
}

/** Returns { operatorId, accounts, communities, proposals } with match status added to each row. */
function analyse({ listings, accounts, contacts = [] }) {
  if (!listings.length) throw new Error('No website communities to compare');
  const operatorId = findOperator(accounts);
  const facilities = accounts.filter(a => !isParentRecord(a));
  const open = facilities.filter(a => !isSuperseded(a));
  const context = { operatorId, contacts };

  const proposals = [];
  const matches = new Map(); // account_id -> { listing, level }
  const claimed = new Set(open.filter(a => listings.some(l => sameAddress(a, l))).map(a => a.account_id));
  const communities = listings.map(listing => {
    let { how, accounts: found } = candidatesFor(listing, open, claimed);
    if (how === 'name' && found.length > 1) {
      const confirmed = found.filter(a => corroboration(a, listing, contacts).length);
      if (confirmed.length === 1) found = confirmed;
    }
    const result = found.length === 0 ? missingRecord(listing, facilities, context)
      : found.length === 1 ? singleMatch(listing, found[0], how, context)
      : how === 'name' ? whichRecord(listing, found, context)
      : duplicateGroup(listing, found, context);
    if (result) proposals.push(result);
    const certain = found.length === 1 && result?.type !== 'multi';
    for (const a of found) matches.set(a.account_id, { listing: listing.slug, level: certain ? 'yes' : 'possible' });
    const status = !result ? 'matched' : { create: 'missing', dup: 'duplicate', multi: 'ambiguous' }[result.type] ?? 'change';
    return { ...listing, status, candidates: found.map(a => a.account_id) };
  });

  for (const account of open) {
    if (account.parent_id === operatorId && account.status !== 'Inactive' && !matches.has(account.account_id)) {
      const result = notListed(account, listings);
      if (result.effects.default.ops.length) proposals.push(result);
    }
  }

  return {
    operatorId,
    communities,
    accounts: facilities.map(a => ({ ...a, listing: matches.get(a.account_id)?.listing ?? null, match: matches.get(a.account_id)?.level ?? 'no' })),
    proposals,
  };
}

module.exports = { analyse, nameKey, correctionEffect, candidatesFor, OPERATOR, NOT_LISTED_NOTE };
