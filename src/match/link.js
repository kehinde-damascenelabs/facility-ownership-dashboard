// Identity: is this CRM account the same facility as this website listing?
//
// The rule is deliberately small so it can be read out loud:
//   LINKED    street address matches AND (name OR phone OR administrator matches)
//   LINKED    name matches in the same city AND (phone OR administrator matches)
//   CANDIDATE street address matches and nothing else does
//
// A candidate is a question for the reviewer. It never justifies a change by
// itself. The account's current parent is not used as evidence, because the
// parent is the thing under review.
import { normStreet, normName, normPhone, normPerson, sameText } from './normalize.js';

export function signals(listing, account, contacts = []) {
  const sameState = sameText(listing.state, account.billing_state);
  const sameCity = sameState && sameText(listing.city, account.billing_city);
  const street = !!listing.street && normStreet(listing.street) === normStreet(account.billing_street);
  return {
    address: street && sameState && (sameCity || listing.zip === account.billing_zip),
    name: normName(listing.name) === normName(account.name),
    phone: !!listing.phone && normPhone(listing.phone) === normPhone(account.phone),
    administrator: !!listing.administrator
      && contacts.some((c) => normPerson(c.name) === normPerson(listing.administrator)),
    sameCity,
  };
}

export function linkStrength(s) {
  if (s.address && (s.name || s.phone || s.administrator)) return 'linked';
  if (s.name && s.sameCity && (s.phone || s.administrator)) return 'linked';
  if (s.address) return 'candidate';
  return null;
}

// Plain-English statement of why a record is linked, shown beside every proposal.
export function describeBasis(s) {
  const parts = [];
  if (s.name) parts.push('name');
  if (s.address) parts.push('street address');
  if (s.phone) parts.push('phone');
  if (s.administrator) parts.push('administrator');
  if (!parts.length) return '';
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0];
  return `${list[0].toUpperCase()}${list.slice(1)} ${parts.length > 1 ? 'match' : 'matches'} the website`;
}
