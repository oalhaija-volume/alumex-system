import assert from 'node:assert/strict';
import test from 'node:test';
import { migrationArguments, migrationState, transactionBody } from '../scripts/apply-project-archive-migration.mjs';

test('archive migration apply requires an explicit reviewed SHA and rejects unknown or duplicate arguments', () => {
  assert.deepEqual(migrationArguments([]), { apply: false });
  assert.throws(() => migrationArguments(['--apply']), /reviewed migration SHA/);
  assert.throws(() => migrationArguments(['--sha=short']), /64 lowercase/);
  assert.throws(() => migrationArguments(['--force']), /rollback rehearsal/);
  assert.throws(() => migrationArguments(['--apply', '--apply']), /Duplicate apply/);
  assert.throws(() => migrationArguments(['--sha=' + 'a'.repeat(64), '--sha=' + 'b'.repeat(64)]), /Duplicate reviewed/);
  assert.deepEqual(migrationArguments(['--apply', '--sha=' + 'a'.repeat(64)]), { apply: true, sha: 'a'.repeat(64) });
});

test('archive migration and fixture SQL cannot escape their enclosing rollback transaction', () => {
  assert.equal(transactionBody('-- reviewed SQL\nbegin;\nselect 1;\ncommit;'), 'select 1;');
  assert.equal(transactionBody('begin;\nselect 1;\nrollback;', 'rollback'), 'select 1;');
  assert.throws(() => transactionBody('select 1;'), /outer transaction/);
  assert.throws(() => transactionBody('begin;\ncommit;\nselect 1;\ncommit;'), /containing transaction/);
  assert.throws(() => transactionBody('begin;\nselect 1;\ncommit;', 'rollback'), /outer transaction/);
});

test('archive migration state rejects unrecorded schemas, changed SQL, and incomplete recorded schemas', () => {
  const body = 'select 1;';
  assert.equal(migrationState({ columns: [], view: false }, body), 'fresh');
  assert.throws(() => migrationState({ columns: ['actor_name'], view: false }, body), /Unrecorded/);
  assert.throws(() => migrationState({ columns: [], view: true }, body), /Unrecorded/);
  const installed = { ledger: { name: 'project_archives_and_admin_activity', statements: [body] }, columns: ['actor_name', 'changed_fields', 'project_id', 'project_label'], view: true };
  assert.equal(migrationState(installed, body), 'existing');
  assert.throws(() => migrationState(installed, 'select 2;'), /history differs/);
  assert.throws(() => migrationState({ ...installed, view: false }, body), /incomplete/);
  assert.throws(() => migrationState({ ...installed, columns: ['actor_name'] }, body), /incomplete/);
});
