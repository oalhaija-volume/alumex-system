import assert from 'node:assert/strict';
import test from 'node:test';
import { financeMigrationArguments, financeMigrationState, transactionBody } from '../scripts/apply-finance-workflow-migrations.mjs';

test('Finance enum and workflow deployment are separate reviewed phases', () => {
  assert.deepEqual(financeMigrationArguments([]), { apply: false, phase: 'workflow' });
  assert.deepEqual(financeMigrationArguments(['--roles-only']), { apply: false, phase: 'roles' });
  assert.throws(() => financeMigrationArguments(['--apply']), /reviewed migration SHA/);
  assert.throws(() => financeMigrationArguments(['--roles-only', '--roles-only']), /Duplicate roles-only/);
  assert.throws(() => financeMigrationArguments(['--force']), /rollback rehearsal/);
  assert.deepEqual(financeMigrationArguments(['--roles-only', '--apply', '--sha=' + 'a'.repeat(64)]), { apply: true, sha: 'a'.repeat(64), phase: 'roles' });
});

test('Finance refuses a changed existing migration ledger', () => {
  assert.equal(financeMigrationState(null, 'select 1;', 'finance_roles'), 'fresh');
  const ledger = { name: 'finance_roles', statements: ['select 1;'] };
  assert.equal(financeMigrationState(ledger, 'select 1;', 'finance_roles'), 'existing');
  assert.throws(() => financeMigrationState(ledger, 'select 2;', 'finance_roles'), /differs/);
  assert.throws(() => financeMigrationState(ledger, 'select 1;', 'finance_first_payment'), /differs/);
});

test('Finance rehearsals and fixtures cannot close the containing transaction', () => {
  assert.equal(transactionBody('begin; select 1; commit;'), 'select 1;');
  assert.throws(() => transactionBody('begin;\ncommit;\nselect 1;\ncommit;'), /containing transaction/);
  assert.equal(transactionBody('begin; select 1; rollback;', 'rollback'), 'select 1;');
});
