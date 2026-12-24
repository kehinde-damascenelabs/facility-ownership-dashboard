// A local stand-in for the CRM sandbox, used to prove the write path without
// touching the real CRM. It answers the same addresses as the real API
// (accounts, contacts, /me) and is seeded from a read-only copy of the real data.
//
// What it assumes: the real API's documentation lists create and update
// operations but not their fields. The simulator accepts the field names the
// real API returns when read. That assumption is only confirmed by an
// authorised live write that is read back.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

const ACCOUNT_FIELDS = ['name', 'parent_id', 'billing_street', 'billing_city', 'billing_state', 'billing_zip', 'care_type', 'status', 'phone', 'chow_current_account', 'duplicate_of_account', 'note'];
const CONTACT_FIELDS = ['account_id', 'name', 'title', 'email', 'phone', 'is_active'];
const STATUSES = ['Active', 'Inactive', 'Needs Review'];

const now = () => new Date().toISOString().replace('T', ' ').replace(/\.\d+Z$/, 'Z');
const newId = (prefix) => prefix + randomBytes(12).toString('hex').toUpperCase().slice(0, 15);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

export class CrmSimulator {
  // label tells a second copy apart from the first on its browser page.
  constructor({ storePath = null, label = '' } = {}) {
    this.storePath = storePath;
    this.label = label;
    this.accounts = new Map();
    this.contacts = new Map();
    this.baseline = { accounts: [], contacts: [] };
    this.seededAt = null;
    this.failures = [];
    this.requests = [];
    // Test hook: fields the simulator accepts and then silently does not store,
    // the way an API can ignore a field it does not support. This is the risk
    // the real API's undocumented write fields leave open.
    this.ignoreFields = [];
    // Made up at start and held in memory only. Nothing outside this process
    // can know it, so no other program or web page can write to the simulator.
    this.token = randomBytes(24).toString('hex');
    if (storePath && fs.existsSync(storePath)) this.load();
  }

  get isSeeded() { return this.accounts.size > 0; }

  // Replace everything with a fresh copy of CRM data.
  // takenAt is given when the copy is older than this moment.
  seed({ accounts, contacts }, takenAt = new Date().toISOString()) {
    this.baseline = structuredClone({ accounts, contacts });
    this.seededAt = takenAt;
    this.reset();
  }

  // Back to the seeded copy: every simulated change is undone.
  reset() {
    this.accounts = new Map(structuredClone(this.baseline.accounts).map((a) => [a.account_id, a]));
    this.contacts = new Map(structuredClone(this.baseline.contacts).map((c) => [c.contact_id, c]));
    this.save();
  }

  load() {
    const saved = JSON.parse(fs.readFileSync(this.storePath, 'utf8'));
    this.baseline = saved.baseline;
    this.seededAt = saved.seededAt;
    this.accounts = new Map(saved.accounts.map((a) => [a.account_id, a]));
    this.contacts = new Map(saved.contacts.map((c) => [c.contact_id, c]));
  }

  save() {
    if (!this.storePath) return;
    fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
    const body = JSON.stringify({ seededAt: this.seededAt, baseline: this.baseline, accounts: [...this.accounts.values()], contacts: [...this.contacts.values()] });
    fs.writeFileSync(`${this.storePath}.tmp`, body);
    fs.renameSync(`${this.storePath}.tmp`, this.storePath);
  }

  // Test hook. { method, path, when } makes the next matching request fail:
  //   when 'before'  the request is refused and nothing changes
  //   when 'after'   the change is saved but the answer is lost (the case a retry must survive)
  failNext(failure) { this.failures.push(failure); }

  withParentName(account) {
    return { ...account, parent_name: this.accounts.get(account.parent_id)?.name ?? '' };
  }

  validateAccount(fields, { creating }) {
    const errors = [];
    for (const key of Object.keys(fields)) if (!ACCOUNT_FIELDS.includes(key)) errors.push(`${key} is not a writable account field`);
    if (creating && !String(fields.name ?? '').trim()) errors.push('name is required');
    if ('name' in fields && !String(fields.name).trim()) errors.push('name cannot be empty');
    if ('status' in fields && !STATUSES.includes(fields.status)) errors.push(`status must be one of ${STATUSES.join(', ')}`);
    for (const key of ['parent_id', 'chow_current_account', 'duplicate_of_account']) {
      if (fields[key] && !this.accounts.has(fields[key])) errors.push(`${key} refers to an account that does not exist`);
    }
    return errors;
  }

  validateContact(fields, { creating }) {
    const errors = [];
    for (const key of Object.keys(fields)) if (!CONTACT_FIELDS.includes(key)) errors.push(`${key} is not a writable contact field`);
    if (creating && !String(fields.name ?? '').trim()) errors.push('name is required');
    if (creating && !fields.account_id) errors.push('account_id is required');
    if (fields.account_id && !this.accounts.has(fields.account_id)) errors.push('account_id refers to an account that does not exist');
    return errors;
  }

  route(method, url, sent) {
    const { pathname, searchParams } = url;
    const body = sent && this.ignoreFields.length ? Object.fromEntries(Object.entries(sent).filter(([key]) => !this.ignoreFields.includes(key))) : sent;
    const q = (name) => (searchParams.get(name) ?? '').trim().toLowerCase();
    const paged = (rows) => {
      const size = Math.min(200, Math.max(1, Number(searchParams.get('page_size') ?? 50) || 1));
      const page = Math.max(1, Number(searchParams.get('page') ?? 1) || 1);
      return [200, { data: rows.slice((page - 1) * size, page * size), page, page_size: size, total: rows.length }];
    };
    const invalid = (errors) => [422, { detail: errors.map((msg) => ({ loc: ['body'], msg, type: 'value_error' })) }];

    if (method === 'GET' && pathname === '/api/v1/me') return [200, { candidate: 'Simulator', message: 'Token OK. This is the local simulated CRM.' }];

    if (pathname === '/api/v1/accounts') {
      if (method === 'GET') {
        const rows = [...this.accounts.values()].map((a) => this.withParentName(a)).filter((a) =>
          (!q('q') || a.name.toLowerCase().includes(q('q')))
          && (!q('city') || a.billing_city.toLowerCase() === q('city'))
          && (!q('state') || a.billing_state.toLowerCase() === q('state'))
          && (!q('zip') || a.billing_zip.toLowerCase() === q('zip'))
          && (!q('street') || a.billing_street.toLowerCase().includes(q('street')))
          && (!q('parent_id') || a.parent_id.toLowerCase() === q('parent_id')))
          .sort((x, y) => x.name.localeCompare(y.name) || x.account_id.localeCompare(y.account_id));
        return paged(rows);
      }
      if (method === 'POST') {
        const errors = this.validateAccount(body, { creating: true });
        if (errors.length) return invalid(errors);
        const account = {
          account_id: newId('001'), name: '', parent_id: '', billing_street: '', billing_city: '', billing_state: '', billing_zip: '',
          care_type: '', status: 'Active', phone: '', lifetime_revenue: 0, outstanding_ar: 0, chow_current_account: '', duplicate_of_account: '',
          note: '', created_by_candidate: true, updated_at: now(), ...body,
        };
        this.accounts.set(account.account_id, account);
        this.save();
        return [201, this.withParentName(account)];
      }
    }

    const accountMatch = pathname.match(/^\/api\/v1\/accounts\/([^/]+)$/);
    if (accountMatch) {
      const account = this.accounts.get(decodeURIComponent(accountMatch[1]));
      if (!account) return [404, { detail: 'Account not found' }];
      if (method === 'GET') return [200, this.withParentName(account)];
      if (method === 'PATCH') {
        const errors = this.validateAccount(body, { creating: false });
        if (errors.length) return invalid(errors);
        Object.assign(account, body, { updated_at: now() });
        this.save();
        return [200, this.withParentName(account)];
      }
    }

    if (pathname === '/api/v1/contacts') {
      if (method === 'GET') {
        const rows = [...this.contacts.values()].filter((c) =>
          (!q('account_id') || c.account_id.toLowerCase() === q('account_id')) && (!q('q') || c.name.toLowerCase().includes(q('q'))))
          .sort((x, y) => x.name.localeCompare(y.name) || x.contact_id.localeCompare(y.contact_id));
        return paged(rows);
      }
      if (method === 'POST') {
        const errors = this.validateContact(body, { creating: true });
        if (errors.length) return invalid(errors);
        const contact = { contact_id: newId('003'), account_id: '', name: '', title: '', email: '', phone: '', is_active: true, created_by_candidate: true, updated_at: now(), ...body };
        this.contacts.set(contact.contact_id, contact);
        this.save();
        return [201, contact];
      }
    }

    const contactMatch = pathname.match(/^\/api\/v1\/contacts\/([^/]+)$/);
    if (contactMatch) {
      const contact = this.contacts.get(decodeURIComponent(contactMatch[1]));
      if (!contact) return [404, { detail: 'Contact not found' }];
      if (method === 'GET') return [200, contact];
      if (method === 'PATCH') {
        const errors = this.validateContact(body, { creating: false });
        if (errors.length) return invalid(errors);
        Object.assign(contact, body, { updated_at: now() });
        this.save();
        return [200, contact];
      }
    }
    return [404, { detail: 'Not Found' }];
  }

  async handle(req, res) {
    const url = new URL(req.url, 'http://127.0.0.1');
    const send = (status, payload, type = 'application/json') => {
      res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
      res.end(type === 'application/json' ? JSON.stringify(payload) : payload);
    };
    try {
      // Only this computer's own address is answered, which stops a web page
      // elsewhere from reaching the simulator through a look-alike host name.
      if (!['127.0.0.1', 'localhost'].includes((req.headers.host ?? '').split(':')[0])) return send(403, { detail: 'The simulator only answers on this computer.' });
      if (!url.pathname.startsWith('/api/')) {
        if (req.method !== 'GET') return send(405, { detail: 'Method Not Allowed' });
        return send(200, this.browserPage(url), 'text/html; charset=utf-8');
      }
      if (req.headers.authorization !== `Bearer ${this.token}`) return send(401, { detail: 'The simulator only accepts requests from the dashboard that started it.' });
      let body;
      if (req.method === 'POST' || req.method === 'PATCH') {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        try {
          body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        } catch {
          return send(422, { detail: 'The request body is not valid JSON' });
        }
        if (!body || typeof body !== 'object' || Array.isArray(body)) return send(422, { detail: 'The request body must be a JSON object' });
      }
      this.requests.push({ method: req.method, path: url.pathname });
      const index = this.failures.findIndex((f) => f.method === req.method && url.pathname.startsWith(f.path));
      const failure = index >= 0 ? this.failures.splice(index, 1)[0] : null;
      if (failure?.when === 'before') return send(503, { detail: 'Simulated failure: the request was refused before anything changed' });
      const [status, payload] = this.route(req.method, url, body);
      if (failure?.when === 'after') return send(503, { detail: 'Simulated failure: the change was saved but the answer was lost' });
      return send(status, payload);
    } catch (error) {
      return send(500, { detail: `Simulator error: ${error.message}` });
    }
  }

  listen(port = 0) {
    this.server = http.createServer((req, res) => this.handle(req, res));
    return new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(port, '127.0.0.1', () => resolve(this.server.address().port));
    });
  }

  close() {
    return new Promise((resolve) => (this.server ? this.server.close(() => resolve()) : resolve()));
  }

  // A plain read-only page for looking at the simulated CRM, so a rehearsal
  // can show an approved change "in the CRM" the way the real demo will.
  browserPage(url) {
    const before = new Map(this.baseline.accounts.map((a) => [a.account_id, a]));
    const changedFields = (a) => (before.has(a.account_id) ? ACCOUNT_FIELDS.filter((f) => (before.get(a.account_id)[f] ?? '') !== (a[f] ?? '')) : ['new account']);
    const shell = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><style>
      body{font:14px/1.45 system-ui,Segoe UI,sans-serif;margin:0;color:#1d2433;background:#f6f7f9}
      header{background:#3b2f63;color:#fff;padding:12px 20px}header b{font-size:16px}header span{opacity:.8;margin-left:10px;font-size:12.5px}
      main{padding:16px 20px}input{font:inherit;padding:7px 10px;width:340px;border:1px solid #c5cad6;border-radius:6px}
      table{border-collapse:collapse;width:100%;background:#fff;margin-top:12px}th,td{text-align:left;padding:7px 10px;border-bottom:1px solid #e6e8ee;vertical-align:top}
      th{font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:#5b6475;background:#fafbfc}
      .chg{background:#fff7d6}.tag{display:inline-block;background:#ffd84d;border-radius:4px;padding:0 6px;font-size:11.5px;margin-left:6px}
      a{color:#3b2f63}dl{display:grid;grid-template-columns:220px 1fr;gap:6px 14px;background:#fff;padding:16px;margin:12px 0}dt{color:#5b6475}dd{margin:0}
    </style></head><body><header><b>Simulated CRM browser${this.label ? ` (${esc(this.label)})` : ''}</b><span>Local copy for rehearsal. Seeded ${esc(this.seededAt ?? 'never')}. Highlighted rows were changed here, not in the real CRM.</span></header><main>${body}</main></body></html>`;

    const detail = url.pathname.match(/^\/account\/([^/]+)$/);
    if (detail) {
      const a = this.accounts.get(decodeURIComponent(detail[1]));
      if (!a) return shell('Not found', '<p>No such account.</p><p><a href="/">Back</a></p>');
      const changed = changedFields(a);
      const view = this.withParentName(a);
      const rows = ['account_id', 'name', 'parent_name', 'parent_id', 'billing_street', 'billing_city', 'billing_state', 'billing_zip', 'care_type', 'status', 'phone', 'lifetime_revenue', 'outstanding_ar', 'chow_current_account', 'duplicate_of_account', 'note', 'created_by_candidate', 'updated_at']
        .map((f) => `<dt>${esc(f)}</dt><dd class="${changed.includes(f) || (f === 'parent_name' && changed.includes('parent_id')) ? 'chg' : ''}">${esc(view[f])}${changed.includes(f) ? `<span class="tag">was: ${esc(before.get(a.account_id)?.[f] || 'empty')}</span>` : ''}</dd>`).join('');
      const contacts = [...this.contacts.values()].filter((c) => c.account_id === a.account_id)
        .map((c) => `<tr class="${c.created_by_candidate || this.baseline.contacts.find((b) => b.contact_id === c.contact_id)?.account_id !== c.account_id ? 'chg' : ''}"><td>${esc(c.name)}</td><td>${esc(c.title)}</td><td>${esc(c.phone)}</td><td>${esc(c.email)}</td><td>${c.is_active ? 'Active' : 'Inactive'}</td></tr>`).join('');
      return shell(a.name, `<p><a href="/">&larr; All accounts</a></p><h2>${esc(a.name)}${changed.length ? '<span class="tag">changed in rehearsal</span>' : ''}</h2><dl>${rows}</dl><h3>Contacts</h3><table><tr><th>Name</th><th>Title</th><th>Phone</th><th>Email</th><th>State</th></tr>${contacts || '<tr><td colspan="5">No contacts</td></tr>'}</table>`);
    }

    const rows = [...this.accounts.values()].map((a) => this.withParentName(a)).sort((x, y) => x.name.localeCompare(y.name)).map((a) => {
      const changed = changedFields(a);
      return `<tr class="${changed.length ? 'chg' : ''}"><td><a href="/account/${encodeURIComponent(a.account_id)}">${esc(a.name)}</a>${changed.length ? `<span class="tag">${esc(changed.join(', '))}</span>` : ''}</td><td>${esc(a.parent_name.replace(' (Parent Account)', ''))}</td><td>${esc(a.billing_city)}${a.billing_state ? `, ${esc(a.billing_state)}` : ''}</td><td>${esc(a.status)}</td><td>${esc(a.phone)}</td><td>${esc(a.chow_current_account)}</td><td>${esc(a.duplicate_of_account)}</td><td>${esc(a.note)}</td></tr>`;
    }).join('');
    return shell('Simulated CRM browser', `<input id="q" placeholder="Search accounts" autofocus><table id="t"><tr><th>Name</th><th>Parent</th><th>City</th><th>Status</th><th>Phone</th><th>chow_current_account</th><th>duplicate_of_account</th><th>Note</th></tr>${rows}</table>
      <script>const q=document.getElementById('q');q.addEventListener('input',()=>{const s=q.value.toLowerCase();for(const r of document.querySelectorAll('#t tr')){if(r.querySelector('th'))continue;r.style.display=r.textContent.toLowerCase().includes(s)?'':'none'}});</script>`);
  }
}
