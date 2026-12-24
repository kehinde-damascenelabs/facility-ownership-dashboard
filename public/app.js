// Dashboard front end. No framework: the server sends one state object and
// this file draws it. Every value from the website or the CRM goes through
// h() before it reaches the page.

const $ = (selector, root = document) => root.querySelector(selector);
const h = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const when = (iso) => (iso ? new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');
// A status badge that carries an explanation can take keyboard focus, so the
// explanation is reachable without a mouse. The text itself is shown by the
// one #tip element further down, on hover and on focus.
const badge = ([label, tone, tip]) => (tip
  ? `<span class="badge ${tone}" tabindex="0" data-tip="${h(tip)}" aria-describedby="tip">${h(label)}</span>`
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
  linked: ['Linked to a listing', 'ok', 'This CRM account was matched to a website listing for the same facility. Individual fields may still differ.'],
  unconfirmed: ['Unconfirmed match', 'warn', 'This account is a candidate for a listing that has no confirmed CRM match.'],
  unverified: ['Relationship unverified', 'warn', 'This listing already has a confirmed CRM match. This account shares details with it, and its relationship is still unverified.'],
  not_listed: ['Not on website', 'bad', "This account is filed under the operator in the CRM, but no listing on the operator's website matches it."],
  successor: ['Possible new operator', 'warn', 'This account is at the same address as one filed under the operator that is not on its website. It may be the same facility under a new operator.'],
  legacy: ['Legacy account', 'muted', 'Kept for billing history and outstanding balances. The linked account reflects the current operator.'],
  duplicate: ['Duplicate', 'muted', 'Marked as a duplicate. The linked account is the one kept for current use.'],
  ruled_out: ['Ruled out by reviewer', 'muted', 'A reviewer decided this account is a different facility from the listing it shares details with.'],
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
  'kept for billing': [ACCOUNT_LINK.linked, 'Kept for billing: it has revenue history and an unpaid balance'],
  duplicate: [ACCOUNT_LINK.linked, 'Possible duplicate: a second record for this listing, not yet marked'],
  'ruled out': [ACCOUNT_LINK.ruled_out, ''],
  'unconfirmed match': [ACCOUNT_LINK.unconfirmed, ''], 'relationship unverified': [ACCOUNT_LINK.unverified, ''],
};
const roleOf = (record) => RECORD_ROLE[record.role] ?? [[record.role, 'muted'], ''];
// Where a legacy account or a duplicate points: the account now in use.
const TARGET_LABEL = { legacy: 'Current account', duplicate: 'Kept account' };
const REVIEW = {
  needs_decision: ['Needs decision', 'warn'], unresolved: ['Unresolved', 'info'], waiting: ['Waiting', 'muted'],
  reconciled: ['Reconciled', 'ok'], no_items: ['Nothing to review', 'muted'],
};
const STANCE = { change: ['Ready to approve', 'ok'], keep: ['Recommend no change', 'muted'], none: ['Needs your judgment', 'warn'], wait: ['Waiting', 'muted'] };
const STATUS = {
  open: ['Needs decision', 'warn'], apply_failed: ['Change failed', 'bad'], unresolved: ['Unresolved', 'info'],
  approved: ['Approved', 'ok'], rejected: ['Rejected', 'muted'], waiting: ['Waiting', 'muted'],
};
const KIND = {
  parent: 'Parent company', duplicate: 'Duplicate', create_account: 'Missing account', name: 'Name', address: 'Address', phone: 'Phone',
  administrator: 'Administrator', care: 'Care type', status: 'CRM status', contact_move: 'Contact', possible_match: 'Possible match',
  not_listed: 'Not on website', possible_successor: 'Possible new operator',
  unconfirmed: ACCOUNT_LINK.unconfirmed[0], unverified: ACCOUNT_LINK.unverified[0],
};
// A possible match is filed in the Review Queue under the same two labels as
// the Website link column, so the Type filter splits it the same way.
const typeOf = (item) => (item.kind === 'possible_match' && item.match ? item.match.kind : item.kind);
const RESULT = { agree: 'Agrees', differ: 'Differs', partial: 'Partly agrees', kept: 'Differs, kept on purpose', uncertain: 'Uncertain', na: 'Not published' };

let S = null;
const ui = {
  tab: 'accounts',
  tables: {},
  queue: { show: 'all', search: '', kinds: new Set(), stances: new Set(), outcomes: new Set(), facility: null, menu: null, open: new Set() },
  drafts: new Map(), errors: new Map(), busy: new Set(), confirmAll: null, justDone: [],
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
    ui.drafts.clear();
    ui.errors.clear();
    ui.justDone = [];
    ui.confirmAll = null;
    ui.confirmReset = false;
    ui.drawer = null;
    ui.runError = null;
    // A rehearsal opens on the items there are to decide.
    ui.queue = { show: state.review.rehearsal ? 'needs' : 'all', search: '', kinds: new Set(), stances: new Set(), outcomes: new Set(), facility: null, menu: null, open: new Set() };
  }
  S = state;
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
    toast(to === 'reset' ? `Rehearsal ready: ${S.counts.open} need a decision, ${S.counts.waiting} waiting.` : 'Back on your saved review.');
  } catch (error) {
    toast(error instanceof TypeError ? 'The dashboard server did not answer. Check that it is running.' : error.message, 'bad');
  }
  ui.switching = null;
  render();
}

// ---------- header ----------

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
  if (run.status === 'ok' && run.summary) {
    const s = run.summary;
    const site = s.site ?? {};
    const lead = run.trigger === 'reset'
      ? `<b>Rehearsal prepared</b> ${h(when(run.finished_at))} from the website as your saved review last read it`
      : `<b>Last check OK</b> ${h(when(run.finished_at))} (${h(run.trigger)})`;
    return { html: `${lead} · ${s.listings} listings (${site.directoryRead} in the directory over ${plural(site.directoryPages, 'page')}${site.announcedOnly ? ` + ${site.announcedOnly} announced elsewhere` : ''}${site.statedTotal ? `; site states ${site.statedTotal}` : '; the home page states no total'}${site.unreadLabels?.length ? `; page fields not read: ${h(site.unreadLabels.join(', '))}` : ''}) · ${s.facilityAccounts} facility accounts · <b>${S.counts.open} need a decision</b>${s.firstRun ? '' : ` (${s.newlyOpen} new in this check)`}, ${S.counts.unresolved} unresolved, ${S.counts.waiting} waiting` };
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
    ? `<span class="checking"><span class="progress" aria-hidden="true"><i></i></span>Checking the website and the CRM…</span>${S.latestRun ? `<div class="previous">${last.html}</div>` : ''}`
    : ui.runError ? `<b>The check did not return a result.</b> ${h(ui.runError)}` : last.html;
  const el = $('#runResult');
  el.className = !ui.running && (ui.runError || last.failed) ? 'run-result failed' : 'run-result';
  if (html !== drawnStatus) el.innerHTML = drawnStatus = html;
}

function renderHeader() {
  $('#operator').innerHTML = S.operators.map((o) => `<option value="${h(o.key)}"${o.key === S.operator.key ? ' selected' : ''}>${h(o.name)}</option>`).join('');
  const mode = $('#mode');
  mode.className = `mode ${S.mode.key}`;
  mode.title = S.mode.detail;
  mode.innerHTML = h(S.mode.label) + (S.review.rehearsal ? ' · <b>rehearsal</b>' : '') + (S.simulator ? `${S.simulator.seededAt ? `<span class="seeded" title="When the local copy was taken from the real CRM. Changes made in the real CRM since then are not in it.">copied ${h(when(S.simulator.seededAt))}</span>` : ''}<a href="${h(S.simulator.browserUrl)}" target="_blank" rel="noopener">Open simulated CRM browser</a>` : '');

  renderRunStatus();
  $('#runBtn').disabled = ui.running || !!ui.switching;
  const reset = $('#resetBtn');
  reset.hidden = !S.review.canReset;
  reset.disabled = $('#returnBtn').disabled = ui.running || !!ui.switching || !!ui.busy.size;
  reset.textContent = ui.switching === 'reset' ? 'Preparing…' : ui.confirmReset ? 'Confirm: discard rehearsal' : 'Reset review';
  $('#rehearsal').hidden = !S.review.rehearsal;
  document.title = S.review.rehearsal ? 'Rehearsal · Facility ownership review' : 'Facility ownership review';
  $('#runBtn').textContent = ui.running ? 'Checking…' : 'Run Check';

  $('#countAccounts').textContent = S.hasSnapshot ? S.accounts.length : '';
  $('#countListings').textContent = S.hasSnapshot ? S.listings.length : '';
  const q = $('#countQueue');
  q.textContent = S.hasSnapshot ? S.counts.open : '';
  q.className = `count ${S.counts.open ? 'hot' : ''}`;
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
const reviewOf = (row, related) => (related ? REVIEW[row.review] : ['—', 'muted']);

function accountsTab() {
  const columns = [
    { key: 'name', label: 'Account', text: (a) => a.name, html: (a) => `<b>${h(a.name)}</b><div class="sub">${h(a.billing_street)}, ${h(a.billing_city)}</div>` },
    { key: 'parent', label: 'Parent in CRM', filter: true, text: (a) => (a.parent_name || '').replace(' (Parent Account)', '') || '(none)' },
    { key: 'state', label: 'State', filter: true, text: (a) => a.billing_state || '—' },
    { key: 'status', label: 'CRM status', filter: true, text: (a) => a.status },
    { key: 'link', label: 'Website link', filter: true, text: (a) => ACCOUNT_LINK[a.link][0], html: (a) => badge(ACCOUNT_LINK[a.link]) + (a.listingName ? `<div class="sub">${h(a.listingName)}</div>` : a.pointsToName ? `<div class="sub">${TARGET_LABEL[a.link] ? `${TARGET_LABEL[a.link]}: ` : '→ '}${h(a.pointsToName)}</div>` : '') + (a.match ? `<div class="sub">${h(a.match.reason)}</div>` : '') },
    { key: 'agreement', label: 'Field agreement', filter: true, text: agreementOfAccount, html: (a) => badge([agreementOfAccount(a), toneOfAgreement(agreementOfAccount(a))]) },
    { key: 'review', label: 'Review', filter: true, text: (a) => reviewOf(a, a.link !== 'unrelated')[0], html: (a) => badge(reviewOf(a, a.link !== 'unrelated')) },
    { key: 'billing', label: 'Billing', filter: true, text: (a) => (a.billingHold ? 'Revenue + unpaid balance' : '—') },
    { key: 'go', label: '', text: () => '', html: () => '<span class="btn small">Compare</span>' },
  ];
  const order = { linked: 0, unconfirmed: 1, unverified: 2, not_listed: 3, successor: 4, legacy: 5, duplicate: 6, ruled_out: 7, unrelated: 8 };
  const rows = [...S.accounts].sort((a, b) => order[a.link] - order[b.link] || a.name.localeCompare(b.name));
  const c = S.counts;
  return renderTable({
    id: 'accounts', columns, rows, rowId: (a) => a.account_id,
    lede: `Every facility account in the CRM (${c.facilityAccounts}; the ${c.parentAccounts} parent-company accounts are left out). <b>Linked</b> means the record is proven to be a community on ${h(S.operator.name)}'s website. It does not mean the record is right: <b>Field agreement</b> says whether its name, parent, address, phone, administrator and care type match the website. ${c.accountsLinked} are linked and ${c.accountsNotListed} sit under ${h(S.operator.name)} without a listing. <b>Unconfirmed match</b> (${c.accountsUnconfirmed}) means some details match a listing that has no confirmed account yet. <b>Relationship unverified</b> (${c.accountsUnverified}) means the record shares details with a listing that already has its confirmed account. Neither says it is the same facility: one address can be used by more than one. Point at any status, or tab to it, to see what it means.`,
  });
}

function listingsTab() {
  const columns = [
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
    lede: `Every community read from ${h(S.operator.name)}'s website (${c.listings}). ${c.listingsLinked} are linked to a CRM account, and for ${c.listingsAllAgree} of those every compared field agrees. Unconfirmed match, where some records share details and none is confirmed: ${c.listingsUnconfirmed}. No account: ${c.listingsMissing}.`,
  });
}

// ---------- review queue ----------

// The views of the queue, in the order they are shown, each with the one
// sentence that says what it holds.
const VIEWS = [
  ['all', 'All items', 'Every finding, decided or not, with one row for each CRM account.', 'There are no review items.'],
  ['needs', 'Needs decision', 'Items you can decide now.', 'Nothing needs a decision.'],
  ['approved', 'Approved', 'Approved items and what each approval did to the CRM, with one row for each account.', 'Nothing has been approved yet.'],
  ['rejected', 'Rejected', 'Reviewed items where the proposal was turned down.', 'Nothing has been rejected.'],
  ['unresolved', 'Unresolved', 'Reviewed items that still need more evidence.', 'Nothing is unresolved.'],
  ['history', 'History', 'Past decisions and why they were made, with one row for each CRM account.', 'No decisions have been recorded yet.'],
];
// The views that show one row per account, and what each counts inside the rows.
const GROUPED = { all: 'finding', approved: 'approval', history: 'decision' };
// The account an entry belongs to. A finding with no account yet stays under
// its website listing. Accounts are told apart by ID, never by name.
const groupIdOf = (e) => (e.accountId ? `acct:${e.accountId}` : `listing:${e.facilityKey}`);
const STATUS_OF = { approve: 'approved', reject: 'rejected', unresolved: 'unresolved' };
const DECISION = { approve: ['Approved', 'ok'], reject: ['Rejected', 'muted'], unresolved: ['Unresolved', 'info'] };
// What a recorded decision came to for the CRM, and the longer sentence for it.
const OUTCOME = { applied: 'Applied to CRM', local: 'No CRM change', none: 'No CRM change', not_sent: 'Recorded locally, not sent', failed: 'Change failed' };
const OUTCOME_NOTE = {
  applied: 'Applied and read back from the CRM.', local: 'Recorded in this tool. Nothing was sent to the CRM.', none: 'Nothing was sent to the CRM.',
  not_sent: 'Writes were switched off, so nothing was sent.', failed: 'The change did not complete.',
};

// A row of the queue is either an item the latest check still shows, or a
// recorded decision whose item has left the queue, as an applied change does.
const fromItem = (item) => ({
  ...item, id: item.key, item, record: null,
  outcome: item.status === 'apply_failed' ? OUTCOME.failed : item.decision ? OUTCOME[item.decision.applyStatus] : 'Not decided',
});
const fromRecord = (d) => ({ ...d, id: `history-${d.id}`, item: null, record: d, status: STATUS_OF[d.decision], outcome: OUTCOME[d.applyStatus] });

function queueViews() {
  const current = new Set(S.items.map((i) => i.key));
  const standing = S.history.filter((d) => d.standing);
  const all = [...S.items.map(fromItem), ...standing.filter((d) => !current.has(d.key)).map(fromRecord)];
  const withStatus = (...statuses) => all.filter((e) => statuses.includes(e.status));
  // An approval saved while writes were off leaves its item open. It is still an approval.
  const unsent = standing.filter((d) => d.decision === 'approve' && d.applyStatus === 'not_sent' && current.has(d.key));
  return {
    all,
    needs: withStatus('open', 'apply_failed'),
    // Each carries the saved approval, which says what it changed.
    approved: [...withStatus('approved'), ...unsent.map(fromRecord)].map((e) => ({ ...e, approval: e.record ?? S.history.find((d) => d.id === e.item.decision.id) })),
    rejected: withStatus('rejected'),
    unresolved: withStatus('unresolved'),
    history: S.history.map(fromRecord),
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
const approvedAs = (outcome) => `${badge(STATUS.approved)} ${outcomeText(outcome)}`;
const statusCell = (e) => {
  if (e.record) return `${badge(DECISION[e.record.decision])} ${outcomeText(e.outcome)}<div class="sub">${h(when(e.record.decidedAt))}</div>`;
  const decided = ['approved', 'rejected', 'unresolved'].includes(e.status);
  const under = decided ? h(when(e.decision.decidedAt)) : e.status === 'open' || e.status === 'apply_failed' ? badge(STANCE[e.stance]) : '';
  return `${badge(STATUS[e.status])}${decided ? ` ${outcomeText(e.outcome)}` : ''}<div class="sub">${under}</div>`;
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

// Inside an account row the account is already named, so a finding says which
// facility it is about only when that is a different name.
const findingIn = (e, account) => `${h(e.title)}<div class="sub one-line">${e.facilityName !== account ? `for ${h(e.facilityName)} · ` : ''}${h(e.crmValue)} → ${h(e.siteValue)}</div>`;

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

// The views that group by account. Filters have already been applied, so a row
// holds, and counts, only the entries that match.
function groupedTable(view, shown) {
  const groups = new Map();
  for (const e of shown) {
    const id = groupIdOf(e);
    if (!groups.has(id)) groups.set(id, { id, accountId: e.accountId ?? null, entries: [] });
    groups.get(id).entries.push(e);
  }
  let list = [...groups.values()];
  // Accounts that still need a decision come first in All items. Approved puts
  // the latest approval first; History arrives in that order.
  const newest = (g) => Math.max(...g.entries.map((e) => e.approval.id));
  if (view === 'approved') list.sort((a, b) => newest(b) - newest(a));
  if (view === 'all') list = [...list.filter((g) => g.entries.some(needsDecision)), ...list.filter((g) => !g.entries.some(needsDecision))];

  const columns = {
    all: [['Account', 'c-account'], ['Findings', ''], ['Needs decision', 'c-status']],
    approved: [['Account', 'c-account'], ['Status', 'c-status'], ['Decision', ''], ['Last approved', 'c-date']],
    history: [['Account', 'c-account'], ['Decisions', ''], ['Latest decision', 'c-status']],
  }[view];

  const rows = list.map((group) => {
    const account = accountCell(group);
    const { entries } = group;
    // Past decisions are read oldest first. They arrive newest first.
    const inTime = view === 'all' ? entries
      : [...entries].sort((a, b) => (a.approval ?? a.record).id - (b.approval ?? b.record).id);
    const latest = view === 'all' ? null : (inTime.at(-1).approval ?? inTime.at(-1).record);
    let cells;
    if (view === 'all') {
      const waiting = entries.filter(needsDecision).length;
      const states = [...tally(entries.filter((e) => !needsDecision(e)), (e) => STATUS[e.status][0].toLowerCase())].map(([label, n]) => `${n} ${label}`).join(' · ');
      cells = [
        account.html,
        `${plural(entries.length, 'finding')}<div class="sub clamp">${h(entries.map((e) => e.title).join(' · '))}</div>`,
        `${badge(waiting ? [`${waiting} ${waiting === 1 ? 'needs' : 'need'} a decision`, 'warn'] : ['None to decide', 'muted'])}<div class="sub">${h(states)}</div>`,
      ];
    } else if (view === 'approved') {
      // Changes that reached the CRM are named first.
      const outcomes = [...tally(entries, (e) => e.outcome)].sort(([a], [b]) => (b === OUTCOME.applied) - (a === OUTCOME.applied));
      // A change to the CRM is what the row is named for, when there is one.
      const first = inTime.find((e) => e.approval.changes.length) ?? inTime[0];
      cells = [
        account.html,
        // One line for each outcome, so a row with both says so.
        outcomes.map(([outcome, n]) => `<div>${approvedAs(outcome)}${outcomes.length > 1 ? ` <span class="sub">(${n})</span>` : ''}</div>`).join(''),
        `${h(first.approval.summary)}${entries.length > 1 ? ` + ${entries.length - 1} more` : ''}<div class="sub">${plural(entries.length, 'approval')}</div>`,
        h(when(latest.decidedAt)),
      ];
    } else {
      const counts = [...tally(entries, (e) => DECISION[e.record.decision][0].toLowerCase())].map(([label, n]) => `${n} ${label}`).join(' · ');
      cells = [
        account.html,
        `${plural(entries.length, 'decision')}<div class="sub">${h(counts)}</div>`,
        `${h(when(latest.decidedAt))}<div class="sub">${h(latest.title)}</div>`,
      ];
    }

    const detail = () => {
      if (view === 'all') {
        return queueTable([['Finding', ''], ['Status or decision', 'c-status'], ['Reason', 'c-reason']],
          inTime.map((e) => ({ id: e.id, name: `${e.facilityName}, ${e.title}`, cells: [findingIn(e, account.name), statusCell(e), reasonCell(e)], detail: () => detailOf(e) })), 'inner');
      }
      if (view === 'approved') {
        return queueTable([['Approval', 'c-change'], ['Status', 'c-outcome'], ['Before', ''], ['After', ''], ['Verification', 'c-verify']],
          inTime.map((e) => ({ id: e.id, name: `${e.facilityName}, ${e.title}`, cells: [
            `${h(e.approval.summary)}<div class="sub">${h(e.title)}${e.facilityName !== account.name ? ` · for ${h(e.facilityName)}` : ''}</div><div class="sub">${h(when(e.approval.decidedAt))}</div>`,
            approvedAs(e.outcome), valueLines(e.approval, 'before'), valueLines(e.approval, 'after'), verification(e.approval),
          ], detail: () => detailOf(e) })), 'inner');
      }
      return queueTable([['When', 'c-date'], ['Finding', ''], ['Outcome', 'c-status'], ['Reason', 'c-reason']],
        inTime.map((e) => ({ id: e.id, name: `${e.facilityName}, ${e.title}`, cells: [
          h(when(e.record.decidedAt)), findingIn(e, account.name),
          `${badge(DECISION[e.record.decision])} ${outcomeText(e.outcome)}`, h(e.record.reason || 'No note was written.'),
        ], detail: () => detailOf(e) })), 'inner');
    };
    return { id: group.id, name: account.name, cells, detail };
  });

  const unlisted = list.filter((g) => !g.accountId).length;
  return {
    count: `Rows: ${plural(list.length - unlisted, 'account')}${unlisted ? ` and ${plural(unlisted, 'listing')} with no account` : ''} · Inside them: ${plural(shown.length, GROUPED[view])}`,
    html: queueTable(columns, rows, 'grouped'),
  };
}

// What the facility as a whole offers: its state, the comparison and the bulk approval.
function facilityBar(key) {
  const all = S.items.filter((i) => i.facilityKey === key);
  const open = all.filter((i) => ['open', 'apply_failed'].includes(i.status)).length;
  const recommended = all.filter((i) => i.status === 'open' && ['change', 'keep'].includes(i.stance));
  const listing = S.listings.find((l) => l.id === key);
  const account = key.startsWith('account:') ? S.accounts.find((a) => a.account_id === key.slice(8)) : null;
  if (!listing && !account) return '';
  return `<div class="facility-bar">
    ${listing ? badge(LISTING_LINK[listing.link]) : badge(ACCOUNT_LINK[account.link])}
    <span class="sub">${all.length ? `${open} of ${all.length} items for this facility awaiting a decision` : 'No findings left for this facility'}</span>
    <span class="spacer"></span>
    ${recommended.length > 1 ? `<button class="btn small" data-act="approve-all" data-facility="${h(key)}" type="button">${ui.confirmAll === key ? `Confirm: approve ${recommended.length} recommended` : `Approve all recommended (${recommended.length})`}</button>` : ''}
    <button class="btn small" data-act="open-compare" data-kind="facility" data-id="${h(key)}" type="button">Compare side by side</button>
  </div>`;
}

const earlierNotes = (list) => (list.length
  ? `<b class="label">Earlier review notes</b><ul class="notes">${list.map((d) => `<li>${badge(DECISION[d.decision])} <span class="sub">${h(when(d.decidedAt))}</span> ${h(d.reason || 'No note was written.')}</li>`).join('')}</ul>` : '');

function firstStep(item) {
  const blocker = S.items.find((i) => i.key === item.blockedBy);
  if (!blocker) return `<div class="decided"><b class="label">What has to happen first</b>${h(item.waitingOn)}</div>`;
  const state = blocker.status === 'open' || blocker.status === 'apply_failed' ? '' : blocker.status === 'waiting' ? ' It is itself waiting on another step.' : ` It is marked ${STATUS[blocker.status][0].toLowerCase()} now, so this item stays waiting until that decision changes.`;
  return `<div class="decided"><b class="label">What has to happen first</b>
    <div>Approve <b>${h(blocker.title)}</b>${blocker.accountName ? ` on ${h(blocker.accountName)}` : ` for ${h(blocker.facilityName)}`}. This item can be decided once that change is applied.${h(state)}</div>
    <div class="reason">${h(item.waitingOn)}</div>
    <button class="btn small" data-act="show-item" data-id="${h(blocker.key)}" type="button">Show that item</button></div>`;
}

function itemHtml(item) {
  const busy = ui.busy.has(item.key);
  const decided = ['approved', 'rejected', 'unresolved'].includes(item.status);
  const draft = ui.drafts.get(item.key) ?? (item.status === 'apply_failed' ? item.decision?.reason ?? '' : '');
  const canApprove = !(item.stance === 'none' && item.action.type === 'none');
  const approveLabel = item.status === 'apply_failed' ? 'Retry'
    : item.kind === 'possible_match' ? 'Approve: same facility'
      : item.stance === 'keep' || item.action.type === 'none' ? 'Approve: keep as is' : S.mode.writes ? 'Approve and apply' : 'Approve';
  const rejectLabel = item.kind === 'possible_match' ? 'Reject: different facility' : 'Reject';
  const reasonHint = item.stance === 'none' ? 'Reason (required for every decision here)' : 'Reason (required to reject or mark unresolved)';

  let right = '';
  if (item.status === 'waiting') {
    right = firstStep(item);
  } else if (decided && !ui.drafts.has(`edit:${item.key}`)) {
    const d = item.decision;
    right = `<div class="decided"><b class="label">Recorded decision</b>${badge(STATUS[item.status])} ${outcomeText(OUTCOME[d.applyStatus])} <span class="sub">${h(when(d.decidedAt))}</span>
      <div class="reason"><span class="sub">Review note</span><br>${h(d.reason || 'No note was written.')}</div>
      ${stepList(d.steps)}
      <button class="btn link" data-act="edit-decision" data-key="${h(item.key)}" type="button">Change this decision</button></div>`;
  } else {
    right = `<div class="decide"><b class="label">Your decision and review note</b>
      <textarea id="reason-${h(item.key)}" data-act="draft" data-key="${h(item.key)}" placeholder="${h(reasonHint)}" aria-label="Reason">${h(draft)}</textarea>
      ${ui.errors.has(item.key) ? `<div class="error">${h(ui.errors.get(item.key))}</div>` : ''}
      <div class="buttons">
        ${canApprove ? `<button class="btn approve" data-act="decide" data-decision="approve" data-key="${h(item.key)}" type="button"${busy ? ' disabled' : ''}>${h(busy ? 'Working…' : approveLabel)}</button>` : ''}
        <button class="btn" data-act="decide" data-decision="reject" data-key="${h(item.key)}" type="button"${busy ? ' disabled' : ''}>${h(rejectLabel)}</button>
        <button class="btn" data-act="decide" data-decision="unresolved" data-key="${h(item.key)}" type="button"${busy ? ' disabled' : ''}>Unresolved</button>
      </div></div>`;
  }

  const failed = item.status === 'apply_failed'
    ? `<div class="notice bad"><b>The change did not complete.</b> ${h(item.decision.error ?? '')}${stepList(item.decision.steps)}${item.decision.stale
      ? 'Approving again will not change this: the record is not as it was when the item was shown. Press <b>Run Check</b> and review what it shows.'
      : 'Retry is safe: it reads the CRM first, sends only what is still missing, and never creates a record a second time.'}</div>` : '';
  const reopened = item.reopened
    ? `<div class="notice">${h(item.reopened)}${item.previous ? ` Earlier: ${h(item.previous.decision)} on ${h(when(item.previous.decidedAt))}${item.previous.reason ? `, "${h(item.previous.reason)}"` : ''}.` : ''}</div>` : '';
  // Notes from earlier decisions on this item. The current one is shown with the decision.
  const earlier = S.history.filter((d) => d.key === item.key && d.id !== item.decision?.id);
  const notes = earlierNotes(earlier);

  return `${facilityBar(item.facilityKey)}<div class="item" data-item="${h(item.key)}">
    <div>
      <h4>${h(item.title)} ${badge(STANCE[item.stance])}${onAccount(item) ? `<span class="sub">${h(onAccount(item))}</span>` : ''}</h4>
      ${item.matchOpen && item.match ? `<div class="sub status-line">${badge(ACCOUNT_LINK[item.match.kind])} <b>${h(item.match.reason)}.</b> ${h(item.match.explanation)}</div>` : ''}
      ${valueBoxes(item)}
      <b class="label">Evidence</b>
      ${evidenceList(item.basis, item.evidence)}
      <div class="effect"><b>${item.stance === 'wait' ? 'What happens later' : 'Exactly what approving does'}</b>${h(item.effect)}</div>
      ${item.caveat ? `<div class="caveat">${h(item.caveat)}</div>` : ''}
      ${reopened}${failed}${notes}
    </div>
    <div>${right}</div>
  </div>`;
}

// A past decision, as it was recorded, with the evidence it was given on.
function historyHtml(d) {
  const earlier = S.history.filter((x) => x.key === d.key && x.id < d.id);
  return `${facilityBar(d.facilityKey)}<div class="item">
    <div>
      <h4>${h(d.title)}${onAccount(d) ? `<span class="sub">${h(onAccount(d))}</span>` : ''}</h4>
      ${valueBoxes(d)}
      <b class="label">Evidence when this was decided</b>
      ${evidenceList(d.basis, d.evidence)}
      <div class="effect"><b>What approving was to do</b>${h(d.effect)}</div>
      ${earlierNotes(earlier)}
    </div>
    <div><div class="decided"><b class="label">Recorded decision</b>${badge(DECISION[d.decision])} ${outcomeText(OUTCOME[d.applyStatus])} <span class="sub">${h(when(d.decidedAt))}</span>
      <div class="reason"><span class="sub">Review note</span><br>${h(d.reason || 'No note was written.')}</div>
      <div>${h(OUTCOME_NOTE[d.applyStatus])}</div>
      ${d.error ? `<div class="notice bad">${h(d.error)}</div>` : ''}
      ${stepList(d.steps)}
      <div class="sub">CRM: ${h(d.target)}</div>
    </div></div>
  </div>`;
}

function queueTab() {
  const views = queueViews();
  const [view, , sentence, empty] = VIEWS.find(([key]) => key === ui.queue.show);
  const pillsHtml = `<div class="pills">${VIEWS.map(([key, label]) => `<button class="pill" data-act="queue-show" data-show="${key}" aria-pressed="${view === key}" type="button">${h(label)}<b>${views[key].length}</b></button>`).join('')}</div>`;

  const needle = ui.queue.search.trim().toLowerCase();
  const base = views[view];
  const shown = base.filter((e) => (!ui.queue.kinds.size || ui.queue.kinds.has(typeOf(e)))
    && (!ui.queue.stances.size || ui.queue.stances.has(e.stance))
    && (!ui.queue.outcomes.size || ui.queue.outcomes.has(e.outcome))
    && (!ui.queue.facility || e.facilityKey === ui.queue.facility)
    && (!needle || `${e.accountId ?? ''} ${e.facilityName} ${e.facilityPlace} ${e.title} ${KIND[typeOf(e)]} ${e.crmValue} ${e.siteValue} ${e.accountName ?? ''} ${e.outcome}`.toLowerCase().includes(needle)));
  const kinds = [...tally(base, typeOf)].map(([k, n]) => [k, KIND[k], n]).sort((a, b) => a[1].localeCompare(b[1]));
  const stances = [...tally(base, (e) => e.stance)].map(([k, n]) => [k, STANCE[k][0], n]);
  // "No CRM change" is always offered, so it can be picked in any view.
  const outcomes = [...new Map([['No CRM change', 0], ...tally(base, (e) => e.outcome)])].map(([k, n]) => [k, k, n]).sort((a, b) => a[1].localeCompare(b[1]));

  const chips = [];
  if (needle) chips.push(`<button class="chip" data-act="queue-clear-search" type="button">Search: ${h(ui.queue.search)} <span>×</span></button>`);
  if (ui.queue.facility) chips.push(`<button class="chip" data-act="queue-clear-facility" type="button">Facility: ${h(views.all.find((e) => e.facilityKey === ui.queue.facility)?.facilityName ?? 'selected')} <span>×</span></button>`);
  for (const k of ui.queue.kinds) chips.push(`<button class="chip" data-act="queue-drop" data-menu-name="kinds" data-value="${h(k)}" type="button">Type: ${h(KIND[k])} <span>×</span></button>`);
  for (const k of ui.queue.stances) chips.push(`<button class="chip" data-act="queue-drop" data-menu-name="stances" data-value="${h(k)}" type="button">Tool's position: ${h(STANCE[k][0])} <span>×</span></button>`);
  for (const k of ui.queue.outcomes) chips.push(`<button class="chip" data-act="queue-drop" data-menu-name="outcomes" data-value="${h(k)}" type="button">${view === 'approved' ? 'Status' : 'Outcome'}: ${h(k)} <span>×</span></button>`);

  let table;
  let counted;
  if (GROUPED[view]) {
    const grouped = groupedTable(view, shown);
    counted = grouped.count;
    table = grouped.html;
  } else {
    // Items of one facility stay next to each other.
    const facilities = new Map();
    for (const e of shown) {
      if (!facilities.has(e.facilityKey)) facilities.set(e.facilityKey, []);
      facilities.get(e.facilityKey).push(e);
    }
    counted = `${plural(shown.length, 'item')} in ${facilities.size} ${facilities.size === 1 ? 'facility' : 'facilities'}`;
    table = queueTable([['Facility', 'c-facility'], ['Finding', 'c-finding'], ['Status or decision', 'c-status'], ['Reason', '']], [...facilities.values()].flat().map((e) => ({
      id: e.id, name: `${e.facilityName}, ${e.title}`,
      cells: [`<b>${h(e.facilityName)}</b><div class="sub">${h(e.facilityPlace)}</div>`, findingCell(e), statusCell(e), reasonCell(e)], detail: () => detailOf(e),
    })));
  }
  // What was just applied is confirmed above the table. Only the latest few, so
  // the table stays near the top.
  let done = view === 'history' ? '' : ui.justDone.slice(0, 3).map((d) => `<div class="done-line">✓ ${h(d.facilityName)}, ${h(d.title)}: ${h(d.message)}${d.link ? ` <a href="${h(d.link)}" target="_blank" rel="noopener">See it in the simulated CRM</a>` : ''}</div>`).join('');
  if (done && ui.justDone.length > 3) done += `<p class="sub">${plural(ui.justDone.length - 3, 'earlier change')} applied since this page opened. History lists them.</p>`;

  return `${pillsHtml}<p class="lede">${h(sentence)}</p>
    <div class="toolbar">
      <input class="search" id="search-queue" data-act="queue-search" type="search" placeholder="Search facilities and items" value="${h(ui.queue.search)}" aria-label="Search the review queue">
      ${queueFilterMenu('kinds', 'Type', kinds, ui.queue.kinds)}
      ${queueFilterMenu('stances', "Tool's position", stances, ui.queue.stances)}
      ${queueFilterMenu('outcomes', view === 'approved' ? 'Status' : 'Outcome', outcomes, ui.queue.outcomes)}
      <span class="shown">${h(counted)}</span>
      <div class="chips">${chips.join('')}${chips.length ? '<button class="btn small" data-act="queue-clear-all" type="button">Clear all filters</button>' : ''}</div>
    </div>
    ${done}
    ${shown.length ? table : `<div class="empty">${base.length ? 'Nothing matches these filters.' : h(empty)}</div>`}`;
}

// ---------- side-by-side comparison ----------

function recordFacts(a, contacts) {
  return `<small>${h(a.account_id)} · ${h(a.status)} · revenue $${Number(a.lifetime_revenue).toLocaleString()} · unpaid $${Number(a.outstanding_ar).toLocaleString()}${a.chow_current_account ? ` · chow_current_account ${h(a.chow_current_account)}` : ''}${a.duplicate_of_account ? ` · duplicate_of_account ${h(a.duplicate_of_account)}` : ''}${a.note ? ` · note: ${h(a.note)}` : ''}${contacts ? ` · ${plural(contacts.length, 'contact')}` : ''}</small>`;
}

function drawerHtml() {
  const { kind, id } = ui.drawer;
  let listingId = kind === 'listings' ? id : null;
  let account = null;
  if (kind === 'accounts') {
    account = S.accounts.find((a) => a.account_id === id);
    listingId = account?.listingId ?? null;
  }
  if (kind === 'facility') {
    if (id.startsWith('account:')) account = S.accounts.find((a) => a.account_id === id.slice(8));
    else listingId = id;
  }
  const close = '<button class="btn small close" data-act="close-drawer" type="button">Close</button>';
  const items = (facilityKey) => {
    const list = S.items.filter((i) => i.facilityKey === facilityKey);
    if (!list.length) return '<p class="sub">Nothing to review for this facility.</p>';
    return `<h3>Review items (${list.length})</h3><ul class="why">${list.map((i) => `<li class="info"><b>${h(i.title)}</b> ${badge(STATUS[i.status])} <span class="sub">${h(i.crmValue)} → ${h(i.siteValue)}</span></li>`).join('')}</ul>
      <p><button class="btn" data-act="goto-queue" data-facility="${h(facilityKey)}" type="button">Open these in the Review Queue</button></p>`;
  };
  const legend = '<div class="legend"><span><i style="background:var(--agree-bg)"></i>Agrees</span><span><i style="background:var(--differ-bg)"></i>Differs</span><span><i style="background:var(--partial-bg)"></i>Partly agrees, uncertain, or kept on purpose</span></div>';

  if (listingId && S.comparisons[listingId]) {
    const { listing, records } = S.comparisons[listingId];
    const fields = ['name', 'parent', 'address', 'phone', 'administrator', 'care'];
    const labels = { name: 'Name', parent: 'Parent company', address: 'Address', phone: 'Phone', administrator: 'Administrator', care: 'Care type' };
    const site = { name: listing.name, parent: S.operator.name, address: `${listing.street}, ${listing.city}, ${listing.state} ${listing.zip}`, phone: listing.phone || '(not published)', administrator: listing.administrator || '(not published)', care: listing.care.join('; ') };
    const opened = kind === 'accounts' ? id : null;
    const head = `<tr><th>Field</th><th>Website<small>${h(listing.foundOn)} · ${h(listing.path)}</small></th>${records.map((r) => `<th${r.account.account_id === opened ? ' class="opened"' : ''}>${h(r.account.name)} ${badge(roleOf(r)[0])}${roleOf(r)[1] ? `<small>${h(roleOf(r)[1])}</small>` : ''}${r.match ? `<small class="reason">${h(r.match.reason)}</small>` : ''}${recordFacts(r.account, r.contacts)}</th>`).join('')}</tr>`;
    // Why each flagged record is flagged: the label, what it means, and the record's own reason.
    const flagged = ['unconfirmed', 'unverified'].map((status) => {
      const list = records.filter((r) => r.match?.kind === status).sort((a, b) => (b.account.account_id === opened) - (a.account.account_id === opened));
      if (!list.length) return '';
      const linkedTo = list[0].match.linkedAccountName;
      return `<div class="flagged">${badge(ACCOUNT_LINK[status])} ${h(list[0].match.explanation)}${linkedTo ? ` <span class="sub">Confirmed account: ${h(linkedTo)}.</span>` : ''}
        <ul>${list.map((r) => `<li><b>${h(r.account.name)}</b>${r.account.account_id === opened ? ' <span class="sub">(the record you opened)</span>' : ''}: <b>${h(r.match.reason)}</b></li>`).join('')}</ul></div>`;
    }).join('');
    const body = fields.map((f) => `<tr><td>${labels[f]}</td><td>${h(site[f])}</td>${records.map((r) => {
      const cell = r.fields.find((x) => x.field === f);
      return `<td class="${cell.result}">${h(cell.crm)}<small>${h(RESULT[cell.result])}${cell.note ? `. ${h(cell.note)}` : ''}</small></td>`;
    }).join('')}</tr>`).join('');
    const basis = `<tr><td>Why it is here</td><td class="sub">The website is the reference for what the operator publishes.</td>${records.map((r) => `<td>${h(r.basis)}</td>`).join('')}</tr>`;
    return `${close}<h2>${h(listing.name)}</h2><div class="sub">${h(site.address)} · ${badge(LISTING_LINK[S.listings.find((l) => l.id === listingId).link])}</div>
      ${flagged}
      ${records.length ? `<div class="compare"><table><thead>${head}</thead><tbody>${body}${basis}</tbody></table></div>${legend}` : '<p class="empty">Nothing in the CRM matches this community: no record in use shares its street address or its phone, and none in this city has its name or lists its administrator.</p>'}
      ${items(listingId)}`;
  }

  if (account) {
    const facilityKey = account.facilityKey ?? `account:${account.account_id}`;
    const neighbours = S.accounts.filter((a) => a.account_id !== account.account_id && a.billing_street && a.billing_zip === account.billing_zip
      && a.billing_street.toLowerCase().split(' ')[0] === account.billing_street.toLowerCase().split(' ')[0]);
    // A legacy account or a duplicate points to the account now in use. That
    // account is always shown next to it, whether or not the addresses match.
    const target = account.pointsTo ? S.accounts.find((a) => a.account_id === account.pointsTo) ?? null : null;
    const columns = [account, ...(target ? [target] : []), ...neighbours.filter((a) => a !== target)];
    const rows = [['Name', (a) => a.name], ['Parent company', (a) => (a.parent_name || '').replace(' (Parent Account)', '') || '(none)'], ['Address', (a) => `${a.billing_street}, ${a.billing_city}, ${a.billing_state} ${a.billing_zip}`], ['Phone', (a) => a.phone], ['Care type', (a) => a.care_type], ['CRM status', (a) => a.status], ['Contacts', (a) => String(a.contactCount)]];
    return `${close}<h2>${h(account.name)}</h2><div class="sub">${badge(ACCOUNT_LINK[account.link])} ${account.link === 'unrelated' ? `Nothing ties this record to a community on ${h(S.operator.name)}'s website.` : account.link === 'not_listed' ? 'There is no website listing to compare it with.' : account.link === 'successor' ? `It is at the same address as ${h(account.pointsToName)}, which is under ${h(S.operator.name)} but not on its website.` : account.link === 'legacy' ? `Kept for billing. The current account is <b>${h(account.pointsToName)}</b> (${h(account.pointsTo)}), linked through chow_current_account.` : account.link === 'duplicate' ? `Marked as a duplicate. The account that was kept is <b>${h(account.pointsToName)}</b> (${h(account.pointsTo)}), linked through duplicate_of_account.` : account.pointsToName ? `Points to ${h(account.pointsToName)}.` : ''}</div>
      <div class="compare"><table><thead><tr><th>Field</th>${columns.map((a) => `<th${a === account ? ' class="opened"' : ''}>${h(a.name)} ${a === account ? badge(ACCOUNT_LINK[a.link]) : ''}${a === target ? ` ${badge([TARGET_LABEL[account.link] ?? 'Linked account', 'ok'])}` : ''}${neighbours.includes(a) ? ` ${badge(['same street number and ZIP', 'warn'])}` : ''}${recordFacts(a)}</th>`).join('')}</tr></thead>
      <tbody>${rows.map(([label, get]) => `<tr><td>${label}</td>${columns.map((a) => `<td>${h(get(a))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
      ${items(facilityKey)}`;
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
    if (out.result.status === 'ok') toast(`Check finished: ${out.result.summary.open} need a decision, ${out.result.summary.newlyOpen} new in this check.`);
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

async function decide(key, decision) {
  const item = S.items.find((i) => i.key === key);
  if (!item || ui.busy.has(key) || ui.switching) return false;
  const review = S.review.id;
  let moved409 = false;
  const reason = (ui.drafts.get(key) ?? (item.status === 'apply_failed' ? item.decision?.reason ?? '' : '')).trim();
  ui.errors.delete(key);
  ui.busy.add(key);
  render();
  let ok = false;
  try {
    const out = await api('/api/decide', { key, fingerprint: item.fingerprint, decision, reason, review });
    adopt(out.state);
    ui.drafts.delete(key);
    ui.drafts.delete(`edit:${key}`);
    ok = out.apply.status !== 'failed';
    const moved = queueViews().all.find((e) => (e.item?.key ?? e.key) === key);
    if (moved && ui.queue.open.has(groupIdOf(item))) ui.queue.open.add(groupIdOf(moved));
    if (out.apply.status === 'applied') {
      ui.justDone.unshift({ facilityName: item.facilityName, title: item.title, message: out.apply.steps.at(-1), link: S.simulator && item.accountId ? `${S.simulator.browserUrl}account/${encodeURIComponent(item.accountId)}` : null });
      toast(`Applied: ${item.facilityName}, ${item.title[0].toLowerCase()}${item.title.slice(1)}. ${out.apply.steps.at(-1)}`);
    } else if (out.apply.status === 'failed') toast(`The change did not complete: ${out.apply.error}`, 'bad');
    else if (out.apply.status === 'not_sent') toast('Saved, but not sent: writes to the live CRM are switched off.');
    else toast(decision === 'approve' ? 'Recorded. No CRM change was involved.' : decision === 'reject' ? 'Rejected and recorded with your reason.' : 'Marked unresolved with your reason.');
  } catch (error) {
    ui.errors.set(key, error.message);
    moved409 = error.status === 409;
    if (moved409) toast(error.message, 'bad');
  }
  ui.busy.delete(key);
  if (moved409) await refresh();
  render();
  return ok;
}

async function approveAll(facilityKey) {
  const recommended = () => S.items.filter((i) => i.facilityKey === facilityKey && i.status === 'open' && ['change', 'keep'].includes(i.stance));
  if (ui.confirmAll !== facilityKey) {
    ui.confirmAll = facilityKey;
    // Only the items on screen at this moment are approved. An item that
    // appears because of one of these approvals waits for its own decision.
    ui.confirmAllItems = recommended().map((i) => ({ key: i.key, fingerprint: i.fingerprint }));
    render();
    setTimeout(() => { if (ui.confirmAll === facilityKey) { ui.confirmAll = null; render(); } }, 5000);
    return;
  }
  ui.confirmAll = null;
  const name = S.items.find((i) => i.facilityKey === facilityKey)?.facilityName ?? 'this facility';
  let done = 0;
  // Each one is still saved as its own decision.
  for (const { key, fingerprint } of ui.confirmAllItems ?? []) {
    const item = S.items.find((i) => i.key === key);
    if (!item || item.status !== 'open' || item.fingerprint !== fingerprint) continue;
    if (!(await decide(key, 'approve'))) break;
    done += 1;
  }
  if (done > 1) toast(`${done} decisions recorded for ${name}. Each one is listed separately in History.`);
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
  if (['toggle-filter', 'queue-filter', 'draft', 'search', 'queue-search'].includes(act)) return;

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
    else if (act === 'goto-queue') { ui.drawer = null; ui.tab = 'queue'; ui.queue = { ...ui.queue, show: 'all', facility: el.dataset.facility, search: '', kinds: new Set(), stances: new Set(), outcomes: new Set(), open: new Set() };
      ui.queue.open = new Set(queueViews().all.filter((e) => e.facilityKey === el.dataset.facility).map(groupIdOf));
    }
    else if (act === 'queue-show') { ui.queue.show = el.dataset.show; ui.queue.open = new Set(); }
    else if (act === 'show-item') {
      const target = S.items.find((i) => i.key === el.dataset.id);
      ui.queue = { ...ui.queue, show: 'all', facility: null, search: '', kinds: new Set(), stances: new Set(), outcomes: new Set(), open: new Set([el.dataset.id, ...(target ? [groupIdOf(target)] : [])]) };
      render();
      document.getElementById(`row-${el.dataset.id}`)?.focus();
      return;
    }
    else if (act === 'queue-toggle') {
      // A click that ends a text selection is for copying, not for closing the row.
      if (el.tagName === 'TR' && String(window.getSelection())) return;
      if (!ui.queue.open.delete(el.dataset.id)) ui.queue.open.add(el.dataset.id);
    }
    else if (act === 'queue-drop') ui.queue[el.dataset.menuName].delete(el.dataset.value);
    else if (act === 'queue-clear-search') ui.queue.search = '';
    else if (act === 'queue-clear-facility') ui.queue.facility = null;
    else if (act === 'queue-clear-all') { ui.queue.search = ''; ui.queue.facility = null; ui.queue.kinds = new Set(); ui.queue.stances = new Set(); ui.queue.outcomes = new Set(); }
    else if (act === 'edit-decision') ui.drafts.set(`edit:${el.dataset.key}`, '1');
    else if (act === 'decide') { decide(el.dataset.key, el.dataset.decision); return; }
    else if (act === 'approve-all') { approveAll(el.dataset.facility); return; }
    else if (act === 'reset-review' || act === 'return-review') { switchReview(act === 'reset-review' ? 'reset' : 'return'); return; }
  }
  render();
});

document.addEventListener('change', (event) => {
  const el = event.target;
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
  if (el.dataset.act === 'draft') ui.drafts.set(el.dataset.key, el.value);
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
