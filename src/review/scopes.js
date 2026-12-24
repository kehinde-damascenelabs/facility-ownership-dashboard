// Which operators the dashboard can show, and which of them each account
// belongs to. An operator is a parent company in the CRM. Only the ones in
// src/operators.js have a website the tool can read.
export const ALL = 'all';
export const NONE = 'none';

const label = (name) => name.replace(/\s*\(Parent Account\)\s*$/, '');

// accounts are the facility accounts as evaluate() returned them.
export function operatorScopes({ operator, operatorParentId, accounts, parents }) {
  const keyOf = (parentId) => (!parentId ? NONE : parentId === operatorParentId ? operator.key : parentId);
  // The operator with a source also covers the accounts that evidence ties to it,
  // whoever they are filed under. An account can therefore belong to two.
  const scopesOf = (a) => [...new Set([keyOf(a.parent_id), ...(a.link === 'unrelated' ? [] : [operator.key])])];
  const names = new Map(parents.map((p) => [keyOf(p.account_id), label(p.name)]));
  names.set(operator.key, operator.name);
  const counts = new Map();
  for (const a of accounts) {
    // A parent that is not in the CRM read still gets its own entry, so its accounts can be reached.
    if (!names.has(keyOf(a.parent_id)) && a.parent_id) names.set(a.parent_id, label(a.parent_name || a.parent_id));
    for (const key of scopesOf(a)) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const entry = (key, name) => ({ key, name, source: key === operator.key, accounts: counts.get(key) ?? 0 });
  const others = [...names].filter(([key]) => key !== operator.key).sort((a, b) => a[1].localeCompare(b[1]));
  return {
    scopesOf,
    operators: [
      { key: ALL, name: 'All operators', source: true, accounts: accounts.length },
      entry(operator.key, operator.name),
      ...others.map(([key, name]) => entry(key, name)),
      entry(NONE, 'No operator'),
    ],
  };
}
