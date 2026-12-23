'use strict';

// Normalised forms are used only for comparison. Original values are always kept for review.

const STREET_WORDS = {
  street: 'st', avenue: 'ave', av: 'ave', road: 'rd', drive: 'dr', boulevard: 'blvd', lane: 'ln',
  court: 'ct', parkway: 'pkwy', highway: 'hwy', place: 'pl', circle: 'cir', terrace: 'ter', square: 'sq',
  pk: 'pike', trail: 'trl', north: 'n', south: 's', east: 'e', west: 'w', northwest: 'nw',
  northeast: 'ne', southwest: 'sw', southeast: 'se', saint: 'st', point: 'pt',
};

// Words that do not tell one facility apart from another.
const GENERIC_NAME_WORDS = new Set(['bellhaven', 'the', 'of', 'at', 'and', 'senior', 'living', 'community', 'center',
  'centre', 'care', 'assisted', 'memory', 'support', 'rehab', 'rehabilitation', 'nursing', 'healthcare',
  'health', 'skilled', 'facility', 'short', 'term', 'llc', 'inc']);

const words = value => String(value ?? '')
  .toLowerCase()
  .replace(/&/g, ' and ')
  .replace(/['’.]/g, '')
  .replace(/[^a-z0-9]+/g, ' ')
  .trim()
  .split(' ')
  .filter(Boolean);

function street(value) {
  // A suite or unit number does not identify a different building.
  const withoutUnit = String(value ?? '').replace(/(,?\s+(suite|ste|unit)\b\.?|,?\s*#)\s*[\w-]+\s*$/i, '');
  return words(withoutUnit).map(w => STREET_WORDS[w] ?? w).join(' ');
}

const streetNumber = value => (street(value).match(/^\d+/) ?? [''])[0];
const streetName = value => street(value).replace(/^\d+\s*/, '');
const name = value => words(value).join(' ');
const coreName = value => words(value).filter(w => !GENERIC_NAME_WORDS.has(w));
const zip = value => (String(value ?? '').match(/\d{5}/) ?? [''])[0];
const place = value => words(value).join(' ');

/** Share of distinctive words two names have in common, from 0 to 1. */
function nameSimilarity(a, b) {
  const left = new Set(coreName(a));
  const right = new Set(coreName(b));
  if (!left.size || !right.size) return name(a) === name(b) ? 1 : 0;
  const shared = [...left].filter(w => right.has(w)).length;
  return shared / new Set([...left, ...right]).size;
}

module.exports = { street, streetNumber, streetName, name, coreName, nameSimilarity, zip, place };
