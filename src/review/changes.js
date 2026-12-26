// Says what an approved action changes, field by field, in words a reviewer
// reads: what was there before and what was sent. It is built from the action
// that was approved, not from the two values the item compared, which are not
// always the values that change.

const LABEL = {
  parent_id: 'Parent company', name: 'Name', billing_street: 'Street', billing_city: 'City', billing_state: 'State',
  billing_zip: 'ZIP', phone: 'Phone', care_type: 'Care type', status: 'CRM status',
  duplicate_of_account: 'Duplicate of', chow_current_account: 'Current account', title: 'Title',
};

// The action's short name, for a row that stands for several of them.
function summaryOf(action, stance) {
  if (action.type === 'create_account') return 'Create account';
  if (action.type === 'chow') return 'Record ownership change';
  if (action.type === 'create_contact') return 'Add contact';
  if (action.type === 'update_contact') return 'Update contact title';
  if (action.type === 'move_contact') return 'Move contact';
  if (action.type === 'confirm_identity') return stance === 'different' ? 'Confirm different facility' : 'Confirm same facility';
  if (action.type !== 'update_account') return 'Keep as is';
  const set = action.set;
  if (set.duplicate_of_account) return 'Mark as duplicate';
  if (set.chow_current_account) return 'Link to current account';
  if (set.parent_id) return 'Update parent company';
  if (set.name) return 'Update name';
  if (Object.keys(set).some((k) => k.startsWith('billing_'))) return 'Update address';
  if (set.phone) return 'Update phone';
  if (set.care_type) return 'Update care type';
  // The reviewer's choice, not the stored value: the CRM status it sets is Needs Review.
  return set.status === 'Needs Review' ? 'Needs further investigation' : 'Update CRM status';
}

// nameOf(id) is the CRM name of an account. created holds the records the
// approval created. A "before" of null means the value was not recorded.
export function describeChange(item, { created = [], nameOf = (id) => id } = {}) {
  const action = item.action ?? { type: 'none' };
  const account = (id) => (nameOf(id) === id ? id : `${nameOf(id)} (${id})`);
  const shown = (field, value) => {
    if (value === undefined) return null;
    if (!value) return '(blank)';
    if (field === 'parent_id') return nameOf(value);
    return field.endsWith('_account') ? account(value) : String(value);
  };
  const fields = () => Object.entries(action.set).map(([field, value]) => ({
    field: LABEL[field] ?? field, before: shown(field, action.expect?.[field]), after: shown(field, value),
  }));
  const newId = created.find((c) => c.type === 'account')?.id;
  const changes = [];

  if (action.type === 'update_account') {
    changes.push(...fields());
    if (action.noteAppend) changes.push({ field: 'Note', before: 'Earlier note kept', after: `Line added: ${action.noteAppend}` });
  } else if (action.type === 'create_account' || action.type === 'chow') {
    const spec = action.account;
    const described = `${spec.name}${newId ? ` (${newId})` : ''} · ${spec.billing_street}, ${spec.billing_city}, ${spec.billing_state} ${spec.billing_zip} · ${spec.care_type} · ${spec.phone} · ${spec.status} · under ${nameOf(spec.parent_id)}`;
    changes.push({ field: 'New account', before: 'No account under the new parent', after: described });
    if (action.type === 'chow') {
      changes.push({ field: 'Current account on the old record', before: '(blank)', after: newId ? `${spec.name} (${newId})` : 'The new account' });
    }
  } else if (action.type === 'create_contact') {
    changes.push({ field: 'Contact', before: `No contact named ${action.contact.name}`, after: `${action.contact.name} (${action.contact.title})` });
  } else if (action.type === 'update_contact') {
    changes.push(...fields().map((c) => ({ ...c, field: `${c.field} of ${item.siteValue}` })));
  } else if (action.type === 'move_contact') {
    changes.push({ field: `Contact ${item.crmValue}`, before: `On ${account(action.fromAccountId)}`, after: `On ${account(action.toAccountId)}` });
  }
  return { summary: summaryOf(action, item.stance), changes };
}
