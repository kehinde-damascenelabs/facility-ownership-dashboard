// Carries one approved action into the CRM.
//
// Every action follows the same three steps so that pressing Retry is safe:
//   1. READ the record as it is now. If the change is already there, stop: done.
//      If the record no longer looks like it did when the item was shown, stop:
//      the evidence is stale and a new check is needed.
//   2. WRITE the change.
//   3. READ BACK and compare. Only a confirmed read-back counts as applied.
//
// Creating an account always looks for an existing match first, so a create
// whose answer was lost is found again instead of repeated.
import { normName, normStreet, normPerson } from '../match/normalize.js';
import { hasBillingHold } from '../match/findings.js';

class StaleError extends Error {}

const same = (a, b) => String(a ?? '') === String(b ?? '');

function assertFields(record, fields, what) {
  for (const [key, value] of Object.entries(fields)) {
    if (!same(record?.[key], value)) throw new Error(`Read-back did not confirm ${what}: ${key} is "${record?.[key] ?? ''}", expected "${value}".`);
  }
}

async function updateAccount(action, crm, ctx) {
  const before = await crm.getAccount(action.accountId);
  if (!before) throw new StaleError(`Account ${action.accountId} is no longer in the CRM. Run a new check.`);
  const set = { ...action.set };
  const noteDone = !action.noteAppend || String(before.note ?? '').includes(action.noteAppend);
  if (action.noteAppend && !noteDone) set.note = [before.note, `${action.noteAppend} (${ctx.today})`].filter(Boolean).join('\n');

  if (noteDone && Object.entries(action.set).every(([k, v]) => same(before[k], v))) {
    ctx.step(`${before.name}: the change is already in the CRM. Nothing was sent.`);
    return { accounts: [before] };
  }
  for (const [key, value] of Object.entries(action.expect ?? {})) {
    if (!same(before[key], value)) throw new StaleError(`${before.name}: ${key} is now "${before[key] ?? ''}", not "${value}" as when this was reviewed. Run a new check.`);
  }
  ctx.step(`Sending update to ${before.name}: ${Object.keys(set).join(', ')}.`);
  await crm.updateAccount(action.accountId, set);
  const after = await crm.getAccount(action.accountId);
  assertFields(after, set, `the update to ${before.name}`);
  ctx.step(`Read back and confirmed: ${Object.entries(action.set).map(([k, v]) => `${k} = "${v}"`).join(', ')}${set.note ? ', note added' : ''}.`);
  return { accounts: [after] };
}

async function findOrCreateAccount(spec, crm, ctx, records) {
  const siblings = await crm.listAccounts({ parent_id: spec.parent_id });
  const matches = siblings.filter((a) => a.parent_id === spec.parent_id && !a.duplicate_of_account
    && normName(a.name) === normName(spec.name) && normStreet(a.billing_street) === normStreet(spec.billing_street) && a.billing_zip === spec.billing_zip);
  if (matches.length > 1) throw new Error(`More than one account named "${spec.name}" already exists at that address under the new parent. Resolve them before retrying.`);
  if (matches.length === 1) {
    ctx.step(`Found the account already in the CRM (${matches[0].account_id}). A second one was not created.`);
    records.accounts.push(matches[0]);
    return matches[0];
  }
  ctx.step(`Creating account "${spec.name}".`);
  const created = await crm.createAccount(spec);
  if (!created?.account_id) throw new Error('The CRM did not return an ID for the new account.');
  const after = await crm.getAccount(created.account_id);
  assertFields(after, spec, 'the new account');
  records.accounts.push(after);
  ctx.step(`Read back and confirmed the new account ${after.account_id}.`);
  return after;
}

async function createAccount(action, crm, ctx) {
  const records = { accounts: [] };
  await findOrCreateAccount(action.account, crm, ctx, records);
  return records;
}

// Ownership change where the old account must be kept: create (or find) the
// new account, then point the old one at it. Safe to run again at any point.
async function changeOfOwnership(action, crm, ctx, records) {
  const old = await crm.getAccount(action.oldAccountId);
  if (!old) throw new StaleError(`Account ${action.oldAccountId} is no longer in the CRM. Run a new check.`);
  if (old.chow_current_account) {
    const current = await crm.getAccount(old.chow_current_account);
    const expected = current && current.parent_id === action.account.parent_id && normName(current.name) === normName(action.account.name);
    if (!expected) throw new StaleError(`${old.name} already points to another account (${old.chow_current_account}). Run a new check.`);
    ctx.step(`${old.name} already points to ${current.account_id}. Nothing was sent.`);
    records.accounts.push(old, current);
    return;
  }
  if (!same(old.parent_id, action.expect.parent_id)) throw new StaleError(`${old.name} has a different parent than when this was reviewed. Run a new check.`);
  if (!hasBillingHold(old)) throw new StaleError(`${old.name} no longer has both revenue and an unpaid balance, so the keep-and-create rule may not apply. Run a new check.`);

  const fresh = await findOrCreateAccount(action.account, crm, ctx, records);
  ctx.step(`Linking ${old.name} to the new account.`);
  await crm.updateAccount(old.account_id, { chow_current_account: fresh.account_id });
  const after = await crm.getAccount(old.account_id);
  assertFields(after, { chow_current_account: fresh.account_id, parent_id: old.parent_id, status: old.status }, `the link on ${old.name}`);
  records.accounts.push(after);
  ctx.step(`Read back and confirmed: ${old.name} keeps its parent and status, and chow_current_account = "${fresh.account_id}".`);
}

async function createContact(action, crm, ctx) {
  const existing = await crm.listContacts({ account_id: action.accountId });
  const already = existing.find((c) => c.account_id === action.accountId && normPerson(c.name) === normPerson(action.contact.name));
  if (already) {
    ctx.step(`${already.name} is already a contact on the account. Nothing was sent.`);
    return { contacts: [already] };
  }
  ctx.step(`Creating contact ${action.contact.name} (${action.contact.title}).`);
  const fields = { account_id: action.accountId, ...action.contact };
  const created = await crm.createContact(fields);
  if (!created?.contact_id) throw new Error('The CRM did not return an ID for the new contact.');
  const after = await crm.getContact(created.contact_id);
  assertFields(after, fields, 'the new contact');
  ctx.step(`Read back and confirmed the new contact ${after.contact_id}.`);
  return { contacts: [after] };
}

async function moveContact(action, crm, ctx) {
  const contact = await crm.getContact(action.contactId);
  if (!contact) throw new StaleError('The contact is no longer in the CRM. Run a new check.');
  if (same(contact.account_id, action.toAccountId)) {
    ctx.step(`${contact.name} is already on the surviving account. Nothing was sent.`);
    return { contacts: [contact] };
  }
  const from = await crm.getAccount(action.fromAccountId);
  if (!same(contact.account_id, action.fromAccountId) || !same(from?.duplicate_of_account, action.toAccountId)) {
    throw new StaleError('The contact or the duplicate link changed since this was reviewed. Run a new check.');
  }
  ctx.step(`Moving ${contact.name} to the surviving account.`);
  await crm.updateContact(action.contactId, { account_id: action.toAccountId });
  const after = await crm.getContact(action.contactId);
  assertFields(after, { account_id: action.toAccountId, name: contact.name }, 'the contact move');
  ctx.step('Read back and confirmed the contact move.');
  return { contacts: [after] };
}

// Actions that record something locally and never contact the CRM.
export const LOCAL_ACTIONS = new Set(['none', 'confirm_identity']);

export async function applyAction(action, crm, { today = new Date().toISOString().slice(0, 10) } = {}) {
  const steps = [];
  const ctx = { today, step: (text) => steps.push(text) };
  // Records read back so far are returned even when a later step fails, so the
  // local copy of the CRM always reflects what was actually confirmed.
  const records = { accounts: [], contacts: [] };
  try {
    let result = {};
    if (action.type === 'update_account') result = await updateAccount(action, crm, ctx);
    else if (action.type === 'create_account') result = await createAccount(action, crm, ctx);
    else if (action.type === 'chow') await changeOfOwnership(action, crm, ctx, records);
    else if (action.type === 'create_contact') result = await createContact(action, crm, ctx);
    else if (action.type === 'move_contact') result = await moveContact(action, crm, ctx);
    else throw new Error(`Unknown action "${action.type}".`);
    records.accounts.push(...(result.accounts ?? []));
    records.contacts.push(...(result.contacts ?? []));
    return { status: 'applied', steps, records };
  } catch (error) {
    steps.push(`Stopped: ${error.message}`);
    return { status: 'failed', steps, records, error: error.message, stale: error instanceof StaleError };
  }
}
