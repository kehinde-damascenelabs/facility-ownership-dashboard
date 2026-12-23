'use strict';
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const { analyse, NOT_LISTED_NOTE } = require('../src/match');
const { OPERATOR_ID, operator, account, elsewhere, listing } = require('./fixtures');

const run = ({ listings = [listing()], accounts = [account()], contacts = [] } = {}) =>
  analyse({ listings, accounts: [operator(), ...accounts], contacts });
const only = result => {
  assert.equal(result.proposals.length, 1, `expected one proposal, got ${result.proposals.map(p => p.type)}`);
  return result.proposals[0];
};
const writesTo = (effect, id) => effect.ops.filter(o => o.account === id);

describe('clean matches', () => {
  const cases = [
    ['identical data', {}, {}],
    ['abbreviated street', { billing_street: '100 Maple St.' }, {}],
    ['abbreviated direction and road', { billing_street: '7 N.W. Cedar Rd' }, { street: '7 Northwest Cedar Road' }],
    ['suite number on one side', { billing_street: '100 Maple Street, Suite 200' }, {}],
    ['lower-case state', { billing_state: 'oh' }, {}],
    ['ZIP+4 in the CRM', { billing_zip: '40001-1234' }, {}],
  ];
  for (const [title, crm, web] of cases) {
    test(title, () => {
      const result = run({ listings: [listing(web)], accounts: [account(crm)] });
      assert.deepEqual(result.proposals, []);
      assert.equal(result.communities[0].status, 'matched');
      assert.equal(result.accounts[0].match, 'yes');
    });
  }

  test('suite written as "Ste." does not make a different building', () => {
    const result = run({ accounts: [account({ billing_street: '100 Maple Street, Ste. 200' })] });
    assert.deepEqual(result.proposals.map(p => p.type), []);
  });
});

describe('the same name written differently is linked, and offered as its own low-stakes item', () => {
  for (const [title, crm, web] of [
    ['"of" versus "at"', 'Bellhaven at Fernhollow', 'Bellhaven of Fernhollow'],
    ['"&" versus "and"', 'Bellhaven Rehab and Nursing', 'Bellhaven Rehab & Nursing'],
    ['"Centre" versus "Center"', 'Bellhaven Care Centre', 'Bellhaven Care Center'],
  ]) {
    test(title, () => {
      const result = run({ listings: [listing({ name: web })], accounts: [account({ name: crm })] });
      const p = only(result);
      assert.equal(p.type, 'wording');
      assert.deepEqual(p.effects.default.ops.map(o => o.fields), [{ name: web }]);
      assert.equal(result.accounts[0].match, 'yes');
    });
  }
});

describe('wrong parent', () => {
  test('revenue and unpaid balance both above zero: create and link, old parent untouched', () => {
    const old = account({ ...elsewhere, lifetime_revenue: 5000, outstanding_ar: 1 });
    const p = only(run({ accounts: [old] }));
    const effect = p.effects.default;
    assert.equal(p.type, 'parent');
    assert.deepEqual(effect.ops.map(o => [o.method, o.account]), [['POST', '<new>'], ['PATCH', old.account_id]]);
    assert.equal(effect.ops[0].fields.parent_id, OPERATOR_ID);
    assert.deepEqual(effect.ops[1].fields, { chow_current_account: '<new>' });
    assert.equal(effect.check.preserve, true);
  });

  test('preserved record is not renamed or re-zipped either', () => {
    const old = account({ ...elsewhere, name: 'Orchard Fernhollow', billing_zip: '40009', lifetime_revenue: 10, outstanding_ar: 10 });
    const p = only(run({ accounts: [old] }));
    assert.deepEqual(writesTo(p.effects.default, old.account_id).map(o => o.fields), [{ chow_current_account: '<new>' }]);
  });

  for (const [title, money] of [
    ['no revenue', { lifetime_revenue: 0, outstanding_ar: 500 }],
    ['no unpaid balance', { lifetime_revenue: 500, outstanding_ar: 0 }],
    ['neither', { lifetime_revenue: 0, outstanding_ar: 0 }],
    ['negative balance (credit)', { lifetime_revenue: 500, outstanding_ar: -20 }],
  ]) {
    test(`${title}: the existing record is re-parented directly`, () => {
      const old = account({ ...elsewhere, ...money });
      const effect = only(run({ accounts: [old] })).effects.default;
      assert.deepEqual(effect.ops.map(o => [o.method, o.account, o.fields]), [['PATCH', old.account_id, { parent_id: OPERATOR_ID }]]);
      assert.equal(effect.check.preserve, false);
    });
  }

  test('missing parent is reported as such and filled in', () => {
    const p = only(run({ accounts: [account({ parent_id: null, parent_name: null })] }));
    assert.equal(p.type, 'noparent');
    assert.deepEqual(p.effects.default.ops.map(o => o.fields), [{ parent_id: OPERATOR_ID }]);
  });
});

describe('same address, record needs a correction', () => {
  test('rename', () => {
    const p = only(run({ accounts: [account({ name: 'Maple Court Home' })] }));
    assert.equal(p.type, 'name');
    assert.equal(p.strength, 'strong'); // phone corroborates
    assert.deepEqual(p.effects.default.ops.map(o => o.fields), [{ name: 'Bellhaven of Fernhollow' }]);
  });

  test('ZIP differs', () => {
    const p = only(run({ accounts: [account({ billing_zip: '40009' })] }));
    assert.equal(p.type, 'address');
    assert.deepEqual(p.effects.default.ops.map(o => o.fields), [{ billing_zip: '40001' }]);
  });
});

describe('duplicate group', () => {
  const owned = account({ account_id: 'acc-dup-20001' });
  // Shares only the address: different name, different phone.
  const stray = account({ account_id: 'acc-dup-20002', name: 'Fernhollow Manor', phone: '(555) 099-2000', ...elsewhere, lifetime_revenue: 900 });
  // Meets the link standard on its own: same name and address.
  const twin = overrides => account({ account_id: 'acc-dup-20003', phone: '(555) 099-3000', ...elsewhere, ...overrides });
  const contacts = [{ account_id: 'acc-dup-20001', title: 'Administrator', name: 'Pat Example', is_active: true }];

  test('a record sharing only the address is review-only: no survivor, nothing made Inactive', () => {
    const result = run({ accounts: [stray, owned], contacts });
    const p = only(result);
    assert.equal(p.type, 'dup');
    assert.equal(p.reviewOnly, true);
    assert.equal(p.strength, 'review');
    assert.equal(p.choices, null);
    assert.deepEqual(p.effects.default.ops, []);
    assert.equal(p.compare[owned.account_id].link, 'linked');
    assert.equal(p.compare[stray.account_id].link, 'candidate');
    const phone = p.compare[stray.account_id].fields.find(f => f.key === 'phone');
    assert.equal(phone.status, 'differ');
    assert.equal(result.communities[0].status, 'duplicate');
    assert.deepEqual(result.accounts.map(a => [a.account_id, a.match]).sort(), [['acc-dup-20001', 'yes'], ['acc-dup-20002', 'possible']]);
  });

  test('two records that each meet the standard are a duplicate, suggesting the better supported one', () => {
    const p = only(run({ accounts: [twin(), owned], contacts }));
    assert.equal(p.reviewOnly, false);
    assert.equal(p.choices.defaultKey, owned.account_id);
    assert.deepEqual(writesTo(p.effects[owned.account_id], 'acc-dup-20003').map(o => o.fields),
      [{ duplicate_of_account: owned.account_id, status: 'Inactive' }]);
    assert.deepEqual(writesTo(p.effects[owned.account_id], owned.account_id), []);
  });

  test('warns when a retired record has billing history', () => {
    const effect = only(run({ accounts: [owned, twin({ lifetime_revenue: 900 })], contacts })).effects[owned.account_id];
    assert.match(effect.warning, /revenue \$900/);
  });

  test('suggests nothing when the records are equally supported', () => {
    const p = only(run({ accounts: [account({ account_id: 'acc-dup-30001', ...elsewhere }), account({ account_id: 'acc-dup-30002', ...elsewhere })] }));
    assert.equal(p.choices.defaultKey, null);
    assert.equal(p.choices.options.length, 2);
  });

  test('a preserved survivor makes the losers point at the new account', () => {
    const billed = account({ account_id: 'acc-dup-40001', ...elsewhere, lifetime_revenue: 50, outstanding_ar: 50 });
    const effect = only(run({ accounts: [billed, twin()] })).effects[billed.account_id];
    assert.equal(writesTo(effect, 'acc-dup-20003')[0].fields.duplicate_of_account, '<new>');
    assert.deepEqual(writesTo(effect, billed.account_id).map(o => o.fields), [{ chow_current_account: '<new>' }]);
  });

  test('records at different streets that only share a name are not declared duplicates', () => {
    const p = run({
      listings: [listing({ phone: '', administrator: '' })],
      accounts: [
        account({ account_id: 'acc-name-50001', billing_street: '5 Birch Lane' }),
        account({ account_id: 'acc-name-50002', billing_street: '900 Willow Avenue' }),
      ],
    }).proposals.find(x => x.type === 'dup');
    assert.equal(p, undefined, `proposed as duplicates with evidence: ${p?.evidence[0][1]}`);
  });
});

describe('name-only matches', () => {
  const moved = overrides => account({ billing_street: 'PO Box 77', phone: '', ...overrides });

  test('unconfirmed: review-only, with nothing proposed', () => {
    const result = run({ accounts: [moved()] });
    const p = only(result);
    assert.equal(p.type, 'multi');
    assert.equal(p.reviewOnly, true);
    assert.equal(p.choices, null);
    assert.deepEqual(p.effects.default.ops, []);
    assert.equal(result.communities[0].status, 'review');
    assert.equal(result.accounts[0].match, 'possible');
  });

  for (const [title, crm, contacts] of [
    ['phone', { phone: '(555) 010-1000' }, []],
    ['active administrator contact', {}, [{ account_id: 'acc-fern-10001', title: 'Administrator', name: 'Pat Example', is_active: true }]],
  ]) {
    test(`confirmed by ${title}: adds a note and keeps the billing street`, () => {
      const p = run({ listings: [listing({ administrator: 'Pat Example' })], accounts: [moved(crm)], contacts }).proposals.find(x => x.field === 'street');
      assert.equal(p.type, 'address');
      const [op, ...rest] = p.effects.default.ops;
      assert.deepEqual(rest, []);
      assert.deepEqual(op.fields, {});
      assert.match(op.appendNote, /100 Maple Street/);
    });
  }

  for (const [title, contact] of [
    ['inactive', { account_id: 'acc-fern-10001', is_active: false }],
    ["another account's", { account_id: 'acc-other-99999', is_active: true }],
  ]) {
    test(`an ${title} administrator contact does not confirm`, () => {
      const contacts = [{ title: 'Administrator', name: 'Pat Example', ...contact }];
      assert.equal(only(run({ listings: [listing({ administrator: 'Pat Example' })], accounts: [moved()], contacts })).type, 'multi');
    });
  }

  const confirmed = overrides => moved({ phone: '555-010-1000', ...overrides });
  const noteLine = () => only(run({ accounts: [confirmed()] })).effects.default.ops[0].appendNote;

  test('confirmed match appends to an existing CRM note rather than replacing it', () => {
    const [op] = only(run({ accounts: [confirmed({ note: 'Deliveries use the rear door.' })] })).effects.default.ops;
    assert.equal(op.fields.note, undefined);
    assert.match(op.appendNote, /Website street address/);
  });

  test('confirmed match whose note is already on the record is clean', () => {
    const result = run({ accounts: [confirmed({ note: `Prior note.\n${noteLine()}` })] });
    assert.deepEqual(result.proposals, []);
    assert.equal(result.communities[0].status, 'matched');
  });

  test('confirmed match with a billed old parent: the old record only gets the link', () => {
    const old = confirmed({ ...elsewhere, lifetime_revenue: 10, outstanding_ar: 10 });
    const effect = only(run({ accounts: [old] })).effects.default;
    assert.deepEqual(writesTo(effect, old.account_id).map(o => [o.fields, o.appendNote]), [[{ chow_current_account: '<new>' }, undefined]]);
  });

  test("a record at another listing's address is not offered as a name match", () => {
    const second = listing({ slug: 'second', street: '8 Spruce Road', phone: '', administrator: '' });
    const result = run({ listings: [listing(), second], accounts: [account()] });
    assert.deepEqual(result.proposals.map(p => [p.listing, p.type]), [['second', 'create']]);
  });

  test('confirmed match under another parent leaves the whole billing address, ZIP included', () => {
    const { proposals, communities } = run({ accounts: [moved({ ...elsewhere, phone: '555-010-1000', billing_zip: '40099' })] });
    const written = proposals.flatMap(p => p.effects.default.ops).flatMap(o => Object.keys(o.fields));
    assert.ok(communities[0].kept.some(t => t.startsWith('ZIP:')), 'the kept ZIP is explained');
    assert.ok(written.includes('parent_id'));
    assert.deepEqual(written.filter(key => key.startsWith('billing_')), []);
  });
});

describe('missing and unlisted facilities', () => {
  test('identical name in another state is not a match', () => {
    const namesake = account({ billing_state: 'CO', billing_city: 'Fernhollow', billing_zip: '80001', ...elsewhere });
    const p = only(run({ accounts: [namesake] }));
    assert.equal(p.type, 'create');
    assert.deepEqual(p.accountIds, []);
    assert.equal(p.effects.default.ops[0].fields.billing_state, 'OH');
    assert.ok(p.evidence.some(([, text]) => text.startsWith('Ruled out')));
  });

  test('identical name in another city of the same state is not a match', () => {
    const p = only(run({ accounts: [account({ billing_city: 'Elm Ridge', billing_street: '3 Oak Road', billing_zip: '40500', phone: '', ...elsewhere })] }));
    assert.equal(p.type, 'create');
  });

  test('under the operator but not on the website: note only, parent and status unchanged', () => {
    const extra = gone();
    const p = only(run({ accounts: [account(), extra] }));
    assert.equal(p.type, 'offsite');
    assert.deepEqual(p.effects.default.ops.map(o => [o.account, o.fields, o.appendNote]), [[extra.account_id, {}, NOT_LISTED_NOTE]]);
  });

  function gone(overrides) {
    return account({ account_id: 'acc-gone-60001', name: 'Bellhaven of Elm Ridge', billing_city: 'Elm Ridge', billing_street: '3 Oak Road', phone: '(555) 099-9999', ...overrides });
  }

  test('the verify-ownership note never replaces an existing note', () => {
    const [op] = only(run({ accounts: [account(), gone({ note: 'Prior note.' })] })).effects.default.ops;
    assert.equal(op.fields.note, undefined);
    assert.equal(op.appendNote, NOT_LISTED_NOTE);
  });

  for (const [title, overrides] of [
    ['already carries only the note', { note: NOT_LISTED_NOTE }],
    ['is Inactive', { status: 'Inactive' }],
    ['is under another parent', elsewhere],
  ]) {
    test(`an unlisted record that ${title} is left alone`, () => {
      assert.deepEqual(run({ accounts: [account(), gone(overrides)] }).proposals, []);
    });
  }

  test('the note is not added twice when it follows an earlier note', () => {
    const result = run({ accounts: [account(), gone({ note: `Prior note.\n${NOT_LISTED_NOTE}` })] });
    assert.deepEqual(result.proposals.map(p => p.type), []);
  });
});

describe('records already resolved by an earlier correction', () => {
  for (const field of ['duplicate_of_account', 'chow_current_account']) {
    const resolved = () => account({ account_id: 'acc-old-70001', ...elsewhere, [field]: 'acc-fern-10001' });

    test(`${field}: ignored beside the current record`, () => {
      assert.deepEqual(run({ accounts: [account(), resolved()] }).proposals, []);
    });

    test(`${field}: never a candidate on its own, nor flagged as unlisted`, () => {
      const p = only(run({ accounts: [resolved()] }));
      assert.equal(p.type, 'create');
      const owned = account({ account_id: 'acc-old-70002', billing_street: '3 Oak Road', billing_city: 'Elm Ridge', [field]: 'acc-fern-10001' });
      assert.deepEqual(run({ accounts: [account(), owned] }).proposals, []);
    });
  }
});

describe('input checks and determinism', () => {
  test('an empty website list is an error, not "everything is unlisted"', () => {
    assert.throws(() => run({ listings: [] }), /No website communities/);
  });

  for (const [title, accounts] of [['no', [account()]], ['two', [operator(), operator()]]]) {
    test(`${title} operator parent account is an error`, () => {
      assert.throws(() => analyse({ listings: [listing()], accounts }), /Expected one/);
    });
  }

  test('parent records are never facility candidates', () => {
    assert.equal(run().accounts.length, 1);
  });

  test('the same input gives the same proposals and fingerprints', () => {
    const input = () => ({ accounts: [account({ ...elsewhere })] });
    assert.deepEqual(run(input()).proposals, run(input()).proposals);
  });
});

describe('the link standard', () => {
  const contacts = [{ account_id: 'acc-fern-10001', title: 'Administrator', name: 'Someone Else', is_active: true }];

  test('a name and address match links despite a different phone and administrator, each its own item', () => {
    const result = run({ listings: [listing({ administrator: 'Pat Example' })], accounts: [account({ ...elsewhere, phone: '(555) 099-0001', lifetime_revenue: 500 })], contacts });
    assert.deepEqual(result.proposals.map(x => x.type), ['parent', 'phone', 'administrator']);
    const [p] = result.proposals;
    assert.equal(p.reviewOnly, false);
    assert.equal(result.accounts[0].match, 'yes');
    assert.deepEqual(p.effects.default.ops.map(o => [o.method, o.fields]), [['PATCH', { parent_id: OPERATOR_ID }]]);
    assert.equal(p.effects.default.check.preserve, false);
  });

  test('an address alone never justifies a rename', () => {
    const result = run({ accounts: [account({ name: 'Sunny Test Home', phone: '' })] });
    const p = only(result);
    assert.equal(p.reviewOnly, true);
    assert.deepEqual(p.effects.default.ops, []);
    assert.equal(result.accounts[0].match, 'possible');
    assert.equal(result.communities[0].status, 'review');
  });

  test('a matching name and phone in another city is only a candidate', () => {
    const p = only(run({ accounts: [account({ billing_city: 'Elm Ridge', billing_street: '3 Oak Road', billing_zip: '40500' })] }));
    assert.equal(p.reviewOnly, true);
    assert.equal(p.compare['acc-fern-10001'].link, 'candidate');
  });

  test('an unrelated field changing leaves the parent item as it was; its own values changing does not', () => {
    const parent = overrides => run({ accounts: [account({ ...elsewhere, ...overrides })] }).proposals.find(p => p.field === 'parent');
    assert.equal(parent({ phone: '(555) 099-0002' }).fingerprint, parent({}).fingerprint);
    const other = parent({ parent_id: 'acc-third-1', parent_name: 'Third Group (Parent Account)' });
    assert.notEqual(other.fingerprint, parent({}).fingerprint);
    assert.equal(other.identity, parent({}).identity);
  });
});

describe('what may be made Inactive', () => {
  const contacts = [{ account_id: 'acc-fern-10001', title: 'Administrator', name: 'Pat Example', is_active: true }];

  test('a differently named record sharing the address and phone is never made Inactive', () => {
    const campus = account({ account_id: 'acc-campus-2', name: 'Fernhollow Skilled Nursing', care_type: 'Skilled Nursing', ...elsewhere });
    const result = run({ accounts: [account(), campus], contacts });
    const p = only(result);
    assert.equal(p.reviewOnly, true);
    assert.deepEqual(p.effects.default.ops, []);
    assert.equal(p.compare['acc-campus-2'].link, 'candidate');
  });

  test('an Inactive record is never offered or suggested as the survivor', () => {
    const closed = account({ account_id: 'acc-closed-2', status: 'Inactive' });
    const p = only(run({ accounts: [closed, account({ phone: '' })] }));
    assert.equal(p.choices.defaultKey, 'acc-fern-10001');
    assert.deepEqual(p.choices.options.map(o => o.key), ['acc-fern-10001']);
  });

  test('billing history appearing on a duplicate reopens the decision', () => {
    const twin = revenue => account({ account_id: 'acc-twin-2', phone: '', lifetime_revenue: revenue, outstanding_ar: revenue });
    const before = only(run({ accounts: [account(), twin(0)] }));
    const after = only(run({ accounts: [account(), twin(500)] }));
    assert.notEqual(after.fingerprint, before.fingerprint);
  });
});
