// Text clean-up used before two values are compared. Nothing here decides
// whether records match; it only stops "Rd" vs "Road" from looking different.

const STREET_WORDS = {
  street: 'st', avenue: 'ave', road: 'rd', drive: 'dr', lane: 'ln', boulevard: 'blvd',
  pike: 'pk', court: 'ct', place: 'pl', parkway: 'pkwy', highway: 'hwy', circle: 'cir',
  trail: 'trl', terrace: 'ter',
  north: 'n', south: 's', east: 'e', west: 'w',
  northeast: 'ne', northwest: 'nw', southeast: 'se', southwest: 'sw',
};

const NAME_WORDS = { rehab: 'rehabilitation', centre: 'center', ctr: 'center', healthcare: 'health care' };
const NAME_FILLER = new Set(['the', 'of', 'at', 'and']);

const words = (text) => String(text ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);

export const normStreet = (street) => words(street).map((w) => STREET_WORDS[w] ?? w).join(' ');

export const isPoBox = (street) => /^\s*p\.?\s*o\.?\s*box\b/i.test(String(street ?? ''));

export const normName = (name) =>
  words(name).map((w) => NAME_WORDS[w] ?? w).join(' ').split(' ').filter((w) => !NAME_FILLER.has(w)).join(' ');

// The part of a community's name that is not the operator's brand,
// for example "union square" in "Bellhaven at Union Square".
export const distinctivePhrase = (name, brandWords = []) =>
  normName(name).split(' ').filter((w) => !brandWords.includes(w)).join(' ');

export const normPhone = (phone) => String(phone ?? '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');

export const normPerson = (name) => String(name ?? '').toLowerCase().replace(/[^a-z ]+/g, ' ').replace(/\s+/g, ' ').trim();

export const sameText = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();
