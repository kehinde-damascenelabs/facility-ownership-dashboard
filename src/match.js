'use strict';
// Deterministic matching and classification. No network, clock or randomness: the same input gives the same output.
//
// The standard: a shared address is a reason to investigate. A record is LINKED to a listing only when
//   (a) its street address matches AND its own name, phone or administrator contact also matches, or
//   (b) its name matches in the same city AND the phone or administrator contact confirms it, although the street differs.
// Where two or more records meet that bar, only those whose NAME also matches are linked: a campus can share
// an address and a phone, so a differently named record is never made Inactive on those alone.
// Everything else is at most a CANDIDATE, and a candidate alone never justifies a change.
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

/* ---------- field-by-field comparison ---------- */

const administrators = (account, contacts) => contacts
  .filter(c => c.account_id === account.account_id && c.title === 'Administrator' && c.is_active !== false)
  .map(c => c.name);

/** Each field agrees, differs, or gives no evidence either way. */
function compareFields(account, listing, { operatorId, contacts }) {
  const field = (key, label, crm, web, status, detail = '') => ({ key, label, crm: crm ?? '', web: web ?? '', status, detail });
  const text = (key, label, crm, web, same) => field(key, label, crm, web,
    !crm || !web ? 'none' : same ? 'agree' : 'differ', crm && web && same && String(crm) !== String(web) ? 'after normalizing' : '');

  const admins = administrators(account, contacts);
  const adminSame = admins.some(a => N.name(a) === N.name(listing.administrator));
  return [
    text('name', 'Name', account.name, listing.name, nameKey(account.name) === nameKey(listing.name)),
    text('street', 'Street', account.billing_street, listing.street, N.street(account.billing_street) === N.street(listing.street)),
    text('city', 'City', account.billing_city, listing.city, N.place(account.billing_city) === N.place(listing.city)),
    text('state', 'State', account.billing_state, listing.state, String(account.billing_state).toUpperCase() === listing.state),
    text('zip', 'ZIP', account.billing_zip, listing.zip, N.zip(account.billing_zip) === listing.zip),
    text('phone', 'Phone', account.phone, listing.phone, digits(account.phone) === digits(listing.phone)),
    text('administrator', 'Administrator', admins.join(', '), listing.administrator, adminSame),
    text('care', 'Care', account.care_type, listing.care.join(', '), careTypes(listing).includes(account.care_type)),
    field('parent', 'Parent', parentLabel(account, 'No parent'), `${OPERATOR} (lists it)`, account.parent_id === operatorId ? 'agree' : 'differ'),
  ];
}

function assess(account, listing, context) {
  const fields = compareFields(account, listing, context);
  const agrees = key => fields.find(f => f.key === key).status === 'agree';
  const address = agrees('street') && agrees('state') && (agrees('city') || agrees('zip'));
  const name = agrees('name');
  const phone = agrees('phone');
  const administrator = agrees('administrator');
  const linkable = address ? name || phone || administrator : name && sameCity(account, listing) && (phone || administrator);
  const supports = [
    address && 'same full street address', name && 'same facility name', phone && 'same phone number', administrator && 'same administrator contact',
  ].filter(Boolean);
  return { account, fields, address, name, phone, administrator, linkable, supports };
}

const sameState = (a, l) => String(a.billing_state).toUpperCase() === l.state;
const sameCity = (a, l) => N.place(a.billing_city) === N.place(l.city);
const sameAddress = (a, l) => sameState(a, l) && N.street(a.billing_street) === N.street(l.street) && (sameCity(a, l) || N.zip(a.billing_zip) === l.zip);

/** Every plausible record for one listing. Records already at another listing's address are not borrowed on name alone. */
function candidatesFor(listing, facilities, claimed, context) {
  return facilities.filter(a => {
    if (sameAddress(a, listing)) return true;
    if (claimed.has(a.account_id) || !sameState(a, listing)) return false;
    const seen = assess(a, listing, context);
    return seen.phone || seen.administrator || (seen.name && sameCity(a, listing));
  }).concat(facilities.filter(a => !claimed.has(a.account_id) && !sameAddress(a, listing) && sameState(a, listing) && sameCity(a, listing)
    && !facilities.some(other => sameAddress(other, listing)) && N.nameSimilarity(a.name, listing.name) >= SIMILAR_NAME))
    .filter((a, i, all) => all.indexOf(a) === i)
    .map(a => assess(a, listing, context));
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

const createEffect = (listing, operatorId) => ({
  ops: createOps(listing, operatorId),
  keeps: 'CRM writes are not built yet. That step must look for this facility again before creating it, so a retry cannot create a second account.',
});

/** Bring one existing record in line with its listing, following the ownership-change SOP. */
function correctionEffect(account, listing, operatorId, { keepAddress = false } = {}) {
  const changes = {};
  const texts = [];
  if (nameKey(account.name) !== nameKey(listing.name)) {
    changes.name = listing.name;
    texts.push(`name "${account.name}" becomes "${listing.name}"`);
  }
  if (!keepAddress && N.zip(account.billing_zip) !== listing.zip) {
    changes.billing_zip = listing.zip;
    texts.push(`ZIP ${account.billing_zip} becomes ${listing.zip}`);
  }

  if (account.parent_id === operatorId) {
    const ops = texts.length ? [patch(account.account_id, changes, `Update ${short(account)}: ${texts.join('; ')}.`)] : [];
    return { ops, keeps: ops.length ? 'Parent and billing history stay the same.' : 'This record needs no change.' };
  }

  const check = {
    account: account.account_id, lifetimeRevenue: account.lifetime_revenue, outstandingAr: account.outstanding_ar,
    preserve: account.lifetime_revenue > 0 && account.outstanding_ar > 0,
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
function survivorEffect(survivor, group, listing, operatorId, contacts) {
  const correction = correctionEffect(survivor, listing, operatorId, { keepAddress: !sameAddress(survivor, listing) });
  const target = correction.check?.preserve ? '<new>' : survivor.account_id;
  const losers = group.filter(a => a !== survivor);
  const warnings = [];
  for (const a of losers) {
    if (a.lifetime_revenue > 0 || a.outstanding_ar > 0) warnings.push(`${short(a)} has billing history: revenue ${money(a.lifetime_revenue)}, owed ${money(a.outstanding_ar)}.`);
    const people = contacts.filter(c => c.account_id === a.account_id && c.is_active !== false).length;
    if (people) warnings.push(`${people} contact${people > 1 ? 's' : ''} on ${short(a)} would stay on the inactive record.`);
  }
  return {
    check: correction.check,
    warning: warnings.join(' '),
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

/**
 * A decision applies to exactly what was shown: the writes proposed and the evidence compared.
 * If either changes materially, the fingerprint changes and the reviewer is asked again.
 */
function proposal(p, evidenceKey = []) {
  const accountIds = [...p.accountIds].sort();
  const identity = `${p.listing ?? ''}|${accountIds.join(',')}`;
  const writes = Object.keys(p.effects).sort().map(key => [key, p.effects[key].ops.map(o => [o.method, o.account, o.fields, o.appendNote ?? ''])]);
  // Billing history and contacts decide which duplicate to retire; for other findings only the status matters.
  const compared = Object.keys(p.compare ?? {}).sort()
    .map(id => [id, p.type === 'dup' ? p.compare[id].standing : p.compare[id].standing[0], p.compare[id].fields.map(f => [f.key, f.status, N.name(f.crm), N.name(f.web)])]);
  return {
    reviewOnly: false, choices: null, separate: [], compare: {}, ...p,
    accountIds, identity, fingerprint: hash([identity, Boolean(p.reviewOnly), writes, compared, evidenceKey]),
  };
}

/** Facts outside the field comparison that a reviewer's decision also rests on. */
const standing = (account, contacts) => [
  account.status, account.lifetime_revenue > 0, account.outstanding_ar > 0,
  contacts.filter(c => c.account_id === account.account_id && c.is_active !== false).length,
];
const comparison = (seen, link, because, context) => ({ link, because, fields: seen.fields, standing: standing(seen.account, context.contacts) });
const sentence = list => list.join(', ').replace(/^./, c => c.toUpperCase());

const linkReason = seen => [`${sentence(seen.supports)}.`];
function candidateReason(seen) {
  if (seen.linkable) return [`${sentence(seen.supports)}, but its name differs and more than one record claims this listing.`];
  if (seen.address) return ['Shares the street address, but its name, phone and administrator contact do not tie it to this listing.'];
  if (seen.phone || seen.administrator) return [`${sentence(seen.supports)}, but the name and address do not both match.`];
  return ['Similar name in the same city, but the street address differs and nothing else confirms it.'];
}

/** One line per record: what agrees, what conflicts, what is missing. */
function summaryLine(seen) {
  const pick = status => seen.fields.filter(f => f.status === status).map(f => f.label.toLowerCase());
  const agree = pick('agree');
  const differ = pick('differ');
  const none = pick('none');
  return `${short(seen.account)}: agrees on ${agree.join(', ') || 'nothing'}; differs on ${differ.join(', ') || 'nothing'}${none.length ? `; no evidence for ${none.join(', ')}` : ''}.`;
}

/** Differences the proposal deliberately leaves alone. */
function separateDiscrepancies(seen, effect) {
  const written = new Set(effect.ops.filter(o => o.method === 'PATCH').flatMap(o => Object.keys(o.fields)));
  const touched = { name: 'name', zip: 'billing_zip', street: 'billing_street' };
  const why = {
    phone: 'nothing shows which number is right',
    administrator: 'contacts are not edited, and staff changes do not show who owns the facility',
    care: 'the website may list more services than the CRM field holds',
    street: 'the CRM address may be a billing address',
    name: 'the wording differs', zip: 'the CRM address may be a billing address',
  };
  return seen.fields
    .filter(f => why[f.key] && f.status === 'differ' && !written.has(touched[f.key]))
    .map(f => `${f.label} differs: CRM "${f.crm}", website "${f.web}". Not changed: ${why[f.key]}.`);
}

/** The correction for the one record linked to a listing, or null when nothing needs to change. */
function correctionProposal(listing, seen, others, context) {
  const { operatorId } = context;
  const { account } = seen;
  const parentWrong = account.parent_id !== operatorId;
  const moved = !seen.address;
  const effect = correctionEffect(account, listing, operatorId, { keepAddress: moved });
  const preserve = Boolean(effect.check?.preserve);

  // Confirmed by phone or contact at a different address. It may be a mailing box, so record the street, do not replace it.
  if (moved && !preserve) {
    const line = `Website street address: ${listing.street}, ${listing.city}, ${listing.state} ${listing.zip}. Billing address left unchanged.`;
    if (!hasNote(account, line)) effect.ops.push(addNote(account.account_id, line, `On ${short(account)}, add a note with the website street address.`));
    effect.keeps = `The billing address "${account.billing_street}" is not overwritten.`;
  }
  if (!effect.ops.length) return null;

  const renamed = nameKey(account.name) !== nameKey(listing.name);
  const type = parentWrong ? (account.parent_id ? 'parent' : 'noparent') : renamed ? 'name' : 'address';
  const why = {
    parent: `Linked to this listing, but the CRM files it under ${parentLabel(account)}.`,
    noparent: 'Linked to this listing, but has no parent company.',
    name: 'Linked to this listing, but the website uses a different name.',
    address: moved ? 'Same facility by name and contact details, but the CRM address differs.' : 'Same street, but the ZIP code differs.',
  }[type];
  const change = preserve ? 'Create a new record under Bellhaven and link the old one to it'
    : parentWrong ? `Set parent to ${OPERATOR}${renamed ? ` and rename to "${listing.name}"` : ''}${moved ? ' and note the website address' : ''}`
    : renamed ? `Rename to "${listing.name}"` : moved ? 'Add a note with the website address; keep the billing address' : `Change ZIP to ${listing.zip}`;

  return proposal({
    type, why, change, strength: 'strong', listing: listing.slug, accountIds: [account.account_id], title: listing.name,
    evidence: [
      ['ok', `Linked because: ${seen.supports.join(', ')}.`],
      ...(preserve ? [['warn', 'Revenue history and an unpaid balance: the old record must be preserved.']] : []),
      ...(others.length ? [['warn', `${others.length} other record${others.length > 1 ? 's are' : ' is'} also a candidate for this listing, reviewed separately.`]] : []),
    ],
    compare: { [account.account_id]: comparison(seen, 'linked', linkReason(seen), context) },
    separate: separateDiscrepancies(seen, effect),
    effects: { default: effect },
  });
}

/** Evidence is not enough for any change: show it, and let the reviewer record why it stays unresolved. */
function reviewOnly(listing, candidates, linked, context) {
  const shared = candidates.filter(c => c.address).length > 1;
  const unlinked = candidates.filter(c => !linked.includes(c));
  const type = shared ? 'dup' : 'multi';
  const why = linked.length
    ? `${unlinked.length} other record${unlinked.length > 1 ? 's share' : ' shares'} this community's address or details, without enough evidence that it is the same facility.`
    : candidates.length > 1 ? `${candidates.length} records could be this community, and none is tied to it by more than one piece of evidence.`
      : candidates[0].address ? 'One record shares the address, but nothing else ties it to this listing.'
        : 'A record looks similar, but the evidence does not show it is this facility.';
  const settle = `Confirm outside the CRM whether ${unlinked.map(c => `"${c.account.name}"`).join(' and ')} ${unlinked.length > 1 ? 'are' : 'is'} the same facility as "${listing.name}", for example by calling the website's number.`;
  return proposal({
    type, strength: 'review', reviewOnly: true, listing: listing.slug, accountIds: candidates.map(c => c.account.account_id), title: listing.name,
    why, change: 'No change proposed. Review and record why it is unresolved',
    evidence: [
      ...candidates.map(c => [linked.includes(c) ? 'ok' : 'warn', summaryLine(c)]),
      ['bad', linked.length ? 'A shared address does not show that two records are the same facility, so none is marked Inactive.'
        : 'No record meets the standard for a link, so no record is renamed, re-parented or marked Inactive, and none is created.'],
    ],
    compare: Object.fromEntries(candidates.map(c => [c.account.account_id,
      linked.includes(c) ? comparison(c, 'linked', linkReason(c), context) : comparison(c, 'candidate', candidateReason(c), context)])),
    effects: { default: { ops: [], keeps: settle } },
  });
}

/** Two or more records each independently meet the link standard, so they are the same facility. */
function duplicateProposal(listing, linked, context) {
  const { operatorId, contacts } = context;
  const score = c => [c.phone, c.administrator, c.account.parent_id === operatorId, c.name].filter(Boolean).length;
  const active = linked.filter(c => c.account.status !== 'Inactive');
  const best = Math.max(...active.map(score));
  const leaders = active.filter(c => score(c) === best);
  const suggested = leaders.length === 1 ? leaders[0].account : null;
  const group = linked.map(c => c.account);
  const survivors = active.map(c => c.account);
  return proposal({
    type: 'dup', strength: 'strong', listing: listing.slug, accountIds: group.map(a => a.account_id), title: listing.name,
    why: `${group.length} records are each linked to this listing on their own evidence.`,
    change: 'Keep one record; mark the others as its duplicates and Inactive',
    evidence: [
      ...linked.map(c => ['ok', `${short(c.account)}: ${c.supports.join(', ')}.`]),
      suggested ? ['ok', `Suggested survivor: ${short(suggested)}, which has the most supporting evidence.`] : ['warn', 'The records are equally supported, so you choose the survivor.'],
    ],
    compare: Object.fromEntries(linked.map(c => [c.account.account_id, comparison(c, 'linked', linkReason(c), context)])),
    separate: linked.flatMap(c => separateDiscrepancies(c, { ops: [] }).map(text => `${short(c.account)}: ${text}`)),
    choices: {
      label: 'Which record survives?', defaultKey: suggested?.account_id ?? null,
      options: survivors.map(a => ({ key: a.account_id, label: a.name, detail: `…${a.account_id.slice(-5)} · ${parentLabel(a, 'No parent')}` })),
    },
    effects: Object.fromEntries(survivors.map(a => [a.account_id, survivorEffect(a, group, listing, operatorId, contacts)])),
  });
}

const listingKey = l => [l.name, l.street, l.city, l.state, l.zip, l.phone, l.administrator].map(N.name);

function missingRecord(listing, facilities, context) {
  const namesakes = facilities.filter(a => N.nameSimilarity(a.name, listing.name) === 1).slice(0, 3);
  return proposal({
    type: 'create', strength: 'none', listing: listing.slug, accountIds: [], title: listing.name,
    why: 'Listed on the website, but no CRM record matches it.',
    change: 'Create a new account under Bellhaven',
    evidence: [
      ['bad', `All ${facilities.length} facility accounts searched by street address: no match.`],
      ['bad', `No record in ${listing.state} shares its phone or administrator contact, and none in ${listing.city} has a similar name.`],
      ...namesakes.map(a => ['warn', `Ruled out: ${short(a)} has a similar name but is in ${a.billing_city}, ${a.billing_state}.`]),
    ],
    effects: { default: createEffect(listing, context.operatorId) },
  }, listingKey(listing));
}

function notListed(account, listings) {
  return proposal({
    type: 'offsite', strength: 'none', listing: null, accountIds: [account.account_id], title: account.name,
    why: 'Filed under Bellhaven, but the website does not list it.',
    change: 'Add a "verify ownership" note; parent stays as is',
    evidence: [
      ['warn', `All ${listings.length} website communities searched by address, name, phone and administrator: no match.`],
      ['ok', 'The website was read completely, so this is not a partial-read gap.'],
      ['warn', 'A missing listing does not say who owns the facility now.'],
      ...(account.outstanding_ar > 0 ? [['warn', `Unpaid balance of ${money(account.outstanding_ar)}.`]] : []),
    ],
    effects: { default: {
      ops: hasNote(account, NOT_LISTED_NOTE) ? [] : [addNote(account.account_id, NOT_LISTED_NOTE, `On ${short(account)}, add the note "${NOT_LISTED_NOTE}"`)],
      keeps: 'Parent and status stay the same. No new owner is assumed.',
    } },
  }, [account.name, account.billing_street, account.billing_city, account.billing_state].map(N.name));
}

function findOperator(accounts) {
  const found = accounts.filter(a => a.name === `${OPERATOR} ${PARENT_SUFFIX}`);
  if (found.length !== 1) throw new Error(`Expected one "${OPERATOR}" parent account, found ${found.length}`);
  return found[0].account_id;
}

/** Returns { operatorId, accounts, communities, proposals } with link status and evidence on each row. */
function analyse({ listings, accounts, contacts = [] }) {
  if (!listings.length) throw new Error('No website communities to compare');
  const operatorId = findOperator(accounts);
  const facilities = accounts.filter(a => !isParentRecord(a));
  const open = facilities.filter(a => !isSuperseded(a));
  const context = { operatorId, contacts };
  const claimed = new Set(open.filter(a => listings.some(l => sameAddress(a, l))).map(a => a.account_id));

  const proposals = [];
  const links = new Map(); // account_id -> { listing, level, because, fields }
  const remember = (seen, listing, level) => {
    if (links.get(seen.account.account_id)?.level === 'yes') return;
    links.set(seen.account.account_id, {
      listing: listing.slug, level, because: level === 'yes' ? linkReason(seen) : candidateReason(seen), fields: seen.fields,
    });
  };

  const communities = listings.map(listing => {
    const candidates = candidatesFor(listing, open, claimed, context);
    const qualifying = candidates.filter(c => c.linkable);
    let linked = qualifying.length === 1 ? qualifying : qualifying.filter(c => c.name);
    // A group with no Active record has no safe survivor.
    if (linked.length >= 2 && linked.every(c => c.account.status === 'Inactive')) linked = [];
    const found = [];
    if (!candidates.length) {
      found.push(missingRecord(listing, facilities, context));
    } else if (linked.length >= 2) {
      found.push(duplicateProposal(listing, linked, context));
    } else if (linked.length === 1) {
      found.push(correctionProposal(listing, linked[0], candidates.filter(c => c !== linked[0]), context));
    }
    // Candidates that did not earn a link are shown for review, never acted on.
    if (candidates.length > linked.length) found.push(reviewOnly(listing, candidates, linked, context));
    proposals.push(...found.filter(Boolean));

    for (const c of candidates) remember(c, listing, linked.includes(c) ? 'yes' : 'possible');

    const correction = found.find(p => p && !p.reviewOnly);
    const status = !candidates.length ? 'missing'
      : !linked.length ? 'review'
        : correction ? 'change'
          : candidates.length > linked.length ? 'duplicate' : 'matched';
    return { ...listing, status, candidates: candidates.map(c => c.account.account_id), linked: linked.map(c => c.account.account_id) };
  });

  for (const account of open) {
    if (account.parent_id === operatorId && account.status !== 'Inactive' && !links.has(account.account_id)) {
      const result = notListed(account, listings);
      if (result.effects.default.ops.length) proposals.push(result);
    }
  }

  return {
    operatorId,
    communities,
    accounts: facilities.map(a => {
      const link = links.get(a.account_id);
      return { ...a, listing: link?.listing ?? null, match: link?.level ?? 'no', because: link?.because ?? [], fields: link?.fields ?? [] };
    }),
    proposals,
  };
}

module.exports = { analyse, nameKey, correctionEffect, compareFields, OPERATOR, NOT_LISTED_NOTE };
