// Invented data for the tests. The community names follow the case study so the
// tests read like the cases they cover; every address, phone number, person and
// record ID here is made up. No test uses the network.
import { OPERATORS } from '../../src/operators.js';
import { CrmSimulator } from '../../src/crm/simulator.js';
import { createCrmClient } from '../../src/crm/client.js';

export const operator = OPERATORS.bellhaven;
const NURSING = 'Short-Term Rehabilitation & Nursing';

const listing = (id, name, street, city, state, zip, care, administrator, phone) => ({ id, name, street, city, state, zip, care, administrator, phone });
const account = (account_id, name, parent_id, street, city, state, zip, care_type, phone, extra = {}) => ({
  account_id, name, parent_id, parent_name: '', billing_street: street, billing_city: city, billing_state: state, billing_zip: zip,
  care_type, status: 'Active', phone, lifetime_revenue: 0, outstanding_ar: 0, chow_current_account: '', duplicate_of_account: '',
  note: '', created_by_candidate: false, updated_at: '2026-01-01 00:00:00Z', ...extra,
});
const contact = (contact_id, account_id, name, title, extra = {}) => ({ contact_id, account_id, name, title, email: '', phone: '', is_active: true, created_by_candidate: false, updated_at: '2026-01-01 00:00:00Z', ...extra });

export function world() {
  const listings = [
    listing('bellhaven-of-maplewood', 'Bellhaven of Maplewood', '10 Larch Ln', 'Maplewood', 'OH', '44001', ['Assisted Living'], 'Ada Clean', '(555) 010-0001'),
    listing('bellhaven-crossings-of-lima', 'Bellhaven Crossings of Lima', '20 Cole St', 'Lima', 'OH', '44002', ['Assisted Living'], 'Lia New', '(555) 010-0002'),
    listing('bellhaven-of-goshen', 'Bellhaven of Goshen', '30 Campus Ave', 'Goshen', 'IN', '46001', ['Assisted Living'], 'Gus Same', '(555) 010-0003'),
    listing('bellhaven-of-port-clinton', 'Bellhaven of Port Clinton', '40 Heron Point Dr', 'Port Clinton', 'OH', '44004', [NURSING], 'Pat Same', '(555) 010-0004'),
    listing('bellhaven-of-tiffin', 'Bellhaven of Tiffin', '50 St Agnes Dr', 'Tiffin', 'OH', '44005', [NURSING], 'Tia New', '(555) 010-0005'),
    listing('bellhaven-of-owosso', 'Bellhaven of Owosso', '60 W Mill St', 'Owosso', 'MI', '48006', ['Assisted Living'], 'Oda Same', '(555) 010-0006'),
    listing('bellhaven-of-batavia', 'Bellhaven of Batavia', '70 Clinic Dr', 'Batavia', 'OH', '44007', [NURSING], 'Bea New', '(555) 010-0007'),
    listing('bellhaven-at-union-square', 'Bellhaven at Union Square', '80 Union Green Dr', 'New Albany', 'OH', '44008', ['Assisted Living'], 'Una New', '(555) 010-0008'),
    listing('bellhaven-of-ashtabula', 'Bellhaven of Ashtabula', '90 Prospect Rd', 'Ashtabula', 'OH', '44009', [NURSING], 'Ash Same', '(555) 010-0009'),
  ];
  const accounts = [
    account('P-BELL', 'Bellhaven Senior Living (Parent Account)', '', '', '', '', '', '', '(555) 090-0001'),
    account('P-HARB', 'Harborview Care Group (Parent Account)', '', '', '', '', '', '', '(555) 090-0002'),
    account('P-CEDAR', 'Cedar Trail Communities (Parent Account)', '', '', '', '', '', '', '(555) 090-0003'),
    account('P-MILL', 'Millrace Health Partners (Parent Account)', '', '', '', '', '', '', '(555) 090-0004'),
    account('P-OTHER', 'Pinecrest Healthcare (Parent Account)', '', '', '', '', '', '', '(555) 090-0005'),
    // Clean: every compared field agrees (only the street is written differently).
    account('A-MAPLE', 'Bellhaven of Maplewood', 'P-BELL', '10 Larch Lane', 'Maplewood', 'OH', '44001', 'Assisted Living', '(555) 010-0001'),
    // Lima: right facility, wrong parent, phone and administrator; revenue but no unpaid balance.
    account('A-LIMA', 'Bellhaven Crossings of Lima', 'P-HARB', '20 Cole St', 'Lima', 'OH', '44002', 'Assisted Living', '(555) 020-0002', { lifetime_revenue: 40000 }),
    // Goshen: everything agrees except the phone.
    account('A-GOSHEN', 'Bellhaven of Goshen', 'P-BELL', '30 Campus Avenue', 'Goshen', 'IN', '46001', 'Assisted Living', '(555) 020-0003', { lifetime_revenue: 62000 }),
    // Port Clinton: one proven record and one that shares only the address.
    account('A-PC', 'Bellhaven of Port Clinton', 'P-BELL', '40 Heron Point Dr', 'Port Clinton', 'OH', '44004', 'Skilled Nursing', '(555) 020-0004'),
    account('A-PC-OLD', 'Harborview Nursing & Rehab of Port Clinton', 'P-HARB', '40 Heron Point Drive', 'Port Clinton', 'OH', '44004', 'Skilled Nursing', '(555) 030-0004'),
    // Tiffin: wrong parent, with revenue and an unpaid balance.
    account('A-TIFFIN', 'Bellhaven of Tiffin', 'P-CEDAR', '50 St Agnes Dr', 'Tiffin', 'OH', '44005', 'Skilled Nursing', '(555) 020-0005', { lifetime_revenue: 80000, outstanding_ar: 9100 }),
    // Owosso: two records with the listing's name and address.
    account('A-OWO-1', 'Bellhaven of Owosso', 'P-BELL', '60 W Mill St', 'Owosso', 'MI', '48006', 'Assisted Living', '(555) 010-0006'),
    account('A-OWO-2', 'Bellhaven of Owosso', 'P-BELL', '60 West Mill Street', 'Owosso', 'MI', '48006', 'Assisted Living', '(555) 030-0006'),
    // Union Square: a similar name in the same city, at a different street.
    account('A-UNION', 'Union Square Senior Living', 'P-OTHER', '12 Commerce Pkwy', 'New Albany', 'OH', '44008', 'Assisted Living', '(555) 030-0008'),
    // Ashtabula: billing PO Box.
    account('A-ASH', 'Bellhaven of Ashtabula', 'P-BELL', 'PO Box 99', 'Ashtabula', 'OH', '44009', 'Skilled Nursing', '(555) 010-0009'),
    // Sandusky: under Bellhaven, not on the website, another operator's record at the address.
    account('A-SAND', 'Bellhaven of Sandusky', 'P-BELL', '95 Compass Ave', 'Sandusky', 'OH', '44010', 'Skilled Nursing', '(555) 020-0010', { lifetime_revenue: 100000, outstanding_ar: 4100 }),
    account('A-SAND-NEW', 'Millrace Care of Sandusky', 'P-MILL', '95 Compass Ave', 'Sandusky', 'OH', '44010', 'Skilled Nursing', '(555) 030-0010'),
    account('A-OTHER', 'Pinecrest Manor', 'P-OTHER', '1 Elsewhere Rd', 'Canton', 'OH', '44700', 'Assisted Living', '(555) 030-0011'),
  ];
  const parentNames = new Map(accounts.map((a) => [a.account_id, a.name]));
  for (const a of accounts) a.parent_name = parentNames.get(a.parent_id) ?? '';
  const contacts = [
    contact('C-MAPLE', 'A-MAPLE', 'Ada Clean', 'Administrator'),
    contact('C-LIMA', 'A-LIMA', 'Lou Old', 'Administrator'),
    contact('C-GOSHEN', 'A-GOSHEN', 'Gus Same', 'Administrator'),
    contact('C-PC', 'A-PC', 'Pat Same', 'Administrator'),
    contact('C-OWO-1', 'A-OWO-1', 'Oda Same', 'Administrator'),
    contact('C-OWO-2', 'A-OWO-2', 'Ollie Extra', 'Admissions Director', { phone: '(555) 040-0006', email: 'ollie@example.com' }),
    contact('C-UNION', 'A-UNION', 'Uri Other', 'Administrator'),
    contact('C-ASH', 'A-ASH', 'Ash Same', 'Administrator'),
  ];
  return { listings, accounts, contacts };
}

// A stand-in website with the same page structure as the real one.
export function fakeSite(listings, { pageSize = 4, announcedOnly = [], statedTotal = listings.length, aboutText = 'In 2025 we welcomed the Harborview Care Group family of communities.' } = {}) {
  const esc = (s) => String(s).replace(/&/g, '&amp;');
  const inDirectory = listings.filter((l) => !announcedOnly.includes(l.id));
  const pageCount = Math.max(1, Math.ceil(inDirectory.length / pageSize));
  const shell = (body) => `<!doctype html><html><body><header><a class="logo" href="/">Bellhaven</a><nav><a href="/">Home</a><a href="/communities">Our Communities</a><a href="/about">About Us</a></nav></header>\n${body}\n<footer>Footer</footer></body></html>`;
  const directory = (n) => {
    const page = Math.min(Math.max(n, 1), pageCount);
    const cards = inDirectory.slice((page - 1) * pageSize, page * pageSize).map((l) => `
    <div class="card">
      <h3><a href="/communities/${l.id}">${esc(l.name)}</a></h3>
      <div class="city">${esc(l.city)}, ${l.state}</div>
      <div>${l.care.map((c) => `<span class="badge">${esc(c)}</span>`).join('')}</div>
    </div>`).join('');
    return shell(`<div class="wrap"><h1>Our Communities</h1><p>Page ${page} of ${pageCount} · ${inDirectory.length} communities listed</p><div class="cardgrid">${cards}</div></div>`);
  };
  const detail = (l) => shell(`<div class="wrap"><h1>${esc(l.name)}</h1><dl class="detail">
    <dt>Address</dt><dd>${esc(l.street)}<br>${esc(l.city)}, ${l.state} ${l.zip}</dd>
    <dt>Care Offerings</dt><dd>${l.care.map((c) => `<span class="badge">${esc(c)}</span>`).join('')}</dd>
    ${l.administrator ? `<dt>Administrator</dt><dd>${esc(l.administrator)}</dd>` : ''}
    ${l.phone ? `<dt>Phone</dt><dd>${esc(l.phone)}</dd>` : ''}
  </dl></div>`);
  const overrides = new Map();
  const failing = new Set();
  const requested = [];
  return {
    requested,
    override: (path, html) => overrides.set(path, html),
    fail: (path) => failing.add(path),
    heal: () => failing.clear(),
    async fetchText(url) {
      const { pathname, searchParams } = new URL(url);
      const path = pathname + (searchParams.size ? `?${searchParams}` : '');
      requested.push(path);
      if (failing.has(path)) throw new Error(`GET ${path} timed out`);
      if (overrides.has(path)) return overrides.get(path);
      if (pathname === '/') {
        return shell(`<div class="hero"><p>Today we proudly serve ${statedTotal} communities and growing.</p></div><div class="wrap">${announcedOnly.map((id) => `<div class="notice">New this year: <a href="/communities/${id}">${esc(listings.find((l) => l.id === id).name)}</a></div>`).join('')}</div>`);
      }
      if (pathname === '/about') return shell(`<div class="wrap"><h1>About</h1><p>${aboutText}</p></div>`);
      if (pathname === '/communities') return directory(Number(searchParams.get('page') ?? 1));
      const found = listings.find((l) => pathname === `/communities/${l.id}`);
      if (found) return detail(found);
      throw new Error(`GET ${path} answered 404`);
    },
  };
}

export function seededSimulator(data = world()) {
  const sim = new CrmSimulator();
  sim.seed({ accounts: data.accounts, contacts: data.contacts });
  return sim;
}

// Lets a CRM client talk to a simulator without a network socket, and records
// every request so a test can prove that no write was sent.
export function directFetch(sim, log = []) {
  return async (url, init = {}) => {
    const method = init.method ?? 'GET';
    log.push({ method, path: new URL(url).pathname });
    const [status, payload] = sim.route(method, new URL(url), init.body ? JSON.parse(init.body) : undefined);
    return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(payload) };
  };
}

export function liveClient(sim, log, { allowWrites = false } = {}) {
  return createCrmClient({ baseUrl: 'http://crm.invalid/api/v1', token: 'test-token', allowWrites, label: 'live CRM', fetchImpl: directFetch(sim, log) });
}

export const testConfig = (overrides = {}) => ({
  target: 'simulator', liveWritesEnabled: false, port: 0, simPort: 0, dataDir: '', dbPath: ':memory:', simStorePath: null,
  liveCrm: { baseUrl: '', token: '' }, operator, operators: [{ key: operator.key, name: operator.name }], siteUrl: 'http://site.invalid',
  ...overrides,
});

export const find = (state, key) => state.items.find((i) => i.key === key);
