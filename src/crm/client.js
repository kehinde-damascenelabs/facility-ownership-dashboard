// The only code that talks to a CRM, simulated or live. Reads and writes use
// the same client, so what is proven against the simulator is the code that
// would run against the real API.
//
// The write guard lives here: unless allowWrites is true, POST and PATCH are
// refused before any network call is made.
import { request, HttpError } from '../http.js';

export class WriteBlockedError extends Error {}

const PAGE_SIZE = 100;

export function createCrmClient({ baseUrl, token, allowWrites = false, label = 'CRM', fetchImpl = fetch, timeoutMs = 15000 }) {
  if (!baseUrl) throw new Error(`${label}: no API address is configured.`);
  const root = baseUrl.replace(/\/+$/, '');

  async function call(method, path, body) {
    if (method !== 'GET' && !allowWrites) {
      throw new WriteBlockedError(`${method} ${path} was not sent: writes to the ${label} are not enabled.`);
    }
    // secrets: the token is blanked out of any error text before it can reach a log, the database or the screen.
    const { text } = await request(root + path, { method, body, headers: { Authorization: `Bearer ${token}` }, fetchImpl, timeoutMs, secrets: [token] });
    try {
      return JSON.parse(text);
    } catch {
      throw new Error(`${label} returned something that is not JSON for ${method} ${path}.`);
    }
  }

  // Reads every page and refuses to return a partial list.
  async function listAll(resource, idField, params = {}) {
    const rows = [];
    for (let page = 1; ; page += 1) {
      const body = await call('GET', `/${resource}?${new URLSearchParams({ ...params, page, page_size: PAGE_SIZE })}`);
      if (!Array.isArray(body?.data) || typeof body.total !== 'number') throw new Error(`${label}: unexpected answer when listing ${resource}.`);
      rows.push(...body.data);
      if (rows.length >= body.total || body.data.length === 0) {
        if (rows.length !== body.total) throw new Error(`${label}: read ${rows.length} of ${body.total} ${resource}; the list is incomplete.`);
        break;
      }
      if (page > 500) throw new Error(`${label}: too many pages when listing ${resource}.`);
    }
    if (new Set(rows.map((r) => r[idField])).size !== rows.length) throw new Error(`${label}: the ${resource} list changed while it was being read.`);
    return rows;
  }

  const orNull = async (promise) => {
    try {
      return await promise;
    } catch (error) {
      if (error instanceof HttpError && error.status === 404) return null;
      throw error;
    }
  };

  return {
    label,
    allowWrites,
    me: () => call('GET', '/me'),
    listAccounts: (params) => listAll('accounts', 'account_id', params),
    listContacts: (params) => listAll('contacts', 'contact_id', params),
    getAccount: (id) => orNull(call('GET', `/accounts/${encodeURIComponent(id)}`)),
    getContact: (id) => orNull(call('GET', `/contacts/${encodeURIComponent(id)}`)),
    createAccount: (fields) => call('POST', '/accounts', fields),
    updateAccount: (id, fields) => call('PATCH', `/accounts/${encodeURIComponent(id)}`, fields),
    createContact: (fields) => call('POST', '/contacts', fields),
    updateContact: (id, fields) => call('PATCH', `/contacts/${encodeURIComponent(id)}`, fields),
  };
}
