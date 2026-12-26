// One facility, one review, one submission.
//
// A reviewer answers the questions about a facility together: is this record
// the same facility, which of two records is kept, and what happens to each
// field. preview() shows what an answer would open up, without saving anything.
// plan() checks a submission as a whole before any of it is carried out, and
// puts its steps in order. Each step is then saved as its own decision, exactly
// as if it had been made alone, so it has its own result and its own history.
import { UserError } from '../errors.js';
import { newAccountId } from './imagine.js';

export const ANSWERS = ['same', 'different', 'unresolved'];
const DECISION_FOR = { same: 'approve', different: 'reject', unresolved: 'unresolved', update: 'approve', keep: 'reject' };

// The order the steps are carried out in. The parent comes first because it is
// the change the billing rule can stop. A duplicate comes after the corrections
// to the record that is kept, because it relies on them. The administrator comes
// after that, so a contact moved off a duplicate is found and not added again.
// A step that relies on another one always comes right after it.
const ORDER = ['possible_match', 'parent', 'create_account', 'status', 'name', 'address', 'phone', 'care', 'duplicate', 'contact_move', 'administrator', 'possible_successor', 'not_listed'];

// The decision a choice is saved as. Agreeing with a recommendation is an approval,
// also when what is agreed on is to keep a value or to rule a record out. Going
// against a recommended "different facility" declines it. The choice is saved as well.
const decisionFor = ({ item, choice }) => {
  if (choice === 'keep' && item.stance === 'keep') return 'approve';
  if (item.stance === 'different' && choice !== 'unresolved') return choice === 'different' ? 'approve' : 'reject';
  return DECISION_FOR[choice];
};

const isObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
const undecided = (item) => ['open', 'apply_failed'].includes(item.status);
const creates = (item) => ['create_account', 'chow'].includes(item.action.type);
const pairOf = (item) => `${item.listingId}|${item.accountId}`;

// administrator|new:<listing> waits under administrator|new|<listing>.
const savedKey = (item) => item.key.replace(newAccountId(item.listingId), `new|${item.listingId}`);

// state(pending) works out the review with unsaved answers applied, and now is
// the review without any. Neither saves anything.
// keep is the account to keep where there are duplicates, 'both' to leave them as
// they are, or null when that was not answered.
function resolve(state, now, facility, { answers = {}, keep = null }) {
  const mine = now.items.filter((i) => i.reviewKey === facility);
  if (!mine.length) throw new UserError(404, 'There is nothing to review for that facility any more. Refresh the page.');
  if (!isObject(answers)) throw new UserError(400, 'The answers could not be read.');

  const matches = new Map(mine.filter((i) => i.kind === 'possible_match').map((i) => [i.accountId, i]));
  const identity = new Map();
  for (const [accountId, answer] of Object.entries(answers)) {
    const item = matches.get(accountId);
    if (!item) throw new UserError(409, 'One of the match questions is no longer there. Refresh the page and look again.');
    if (!ANSWERS.includes(answer)) throw new UserError(400, 'Unknown answer to a match question.');
    if (answer === 'same' && item.action.type === 'none') throw new UserError(400, `${item.accountName} already stands for another community, so it cannot be confirmed for this one.`);
    identity.set(pairOf(item), answer);
  }

  // Which record to keep, as the evidence alone would have it.
  const open = state({ identity, keep: new Map([[facility, null]]) });
  const options = open.comparisons[facility]?.keepOptions ?? [];
  const duplicates = open.items.filter((i) => i.kind === 'duplicate' && i.listingId === facility);
  const recommended = duplicates.length && duplicates.every((i) => i.stance === 'change') ? options[0] : null;
  if (keep !== null && (options.length < 2 || !(keep === 'both' || options.includes(keep)))) throw new UserError(409, 'The record you chose to keep is not one of the choices any more. Refresh the page and look again.');

  const pending = { identity, ...(keep !== null ? { keep: new Map([[facility, keep === 'both' ? null : keep]]) } : {}) };
  const then = identity.size || keep !== null ? state(pending) : now;
  // Confirming a record here is refused when it is already confirmed for another listing.
  const taken = [...matches.values()].find((i) => answers[i.accountId] === 'same' && then.items.find((x) => x.key === i.key)?.action.type === 'none') ?? null;
  // now    can be chosen by itself
  // with   can be chosen together with the step named in `after`, and is carried
  //        out only once that step is confirmed in the CRM
  // later  waits on something that is not part of this review
  const present = then.items.filter((i) => i.reviewKey === facility);
  const known = new Map(present.map((i) => [i.key, i]));
  const reliedOn = new Set(present.filter((i) => i.status === 'waiting').map((i) => i.blockedBy));
  const followers = new Map();
  for (const first of present) {
    if (first.status === 'waiting' || !(creates(first) || first.kind === 'duplicate' || reliedOn.has(first.key))) continue;
    for (const i of state({ ...pending, after: first }).items) {
      const was = known.get(savedKey(i));
      if (i.reviewKey !== facility || i.status === 'waiting' || followers.has(i.key) || (was && was.status !== 'waiting')) continue;
      if (was && was.blockedBy !== first.key) continue;
      followers.set(i.key, { ...i, when: 'with', after: first.key });
    }
  }
  // Creating an account brings its administrator with it. That is one choice and two
  // writes, so the contact is a step of its own with its own result, but it is not offered.
  const brings = new Map();
  for (const [key, i] of followers) {
    if (i.action.type !== 'create_contact' || known.get(i.after).action.type !== 'create_account') continue;
    brings.set(i.after, i);
    followers.delete(key);
  }
  const replaced = new Set([...followers.values()].map(savedKey));
  const items = present.filter((i) => !replaced.has(i.key)).map((i) => ({ ...i, when: i.status === 'waiting' ? 'later' : 'now', ...(brings.has(i.key) ? { brings: brings.get(i.key) } : {}) }));
  for (const i of followers.values()) items.splice(items.findIndex((x) => x.key === i.after) + 1, 0, i);
  // The administrator of the record to keep may be the contact that is moved to it.
  for (const i of items) {
    if (i.action.type !== 'create_contact') continue;
    const move = items.find((m) => m.action.type === 'move_contact' && m.action.toAccountId === i.action.accountId && m.crmValue.startsWith(`${i.action.contact.name} (`));
    if (move) i.metBy = move.key;
  }
  return { matches, taken, items, comparison: then.comparisons[facility] ?? null, keep: { options: options.length > 1 ? options : [], recommended } };
}

const refuseTaken = ({ taken }) => {
  if (taken) throw new UserError(409, `${taken.accountName} is already confirmed for another community, so it cannot be confirmed for this one as well.`);
};

export function preview(state, input) {
  if (!isObject(input) || typeof input.facility !== 'string') throw new UserError(400, 'A preview needs a facility.');
  const answers = input.answers ?? {};
  const now = state();
  // Everything about the facility is settled: its evidence and history can still be read.
  const settled = !Object.keys(answers).length && !now.items.some((i) => i.reviewKey === input.facility) && now.history.some((d) => d.reviewKey === input.facility);
  if (settled) return { facility: input.facility, items: [], comparison: now.comparisons[input.facility] ?? null, keep: { options: [], recommended: null }, whatIf: {}, order: ORDER };
  const seen = resolve(state, now, input.facility, { answers, keep: input.keep ?? null });
  refuseTaken(seen);

  // What each match question would open up, whichever way it is answered.
  const whatIf = {};
  for (const [accountId, item] of seen.matches) {
    const { [accountId]: _own, ...rest } = answers;
    const without = new Set(resolve(state, now, input.facility, { answers: { ...rest, [accountId]: 'unresolved' } }).items.map((i) => i.key));
    const answered = (answer) => resolve(state, now, input.facility, { answers: { ...rest, [accountId]: answer } });
    const opened = ({ items }) => items
      .filter((i) => !without.has(i.key))
      .map(({ key, kind, title, accountId: on, accountName, crmValue, siteValue, when, brings }) => ({ key, kind, title, accountId: on, accountName, crmValue, siteValue, when, ...(brings ? { brings: { siteValue: brings.siteValue } } : {}) }));
    const same = item.action.type === 'none' ? null : answered('same');
    whatIf[accountId] = { same: !same || same.taken ? null : opened(same), different: opened(answered('different')) };
  }
  const { items, comparison, keep } = seen;
  return { facility: input.facility, items, comparison, keep, whatIf, order: ORDER };
}

// Checks a submission against the review as it is now and returns its steps.
// Anything wrong refuses the whole submission before a single step is taken.
export function plan(state, input) {
  if (!isObject(input) || typeof input.facility !== 'string' || !Array.isArray(input.answers ?? []) || !Array.isArray(input.choices ?? [])) {
    throw new UserError(400, 'A submission needs a facility and the choices made for it.');
  }
  const { facility } = input;
  const answered = input.keep ?? null;
  const keep = answered === 'both' ? null : answered;
  const given = input.answers ?? [];
  const picked = input.choices ?? [];
  const note = String(input.note ?? '').trim().slice(0, 2000);
  if (!given.every((a) => isObject(a) && typeof a.accountId === 'string') || !picked.every((c) => isObject(c) && typeof c.key === 'string')) throw new UserError(400, 'The choices could not be read.');
  if (!given.length && !picked.length) throw new UserError(400, 'Nothing was chosen, so there is nothing to submit.');
  if (new Set(given.map((a) => a.accountId)).size !== given.length || new Set(picked.map((c) => c.key)).size !== picked.length) throw new UserError(400, 'The same question was answered twice.');

  const seen = resolve(state, state(), facility, { answers: Object.fromEntries(given.map((a) => [a.accountId, a.answer])), keep: answered });
  refuseTaken(seen);
  const changed = () => new UserError(409, 'The evidence for one of these choices changed since it was shown. Nothing was submitted. Look again and repeat it.');

  const steps = [];
  for (const { accountId, fingerprint, answer } of given) {
    const item = seen.matches.get(accountId);
    if (item.fingerprint !== fingerprint) throw changed();
    steps.push({ item, choice: answer });
  }
  const byKey = new Map(seen.items.map((i) => [i.key, i]));
  for (const { key, fingerprint, choice } of picked) {
    const item = byKey.get(key);
    if (!item || item.fingerprint !== fingerprint) throw changed();
    if (item.kind === 'possible_match') throw new UserError(400, 'A match question is answered with same, different or unresolved.');
    if (item.when === 'later') throw new UserError(400, `"${item.title}" depends on another step and is submitted after it.`);
    if (item.when === 'with' && !picked.some((p) => p.key === item.after && p.choice === 'update')) {
      throw new UserError(400, `"${item.title}" relies on "${byKey.get(item.after).change.summary}". Choose that change as well, or leave both for later.`);
    }
    if (!['update', 'keep', 'unresolved'].includes(choice)) throw new UserError(400, 'Unknown choice.');
    if (choice === 'update' && item.action.type === 'none') throw new UserError(400, `"${item.title}" has no change to make.`);
    if (choice === 'unresolved' && item.stance !== 'none') throw new UserError(400, `"${item.title}" is updated, kept, or left for later.`);
    steps.push({ item, choice });
    if (choice === 'update' && item.brings) steps.push({ item: item.brings, choice });
  }

  // Marking a duplicate always follows from an explicit choice of the record to keep.
  const updates = steps.filter((s) => s.choice === 'update');
  const duplicates = seen.items.filter((i) => i.kind === 'duplicate');
  const marked = updates.filter((s) => s.item.kind === 'duplicate');
  if (marked.length && keep === null) throw new UserError(400, 'Choose which record to keep before marking the other as a duplicate.');
  if (keep !== null && marked.length !== duplicates.length) throw new UserError(400, 'Choosing the record to keep marks the others as its duplicates. Submit those together.');
  // Flagging an account and linking it to a new operator answer one question two ways.
  if (updates.some((a) => a.item.kind === 'not_listed' && updates.some((b) => b.item.kind === 'possible_successor' && b.item.accountId === a.item.accountId))) {
    throw new UserError(400, 'Choose "Needs further investigation" for this account or link it to the other record, not both.');
  }

  const overrides = (s) => (s.choice === 'keep' && s.item.stance === 'change')
    || (s.choice === 'same' && s.item.stance === 'different')
    || (s.item.kind === 'duplicate' && s.choice === 'update' && !!seen.keep.recommended && seen.keep.recommended !== keep);
  if (!note && steps.some((s) => s.choice === 'unresolved')) throw new UserError(400, 'Add a note that says why this is left unresolved.');
  if (!note && steps.some(overrides)) throw new UserError(400, 'Add a note that says why you are going against a recommendation.');

  const place = (s) => ORDER.indexOf(s.item.kind);
  const sorted = steps
    .map((s) => ({ ...s, decision: decisionFor(s) }))
    .sort((a, b) => place(a) - place(b) || a.item.key.localeCompare(b.item.key));
  const ordered = sorted.filter((s) => !s.item.after).flatMap((s) => [s, ...sorted.filter((f) => f.item.after === s.item.key)]);
  const chosen = new Set(steps.map((s) => s.item.key));
  const sent = new Set(updates.map((s) => s.item.key));
  const left = seen.items.filter((i) => undecided(i) && !chosen.has(i.key) && (!i.after || sent.has(i.after)))
    .map(unsent).map((i) => ({ key: i.key, title: i.title, accountId: i.accountId, accountName: i.accountName }));
  return { facility, name: seen.items[0]?.reviewName ?? '', keep, answered, note, steps: ordered, left };
}

// A follower was reviewed on an imagined copy. Once the step it relies on is in
// the CRM, this finds the same question in the review as it really is now.
// Returns { item } to carry out, { item, gone: true } when nothing is left to do,
// or { item, blocked } when it is no longer what was approved.
export function realise({ item }, account, now) {
  const real = (value) => (account ? JSON.parse(JSON.stringify(value).replaceAll(newAccountId(item.listingId), account)) : value);
  const expected = real(item);
  const found = now.items.find((i) => i.key === expected.key);
  if (!found) return { item: expected, gone: true };
  const told = (i) => JSON.stringify([i.action, i.crmValue, i.siteValue, i.stance]);
  if (told(found) !== told(expected)) return { item: expected, blocked: 'What it would change is different now that the step before it is done. Look at it again.' };
  return { item: found };
}

// A follower whose account was never created is saved under the key it waits
// under, so the stand-in ID is never written down.
export function unsent(item) {
  const id = newAccountId(item.listingId);
  if (!JSON.stringify(item).includes(`${id}"`)) return item;
  const clean = JSON.parse(JSON.stringify(item).replaceAll(`"${id}"`, 'null'));
  return { ...clean, key: savedKey(item), accountName: null };
}

// Why a step must not be attempted after what has already happened, or null.
// done holds the earlier steps of the submission with their results. Steps that
// do not rely on a failed one carry on.
export function blockedBy(step, done) {
  const first = step.item.after && done.find((d) => d.item.key === step.item.after);
  if (first && first.status !== 'applied') {
    const why = { failed: 'that change did not complete', not_attempted: 'that was not attempted' }[first.status] ?? 'nothing was sent for that';
    return `It relies on "${first.item.change.summary}"${first.item.accountName ? ` on ${first.item.accountName}` : ''}, and ${why}.`;
  }
  if (step.decision !== 'approve' || step.item.action.type === 'none') return null;
  const failed = done.filter((d) => ['failed', 'not_attempted'].includes(d.status));
  const billing = failed.find((d) => d.billing && [step.item.accountId, step.item.action.toAccountId].includes(d.item.accountId));
  if (billing) return `The billing rule stopped the parent change on ${billing.item.accountName}, so that account has to be kept as it is.`;
  // Two accounts kept for billing at one facility lead to the same new account. When
  // it is not certain how the first attempt to make it ended, there is no second one.
  if (creates(step.item)) {
    const first = failed.find((d) => creates(d.item) && (d.created?.length || !d.stale));
    if (first) return `The new account for this facility was already attempted in "${first.item.change.summary}" on ${first.item.accountName ?? first.item.facilityName}, and that did not complete. A second account was not created.`;
  }
  if (step.item.kind === 'duplicate') {
    const kept = step.item.action.set.duplicate_of_account;
    const first = failed.find((d) => d.item.accountId === kept && ['parent', 'status'].includes(d.item.kind));
    if (first) return `It relies on "${first.item.title}" on ${first.item.accountName}, the record to keep, and that change did not complete.`;
  }
  return null;
}
