// Works out what the CRM copy would look like once one change had been made.
//
// Some choices only make sense after another change is in the CRM: the
// administrator of an account that is still to be created, or a contact on a
// record that is about to be marked as a duplicate. To show those choices
// before anything is sent, the review is worked out a second time on a copy of
// the snapshot that already has the change in it. The copy is thrown away. It is
// never saved and the CRM is never asked.

// Stands for the ID of an account that does not exist yet. The CRM gives out
// the real one when the account is created.
export const newAccountId = (listingId) => `new:${listingId}`;

export function imagine(snapshot, item) {
  const { action } = item;
  const nameOf = (id) => snapshot.accounts.find((a) => a.account_id === id)?.name ?? '';
  const changed = (accountId, set) => snapshot.accounts.map((a) => (a.account_id === accountId
    ? { ...a, ...set, ...('parent_id' in set ? { parent_name: nameOf(set.parent_id) } : {}) } : a));

  if (action.type === 'update_account') return { ...snapshot, accounts: changed(action.accountId, action.set) };
  if (action.type !== 'create_account' && action.type !== 'chow') return snapshot;

  const id = newAccountId(item.listingId);
  const accounts = action.type === 'chow' ? changed(action.oldAccountId, { chow_current_account: id }) : snapshot.accounts;
  return {
    ...snapshot,
    accounts: [...accounts, { lifetime_revenue: 0, outstanding_ar: 0, chow_current_account: '', duplicate_of_account: '', note: '', ...action.account, account_id: id, parent_name: nameOf(action.account.parent_id) }],
  };
}
