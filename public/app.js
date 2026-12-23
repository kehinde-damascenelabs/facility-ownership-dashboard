'use strict';
// Dashboard front end. All text from the website or CRM is escaped before it is shown.
const $ = s => document.querySelector(s);
const money = n => '$' + Number(n || 0).toLocaleString('en-US');
const when = iso => iso ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
const tail = id => '…' + id.slice(-5);

const TYPES = {
  parent: ['Wrong parent', 'bad'], noparent: ['Missing parent', 'warn'], name: ['Stale name', 'warn'], address: ['Address conflict', 'warn'],
  create: ['Missing CRM record', 'bad'], dup: ['Possible duplicate', 'multi'], multi: ['Needs a match decision', 'multi'], offsite: ['Not on website', 'warn'],
};
const STRENGTH = { strong: ['Strong match', 'ok'], review: ['Needs review', 'warn'], none: ['No counterpart', 'bad'] };
const MATCH = { yes: ['Linked to website listing', 'ok'], possible: ['Possible candidate', 'multi'], no: ['Not linked', ''] };
const CSTAT = {
  matched: ['Linked, no change', 'ok'], change: ['Linked, needs change', 'warn'], duplicate: ['Linked, possible duplicate', 'multi'],
  review: ['Not linked, needs review', 'multi'], missing: ['Missing from CRM', 'bad'],
  approved: ['Change approved, not sent', ''], rejected: ['Finding dismissed or rejected', ''], unresolved: ['Recorded unresolved', 'warn'],
};

let data = null; // latest server state
let loadError = '';
const ui = { tab: 'crm', view: 'pending', detail: null, compare: null, pick: {}, operator: 'bellhaven', pop: null };

const pill = ([text, kind]) => `<span class="pill ${kind}">${esc(text)}</span>`;
const accounts = () => data.snapshot?.accounts ?? [];
const communities = () => data.snapshot?.communities ?? [];
const acct = id => accounts().find(a => a.account_id === id);
const comm = slug => communities().find(c => c.slug === slug);
const byStatus = status => data.proposals.filter(p => p.status === status);
const proposalOf = fingerprint => data.proposals.find(p => p.fingerprint === fingerprint);
const isRunning = () => Boolean(data?.step) || data?.lastRun?.status === 'running';
const isBellhaven = a => a.parent_id === data.snapshot.operatorId;
const parentName = a => a.parent_name ? a.parent_name.replace(' (Parent Account)', '') : 'No parent';

/* ---------- header ---------- */
function renderRun() {
  const run = data.lastRun;
  const ok = data.lastSuccess;
  let line = `${pill(['Never run', ''])} <span>No results yet</span>`;
  if (isRunning()) line = `${pill(['Running', 'multi'])} <span>Started ${esc(when(run?.startedAt))}</span>`;
  else if (run?.status === 'failed') line = `${pill(['Failed', 'bad'])} <span>Last run ${esc(when(run.finishedAt))}${ok ? ` · last success ${esc(when(ok.finishedAt))}` : ''}</span>`;
  else if (ok) line = `${pill(['Success', 'ok'])} <span>Last run ${esc(when(ok.finishedAt))} · ${ok.summary.communities} communities · ${ok.summary.accounts} facility accounts · ${byStatus('pending').length} to review</span>`;
  $('#run').innerHTML = line + `<button class="primary" data-act="run" ${isRunning() ? 'disabled' : ''}>${isRunning() ? 'Running…' : 'Run Check'}</button>`;
}

function renderTabs() {
  const tabs = [['crm', 'CRM Accounts'], ['com', 'Source Listings'], ['queue', `Review Queue${data.snapshot ? ` (${byStatus('pending').length})` : ''}`]];
  $('#tabs').innerHTML = tabs.map(([k, t]) => `<button role="tab" aria-selected="${ui.tab === k}" data-tab="${k}">${t}</button>`).join('');
}

function banner() {
  if (loadError) return `<div class="banner bad" role="alert">${esc(loadError)}</div>`;
  const last = data.lastSuccess ? `the last successful run, ${when(data.lastSuccess.finishedAt)}` : '';
  if (isRunning()) {
    return `<div class="banner info" role="status"><strong>Check in progress${data.step ? `: ${esc(data.step)}` : ''}.</strong> ${last ? `You are seeing results from ${esc(last)}.` : 'This is the first run, so results appear when it finishes.'}<div class="bar"><i></i></div></div>`;
  }
  if (data.lastRun?.status === 'failed') {
    return `<div class="banner bad" role="alert"><strong>The last run did not finish.</strong> ${esc(data.lastRun.message)}<br>${last ? `Everything below is from ${esc(last)}. No findings were changed.` : 'There are no earlier results to show.'}</div>`;
  }
  return '';
}

/* ---------- queue ---------- */
const chosenLabel = p => p.choice && p.choices ? p.choices.options.find(o => o.key === p.choice) : null;
const LAST_COLUMN = {
  pending: { key: 'evidence', label: 'Evidence', kind: 'values', get: p => STRENGTH[p.strength][0] },
  approved: { key: 'write', label: 'CRM write', kind: 'values', get: p => (p.outdated ? 'Out of date' : 'Not sent to CRM') },
  rejected: { key: 'reason', label: 'Your reason', kind: 'text', get: p => p.note || 'None given' },
  unresolved: { key: 'reason', label: 'Why unresolved', kind: 'text', get: p => p.note },
};
const VIEWS = ['pending', 'approved', 'rejected', 'unresolved'];
const queueColumns = () => [
  { key: 'facility', label: 'Facility', kind: 'text', get: p => p.title },
  { key: 'finding', label: 'Finding', kind: 'values', get: p => TYPES[p.type][0] },
  ui.view === 'pending' ? { key: 'why', label: 'Why it was flagged', kind: 'text', get: p => p.why }
    : { key: 'decided', label: 'Decided', kind: 'text', get: p => when(p.decidedAt) },
  { key: 'change', label: 'Proposed change', kind: 'text', get: p => p.change },
  LAST_COLUMN[ui.view],
];

function queue() {
  if (!data.snapshot) return emptyNever();
  const columns = queueColumns();
  const all = byStatus(ui.view);
  const rows = Tables.apply('queue', all, columns, p => `${p.title} ${p.why} ${p.change}`);
  let h = `<div class="toolbar"><div class="seg">${VIEWS.map(v => `<button data-view="${v}" aria-pressed="${ui.view === v}">${v[0].toUpperCase() + v.slice(1)} (${byStatus(v).length})</button>`).join('')}</div>
    ${searchBox('queue', 'Search facility or reason')}</div>${Tables.bar('queue', columns, rows.length, all.length)}`;
  if (!all.length) return h + `<div class="empty"><h2>${ui.view === 'pending' ? 'Nothing waiting for review' : 'Nothing here yet'}</h2><div class="sub">${ui.view === 'pending' ? 'The last run found no new differences. Decisions you already made are not asked again while the evidence and change stay the same.' : ''}</div></div>`;
  h += `<div class="scroll"><table>${Tables.head('queue', columns)}<tbody>`;
  h += rows.map(p => {
    const chosen = chosenLabel(p);
    const end = ui.view === 'approved' ? `${pill(['Not sent to CRM', ''])}<div class="sub">${p.outdated ? 'Out of date: the data has changed since you approved' : 'Saved on this computer only'}</div>`
      : ui.view === 'rejected' || ui.view === 'unresolved' ? `${esc(p.note || 'None given')}<div class="sub">Returns only if the evidence or change differs</div>`
        : pill(STRENGTH[p.strength]);
    return `<tr class="click" data-open="${p.fingerprint}"><td><strong>${esc(p.title)}</strong>${p.reopened && p.status === 'pending' ? '<div><span class="pill multi">Changed since your last decision</span></div>' : ''}</td>
      <td>${pill(TYPES[p.type])}</td><td>${esc(ui.view === 'pending' ? p.why : when(p.decidedAt))}</td>
      <td>${esc(p.change)}${chosen ? `<div class="sub">Chosen: ${esc(chosen.label)} ${chosen.key === 'none' ? '' : esc(tail(chosen.key))}</div>` : ''}</td>
      <td>${end}</td><td><button data-open="${p.fingerprint}">${ui.view === 'pending' ? 'Review' : 'View'}</button></td></tr>`;
  }).join('');
  return h + `</tbody></table></div>${rows.length ? '' : noResults('queue')}`;
}

/* ---------- comparison ---------- */
// The server decides what agrees; this only lays it out. Website column on the right, CRM on the left.
const FIELD_ROWS = [['name', 'Name'], ['street', 'Street'], ['city', 'City'], ['state', 'State'], ['zip', 'ZIP'], ['phone', 'Phone'],
  ['administrator', 'Administrator'], ['care', 'Care'], ['parent', 'Parent']];
const CRM_ONLY = [['Status', a => a.status], ['Lifetime revenue', a => money(a.lifetime_revenue)], ['Outstanding AR', a => money(a.outstanding_ar)], ['Record ID', a => a.account_id]];
const TAG = { agree: ['Agrees', 'same'], differ: ['Differs', ''], none: ['No evidence', 'none'] };
const LINK = { linked: ['Linked to this listing', 'ok'], candidate: ['Possible candidate, not linked', 'multi'] };
const webValue = (l, key) => ({ care: l.care.join(', '), parent: 'Bellhaven Senior Living (lists it)' })[key] ?? l[key] ?? '';

/** `records` is [{ account, info: { link, because, fields } }]. */
function compareTable(records, slug, { survivor, locked, fingerprint } = {}) {
  const listing = slug && comm(slug);
  const cols = records.length ? records : [null];
  const solo = !listing && records.length === 1 && records[0].account;
  const noListing = !solo ? '' : solo.duplicate_of_account ? 'Marked as a duplicate. Compare the surviving record.'
    : 'This record is not linked to a Bellhaven listing.' + (isBellhaven(solo) ? '<br>This alone does not show a new owner.' : '');
  const total = FIELD_ROWS.length + CRM_ONLY.length;

  let h = '<div class="scroll"><table class="cmp"><thead><tr><th>Field</th>';
  h += cols.map(r => {
    if (!r) return '<th class="side">CRM</th>';
    const radio = survivor !== undefined && r.info.link === 'linked'
      ? `<div><label class="f"><input type="radio" name="pick" data-pick="${fingerprint}" value="${r.account.account_id}" ${survivor === r.account.account_id ? 'checked' : ''} ${locked ? 'disabled' : ''}> Keep this record</label></div>` : '';
    return `<th class="side">CRM · ${esc(tail(r.account.account_id))}<div>${r.info.link ? pill(LINK[r.info.link]) : ''}</div>${radio}</th>`;
  }).join('');
  h += '<th class="side web">Source listing</th></tr></thead><tbody>';

  const empty = (i, n) => !n && !i ? `<td rowspan="${total}" class="none">No CRM record.<br>See the search evidence.</td>` : '';
  FIELD_ROWS.forEach(([key, label], i) => {
    h += `<tr><td>${label}</td>`;
    cols.forEach((r, n) => {
      if (!r) { h += empty(i, n); return; }
      const field = r.info.fields?.find(f => f.key === key);
      const plain = { name: r.account.name, street: r.account.billing_street, city: r.account.billing_city, state: r.account.billing_state,
        zip: r.account.billing_zip, phone: r.account.phone, care: r.account.care_type, parent: parentName(r.account) };
      const value = (field ? field.crm : plain[key]) || 'Blank';
      const [word, kind] = field && listing ? TAG[field.status] : ['', ''];
      h += `<td class="${field && listing && field.status === 'differ' ? 'diff' : ''}">${esc(value)}${word ? `<span class="tag ${kind}">${word}${field.detail ? ` ${esc(field.detail)}` : ''}</span>` : ''}</td>`;
    });
    if (!listing) h += i ? '' : `<td rowspan="${total}" class="web none">${noListing}</td>`;
    else h += `<td class="web">${esc(webValue(listing, key)) || '<span class="none">Not stated</span>'}</td>`;
    h += '</tr>';
  });
  CRM_ONLY.forEach(([label, get], i) => {
    h += `<tr><td>${label}</td>${cols.map(r => r ? `<td>${esc(get(r.account))}</td>` : '').join('')}${listing ? '<td class="web none">Not on website</td>' : ''}</tr>`;
  });
  return h + '</tbody></table></div>';
}

/** Why the tool linked each record, or why it is only a candidate. */
function reasonsCard(records) {
  records = records.filter(r => r.info.link);
  if (!records.length) return '';
  return `<div class="card spaced"><h3>Why these records are linked or considered</h3><ul class="ev">${records.map(r => `<li>${r.info.link === 'linked' ? '<i class="ok">✓</i>' : '<i class="warn">?</i>'}<span><strong>${esc(r.account.name)}</strong> ${esc(tail(r.account.account_id))}: ${esc(r.info.link === 'linked' ? 'Linked. ' : 'Candidate only. ')}${esc((r.info.because ?? []).join(' '))}</span></li>`).join('')}</ul></div>`;
}

const pickOf = p => (p.status === 'pending' ? ui.pick[p.fingerprint] : p.choice) ?? p.choices?.defaultKey ?? null;
const effectOf = p => p.effects?.[p.choices ? pickOf(p) : 'default'];
// A record can leave the CRM snapshot after a decision, so missing ones are skipped.
const recordsOf = p => p.accountIds.map(id => ({ account: acct(id), info: p.compare?.[id] ?? {} })).filter(r => r.account)
  .sort((a, b) => (b.info.link === 'linked') - (a.info.link === 'linked'));

function effectPanel(p, effect) {
  if (p.reviewOnly) return `<p><strong>No change is proposed.</strong> The evidence does not support one.</p><div class="sub">What would settle it: ${esc(effect.keeps)}</div>`;
  if (!effect) return '<div class="sub">Choose the surviving record above to see the exact change.</div>';
  const c = effect.check;
  const check = c ? `<div class="check"><strong>Billing check on ${esc(tail(c.account))}</strong><br>Lifetime revenue above $0: <b>${c.lifetimeRevenue > 0 ? 'Yes' : 'No'}</b> (${money(c.lifetimeRevenue)})<br>Outstanding AR above $0: <b>${c.outstandingAr > 0 ? 'Yes' : 'No'}</b> (${money(c.outstandingAr)})<br>${c.preserve ? 'Both are true: <strong>preserve the old record</strong>.' : 'Not both true: <strong>update the existing record directly</strong>.'}</div>` : '';
  const warning = effect.warning ? `<div class="check">${pill(['Warning', 'bad'])} ${esc(effect.warning)}</div>` : '';
  return `${check}${warning}<ol class="ops">${effect.ops.map(o => `<li>${esc(o.text)}</li>`).join('')}</ol><div class="sub">${esc(effect.keeps)}</div>`;
}

const DECISION = { approved: ['Approved', 'ok'], rejected: ['Rejected', 'bad'], unresolved: ['Unresolved', 'warn'], withdrawn: ['Moved back to pending', ''] };

function historyCard(p) {
  const entries = (p.history ?? []).filter((h, i) => !(i === 0 && h.sameProposal && h.decision === p.status));
  if (!entries.length) return '';
  return `<div class="card spaced"><h3>Earlier decisions</h3><ul class="ev">${entries.map(h => `<li>${pill(DECISION[h.decision] ?? [h.decision, ''])}<span>${esc(when(h.decidedAt))}: ${esc(h.change)}${h.note ? `. Reason: ${esc(h.note)}` : ''}${h.sameProposal ? '' : ' <span class="sub">(on earlier evidence or a different change)</span>'}</span></li>`).join('')}</ul></div>`;
}

function detail() {
  const p = proposalOf(ui.detail);
  if (!p) { ui.detail = null; return queue(); }
  const pick = pickOf(p);
  const locked = p.status !== 'pending';
  const effect = effectOf(p);
  const records = recordsOf(p);
  const icon = { ok: '<i class="ok">✓</i>', warn: '<i class="warn">!</i>', bad: '<i class="bad">✕</i>' };
  const list = byStatus(p.status);
  const i = list.findIndex(x => x.fingerprint === p.fingerprint);
  const dismiss = `<button class="danger" data-act="reject">${p.reviewOnly || p.type === 'offsite' ? 'Dismiss' : 'Reject'}</button>`;
  const actions = p.status === 'pending'
    ? `${p.reviewOnly ? '<button class="primary" data-act="unresolved">Record as unresolved</button>' : `<button class="primary" data-act="approve" ${effect ? '' : 'disabled'}>${p.type === 'offsite' ? 'Approve note' : 'Approve'}</button>`}${dismiss}<span class="sub">Saved on this computer. Nothing is written to the CRM in this phase.</span>`
    : `${pill(DECISION[p.status])} <span class="sub">${esc(when(p.decidedAt))} · ${p.status === 'approved' ? 'Not sent to CRM' : esc(p.note || 'No reason given')}</span> <button data-act="undo">Move back to pending</button>`;

  return `<div class="toolbar"><button data-act="back">← Back</button><span class="push"></span>
      <button data-open="${list[i - 1]?.fingerprint ?? ''}" ${i > 0 ? '' : 'disabled'}>Previous</button><span class="sub">${i + 1} of ${list.length}</span><button data-open="${list[i + 1]?.fingerprint ?? ''}" ${i < list.length - 1 ? '' : 'disabled'}>Next</button></div>
    <h2>${esc(p.title)} ${pill(TYPES[p.type])} ${pill(STRENGTH[p.strength])}</h2><p>${esc(p.why)}${p.reopened ? ' <span class="pill multi">Changed since your last decision</span>' : ''}</p>
    ${compareTable(records, p.listing, p.type === 'dup' && !p.reviewOnly ? { survivor: pick, locked, fingerprint: p.fingerprint } : {})}
    <div class="grid2"><div class="card"><h3>Evidence</h3><ul class="ev">${p.evidence.map(([k, t]) => `<li>${icon[k]}<span>${esc(t)}</span></li>`).join('')}</ul></div>
    <div class="card"><h3>${p.reviewOnly ? 'Correction' : 'Exact correction proposed'}</h3>${effectPanel(p, effect)}</div></div>
    ${p.separate.length ? `<div class="card spaced"><h3>Separate differences, not changed</h3><ul class="ev">${p.separate.map(t => `<li><i class="warn">!</i><span>${esc(t)}</span></li>`).join('')}</ul></div>` : ''}
    ${reasonsCard(records)}${historyCard(p)}
    ${p.outdated && locked ? '<div class="banner bad spaced">Out of date: the website or CRM has changed since this decision, so the comparison above may not match it.</div>' : ''}
    <div class="actions sticky">${actions}</div>`;
}

/** Contact details that disagree on a linked record. Shown even when no correction is proposed. */
function differencesCard(records) {
  const lines = records.filter(r => r.info.link === 'linked').flatMap(r => (r.info.fields ?? [])
    .filter(f => ['phone', 'administrator', 'care'].includes(f.key) && f.status === 'differ')
    .map(f => `${r.account.name} ${tail(r.account.account_id)}: ${f.label} differs. CRM "${f.crm}", website "${f.web}".`));
  if (!lines.length) return '';
  return `<div class="card spaced"><h3>Separate differences, not changed</h3><ul class="ev">${lines.map(t => `<li><i class="warn">!</i><span>${esc(t)}</span></li>`).join('')}</ul></div>`;
}

/* Compare view reached from a data tab: every linked or candidate record for the listing, side by side. */
function compareView() {
  const { kind, id } = ui.compare;
  const slug = kind === 'crm' ? acct(id)?.listing ?? null : id;
  const found = slug ? accounts().filter(a => a.listing === slug) : [acct(id)].filter(Boolean);
  const rank = a => (a.account_id === id ? 0 : a.match === 'yes' ? 1 : 2);
  const records = found.sort((a, b) => rank(a) - rank(b)).map(a => ({ account: a, info: { link: { yes: 'linked', possible: 'candidate' }[a.match], because: a.because, fields: a.fields?.length ? a.fields : null } }));
  const dupOf = kind === 'crm' && acct(id)?.duplicate_of_account;
  const open = slug ? byStatus('pending').filter(p => p.listing === slug) : byStatus('pending').filter(p => p.accountIds.includes(id));
  const linked = records.filter(r => r.info.link === 'linked').length;
  const summary = !records.length ? 'No CRM record matches this listing.'
    : !slug ? 'No source listing is linked to this record.'
      : records.length > 1 ? `${records.length} CRM records to compare: ${linked} linked, ${records.length - linked} possible.`
        : linked ? 'One CRM record is linked to this listing.' : 'One possible record. It is not linked.';
  const searched = !records.length && data.proposals.find(p => p.type === 'create' && p.listing === slug);
  const correction = open.length
    ? `<ul class="ev">${open.map(p => `<li><i class="warn">!</i><span>${esc(p.change)} <button class="link" data-open="${p.fingerprint}">Open proposal</button></span></li>`).join('')}</ul>`
    : '<div class="sub">No correction is waiting for review.</div>';
  return `<div class="toolbar"><button data-act="back">← Back</button></div>
    <h2>Compare</h2><p class="sub">${summary}</p>
    ${dupOf ? `<p><button data-compare="crm:${esc(dupOf)}">Compare surviving record ${esc(tail(dupOf))}</button></p>` : ''}${compareTable(records, slug)}
    ${slug ? reasonsCard(records) : ''}
    ${searched ? `<div class="card spaced"><h3>Search evidence</h3><ul class="ev">${searched.evidence.map(([, t]) => `<li>${esc(t)}</li>`).join('')}</ul></div>` : ''}
    <div class="card spaced"><h3>Correction</h3>${correction}</div>
    ${differencesCard(records)}`;
}

/* ---------- data tabs ---------- */
const statusLabel = status => CSTAT[status] ?? ['Run Check to refresh', ''];
const comStatus = c => {
  const mine = data.proposals.filter(p => p.listing === c.slug && !p.outdated);
  if (!mine.length || mine.some(p => p.status === 'pending')) return c.status;
  // Everything about this listing is decided: show the decision that still matters most.
  return ['approved', 'unresolved', 'rejected'].find(status => mine.some(p => p.status === status)) ?? c.status;
};
const approvedNote = a => byStatus('approved').some(p => !p.outdated && p.accountIds.includes(a.account_id)) ? '<div class="sub">Change approved, not sent</div>' : '';
const stale = () => (isRunning() || data.lastRun?.status === 'failed') && data.lastSuccess ? `<div class="count">From the last successful run, ${esc(when(data.lastSuccess.finishedAt))}</div>` : '';
const yesNo = v => (v ? 'Yes' : 'No');

const crmColumns = () => [
  { key: 'name', label: 'Account name', kind: 'text', get: a => a.name },
  { key: 'parent', label: 'Parent', kind: 'values', get: a => parentName(a) },
  { key: 'location', label: 'Location', kind: 'values', get: a => `${a.billing_city}, ${a.billing_state}` },
  { key: 'care', label: 'Care type', kind: 'values', get: a => a.care_type || 'Blank' },
  { key: 'status', label: 'Status', kind: 'values', get: a => a.status },
  { key: 'linked', label: 'Website listing', kind: 'values', get: a => MATCH[a.match][0] },
  { key: 'bellhaven', label: 'Parent is Bellhaven', kind: 'values', get: a => yesNo(isBellhaven(a)), hidden: true },
];
// The shortcut is just these two filters; it stays visibly "on" while they are exactly what is applied.
const SHORTCUT = () => ({ linked: [MATCH.yes[0]], bellhaven: ['No'] });
const shortcutOn = () => !Tables.of('crm').q && JSON.stringify(Object.entries(Tables.of('crm').filters).sort()) === JSON.stringify(Object.entries(SHORTCUT()).sort());
const one = key => Tables.of('crm').filters[key]?.length === 1 ? Tables.of('crm').filters[key][0] : '';
const select = (key, label, options) => `<label class="f">${label}<select data-select="${key}"><option value="">Any</option>${options.map(o => `<option value="${esc(o)}" ${one(key) === o ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></label>`;
const searchBox = (table, placeholder) => `<input type="search" id="search" data-search="${table}" value="${esc(Tables.of(table).q)}" placeholder="${placeholder}" aria-label="${placeholder}">`;
const noResults = table => `<div class="empty"><h2>No rows match these filters</h2><button data-clear="${table}">Clear filters</button></div>`;
const emptyNever = () => `<div class="empty"><h2>No data yet</h2><p class="sub">Run Check reads the Bellhaven website and the CRM accounts, then lists anything that needs a decision.</p>${isRunning() ? '' : '<button class="primary" data-act="run">Run Check</button>'}</div>`;

function crmTab() {
  if (!data.snapshot) return emptyNever();
  const columns = crmColumns();
  const all = [...accounts()].sort((a, b) => a.name.localeCompare(b.name));
  const rows = Tables.apply('crm', all, columns, a => [a.name, a.parent_name, a.billing_city, a.billing_street, a.billing_zip, a.account_id].join(' '));
  let h = `<div class="toolbar">${searchBox('crm', 'Search name, parent, city, ZIP')}
    ${select('bellhaven', 'Parent is Bellhaven', ['Yes', 'No'])}
    ${select('linked', 'Linked to a Bellhaven listing', Object.values(MATCH).map(m => m[0]))}
    <button class="${shortcutOn() ? 'primary' : ''}" data-act="elsewhere" aria-pressed="${shortcutOn()}">Listed by Bellhaven, filed elsewhere</button></div>
    ${shortcutOn() ? '<div class="banner info">Shortcut on: showing records <strong>linked to a Bellhaven listing</strong> whose <strong>CRM parent is not Bellhaven</strong> (another operator or blank).</div>' : ''}
    ${Tables.bar('crm', columns, rows.length, all.length)}`;
  h += `<div class="scroll"><table>${Tables.head('crm', columns)}<tbody>`;
  h += rows.map(a => `<tr class="click" data-acct="${a.account_id}"><td><button class="link" data-acct="${a.account_id}">${esc(a.name)}</button></td><td>${a.parent_id ? esc(parentName(a)) : '<span class="none">No parent</span>'}</td><td>${esc(a.billing_city)}, ${esc(a.billing_state)}</td><td>${esc(a.care_type)}</td>
    <td>${pill([a.status, a.status === 'Active' ? 'ok' : ''])}${approvedNote(a)}</td><td>${pill(MATCH[a.match])}</td><td><button data-compare="crm:${a.account_id}">Compare</button></td></tr>`).join('');
  return h + `</tbody></table></div>${rows.length ? '' : noResults('crm')}<div class="count">Facility accounts only; parent company records are not listed.</div>${stale()}`;
}

const comColumns = () => [
  { key: 'community', label: 'Community', kind: 'text', get: c => c.name },
  { key: 'address', label: 'Address', kind: 'text', get: c => `${c.street}, ${c.city}, ${c.state} ${c.zip}` },
  { key: 'care', label: 'Care offerings', kind: 'values', get: c => c.care },
  { key: 'status', label: 'Match status', kind: 'values', get: c => statusLabel(comStatus(c))[0] },
];

function comTab() {
  const operator = `<label class="f">Operator<select data-operator>${data.operators.map(o => `<option value="${esc(o.id)}" ${ui.operator === o.id ? 'selected' : ''}>${esc(o.name)}</option>`).join('')}</select></label>`;
  if (!data.snapshot) return `<div class="toolbar">${operator}</div>${emptyNever()}`;
  const columns = comColumns();
  const all = communities().filter(c => (c.operator ?? 'bellhaven') === ui.operator).sort((a, b) => a.name.localeCompare(b.name));
  const rows = Tables.apply('com', all, columns, c => [c.name, c.street, c.city, c.zip, c.care.join(' ')].join(' '));
  let h = `<div class="toolbar">${operator}${searchBox('com', 'Search name, address, care')}</div>${Tables.bar('com', columns, rows.length, all.length)}`;
  h += `<div class="scroll"><table>${Tables.head('com', columns)}<tbody>`;
  h += rows.map(c => `<tr><td><strong>${esc(c.name)}</strong>${c.inDirectory ? '' : '<div class="sub">Announced on the website, not in its directory</div>'}</td><td>${esc(c.street)}<div class="sub">${esc(c.city)}, ${esc(c.state)} ${esc(c.zip)}</div></td><td>${esc(c.care.join(', '))}</td><td>${pill(statusLabel(comStatus(c)))}</td><td><button data-compare="com:${esc(c.slug)}">Compare</button></td></tr>`).join('');
  return h + `</tbody></table></div>${rows.length ? '' : noResults('com')}${stale()}`;
}

/* The column-filter menu, placed under the heading that opened it. */
function renderPopover() {
  const layer = $('#pop');
  const open = ui.pop;
  if (!open || !data.snapshot || ui.detail || ui.compare || ui.tab !== open.table) { ui.pop = null; layer.innerHTML = ''; return; }
  const source = {
    queue: () => [queueColumns(), byStatus(ui.view)],
    crm: () => [crmColumns(), accounts()],
    com: () => [comColumns(), communities().filter(c => (c.operator ?? 'bellhaven') === ui.operator)],
  }[open.table];
  const [columns, rows] = source();
  const column = columns.find(c => c.key === open.key);
  const anchor = document.querySelector(`[data-col="${open.key}"]`);
  if (!column || !anchor) { ui.pop = null; layer.innerHTML = ''; return; }
  layer.innerHTML = `<div class="pop" role="dialog" aria-label="Filter by ${esc(column.label)}">${Tables.popover(open.table, column, rows)}</div>`;
  const box = anchor.getBoundingClientRect();
  const menu = layer.firstElementChild;
  menu.style.left = `${Math.max(8, Math.min(box.left, window.innerWidth - menu.offsetWidth - 8))}px`;
  menu.style.top = `${box.bottom + 4}px`;
}

/* ---------- render, server calls, events ---------- */
function render() {
  if (!data) return;
  renderRun();
  renderTabs();
  // Re-rendering replaces the inputs, so put the cursor back where it was.
  const focused = document.activeElement?.id;
  const position = document.activeElement?.selectionStart;
  $('#main').innerHTML = banner() + (ui.detail ? detail() : ui.compare ? compareView() : ui.tab === 'queue' ? queue() : ui.tab === 'crm' ? crmTab() : comTab());
  renderPopover();
  if (focused === 'search' || focused === 'coltext') {
    const again = document.getElementById(focused);
    if (again) { again.focus(); again.setSelectionRange(position, position); }
  }
}

let timer = null;
async function refresh() {
  clearTimeout(timer);
  try {
    const response = await fetch('/api/state');
    if (!response.ok) throw new Error();
    data = await response.json();
    loadError = '';
  } catch {
    loadError = 'The dashboard server is not responding. Check that it is still running.';
    if (!data) { $('#main').innerHTML = `<div class="banner bad">${loadError}</div>`; return; }
  }
  render();
  if (isRunning() || loadError) timer = setTimeout(refresh, 1000);
}

async function post(url, body) {
  try {
    const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    return true;
  } catch (error) {
    toast(error.message || 'The request failed');
    return false;
  }
}

const close = () => { $('#layer').innerHTML = ''; };
function toast(text) {
  const d = document.createElement('div');
  d.className = 'toast';
  d.setAttribute('role', 'status');
  d.textContent = text;
  document.body.append(d);
  setTimeout(() => d.remove(), 4000);
}

function drawer(id) {
  const a = acct(id);
  const pending = byStatus('pending').find(p => p.accountIds.includes(id));
  const rows = [['Record ID', a.account_id], ['Parent', parentName(a)], ['Address', `${a.billing_street}, ${a.billing_city}, ${a.billing_state} ${a.billing_zip}`], ['Care type', a.care_type || 'Blank'],
    ['Status', a.status], ['Phone', a.phone], ['Lifetime revenue', money(a.lifetime_revenue)], ['Outstanding AR', money(a.outstanding_ar)], ['Note', a.note || 'None'],
    ['duplicate_of_account', a.duplicate_of_account || 'Not set'], ['chow_current_account', a.chow_current_account || 'Not set']];
  $('#layer').innerHTML = `<aside class="drawer" aria-label="Account details"><button data-act="close">Close</button><h2 class="spaced">${esc(a.name)}</h2>${pill(MATCH[a.match])}
    <dl>${rows.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
    <div class="actions"><button data-compare="crm:${a.account_id}">Compare</button>${pending ? `<button class="primary" data-open="${pending.fingerprint}">Open pending proposal</button>` : ''}</div></aside>`;
}

function modal(kind) {
  const p = proposalOf(ui.detail);
  const effect = effectOf(p);
  const ok = kind === 'approve';
  const keep = kind === 'unresolved';
  const heading = ok ? 'Approve this change?' : keep ? 'Record as unresolved' : p.reviewOnly || p.type === 'offsite' ? 'Dismiss this finding?' : 'Reject this proposal?';
  const body = ok ? `<ol class="ops">${effect.ops.map(o => `<li>${esc(o.text)}</li>`).join('')}</ol><div class="banner info">Recorded locally only. The CRM is not changed in this phase.</div>`
    : keep ? '<label for="why">Why is it unresolved? (required)</label><textarea id="why" class="full" rows="3" maxlength="500"></textarea><p class="sub">A local review note. It does not change any CRM status.</p>'
      : '<label for="why">Reason (optional)</label><textarea id="why" class="full" rows="3" maxlength="500"></textarea><p class="sub">You will not be asked again unless the evidence or the proposed change differs.</p>';
  $('#layer').innerHTML = `<div class="shade"><div class="modal" role="dialog" aria-modal="true" aria-label="${heading}">
    <h2>${heading}</h2><p><strong>${esc(p.title)}</strong></p>${body}
    <div class="actions"><button class="${ok || keep ? 'primary' : 'danger'}" data-act="confirm-${kind}">${ok ? 'Approve' : keep ? 'Save as unresolved' : p.reviewOnly || p.type === 'offsite' ? 'Dismiss' : 'Reject'}</button><button data-act="close">Cancel</button></div></div></div>`;
  $('#layer button').focus();
}

async function decide(decision, note) {
  const p = proposalOf(ui.detail);
  const saved = await post('/api/decision', { fingerprint: p.fingerprint, decision, choice: p.choices ? pickOf(p) : null, note });
  close();
  if (saved) {
    ui.detail = null;
    ui.tab = 'queue';
    if (decision === 'pending') ui.view = 'pending';
    toast({ approved: 'Approved and saved on this computer. Nothing was sent to the CRM.', rejected: 'Saved on this computer.', unresolved: 'Recorded as unresolved on this computer.', pending: 'Moved back to pending.' }[decision]);
  }
  await refresh();
}

document.addEventListener('click', async event => {
  if (!data) return;
  const target = event.target.closest('[data-tab],[data-view],[data-act],[data-open],[data-compare],[data-acct],[data-col],[data-clear],[data-unfilter]');
  if (!target) {
    if (ui.pop && !event.target.closest('.pop')) { ui.pop = null; renderPopover(); }
    return;
  }
  const d = target.dataset;
  if (d.col) { ui.pop = ui.pop?.key === d.col ? null : { table: d.table, key: d.col }; return renderPopover(); }
  if (d.unfilter) { if (d.unfilter === 'q') Tables.of(d.table).q = ''; else Tables.set(d.table, d.unfilter, null); return render(); }
  if (d.clear) { Tables.clear(d.clear); ui.pop = null; return render(); }
  ui.pop = null;
  if (d.compare) { const [kind, ...rest] = d.compare.split(':'); ui.compare = { kind, id: rest.join(':') }; ui.detail = null; close(); }
  else if (d.open) { if (!proposalOf(d.open)) return; ui.detail = d.open; ui.compare = null; close(); window.scrollTo(0, 0); }
  else if (d.acct) { renderPopover(); return drawer(d.acct); }
  else if (d.tab) { ui.tab = d.tab; ui.detail = ui.compare = null; close(); }
  else if (d.view) ui.view = d.view;
  else if (d.act === 'run') { await post('/api/run', {}); return refresh(); }
  else if (d.act === 'back') { if (ui.detail) ui.detail = null; else ui.compare = null; }
  else if (d.act === 'close') return close();
  else if (d.act === 'approve' || d.act === 'reject' || d.act === 'unresolved') return modal(d.act);
  else if (d.act === 'confirm-approve') return decide('approved', '');
  else if (d.act === 'confirm-reject') return decide('rejected', $('#why').value.trim());
  else if (d.act === 'confirm-unresolved') {
    const why = $('#why').value.trim();
    if (!why) return toast('Say why it is unresolved.');
    return decide('unresolved', why);
  }
  else if (d.act === 'undo') return decide('pending', '');
  else if (d.act === 'elsewhere') {
    const on = shortcutOn();
    Tables.clear('crm');
    if (!on) for (const [key, value] of Object.entries(SHORTCUT())) Tables.set('crm', key, value);
  }
  render();
});

document.addEventListener('change', event => {
  const t = event.target;
  const d = t.dataset;
  if (d.pick) ui.pick[d.pick] = t.value;
  else if (d.select) Tables.set('crm', d.select, t.value ? [t.value] : null);
  else if (t.hasAttribute('data-operator')) ui.operator = t.value;
  else if (d.val !== undefined) {
    const current = new Set(Tables.of(d.table).filters[d.key] ?? []);
    if (t.checked) current.add(d.val); else current.delete(d.val);
    Tables.set(d.table, d.key, [...current]);
  } else return;
  render();
});

document.addEventListener('input', event => {
  const t = event.target;
  if (t.dataset.search) Tables.of(t.dataset.search).q = t.value;
  else if (t.dataset.coltext) Tables.set(t.dataset.table, t.dataset.coltext, t.value);
  else return;
  render();
});

document.addEventListener('keydown', event => { if (event.key === 'Escape') { ui.pop = null; renderPopover(); close(); } });
window.addEventListener('scroll', () => { if (ui.pop) { ui.pop = null; renderPopover(); } }, { passive: true });
refresh();
