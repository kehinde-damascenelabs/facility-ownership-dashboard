'use strict';
const { get } = require('./http');

// Read-only CRM access. There is deliberately no way to create or update here.
const PAGE_SIZE = 200;

function crmReader({ crmBase, crmToken }, fetchText = url => get(url, { headers: { Authorization: `Bearer ${crmToken}` } })) {
  async function listAll(resource, idField) {
    const rows = [];
    for (let page = 1; ; page++) {
      const body = JSON.parse(await fetchText(`${crmBase}/${resource}?page=${page}&page_size=${PAGE_SIZE}`));
      if (!Array.isArray(body.data) || !Number.isInteger(body.total)) throw new Error(`Unexpected ${resource} response from the CRM`);
      rows.push(...body.data);
      if (rows.length >= body.total) {
        // Overlapping pages would reach the total while some records are still missing.
        if (rows.length !== body.total || new Set(rows.map(r => r[idField])).size !== rows.length) {
          throw new Error(`CRM returned repeated ${resource}, so the list cannot be trusted`);
        }
        return rows;
      }
      if (!body.data.length) throw new Error(`CRM returned ${rows.length} of ${body.total} ${resource}`);
    }
  }
  return { accounts: () => listAll('accounts', 'account_id'), contacts: () => listAll('contacts', 'contact_id') };
}

module.exports = { crmReader };
