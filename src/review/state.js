// Joins the computed review items with the reviewer's saved decisions.
//
// A decision belongs to an item only while the item's fingerprint (its
// evidence and its proposed change) is the one that was decided on. If either
// changes materially the item comes back as open and the old decision is shown
// as history. That one rule is what makes daily reruns quiet but not blind.
import { evaluate } from '../match/findings.js';
import { auditCrm } from '../match/audit.js';
import { operatorScopes } from './scopes.js';
import { describeChange } from './changes.js';
import { imagine } from './imagine.js';

const latestByKey = (decisions) => {
  const map = new Map();
  for (const d of decisions) map.set(d.item_key, d);
  return map;
};

// What a decision on a match question said about the record. The choice that was
// made says it. Decisions from before choices were saved were either an approval,
// for "same facility", or a rejection, for "different facility".
const rulingOf = (d) => {
  const choice = d.apply_detail?.submission?.choice;
  if (choice === 'same' || choice === 'different') return choice;
  return { approve: 'same', reject: 'different' }[d.decision] ?? null;
};

const brief = (d) => ({ id: d.id, decision: d.decision, reason: d.reason, decidedAt: d.decided_at, applyStatus: d.apply_status, steps: d.apply_detail?.steps ?? [], error: d.apply_detail?.error ?? null, stale: !!d.apply_detail?.stale, choice: d.apply_detail?.submission?.choice ?? null });

// A ruling on who a record is ("same facility" / "different facility") holds
// for as long as the listing, the record and the published location are the
// same, even after the record's parent has been corrected. It is also tied to
// the evidence it was given on, in one direction each:
//   "same facility"       stands while none of the evidence it rested on is gone
//   "different facility"  stands while no new evidence points to the record
// An approved recommendation of "different facility" also needs the evidence to
// still support it, and "same facility" is asked again once it starts to say otherwise.
// Rulings from before the tool made recommendations say nothing about that, and stand.
// "Unresolved" is not a ruling: it is tied to the exact evidence it was given on.
const EVIDENCE = ['address', 'name', 'phone', 'administrator'];
const rulingHolds = (item, d) => {
  if (item.kind !== 'possible_match' || !rulingOf(d)) return false;
  if (!item.identityFingerprint || d.item?.identityFingerprint !== item.identityFingerprint) return false;
  const then = d.item.identityEvidence;
  const now = item.identityEvidence;
  if (!then || !now) return false;
  return rulingOf(d) === 'same'
    ? EVIDENCE.every((k) => !then[k] || now[k]) && !(now.against && then.against === false)
    : EVIDENCE.every((k) => !now[k] || then[k]) && (now.against || !then.against);
};

export function statusFor(item, decision, target) {
  if (item.stance === 'wait') return { status: 'waiting', decision: null, previous: null, reopened: null };
  if (!decision) return { status: 'open', decision: null, previous: null, reopened: null };
  // A decision made against one CRM (the simulator, say) never counts for another.
  if (target && decision.target !== target) {
    return { status: 'open', decision: null, previous: brief(decision), reopened: `This was decided against the ${decision.target} CRM. It does not carry over; decide it again here.` };
  }
  if (decision.fingerprint !== item.fingerprint && !rulingHolds(item, decision)) {
    const halfDone = decision.decision === 'approve' && decision.apply_status === 'failed';
    return {
      status: 'open', decision: null, previous: brief(decision),
      reopened: halfDone
        ? 'An earlier approval of this item did not complete, and what is left to do has changed. What is proposed now needs its own approval.'
        : 'The evidence or the proposed change is different from what was decided before, so it needs a fresh decision.',
    };
  }
  // Whatever was chosen, it was never carried out, so it does not stand.
  if (decision.apply_status === 'not_attempted') return { status: 'open', decision: null, previous: brief(decision), reopened: `This was chosen in an earlier submission and not attempted. ${decision.apply_detail?.error ?? ''} It still needs a choice.` };
  if (decision.decision === 'reject') return { status: 'rejected', decision: brief(decision), previous: null, reopened: null };
  if (decision.decision === 'unresolved') return { status: 'unresolved', decision: brief(decision), previous: null, reopened: null };
  switch (decision.apply_status) {
    case 'local': return { status: 'approved', decision: brief(decision), previous: null, reopened: null };
    case 'failed': return { status: 'apply_failed', decision: brief(decision), previous: null, reopened: null };
    case 'not_needed': return { status: 'open', decision: null, previous: brief(decision), reopened: 'An earlier step of the same submission had already settled this, but the difference is back.' };
    case 'not_sent': return { status: 'open', decision: null, previous: brief(decision), reopened: 'This was approved while writes were switched off, so nothing was sent. It is never sent later: approve it again to send it.' };
    // Applied, yet the difference is back: the CRM no longer has the change.
    default: return { status: 'open', decision: null, previous: brief(decision), reopened: 'This was applied before, but the CRM shows the earlier value again.' };
  }
}

// pending: answers the reviewer has given on screen and not submitted. They
// shape what is worked out here and are never saved, which is what makes a
// preview read-only.
//   identity  Map of "listing|account" to 'same', 'different' or 'unresolved'
//   keep      Map of listing to the account to keep, or null for no choice
//   after     an item to treat as already carried out (see imagine.js)
// memo: an object shared by calls on the same snapshot, so the part that does
// not depend on any answer is worked out once.
export function buildState({ operator, snapshot, decisions, target, pending = {}, memo = {} }) {
  if (!snapshot) return { hasSnapshot: false, items: [], ruledOut: [], audit: [], listings: [], accounts: [], comparisons: {}, counts: emptyCounts(), history: decisions.map((d) => historyRow(d, target)).reverse() };
  // Decisions made against this CRM come first. One made against another CRM
  // is only shown as history on an item that has no decision here.
  const latest = latestByKey(decisions.filter((d) => !target || d.target === target));
  for (const [key, d] of latestByKey(decisions)) if (!latest.has(key)) latest.set(key, d);
  // Imagined changes are worked on in a copy and share the first pass per change.
  const { after = null } = pending;
  if (after) {
    memo.after ??= new Map();
    const change = JSON.stringify([after.listingId, after.action]);
    if (!memo.after.has(change)) memo.after.set(change, { snapshot: imagine(snapshot, after) });
    memo = memo.after.get(change);
    snapshot = memo.snapshot;
  }
  const input = { operator, listings: snapshot.listings, accounts: snapshot.accounts, contacts: snapshot.contacts, siteContext: snapshot.siteContext };

  // First pass without reviewer rulings, to learn which rulings still apply.
  // It also rules out the clear mismatches. A saved answer comes before that: one
  // that still holds is used, and a record that was called the same facility, or left
  // unresolved, goes back to the reviewer instead of being settled over their answer.
  const base = (memo.base ??= evaluate(input));
  const identity = new Map();
  const clear = new Set(base.ruledOut);
  for (const item of [...base.items, ...clear]) {
    if (item.kind !== 'possible_match') continue;
    const d = latest.get(item.key);
    if (!d || (target && d.target !== target)) continue;
    const ruling = rulingOf(d);
    const pair = `${item.listingId}|${item.accountId}`;
    if (ruling && (d.fingerprint === item.fingerprint || rulingHolds(item, d))) identity.set(pair, { ruling, reason: d.reason, at: d.decided_at });
    else if (clear.has(item) && ruling !== 'different') identity.set(pair, { ruling: 'unresolved' });
  }
  for (const [pair, answer] of pending.identity ?? []) {
    identity.set(pair, { ruling: answer, reason: '', at: null });
  }
  // The record a reviewer chose to keep is remembered, so a choice that did not
  // complete is still the one offered. The latest submission on it counts.
  const keep = new Map();
  for (const d of decisions) {
    const submission = d.apply_detail?.submission;
    if (d.item.kind !== 'duplicate' || !submission || (target && d.target !== target)) continue;
    if (submission.keep) keep.set(d.item.listingId, submission.keep); else keep.delete(d.item.listingId);
  }
  for (const [listingId, accountId] of pending.keep ?? []) keep.set(listingId, accountId);
  const evaluation = identity.size || keep.size ? evaluate({ ...input, identity, keep }) : base;

  const names = new Map(snapshot.accounts.map((a) => [a.account_id, a.name.replace(/\s*\(Parent Account\)\s*$/, '')]));
  const nameOf = (id) => names.get(id) ?? id;

  // The facility a finding is reviewed under. A finding about a record that was
  // ruled out for a listing stays with that listing, so answering "different
  // facility" never moves work to another row.
  const homes = new Map();
  for (const { kind, listingId, accountId } of [...base.items, ...base.ruledOut, ...decisions.map((d) => d.item)]) {
    if (kind === 'possible_match' && !homes.has(`account:${accountId}`)) homes.set(`account:${accountId}`, listingId);
  }
  const listed = new Map(snapshot.listings.map((l) => [l.id, l]));
  const reviewOf = (item) => {
    const home = listed.get(homes.get(item.facilityKey));
    return home ? { reviewKey: home.id, reviewName: home.name, reviewPlace: `${home.city}, ${home.state}` }
      : { reviewKey: item.facilityKey, reviewName: item.facilityName, reviewPlace: item.facilityPlace };
  };

  const items = evaluation.items.map((item) => ({ ...item, ...statusFor(item, latest.get(item.key), target), ...reviewOf(item), change: describeChange(item, { nameOf }) }));
  const currentKeys = new Set(items.map((i) => i.key));
  const perFacility = new Map();
  for (const item of items) {
    const f = perFacility.get(item.reviewKey) ?? { open: 0, unresolved: 0, waiting: 0, total: 0 };
    f.total += 1;
    if (['open', 'apply_failed'].includes(item.status)) f.open += 1;
    if (item.status === 'unresolved') f.unresolved += 1;
    if (item.status === 'waiting') f.waiting += 1;
    perFacility.set(item.reviewKey, f);
  }
  const facilityState = (key) => {
    const f = perFacility.get(key) ?? perFacility.get(homes.get(key));
    if (!f) return 'no_items';
    if (f.open) return 'needs_decision';
    if (f.unresolved) return 'unresolved';
    if (f.waiting) return 'waiting';
    return 'reconciled';
  };

  // CRM data quality findings are kept apart from the items: they have no action
  // and take no decision, so nothing that submits a review can reach them.
  const facilityIds = new Set(evaluation.accounts.map((a) => a.account_id));
  const parents = snapshot.accounts.filter((a) => !facilityIds.has(a.account_id));
  const { operators, scopesOf } = operatorScopes({ operator, operatorParentId: evaluation.operatorParentId, accounts: evaluation.accounts, parents });
  const accountOf = new Map(evaluation.accounts.map((a) => [a.account_id, a]));
  const audit = auditCrm({ accounts: evaluation.accounts, contacts: snapshot.contacts, items: evaluation.items }).map((f) => {
    const a = accountOf.get(f.accountIds[0]);
    const key = a.facilityKey ?? a.listingId ?? `account:${a.account_id}`;
    const row = items.find((i) => i.reviewKey === key || i.facilityKey === key);
    return {
      ...f, scopes: [...new Set(f.accountIds.flatMap((id) => scopesOf(accountOf.get(id))))],
      ...(row ? { reviewKey: row.reviewKey, reviewName: row.reviewName, reviewPlace: row.reviewPlace }
        : reviewOf({ facilityKey: key, facilityName: listed.get(key)?.name ?? a.name, facilityPlace: listed.has(key) ? `${listed.get(key).city}, ${listed.get(key).state}` : `${a.billing_city}, ${a.billing_state}` })),
    };
  });

  return {
    hasSnapshot: true,
    operators,
    audit,
    snapshotAt: snapshot.takenAt,
    siteChecks: snapshot.siteChecks,
    items,
    // Matching results to show beside a facility. They are not items: there is no
    // decision to make about them, and none is counted or saved.
    ruledOut: evaluation.ruledOut.map((r) => ({ ...r, ...reviewOf(r) })),
    listings: evaluation.listings.map((l) => ({ ...l, review: facilityState(l.id) })),
    accounts: evaluation.accounts.map((a) => ({ ...a, scopes: scopesOf(a), review: facilityState(a.facilityKey ?? a.listingId ?? `account:${a.account_id}`) })),
    comparisons: evaluation.comparisons,
    counts: countItems(items, evaluation, perFacility, facilityState),
    // Decisions whose item no longer exists are kept as history, for example a
    // difference that disappeared because the approved change is now in the CRM.
    // "standing" is the latest decision on its item against this CRM. The Approved and
    // Rejected views are built from these, so an applied change stays visible there.
    history: decisions.map((d) => ({ ...historyRow(d, target, nameOf), ...reviewOf(d.item), current: latest.get(d.item_key) === d && currentKeys.has(d.item_key), standing: latest.get(d.item_key) === d && (!target || d.target === target) })).reverse(),
  };
}

const historyRow = (d, target, nameOf) => ({
  ...brief(d), key: d.item_key, target: d.target, kind: d.item.kind, facilityName: d.item.facilityName, title: d.item.title,
  crmValue: d.item.crmValue, siteValue: d.item.siteValue, effect: d.item.effect, valueLabels: d.item.valueLabels,
  // As they stood when the decision was made, not as they are now.
  accountName: d.item.accountName ?? null, basis: d.item.basis ?? null, evidence: d.item.evidence ?? [],
  facilityKey: d.item.facilityKey, facilityPlace: d.item.facilityPlace, stance: d.item.stance, match: d.item.match ?? null,
  // The account the decision belongs to. One that created an account belongs to
  // the account it created.
  accountId: d.item.accountId ?? d.apply_detail?.account ?? d.apply_detail?.created?.find((c) => c.type === 'account')?.id ?? null,
  here: !target || d.target === target,
  // Set when the decision was one of several sent together: which submission,
  // what was chosen, and what that submission left open.
  submission: d.apply_detail?.submission ?? null,
  ...describeChange(d.item, { created: d.apply_detail?.created, nameOf }),
});

const emptyCounts = () => ({ items: 0, open: 0, ready: 0, judgment: 0, keep: 0, waiting: 0, unresolved: 0, approved: 0, rejected: 0, failed: 0, facilities: 0, reconciled: 0 });

function countItems(items, evaluation, perFacility, facilityState) {
  const c = emptyCounts();
  c.items = items.length;
  for (const i of items) {
    if (i.status === 'open') { c.open += 1; if (['change', 'different'].includes(i.stance)) c.ready += 1; else if (i.stance === 'keep') c.keep += 1; else c.judgment += 1; }
    if (i.status === 'apply_failed') { c.open += 1; c.failed += 1; }
    if (i.status === 'waiting') c.waiting += 1;
    if (i.status === 'unresolved') c.unresolved += 1;
    if (i.status === 'approved') c.approved += 1;
    if (i.status === 'rejected') c.rejected += 1;
  }
  c.facilities = perFacility.size;
  c.reconciled = [...perFacility.keys()].filter((k) => facilityState(k) === 'reconciled').length;
  const linked = evaluation.accounts.filter((a) => a.link === 'linked');
  c.listings = evaluation.listings.length;
  c.listingsLinked = evaluation.listings.filter((l) => l.link === 'linked').length;
  c.listingsUnconfirmed = evaluation.listings.filter((l) => l.link === 'unconfirmed').length;
  c.listingsMissing = evaluation.listings.filter((l) => l.link === 'missing').length;
  c.listingsAllAgree = evaluation.listings.filter((l) => l.link === 'linked' && l.differences === 0).length;
  c.facilityAccounts = evaluation.accounts.length;
  c.parentAccounts = evaluation.parentAccounts;
  c.accountsLinked = linked.length;
  c.accountsUnderOperator = evaluation.accounts.filter((a) => a.underOperator).length;
  c.accountsNotListed = evaluation.accounts.filter((a) => a.link === 'not_listed').length;
  c.accountsUnconfirmed = evaluation.accounts.filter((a) => a.link === 'unconfirmed').length;
  c.accountsUnverified = evaluation.accounts.filter((a) => a.link === 'unverified').length;
  return c;
}
