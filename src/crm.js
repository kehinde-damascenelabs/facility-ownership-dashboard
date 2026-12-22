'use strict';
const { get } = require('./http');

// Read-only CRM access. There is deliberately no way to create or update here.
const PAGE_SIZE = 200;

function crmReader({ crmBase, crmToken }, fetchText = url => get(url, { headers: { Authorization: `Bearer ${crmToken}` } })) {
  async function listAll(resource) {
    const rows = [];
    for (let page = 1; ; page++) {
      const body = JSON.parse(await fetchText(`${crmBase}/${resource}?page=${page}&page_size=${PAGE_SIZE}`));
      if (!Array.isArray(body.data) || !Number.isInteger(body.total)) throw new Error(`Unexpected ${resource} response from the CRM`);
      rows.push(...body.data);
      if (rows.length >= body.total) return rows;
      if (!body.data.length) throw new Error(`CRM returned ${rows.length} of ${body.total} ${resource}`);
    }
  }
  return { accounts: () => listAll('accounts'), contacts: () => listAll('contacts') };
}

module.exports = { crmReader };
