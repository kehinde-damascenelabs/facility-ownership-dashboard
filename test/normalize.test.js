import test from 'node:test';
import assert from 'node:assert/strict';
import { normStreet, normName, normPhone, normPerson, isPoBox, distinctivePhrase } from '../src/match/normalize.js';
import { signals, linkStrength, describeBasis } from '../src/match/link.js';

test('street spellings that mean the same thing compare equal', () => {
  assert.equal(normStreet('12 Quarry Road West'), normStreet('12 Quarry Rd W'));
  assert.equal(normStreet('34 Northwest Juniper Avenue'), normStreet('34 NW Juniper Ave'));
  assert.equal(normStreet('56 Old Mill Pk'), normStreet('56 Old Mill Pike'));
  assert.equal(normStreet('78 St Agnes Dr'), normStreet('78 St. Agnes Drive'));
  assert.notEqual(normStreet('80 Union Green Dr'), normStreet('12 Commerce Pkwy'));
});

test('name variants compare equal, different names do not', () => {
  assert.equal(normName('Bellhaven Rehab and Nursing of Grove City'), normName('Bellhaven Rehabilitation & Nursing of Grove City'));
  assert.equal(normName('Bellhaven Health Care Center of Ashland'), normName('Bellhaven Healthcare Centre of Ashland'));
  assert.equal(normName('Arbors at Bellhaven Dayton'), normName('The Arbors at Bellhaven - Dayton'));
  assert.notEqual(normName('Harborview Shores of Erie'), normName('Bellhaven Shores of Erie'));
});

test('phones, people and PO boxes', () => {
  assert.equal(normPhone('(555) 010-0001'), normPhone('+1 555.010.0001'));
  assert.equal(normPerson('  Ada   Clean '), normPerson('ada clean'));
  assert.ok(isPoBox('PO Box 99'));
  assert.ok(isPoBox('P.O. Box 9'));
  assert.ok(!isPoBox('12 Boxwood Rd'));
  assert.equal(distinctivePhrase('Bellhaven at Union Square', ['bellhaven']), 'union square');
});

test('identity rule: the address plus one more, or the name in the same city plus one more, is a link; anything less is a question', () => {
  const listing = { name: 'Bellhaven of Port Clinton', street: '40 Heron Point Dr', city: 'Port Clinton', state: 'OH', zip: '44004', phone: '(555) 010-0004', administrator: 'Pat Same' };
  const at = (name, street, phone) => ({ name, billing_street: street, billing_city: 'Port Clinton', billing_state: 'OH', billing_zip: '44004', phone });
  assert.equal(linkStrength(signals(listing, at('Harborview Nursing & Rehab of Port Clinton', '40 Heron Point Drive', '(555) 030-0004'))), 'candidate');
  assert.equal(linkStrength(signals(listing, at('Bellhaven of Port Clinton', '40 Heron Point Dr', '(555) 030-0004'))), 'linked', 'name and address');
  assert.equal(linkStrength(signals(listing, at('Old Name', '40 Heron Point Dr', '(555) 010-0004'))), 'linked', 'address and phone');
  assert.equal(linkStrength(signals(listing, at('Old Name', '40 Heron Point Dr', ''), [{ name: 'Pat Same' }])), 'linked', 'address and administrator');
  assert.equal(linkStrength(signals(listing, at('Bellhaven of Port Clinton', 'PO Box 1', '(555) 010-0004'))), 'linked', 'name in the same city and phone');
  assert.equal(linkStrength(signals(listing, at('Bellhaven of Port Clinton', 'PO Box 1', '(555) 030-0004'))), 'candidate', 'the same name in the same city is a question, not a link and not nothing');
  assert.equal(linkStrength(signals(listing, at('Old Name', '9 Other Way', '(555) 010-0004'))), 'candidate', 'the published phone alone is a question');
  assert.equal(linkStrength(signals(listing, at('Old Name', '9 Other Way', ''), [{ name: 'Pat Same' }])), 'candidate', 'the published administrator in the same city is a question');
  assert.equal(linkStrength(signals(listing, at('Old Name', '9 Other Way', '(555) 030-0004'))), null, 'nothing in common');
  // Two kinds of evidence are not always a link: without the address or the name in this city, it stays a question.
  assert.equal(linkStrength(signals(listing, at('Old Name', '9 Other Way', '(555) 010-0004'), [{ name: 'Pat Same' }])), 'candidate', 'phone and administrator, at another address under another name');
  assert.equal(linkStrength(signals(listing, { ...at('Bellhaven of Port Clinton', '9 Other Way', '(555) 010-0004'), billing_city: 'Toledo' })), 'candidate', 'name and phone, in another city');
  // Nothing to compare is not a match.
  assert.equal(linkStrength(signals({ ...listing, phone: 'Coming soon' }, at('Old Name', '9 Other Way', ''))), null, 'no digits on either side is not "the same phone"');
  assert.equal(linkStrength(signals({ ...listing, administrator: '—' }, at('Old Name', '9 Other Way', ''), [{ name: '' }])), null, 'no name on either side is not "the same person"');
  assert.equal(linkStrength(signals(listing, { ...at('Bellhaven of Port Clinton', '40 Heron Point Dr', ''), billing_state: 'CO', billing_city: 'Denver', billing_zip: '80000' })), null, 'same name in another state');
  assert.equal(linkStrength(signals(listing, { ...at('Old Name', '9 Other Way', ''), billing_state: 'CO', billing_city: 'Denver' }, [{ name: 'Pat Same' }])), null, 'a person of the same name in another city');
});

test('the reason for a link says when the name only matches after spelling is set aside', () => {
  const s = { name: true, address: true, phone: false, administrator: false };
  assert.equal(describeBasis(s), 'Name and street address match the website');
  assert.equal(describeBasis(s, { nameWritten: true }), 'Name (written differently) and street address match the website');
  assert.equal(describeBasis({ address: true }), 'Street address matches the website');
});
