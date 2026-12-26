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
// Some things are deliberately not findings, because each can be right as it is:
// a blank parent (an independent facility), several administrators, an email
// address two people share, and a contact on an inactive account. Nor is what a
// facility's name suggests about its care type or operator: names outlive both.
//
// The findings are worked out from the snapshot each time and never stored, and
// a key names the rule and the record. A rerun therefore shows the same finding
// again instead of adding another one.
const PRIORITIES = ['high', 'medium', 'low'];
// A missing figure is not a zero.
const money = (v) => (String(v ?? '').trim() === '' || !Number.isFinite(Number(v)) ? 'not available' : `$${Number(v).toLocaleString('en-US')}`);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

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

  const add = (kind, account, finding) => {
    const identityOpen = ['unconfirmed', 'unverified', 'successor'].includes(account.link);
    findings.push({
      key: `audit|${kind}|${account.account_id}`, kind, title: finding.title, about: finding.about, priority: finding.priority, signal: finding.signal,
      accountIds: [account.account_id],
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
    // A gap matters more where there is money involved, and the finding says which.
    const involved = [revenue && 'lifetime revenue', balance && 'an outstanding balance'].filter(Boolean);
    const billing = { tone: 'info', text: `Lifetime revenue ${money(a.lifetime_revenue)}, outstanding balance ${money(a.outstanding_ar)}.` };

    if (inactive && balance) {
      add('inactive_balance', a, {
        about: `Verify whether the balance is still owed. The account is Inactive with ${money(a.outstanding_ar)} outstanding.`,
        title: 'Inactive with an outstanding balance', priority: 'high', signal: 'conflict',
        evidence: [{ tone: 'differ', text: `The CRM status is Inactive, and ${money(a.outstanding_ar)} is still outstanding.` }, billing],
        confirm: 'Billing confirms whether the balance is still owed, and the account owner confirms whether the facility closed. Until then the parent, status, balances and contacts stay as they are.',
      });
    }
    // An account kept for billing hands its contacts over to the account that replaces it.
    if (a.status === 'Active' && !people.length && !retired && a.role !== 'kept for billing' && !asked.has(`administrator|${a.account_id}`)) {
      const former = allContactsOf.get(a.account_id)?.length ?? 0;
      add('missing_contact', a, {
        // The second half is why the finding has the priority it has.
        about: `Verify who the main contact is. This Active account has ${former ? 'no active contact' : 'no contact'}, ${involved.length ? `but it has ${involved.join(' and ')}` : 'and no positive lifetime revenue or outstanding balance recorded'}.`,
        title: 'Active account with no contact', priority: involved.length ? 'medium' : 'low', signal: 'gap',
        evidence: [{ tone: 'unknown', text: former ? `None of its ${plural(former, 'contact')} is active.` : 'The CRM lists no contact for this account.' }, billing],
        confirm: 'The account owner supplies the current administrator or main contact.',
      });
    }
  }

  const name = (f) => byId.get(f.accountIds[0]).name;
  return findings.sort((x, y) => PRIORITIES.indexOf(x.priority) - PRIORITIES.indexOf(y.priority) || x.kind.localeCompare(y.kind) || name(x).localeCompare(name(y)) || x.key.localeCompare(y.key));
}
