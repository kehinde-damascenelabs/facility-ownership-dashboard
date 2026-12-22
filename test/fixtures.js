'use strict';
// Invented data only. Nothing here comes from the real website or CRM.

const OPERATOR_ID = 'acc-operator-00001';
const OTHER_PARENT_ID = 'acc-otherco-00002';

const operator = () => account({
  account_id: OPERATOR_ID, name: 'Bellhaven Senior Living (Parent Account)', parent_id: null, parent_name: null,
  billing_street: '', billing_city: '', billing_state: '', billing_zip: '',
});

/** A CRM facility that is a clean match for listing() unless overridden. */
function account(overrides = {}) {
  return {
    account_id: 'acc-fern-10001',
    name: 'Bellhaven of Fernhollow',
    parent_id: OPERATOR_ID,
    parent_name: 'Bellhaven Senior Living (Parent Account)',
    billing_street: '100 Maple Street',
    billing_city: 'Fernhollow',
    billing_state: 'OH',
    billing_zip: '40001',
    care_type: 'Assisted Living',
    status: 'Active',
    lifetime_revenue: 0,
    outstanding_ar: 0,
    phone: '(555) 010-1000',
    note: '',
    duplicate_of_account: null,
    chow_current_account: null,
    ...overrides,
  };
}

const elsewhere = { parent_id: OTHER_PARENT_ID, parent_name: 'Orchard Test Group (Parent Account)' };

function listing(overrides = {}) {
  return {
    slug: 'fernhollow',
    name: 'Bellhaven of Fernhollow',
    street: '100 Maple Street',
    city: 'Fernhollow',
    state: 'OH',
    zip: '40001',
    care: ['Assisted Living'],
    administrator: 'Pat Example',
    phone: '555-010-1000',
    ...overrides,
  };
}

/** Fake source for runCheck. Each part may be replaced, for example with one that throws. */
function fakeSource({ listings = [listing()], accounts = [operator(), account()], contacts = [] } = {}) {
  return { listings: async () => listings, accounts: async () => accounts, contacts: async () => contacts };
}

/* ---------- invented website ---------- */

const links = slugs => slugs.map(s => `<a href="/communities/${s}">${s}</a>`).join('');

const directoryPage = (slugs, { page = 1, pages = 1, listed = slugs.length } = {}) =>
  `<main>${links(slugs)}<p>Page ${page} / ${pages}</p><p>${listed} communities listed</p></main>`;

const communityPage = ({
  name = 'Bellhaven of Fernhollow', street = '100 Maple Street', cityLine = 'Fernhollow, OH 40001',
  care = ['Assisted Living'], administrator = 'Pat Example', phone = '555-010-1000',
} = {}) => `<main><h1>${name}</h1><dl>
  <dt>Address</dt>
  <dd>${street}<br />${cityLine}</dd>
  <dt>Care Offerings</dt><dd>${care.map(c => `<span class="tag">${c}</span>`).join(' ')}</dd>
  ${administrator ? `<dt>Administrator</dt><dd>${administrator}</dd>` : ''}
  ${phone ? `<dt>Phone</dt><dd>${phone}</dd>` : ''}
</dl></main>`;

module.exports = {
  OPERATOR_ID, OTHER_PARENT_ID, operator, account, elsewhere, listing, fakeSource, links, directoryPage, communityPage,
};
