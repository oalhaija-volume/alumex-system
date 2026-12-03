import assert from 'node:assert/strict';
import test from 'node:test';
import { migrationArguments, migrationState, transactionBody } from '../scripts/apply-branch-manager-financial-privacy-migration.mjs';

test('financial privacy deployment requires the reviewed SHA and rejects unintended command flags', () => {
  assert.deepEqual(migrationArguments([]), { apply: false });
  assert.throws(() => migrationArguments(['--apply']), /reviewed migration SHA/);
  assert.throws(() => migrationArguments(['--apply', '--apply']), /Duplicate apply/);
  assert.throws(() => migrationArguments(['--sha=invalid']), /64 lowercase/);
  assert.throws(() => migrationArguments(['--force']), /rollback rehearsal/);
  assert.deepEqual(migrationArguments(['--apply', '--sha=' + 'a'.repeat(64)]), { apply: true, sha: 'a'.repeat(64) });
});

test('financial privacy refuses unrecorded partial schema and a changed migration ledger', () => {
  const body = 'select 1;';
  const fresh = { helper: false, policies: [] };
  assert.equal(migrationState(fresh, body), 'fresh');
  assert.throws(() => migrationState({ ...fresh, helper: true }, body), /Unrecorded/);
  assert.throws(() => migrationState({ ...fresh, policies: ['partial'] }, body), /Unrecorded/);
  const installed = { helper: true, policies: ['installed'], ledger: { name: 'branch_manager_financial_privacy', statements: [body] } };
  assert.equal(migrationState(installed, body), 'existing');
  assert.throws(() => migrationState(installed, 'select 2;'), /history differs/);
  assert.throws(() => migrationState({ ...installed, helper: false }, body), /incomplete/);
  assert.throws(() => migrationState({ ...installed, policies: [] }, body), /incomplete/);
});

test('financial privacy migration and fixture stay inside their containing transaction', () => {
  assert.equal(transactionBody('-- reviewed\nbegin;\nselect 1;\ncommit;'), 'select 1;');
  assert.equal(transactionBody('begin;\nselect 1;\nrollback;', 'rollback'), 'select 1;');
  assert.throws(() => transactionBody('begin;\ncommit;\nselect 1;\ncommit;'), /containing transaction/);
  assert.throws(() => transactionBody('begin;\nselect 1;\ncommit;', 'rollback'), /outer transaction/);
});
