// Dashboard front end. No framework: the server sends one state object and
// this file draws it. Every value from the website or the CRM goes through
// h() before it reaches the page.

const $ = (selector, root = document) => root.querySelector(selector);
const h = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
// A recorded zero and a missing figure are different facts, so they read differently.
const figure = (v) => (String(v ?? '').trim() === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const dollars = (v) => {
  const n = figure(v);
  return n === null ? 'Not available' : `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;
};
const billingText = (a) => `Lifetime revenue ${dollars(a.lifetime_revenue)} · Outstanding balance ${dollars(a.outstanding_ar)}`;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const when = (iso) => (iso ? new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');
// A status badge that carries an explanation can take keyboard focus, so the
// explanation is reachable without a mouse. The text itself is shown by the
// one #tip element further down, on hover and on focus. {operator} in it stands
// for the operator with a website, by its short name.
const operatorBrand = () => S.operator.name.split(' ')[0];
const badge = ([label, tone, tip]) => (tip
  ? `<span class="badge ${tone}" tabindex="0" data-tip="${h(tip.replaceAll('{operator}', operatorBrand()))}" aria-describedby="tip">${h(label)}</span>`
  : `<span class="badge ${tone}">${h(label)}</span>`);

// Website link statuses: the label, its colour, and the explanation shown on
// hover and on keyboard focus.
// - Two labels cover a record that shares details with a listing without
//   being proven to be it. Which one depends on whether that listing already
//   has a confirmed CRM account. Neither says the record is the same facility.
// - Two labels cover an earlier record that points to another account. Which
//   one depends on the CRM field it points through: chow_current_account for a
//   legacy account kept for billing, duplicate_of_account for a duplicate.
const ACCOUNT_LINK = {
  linked: ['Linked to a listing', 'ok', 'Evidence confirms this account matches a {operator} listing. See Field agreement for details that differ.'],
  unconfirmed: ['Unconfirmed match', 'warn', 'This account may match a listing that has no confirmed CRM account yet.'],
  unverified: ['Relationship unverified', 'warn', 'This account shares details with a listing that already has a confirmed CRM account. Its relationship still needs verification.'],
  not_listed: ['Not on website', 'bad', 'This account is filed under {operator}, but no matching listing was found.'],
  successor: ['Possible new operator', 'warn', 'This account is at the same address as one filed under the operator that is not on its website. It may be the same facility under a new operator.'],
  legacy: ['Legacy account', 'muted', 'Kept for billing history and outstanding balances. The linked account reflects the current operator.'],
  duplicate: ['Duplicate', 'muted', 'Marked as a duplicate. The linked account is the one kept for current use.'],
  ruled_out: ['Ruled out by reviewer', 'muted', 'A reviewer decided this account is a different facility from the listing it shares details with.'],
  ruled_out_automatically: ['Ruled out automatically', 'muted', 'Only a similar name in the same city ties this account to a website listing, and its street address, phone and administrator all differ. It is treated as a different facility.'],
  unrelated: ['Not related', 'muted', "Nothing ties this account to a facility on the operator's website."],
};
// The same idea from the website's side, for the CRM link column on Source Listings.
const LISTING_LINK = {
  linked: ['Linked to an account', 'ok', 'This website listing was matched to a CRM account for the same facility. Individual fields may still differ.'],
  unconfirmed: ['Unconfirmed match', 'warn', 'Some CRM accounts share details with this listing, but none is confirmed as its account.'],
  missing: ['Missing from CRM', 'bad', 'No CRM account matches this website listing.'],
};
// How a record is labelled inside a listing's comparison: its Website link
// status, in the same words as the column, and what its role there adds. A
// second linked record is not called "Duplicate" until the CRM marks it as one.
const RECORD_ROLE = {
  linked: [ACCOUNT_LINK.linked, ''],
  'kept for billing': [ACCOUNT_LINK.linked, 'Kept for billing: it has lifetime revenue and an outstanding balance'],
  duplicate: [ACCOUNT_LINK.linked, 'Possible duplicate: a second record for this listing, not yet marked'],
  'ruled out': [ACCOUNT_LINK.ruled_out, ''], 'ruled out automatically': [ACCOUNT_LINK.ruled_out_automatically, ''],
  'unconfirmed match': [ACCOUNT_LINK.unconfirmed, ''], 'relationship unverified': [ACCOUNT_LINK.unverified, ''],
};
const roleOf = (record) => RECORD_ROLE[record.role] ?? [[record.role, 'muted'], ''];
// Where a legacy account or a duplicate points: the account now in use.
const TARGET_LABEL = { legacy: 'Current account', duplicate: 'Kept account' };
const REVIEW = {
  needs_decision: ['Needs decision', 'warn'], unresolved: ['Unresolved', 'info'], waiting: ['Waiting', 'muted'],
  reconciled: ['Reconciled', 'ok'], no_items: ['Nothing to review', 'muted'],
};
const STANCE = { verify: ['To verify', 'info'], change: ['Ready to approve', 'ok'], keep: ['Recommend no change', 'muted'], different: ['Recommend different facility', 'ok'], none: ['Needs your judgment', 'warn'], wait: ['Waiting', 'muted'] };
const STATUS = {
  open: ['Needs decision', 'warn'], apply_failed: ['Change failed', 'bad'], unresolved: ['Unresolved', 'info'],
  approved: ['Approved', 'ok'], rejected: ['Rejected', 'muted'], waiting: ['Waiting', 'muted'], verify: ['Needs verification', 'info'],
};
const KIND = {
  parent: 'Parent company', duplicate: 'Duplicate', create_account: 'Missing account', name: 'Name', address: 'Address', phone: 'Phone',
  administrator: 'Administrator', care: 'Care type', status: 'Status', contact_move: 'Contact', possible_match: 'Possible match',
  not_listed: 'Not on website', possible_successor: 'Possible new operator',
  unconfirmed: ACCOUNT_LINK.unconfirmed[0], unverified: ACCOUNT_LINK.unverified[0],
  inactive_balance: 'Billing verification', missing_contact: 'No contact',
};
// The two kinds of work in the Review Queue. One compares a website with the
// CRM and takes a decision. The other looks at the CRM alone and is to verify.
const REVIEW_TYPE = {
  source: ['Source reconciliation', 'ok', "The operator's website and the CRM say different things. You decide what happens."],
  crm: ['CRM data quality', 'info', 'Found in the CRM records alone, with no website to compare them with. To verify: it proposes no CRM change.'],
};
const PRIORITY = { high: ['High priority', 'bad'], medium: ['Medium priority', 'warn'], low: ['Low priority', 'muted'] };
const SIGNAL = {
  conflict: ['Records conflict', 'warn', 'Two recorded facts do not fit together.'],
  gap: ['Gap to verify', 'muted', 'The CRM does not say. A blank is not an error by itself.'],
};
const NO_SOURCE = ['No source connected', 'muted', 'No website is connected for this operator, so its records are not compared with one.'];
// A possible match is filed in the Review Queue under the same two labels as
// the Website link column, so the Type filter splits it the same way.
const typeOf = (item) => (item.kind === 'possible_match' && item.match ? item.match.kind : item.kind);
const RESULT = { agree: 'Agrees', differ: 'Differs', partial: 'Partly agrees', kept: 'Differs, kept on purpose', uncertain: 'Uncertain', na: 'Not published' };

let S = null;
// The Review Queue with no filter on.
const newQueue = (change = {}) => ({ show: 'all', search: '', types: new Set(), priorities: new Set(), kinds: new Set(), stances: new Set(), outcomes: new Set(), facility: null, menu: null, open: new Set(), ...change });
const ui = {
  scope: sessionStorage.getItem('operator'),
  tab: 'accounts',
  tables: {},
  queue: newQueue(),
  // reviews: what has been chosen on screen for a facility and not submitted yet.
  // submitted: the submission whose result is shown above the queue.
  // version: goes up whenever a new state is read, so previews are asked for again.
  reviews: new Map(), submitted: null, busy: new Set(), version: 0,
  drawer: null, running: false, runError: null, switching: null, confirmReset: false,
};

async function api(path, body) {
  const res = await fetch(path, body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'dashboard' }, body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `The request failed (${res.status}).`), { status: res.status });
  return data;
}

let toastTimer;
function toast(message, tone = '') {
  const el = $('#toast');
  el.textContent = message;
  el.className = `toast ${tone}`;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 7000);
}

// ---------- saved review and rehearsal ----------

// Takes a newly read state. When it belongs to another review, whatever was half
// done on screen belongs to the one left behind, and is dropped.
function adopt(state) {
  if (S && state.review.id !== S.review.id) {
    ui.reviews.clear();
    ui.submitted = null;
    ui.confirmReset = false;
    ui.drawer = null;
    ui.runError = null;
    // A rehearsal opens on the items there are to decide.
    ui.queue = newQueue({ show: state.review.rehearsal ? 'needs' : 'all' });
    if (!scope().source) ui.scope = state.operator.key;
  }
  S = state;
  ui.version += 1;
}

// to is 'reset', which starts a rehearsal, or 'return', which leaves it.
async function switchReview(to) {
  if (ui.switching || ui.running || ui.busy.size) return;
  // Starting over throws away the decisions of the rehearsal on screen.
  if (to === 'reset' && S.review.rehearsal && S.history.length && !ui.confirmReset) {
    ui.confirmReset = true;
    render();
    setTimeout(() => { if (ui.confirmReset) { ui.confirmReset = false; render(); } }, 5000);
    return;
  }
  ui.confirmReset = false;
  ui.switching = to;
  render();
  try {
    const out = await api(`/api/review/${to}`, {});
    adopt(out.state);
    if (to === 'reset') ui.tab = 'queue';
    // A clean queue is its own sign that the reset worked.
    if (to === 'return') toast('Back on your saved review.');
  } catch (error) {
    toast(error instanceof TypeError ? 'The dashboard server did not answer. Check that it is running.' : error.message, 'bad');
  }
  ui.switching = null;
  render();
}

// ---------- operator scope ----------

// What the dashboard is showing: every operator, one of them, or the accounts
// with no parent company. The server says which accounts belong to which.
// Only the operator with a website has source listings, items and decisions.
const scope = () => S.operators.find((o) => o.key === ui.scope) ?? S.operators.find((o) => o.key === S.operator.key);
const everyone = () => scope().key === 'all';
const inScope = (x) => everyone() || x.scopes.includes(scope().key);
const accountsHere = () => S.accounts.filter(inScope);
const auditHere = () => S.audit.filter(inScope);
const itemsHere = () => (scope().source ? S.items : []);
const historyHere = () => (scope().source ? S.history : []);
// Evidence ties the account to the operator with a website, whoever it is filed under.
const related = (a) => a.link !== 'unrelated';
const auditsOf = (id) => auditHere().filter((f) => f.accountIds.includes(id));
const parentOf = (a) => (a.parent_name || '').replace(' (Parent Account)', '');

function setScope(key) {
  ui.scope = key;
  sessionStorage.setItem('operator', key);
  // Filters and open rows belong to the operator left behind. Unsent choices are kept.
  ui.tables = {};
  ui.queue = newQueue();
  ui.drawer = null;
}

// ---------- header ----------

const facilities = (n) => (n === 1 ? '1 facility' : `${n} facilities`);
const openFacilities = (items = S.items) => new Set(items.filter(needsDecision).map((i) => i.reviewKey)).size;
const openSummary = () => `${facilities(openFacilities())} ${openFacilities() === 1 ? 'needs' : 'need'} a decision (${plural(S.counts.open, 'open choice')})`;

// What the latest finished check says, and whether it is a failure.
function lastResult() {
  const run = S.latestRun;
  const good = S.lastGoodRun;
  if (!run) {
    return { html: S.simulator && !S.simulator.seeded
      ? 'The simulated CRM is empty. Run <b>npm run sim:seed</b> once, then press Run Check.'
      : 'No check has run yet. Press <b>Run Check</b>.' };
  }
  if (run.status === 'failed') {
    return { failed: true, html: `<b>Check failed</b> ${h(when(run.finished_at))}: ${h(run.error)} Nothing was changed.${good ? ` Showing the check of ${h(when(good.finished_at))}.` : ''}` };
  }
  // A rehearsal that was just prepared says nothing until a check is run in it.
  if (run.status === 'ok' && run.trigger === 'reset') return { html: '' };
  if (run.status === 'ok' && run.summary) {
    const s = run.summary;
    const site = s.site ?? {};
    const lead = `<b>Last check OK</b> ${h(when(run.finished_at))} (${h(run.trigger)})`;
    const toVerify = `${plural(auditHere().length, 'CRM data quality finding')} to verify`;
    // The website belongs to one operator, so its figures are not shown for the others.
    if (!scope().source) return { html: `${lead} · ${s.facilityAccounts} facility accounts read · <b>${h(scope().name)}: ${facilities(scope().accounts)}, ${toVerify}</b> · No source connected` };
    return { html: `${lead} · ${s.listings}${everyone() ? ` ${h(S.operator.name)}` : ''} listings (${site.directoryRead} in the directory over ${plural(site.directoryPages, 'page')}${site.announcedOnly ? ` + ${site.announcedOnly} announced elsewhere` : ''}${site.statedTotal ? `; site states ${site.statedTotal}` : '; the home page states no total'}${site.unreadLabels?.length ? `; page fields not read: ${h(site.unreadLabels.join(', '))}` : ''}) · ${s.facilityAccounts} facility accounts · <b>${openSummary()}</b>${s.firstRun ? '' : `, ${s.newlyOpen} new in this check`} · ${S.counts.unresolved} unresolved, ${S.counts.waiting} waiting on another step · ${toVerify}` };
  }
  return { html: 'A check is running…' };
}

// The status line beside the Run Check button. While a check runs, the last
// result stays under the progress bar. The line is only redrawn when it changes,
// so the bar does not start over each time something else on the page is drawn.
let drawnStatus = null;
function renderRunStatus() {
  const last = lastResult();
  const html = ui.running
    ? `<span class="checking"><span class="progress" aria-hidden="true"><i></i></span>Checking the website and the CRM…</span>${S.latestRun && last.html ? `<div class="previous">${last.html}</div>` : ''}`
    : ui.runError ? `<b>The check did not return a result.</b> ${h(ui.runError)}` : last.html;
  const el = $('#runResult');
  el.className = !ui.running && (ui.runError || last.failed) ? 'run-result failed' : 'run-result';
  if (html !== drawnStatus) el.innerHTML = drawnStatus = html;
}

function renderHeader() {
  $('#operator').innerHTML = S.operators.map((o) => `<option value="${h(o.key)}"${o.key === scope().key ? ' selected' : ''}>${h(o.name)}${S.hasSnapshot ? ` (${o.accounts})` : ''}</option>`).join('');
  // Shown only when it limits what is on screen: no website, or one operator's website.
  $('#source').innerHTML = !scope().source ? badge(NO_SOURCE) : everyone() ? `Source: ${h(S.operator.name)} website only` : '';
  $('#source').hidden = !!scope().source && !everyone();
  const mode = $('#mode');
  mode.className = `mode ${S.mode.key}`;
  mode.title = S.mode.detail;
  mode.textContent = S.mode.label;
  // A rehearsal only exists on the simulated CRM. A live CRM is always labelled.
  mode.hidden = S.review.rehearsal;

  renderRunStatus();
  $('#runBtn').disabled = ui.running || !!ui.switching;
  const reset = $('#resetBtn');
  reset.hidden = !S.review.canReset;
  reset.disabled = $('#returnBtn').disabled = ui.running || !!ui.switching || !!ui.busy.size;
  reset.textContent = ui.switching === 'reset' ? 'Preparing…' : ui.confirmReset ? 'Confirm: discard rehearsal' : 'Reset review';
  $('#returnBtn').hidden = !S.review.rehearsal;
  document.title = S.review.rehearsal ? 'Rehearsal · Facility ownership review' : 'Facility ownership review';
  $('#runBtn').textContent = ui.running ? 'Checking…' : 'Run Check';

  $('#countAccounts').textContent = S.hasSnapshot ? accountsHere().length : '';
  $('#countListings').textContent = !S.hasSnapshot ? '' : scope().source ? S.listings.length : '—';
  const q = $('#countQueue');
  // Facilities with something to decide, and facilities with something to verify.
  const open = openFacilities(itemsHere());
  q.textContent = open;
  q.hidden = !S.hasSnapshot || !scope().source;
  q.title = `${facilities(open)} to decide`;
  q.className = `count ${open ? 'hot' : ''}`;
  const v = $('#countVerify');
  const verify = S.hasSnapshot ? rowsOf('verify', auditHere().map(fromAudit)).size : 0;
  v.textContent = verify;
  v.hidden = !S.hasSnapshot || (!verify && scope().source);
  v.title = `${facilities(verify)} with a CRM data quality finding to verify`;
  for (const tab of document.querySelectorAll('.tabs button')) tab.setAttribute('aria-selected', String(tab.dataset.tab === ui.tab));
}

// ---------- generic table with search, column filters and chips ----------

function tableState(id) {
  return (ui.tables[id] ??= { search: '', filters: {}, sort: null, menu: null });
}

function renderTable({ id, columns, rows, rowId, lede }) {
  const st = tableState(id);
  const needle = st.search.trim().toLowerCase();
  // A column may filter on a shorter value than the text it shows.
  const filterValue = (c, row) => String((c.value ?? c.text)(row));
  let shown = rows.filter((row) => {
    if (needle && !columns.some((c) => String(c.text(row)).toLowerCase().includes(needle))) return false;
    return columns.every((c) => !st.filters[c.key]?.size || st.filters[c.key].has(filterValue(c, row)));
  });
  if (st.sort) {
    const col = columns.find((c) => c.key === st.sort.key);
    shown = [...shown].sort((a, b) => String(col.text(a)).localeCompare(String(col.text(b)), undefined, { numeric: true }) * st.sort.dir);
  }
  const chips = [];
  if (needle) chips.push(`<button class="chip" data-act="clear-search" data-table="${id}" type="button">Search: ${h(st.search)} <span>×</span></button>`);
  for (const c of columns) {
    for (const value of st.filters[c.key] ?? []) chips.push(`<button class="chip" data-act="drop-filter" data-table="${id}" data-col="${c.key}" data-value="${h(value)}" type="button">${h(c.label)}: ${h(value)} <span>×</span></button>`);
  }
  const head = columns.map((c) => {
    if (!c.label) return '<th></th>';
    const active = st.filters[c.key]?.size;
    let menu = '';
    if (st.menu === c.key) {
      // c.options are offered even when no row has them, with a count of 0.
      const tally = new Map((c.options ?? []).map((value) => [value, 0]));
      for (const row of rows) tally.set(filterValue(c, row), (tally.get(filterValue(c, row)) ?? 0) + 1);
      menu = `<div class="menu" data-menu>${[...tally.entries()].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true })).map(([value, n]) =>
        `<label><input type="checkbox" data-act="toggle-filter" data-table="${id}" data-col="${c.key}" value="${h(value)}"${st.filters[c.key]?.has(value) ? ' checked' : ''}> ${h(value)} <small>${n}</small></label>`).join('')}</div>`;
    }
    const arrow = st.sort?.key === c.key ? (st.sort.dir === 1 ? ' ▲' : ' ▼') : '';
    // A column with an explanation shows it on hover and focus, in place of the "Sort" hint.
    const hint = c.tip ? `data-tip="${h(c.tip)}" aria-describedby="tip"` : 'title="Sort"';
    return `<th><span class="th"><button data-act="sort" data-table="${id}" data-col="${c.key}" type="button" ${hint}>${h(c.label)}${arrow}</button>${c.filter
      ? `<button class="funnel ${active ? 'on' : ''}" data-act="open-menu" data-table="${id}" data-col="${c.key}" type="button" aria-label="Filter ${h(c.label)}" title="Filter ${h(c.label)}">▾${active ? ` ${active}` : ''}</button>` : ''}${menu}</span></th>`;
  }).join('');
  const body = shown.map((row) => `<tr class="clickable" data-act="open-compare" data-kind="${id}" data-id="${h(rowId(row))}" tabindex="0">${columns.map((c) => `<td>${c.html ? c.html(row) : h(c.text(row))}</td>`).join('')}</tr>`).join('');
  return `${lede ? `<p class="lede">${lede}</p>` : ''}
    <div class="toolbar">
      <input class="search" id="search-${id}" data-act="search" data-table="${id}" type="search" placeholder="Search this table" value="${h(st.search)}" aria-label="Search this table">
      <span class="shown">${shown.length} of ${rows.length} shown</span>
      <div class="chips">${chips.join('')}${chips.length ? `<button class="btn small" data-act="clear-all" data-table="${id}" type="button">Clear all filters</button>` : ''}</div>
    </div>
    <div class="tablewrap"><table><thead><tr>${head}</tr></thead><tbody>${body || `<tr><td colspan="${columns.length}" class="sub">Nothing matches these filters.</td></tr>`}</tbody></table></div>`;
}

const agreementOfAccount = (a) => {
  if (a.link !== 'linked') return '—';
  if (a.role === 'duplicate') return 'Possible duplicate';
  if (a.role === 'kept for billing') return 'Kept for billing';
  return a.differences === 0 ? 'All fields agree' : `${plural(a.differences, 'field')} differ${a.differences === 1 ? 's' : ''}`;
};
// Field agreement speaks only for the confirmed account. How many records there
// are to look at is its own column.
const agreementOfListing = (l) => {
  if (l.link === 'unconfirmed') return 'Unconfirmed match';
  if (l.link !== 'linked') return '—';
  if (l.differences === null) return 'New account needed';
  return l.differences === 0 ? 'All fields agree' : `${plural(l.differences, 'field')} differ${l.differences === 1 ? 's' : ''}`;
};
// Every record Compare shows, less the confirmed account where there is one (a
// linked listing has exactly one). With none confirmed, every candidate counts.
const additionalCount = (l) => (S.comparisons[l.id]?.records.length ?? 0) - (l.link === 'linked' ? 1 : 0);
const additionalRecords = (l) => (additionalCount(l) ? plural(additionalCount(l), 'additional record') : '—');
const toneOfAgreement = (text) => (text === 'All fields agree' ? 'ok' : text === '—' ? 'muted' : 'warn');
// Where an account stands: its website review where it has one, and otherwise
// whether there is something in its CRM record to verify.
const reviewOf = (a) => (scope().source && related(a) && a.review !== 'no_items' ? REVIEW[a.review] : auditsOf(a.account_id).length ? STATUS.verify : !scope().source && related(a) ? IN_SOURCE : REVIEW.no_items);
const IN_SOURCE = ['In source reconciliation', 'muted'];
const reviewCell = (a) => {
  const n = auditsOf(a.account_id).length;
  const elsewhere = !scope().source && related(a) ? `<div class="sub">Compared with a website under ${h(S.operator.name)}</div>` : '';
  return `${badge(reviewOf(a))}${n ? `<div class="sub">${plural(n, 'finding')} to verify</div>` : ''}${elsewhere}`;
};
const accountLink = (a) => ACCOUNT_LINK[a.role === 'ruled out automatically' ? 'ruled_out_automatically' : a.link];
const linkOf = (a) => (related(a) ? accountLink(a) : NO_SOURCE);

function accountsTab() {
  const { source } = scope();
  const columns = [
    { key: 'name', label: 'Account', text: (a) => a.name, html: (a) => `<b>${h(a.name)}</b><div class="sub">${h(a.billing_street)}, ${h(a.billing_city)}</div>` },
    { key: 'parent', label: 'Parent in CRM', filter: true, text: (a) => parentOf(a) || '(none)' },
    { key: 'state', label: 'State', filter: true, text: (a) => a.billing_state || '—' },
    { key: 'status', label: 'CRM status', filter: true, text: (a) => a.status },
    ...(source ? [{ key: 'link', label: 'Website link', filter: true, text: (a) => linkOf(a)[0], html: (a) => badge(linkOf(a)) + (a.listingName ? `<div class="sub">${h(a.listingName)}</div>` : a.pointsToName ? `<div class="sub">${TARGET_LABEL[a.link] ? `${TARGET_LABEL[a.link]}: ` : '→ '}${h(a.pointsToName)}</div>` : '') + (a.match ? `<div class="sub">${h(a.match.reason)}</div>` : '') },
    { key: 'agreement', label: 'Field agreement', filter: true, tip: 'Compares the CRM name, parent company, address, phone, administrator, and care type with the website.', text: agreementOfAccount, html: (a) => badge([agreementOfAccount(a), toneOfAgreement(agreementOfAccount(a))]) }] : [
      { key: 'care', label: 'Care type', filter: true, text: (a) => a.care_type || '—' },
      { key: 'contacts', label: 'Contacts', filter: true, text: (a) => String(a.contactCount) }]),
    { key: 'review', label: 'Review', filter: true, text: (a) => reviewOf(a)[0], html: reviewCell },
    { key: 'billing', label: 'Billing', filter: true, text: (a) => (a.billingHold ? 'Revenue + unpaid balance' : '—') },
    { key: 'go', label: '', text: () => '', html: (a) => `<span class="btn small">${source && related(a) ? 'Compare' : 'View'}</span>` },
  ];
  const order = { linked: 0, unconfirmed: 1, unverified: 2, not_listed: 3, successor: 4, legacy: 5, duplicate: 6, ruled_out: 7, unrelated: 8 };
  const rows = accountsHere().sort((a, b) => (source ? order[a.link] - order[b.link] : 0) || a.name.localeCompare(b.name));
  // One line: how many accounts, and which. What the statuses mean is in their tooltips.
  const total = `<b>${plural(rows.length, 'CRM facility account')}</b> · `;
  const brand = h(operatorBrand());
  const lede = everyone() ? `${total}Website comparisons are available for ${h(S.operator.name)}.`
    : source ? `<b>${rows.length} of ${S.counts.facilityAccounts} CRM accounts</b> · Includes accounts filed under ${brand} and accounts that evidence connects to ${brand}, regardless of their CRM parent.`
    : scope().key === 'none' ? `${total}No parent company is recorded.`
    : `${total}Filed under ${h(scope().name)}. No website source is connected.`;
  return renderTable({ id: 'accounts', columns, rows, rowId: (a) => a.account_id, lede });
}

function listingsTab() {
  if (!scope().source) {
    return `<div class="empty"><b>No source connected</b><br>${scope().key === 'none' ? 'These accounts have no parent company, so there is no operator website to read.' : `No website is connected for ${h(scope().name)}, so there are no source listings and nothing is compared with one.`} Its CRM records are under <b>CRM Accounts</b>, and what is worth verifying in them is under <b>Review Queue</b>.</div>`;
  }
  const columns = [
    ...(everyone() ? [{ key: 'operator', label: 'Operator', filter: true, text: () => S.operator.name }] : []),
    { key: 'name', label: 'Community', text: (l) => l.name, html: (l) => `<b>${h(l.name)}</b><div class="sub">${h(l.street)}</div>` },
    { key: 'city', label: 'City', text: (l) => l.city },
    { key: 'state', label: 'State', filter: true, text: (l) => l.state },
    { key: 'care', label: 'Care offerings', filter: true, text: (l) => l.care.join('; ') },
    { key: 'administrator', label: 'Administrator', text: (l) => l.administrator || '—' },
    { key: 'phone', label: 'Phone', text: (l) => l.phone || '—' },
    { key: 'foundOn', label: 'Found on', filter: true, text: (l) => l.foundOn },
    { key: 'link', label: 'CRM link', filter: true, text: (l) => LISTING_LINK[l.link][0], html: (l) => badge(LISTING_LINK[l.link]) + (l.accountNames.length ? `<div class="sub">${h(l.accountNames.join('; '))}</div>` : '') },
    { key: 'agreement', label: 'Field agreement', filter: true, text: agreementOfListing, html: (l) => badge([agreementOfListing(l), toneOfAgreement(agreementOfListing(l))]) },
    { key: 'additional', label: 'Additional CRM records', filter: true, options: ['—', '1', '2', '3'], value: (l) => String(additionalCount(l) || '—'), text: additionalRecords, tip: 'Counts the CRM records shown in Compare, leaving out the confirmed account. With no confirmed account, every record counts. A dash means zero.' },
    { key: 'review', label: 'Review', filter: true, text: (l) => REVIEW[l.review][0], html: (l) => badge(REVIEW[l.review]) },
    { key: 'go', label: '', text: () => '', html: () => '<span class="btn small">Compare</span>' },
  ];
  const c = S.counts;
  return renderTable({
    id: 'listings', columns, rows: S.listings, rowId: (l) => l.id,
    lede: `${everyone() ? `Source listings come from <b>${h(S.operator.name)}</b>, the only operator with a website connected. ` : ''}Every community read from ${h(S.operator.name)}'s website (${c.listings}). ${c.listingsLinked} are linked to a CRM account, and for ${c.listingsAllAgree} of those every compared field agrees. Unconfirmed match, where some records share details and none is confirmed: ${c.listingsUnconfirmed}. No account: ${c.listingsMissing}.`,
  });
}

// ---------- review queue ----------

// The views of the queue, in the order they are shown, each with the one
// sentence that says what it holds.
const VIEWS = [
  ['all', 'All items', 'Every facility with a finding, decided or not.', 'There are no review items.'],
  ['needs', 'Needs decision', 'Facilities with something you can decide now. Open one to review it and submit your choices together.', 'Nothing needs a decision.'],
  ['verify', 'Needs verification', 'CRM data quality findings: what the CRM records alone leave in doubt, and what would settle it. None of them changes the CRM.', 'There is nothing to verify.'],
  ['approved', 'Approved', 'What was approved and what each approval did to the CRM, with one row for each account.', 'Nothing has been approved yet.'],
  ['rejected', 'Rejected', 'Proposals that were turned down, including CRM values that were kept.', 'Nothing has been rejected.'],
  ['unresolved', 'Unresolved', 'Facilities with a question that still needs more evidence.', 'Nothing is unresolved.'],
  ['history', 'History', 'What was submitted for each facility and what came of it. Decisions made one at a time are listed by facility.', 'No decisions have been recorded yet.'],
];
// The account an approval belongs to. One with no account yet stays under its
// website listing. Accounts are told apart by ID, never by name.
const groupIdOf = (e) => (e.accountId ? `acct:${e.accountId}` : `listing:${e.facilityKey}`);
const facilityOf = (e) => e.reviewKey;
// What one row stands for in each view, and what a row can hold several of. A row
// is an "item". The badges, the count above the table and the table all use this.
const ROWS = {
  all: { by: facilityOf, holds: 'finding' },
  needs: { by: facilityOf, holds: 'open choice' },
  verify: { by: facilityOf, holds: 'finding' },
  approved: { by: groupIdOf, holds: 'approval' },
  rejected: { by: (e) => e.id, holds: 'item' },
  unresolved: { by: facilityOf, holds: 'unresolved question' },
  // A submission is one row. Decisions made one at a time share a row for each facility.
  history: { by: (e) => (e.record.submission ? `submission:${e.record.submission.id}` : `single:${e.reviewKey}`), holds: 'decision' },
};
// The rows of a view: row ID to the entries in it, in the order they came.
function rowsOf(view, entries) {
  const rows = new Map();
  for (const e of entries) {
    const id = ROWS[view].by(e);
    if (!rows.has(id)) rows.set(id, []);
    rows.get(id).push(e);
  }
  return rows;
}
// "34 items · 57 approvals", or only "4 items" when every row holds one.
const countText = (view, rows, held) => `${plural(rows, 'item')}${held === rows ? '' : ` · ${plural(held, ROWS[view].holds)}`}`;
const STATUS_OF = { approve: 'approved', reject: 'rejected', unresolved: 'unresolved' };
const DECISION = { approve: ['Approved', 'ok'], reject: ['Rejected', 'muted'], unresolved: ['Unresolved', 'info'] };
// What a recorded decision came to for the CRM, and the longer sentence for it.
const OUTCOME = { applied: 'Applied to CRM', local: 'No CRM change', none: 'No CRM change', not_needed: 'No CRM change', not_sent: 'Recorded locally, not sent', failed: 'Change failed', not_attempted: 'Not attempted' };
const OUTCOME_NOTE = {
  applied: 'Applied and read back from the CRM.', local: 'Recorded in this tool. Nothing was sent to the CRM.', none: 'Nothing was sent to the CRM.',
  not_needed: 'The earlier steps had already settled this, so nothing was sent.',
  not_sent: 'Writes were switched off, so nothing was sent.', failed: 'The change did not complete.', not_attempted: 'Not attempted, because a change it relies on did not complete.',
};
// What was chosen, for a decision that was part of a submission.
const FIELDS = new Set(['parent', 'name', 'address', 'phone', 'administrator', 'care', 'status']);
const CHOICE = {
  same: () => ['Same facility', 'ok'], different: () => ['Different facility', 'muted'], unresolved: () => ['Unresolved', 'info'],
  update: (kind) => [kind === 'not_listed' ? 'Needs further investigation' : 'Update', 'ok'], keep: (kind) => [FIELDS.has(kind) ? 'Kept CRM value' : 'Left as it is', 'muted'],
};
// Agreeing with a recommended "different facility" is an approval, and the
// opposite answer declines it. The same answers to a neutral question are neither.
const onRecommendation = (d) => (d.decision === 'approve' && d.choice === 'different') || (d.decision === 'reject' && d.choice === 'same');
const chosenAs = (d, kind) => {
  if (!d.choice) return DECISION[d.decision];
  const chosen = CHOICE[d.choice](kind);
  return onRecommendation(d) ? [`${DECISION[d.decision][0]} — ${chosen[0]}`, DECISION[d.decision][1]] : chosen;
};
const recommendationNote = (d) => (!onRecommendation(d) ? ''
  : `<div>${d.decision === 'approve' ? "The reviewer approved the tool's recommendation that this is a different facility." : "The reviewer declined the tool's recommendation that this is a different facility."} This choice caused no CRM write.</div>`);

// A row of the queue is either an item the latest check still shows, or a
// recorded decision whose item has left the queue, as an applied change does.
const fromItem = (item) => ({
  ...item, id: item.key, item, record: null,
  outcome: item.status === 'apply_failed' ? OUTCOME.failed : item.decision ? OUTCOME[item.decision.applyStatus] : 'Not decided',
});
const fromRecord = (d) => ({ ...d, id: `history-${d.id}`, item: null, record: d, status: STATUS_OF[d.decision], outcome: OUTCOME[d.applyStatus] });

// A CRM data quality finding. Under an operator with a website it stays with the
// facility it belongs to. Elsewhere it is a row of its own account.
function fromAudit(f) {
  const a = S.accounts.find((x) => f.accountIds.includes(x.account_id) && inScope(x));
  const place = `${a.billing_city}, ${a.billing_state}`;
  return {
    ...f, ...(scope().source ? {} : { reviewKey: `account:${a.account_id}`, reviewName: a.name, reviewPlace: place }),
    id: f.key, audit: f, item: null, record: null, status: 'verify', stance: 'verify', outcome: 'To verify',
    accountId: a.account_id, accountName: a.name, facilityName: a.name, facilityPlace: place, crmValue: parentOf(a), siteValue: '',
  };
}

function queueViews() {
  const items = itemsHere();
  const history = historyHere();
  const current = new Set(items.map((i) => i.key));
  const verify = auditHere().map(fromAudit);
  const standing = history.filter((d) => d.standing);
  // A choice that was never attempted did not settle anything, so it is only history.
  const all = [...items.map(fromItem), ...standing.filter((d) => !current.has(d.key) && d.applyStatus !== 'not_attempted').map(fromRecord), ...verify];
  const withStatus = (...statuses) => all.filter((e) => statuses.includes(e.status));
  // An approval saved while writes were off leaves its item open. It is still an approval.
  const unsent = standing.filter((d) => d.decision === 'approve' && d.applyStatus === 'not_sent' && current.has(d.key));
  return {
    all,
    needs: withStatus('open', 'apply_failed'),
    verify,
    // Each carries the saved approval, which says what it changed.
    approved: [...withStatus('approved'), ...unsent.map(fromRecord)].map((e) => ({ ...e, approval: e.record ?? S.history.find((d) => d.id === e.item.decision.id) })),
    rejected: withStatus('rejected'),
    unresolved: withStatus('unresolved'),
    history: history.map(fromRecord),
  };
}

function queueFilterMenu(name, label, options, selected) {
  const open = ui.queue.menu === name;
  return `<span class="th"><button class="funnel ${selected.size ? 'on' : ''}" data-act="queue-menu" data-menu-name="${name}" type="button">${h(label)} ▾${selected.size ? ` ${selected.size}` : ''}</button>${open
    ? `<div class="menu" data-menu>${options.map(([value, text, n]) => `<label><input type="checkbox" data-act="queue-filter" data-menu-name="${name}" value="${h(value)}"${selected.has(value) ? ' checked' : ''}> ${h(text)} <small>${n}</small></label>`).join('')}</div>` : ''}</span>`;
}

const stepList = (steps) => (steps.length ? `<ul class="steps">${steps.map((s) => `<li>${h(s)}</li>`).join('')}</ul>` : '');
const evidenceList = (basis, evidence) => (!basis && !evidence.length ? '<p class="sub">No separate evidence for this item yet.</p>' : `<ul class="why">
  ${basis ? `<li class="agree">Identity: ${h(basis)}</li>` : ''}
  ${evidence.map((e) => `<li class="${h(e.tone)}">${h(e.text)}</li>`).join('')}
</ul>`);
const valueBoxes = (row) => `<div class="values">
  <div class="value"><small>${h(row.valueLabels[0])}</small>${h(row.crmValue)}</div>
  <div class="value site"><small>${h(row.valueLabels[1])}</small>${h(row.siteValue)}</div>
</div>`;
const onAccount = (row) => (row.accountName && row.accountName !== row.facilityName ? `on ${row.accountName}` : '');
const findingCell = (row) => `${h(row.title)}<div class="sub one-line">${onAccount(row) ? `${h(onAccount(row))} · ` : ''}${h(row.crmValue)} → ${h(row.siteValue)}</div>`;

const outcomeText = (outcome) => `<span class="outcome">· ${h(outcome)}</span>`;
const approvedAs = (e) => `${badge(onRecommendation(e.approval) ? chosenAs(e.approval, e.kind) : STATUS.approved)} ${outcomeText(e.outcome)}`;
const statusCell = (e) => {
  if (e.record) return `${badge(chosenAs(e.record, e.kind))} ${outcomeText(e.outcome)}<div class="sub">${h(when(e.record.decidedAt))}</div>`;
  const decided = ['approved', 'rejected', 'unresolved'].includes(e.status);
  const under = decided ? h(when(e.decision.decidedAt)) : e.status === 'open' || e.status === 'apply_failed' ? badge(STANCE[e.stance]) : '';
  return `${badge(decided ? chosenAs(e.decision, e.kind) : STATUS[e.status])}${decided ? ` ${outcomeText(e.outcome)}` : ''}<div class="sub">${under}</div>`;
};

// The one line that says why an item stands where it does, when anything does.
function shortReason(e) {
  if (e.record) return e.record.reason;
  const { item } = e;
  if (item.status === 'apply_failed') return `The change did not complete. ${item.decision.error ?? ''}`;
  if (item.status === 'waiting') return item.waitingOn;
  return item.decision?.reason || item.reopened || (item.matchOpen ? item.match?.reason : '') || '';
}

// One compact row each, with its details in a second row that is drawn only
// while it is open. The button in the first cell is what the keyboard uses; the
// rest of the row also answers to the mouse. A column is [heading, class].
function queueTable(columns, rows, kind = '') {
  const body = rows.map(({ id, name, cells, detail }) => {
    const open = ui.queue.open.has(id);
    return `<tr class="clickable${open ? ' open' : ''}" data-act="queue-toggle" data-id="${h(id)}">
      <td><button class="toggle" id="row-${h(id)}" data-act="queue-toggle" data-id="${h(id)}" type="button" aria-expanded="${open}" aria-label="Details: ${h(name)}">${open ? '▾' : '▸'}</button></td>
      ${cells.map((cell) => `<td>${cell}</td>`).join('')}
    </tr>${open ? `<tr class="detail"><td colspan="${columns.length + 1}">${detail()}</td></tr>` : ''}`;
  }).join('');
  return `<div class="tablewrap"><table class="queue ${kind}">
    <colgroup><col class="c-toggle">${columns.map(([, cls]) => `<col class="${cls}">`).join('')}</colgroup>
    <thead><tr><th aria-label="Details"></th>${columns.map(([heading]) => `<th>${h(heading)}</th>`).join('')}</tr></thead>
    <tbody>${body}</tbody></table></div>`;
}

const detailOf = (e) => (e.item ? itemHtml(e.item) : historyHtml(e.record));
const reasonCell = (e) => `<div class="clamp">${h(shortReason(e) || '—')}</div>`;
const tally = (list, pick) => list.reduce((m, e) => m.set(pick(e), (m.get(pick(e)) ?? 0) + 1), new Map());
const needsDecision = (e) => ['open', 'apply_failed'].includes(e.status);

// What tells one account row from another with the same name: its address and ID.
function accountCell(group) {
  const [first] = group.entries;
  if (!group.accountId) {
    return { name: first.facilityName, html: `<b>${h(first.facilityName)}</b><div class="sub">${h(first.facilityPlace)}</div><div class="sub">Website listing with no CRM account</div>` };
  }
  const a = S.accounts.find((x) => x.account_id === group.accountId);
  const name = a?.name ?? first.accountName ?? first.facilityName;
  const place = a ? [a.billing_street, a.billing_city, a.billing_state].filter(Boolean).join(', ') : first.facilityPlace;
  return { name, html: `<b>${h(name)}</b><div class="sub">${h(place)}</div><div class="sub">${h(group.accountId)}</div>` };
}

// The values an approval changes, one line a field. One that changes nothing
// shows the value that was left as it is.
function valueLines(d, side) {
  if (!d.changes.length) return side === 'before' ? h(d.crmValue) : '<span class="sub">Left unchanged</span>';
  return d.changes.map((c) => `<div><span class="sub">${h(c.field)}</span><br>${h(c[side] ?? 'Not recorded')}</div>`).join('');
}

// How an approval was checked, in the words recorded at the time.
function verification(d) {
  if (d.applyStatus !== 'applied') return `<div class="sub">${h(OUTCOME_NOTE[d.applyStatus])}</div>`;
  const lines = d.steps.filter((step) => /^(Read back|Found)|already/.test(step));
  return `${badge(['Verified', 'ok'])}${(lines.length ? lines : d.steps).map((line) => `<div class="sub">${h(line)}</div>`).join('')}`;
}

// Approved shows one row per account. Filters have already been applied, so a
// row holds, and counts, only the approvals that match.
function approvedTable(shown) {
  const groups = [...rowsOf('approved', shown)].map(([id, entries]) => ({ id, accountId: entries[0].accountId ?? null, entries }));
  const newest = (g) => Math.max(...g.entries.map((e) => e.approval.id));
  const list = groups.sort((a, b) => newest(b) - newest(a));
  const rows = list.map((group) => {
    const account = accountCell(group);
    const inTime = [...group.entries].sort((a, b) => a.approval.id - b.approval.id);
    // Changes that reached the CRM are named first.
    const outcomes = [...tally([...inTime].sort((a, b) => (b.outcome === OUTCOME.applied) - (a.outcome === OUTCOME.applied)), approvedAs)];
    // A change to the CRM is what the row is named for, when there is one.
    const first = inTime.find((e) => e.approval.changes.length) ?? inTime[0];
    const cells = [
      account.html,
      // One line for each outcome, so a row with both says so.
      outcomes.map(([label, n]) => `<div>${label}${outcomes.length > 1 ? ` <span class="sub">(${n})</span>` : ''}</div>`).join(''),
      `${h(first.approval.summary)}${inTime.length > 1 ? ` + ${inTime.length - 1} more` : ''}<div class="sub">${plural(inTime.length, 'approval')}</div>`,
      h(when(inTime.at(-1).approval.decidedAt)),
    ];
    const detail = () => queueTable([['Approval', 'c-change'], ['Status', 'c-outcome'], ['Before', ''], ['After', ''], ['Verification', 'c-verify']],
      inTime.map((e) => ({ id: e.id, name: `${e.facilityName}, ${e.title}`, cells: [
        `${h(e.approval.summary)}<div class="sub">${h(e.title)}${e.facilityName !== account.name ? ` · for ${h(e.facilityName)}` : ''}</div><div class="sub">${h(when(e.approval.decidedAt))}</div>`,
        approvedAs(e), valueLines(e.approval, 'before'), valueLines(e.approval, 'after'), verification(e.approval),
      ], detail: () => detailOf(e) })), 'inner');
    return { id: group.id, name: account.name, cells, detail };
  });
  return {
    count: countText('approved', rows.length, shown.length),
    html: queueTable([['Account', 'c-account'], ['Status', 'c-status'], ['Decision', ''], ['Last approved', 'c-date']], rows, 'grouped'),
  };
}

// ---------- one facility, one review ----------

const rowIdOf = (facility) => `facility:${facility}`;
// An account that a submission is still to create has a stand-in ID, "new:" and the listing.
const accountTag = (id, name) => (id?.startsWith('new:') ? `${h(name)} <span class="sub">new account</span>` : `${h(name ?? S.accounts.find((a) => a.account_id === id)?.name ?? '')}${id ? ` <span class="sub">${h(id)}</span>` : ''}`);

// What is chosen on screen for a facility. Nothing is chosen to begin with.
//   answers  account ID to 'same', 'different' or 'unresolved'
//   keep     the account to keep when there are duplicates, or 'both'
//   choices  item key to { choice, fingerprint }
//   editing  settled items the reviewer has reopened
//   seen     the latest preview, and seenFor the answers it was made for
function draftOf(facility) {
  if (!ui.reviews.has(facility)) ui.reviews.set(facility, { answers: {}, keep: null, choices: {}, note: '', editing: new Set(), seen: null, seenFor: null, asked: null, error: null, notice: null, id: null });
  return ui.reviews.get(facility);
}

const askOf = (draft) => JSON.stringify([ui.version, draft.answers, draft.keep]);

// Asks the server what the answers on screen lead to. It records nothing.
async function look(facility) {
  const draft = draftOf(facility);
  const asked = askOf(draft);
  if (draft.asked === asked) return;
  draft.asked = asked;
  try {
    const seen = await api('/api/review/preview', { facility, answers: draft.answers, keep: draft.keep, review: S.review.id });
    if (draft.asked !== asked) return;
    draft.seen = seen;
    draft.seenFor = asked;
    // A choice made on values that have since changed is not carried over.
    for (const item of seen.items) {
      if (!draft.choices[item.key] || draft.choices[item.key].fingerprint === item.fingerprint) continue;
      delete draft.choices[item.key];
      draft.notice = `"${item.title}" changed since you chose, so that choice was cleared.`;
    }
  } catch (error) {
    if (draft.asked !== asked) return;
    // An answer that no longer fits is cleared, and the review is shown as it is now.
    if (error.status && (Object.keys(draft.answers).length || draft.keep)) {
      draft.answers = {};
      draft.keep = null;
      draft.notice = `${error.message} Your match answers were cleared.`;
    } else draft.error = error instanceof TypeError ? 'The dashboard server did not answer. Check that it is running.' : error.message;
  }
  render();
}

const reviewable = (draft, item) => ['open', 'apply_failed', 'unresolved'].includes(item.status) || draft.editing.has(item.key);
// The preview, sorted into the parts of the review.
function partsOf(draft) {
  const items = draft.seen.items;
  const at = (test) => items.filter((i) => test(i));
  const duplicates = at((i) => i.kind === 'duplicate');
  // A step that relies on another is offered while that one can still be chosen.
  const offered = (i) => i.when === 'now' || (i.when === 'with' && reviewable(draft, items.find((x) => x.key === i.after)));
  return {
    matches: at((i) => i.kind === 'possible_match' && (reviewable(draft, i) || draft.answers[i.accountId])),
    duplicates: draft.seen.keep.options.length && (draft.keep || duplicates.some((i) => reviewable(draft, i))) ? duplicates : [],
    fields: at((i) => offered(i) && !['possible_match', 'duplicate'].includes(i.kind) && reviewable(draft, i)),
    later: at((i) => !offered(i)),
  };
}

// Whether the step an item relies on is chosen. Until it is, there is nothing to choose.
function ready(draft, item) {
  if (!item.after) return true;
  const first = draft.seen.items.find((i) => i.key === item.after);
  return first.kind === 'duplicate' ? !!draft.keep && draft.keep !== 'both' : draft.choices[first.key]?.choice === 'update';
}

// The choices on screen as a submission carries them out, in the same order.
function stepsOf(draft) {
  const { matches, duplicates, fields } = partsOf(draft);
  const place = (s) => draft.seen.order.indexOf(s.item.kind);
  const steps = [
    ...matches.filter((i) => draft.answers[i.accountId]).map((item) => ({ item, choice: draft.answers[item.accountId] })),
    ...fields.filter((i) => ready(draft, i) && ['update', 'keep', 'unresolved'].includes(draft.choices[i.key]?.choice)).map((item) => ({ item, choice: draft.choices[item.key].choice })),
    ...(draft.keep ? duplicates.map((item) => ({ item, choice: draft.keep === 'both' ? 'keep' : 'update' })) : []),
  ].sort((a, b) => place(a) - place(b) || a.item.key.localeCompare(b.item.key));
  return steps.filter((s) => !s.item.after).flatMap((s) => [s, ...steps.filter((f) => f.item.after === s.item.key)]);
}
function noteNeeded(draft, steps) {
  if (steps.some((s) => s.choice === 'unresolved' && s.item.kind === 'possible_match')) return 'required, to say what evidence is still needed';
  if (steps.some((s) => s.choice === 'unresolved')) return 'required, because something is left unresolved';
  const { recommended } = draft.seen.keep;
  if (steps.some((s) => (s.choice === 'keep' && s.item.stance === 'change') || (s.choice === 'same' && s.item.stance === 'different') || (s.item.kind === 'duplicate' && s.choice === 'update' && recommended && recommended !== draft.keep))) return 'required, because a choice goes against a recommendation';
  return '';
}

const option = (act, facility, key, value, label, checked, hint = '', off = false) => `<label class="opt${checked ? ' on' : ''}${off ? ' off' : ''}" data-act="opt"><input type="radio" id="${h(`${act}|${facility}|${key}|${value}`)}" name="${h(`${act}|${facility}|${key}`)}" data-act="${act}" data-facility="${h(facility)}" data-key="${h(key)}" value="${h(value)}"${checked ? ' checked' : ''}${off ? ' disabled' : ''}> <span>${label}${hint ? `<small>${hint}</small>` : ''}</span></label>`;

const UPDATE_LABEL = { create_account: 'Create account', not_listed: 'Needs further investigation', possible_successor: 'Link the records', contact_move: 'Move contact' };
const updateLabel = (item) => (item.status === 'apply_failed' ? 'Retry' : item.action.type === 'chow' || item.action.requireBillingHold ? 'Record ownership change' : item.action.type === 'create_contact' ? 'Add' : UPDATE_LABEL[item.kind] ?? 'Update');
const keepLabel = (item) => (item.kind === 'create_account' ? 'Do not create' : item.after && item.action.type === 'create_contact' ? 'Do not add' : FIELDS.has(item.kind) && item.action.type !== 'chow' ? 'Keep CRM value' : 'Leave as it is');

// Who or what a waiting step is about: the contact to move, or the published value.
const personOf = (item) => (item.kind === 'contact_move' ? item.crmValue : item.siteValue);

// What an answer to a match question would open up.
function opened(list) {
  if (!list.length) return '<span class="sub">Nothing more to choose.</span>';
  const now = list.filter((i) => i.when === 'now');
  const then = list.filter((i) => i.when === 'with');
  const later = list.filter((i) => i.when === 'later');
  const line = (i) => `<li>${h(i.title)}<span class="sub">${i.accountId ? ` on ${accountTag(i.accountId, i.accountName)}` : ''}: ${h(i.crmValue)} → ${h(i.siteValue)}${i.brings ? `, with ${h(i.brings.siteValue)} as Administrator` : ''}</span></li>`;
  return `${now.length ? `<ul>${now.map(line).join('')}</ul>` : ''}${then.length ? `<div class="sub">And after that, in the same submission:</div><ul>${then.map(line).join('')}</ul>` : ''}${later.length ? `<div class="sub">Only later:</div><ul>${later.map(line).join('')}</ul>` : ''}`;
}

// The records the evidence ruled out for a facility: a result to read, with nothing to answer.
const ruledOutHtml = (facility) => S.ruledOut.filter((r) => r.reviewKey === facility).map((r) => `<div class="question">
  <h5><span>${accountTag(r.accountId, r.accountName)} is a different facility from ${h(r.facilityName)}</span> ${badge(ACCOUNT_LINK.ruled_out_automatically)}</h5>
  <p class="sub">Settled by the evidence, so there is nothing to decide here. This CRM record is not changed.</p>
  ${evidenceList(null, r.evidence)}
  ${earlierNotes(S.history.filter((d) => d.key === r.key))}
</div>`).join('');

function matchHtml(item, draft, facility) {
  const answer = draft.answers[item.accountId];
  const { same, different } = draft.seen.whatIf[item.accountId];
  return `<div class="question">
    <h5><span>Is ${accountTag(item.accountId, item.accountName)} the same facility as ${h(item.facilityName)}?</span> ${item.match && item.matchOpen ? badge(ACCOUNT_LINK[item.match.kind]) : ''}${item.stance === 'different' ? ` ${badge(STANCE.different)}` : ''}</h5>
    ${stateNotes(item)}
    ${evidenceList(null, item.evidence)}
    <div class="ifs">
      <div><b class="label">If it is the same, you can choose</b>${same ? opened(same) : '<span class="sub">Not offered. This record already stands for another community.</span>'}</div>
      <div><b class="label">If it is different, you can choose</b>${opened(different)}</div>
    </div>
    <div class="opts" role="radiogroup" aria-label="Match answer for ${h(item.accountName)}">
      ${same ? option('answer', facility, item.accountId, 'same', 'Same facility', answer === 'same') : ''}
      ${option('answer', facility, item.accountId, 'different', 'Different facility', answer === 'different', item.stance === 'different' ? 'Recommended' : '')}
      ${option('answer', facility, item.accountId, 'unresolved', 'Leave unresolved for further investigation', answer === 'unresolved', 'The question stays open until there is more evidence. The CRM record stays as it is.')}
    </div>
  </div>`;
}

// Both records of a duplicate, and which one stays in use.
function keepHtml(duplicates, draft, facility) {
  const { options, recommended } = draft.seen.keep;
  const records = options.map((id) => draft.seen.comparison.records.find((r) => r.account.account_id === id));
  const cells = (get) => records.map((r) => `<td>${get(r)}</td>`).join('');
  const parent = (a) => (a.parent_name || '').replace(' (Parent Account)', '') || '(none)';
  return `<div class="question">
    <h5>Which record should be kept?</h5>
    <p class="sub">These records stand for the same facility. The ones that are not kept are marked as duplicates and set to Inactive. Nothing is deleted. The field choices below are for the record that is kept.</p>
    <div class="compare"><table><thead><tr><th></th>${records.map((r) => `<th>${h(r.account.name)}<small>${h(r.account.account_id)}</small>${r.account.account_id === recommended ? badge(['Recommended to keep', 'ok']) : ''}</th>`).join('')}</tr></thead><tbody>
      <tr><td>Address</td>${cells((r) => h(`${r.account.billing_street}, ${r.account.billing_city}, ${r.account.billing_state} ${r.account.billing_zip}`))}</tr>
      <tr><td>Parent company</td>${cells((r) => h(parent(r.account)))}</tr>
      <tr><td>Phone</td>${cells((r) => h(r.account.phone || '(none)'))}</tr>
      <tr><td>Contacts</td>${cells((r) => h(r.contacts.map((c) => `${c.name} (${c.title || 'no title'})`).join('; ') || '(none)'))}</tr>
      <tr><td>CRM status</td>${cells((r) => h(r.account.status))}</tr>
      <tr><td>Billing</td>${cells((r) => billingText(r.account))}</tr>
      <tr><td>Why it is linked</td>${cells((r) => h(r.basis))}</tr>
    </tbody></table></div>
    ${duplicates.map((i) => `${stateNotes(i)}${evidenceList(null, i.evidence)}`).join('')}
    <div class="opts" role="radiogroup" aria-label="Which record to keep">
      ${records.map((r) => option('keep', facility, 'keep', r.account.account_id, `Keep ${accountTag(r.account.account_id, r.account.name)}`, draft.keep === r.account.account_id, `marks ${h(records.filter((x) => x !== r).map((x) => `${x.account.name} (${x.account.account_id})`).join(', '))} as a duplicate`)).join('')}
      ${option('keep', facility, 'keep', 'both', 'Leave both as they are', draft.keep === 'both', 'no CRM change')}
    </div>
  </div>`;
}

// The choices for one item, with what it waits for or why it failed.
function choiceHtml(item, draft, facility) {
  const off = !ready(draft, item);
  const first = item.after && draft.seen.items.find((i) => i.key === item.after);
  const chosen = off ? null : draft.choices[item.key]?.choice;
  const pick = (value, label) => option('choose', facility, item.key, value, label, chosen === value, '', off);
  const needs = first && (first.kind === 'duplicate' ? `Choose which record to keep first. This follows once ${first.accountName} is marked as a duplicate.` : `Choose "${updateLabel(first)}"${first.accountName ? ` on ${first.accountName}` : ''} first. This follows once that is confirmed in the CRM.`);
  return `${item.status === 'apply_failed' ? `<div class="error">${h(item.decision.error ?? '')}</div>` : ''}<div class="opts stacked" role="radiogroup" aria-label="Choice for ${h(item.title)}">
          ${item.action.type === 'none' ? '' : pick('update', updateLabel(item))}${pick('keep', keepLabel(item))}${item.kind === 'possible_successor' ? pick('unresolved', 'Leave unresolved') : ''}${pick('later', 'Decide later')}</div>${off ? `<div class="sub needs">${h(needs)}</div>` : ''}`;
}
// What the two billing figures mean for an ownership change. held is true when
// both conditions are met, false when one is known not to be, and null when a
// missing figure leaves it open. The rule itself is applied in findings.js.
function billingReading(account) {
  const revenue = figure(account?.lifetime_revenue);
  const balance = figure(account?.outstanding_ar);
  if (revenue > 0 && balance > 0) return { held: true, text: 'It has lifetime revenue and an outstanding balance.' };
  const lacks = [revenue !== null && revenue <= 0 && 'lifetime revenue', balance !== null && balance <= 0 && 'outstanding balance'].filter(Boolean);
  if (lacks.length) return { held: false, text: `It has ${revenue > 0 ? 'lifetime revenue but ' : balance > 0 ? 'an outstanding balance but ' : ''}no ${lacks.join(' and no ')}.` };
  const missing = [revenue === null && 'lifetime revenue', balance === null && 'outstanding balance'].filter(Boolean);
  return { held: null, text: `The ${missing.join(' and ')} ${missing.length > 1 ? 'are' : 'is'} not available, so the billing rule cannot be confirmed here. Check the CRM before choosing.` };
}
// An ownership change: the account's billing figures, what is proposed because
// of them, and the choice. e is an item under review, or a settled entry of the queue.
function ownershipHtml(e, draft, facility, settled = false) {
  const account = draft.seen.comparison?.records.find((r) => r.account.account_id === e.accountId)?.account ?? S.accounts.find((a) => a.account_id === e.accountId);
  const { held, text } = billingReading(account);
  const done = settled && e.record?.applyStatus === 'applied';
  const set = e.action?.set ?? {};
  const type = e.action ? (e.action.type === 'chow' ? 'create' : e.action.requireBillingHold ? 'link' : set.parent_id ? 'direct' : 'other')
    : { 'Record ownership change': 'create', 'Update parent company': 'direct' }[e.summary] ?? 'other';
  const [from, to] = [`<b>${h(e.crmValue)}</b>`, `<b>${h(e.siteValue)}</b>`];
  const plan = {
    create: ['Both billing conditions are met, so the old account is kept', [
      `The old account stays under ${from} for billing.`,
      `A new account ${done ? 'was' : 'is'} created under ${to}.`,
      `The old account ${done ? 'was' : 'is'} linked to the new one.`]],
    link: ['Both billing conditions are met, so the old account is kept', [
      `The old account stays under ${from} for billing.`,
      `It is linked to the account that already exists under ${to}. Nothing is created.`]],
    direct: [held === null && !settled ? 'The billing rule cannot be confirmed' : 'The two billing conditions are not both met, so the parent is corrected directly', [
      `The parent of this account ${done ? 'was changed' : 'changes'} from ${from} to ${to}.`,
      `It stays the same account and keeps its billing history. No account ${done ? "was" : "is"} created.`]],
    other: ['What is proposed', [h(e.effect)]],
  }[type];
  // Figures are from the latest check. After a decision they may no longer be the ones it rested on.
  const moved = settled && type !== 'other' && held !== (type !== 'direct');
  const evidence = settled ? [] : e.evidence.filter((x) => !x.text.startsWith('Billing check:'));
  return `<div class="${settled ? 'question ' : ''}ownership">
    <h5><span>${h(KIND.parent)}</span> <span class="sub">${h(e.title)}</span> ${settled ? '' : e.status === 'open' ? badge(STANCE[e.stance]) : badge(STATUS[e.status])}</h5>
    <div class="own">
      <div>
        <b class="label">CRM account</b><div>${accountTag(e.accountId, e.accountName)}</div>
        <dl class="figures"><div><dt>Lifetime revenue</dt><dd>${dollars(account?.lifetime_revenue)}</dd></div><div><dt>Outstanding balance</dt><dd>${dollars(account?.outstanding_ar)}</dd></div></dl>
        ${settled ? '<div class="sub">Figures from the latest check.</div>' : ''}
      </div>
      <div>
        <b class="label">${settled ? (done ? 'What was done' : 'What was proposed') : 'Proposed change'}</b>
        <b>${plan[0]}</b>
        <div>${moved ? 'The figures have changed since this was decided.' : text}</div>
        <ul>${plan[1].map((line) => `<li>${line}</li>`).join('')}</ul>
      </div>
      <div><b class="label">${settled ? 'Recorded decision' : 'Your choice'}</b>${settled ? statusCell(e) : choiceHtml(e, draft, facility)}</div>
    </div>
    ${settled ? '' : `${evidenceList(e.basis, evidence)}${e.caveat ? `<div class="caveat">${h(e.caveat)}</div>` : ''}${stateNotes(e)}`}
  </div>`;
}
function fieldsHtml(fields, draft, facility) {
  return queueTable([['Field', 'c-field'], ['In the CRM', ''], ['On the website', ''], ['Your choice', 'c-choice']], fields.map((item) => {
    return {
      id: `why:${item.key}`, name: item.title,
      cells: [
        `<b>${item.after ? '↳ ' : ''}${h(item.title)}</b><div class="sub">${item.accountId ? `on ${accountTag(item.accountId, item.accountName)}` : 'no CRM account yet'}</div>${item.status === 'open' ? badge(STANCE[item.stance]) : badge(STATUS[item.status])}`,
        `${item.valueLabels[0] === 'CRM' ? '' : `<div class="sub">${h(item.valueLabels[0])}</div>`}${h(item.crmValue)}`,
        `${item.valueLabels[1] === 'Website' ? '' : `<div class="sub">${h(item.valueLabels[1])}</div>`}${h(item.siteValue)}${item.brings ? `<div class="sub">Administrator: ${h(item.brings.siteValue)}</div>` : ''}`,
        choiceHtml(item, draft, facility),
      ],
      detail: () => `<div class="why-box">${whyHtml(item)}</div>`,
    };
  }), 'inner choices');
}

// The records that creating an account makes, field by field.
function newAccountHtml(item) {
  const a = item.action.account;
  const row = (label, value) => `<div><dt>${label}</dt><dd>${h(value || '(none published)')}</dd></div>`;
  return `<b>${h(item.change.summary)}</b> for ${h(item.facilityName)}. <span class="sub">An account already in the CRM with this name and address is used instead of making a second one.</span>
    <dl class="new-record">${row('Name', a.name)}${row('Parent company', S.operator.name)}${row('Address', `${a.billing_street}, ${a.billing_city}, ${a.billing_state} ${a.billing_zip}`)}${row('Phone', a.phone)}${row('Care type', a.care_type)}${row('CRM status', a.status)}
      ${item.brings ? `<div class="contact"><dt>Administrator</dt><dd>${h(item.brings.action.contact.name)} <span class="sub">Added as a contact once the account is confirmed in the CRM.</span></dd></div>` : `<div class="contact"><dt>Administrator</dt><dd><span class="sub">None published, so no contact is added.</span></dd></div>`}</dl>`;
}

// What one step does, in the values it reads and writes.
function stepHtml({ item, choice }, draft, steps) {
  const on = item.accountId ? accountTag(item.accountId, item.accountName) : h(item.facilityName);
  if (choice === 'same') return `Record that ${on} is <b>${h(item.facilityName)}</b>. This alone changes nothing in the CRM.`;
  if (choice === 'different' && item.stance === 'different') return `<b>Approve the recommendation</b> that ${on} is <b>a different facility</b> from ${h(item.facilityName)}. This alone changes nothing in the CRM.`;
  if (choice === 'different') return `Record that ${on} is <b>a different facility</b> from ${h(item.facilityName)}. This alone changes nothing in the CRM.`;
  if (choice === 'unresolved' && item.kind === 'possible_match') return `<b>Leave unresolved for further investigation</b>: whether ${on} is ${h(item.facilityName)}. The identity question stays open under Unresolved, and more evidence is needed to settle it. This CRM record stays as it is.`;
  if (choice === 'unresolved') return `Leave "${h(item.title)}" on ${on} <b>unresolved</b>. No CRM change.`;
  if (choice === 'keep') return item.kind === 'duplicate' ? `Leave ${on} as it is. No CRM change.` : `${FIELDS.has(item.kind) ? `Keep the CRM ${h(KIND[item.kind].toLowerCase())} <b>${h(item.crmValue)}</b>` : `Leave "${h(item.title)}" as it is`} on ${on}. No CRM change.`;
  const relies = item.kind === 'duplicate' && steps.some((s) => s.choice === 'update' && s.item.accountId === draft.keep && ['parent', 'status'].includes(s.item.kind));
  const first = item.after && steps.find((s) => s.item.key === item.after);
  const moved = item.metBy && steps.some((s) => s.item.key === item.metBy && s.choice === 'update');
  if (item.action.type === 'create_account') return newAccountHtml(item);
  const what = item.action.type === 'chow' || item.kind === 'not_listed' ? h(item.effect)
    : item.change.changes.map((c) => `${h(c.field)}: ${c.before === null ? '' : `${h(c.before)} → `}<b>${h(c.after)}</b>`).join(' · ');
  return `<b>${h(item.change.summary)}</b> on ${on}. ${what}${relies ? ' <span class="sub">Only attempted if the parent and status changes on the record you keep complete.</span>' : ''}${first ? ` <span class="sub">Only attempted once "${h(first.item.change.summary)}" is confirmed in the CRM.</span>` : ''}${moved ? ' <span class="sub">Not needed if the contact move before it completes: that contact is used and no second one is added.</span>' : ''}`;
}

function reviewHtml(facility) {
  const draft = draftOf(facility);
  if (!draft.seen) return `<div class="review"><p class="sub">${draft.error ? `<span class="error">${h(draft.error)}</span>` : 'Reading the evidence…'}</p></div>`;
  const { matches, duplicates, fields, later } = partsOf(draft);
  const steps = stepsOf(draft);
  const chosen = new Set(steps.map((s) => s.item.key));
  const undecided = [...matches, ...duplicates, ...fields].filter((i) => !chosen.has(i.key) && needsDecision(i) && ready(draft, i));
  const busy = ui.busy.has(rowIdOf(facility)) || draft.seenFor !== askOf(draft);
  const wanted = (i) => ['change', 'keep'].includes(i.stance) && i.status === 'open';
  const recommended = fields.filter((i) => wanted(i) && (ready(draft, i) || fields.some((f) => f.key === i.after && wanted(f) && f.stance === 'change')));
  const { comparison } = draft.seen;
  const showing = new Set(draft.seen.items.filter((i) => [...matches, ...duplicates, ...fields, ...later].includes(i)).map((i) => i.key));
  const settled = queueViews().all.filter((e) => e.reviewKey === facility && !e.audit && !needsDecision(e) && e.status !== 'waiting' && !showing.has(e.key));
  const required = noteNeeded(draft, steps);
  const changes = steps.filter((s) => s.choice === 'update').reduce((n, s) => n + (s.item.brings ? 2 : 1), 0);
  const asks = matches.length || duplicates.length || fields.length;
  // The evidence comes first, then any question that decides which record this is
  // about, then every field choice in one section, then what submitting does.
  // An ownership change has its own block there, with the billing figures it rests on.
  const owns = (i) => i.kind === 'parent';
  const others = fields.filter((i) => !owns(i));
  const all = recommended.length > 1 ? ` <button class="btn small" data-act="select-recommended" data-facility="${h(facility)}" type="button">Select the ${recommended.length} recommended${recommended.some(owns) ? ", ownership included" : ""}</button>` : '';

  return `${facilityBar(facility)}<div class="review">
    ${comparison && comparison.records.length ? `<b class="label evidence">Evidence: the website listing beside each CRM record</b>${comparisonTable(comparison, null)}` : ''}
    ${draft.notice ? `<div class="notice">${h(draft.notice)}</div>` : ''}
    ${ruledOutHtml(facility)}
    ${matches.map((i) => matchHtml(i, draft, facility)).join('')}
    ${duplicates.length ? keepHtml(duplicates, draft, facility) : ''}
    ${fields.length ? `<div class="question choices"><h5>What should happen to each field?${all}</h5>
      ${fields.filter(owns).map((i) => ownershipHtml(i, draft, facility)).join('')}
      ${others.length ? fieldsHtml(others, draft, facility) : ''}</div>` : ''}
    ${later.length ? `<div class="question"><h5>Waiting on something else</h5><ul class="why">${later.map((i) => `<li class="info"><b>${h(i.title)}</b> ${h(personOf(i))} <span class="sub">${h(i.waitingOn ?? `Follows from "${draft.seen.items.find((x) => x.key === i.after).change.summary}", which is already decided. Change that choice to include this.`)}</span></li>`).join('')}</ul></div>` : ''}
    ${asks ? `<div class="question submit">
      <h5>What submitting will do</h5>
      ${steps.length ? `<ol class="plan">${steps.map((s) => `<li>${stepHtml(s, draft, steps)}</li>`).join('')}</ol>` : '<p class="sub">Nothing is chosen yet, so there is nothing to submit.</p>'}
      ${steps.length && undecided.length ? `<p class="sub">Left open: ${h(undecided.map((i) => (i.kind === 'possible_match' ? `match with ${i.accountName}` : i.title)).join(', '))}.</p>` : ''}
      ${changes && !S.mode.writes ? '<p class="notice">Writes to the CRM are switched off. The updates are recorded as not sent, and never sent later.</p>' : ''}
      <label class="label" for="note-${h(facility)}">Note for this submission <span class="needed">${h(required || 'optional')}</span></label>
      <textarea id="note-${h(facility)}" data-act="note" data-facility="${h(facility)}">${h(draft.note)}</textarea>
      ${draft.error ? `<div class="error" role="alert">${h(draft.error)}</div>` : ''}
      <div class="buttons"><button class="btn approve" data-act="submit-review" data-facility="${h(facility)}" type="button"${!steps.length || busy ? ' disabled' : ''}>${ui.busy.has(rowIdOf(facility)) ? 'Submitting…' : steps.length ? `Submit ${plural(steps.length, 'choice')}${changes ? `, ${plural(changes, 'CRM change')}` : ''}` : 'Submit'}</button>
        ${steps.length || draft.note ? `<button class="btn" data-act="clear-review" data-facility="${h(facility)}" type="button"${busy ? ' disabled' : ''}>Clear choices</button>` : ''}</div>
    </div>` : ''}
    ${settled.filter(owns).map((e) => ownershipHtml(e, draft, facility, true)).join('')}
    ${settled.length ? `<div class="question"><h5>Already decided for this facility</h5>${queueTable([['Finding', ''], ['Decision', 'c-status'], ['Note', 'c-reason']], settled.map((e) => ({ id: e.id, name: e.title, cells: [`${h(e.title)}<div class="sub">${accountTag(e.accountId, e.accountName)}</div>`, statusCell(e), reasonCell(e)], detail: () => detailOf(e) })), 'inner')}</div>` : ''}
  </div>`;
}

// CRM data quality findings of one facility. There is nothing to choose: each
// says what was seen, how much it weighs and what would confirm it.
function auditHtml(facility) {
  const list = auditHere().map(fromAudit).filter((e) => e.reviewKey === facility);
  if (!list.length) return '';
  return `<div class="review"><div class="question">
    <h5>${badge(REVIEW_TYPE.crm)} <span class="sub">To verify. Nothing here changes the CRM.</span></h5>
    ${list.map(({ audit: f }) => `<div class="finding">
      <b>${h(f.title)}</b> ${badge(PRIORITY[f.priority])} ${badge(SIGNAL[f.signal])}
      ${f.accountIds.map((id) => S.accounts.find((a) => a.account_id === id)).map((a) => `<div class="sub">${accountTag(a.account_id, a.name)} · ${h(parentOf(a) || 'No parent company')} · ${h(a.status)} · ${h(a.care_type || 'no care type')} · ${plural(a.contactCount, 'contact')}</div>`).join('')}
      <b class="label">Evidence</b>${evidenceList(null, f.evidence)}
      <b class="label">What would confirm it</b><div>${h(f.confirm)}</div>
    </div>`).join('')}
  </div></div>`;
}
// Whether the operator with a website has anything to show for this facility.
const hasReview = (facility) => itemsHere().some((i) => i.reviewKey === facility) || historyHere().some((d) => d.standing && d.reviewKey === facility);
// What comes first in All items: a billing problem, then what can be decided, then the rest by priority.
const RANK = (entries) => {
  const has = (p) => entries.some((e) => e.audit?.priority === p);
  return has('high') ? 0 : entries.some(needsDecision) ? 1 : has('medium') ? 2 : has('low') ? 3 : 4;
};

// One line for each finding. Until it is settled the line says what to decide or
// verify, and why. After that it says what was found and what came of it.
const aboutLine = (e) => (e.audit ? e.audit.about
  : e.record || ['approved', 'rejected'].includes(e.status) ? `${e.title}: ${chosenAs(e.record ?? e.decision, e.kind)[0]} · ${e.outcome}`
    : `${e.status === 'apply_failed' ? 'The last attempt did not complete. ' : ''}${e.about}`);
// Findings that come down to the same line, as three records at one address can, share it.
const aboutLines = (list) => `<ul class="lines">${[...tally(list, aboutLine)].map(([line, n]) => `<li>${h(line)}${n > 1 ? ` <span class="sub">(${n} records)</span>` : ''}</li>`).join('')}</ul>`;

// All items, Needs decision, Needs verification and Unresolved: one row for each facility. A row
// opens the whole review of that facility, whichever view it is opened from.
function facilityTable(view, shown) {
  let list = [...rowsOf(view, shown)];
  if (['all', 'verify'].includes(view)) list = list.sort(([, a], [, b]) => RANK(a) - RANK(b));
  const rows = list.map(([facility, entries]) => {
    const [first] = entries;
    const open = entries.filter(needsDecision);
    const verify = entries.filter((e) => e.audit);
    const own = entries.filter((e) => !e.audit);
    const priority = ['high', 'medium', 'low'].find((p) => verify.some((e) => e.audit.priority === p));
    const account = facility.startsWith('account:') ? S.accounts.find((a) => a.account_id === facility.slice(8)) : null;
    // What is still open comes first; what is settled is named only when nothing is.
    const live = own.filter((e) => e.item && ['unresolved', 'waiting'].includes(e.status));
    const about = [open, live, own].find((list) => list.length) ?? [];
    const others = [...tally(own.filter((e) => !needsDecision(e)), (e) => STATUS[e.status][0].toLowerCase())].map(([label, n]) => `${n} ${label}`).join(' · ');
    const records = own.length ? S.comparisons[facility]?.records.map((r) => r.account) ?? [] : [];
    const beside = own.length ? S.accounts.filter((a) => a.facilityKey === facility) : [];
    // A record that was ruled out is named as such, so it does not read as this facility's account.
    const ruledOut = new Set(S.ruledOut.filter((r) => r.reviewKey === facility && r.facilityKey === facility).map((r) => r.accountId));
    const ids = [...new Set([...records, ...beside].map((a) => a.account_id).concat(entries.map((e) => e.accountId)).filter(Boolean))];
    return {
      id: rowIdOf(facility), name: first.reviewName,
      cells: [
        `<b>${h(first.reviewName)}</b><div class="sub">${h(first.reviewPlace)}</div><div class="sub">${!account ? `Listing ${h(facility)}` : scope().source && related(account) ? 'CRM account, not on the website' : `CRM account · ${h(parentOf(account) || 'No parent company')}`}</div>`,
        `${ids.filter((id) => !ruledOut.has(id)).map((id) => `<div>${accountTag(id)}</div>`).join('') || '<div class="sub">No CRM account</div>'}${ids.filter((id) => ruledOut.has(id)).map((id) => `<div class="sub">Ruled out: ${accountTag(id)}</div>`).join('')}`,
        `${own.length ? `<div>${badge(open.length ? [plural(open.length, 'open choice'), 'warn'] : ['None to decide', 'muted'])}</div>` : ''}${verify.length ? `<div>${badge([`${verify.length} to verify`, 'info'])} ${badge(PRIORITY[priority])}</div>` : ''}<div class="sub">${h(others)}</div>`,
        `${own.length ? `<div class="about">${badge(REVIEW_TYPE.source)}${aboutLines(about)}</div>` : ''}${verify.length ? `<div class="about">${badge(REVIEW_TYPE.crm)}${aboutLines(verify)}</div>` : ''}`,
      ],
      // Opened from Needs verification, what there is to verify comes first.
      detail: () => `${view === 'verify' ? auditHtml(facility) : ''}${hasReview(facility) ? reviewHtml(facility) : `<div class="facility-bar"><span class="spacer"></span><button class="btn small" data-act="open-compare" data-kind="accounts" data-id="${h(entries[0].accountId)}" type="button">View CRM record</button></div>`}${view === 'verify' ? '' : auditHtml(facility)}`,
    };
  });
  return {
    count: countText(view, rows.length, shown.length),
    html: queueTable([['Facility', 'c-facility'], ['CRM accounts', 'c-account'], ['Status', 'c-status'], ['About', '']], rows, 'grouped facilities'),
  };
}

// What came of a decision, one line for each value it was about.
function resultLines(d) {
  if (d.kind === 'possible_match') return '<span class="sub">No CRM change</span>';
  if (['applied', 'local', 'not_needed'].includes(d.applyStatus)) return valueLines(d, 'after');
  if (d.decision !== 'approve') return '<span class="sub">Left unchanged</span>';
  return `<span class="sub">Not confirmed. It was to be:</span>${valueLines(d, 'after')}`;
}
const resultOf = (d) => (['failed', 'not_attempted'].includes(d.applyStatus)
  ? `${badge([OUTCOME[d.applyStatus], d.applyStatus === 'failed' ? 'bad' : 'warn'])}<div class="sub">${h(d.error ?? '')}</div>` : verification(d));
const aboutCell = (d) => `${h(d.title)}<div class="sub">${d.accountId ? accountTag(d.accountId, d.accountName) : h(d.facilityName)}</div>`;
const isSubmission = (id) => (d) => d.submission?.id === id;

// History: one row for each submission, newest first, and one for each facility
// whose decisions were made one at a time.
function historyTable(shown) {
  const list = [...rowsOf('history', shown)].map(([id, entries]) => {
    const matching = entries.map((e) => e.record);
    const { submission } = matching[0];
    // A submission is shown whole, also when a filter matched only part of it.
    const records = (submission ? S.history.filter(isSubmission(submission.id)) : [...matching]).sort((a, b) => a.id - b.id);
    const [first] = records;
    const latest = records.at(-1);
    const results = [...tally(records, (d) => OUTCOME[d.applyStatus])].map(([label, n]) => `${label}: ${n}`).join(' · ');
    const choices = [...tally(records, (d) => chosenAs(d, d.kind)[0])].map(([label, n]) => (n > 1 ? `${label} × ${n}` : label)).join(' · ');
    const inner = submission
      ? () => `<div class="review"><p><b class="label">Note</b>${h(first.reason || 'No note was written.')}</p>
        ${queueTable([['Choice about', 'c-change'], ['You chose', 'c-outcome'], ['Before', ''], ['After', ''], ['Result', 'c-verify']], records.map((d) => ({
          id: `history-${d.id}`, name: d.title, cells: [aboutCell(d), badge(chosenAs(d, d.kind)), valueLines(d, 'before'), resultLines(d), resultOf(d)], detail: () => historyHtml(d) })), 'inner')}
        ${submission.left.length ? `<p class="sub">Left open when this was submitted: ${h(submission.left.map((i) => `${i.title}${i.accountName ? ` (${i.accountName})` : ''}`).join(', '))}.</p>` : ''}</div>`
      : () => queueTable([['When', 'c-date'], ['Finding', ''], ['Outcome', 'c-status'], ['Reason', 'c-reason']], records.map((d) => ({
        id: `history-${d.id}`, name: d.title, cells: [
          h(when(d.decidedAt)), `${aboutCell(d)}<div class="sub one-line">${h(d.crmValue)} → ${h(d.siteValue)}</div>`,
          `${badge(DECISION[d.decision])} ${outcomeText(OUTCOME[d.applyStatus])}`, h(d.reason || 'No note was written.')], detail: () => historyHtml(d) })), 'inner');
    const failed = records.some((d) => ['failed', 'not_attempted'].includes(d.applyStatus)) || records.length < (submission?.steps ?? 0);
    return { latest: latest.id, n: records.length, row: { id, name: `${first.reviewName}, ${when(latest.decidedAt)}`, detail: inner, cells: [
      `${h(when(latest.decidedAt))}<div class="sub">${submission ? 'Submission' : 'Individual decisions'}</div>`,
      `<b>${h(first.reviewName)}</b><div class="sub">${h(first.reviewPlace)}</div>`,
      `${plural(records.length, submission ? 'choice' : 'decision')}<div class="sub">${h(choices)}</div>`,
      `${submission && failed ? badge(['Did not all complete', 'bad']) : ''}<div class="sub">${h(results)}</div>`,
    ] } };
  }).sort((a, b) => b.latest - a.latest);
  return {
    count: countText('history', list.length, list.reduce((n, r) => n + r.n, 0)),
    html: queueTable([['When', 'c-date'], ['Facility', 'c-account'], ['Choices', ''], ['Outcome', 'c-status']], list.map((r) => r.row), 'grouped'),
  };
}

// What the latest submission came to, above the queue.
function submittedHtml() {
  const records = S.history.filter(isSubmission(ui.submitted)).sort((a, b) => a.id - b.id);
  if (!records.length) return '';
  const { reviewKey, reviewName } = records[0];
  const mine = S.items.filter((i) => i.reviewKey === reviewKey);
  const open = mine.filter(needsDecision);
  const unresolved = mine.filter((i) => i.status === 'unresolved');
  const waiting = mine.filter((i) => i.status === 'waiting');
  const group = (label, tone, list, line) => (list.length ? `<div><b class="label">${badge([label, tone])}</b><ul>${list.map((x) => `<li>${line(x)}</li>`).join('')}</ul></div>` : '');
  const say = (d) => `${h(d.title)}: ${h(chosenAs(d, d.kind)[0])}${d.applyStatus === 'applied' ? ', read back and confirmed' : d.error ? `. ${h(d.error)}` : ''}`;
  const by = (...statuses) => records.filter((d) => statuses.includes(d.applyStatus));
  const missing = Math.max(0, (records[0].submission.steps ?? 0) - records.length);
  const bad = by('failed', 'not_attempted').length + missing;
  const link = S.simulator && by('applied').find((d) => d.accountId)?.accountId;
  return `<div class="submitted${bad ? ' bad' : ''}" role="status">
    <div class="facility-bar"><b>${h(reviewName)}: ${bad ? 'submitted, not everything completed' : 'submitted'}</b><span class="spacer"></span>
      ${link ? `<a href="${h(`${S.simulator.browserUrl}account/${encodeURIComponent(link)}`)}" target="_blank" rel="noopener">See it in the simulated CRM</a>` : ''}
      <button class="btn small" data-act="show-submission" type="button">View in History</button>
      ${open.length ? `<button class="btn small" data-act="open-review" data-facility="${h(reviewKey)}" type="button">Open this review</button>` : ''}
      <button class="btn small" data-act="dismiss-submission" type="button">Dismiss</button></div>
    ${missing ? `<p class="notice">This submission was interrupted. ${plural(missing, 'choice')} ${missing === 1 ? 'was' : 'were'} not carried out. What is still open can be chosen again.</p>` : ''}
    <div class="groups">${group('Succeeded', 'ok', by('applied', 'local', 'none', 'not_needed'), say)}${group('Failed', 'bad', by('failed'), say)}${group('Not attempted', 'warn', by('not_attempted'), say)}${group('Not sent', 'warn', by('not_sent'), say)}${group('Still needs review', 'warn', open, (i) => h(i.title))}${group('Unresolved', 'info', unresolved, (i) => `${h(i.title)}: ${accountTag(i.accountId, i.accountName)}`)}${group('Waiting on another change', 'muted', waiting, (i) => `${h(i.title)}: ${h(personOf(i))}. ${h(i.waitingOn)}`)}</div>
  </div>`;
}

// The facility's link state and the full comparison.
function facilityBar(key) {
  const listing = S.listings.find((l) => l.id === key);
  const account = key.startsWith('account:') ? S.accounts.find((a) => a.account_id === key.slice(8)) : null;
  if (!listing && !account) return '';
  const records = listing ? S.comparisons[key]?.records.length ?? 0 : 0;
  return `<div class="facility-bar">
    ${listing ? badge(LISTING_LINK[listing.link]) : badge(accountLink(account))}
    <span class="spacer"></span>
    <button class="btn small" data-act="open-compare" data-kind="facility" data-id="${h(key)}" type="button">${records > 1 ? `Compare ${records} CRM records` : 'Compare'}</button>
  </div>`;
}

const earlierNotes = (list) => (list.length
  ? `<b class="label">Earlier review notes</b><ul class="notes">${list.map((d) => `<li>${badge(onRecommendation(d) ? chosenAs(d, d.kind) : DECISION[d.decision])} <span class="sub">${h(when(d.decidedAt))}</span> ${h(d.reason || 'No note was written.')}</li>`).join('')}</ul>` : '');

// What went before on an item: a change that failed, a decision that no longer
// fits, and the notes that were written.
function stateNotes(item) {
  const failed = item.status === 'apply_failed'
    ? `<div class="notice bad"><b>The change did not complete.</b> ${h(item.decision.error ?? '')}${stepList(item.decision.steps)}${item.decision.stale
      ? 'Submitting it again will not change this: the record is not as it was when the item was shown. Press <b>Run Check</b> and review what it shows.'
      : 'Retry is safe: it reads the CRM first, sends only what is still missing, and never creates a record a second time.'}</div>` : '';
  const reopened = item.reopened
    ? `<div class="notice">${h(item.reopened)}${item.previous ? ` Earlier: ${h(chosenAs(item.previous, item.kind)[0])} on ${h(when(item.previous.decidedAt))}${item.previous.reason ? `, "${h(item.previous.reason)}"` : ''}.` : ''}</div>` : '';
  // The note of the decision in force is part of the earlier notes while the item is being chosen again.
  return failed + reopened + earlierNotes(S.history.filter((d) => d.key === item.key.replace('|new:', '|new|')));
}

// Why an item is there and exactly what updating does.
const whyHtml = (item) => `<b class="label">Evidence</b>
  ${evidenceList(item.basis, item.evidence)}
  <div class="effect"><b>${item.action.type === 'none' || item.kind === 'possible_match' ? 'What this means' : `Exactly what "${h(updateLabel(item))}" does`}</b>${h(item.effect)}</div>
  ${item.caveat ? `<div class="caveat">${h(item.caveat)}</div>` : ''}
  ${stateNotes(item)}`;

// An item outside its review: what it is, what was decided, and the way back to the review.
function itemHtml(item) {
  const d = item.decision;
  return `<div class="item" data-item="${h(item.key)}">
    <div>
      <h4>${h(item.title)} ${badge(STANCE[item.stance])}${onAccount(item) ? `<span class="sub">${h(onAccount(item))}</span>` : ''}</h4>
      ${valueBoxes(item)}
      ${whyHtml(item)}
    </div>
    <div><div class="decided">${d ? `<b class="label">Recorded decision</b>${badge(chosenAs(d, item.kind))} ${outcomeText(OUTCOME[d.applyStatus])} <span class="sub">${h(when(d.decidedAt))}</span>
      ${recommendationNote(d)}
      <div class="reason"><span class="sub">Review note</span><br>${h(d.reason || 'No note was written.')}</div>
      ${stepList(d.steps)}` : ''}
      <button class="btn small" data-act="change-choice" data-key="${h(item.key)}" type="button">Change this choice</button></div></div>
  </div>`;
}

// A past decision, as it was recorded, with the evidence it was given on.
function historyHtml(d) {
  const earlier = S.history.filter((x) => x.key === d.key && x.id < d.id);
  return `<div class="item">
    <div>
      <h4>${h(d.title)}${onAccount(d) ? `<span class="sub">${h(onAccount(d))}</span>` : ''}</h4>
      ${valueBoxes(d)}
      <b class="label">Evidence when this was decided</b>
      ${evidenceList(d.basis, d.evidence)}
      <div class="effect"><b>What approving was to do</b>${h(d.effect)}</div>
      ${earlierNotes(earlier)}
    </div>
    <div><div class="decided"><b class="label">Recorded decision</b>${badge(chosenAs(d, d.kind))} ${outcomeText(OUTCOME[d.applyStatus])} <span class="sub">${h(when(d.decidedAt))}</span>
      <div class="reason"><span class="sub">Review note</span><br>${h(d.reason || 'No note was written.')}</div>
      ${recommendationNote(d) || `<div>${h(OUTCOME_NOTE[d.applyStatus])}</div>`}
      ${d.error ? `<div class="notice bad">${h(d.error)}</div>` : ''}
      ${stepList(d.steps)}
      <div class="sub">CRM: ${h(d.target)}</div>
    </div></div>
  </div>`;
}

function queueTab() {
  const views = queueViews();
  // Without a website there is nothing to decide, so the views of decisions are left out.
  const offered = VIEWS.filter(([key]) => scope().source || ['all', 'verify'].includes(key));
  const [view, , sentence, empty] = offered.find(([key]) => key === ui.queue.show) ?? offered[0];
  // A badge counts the rows its view shows with no filter on.
  const countOf = (key) => rowsOf(key, views[key]).size;
  const pillsHtml = `<div class="pills">${offered.map(([key, label]) => `<button class="pill" data-act="queue-show" data-show="${key}" aria-pressed="${view === key}" type="button">${h(label)}<b>${countOf(key)}</b></button>`).join('')}</div>`;

  const needle = ui.queue.search.trim().toLowerCase();
  const base = views[view];
  const reviewType = (e) => (e.audit ? 'crm' : 'source');
  const shown = base.filter((e) => (!ui.queue.types.size || ui.queue.types.has(reviewType(e)))
    && (!ui.queue.priorities.size || ui.queue.priorities.has(e.audit?.priority))
    && (!ui.queue.kinds.size || ui.queue.kinds.has(typeOf(e)))
    && (!ui.queue.stances.size || ui.queue.stances.has(e.stance))
    && (!ui.queue.outcomes.size || ui.queue.outcomes.has(e.outcome))
    && (!ui.queue.facility || e.reviewKey === ui.queue.facility)
    && (!needle || `${e.accountId ?? ''} ${e.reviewKey} ${e.reviewName} ${e.facilityName} ${e.facilityPlace} ${e.title} ${KIND[typeOf(e)]} ${e.crmValue} ${e.siteValue} ${e.accountName ?? ''} ${e.outcome} ${REVIEW_TYPE[reviewType(e)][0]}`.toLowerCase().includes(needle)));
  const kinds = [...tally(base, typeOf)].map(([k, n]) => [k, KIND[k], n]).sort((a, b) => a[1].localeCompare(b[1]));
  const stances = [...tally(base, (e) => e.stance)].map(([k, n]) => [k, STANCE[k][0], n]);
  // "No CRM change" is always offered, so it can be picked in any view.
  const outcomes = [...new Map([['No CRM change', 0], ...tally(base, (e) => e.outcome)])].map(([k, n]) => [k, k, n]).sort((a, b) => a[1].localeCompare(b[1]));

  const types = [...tally(base, reviewType)].map(([k, n]) => [k, REVIEW_TYPE[k][0], n]);
  const priorities = Object.keys(PRIORITY).map((k) => [k, PRIORITY[k][0], base.filter((e) => e.audit?.priority === k).length]);

  const chips = [];
  if (needle) chips.push(`<button class="chip" data-act="queue-clear-search" type="button">Search: ${h(ui.queue.search)} <span>×</span></button>`);
  if (ui.queue.facility) chips.push(`<button class="chip" data-act="queue-clear-facility" type="button">Facility: ${h(views.all.find((e) => e.reviewKey === ui.queue.facility)?.reviewName ?? 'selected')} <span>×</span></button>`);
  for (const k of ui.queue.types) chips.push(`<button class="chip" data-act="queue-drop" data-menu-name="types" data-value="${h(k)}" type="button">Review type: ${h(REVIEW_TYPE[k][0])} <span>×</span></button>`);
  for (const k of ui.queue.priorities) chips.push(`<button class="chip" data-act="queue-drop" data-menu-name="priorities" data-value="${h(k)}" type="button">${h(PRIORITY[k][0])} <span>×</span></button>`);
  for (const k of ui.queue.kinds) chips.push(`<button class="chip" data-act="queue-drop" data-menu-name="kinds" data-value="${h(k)}" type="button">Type: ${h(KIND[k])} <span>×</span></button>`);
  for (const k of ui.queue.stances) chips.push(`<button class="chip" data-act="queue-drop" data-menu-name="stances" data-value="${h(k)}" type="button">Tool's position: ${h(STANCE[k][0])} <span>×</span></button>`);
  for (const k of ui.queue.outcomes) chips.push(`<button class="chip" data-act="queue-drop" data-menu-name="outcomes" data-value="${h(k)}" type="button">${view === 'approved' ? 'Status' : 'Outcome'}: ${h(k)} <span>×</span></button>`);

  let table;
  let counted;
  if (view === 'rejected') {
    // Items of one facility stay next to each other.
    const together = new Map();
    for (const e of shown) together.set(e.reviewKey, [...(together.get(e.reviewKey) ?? []), e]);
    counted = countText(view, shown.length, shown.length);
    table = queueTable([['Facility', 'c-facility'], ['Finding', 'c-finding'], ['Status or decision', 'c-status'], ['Reason', '']], [...together.values()].flat().map((e) => ({
      id: e.id, name: `${e.reviewName}, ${e.title}`,
      cells: [`<b>${h(e.reviewName)}</b><div class="sub">${h(e.reviewPlace)}</div>`, findingCell(e), statusCell(e), reasonCell(e)], detail: () => detailOf(e),
    })));
  } else {
    ({ count: counted, html: table } = view === 'approved' ? approvedTable(shown) : view === 'history' ? historyTable(shown) : facilityTable(view, shown));
  }

  const tied = scope().source ? 0 : accountsHere().filter(related).length;
  return `${pillsHtml}<p class="lede">${h(sentence)}${tied ? ` Evidence ties ${tied} of these accounts to ${h(S.operator.name)}. <button class="linkish" data-act="set-scope" data-operator="${h(S.operator.key)}" type="button">See that review</button>` : ''}</p>
    <div class="toolbar">
      <input class="search" id="search-queue" data-act="queue-search" type="search" placeholder="Search facilities and items" value="${h(ui.queue.search)}" aria-label="Search the review queue">
      ${queueFilterMenu('types', 'Review type', types, ui.queue.types)}
      ${queueFilterMenu('kinds', 'Type', kinds, ui.queue.kinds)}
      ${['all', 'verify'].includes(view) ? queueFilterMenu('priorities', 'Priority', priorities, ui.queue.priorities) : ''}
      ${view === 'verify' || !scope().source ? '' : `${queueFilterMenu('stances', "Tool's position", stances, ui.queue.stances)}
      ${queueFilterMenu('outcomes', view === 'approved' ? 'Status' : 'Outcome', outcomes, ui.queue.outcomes)}`}
      <span class="shown">${h(counted)}</span>
      <div class="chips">${chips.join('')}${chips.length ? '<button class="btn small" data-act="queue-clear-all" type="button">Clear all filters</button>' : ''}</div>
    </div>
    ${ui.submitted && scope().source && view !== 'history' ? submittedHtml() : ''}
    ${shown.length ? table : `<div class="empty">${base.length ? 'Nothing matches these filters.' : h(empty)}</div>`}`;
}

// ---------- side-by-side comparison ----------

function recordFacts(a, contacts) {
  return `<small>${h(a.account_id)} · ${h(a.status)} · ${billingText(a)}${a.chow_current_account ? ` · chow_current_account ${h(a.chow_current_account)}` : ''}${a.duplicate_of_account ? ` · duplicate_of_account ${h(a.duplicate_of_account)}` : ''}${a.note ? ` · note: ${h(a.note)}` : ''}${contacts ? ` · ${plural(contacts.length, 'contact')}` : ''}</small>`;
}

// The listing beside each CRM record that has something in common with it.
// opened is the account the panel was opened from, if any.
function comparisonTable({ listing, records }, opened) {
  const fields = ['name', 'parent', 'address', 'phone', 'administrator', 'care'];
  const labels = { name: 'Name', parent: 'Parent company', address: 'Address', phone: 'Phone', administrator: 'Administrator', care: 'Care type' };
  const site = { name: listing.name, parent: S.operator.name, address: `${listing.street}, ${listing.city}, ${listing.state} ${listing.zip}`, phone: listing.phone || '(not published)', administrator: listing.administrator || '(not published)', care: listing.care.join('; ') };
  const head = `<tr><th>Field</th><th>Website<small>${h(listing.foundOn)} · ${h(listing.path)}</small></th>${records.map((r) => `<th${r.account.account_id === opened ? ' class="opened"' : ''}>${h(r.account.name)} ${badge(roleOf(r)[0])}${roleOf(r)[1] ? `<small>${h(roleOf(r)[1])}</small>` : ''}${r.match ? `<small class="reason">${h(r.match.reason)}</small>` : ''}${recordFacts(r.account, r.contacts)}</th>`).join('')}</tr>`;
  const body = fields.map((f) => `<tr><td>${labels[f]}</td><td>${h(site[f])}</td>${records.map((r) => {
    const cell = r.fields.find((x) => x.field === f);
    return `<td class="${cell.result}">${h(cell.crm)}<small>${h(RESULT[cell.result])}${cell.note ? `. ${h(cell.note)}` : ''}</small></td>`;
  }).join('')}</tr>`).join('');
  const basis = `<tr><td>Why it is here</td><td class="sub">The website is the reference for what the operator publishes.</td>${records.map((r) => `<td>${h(r.basis)}</td>`).join('')}</tr>`;
  return `<div class="compare"><table><thead>${head}</thead><tbody>${body}${basis}</tbody></table></div>`;
}

// The row an account's website review is under.
const reviewKeyOf = (a) => S.items.find((i) => i.accountId === a.account_id)?.reviewKey ?? a.facilityKey ?? a.listingId ?? `account:${a.account_id}`;

function drawerHtml() {
  const { kind, id } = ui.drawer;
  let listingId = kind === 'listings' ? id : null;
  let account = null;
  if (kind === 'accounts') {
    account = S.accounts.find((a) => a.account_id === id);
    // Under an operator with no website the record is shown by itself.
    listingId = scope().source ? account?.listingId ?? null : null;
  }
  if (kind === 'facility') {
    if (id.startsWith('account:')) account = S.accounts.find((a) => a.account_id === id.slice(8));
    else listingId = id;
  }
  const close = '<button class="btn small close" data-act="close-drawer" type="button">Close</button>';
  const verify = (id) => (auditsOf(id).length ? `<h3>CRM data quality: to verify (${auditsOf(id).length})</h3><ul class="why">${auditsOf(id).map((f) => `<li class="info"><b>${h(f.title)}</b> ${badge(PRIORITY[f.priority])} <span class="sub">${h(f.confirm)}</span></li>`).join('')}</ul>` : '');
  const items = (facilityKey) => {
    const review = S.items.find((i) => i.facilityKey === facilityKey)?.reviewKey ?? facilityKey;
    const list = S.items.filter((i) => i.reviewKey === review);
    if (!list.length) return '<p class="sub">Nothing to review for this facility.</p>';
    return `<h3>Review items (${list.length})</h3><ul class="why">${list.map((i) => `<li class="info"><b>${h(i.title)}</b> ${badge(STATUS[i.status])} <span class="sub">${h(i.crmValue)} → ${h(i.siteValue)}</span></li>`).join('')}</ul>
      <p><button class="btn" data-act="open-review" data-facility="${h(review)}" type="button">Open this review</button></p>`;
  };
  const legend = '<div class="legend"><span><i style="background:var(--agree-bg)"></i>Agrees</span><span><i style="background:var(--differ-bg)"></i>Differs</span><span><i style="background:var(--partial-bg)"></i>Partly agrees, uncertain, or kept on purpose</span></div>';

  if (listingId && S.comparisons[listingId]) {
    const { listing, records } = S.comparisons[listingId];
    const opened = kind === 'accounts' ? id : null;
    // Why each flagged record is flagged: the label, what it means, and the record's own reason.
    const flagged = ['unconfirmed', 'unverified'].map((status) => {
      const list = records.filter((r) => r.match?.kind === status).sort((a, b) => (b.account.account_id === opened) - (a.account.account_id === opened));
      if (!list.length) return '';
      const linkedTo = list[0].match.linkedAccountName;
      return `<div class="flagged">${badge(ACCOUNT_LINK[status])} ${h(list[0].match.explanation)}${linkedTo ? ` <span class="sub">Confirmed account: ${h(linkedTo)}.</span>` : ''}
        <ul>${list.map((r) => `<li><b>${h(r.account.name)}</b>${r.account.account_id === opened ? ' <span class="sub">(the record you opened)</span>' : ''}: <b>${h(r.match.reason)}</b></li>`).join('')}</ul></div>`;
    }).join('');
    return `${close}<h2>${h(listing.name)}</h2><div class="sub">${h(`${listing.street}, ${listing.city}, ${listing.state} ${listing.zip}`)} · ${badge(LISTING_LINK[S.listings.find((l) => l.id === listingId).link])}</div>
      ${flagged}
      ${records.length ? `${comparisonTable(S.comparisons[listingId], opened)}${legend}` : '<p class="empty">Nothing in the CRM matches this community: no record in use shares its street address or its phone, and none in this city has its name or lists its administrator.</p>'}
      ${items(listingId)}${records.map((r) => verify(r.account.account_id)).join('')}`;
  }

  if (account) {
    const facilityKey = account.facilityKey ?? `account:${account.account_id}`;
    const neighbours = S.accounts.filter((a) => a.account_id !== account.account_id && a.billing_street && a.billing_zip === account.billing_zip
      && a.billing_street.toLowerCase().split(' ')[0] === account.billing_street.toLowerCase().split(' ')[0]);
    // A legacy account or a duplicate points to the account now in use. That
    // account is always shown next to it, whether or not the addresses match.
    const target = account.pointsTo ? S.accounts.find((a) => a.account_id === account.pointsTo) ?? null : null;
    // Whether there is a website that has something to say about this record.
    const own = scope().source && related(account);
    const columns = [account, ...(target ? [target] : []), ...neighbours.filter((a) => a !== target)];
    const rows = [['Name', (a) => a.name], ['Parent company', (a) => (a.parent_name || '').replace(' (Parent Account)', '') || '(none)'], ['Address', (a) => `${a.billing_street}, ${a.billing_city}, ${a.billing_state} ${a.billing_zip}`], ['Phone', (a) => a.phone], ['Care type', (a) => a.care_type], ['CRM status', (a) => a.status], ['Contacts', (a) => String(a.contactCount)]];
    return `${close}<h2>${h(account.name)}</h2><div class="sub">${badge(own ? accountLink(account) : NO_SOURCE)} ${!own ? `${parentOf(account) ? `Filed under ${h(parentOf(account))}` : 'No parent company in the CRM'}. This is the CRM record alone, with no website to compare it with.` : account.link === 'not_listed' ? 'There is no website listing to compare it with.' : account.link === 'successor' ? `It is at the same address as ${h(account.pointsToName)}, which is under ${h(S.operator.name)} but not on its website.` : account.link === 'legacy' ? `Kept for billing. The current account is <b>${h(account.pointsToName)}</b> (${h(account.pointsTo)}), linked through chow_current_account.` : account.link === 'duplicate' ? `Marked as a duplicate. The account that was kept is <b>${h(account.pointsToName)}</b> (${h(account.pointsTo)}), linked through duplicate_of_account.` : account.pointsToName ? `Points to ${h(account.pointsToName)}.` : ''}</div>
      <div class="compare"><table><thead><tr><th>Field</th>${columns.map((a) => `<th${a === account ? ' class="opened"' : ''}>${h(a.name)} ${a === account && own ? badge(accountLink(a)) : ''}${a === target ? ` ${badge([TARGET_LABEL[account.link] ?? 'Linked account', 'ok'])}` : ''}${neighbours.includes(a) ? ` ${badge(['same street number and ZIP', 'warn'])}` : ''}${recordFacts(a)}</th>`).join('')}</tr></thead>
      <tbody>${rows.map(([label, get]) => `<tr><td>${label}</td>${columns.map((a) => `<td>${h(get(a))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
      ${own ? items(facilityKey) : ''}${verify(account.account_id)}
      ${!own && related(account) ? `<p>Evidence ties this account to ${h(S.operator.name)}. <button class="btn small" data-act="open-review" data-facility="${h(reviewKeyOf(account))}" type="button">Open it under ${h(S.operator.name)}</button></p>` : ''}`;
  }
  return `${close}<p>Nothing to compare.</p>`;
}

// ---------- drawing ----------

function render() {
  hideTip();
  const active = document.activeElement;
  const focus = active && active.id ? { id: active.id, start: active.selectionStart, end: active.selectionEnd } : null;
  renderHeader();
  const view = $('#view');
  if (!S.hasSnapshot) {
    view.innerHTML = `<div class="empty">Nothing to show yet. ${S.simulator && !S.simulator.seeded ? 'Fill the simulated CRM with <b>npm run sim:seed</b>, then press <b>Run Check</b>.' : 'Press <b>Run Check</b> to read the website and the CRM.'}</div>`;
  } else {
    view.innerHTML = ui.tab === 'accounts' ? accountsTab() : ui.tab === 'listings' ? listingsTab() : queueTab();
  }
  const drawer = $('#drawer');
  drawer.hidden = !ui.drawer;
  $('#drawerBackdrop').hidden = !ui.drawer;
  if (ui.drawer && S.hasSnapshot) drawer.innerHTML = drawerHtml();
  // A review that is open asks for its preview, and is drawn again when it arrives.
  if (S.hasSnapshot && ui.tab === 'queue') {
    for (const id of ui.queue.open) if (id.startsWith('facility:') && hasReview(id.slice(9)) && document.getElementById(`row-${id}`)) look(id.slice(9));
  }
  if (focus) {
    const el = document.getElementById(focus.id);
    if (el) {
      el.focus();
      if (focus.start != null && el.setSelectionRange) { try { el.setSelectionRange(focus.start, focus.end); } catch { /* not a text field */ } }
    }
  }
}

async function runCheck() {
  if (ui.running) return;
  ui.running = true;
  ui.runError = null;
  render();
  try {
    const out = await api('/api/run', { review: S.review.id });
    adopt(out.state);
    if (out.result.status === 'ok') toast(`Check finished: ${openSummary()}, ${out.result.summary.newlyOpen} new in this check.`);
    else toast(`Check ${out.result.status}: ${out.result.error} Nothing was changed.`, 'bad');
  } catch (error) {
    // fetch itself fails with a TypeError when nothing answers.
    ui.runError = error instanceof TypeError ? 'The dashboard server did not answer. Check that it is running, then press Run Check again.' : error.message;
    toast(ui.runError, 'bad');
    if (error.status === 409) adopt(await api('/api/state'));
  }
  ui.running = false;
  render();
}

// Opens one facility's review, and whatever filters would hide it are cleared.
function openReview(facility) {
  ui.drawer = null;
  ui.tab = 'queue';
  // A review is under the operator with the website, also when it was opened from another one.
  if (!scope().source) setScope(S.operator.key);
  ui.queue = newQueue({ open: new Set([rowIdOf(facility)]) });
  render();
  document.getElementById(`row-${rowIdOf(facility)}`)?.scrollIntoView({ block: 'start' });
  document.getElementById(`row-${rowIdOf(facility)}`)?.focus({ preventScroll: true });
}

async function submitReview(facility) {
  const draft = draftOf(facility);
  const row = rowIdOf(facility);
  if (!draft.seen || ui.busy.size || ui.switching || ui.running) return;
  // The preview on screen has to be the one for these answers.
  if (draft.seenFor !== askOf(draft)) return;
  const steps = stepsOf(draft);
  if (!steps.length) return;
  if (noteNeeded(draft, steps) && !draft.note.trim()) {
    draft.error = `A note is ${noteNeeded(draft, steps)}.`;
    render();
    document.getElementById(`note-${facility}`)?.focus();
    return;
  }
  draft.error = null;
  // Kept until the choices change, so pressing again after a lost answer does not repeat the work.
  draft.id ??= crypto.randomUUID();
  const isAnswer = ({ item }) => item.kind === 'possible_match';
  const body = {
    id: draft.id, facility, keep: draft.keep, note: draft.note, review: S.review.id,
    answers: steps.filter(isAnswer).map(({ item, choice }) => ({ accountId: item.accountId, fingerprint: item.fingerprint, answer: choice })),
    choices: steps.filter((s) => !isAnswer(s)).map(({ item, choice }) => ({ key: item.key, fingerprint: item.fingerprint, choice })),
  };
  ui.busy.add(row);
  render();
  let stale = false;
  try {
    const out = await api('/api/review/submit', body);
    ui.reviews.delete(facility);
    adopt(out.state);
    ui.submitted = out.submission.id;
    const bad = S.history.filter((d) => isSubmission(out.submission.id)(d) && ['failed', 'not_attempted'].includes(d.applyStatus)).length;
    const { missing } = out.submission;
    toast(missing ? `This submission was interrupted. ${plural(missing, 'choice')} ${missing === 1 ? 'was' : 'were'} not carried out and can be chosen again.`
      : bad ? `Submitted. ${bad} of the choices did not complete.` : 'Submitted. Every choice completed.', missing || bad ? 'bad' : '');
  } catch (error) {
    draft.error = error instanceof TypeError ? 'The dashboard server did not answer. Submit again: nothing is carried out twice.' : error.message;
    stale = error.status === 409;
  }
  ui.busy.delete(row);
  if (stale) await refresh();
  render();
  if (ui.submitted === draft.id) document.querySelector('.submitted')?.scrollIntoView({ block: 'nearest' });
}

document.addEventListener('click', (event) => {
  const el = event.target.closest('[data-act]');
  const insideMenu = event.target.closest('[data-menu]');
  const closeMenus = () => {
    let changed = ui.queue.menu !== null;
    ui.queue.menu = null;
    for (const st of Object.values(ui.tables)) { if (st.menu) changed = true; st.menu = null; }
    return changed;
  };
  if (!el) { if (!insideMenu && closeMenus()) render(); return; }
  const act = el.dataset.act;
  const st = el.dataset.table ? tableState(el.dataset.table) : null;
  if (['toggle-filter', 'queue-filter', 'note', 'search', 'queue-search', 'opt', 'answer', 'keep', 'choose'].includes(act)) return;

  if (act === 'open-menu') { const open = st.menu === el.dataset.col; closeMenus(); st.menu = open ? null : el.dataset.col; }
  else if (act === 'queue-menu') { const open = ui.queue.menu === el.dataset.menuName; closeMenus(); ui.queue.menu = open ? null : el.dataset.menuName; }
  else {
    closeMenus();
    if (act === 'sort') st.sort = st.sort?.key === el.dataset.col ? (st.sort.dir === 1 ? { key: el.dataset.col, dir: -1 } : null) : { key: el.dataset.col, dir: 1 };
    else if (act === 'drop-filter') st.filters[el.dataset.col]?.delete(el.dataset.value);
    else if (act === 'clear-search') st.search = '';
    else if (act === 'clear-all') { st.search = ''; st.filters = {}; }
    else if (act === 'open-compare') ui.drawer = { kind: el.dataset.kind, id: el.dataset.id };
    else if (act === 'close-drawer') ui.drawer = null;
    else if (act === 'open-review') { openReview(el.dataset.facility); return; }
    else if (act === 'queue-show') { ui.queue.show = el.dataset.show; ui.queue.open = new Set(); }
    else if (act === 'change-choice') {
      const item = S.items.find((i) => i.key === el.dataset.key);
      if (item) { draftOf(item.reviewKey).editing.add(item.key); openReview(item.reviewKey); return; }
    }
    else if (act === 'show-submission') { ui.queue = newQueue({ show: 'history', open: new Set([`submission:${ui.submitted}`]) }); }
    else if (act === 'dismiss-submission') ui.submitted = null;
    else if (act === 'clear-review') ui.reviews.delete(el.dataset.facility);
    else if (act === 'select-recommended') {
      const draft = draftOf(el.dataset.facility);
      draft.id = null;
      // A step comes before the ones that rely on it, so those are ready by the time they are reached.
      for (const i of partsOf(draft).fields) if (i.status === 'open' && ['change', 'keep'].includes(i.stance) && ready(draft, i)) draft.choices[i.key] = { choice: i.stance === 'keep' ? 'keep' : 'update', fingerprint: i.fingerprint };
    }
    else if (act === 'submit-review') { submitReview(el.dataset.facility); return; }
    else if (act === 'queue-toggle') {
      // A click that ends a text selection is for copying, not for closing the row.
      if (el.tagName === 'TR' && String(window.getSelection())) return;
      if (!ui.queue.open.delete(el.dataset.id)) ui.queue.open.add(el.dataset.id);
    }
    else if (act === 'queue-drop') ui.queue[el.dataset.menuName].delete(el.dataset.value);
    else if (act === 'queue-clear-search') ui.queue.search = '';
    else if (act === 'queue-clear-facility') ui.queue.facility = null;
    else if (act === 'queue-clear-all') ui.queue = newQueue({ show: ui.queue.show, open: ui.queue.open });
    else if (act === 'set-scope') setScope(el.dataset.operator);
    else if (act === 'reset-review' || act === 'return-review') { switchReview(act === 'reset-review' ? 'reset' : 'return'); return; }
  }
  render();
});

document.addEventListener('change', (event) => {
  const el = event.target;
  if (el.id === 'operator') { setScope(el.value); render(); }
  if (['answer', 'keep', 'choose'].includes(el.dataset.act)) {
    const draft = draftOf(el.dataset.facility);
    const { key } = el.dataset;
    draft.id = null;
    draft.error = draft.notice = null;
    if (el.dataset.act === 'answer') {
      draft.answers[key] = el.value;
      // Which records there are to keep follows from the answers.
      draft.keep = null;
    } else if (el.dataset.act === 'keep') draft.keep = el.value;
    else {
      const item = draft.seen.items.find((i) => i.key === key);
      draft.choices[key] = { choice: el.value, fingerprint: item.fingerprint };
      // Flagging an account and linking it to a new operator are two answers to one question.
      const other = { not_listed: 'possible_successor', possible_successor: 'not_listed' }[item.kind];
      if (el.value === 'update') for (const i of draft.seen.items) if (i.kind === other && i.accountId === item.accountId && draft.choices[i.key]?.choice === 'update') delete draft.choices[i.key];
    }
    render();
  }
  if (el.dataset.act === 'toggle-filter') {
    const st = tableState(el.dataset.table);
    const set = (st.filters[el.dataset.col] ??= new Set());
    if (el.checked) set.add(el.value); else set.delete(el.value);
    render();
  }
  if (el.dataset.act === 'queue-filter') {
    const set = ui.queue[el.dataset.menuName];
    if (el.checked) set.add(el.value); else set.delete(el.value);
    render();
  }
});

document.addEventListener('input', (event) => {
  const el = event.target;
  if (el.dataset.act === 'note') { const draft = draftOf(el.dataset.facility); draft.note = el.value; draft.id = null; }
  if (el.dataset.act === 'search') { tableState(el.dataset.table).search = el.value; render(); }
  if (el.dataset.act === 'queue-search') { ui.queue.search = el.value; render(); }
});

document.addEventListener('keydown', (event) => {
  // Escape puts an open explanation away first, and only then closes the panel.
  if (event.key === 'Escape' && tipFor) { hideTip(); return; }
  if (event.key === 'Escape' && ui.drawer) { ui.drawer = null; render(); }
  if (event.key === 'Enter' && event.target.matches?.('tr.clickable')) event.target.click();
});

// ---------- explanations on status badges ----------
// One floating box, placed next to whichever badge the pointer is over or the
// keyboard focus is on. It is positioned against the window, so a table or a
// panel that scrolls cannot cut it off.
const tipBox = document.createElement('div');
tipBox.id = 'tip';
tipBox.className = 'tip';
tipBox.setAttribute('role', 'tooltip');
tipBox.hidden = true;
document.body.append(tipBox);
const hasTip = (el) => (el instanceof Element ? el.closest('[data-tip]') : null);

let tipFor = null;
function showTip(el) {
  tipFor = el;
  const at = el.getBoundingClientRect();
  // A badge that has scrolled out of the window keeps its explanation ready for when it comes back.
  const inWindow = at.bottom > 0 && at.top < window.innerHeight && at.right > 0 && at.left < window.innerWidth;
  tipBox.textContent = el.dataset.tip;
  tipBox.hidden = !inWindow;
  if (!inWindow) return;
  const gap = 6;
  const edge = 8;
  const left = Math.max(edge, Math.min(at.left, window.innerWidth - tipBox.offsetWidth - edge));
  // Above the badge when there is room, so it does not cover the line under
  // the badge that names the account the record points to.
  const above = at.top - gap - tipBox.offsetHeight >= edge;
  tipBox.style.left = `${Math.round(left)}px`;
  tipBox.style.top = `${Math.round(above ? at.top - gap - tipBox.offsetHeight : Math.min(at.bottom + gap, window.innerHeight - edge - tipBox.offsetHeight))}px`;
}
function hideTip() { tipFor = null; tipBox.hidden = true; }
// Tabbing to a badge can scroll the page. The box follows its badge instead of disappearing.
const followTip = () => { if (tipFor?.isConnected) showTip(tipFor); else hideTip(); };

document.addEventListener('mouseover', (event) => { const el = hasTip(event.target); if (el) showTip(el); });
document.addEventListener('mouseout', (event) => {
  if (!hasTip(event.target) || hasTip(event.relatedTarget) === hasTip(event.target)) return;
  // Leaving one badge with the pointer goes back to the one the keyboard is on, if any.
  const focused = hasTip(document.activeElement);
  if (focused) showTip(focused); else hideTip();
});
document.addEventListener('focusin', (event) => { const el = hasTip(event.target); if (el) showTip(el); });
document.addEventListener('focusout', (event) => { if (hasTip(event.target)) hideTip(); });
window.addEventListener('scroll', followTip, true);
window.addEventListener('resize', followTip);

$('#drawerBackdrop').addEventListener('click', () => { ui.drawer = null; render(); });
$('#runBtn').addEventListener('click', runCheck);
for (const tab of document.querySelectorAll('.tabs button')) tab.addEventListener('click', () => { ui.tab = tab.dataset.tab; render(); });

// A scheduled check may have run while this page sat open. Pick up its result
// when the window is looked at again, unless a check or a decision is in flight.
async function refresh() {
  if (ui.running || ui.busy.size || ui.switching) return;
  try {
    const fresh = await api('/api/state');
    // Redrawing replaces the buttons, which would lose the click that brought the page into focus.
    if (JSON.stringify(fresh) === JSON.stringify(S)) return;
    // A newer check than the one on screen answers the question a lost request left open.
    if (fresh.latestRun?.id !== S.latestRun?.id) ui.runError = null;
    adopt(fresh);
    render();
  } catch { /* the next action reports the problem */ }
}
window.addEventListener('focus', refresh);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });

S = await api('/api/state');
render();
