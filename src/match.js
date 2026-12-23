'use strict';
// Deterministic matching and classification. No network, clock or randomness: the same input gives the same output.
//
// The standard: a shared address is a reason to investigate. A record is LINKED to a listing only when
//   (a) its street address matches AND its own name, phone or administrator contact also matches, or
//   (b) its name matches in the same city AND the phone or administrator contact confirms it, although the street differs.
// Where two or more records meet that bar, only those whose NAME also matches are linked: a campus can share
// an address and a phone, so a differently named record is never made Inactive on those alone.
// Everything else is at most a CANDIDATE, and a candidate alone never justifies a change.
//
// Once a record is linked, the website is the reference: every field that differs becomes its own item with its own
// decision, so correcting one never hides another. Findings about whole records (duplicates, missing, not listed) stay whole.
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
const CRM_CARE = new Set(Object.values(CARE));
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

/**
 * Status of each field:
 *   agree    same value                      wording  same name, written differently
 *   differ   different values                blank    the website publishes it, the CRM has nothing
 *   partial  the CRM holds only some of it   none     the website does not say, so there is nothing to compare
 */
function compareFields(account, listing, { operatorId, contacts }) {
  const field = (key, label, crm, web, status, detail = '') => ({ key, label, crm: crm ?? '', web: web ?? '', status, detail });
  const text = (key, label, crm, web, same) => {
    const status = !web ? 'none' : !crm ? 'blank' : same ? 'agree' : 'differ';
    return field(key, label, crm, web, status, status === 'agree' && String(crm) !== String(web) ? 'after normalizing' : '');
  };

  const admins = administrators(account, contacts);
  const adminSame = admins.some(a => N.name(a) === N.name(listing.administrator));
  const name = text('name', 'Name', account.name, listing.name, nameKey(account.name) === nameKey(listing.name));
  if (name.status === 'agree' && name.crm.trim() !== name.web.trim()) Object.assign(name, { status: 'wording', detail: '' });
  const care = text('care', 'Care', account.care_type, listing.care.join(', '), careTypes(listing).includes(account.care_type));
  if (care.status === 'agree' && new Set(careTypes(listing)).size > 1) Object.assign(care, { status: 'partial', detail: '' });
  return [
    name,
    text('street', 'Street', account.billing_street, listing.street, N.street(account.billing_street) === N.street(listing.street)),
    text('city', 'City', account.billing_city, listing.city, N.place(account.billing_city) === N.place(listing.city)),
    text('state', 'State', account.billing_state, listing.state, String(account.billing_state).toUpperCase() === listing.state),
    text('zip', 'ZIP', account.billing_zip, listing.zip, N.zip(account.billing_zip) === listing.zip),
    text('phone', 'Phone', account.phone, listing.phone, digits(account.phone) === digits(listing.phone)),
    text('administrator', 'Administrator', admins.join(', '), listing.administrator, adminSame),
    care,
    field('parent', 'Parent', parentLabel(account, 'No parent'), `${OPERATOR} (lists it)`, account.parent_id === operatorId ? 'agree' : 'differ'),
  ];
}

function assess(account, listing, context) {
  const fields = compareFields(account, listing, context);
  const agrees = key => ['agree', 'wording'].includes(fields.find(f => f.key === key).status);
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

const createAccount = (listing, operatorId) => ({
  method: 'POST', account: '<new>',
  fields: {
    name: listing.name, parent_id: operatorId, billing_street: listing.street, billing_city: listing.city,
    billing_state: listing.state, billing_zip: listing.zip, care_type: careTypes(listing)[0], status: 'Active',
    ...(listing.phone ? { phone: listing.phone } : {}),
  },
  text: `Create account "${listing.name}" at ${listing.street}, ${listing.city}, ${listing.state} ${listing.zip}, under ${OPERATOR}${listing.phone ? `, with phone ${listing.phone}` : ''}.`,
});

/** Adds a person. Existing contacts are never overwritten, so their history stays. */
const addContact = (accountId, fields, where) => ({
  method: 'POST', resource: 'contacts', account: accountId, fields: { ...fields, is_active: true },
  text: `Add ${fields.name} to ${where} as a contact${fields.title ? ` (${fields.title})` : ''}.`,
});
const administratorFor = (listing, accountId, where) => (listing.administrator
  ? [addContact(accountId, { name: listing.administrator, title: 'Administrator' }, where)] : []);

const createEffect = (listing, operatorId) => ({
  ops: [createAccount(listing, operatorId), ...administratorFor(listing, '<new>', 'the new account')],
  keeps: 'CRM writes are not built yet. That step must look for this facility again before creating it, so a retry cannot create a second account.',
});

const billingCheck = account => ({
  account: account.account_id, lifetimeRevenue: account.lifetime_revenue, outstandingAr: account.outstanding_ar,
  preserve: account.lifetime_revenue > 0 && account.outstanding_ar > 0,
});

/** The ownership-change SOP when there is revenue history and an unpaid balance: keep the old record, create and link a new one. */
const preserveEffect = (account, listing, operatorId, check) => ({
  check,
  ops: [
    createAccount(listing, operatorId),
    patch(account.account_id, { chow_current_account: '<new>' }, `On ${short(account)}, set chow_current_account to the new account's ID.`),
    ...administratorFor(listing, '<new>', 'the new account'),
  ],
  keeps: `${short(account)} keeps its parent (${parentLabel(account)}), name, phone, contacts and billing history.`,
});

function parentEffect(account, listing, operatorId) {
  const check = billingCheck(account);
  if (check.preserve) return preserveEffect(account, listing, operatorId, check);
  return {
    check,
    ops: [patch(account.account_id, { parent_id: operatorId }, `Update ${short(account)}: parent "${parentLabel(account)}" becomes "${OPERATOR}".`)],
    keeps: 'No new account. Billing fields are not touched.',
  };
}

/** What a duplicate's surviving record needs at once: parent, name and ZIP. Its other differences are listed after the duplicate is settled. */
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
    return { ops: texts.length ? [patch(account.account_id, changes, `Update ${short(account)}: ${texts.join('; ')}.`)] : [] };
  }
  const effect = parentEffect(account, listing, operatorId);
  if (!effect.check.preserve && texts.length) {
    Object.assign(effect.ops[0].fields, changes);
    effect.ops[0].text = effect.ops[0].text.replace(/\.$/, `; ${texts.join('; ')}.`);
  }
  return effect;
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

const writesOf = effects => Object.keys(effects).sort()
  .map(key => [key, effects[key].ops.map(o => [o.method, o.account, o.fields, o.appendNote ?? '', ...(o.resource ? [o.resource, o.contact ?? ''] : [])])]);
const withDefaults = p => ({ reviewOnly: false, choices: null, separate: [], related: [], compare: {}, ...p, accountIds: [...p.accountIds].sort() });

// Finer statuses were added later. Mapping them back keeps decisions already made on duplicates valid.
const BASIC = { wording: 'agree', partial: 'agree', blank: 'none' };

/**
 * A finding about whole records. A decision applies to exactly what was shown: the writes proposed and the evidence
 * compared. If either changes materially, the fingerprint changes and the reviewer is asked again.
 */
function finding(p, evidenceKey = []) {
  const full = withDefaults(p);
  const identity = `${p.listing ?? ''}|${full.accountIds.join(',')}`;
  const compared = Object.keys(full.compare).sort().map(id => {
    const c = full.compare[id];
    // The question is about the other records, so correcting the proven one must not reopen it.
    if (full.reviewOnly && c.link === 'linked') return [id, 'linked'];
    // Billing history and contacts decide which duplicate to retire; otherwise only the status matters.
    return [id, p.type === 'dup' ? c.standing : c.standing[0], c.fields.map(f => [f.key, BASIC[f.status] ?? f.status, N.name(f.crm), N.name(f.web)])];
  });
  return { ...full, identity, fingerprint: hash([identity, full.reviewOnly, writesOf(p.effects), compared, evidenceKey]) };
}

/**
 * One difference on one linked record. It is asked again only if its own values, its own change or the listing it is
 * linked to changes. Another field changing, or being corrected, does not disturb it.
 */
function fieldItem(p, account, field, values) {
  const full = withDefaults({ accountIds: [account.account_id], field, strength: 'strong', ...p });
  const identity = `${account.account_id}|${field}`;
  return { ...full, identity, fingerprint: hash([identity, p.listing, full.reviewOnly, account.status, writesOf(p.effects), values]) };
}

/** Facts outside the field comparison that a reviewer's decision also rests on. */
const standing = (account, contacts) => [
  account.status, account.lifetime_revenue > 0, account.outstanding_ar > 0,
  contacts.filter(c => c.account_id === account.account_id && c.is_active !== false).length,
];
const comparison = (seen, link, because, context) => ({ link, because, fields: seen.fields, standing: standing(seen.account, context.contacts) });
const sentence = list => list.join(', ').replace(/^./, c => c.toUpperCase());

const linkReason = seen => [`${sentence(seen.supports)}.`];
function candidateReason(seen, { contested }) {
  if (contested.has(seen.account.account_id)) return [`${sentence(seen.supports)}, but it matches more than one website listing equally well.`];
  if (seen.linkable) return [`${sentence(seen.supports)}, but its name differs and more than one record claims this listing.`];
  if (seen.address) return ['Shares the street address, but its name, phone and administrator contact do not tie it to this listing.'];
  if (seen.phone || seen.administrator) return [`${sentence(seen.supports)}, but the name and address do not both match.`];
  return ['Similar name in the same city, but the street address differs and nothing else confirms it.'];
}

/** One line per record: what agrees, what conflicts, what is missing. */
function summaryLine(seen) {
  const pick = (...statuses) => seen.fields.filter(f => statuses.includes(f.status)).map(f => f.label.toLowerCase());
  const agree = pick('agree', 'wording', 'partial');
  const differ = pick('differ');
  const none = pick('blank', 'none');
  return `${short(seen.account)}: agrees on ${agree.join(', ') || 'nothing'}; differs on ${differ.join(', ') || 'nothing'}${none.length ? `; no evidence for ${none.join(', ')}` : ''}.`;
}

const OPEN = ['differ', 'wording', 'blank', 'partial'];
const differences = seen => seen.fields.filter(f => OPEN.includes(f.status));
const says = f => `${f.label}: CRM ${f.crm ? `"${f.crm}"` : 'blank'}, website "${f.web}".`;

/**
 * People who are only on a duplicate, not on the record that is kept. Someone already on the kept record, active or not,
 * is not repeated, and the published administrator is handled by the administrator item.
 */
function leftBehind(kept, retired, listing, contacts) {
  const seen = new Set([N.name(listing.administrator), ...contacts.filter(c => c.account_id === kept.account_id).map(c => N.name(c.name))]);
  return retired.flatMap(from => contacts.filter(c => c.account_id === from.account_id && c.is_active !== false).map(person => ({ person, from })))
    .filter(({ person }) => !seen.has(N.name(person.name)) && seen.add(N.name(person.name)));
}

/** Raised only after the duplicate is settled: adding people earlier would change the evidence that decision rests on. */
const contactItems = (kept, retired, listing, contacts) => leftBehind(kept, retired, listing, contacts).map(({ person, from }) => {
  const fields = Object.fromEntries(['name', 'title', 'email', 'phone'].filter(k => person[k]).map(k => [k, person[k]]));
  // The website names someone else for this role, so do not carry it over.
  if (fields.title === 'Administrator' && listing.administrator) delete fields.title;
  return fieldItem({
    type: 'contact', strength: 'review', listing: listing.slug, title: listing.name,
    why: `${person.name}${person.title ? ` (${person.title})` : ''} is a contact only on ${short(from)}, which was retired as a duplicate.`,
    change: `Add ${person.name} to the record that is kept`,
    evidence: [['warn', 'Check that this person still works at the facility before approving.']],
    effects: { default: { ops: [addContact(kept.account_id, fields, short(kept))], keeps: `The contact on ${short(from)} stays as it is.` } },
  }, kept, `contact|${person.contact_id ?? N.name(person.name)}`, fields);
});

/**
 * Every difference on the one record linked to a listing, each as its own item.
 * `kept` lists differences left alone on purpose, with the reason. They need no decision.
 */
function linkedItems(listing, seen, context) {
  const { operatorId, contacts } = context;
  const { account } = seen;
  const get = key => seen.fields.find(f => f.key === key);
  const moved = !seen.address;
  const items = [];
  const add = (field, values, p) => items.push(fieldItem({
    listing: listing.slug, title: listing.name, ...p,
    evidence: [['ok', `Linked because: ${seen.supports.join(', ')}.`], ...(p.evidence ?? [])],
    compare: { [account.account_id]: comparison(seen, 'linked', linkReason(seen), context) },
  }, account, field, values));
  const write = (fields, text, keeps, appendNote) => ({ default: { ops: [{ ...patch(account.account_id, fields, text), ...(appendNote ? { appendNote } : {}) }], keeps } });

  if (account.parent_id !== operatorId) {
    const effect = parentEffect(account, listing, operatorId);
    const { preserve } = effect.check;
    add('parent', [account.parent_id ?? '', operatorId], {
      type: account.parent_id ? 'parent' : 'noparent',
      why: account.parent_id ? `Linked to this listing, but the CRM files it under ${parentLabel(account)}.` : 'Linked to this listing, but has no parent company.',
      change: preserve ? 'Create a new record under Bellhaven and link the old one to it' : `Set parent to ${OPERATOR}`,
      evidence: preserve ? [['warn', 'Revenue history and an unpaid balance: the old record must be preserved.']] : [],
      effects: { default: effect },
    });
    if (preserve) {
      const kept = differences(seen).filter(f => f.key !== 'parent')
        .map(f => `${says(f)} Kept on ${short(account)}, which is preserved for its billing history. ${f.key === 'care' && careTypes(listing).length > 1 ? `The new account starts with ${careTypes(listing)[0]} only.` : 'The new account gets the published value.'}`);
      return { items, kept, preserve };
    }
  }

  const name = get('name');
  if (['differ', 'wording', 'blank'].includes(name.status)) {
    const wording = name.status === 'wording';
    add('name', [name.crm.trim(), name.web.trim()], {
      type: wording ? 'wording' : 'name',
      why: wording ? 'The same name, written differently from the website.' : 'The website uses a different name.',
      change: `Rename to "${listing.name}"`,
      effects: write({ name: listing.name }, `Update ${short(account)}: name "${account.name}" becomes "${listing.name}".`, 'Nothing else on the record changes.'),
    });
  }

  const kept = [];
  if (moved) {
    // Confirmed by phone or contact at a different address. It may be a mailing box, so record the street, do not replace it.
    const line = `Website street address: ${listing.street}, ${listing.city}, ${listing.state} ${listing.zip}. Billing address left unchanged.`;
    if (!hasNote(account, line)) {
      add('street', [N.street(account.billing_street), N.street(listing.street), listing.city, listing.zip], {
        type: 'address', why: 'Same facility by name and contact details, but the CRM address differs.',
        change: 'Add a note with the website address; keep the billing address',
        effects: { default: { ops: [addNote(account.account_id, line, `On ${short(account)}, add a note with the website street address.`)], keeps: `The billing address "${account.billing_street}" is not overwritten.` } },
      });
    }
    kept.push(...['street', 'city', 'zip'].map(get).filter(f => OPEN.includes(f.status)).map(f => `${says(f)} Kept: the CRM address may be a billing address.`));
  } else {
    for (const [key, column] of [['city', 'billing_city'], ['zip', 'billing_zip']]) {
      const f = get(key);
      if (!OPEN.includes(f.status)) continue;
      add(key, [N.place(f.crm), N.place(f.web)], {
        type: 'address', why: `Same street, but the ${key === 'zip' ? 'ZIP code' : 'city'} ${f.crm ? 'differs' : 'is blank'}.`, change: `Change ${f.label} to ${f.web}`,
        effects: write({ [column]: f.web }, `Update ${short(account)}: ${f.label} ${f.crm || '(blank)'} becomes ${f.web}.`, 'The street is not changed.'),
      });
    }
  }

  const phone = get('phone');
  if (OPEN.includes(phone.status)) {
    const old = phone.crm ? `Previous phone ${phone.crm}, replaced by the number on the Bellhaven website.` : '';
    add('phone', [digits(phone.crm), digits(phone.web)], {
      type: 'phone', why: phone.crm ? 'The website publishes a different public phone number.' : 'The website publishes a phone number and the CRM has none.',
      change: `${phone.crm ? 'Replace the phone with' : 'Add phone'} ${phone.web}`,
      effects: write({ phone: phone.web }, `Update ${short(account)}: phone ${phone.crm || '(blank)'} becomes ${phone.web}${old ? ', and add a note with the old number' : ''}.`, "Contacts' own phone numbers are not touched.", old),
    });
  }

  const people = contacts.filter(c => c.account_id === account.account_id);
  const administrator = get('administrator');
  if (OPEN.includes(administrator.status)) {
    // Someone already on the record under another title, or switched off, is updated rather than added twice.
    const known = people.find(c => N.name(c.name) === N.name(listing.administrator));
    const op = known
      ? { method: 'PATCH', resource: 'contacts', contact: known.contact_id, account: account.account_id, fields: { title: 'Administrator', is_active: true },
        text: `On ${short(account)}, make the existing contact ${known.name} the active Administrator.` }
      : administratorFor(listing, account.account_id, short(account))[0];
    // Sorted, because the CRM may return the same people in another order.
    add('administrator', [administrators(account, contacts).map(N.name).sort(), N.name(administrator.web)], {
      type: 'administrator', why: administrator.crm ? 'The website names a different administrator.' : 'The website names an administrator and the CRM has none.',
      change: `Add ${listing.administrator} as Administrator`,
      effects: { default: { ops: [op], keeps: administrator.crm ? `${administrator.crm} stays as a contact. Whether they have left is asked separately afterwards.` : 'Other contacts are not changed.' } },
    });
  } else if (administrator.status === 'agree') {
    for (const c of people.filter(x => x.title === 'Administrator' && x.is_active !== false && N.name(x.name) !== N.name(listing.administrator))) {
      add(`previous|${c.contact_id ?? N.name(c.name)}`, [N.name(c.name), N.name(listing.administrator)], {
        type: 'previous', strength: 'review', why: `${c.name} is still an active Administrator, but the website names ${listing.administrator}.`,
        change: `Mark ${c.name} as no longer active`,
        evidence: [['warn', 'The website shows who holds the role, not whether this person has left. Approve only once someone confirms it.']],
        effects: { default: { ops: [{ method: 'PATCH', resource: 'contacts', contact: c.contact_id, account: account.account_id, fields: { is_active: false }, text: `On ${short(account)}, set the contact ${c.name} to inactive.` }], keeps: 'The contact and its history stay on the record.' } },
      });
    }
  }

  const care = get('care');
  if (OPEN.includes(care.status)) {
    const published = [...new Set(careTypes(listing))];
    const values = [care.crm, ...published];
    if (published.length === 1 && CRM_CARE.has(published[0])) {
      add('care', values, {
        type: 'care', why: 'The website publishes a different care offering.', change: `Set care type to ${published[0]}`,
        effects: write({ care_type: published[0] }, `Update ${short(account)}: care type ${care.crm || '(blank)'} becomes ${published[0]}.`, 'Nothing else on the record changes.'),
      });
    } else {
      add('care', values, {
        type: 'care', strength: 'review', reviewOnly: true, why: `The website publishes ${published.join(' and ')}; the CRM holds ${care.crm ? `only ${care.crm}` : 'nothing'}.`,
        change: published.length > 1 ? 'No change proposed. The CRM field holds one care type' : 'No change proposed. The CRM has no matching care type',
        effects: { default: { ops: [], keeps: published.length === 1 ? 'Decide which CRM care type fits the website wording.' : 'Find out whether care_type means the main service only. If it does, keep the CRM value. If it can hold more than one, it needs the others added.' } },
      });
    }
  }
  return { items, kept };
}

/** Evidence is not enough for any change: show it, and let the reviewer record why it stays unresolved. */
function reviewOnly(listing, candidates, linked, context) {
  const shared = candidates.filter(c => c.address).length > 1;
  const unlinked = candidates.filter(c => !linked.includes(c));
  const type = shared ? 'dup' : 'multi';
  const why = linked.length
    ? `${unlinked.length} other record${unlinked.length > 1 ? 's share' : ' shares'} this community's address or details, without enough evidence that it is the same facility.`
    : candidates.some(c => context.contested.has(c.account.account_id)) ? 'A CRM record matches more than one website listing, so it cannot be tied to just this one.'
    : candidates.length > 1 ? `${candidates.length} records could be this community, and none is tied to it by more than one piece of evidence.`
      : candidates[0].address ? 'One record shares the address, but nothing else ties it to this listing.'
        : 'A record looks similar, but the evidence does not show it is this facility.';
  const settle = `Confirm outside the CRM whether ${unlinked.map(c => `"${c.account.name}"`).join(' and ')} ${unlinked.length > 1 ? 'are' : 'is'} the same facility as "${listing.name}", for example by calling the website's number.`;
  return finding({
    type, strength: 'review', reviewOnly: true, listing: listing.slug, accountIds: candidates.map(c => c.account.account_id), title: listing.name,
    why, change: 'No change proposed. Review and record why it is unresolved',
    evidence: [
      ...candidates.map(c => [linked.includes(c) ? 'ok' : 'warn', summaryLine(c)]),
      ['bad', linked.length ? 'A shared address does not show that two records are the same facility, so none is marked Inactive.'
        : 'No record is linked, so no record is renamed, re-parented or marked Inactive, and none is created.'],
    ],
    compare: Object.fromEntries(candidates.map(c => [c.account.account_id,
      linked.includes(c) ? comparison(c, 'linked', linkReason(c), context) : comparison(c, 'candidate', candidateReason(c, context), context)])),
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
  return finding({
    type: 'dup', strength: 'strong', listing: listing.slug, accountIds: group.map(a => a.account_id), title: listing.name,
    why: `${group.length} records are each linked to this listing on their own evidence.`,
    change: 'Keep one record; mark the others as its duplicates and Inactive',
    evidence: [
      ...linked.map(c => ['ok', `${short(c.account)}: ${c.supports.join(', ')}.`]),
      suggested ? ['ok', `Suggested survivor: ${short(suggested)}, which has the most supporting evidence.`] : ['warn', 'The records are equally supported, so you choose the survivor.'],
    ],
    compare: Object.fromEntries(linked.map(c => [c.account.account_id, comparison(c, 'linked', linkReason(c), context)])),
    separate: linked.flatMap(c => differences(c).map(f => `${short(c.account)} ${says(f)}${suggested && c.account !== suggested ? ' Left alone if this record is retired.' : ' Raised as its own item once the duplicate is applied.'}`)).concat(
      suggested ? leftBehind(suggested, group.filter(a => a !== suggested), listing, contacts).map(({ person, from }) => `${person.name} is a contact only on ${short(from)}. Raised as its own item once the duplicate is applied.`) : []),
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
  return finding({
    type: 'create', strength: 'strong', listing: listing.slug, accountIds: [], title: listing.name,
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

const sameBuilding = (a, b) => a.billing_state === b.billing_state && N.street(a.billing_street) === N.street(b.billing_street)
  && (N.place(a.billing_city) === N.place(b.billing_city) || (N.zip(a.billing_zip) !== '' && N.zip(a.billing_zip) === N.zip(b.billing_zip)));

function notListed(account, listings, open) {
  // Another operator's record at the same address is the best clue to who runs the facility now.
  const neighbours = N.street(account.billing_street) ? open.filter(a => a !== account && sameBuilding(a, account)) : [];
  const noted = hasNote(account, NOT_LISTED_NOTE);
  return finding({
    type: 'offsite', strength: 'review', reviewOnly: noted, listing: null, accountIds: [account.account_id], related: neighbours.map(a => a.account_id), title: account.name,
    why: `Filed under Bellhaven, but the website does not list it.${neighbours.length ? ' Another CRM record has the same address.' : ''}`,
    change: noted ? 'No change proposed. The "verify ownership" note is on the record; ownership is still open' : 'Add a "verify ownership" note; parent stays as is',
    evidence: [
      ['warn', `All ${listings.length} website communities searched by address, name, phone and administrator: no match.`],
      ['ok', 'The website was read completely, so this is not a partial-read gap.'],
      ['warn', 'A missing listing does not say who owns the facility now.'],
      ...neighbours.map(a => ['warn', `Same address: ${short(a)}, filed under ${parentLabel(a, 'no parent')}. The facility may have changed operator. Review both records together.`]),
      ...(account.outstanding_ar > 0 ? [['warn', `Unpaid balance of ${money(account.outstanding_ar)}.`]] : []),
    ],
    effects: { default: {
      ops: noted ? [] : [addNote(account.account_id, NOT_LISTED_NOTE, `On ${short(account)}, add the note "${NOT_LISTED_NOTE}"`)],
      keeps: `Parent and status stay the same. No new owner is assumed.${neighbours.map(a => ` If a change of operator is confirmed, link this record to ${short(a)} with chow_current_account instead of creating another account.`).join('')}`,
    } },
  }, [...[account.name, account.billing_street, account.billing_city, account.billing_state].map(N.name), ...neighbours.map(a => a.account_id).sort()]);
}

function findOperator(accounts) {
  const found = accounts.filter(a => a.name === `${OPERATOR} ${PARENT_SUFFIX}`);
  if (found.length !== 1) throw new Error(`Expected one "${OPERATOR}" parent account, found ${found.length}`);
  return found[0].account_id;
}

/** True when the CRM now holds what an approved item asked for. Only a later read can show this. */
function wasApplied(p, choice, { accounts, contacts }) {
  const ops = p.effects?.[p.choices ? choice : 'default']?.ops ?? [];
  if (!ops.length) return false;
  const isNew = op => op.method === 'POST' && op.resource !== 'contacts';
  const wanted = ops.find(isNew)?.fields;
  const created = wanted && accounts.find(a => !isSuperseded(a) && a.name === wanted.name && a.parent_id === wanted.parent_id
    && N.street(a.billing_street) === N.street(wanted.billing_street) && N.place(a.billing_city) === N.place(wanted.billing_city));
  if (wanted && !created) return false;
  const id = value => (value === '<new>' ? created?.account_id : value);
  const holds = (record, fields) => Boolean(record) && Object.entries(fields).every(([key, value]) => (key === 'phone'
    ? digits(record[key]) === digits(value) : String(record[key] ?? '') === String(id(value) ?? '')));
  return ops.every(op => {
    if (isNew(op)) return holds(created, op.fields);
    if (op.resource === 'contacts') {
      return op.method === 'POST' ? contacts.some(c => c.account_id === id(op.account) && holds(c, op.fields)) : holds(contacts.find(c => c.contact_id === op.contact), op.fields);
    }
    const record = accounts.find(a => a.account_id === op.account);
    return holds(record, op.fields) && (!op.appendNote || hasNote(record, op.appendNote));
  });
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
      listing: listing.slug, level, because: level === 'yes' ? linkReason(seen) : candidateReason(seen, context), fields: seen.fields,
    });
  };

  const matches = listings.map(listing => {
    const candidates = candidatesFor(listing, open, claimed, context);
    const qualifying = candidates.filter(c => c.linkable);
    return { listing, candidates, qualified: qualifying.length === 1 ? qualifying : qualifying.filter(c => c.name) };
  });
  // One record cannot be two communities, so a record that qualifies for both is linked to neither.
  const claims = matches.flatMap(m => m.qualified.map(c => c.account.account_id));
  context.contested = new Set(claims.filter((id, n) => claims.indexOf(id) !== n));

  const communities = matches.map(({ listing, candidates, qualified }) => {
    let linked = qualified.filter(c => !context.contested.has(c.account.account_id));
    // A group with no Active record has no safe survivor.
    if (linked.length >= 2 && linked.every(c => c.account.status === 'Inactive')) linked = [];
    const found = [];
    let kept = [];
    if (!candidates.length) {
      found.push(missingRecord(listing, facilities, context));
    } else if (linked.length >= 2) {
      found.push(duplicateProposal(listing, linked, context));
    } else if (linked.length === 1) {
      const { account } = linked[0];
      const result = linkedItems(listing, linked[0], context);
      kept = result.kept;
      // Duplicates of this record, or of the older record it replaced after an ownership change.
      const ids = [account, ...facilities.filter(a => a.chow_current_account === account.account_id)].map(a => a.account_id);
      const retired = facilities.filter(a => ids.includes(a.duplicate_of_account));
      found.push(...result.items);
      if (result.preserve) kept.push(...leftBehind(account, retired, listing, contacts).map(({ person, from }) => `${person.name} is a contact only on ${short(from)}. Raised once the new account exists, so they are not added to the preserved record.`));
      else found.push(...contactItems(account, retired, listing, contacts));
    }
    const corrections = found.length > 0;
    // Candidates that did not earn a link are shown for review, never acted on.
    if (candidates.length > linked.length) found.push(reviewOnly(listing, candidates, linked, context));
    proposals.push(...found);

    for (const c of candidates) remember(c, listing, linked.includes(c) ? 'yes' : 'possible');

    const status = !candidates.length ? 'missing'
      : !linked.length ? 'review'
        : corrections ? 'change'
          : candidates.length > linked.length ? 'duplicate' : 'matched';
    return { ...listing, status, kept, candidates: candidates.map(c => c.account.account_id), linked: linked.map(c => c.account.account_id) };
  });

  for (const account of open) {
    if (account.parent_id === operatorId && account.status !== 'Inactive' && !links.has(account.account_id)) {
      const result = notListed(account, listings, open);
      if (result.effects.default.ops.length || result.related.length) proposals.push(result);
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

module.exports = { analyse, wasApplied, nameKey, compareFields, OPERATOR, NOT_LISTED_NOTE };
