// CRM data quality: what the CRM records say about themselves, with no website
// to compare them with. It covers every facility account, whoever operates it.
//
// These are findings to verify, not corrections. None carries an action, so
// none can be approved, submitted or sent to the CRM: each says what was seen,
// how much weight it has, and what would confirm it.
//
//   conflict  two recorded facts that do not fit together
//   gap       something the CRM does not say
//
// Two things are deliberately not findings: a contact on an inactive account,
// which can be right, and what a facility's name suggests about its care type or
// operator, because names outlive both.
//
// The findings are worked out from the snapshot each time and never stored, and
// a key names the rule and the record. A rerun therefore shows the same finding
// again instead of adding another one.
const PRIORITIES = ['high', 'medium', 'low'];
// A missing figure is not a zero.
const money = (v) => (String(v ?? '').trim() === '' || !Number.isFinite(Number(v)) ? 'not available' : `$${Number(v).toLocaleString('en-US')}`);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const listed = (list) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`);

// accounts, items   as evaluate() returned them: facility accounts with their
//                   website link, and the source reconciliation items
// contacts          every contact in the CRM
export function auditCrm({ accounts, contacts, items }) {
  const findings = [];
  const contactsOf = Map.groupBy(contacts.filter((c) => c.is_active !== false), (c) => c.account_id);
  const allContactsOf = Map.groupBy(contacts, (c) => c.account_id);
  const byId = new Map(accounts.map((a) => [a.account_id, a]));
  // A question the website already raises on the same field is asked once, there.
  const asked = new Set(items.map((i) => `${i.kind}|${i.accountId}`));

  const add = (kind, account, finding, others = []) => {
    const identityOpen = ['unconfirmed', 'unverified', 'successor'].includes(account.link);
    findings.push({
      key: `audit|${kind}|${finding.id ?? account.account_id}`, kind, title: finding.title, priority: finding.priority, signal: finding.signal,
      accountIds: [account, ...others].map((a) => a.account_id),
      evidence: [...finding.evidence, ...(identityOpen ? [{ tone: 'unknown', text: 'Which facility this account stands for is an open question in source reconciliation. Settle that first.' }] : [])],
      confirm: finding.confirm,
    });
  };

  for (const a of accounts) {
    const revenue = Number(a.lifetime_revenue) > 0;
    const balance = Number(a.outstanding_ar) > 0;
    const people = contactsOf.get(a.account_id) ?? [];
    const inactive = a.status === 'Inactive';
    // Settled by an earlier correction: the account it points to is the one in use.
    const retired = !!(a.duplicate_of_account || a.chow_current_account);
    const byMoney = revenue || balance ? 'medium' : 'low';
    const billing = { tone: 'info', text: `Lifetime revenue ${money(a.lifetime_revenue)}, outstanding balance ${money(a.outstanding_ar)}.` };

    if (inactive && balance) {
      add('inactive_balance', a, {
        title: 'Inactive with an outstanding balance', priority: 'high', signal: 'conflict',
        evidence: [{ tone: 'differ', text: `The CRM status is Inactive, and ${money(a.outstanding_ar)} is still outstanding.` }, billing],
        confirm: 'Billing confirms whether the balance is still owed, and the account owner confirms whether the facility closed. Until then the parent, status, balances and contacts stay as they are.',
      });
    }
    if (!a.parent_id && !retired && !asked.has(`parent|${a.account_id}`)) {
      add('missing_parent', a, {
        title: 'No parent company recorded', priority: a.status === 'Active' ? byMoney : 'low', signal: 'gap',
        evidence: [{ tone: 'unknown', text: 'The parent company is blank. The facility could be independent, so a blank is not an error by itself.' }, billing],
        confirm: "The account owner, a state licence record or the facility's own website names its operator, or confirms that it is independent.",
      });
    }
    // An account kept for billing hands its contacts over to the account that replaces it.
    if (a.status === 'Active' && !people.length && !retired && a.role !== 'kept for billing' && !asked.has(`administrator|${a.account_id}`)) {
      const former = allContactsOf.get(a.account_id)?.length ?? 0;
      add('missing_contact', a, {
        title: 'Active account with no contact', priority: byMoney, signal: 'gap',
        evidence: [{ tone: 'unknown', text: former ? `None of its ${plural(former, 'contact')} is active.` : 'The CRM lists no contact for this account.' }, billing],
        confirm: 'The account owner supplies the current administrator or main contact.',
      });
    }
    const administrators = people.filter((c) => /^administrator$/i.test((c.title ?? '').trim()));
    if (administrators.length > 1 && !retired) {
      add('two_administrators', a, {
        title: 'More than one active administrator', priority: 'medium', signal: 'conflict',
        evidence: [{ tone: 'differ', text: `${listed(administrators.map((c) => c.name))} are ${administrators.length === 2 ? 'both' : 'all'} active with the title Administrator.` }],
        confirm: 'The facility or its operator says who the administrator is today, and whether the other one left.',
      });
    }
  }

  // One address for two people means one of them cannot be reached by it.
  const withEmail = contacts.filter((c) => c.is_active !== false && c.email?.trim() && byId.has(c.account_id));
  for (const sharing of Map.groupBy(withEmail, (c) => c.email.trim().toLowerCase()).values()) {
    if (new Set(sharing.map((c) => c.name.trim().toLowerCase())).size < 2) continue;
    const [first, ...others] = [...new Set(sharing.map((c) => c.account_id))].map((id) => byId.get(id));
    add('shared_email', first, {
      id: sharing.map((c) => c.contact_id).sort().join('+'), title: 'Two contacts share one email address', priority: 'low', signal: 'conflict',
      evidence: [{ tone: 'differ', text: `${listed(sharing.map((c) => `${c.name} (${byId.get(c.account_id).name})`))} have the same email address, so it may be wrong for one of them.` }],
      confirm: "The operator's staff directory gives each person's address.",
    }, others);
  }

  const name = (f) => byId.get(f.accountIds[0]).name;
  return findings.sort((x, y) => PRIORITIES.indexOf(x.priority) - PRIORITIES.indexOf(y.priority) || x.kind.localeCompare(y.kind) || name(x).localeCompare(name(y)) || x.key.localeCompare(y.key));
}
