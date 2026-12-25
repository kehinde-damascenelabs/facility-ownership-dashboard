// Decides one item through a facility submission, the way the page does it, and
// returns what was saved for it. approve, reject and unresolved are the words
// the decision log uses.
import { find } from './world.js';

let made = 0;
// reviews is the app itself, or the object that can switch to a rehearsal.
export async function decide(reviews, key, decision = 'approve', note = '') {
  const state = reviews.getState();
  const review = state.review?.id;
  const item = find(state, key);
  const facility = item.reviewKey;
  const id = `one-item-${made += 1}`;
  if (item.kind === 'possible_match') {
    // Approving a recommended "different facility" is agreeing that it is one.
    const [agree, decline] = item.stance === 'different' ? ['different', 'same'] : ['same', 'different'];
    const answer = { approve: agree, reject: decline, unresolved: 'unresolved' }[decision];
    await reviews.submitReview({ id, review, facility, note, answers: [{ accountId: item.accountId, answer, fingerprint: item.fingerprint }] });
  } else {
    // Marking a duplicate means saying which record is kept.
    const keep = item.kind === 'duplicate' && decision === 'approve' ? item.action.set.duplicate_of_account : null;
    const { fingerprint } = (await reviews.previewReview({ review, facility, keep })).items.find((i) => i.key === key);
    const choice = decision === 'unresolved' ? 'unresolved' : decision === 'approve' && item.action.type !== 'none' ? 'update' : 'keep';
    await reviews.submitReview({ id, review, facility, keep, note, choices: [{ key, choice, fingerprint }] });
  }
  // Creating an account also saves what came of its administrator. This is the item's own result.
  const saved = reviews.getState().history.find((d) => d.submission?.id === id && d.kind === item.kind);
  const { created = [] } = reviews.store?.decisions('bellhaven').find((d) => d.id === saved.id).apply_detail ?? {};
  return { apply: { status: saved.applyStatus, steps: saved.steps, error: saved.error, stale: saved.stale, created } };
}
