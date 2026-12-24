// Carries one approved action into the CRM.
//
// Every action follows the same three steps so that approving again is safe:
//   1. READ the record as it is now. If the change is already there, stop: done.
//      If the record no longer looks like it did when the item was shown, or a
//      billing rule would now be broken, stop: a new check is needed.
//   2. WRITE the change.
//   3. READ BACK and compare. Only a confirmed read-back counts as applied.
//
// Creating a record has one more rule: it is sent at most once per approval.
// The ID the CRM returns is handed back with the attempt's result, also when a
// later step of that attempt fails, and is saved with the decision. A later
// attempt looks that record up, and looks for any existing record with the
// same name and address, before it would ever create another.
import { normName, normStreet, normPerson, sameText } from '../match/normalize.js';
import { hasBillingHold } from '../match/findings.js';

// The record is not what the reviewer saw. Approving again will not help; a new check will.
class StaleError extends Error {}
// The billing rule stopped the change. The account must be kept as it is, so
// nothing else approved for it at the same time may be written either.
class BillingError extends StaleError {}

const same = (a, b) => String(a ?? '') === String(b ?? '');
const money = (n) => `$${Number(n || 0).toLocaleString('en-US')}`;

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
    ctx.records.accounts.push(before);
    return;
  }
  for (const [key, value] of Object.entries(action.expect ?? {})) {
    if (!same(before[key], value)) throw new StaleError(`${before.name}: ${key} is now "${before[key] ?? ''}", not "${value}" as when this was reviewed. Nothing was sent. Run a new check.`);
  }

  // The billing rules are checked on the record as it is now, not as it was
  // when the item was shown. Billing figures move between a review and a click.
  // A read that leaves the figures out cannot be checked, so it does not pass.
  const billingMatters = 'parent_id' in set || action.requireBillingHold || action.requireNoBalance;
  if (billingMatters && !('lifetime_revenue' in before && 'outstanding_ar' in before)) {
    throw new BillingError(`The CRM did not return the billing figures for ${before.name}, so the billing rule could not be checked. Nothing was sent.`);
  }
  if ('parent_id' in set && hasBillingHold(before)) {
    throw new BillingError(`${before.name} now has both revenue history (${money(before.lifetime_revenue)}) and an unpaid balance (${money(before.outstanding_ar)}). Its parent must not be changed: the account is kept and a new one is created instead. Nothing was sent. Run a new check.`);
  }
  if (action.requireBillingHold && !hasBillingHold(before)) {
    throw new StaleError(`${before.name} no longer has both revenue history and an unpaid balance, so keeping it and linking it may not be the right change. Nothing was sent. Run a new check.`);
  }
  if (action.requireNoBalance && Number(before.outstanding_ar) > 0) {
    throw new StaleError(`${before.name} now has an unpaid balance of ${money(before.outstanding_ar)}, which it did not have when this was reviewed. Nothing was sent. Run a new check.`);
  }
  // A pointer must lead to a record that is still there and still in use.
  for (const key of ['parent_id', 'duplicate_of_account', 'chow_current_account']) {
    if (!set[key]) continue;
    const target = await crm.getAccount(set[key]);
    if (!target) throw new StaleError(`The account this change points to (${set[key]}) is no longer in the CRM. Nothing was sent. Run a new check.`);
    if (key !== 'parent_id' && target.duplicate_of_account) throw new StaleError(`${target.name} (${set[key]}) has itself been marked as a duplicate since this was reviewed. Nothing was sent. Run a new check.`);
  }

  ctx.step(`Sending update to ${before.name}: ${Object.keys(set).join(', ')}.`);
  await crm.updateAccount(action.accountId, set);
  const after = await crm.getAccount(action.accountId);
  if (!after) throw new Error(`${before.name} could not be read back after the update.`);
  ctx.records.accounts.push(after);
  assertFields(after, set, `the update to ${before.name}`);
  const parent = set.parent_id && after.parent_name ? ` (${after.parent_name.replace(/\s*\(Parent Account\)\s*$/, '')})` : '';
  ctx.step(`Read back and confirmed: ${Object.entries(action.set).map(([k, v]) => `${k} = "${v}"${k === 'parent_id' ? parent : ''}`).join(', ')}${set.note ? ', note added' : ''}.`);
}

// Returns the account for spec, creating it only if no trace of it exists.
// excludeIds: records that share the name and address on purpose (the account
// being kept in an ownership change).
async function findOrCreateAccount(spec, crm, ctx, { excludeIds = [] } = {}) {
  // An account that was already there may have contacts the last check has not seen.
  const readContacts = async (id) => ctx.records.contacts.push(...(await crm.listContacts({ account_id: id })).filter((c) => c.account_id === id));
  // 1. A record an earlier attempt of this same approval created.
  for (const { id } of ctx.prior.filter((p) => p.type === 'account')) {
    const earlier = await crm.getAccount(id);
    if (!earlier) continue;
    ctx.records.accounts.push(earlier);
    const wrong = Object.entries(spec).filter(([key, value]) => !same(earlier[key], value)).map(([key]) => key);
    if (wrong.length) {
      throw new StaleError(`An earlier attempt already created account ${id}, and the CRM did not store ${wrong.join(', ')} as sent. A second account was not created. The account is now compared with the website like any other record, so what is missing shows as its own item.`);
    }
    ctx.step(`Found the account an earlier attempt created (${id}). A second one was not created.`);
    await readContacts(id);
    return earlier;
  }

  // 2. Any record in use with this name at this address, under any parent.
  const everything = await crm.listAccounts();
  const twins = everything.filter((a) => !excludeIds.includes(a.account_id) && !a.duplicate_of_account && !a.chow_current_account
    && normName(a.name) === normName(spec.name) && normStreet(a.billing_street) === normStreet(spec.billing_street)
    && (a.billing_zip === spec.billing_zip || sameText(a.billing_city, spec.billing_city)));
  const elsewhere = twins.filter((a) => a.parent_id !== spec.parent_id);
  if (elsewhere.length) {
    throw new StaleError(`An account named "${spec.name}" at this address already exists outside the new parent (${elsewhere.map((a) => a.account_id).join(', ')}). It may be left from an attempt that did not finish. Nothing was created. Run a new check.`);
  }
  if (twins.length > 1) throw new StaleError(`More than one account named "${spec.name}" already exists at that address under the new parent (${twins.map((a) => a.account_id).join(', ')}). Nothing was created. Run a new check and settle them first.`);
  if (twins.length === 1) {
    ctx.step(`Found the account already in the CRM (${twins[0].account_id}). A second one was not created.`);
    ctx.records.accounts.push(twins[0]);
    await readContacts(twins[0].account_id);
    return twins[0];
  }

  // 3. Create, once.
  ctx.step(`Creating account "${spec.name}".`);
  const created = await crm.createAccount(spec);
  if (!created?.account_id) throw new Error('The CRM did not return an ID for the new account. Run a new check before approving again, so that an account that was created is found.');
  ctx.created.push({ type: 'account', id: created.account_id });
  const after = await crm.getAccount(created.account_id);
  if (!after) throw new Error(`The CRM returned ${created.account_id} for the new account, but it could not be read back.`);
  // Kept even when the comparison below fails: the record exists, so the local
  // copy must know about it.
  ctx.records.accounts.push(after);
  assertFields(after, spec, 'the new account');
  ctx.step(`Read back and confirmed the new account ${after.account_id}.`);
  return after;
}

// Ownership change where the old account must be kept: create (or find) the
// new account, then point the old one at it. Safe to run again at any point.
async function changeOfOwnership(action, crm, ctx) {
  const old = await crm.getAccount(action.oldAccountId);
  if (!old) throw new StaleError(`Account ${action.oldAccountId} is no longer in the CRM. Run a new check.`);
  if (old.chow_current_account) {
    const current = await crm.getAccount(old.chow_current_account);
    const expected = current && current.parent_id === action.account.parent_id && normName(current.name) === normName(action.account.name);
    if (!expected) throw new StaleError(`${old.name} already points to another account (${old.chow_current_account}). Nothing was sent. Run a new check.`);
    ctx.step(`${old.name} already points to ${current.account_id}. Nothing was sent.`);
    ctx.records.accounts.push(old, current);
    return current;
  }
  if (!same(old.parent_id, action.expect.parent_id)) throw new StaleError(`${old.name} has a different parent than when this was reviewed. Nothing was sent. Run a new check.`);
  if (!hasBillingHold(old)) throw new StaleError(`${old.name} no longer has both revenue and an unpaid balance, so the keep-and-create rule may not apply. Nothing was sent. Run a new check.`);

  const fresh = await findOrCreateAccount(action.account, crm, ctx, { excludeIds: [old.account_id, ...(action.alsoKept ?? [])] });
  ctx.step(`Linking ${old.name} to the new account.`);
  await crm.updateAccount(old.account_id, { chow_current_account: fresh.account_id });
  const after = await crm.getAccount(old.account_id);
  if (!after) throw new Error(`${old.name} could not be read back after the link was sent.`);
  ctx.records.accounts.push(after);
  assertFields(after, { chow_current_account: fresh.account_id, parent_id: old.parent_id, status: old.status }, `the link on ${old.name}`);
  ctx.step(`Read back and confirmed: ${old.name} keeps its parent and status, and chow_current_account = "${fresh.account_id}".`);
  return fresh;
}

async function createContact(action, crm, ctx) {
  const fields = { account_id: action.accountId, ...action.contact };
  const existing = await crm.listContacts({ account_id: action.accountId });
  const already = existing.find((c) => c.account_id === action.accountId && normPerson(c.name) === normPerson(action.contact.name));
  if (already) {
    ctx.records.contacts.push(already);
    // One this approval created earlier must still pass the comparison it failed then.
    if (ctx.prior.some((p) => p.type === 'contact' && p.id === already.contact_id)) assertFields(already, fields, `the contact an earlier attempt created (${already.contact_id})`);
    ctx.step(`${already.name} is already a contact on the account. Nothing was sent.`);
    return;
  }
  ctx.step(`Creating contact ${action.contact.name} (${action.contact.title}).`);
  const created = await crm.createContact(fields);
  if (!created?.contact_id) throw new Error('The CRM did not return an ID for the new contact. Run a new check before approving again.');
  ctx.created.push({ type: 'contact', id: created.contact_id });
  const after = await crm.getContact(created.contact_id);
  if (!after) throw new Error(`The CRM returned ${created.contact_id} for the new contact, but it could not be read back.`);
  ctx.records.contacts.push(after);
  assertFields(after, fields, 'the new contact');
  ctx.step(`Read back and confirmed the new contact ${after.contact_id}.`);
}

// Changes fields on a contact that is already on the account, for example a
// title the CRM did not keep when the contact was created.
async function updateContact(action, crm, ctx) {
  const contact = await crm.getContact(action.contactId);
  if (!contact) throw new StaleError('The contact is no longer in the CRM. Run a new check.');
  if (Object.entries(action.set).every(([key, value]) => same(contact[key], value))) {
    ctx.step(`${contact.name}: the change is already in the CRM. Nothing was sent.`);
    ctx.records.contacts.push(contact);
    return;
  }
  if (!same(contact.account_id, action.accountId)) throw new StaleError(`${contact.name} is no longer a contact on that account. Nothing was sent. Run a new check.`);
  for (const [key, value] of Object.entries(action.expect ?? {})) {
    if (!same(contact[key], value)) throw new StaleError(`${contact.name}: ${key} is now "${contact[key] ?? ''}", not "${value}" as when this was reviewed. Nothing was sent. Run a new check.`);
  }
  ctx.step(`Sending update to the contact ${contact.name}: ${Object.keys(action.set).join(', ')}.`);
  await crm.updateContact(action.contactId, action.set);
  const after = await crm.getContact(action.contactId);
  if (!after) throw new Error(`${contact.name} could not be read back after the update.`);
  ctx.records.contacts.push(after);
  assertFields(after, { ...action.set, account_id: action.accountId, name: contact.name }, `the update to ${contact.name}`);
  ctx.step(`Read back and confirmed: ${Object.entries(action.set).map(([k, v]) => `${k} = "${v}"`).join(', ')}.`);
}

async function moveContact(action, crm, ctx) {
  const contact = await crm.getContact(action.contactId);
  if (!contact) throw new StaleError('The contact is no longer in the CRM. Run a new check.');
  if (same(contact.account_id, action.toAccountId)) {
    ctx.step(`${contact.name} is already on the surviving account. Nothing was sent.`);
    ctx.records.contacts.push(contact);
    return;
  }
  const from = await crm.getAccount(action.fromAccountId);
  if (!same(contact.account_id, action.fromAccountId) || !same(from?.duplicate_of_account, action.toAccountId)) {
    throw new StaleError('The contact or the duplicate link changed since this was reviewed. Nothing was sent. Run a new check.');
  }
  ctx.step(`Moving ${contact.name} to the surviving account.`);
  await crm.updateContact(action.contactId, { account_id: action.toAccountId });
  const after = await crm.getContact(action.contactId);
  if (!after) throw new Error(`${contact.name} could not be read back after the move.`);
  ctx.records.contacts.push(after);
  assertFields(after, { account_id: action.toAccountId, name: contact.name }, 'the contact move');
  ctx.step('Read back and confirmed the contact move.');
}

// Actions that record something locally and never contact the CRM.
export const LOCAL_ACTIONS = new Set(['none', 'confirm_identity']);

const HANDLERS = {
  update_account: updateAccount,
  // notAccounts: records the reviewer ruled out. They are not "the account
  // already in the CRM", even if they carry the same name and address.
  create_account: (action, crm, ctx) => findOrCreateAccount(action.account, crm, ctx, { excludeIds: action.notAccounts ?? [] }),
  chow: changeOfOwnership,
  create_contact: createContact,
  update_contact: updateContact,
  move_contact: moveContact,
};

// priorCreated: records that earlier attempts of this same approval created,
// read from the decision log, so that a create is never sent twice.
export async function applyAction(action, crm, { today = new Date().toISOString().slice(0, 10), priorCreated = [] } = {}) {
  const steps = [];
  // Records read back so far are returned even when a later step fails, so the
  // local copy of the CRM always reflects what was actually confirmed.
  const ctx = { today, step: (text) => steps.push(text), prior: priorCreated, created: [], records: { accounts: [], contacts: [] } };
  try {
    const handler = HANDLERS[action.type];
    if (!handler) throw new Error(`Unknown action "${action.type}".`);
    // The account a create or an ownership change ended up with, whether it was
    // made now or found. A step that relies on it needs its real ID.
    const account = await handler(action, crm, ctx);
    return { status: 'applied', steps, records: ctx.records, created: ctx.created, ...(account ? { account: account.account_id } : {}) };
  } catch (error) {
    steps.push(`Stopped: ${error.message}`);
    return { status: 'failed', steps, records: ctx.records, created: ctx.created, error: error.message, stale: error instanceof StaleError, billing: error instanceof BillingError };
  }
}
