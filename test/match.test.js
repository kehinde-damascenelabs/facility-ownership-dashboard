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
    ['"of" versus "at" in the name', { name: 'Bellhaven at Fernhollow' }, {}],
    ['"&" versus "and" in the name', { name: 'Bellhaven Rehab and Nursing' }, { name: 'Bellhaven Rehab & Nursing' }],
    ['"Centre" versus "Center"', { name: 'Bellhaven Care Centre' }, { name: 'Bellhaven Care Center' }],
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
  const stray = account({ account_id: 'acc-dup-20002', name: 'Fernhollow Manor', ...elsewhere, lifetime_revenue: 900 });

  test('suggests the record under the operator and retires the others', () => {
    const result = run({ accounts: [stray, owned] });
    const p = only(result);
    assert.equal(p.type, 'dup');
    assert.equal(p.choices.defaultKey, owned.account_id);
    assert.deepEqual(writesTo(p.effects[owned.account_id], stray.account_id).map(o => o.fields),
      [{ duplicate_of_account: owned.account_id, status: 'Inactive' }]);
    assert.deepEqual(writesTo(p.effects[owned.account_id], owned.account_id), []);
    assert.equal(result.communities[0].status, 'duplicate');
  });

  test('warns when a retired record has billing history', () => {
    const effect = only(run({ accounts: [owned, stray] })).effects[owned.account_id];
    assert.match(effect.warning, /revenue \$900/);
  });

  test('suggests nothing when no record is under the operator', () => {
    const p = only(run({ accounts: [account({ account_id: 'acc-dup-30001', ...elsewhere }), stray] }));
    assert.equal(p.choices.defaultKey, null);
    assert.equal(p.choices.options.length, 2);
  });

  test('a preserved survivor makes the losers point at the new account', () => {
    const billed = account({ account_id: 'acc-dup-40001', ...elsewhere, lifetime_revenue: 50, outstanding_ar: 50 });
    const effect = only(run({ accounts: [billed, stray] })).effects[billed.account_id];
    assert.equal(writesTo(effect, stray.account_id)[0].fields.duplicate_of_account, '<new>');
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

  test('unconfirmed: the reviewer chooses, with no default', () => {
    const result = run({ accounts: [moved()] });
    const p = only(result);
    assert.equal(p.type, 'multi');
    assert.equal(p.choices.defaultKey, null);
    assert.deepEqual(p.choices.options.map(o => o.key), ['acc-fern-10001', 'none']);
    assert.equal(p.effects['acc-fern-10001'].ops[0].fields.billing_street, '100 Maple Street');
    assert.deepEqual(p.effects.none.ops.map(o => o.method), ['POST']);
    assert.equal(result.accounts[0].match, 'possible');
  });

  for (const [title, crm, contacts] of [
    ['phone', { phone: '(555) 010-1000' }, []],
    ['active administrator contact', {}, [{ account_id: 'acc-fern-10001', title: 'Administrator', name: 'Pat Example', is_active: true }]],
  ]) {
    test(`confirmed by ${title}: adds a note and keeps the billing street`, () => {
      const p = only(run({ accounts: [moved(crm)], contacts }));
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
      assert.equal(only(run({ accounts: [moved()], contacts })).type, 'multi');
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
    const p = only(run({ accounts: [moved({ ...elsewhere, phone: '555-010-1000', billing_zip: '40099' })] }));
    const written = p.effects.default.ops.flatMap(o => Object.keys(o.fields));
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
    const p = only(run({ accounts: [account({ billing_city: 'Elm Ridge', billing_street: '3 Oak Road', billing_zip: '40500', ...elsewhere })] }));
    assert.equal(p.type, 'create');
  });

  test('under the operator but not on the website: note only, parent and status unchanged', () => {
    const extra = account({ account_id: 'acc-gone-60001', name: 'Bellhaven of Elm Ridge', billing_city: 'Elm Ridge', billing_street: '3 Oak Road' });
    const p = only(run({ accounts: [account(), extra] }));
    assert.equal(p.type, 'offsite');
    assert.deepEqual(p.effects.default.ops.map(o => [o.account, o.fields, o.appendNote]), [[extra.account_id, {}, NOT_LISTED_NOTE]]);
  });

  const gone = overrides => account({ account_id: 'acc-gone-60001', name: 'Bellhaven of Elm Ridge', billing_city: 'Elm Ridge', billing_street: '3 Oak Road', ...overrides });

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
