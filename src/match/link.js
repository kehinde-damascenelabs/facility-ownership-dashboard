// Identity: is this CRM account the same facility as this website listing?
//
// The rule is deliberately small so it can be read out loud:
//   LINKED    street address matches AND (name OR phone OR administrator matches)
//   LINKED    name matches in the same city AND (phone OR administrator matches)
//   CANDIDATE exactly one kind of evidence: the street address, the name in the
//             same city, the phone, or the administrator in the same city
//
// A candidate is a question for the reviewer. It never justifies a change by
// itself, and while it is open no new account is proposed for the listing. The
// account's current parent is not used as evidence, because the parent is the
// thing under review.
import { normStreet, normName, normPhone, normPerson, sameText } from './normalize.js';

// Two values match only when there is something to compare. "Coming soon" in
// the phone field has no digits, and must not match a record with no phone.
const both = (a, b) => !!a && a === b;

export function signals(listing, account, contacts = []) {
  const sameState = sameText(listing.state, account.billing_state);
  const sameCity = sameState && sameText(listing.city, account.billing_city);
  const street = both(normStreet(listing.street), normStreet(account.billing_street));
  const person = normPerson(listing.administrator);
  return {
    address: street && sameState && (sameCity || both(listing.zip, account.billing_zip)),
    name: both(normName(listing.name), normName(account.name)),
    phone: both(normPhone(listing.phone), normPhone(account.phone)),
    administrator: !!person && contacts.some((c) => normPerson(c.name) === person),
    sameCity,
  };
}

export function linkStrength(s) {
  if (s.address && (s.name || s.phone || s.administrator)) return 'linked';
  if (s.name && s.sameCity && (s.phone || s.administrator)) return 'linked';
  if (s.address || (s.name && s.sameCity) || s.phone || (s.administrator && s.sameCity)) return 'candidate';
  return null;
}

// How many independent kinds of evidence tie the record to the listing.
export const evidenceCount = (s) => ['name', 'address', 'phone', 'administrator'].filter((k) => s[k]).length;

// Plain-English statement of what matches, shown beside every proposal.
// nameWritten: the names are the same once spelling variants are set aside.
export function describeBasis(s, { nameWritten = false } = {}) {
  const parts = [];
  if (s.name) parts.push(nameWritten ? 'name (written differently)' : 'name');
  if (s.address) parts.push('street address');
  if (s.phone) parts.push('phone');
  if (s.administrator) parts.push('administrator');
  if (!parts.length) return '';
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0];
  return `${list[0].toUpperCase()}${list.slice(1)} ${parts.length > 1 ? 'match' : 'matches'} the website`;
}
