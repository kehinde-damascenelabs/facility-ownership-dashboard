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
  queue: { show: 'needs', search: '', kinds: new Set(), stances: new Set(), facility: null, menu: null, open: new Set() },
  drafts: new Map(), errors: new Map(), busy: new Set(), confirmAll: null, justDone: [],
  drawer: null, running: false,
};

async function api(path, body) {
  const res = await fetch(path, body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'dashboard' }, body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `The request failed (${res.status}).`);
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

// ---------- header ----------

function renderHeader() {
  $('#operator').innerHTML = S.operators.map((o) => `<option value="${h(o.key)}"${o.key === S.operator.key ? ' selected' : ''}>${h(o.name)}</option>`).join('');
  const mode = $('#mode');
  mode.className = `mode ${S.mode.key}`;
  mode.title = S.mode.detail;
  mode.innerHTML = h(S.mode.label) + (S.simulator ? `${S.simulator.seededAt ? `<span class="seeded" title="When the local copy was taken from the real CRM. Changes made in the real CRM since then are not in it.">copied ${h(when(S.simulator.seededAt))}</span>` : ''}<a href="${h(S.simulator.browserUrl)}" target="_blank" rel="noopener">Open simulated CRM browser</a>` : '');

  const el = $('#runResult');
  const run = S.latestRun;
  const good = S.lastGoodRun;
  el.className = 'run-result';
  if (ui.running) {
    el.innerHTML = 'Checking the website and the CRM…';
  } else if (!run) {
    el.innerHTML = S.simulator && !S.simulator.seeded
      ? 'The simulated CRM is empty. Run <b>npm run sim:seed</b> once, then press Run Check.'
      : 'No check has run yet. Press <b>Run Check</b>.';
  } else if (run.status === 'failed') {
    el.className = 'run-result failed';
    el.innerHTML = `<b>Check failed</b> ${h(when(run.finished_at))}: ${h(run.error)} Nothing was changed.${good ? ` Showing the check of ${h(when(good.finished_at))}.` : ''}`;
  } else if (run.status === 'ok' && run.summary) {
    const s = run.summary;
    const site = s.site ?? {};
    el.innerHTML = `<b>Last check OK</b> ${h(when(run.finished_at))} (${h(run.trigger)}) · ${s.listings} listings (${site.directoryRead} in the directory over ${plural(site.directoryPages, 'page')}${site.announcedOnly ? ` + ${site.announcedOnly} announced elsewhere` : ''}${site.statedTotal ? `; site states ${site.statedTotal}` : '; the home page states no total'}${site.unreadLabels?.length ? `; page fields not read: ${h(site.unreadLabels.join(', '))}` : ''}) · ${s.facilityAccounts} facility accounts · <b>${S.counts.open} need a decision</b>${s.firstRun ? '' : ` (${s.newlyOpen} new in this check)`}, ${S.counts.unresolved} unresolved, ${S.counts.waiting} waiting`;
  } else {
    el.innerHTML = 'A check is running…';
  }
  $('#runBtn').disabled = ui.running;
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

const inView = (item) => {
  const show = ui.queue.show;
  if (show === 'needs') return ['open', 'apply_failed'].includes(item.status);
  if (show === 'unresolved') return item.status === 'unresolved';
  if (show === 'waiting') return item.status === 'waiting';
  if (show === 'decided') return ['approved', 'rejected'].includes(item.status);
  return true;
};

function queueFilterMenu(name, label, options, selected) {
  const open = ui.queue.menu === name;
  return `<span class="th"><button class="funnel ${selected.size ? 'on' : ''}" data-act="queue-menu" data-menu-name="${name}" type="button">${h(label)} ▾${selected.size ? ` ${selected.size}` : ''}</button>${open
    ? `<div class="menu" data-menu>${options.map(([value, text, n]) => `<label><input type="checkbox" data-act="queue-filter" data-menu-name="${name}" value="${h(value)}"${selected.has(value) ? ' checked' : ''}> ${h(text)} <small>${n}</small></label>`).join('')}</div>` : ''}</span>`;
}

const DECISION = { approve: ['Approved', 'ok'], reject: ['Rejected', 'muted'], unresolved: ['Unresolved', 'info'] };
const RESULT_OF = { applied: 'Applied and read back', failed: 'Failed', not_sent: 'Not sent (writes off)', local: 'Recorded locally', none: 'No CRM change' };
const EMPTY = {
  needs: 'Nothing needs a decision.', unresolved: 'Nothing is unresolved.', waiting: 'Nothing is waiting.',
  decided: 'Nothing has been decided without a CRM change.', all: 'There are no review items.', history: 'No decisions have been recorded yet.',
};

const stepList = (steps) => (steps.length ? `<ul class="steps">${steps.map((s) => `<li>${h(s)}</li>`).join('')}</ul>` : '');
const evidenceList = (basis, evidence) => `<ul class="why">
  ${basis ? `<li class="agree">Identity: ${h(basis)}</li>` : ''}
  ${evidence.map((e) => `<li class="${h(e.tone)}">${h(e.text)}</li>`).join('')}
</ul>`;
const valueBoxes = (row) => `<div class="values">
  <div class="value"><small>${h(row.valueLabels[0])}</small>${h(row.crmValue)}</div>
  <div class="value site"><small>${h(row.valueLabels[1])}</small>${h(row.siteValue)}</div>
</div>`;
const onAccount = (row) => (row.accountName && row.accountName !== row.facilityName ? `on ${row.accountName}` : '');
const findingCell = (row) => `${h(row.title)}<div class="sub one-line">${onAccount(row) ? `${h(onAccount(row))} · ` : ''}${h(row.crmValue)} → ${h(row.siteValue)}</div>`;

// The one line that says why an item stands where it does, when anything does.
function shortReason(item) {
  if (item.status === 'apply_failed') return `The change did not complete. ${item.decision.error ?? ''}`;
  if (item.status === 'waiting') return item.waitingOn;
  return item.decision?.reason || item.reopened || (item.matchOpen ? item.match?.reason : '') || '';
}

// One compact row per item, with its details in a second row that is drawn only
// while it is open. The button in the first cell is what the keyboard uses; the
// rest of the row also answers to the mouse.
function queueTable(statusHeading, rows) {
  const body = rows.map(({ id, name, facility, finding, status, reason, detail }) => {
    const open = ui.queue.open.has(id);
    return `<tr class="clickable${open ? ' open' : ''}" data-act="queue-toggle" data-id="${h(id)}">
      <td><button class="toggle" id="row-${h(id)}" data-act="queue-toggle" data-id="${h(id)}" type="button" aria-expanded="${open}" aria-label="Details: ${h(name)}">${open ? '▾' : '▸'}</button></td>
      <td>${facility}</td><td>${finding}</td><td>${status}</td><td><div class="clamp">${h(reason || '—')}</div></td>
    </tr>${open ? `<tr class="detail"><td colspan="5">${detail()}</td></tr>` : ''}`;
  }).join('');
  return `<div class="tablewrap"><table class="queue">
    <colgroup><col class="c-toggle"><col class="c-facility"><col class="c-finding"><col class="c-status"><col></colgroup>
    <thead><tr><th aria-label="Details"></th><th>Facility</th><th>Finding</th><th>${h(statusHeading)}</th><th>Reason</th></tr></thead>
    <tbody>${body}</tbody></table></div>`;
}

// What the facility as a whole offers: its state, the comparison and the bulk approval.
function facilityBar(key) {
  const all = S.items.filter((i) => i.facilityKey === key);
  const open = all.filter((i) => ['open', 'apply_failed'].includes(i.status)).length;
  const recommended = all.filter((i) => i.status === 'open' && ['change', 'keep'].includes(i.stance));
  const listing = S.listings.find((l) => l.id === key);
  return `<div class="facility-bar">
    ${listing ? badge(LISTING_LINK[listing.link]) : badge(ACCOUNT_LINK.not_listed)}
    <span class="sub">${open} of ${all.length} items for this facility awaiting a decision</span>
    <span class="spacer"></span>
    ${recommended.length > 1 ? `<button class="btn small" data-act="approve-all" data-facility="${h(key)}" type="button">${ui.confirmAll === key ? `Confirm: approve ${recommended.length} recommended` : `Approve all recommended (${recommended.length})`}</button>` : ''}
    <button class="btn small" data-act="open-compare" data-kind="facility" data-id="${h(key)}" type="button">Compare side by side</button>
  </div>`;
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
    right = `<div class="decided"><b class="label">Decision</b><b>Not decidable yet.</b> ${h(item.waitingOn)}</div>`;
  } else if (decided && !ui.drafts.has(`edit:${item.key}`)) {
    const d = item.decision;
    right = `<div class="decided"><b class="label">Recorded decision</b>${badge(STATUS[item.status])} <span class="sub">${h(when(d.decidedAt))}</span>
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
  const notes = earlier.length
    ? `<b class="label">Earlier review notes</b><ul class="notes">${earlier.map((d) => `<li>${badge(DECISION[d.decision])} <span class="sub">${h(when(d.decidedAt))}</span> ${h(d.reason || 'No note was written.')}</li>`).join('')}</ul>` : '';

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
  return `<div class="item">
    <div>
      <h4>${h(d.title)}${onAccount(d) ? `<span class="sub">${h(onAccount(d))}</span>` : ''}</h4>
      ${valueBoxes(d)}
      <b class="label">Evidence when this was decided</b>
      ${evidenceList(d.basis, d.evidence)}
      <div class="effect"><b>What approving was to do</b>${h(d.effect)}</div>
    </div>
    <div><div class="decided"><b class="label">Recorded decision</b>${badge(DECISION[d.decision])} <span class="sub">${h(when(d.decidedAt))}</span>
      <div class="reason"><span class="sub">Review note</span><br>${h(d.reason || 'No note was written.')}</div>
      <div>${h(RESULT_OF[d.applyStatus])}</div>
      ${d.error ? `<div class="notice bad">${h(d.error)}</div>` : ''}
      ${stepList(d.steps)}
      <div class="sub">CRM: ${h(d.target)}</div>
    </div></div>
  </div>`;
}

function queueTab() {
  const c = S.counts;
  const pills = [['needs', 'Needs decision', c.open], ['unresolved', 'Unresolved', c.unresolved], ['waiting', 'Waiting', c.waiting], ['decided', 'Decided, no CRM change', c.approved + c.rejected], ['all', 'All items', c.items], ['history', 'History', S.history.length]];
  const pillsHtml = `<div class="pills">${pills.map(([key, label, n]) => `<button class="pill" data-act="queue-show" data-show="${key}" aria-pressed="${ui.queue.show === key}" type="button">${h(label)}<b>${n}</b></button>`).join('')}</div>`;
  const lede = `<p class="lede">One row per item, one decision per difference. Open a row for its evidence, decision and notes. <b>Ready to approve</b> means the evidence supports the change. <b>Needs your judgment</b> means it does not, and the tool recommends nothing. A facility is reconciled only when every one of its differences has a decision. A change that has been applied and read back leaves the queue and stays in History. ${c.ready} ready, ${c.judgment} need judgment, ${c.keep} recommend no change${c.failed ? `, ${c.failed} failed` : ''}.</p>`;

  if (ui.queue.show === 'history') {
    const rows = S.history.map((d) => ({
      id: `history-${d.id}`, name: `${d.facilityName}, ${d.title}, ${when(d.decidedAt)}`,
      facility: `<b>${h(d.facilityName)}</b>`, finding: findingCell(d),
      status: `${badge(DECISION[d.decision])}<div class="sub">${h(when(d.decidedAt))}</div><div class="sub">${h(RESULT_OF[d.applyStatus])}</div>`,
      reason: d.reason, detail: () => historyHtml(d),
    }));
    return `${pillsHtml}<p class="lede">Every decision ever recorded, newest first. Decisions are never edited or removed; changing your mind adds a new row.</p>
      ${rows.length ? queueTable('Decision', rows) : `<div class="empty">${EMPTY.history}</div>`}`;
  }

  const needle = ui.queue.search.trim().toLowerCase();
  const base = S.items.filter(inView);
  const shown = base.filter((i) => (!ui.queue.kinds.size || ui.queue.kinds.has(typeOf(i)))
    && (!ui.queue.stances.size || ui.queue.stances.has(i.stance))
    && (!ui.queue.facility || i.facilityKey === ui.queue.facility)
    && (!needle || `${i.facilityName} ${i.facilityPlace} ${i.title} ${KIND[typeOf(i)]} ${i.crmValue} ${i.siteValue} ${i.accountName ?? ''}`.toLowerCase().includes(needle)));
  const tally = (list, pick) => list.reduce((m, i) => m.set(pick(i), (m.get(pick(i)) ?? 0) + 1), new Map());
  const kinds = [...tally(base, typeOf)].map(([k, n]) => [k, KIND[k], n]).sort((a, b) => a[1].localeCompare(b[1]));
  const stances = [...tally(base, (i) => i.stance)].map(([k, n]) => [k, STANCE[k][0], n]);

  const chips = [];
  if (needle) chips.push(`<button class="chip" data-act="queue-clear-search" type="button">Search: ${h(ui.queue.search)} <span>×</span></button>`);
  if (ui.queue.facility) chips.push(`<button class="chip" data-act="queue-clear-facility" type="button">Facility: ${h(S.items.find((i) => i.facilityKey === ui.queue.facility)?.facilityName ?? 'selected')} <span>×</span></button>`);
  for (const k of ui.queue.kinds) chips.push(`<button class="chip" data-act="queue-drop" data-menu-name="kinds" data-value="${h(k)}" type="button">Type: ${h(KIND[k])} <span>×</span></button>`);
  for (const k of ui.queue.stances) chips.push(`<button class="chip" data-act="queue-drop" data-menu-name="stances" data-value="${h(k)}" type="button">Tool's position: ${h(STANCE[k][0])} <span>×</span></button>`);

  // Items of one facility stay next to each other.
  const groups = new Map();
  for (const item of shown) {
    if (!groups.has(item.facilityKey)) groups.set(item.facilityKey, []);
    groups.get(item.facilityKey).push(item);
  }
  const rows = [...groups.values()].flat().map((item) => {
    const under = item.decision && item.status !== 'apply_failed' ? h(when(item.decision.decidedAt))
      : ['open', 'apply_failed'].includes(item.status) ? badge(STANCE[item.stance]) : '';
    return {
      id: item.key, name: `${item.facilityName}, ${item.title}`,
      facility: `<b>${h(item.facilityName)}</b><div class="sub">${h(item.facilityPlace)}</div>`, finding: findingCell(item),
      status: `${badge(STATUS[item.status])}<div class="sub">${under}</div>`,
      reason: shortReason(item), detail: () => itemHtml(item),
    };
  });
  // What was just applied has usually left the view, so its confirmation is shown
  // above the table. Only the latest few, so the table stays near the top.
  let done = ui.justDone.slice(0, 3).map((d) => `<div class="done-line">✓ ${h(d.facilityName)}, ${h(d.title)}: ${h(d.message)}${d.link ? ` <a href="${h(d.link)}" target="_blank" rel="noopener">See it in the simulated CRM</a>` : ''}</div>`).join('');
  if (ui.justDone.length > 3) done += `<p class="sub">${plural(ui.justDone.length - 3, 'earlier change')} applied since this page opened. History lists them.</p>`;

  return `${pillsHtml}${lede}
    <div class="toolbar">
      <input class="search" id="search-queue" data-act="queue-search" type="search" placeholder="Search facilities and items" value="${h(ui.queue.search)}" aria-label="Search the review queue">
      ${queueFilterMenu('kinds', 'Type', kinds, ui.queue.kinds)}
      ${queueFilterMenu('stances', "Tool's position", stances, ui.queue.stances)}
      <span class="shown">${plural(shown.length, 'item')} in ${groups.size} ${groups.size === 1 ? 'facility' : 'facilities'}</span>
      <div class="chips">${chips.join('')}${chips.length ? '<button class="btn small" data-act="queue-clear-all" type="button">Clear all filters</button>' : ''}</div>
    </div>
    ${done}
    ${rows.length ? queueTable('Status or decision', rows) : `<div class="empty">${base.length ? 'Nothing matches these filters.' : EMPTY[ui.queue.show]}</div>`}`;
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
  ui.running = true;
  render();
  try {
    const out = await api('/api/run', {});
    S = out.state;
    if (out.result.status === 'ok') toast(`Check finished: ${out.result.summary.open} need a decision, ${out.result.summary.newlyOpen} new in this check.`);
    else toast(`Check ${out.result.status}: ${out.result.error} Nothing was changed.`, 'bad');
  } catch (error) {
    toast(error.message, 'bad');
  }
  ui.running = false;
  render();
}

async function decide(key, decision) {
  const item = S.items.find((i) => i.key === key);
  if (!item || ui.busy.has(key)) return false;
  const reason = (ui.drafts.get(key) ?? (item.status === 'apply_failed' ? item.decision?.reason ?? '' : '')).trim();
  ui.errors.delete(key);
  ui.busy.add(key);
  render();
  let ok = false;
  try {
    const out = await api('/api/decide', { key, fingerprint: item.fingerprint, decision, reason });
    S = out.state;
    ui.drafts.delete(key);
    ui.drafts.delete(`edit:${key}`);
    ok = out.apply.status !== 'failed';
    if (out.apply.status === 'applied') {
      ui.justDone.unshift({ facilityName: item.facilityName, title: item.title, message: out.apply.steps.at(-1), link: S.simulator && item.accountId ? `${S.simulator.browserUrl}account/${encodeURIComponent(item.accountId)}` : null });
      toast(`Applied: ${item.facilityName}, ${item.title[0].toLowerCase()}${item.title.slice(1)}. ${out.apply.steps.at(-1)}`);
    } else if (out.apply.status === 'failed') toast(`The change did not complete: ${out.apply.error}`, 'bad');
    else if (out.apply.status === 'not_sent') toast('Saved, but not sent: writes to the live CRM are switched off.');
    else toast(decision === 'approve' ? 'Recorded. No CRM change was involved.' : decision === 'reject' ? 'Rejected and recorded with your reason.' : 'Marked unresolved with your reason.');
  } catch (error) {
    ui.errors.set(key, error.message);
  }
  ui.busy.delete(key);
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
    else if (act === 'goto-queue') { ui.drawer = null; ui.tab = 'queue'; ui.queue = { ...ui.queue, show: 'all', facility: el.dataset.facility, search: '', kinds: new Set(), stances: new Set(), open: new Set() }; }
    else if (act === 'queue-show') { ui.queue.show = el.dataset.show; ui.queue.open = new Set(); }
    else if (act === 'queue-toggle') {
      // A click that ends a text selection is for copying, not for closing the row.
      if (el.tagName === 'TR' && String(window.getSelection())) return;
      if (!ui.queue.open.delete(el.dataset.id)) ui.queue.open.add(el.dataset.id);
    }
    else if (act === 'queue-drop') ui.queue[el.dataset.menuName].delete(el.dataset.value);
    else if (act === 'queue-clear-search') ui.queue.search = '';
    else if (act === 'queue-clear-facility') ui.queue.facility = null;
    else if (act === 'queue-clear-all') { ui.queue.search = ''; ui.queue.facility = null; ui.queue.kinds = new Set(); ui.queue.stances = new Set(); }
    else if (act === 'edit-decision') ui.drafts.set(`edit:${el.dataset.key}`, '1');
    else if (act === 'decide') { decide(el.dataset.key, el.dataset.decision); return; }
    else if (act === 'approve-all') { approveAll(el.dataset.facility); return; }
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
  if (ui.running || ui.busy.size) return;
  try { S = await api('/api/state'); render(); } catch { /* the next action reports the problem */ }
}
window.addEventListener('focus', refresh);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });

S = await api('/api/state');
render();
