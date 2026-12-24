import test from 'node:test';
import assert from 'node:assert/strict';
import { describeChange } from '../src/review/changes.js';

const names = { P1: 'Harborview Care Group', P2: 'Bellhaven Senior Living', A1: 'Bellhaven of Owosso', A2: 'Bellhaven of Owosso' };
const nameOf = (id) => names[id] ?? id;
const describe = (item, created) => describeChange(item, { nameOf, created });

test('an update shows the value before and after each field, with parent companies by name', () => {
  const { summary, changes } = describe({ action: { type: 'update_account', accountId: 'A1', set: { parent_id: 'P2' }, expect: { parent_id: 'P1' } } });
  assert.equal(summary, 'Update parent company');
  assert.deepEqual(changes, [{ field: 'Parent company', before: 'Harborview Care Group', after: 'Bellhaven Senior Living' }]);
});

test('a value that was not recorded is left empty rather than guessed, and accounts with one name are told apart by ID', () => {
  const { summary, changes } = describe({ action: { type: 'update_account', accountId: 'A2', set: { duplicate_of_account: 'A1', status: 'Inactive' }, expect: { duplicate_of_account: '' } } });
  assert.equal(summary, 'Mark as duplicate');
  assert.deepEqual(changes, [
    { field: 'Duplicate of', before: '(blank)', after: 'Bellhaven of Owosso (A1)' },
    { field: 'CRM status', before: null, after: 'Inactive' },
  ]);
});

test('a moved contact names both accounts, and an ownership change names the new one', () => {
  const moved = describe({ crmValue: 'Ollie Extra (Admissions Director)', action: { type: 'move_contact', fromAccountId: 'A2', toAccountId: 'A1' } });
  assert.deepEqual(moved.changes, [{ field: 'Contact Ollie Extra (Admissions Director)', before: 'On Bellhaven of Owosso (A2)', after: 'On Bellhaven of Owosso (A1)' }]);
  const account = { name: 'Bellhaven of Tiffin', parent_id: 'P2', billing_street: '50 St Agnes Dr', billing_city: 'Tiffin', billing_state: 'OH', billing_zip: '44005', care_type: 'Skilled Nursing', phone: '(555) 010-0005', status: 'Active' };
  const chow = describe({ action: { type: 'chow', oldAccountId: 'OLD', account } }, [{ type: 'account', id: 'NEW' }]);
  assert.equal(chow.summary, 'Record ownership change');
  assert.equal(chow.changes[1].after, 'Bellhaven of Tiffin (NEW)');
});

test('an action that sends nothing lists no change', () => {
  assert.deepEqual(describe({ action: { type: 'none' } }), { summary: 'Keep as is', changes: [] });
  assert.equal(describe({ action: { type: 'confirm_identity' } }).summary, 'Confirm same facility');
});
