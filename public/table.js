'use strict';
// Search and column-header filters shared by the three main tables.
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const Tables = (() => {
  const store = {};
  const of = id => (store[id] ??= { q: '', filters: {} });
  const list = v => (Array.isArray(v) ? v : [v]).map(String);
  const isActive = id => Boolean(of(id).q || Object.keys(of(id).filters).length);

  /** A column is { key, label, kind: 'values' | 'text', get(row) }. */
  function apply(id, rows, columns, searchText) {
    const { q, filters } = of(id);
    const needle = q.toLowerCase();
    return rows.filter(row => (!needle || searchText(row).toLowerCase().includes(needle))
      && Object.entries(filters).every(([key, wanted]) => {
        const column = columns.find(c => c.key === key);
        if (!column) return true;
        if (column.kind === 'text') return list(column.get(row)).join(' ').toLowerCase().includes(wanted.toLowerCase());
        return list(column.get(row)).some(v => wanted.includes(v));
      }));
  }

  function set(id, key, value) {
    const { filters } = of(id);
    if (!value || (Array.isArray(value) && !value.length)) delete filters[key];
    else filters[key] = value;
  }

  const clear = id => { store[id] = { q: '', filters: {} }; };

  function bar(id, columns, shown, total) {
    const { q, filters } = of(id);
    const chip = (key, label, value) => `<button class="chip" data-unfilter="${key}" data-table="${id}" title="Remove this filter">${esc(label)}: ${esc(value)} ✕</button>`;
    const chips = Object.entries(filters).map(([key, value]) => chip(key, columns.find(c => c.key === key)?.label ?? key, list(value).join(' or ')));
    if (q) chips.unshift(chip('q', 'Search', q));
    return `<div class="filterbar"><span class="count">Showing ${shown} of ${total}</span>${chips.join('')}${isActive(id) ? `<button data-clear="${id}">Clear filters</button>` : '<span class="sub">Click a column heading to filter</span>'}</div>`;
  }

  function head(id, columns) {
    const { filters } = of(id);
    return `<thead><tr>${columns.filter(c => !c.hidden).map(c => `<th><button class="th ${filters[c.key] ? 'on' : ''}" data-col="${c.key}" data-table="${id}" aria-label="Filter by ${esc(c.label)}">${esc(c.label)} ▾</button></th>`).join('')}<th></th></tr></thead>`;
  }

  function popover(id, column, rows) {
    const current = of(id).filters[column.key];
    let body;
    if (column.kind === 'text') {
      body = `<input type="search" id="coltext" data-coltext="${column.key}" data-table="${id}" value="${esc(current ?? '')}" placeholder="Contains…" aria-label="${esc(column.label)} contains">`;
    } else {
      const counts = new Map();
      for (const row of rows) for (const v of list(column.get(row))) counts.set(v, (counts.get(v) ?? 0) + 1);
      body = [...counts].sort(([a], [b]) => a.localeCompare(b)).map(([v, n]) => `<label><input type="checkbox" data-val="${esc(v)}" data-key="${column.key}" data-table="${id}" ${current?.includes(v) ? 'checked' : ''}> ${esc(v)} <span class="sub">${n}</span></label>`).join('');
    }
    return `<strong>${esc(column.label)}</strong><div class="pop-body">${body}</div>${current ? `<button class="link" data-unfilter="${column.key}" data-table="${id}">Clear this filter</button>` : ''}`;
  }

  return { of, apply, set, clear, bar, head, popover, isActive };
})();
