import assert from 'node:assert/strict';
import test from 'node:test';
import { financeExceptionLedgerState, financeExceptionMigrationArguments, financeExceptionMigrationPlan, runFinanceExceptionMigrations } from '../scripts/apply-finance-exception-migrations.mjs';

test('permanent Finance migration application requires a reviewed hash and rejects unknown or repeated options', () => {
 assert.deepEqual(financeExceptionMigrationArguments([]), { apply: false });
 const hash = 'a'.repeat(64);
 assert.deepEqual(financeExceptionMigrationArguments(['--apply', `--sha=${hash}`]), { apply: true, sha: hash });
 for (const args of [['--apply'], ['--apply', '--apply'], ['--unknown'], ['--sha=bad'], [`--sha=${hash}`, `--sha=${hash}`]]) {
  assert.throws(() => financeExceptionMigrationArguments(args));
 }
});

test('recorded migrations are accepted only when their exact name and transaction body match review', () => {
 const migration = { name: 'reviewed_finance_change', body: 'select 1;' };
 assert.equal(financeExceptionLedgerState(null, migration), 'fresh');
 assert.equal(financeExceptionLedgerState({ name: migration.name, statements: [migration.body] }, migration), 'existing');
 for (const ledger of [{ name: 'other', statements: [migration.body] }, { name: migration.name, statements: [] },
  { name: migration.name, statements: ['select 2;'] }, { name: migration.name, statements: [migration.body, 'select 2;'] }]) {
  assert.throws(() => financeExceptionLedgerState(ledger, migration));
 }
});

test('the release plan validates both transactions and rollback-only security fixtures in dependency order', () => {
 const plan = financeExceptionMigrationPlan();
 assert.deepEqual(plan.migrations.map(item => item.version), ['20261205010000', '20261205020000']);
 assert.match(plan.sha256, /^[a-f0-9]{64}$/);
 assert.equal(plan.sha256, financeExceptionMigrationPlan().sha256);
 for (const migration of plan.migrations) {
  assert.match(migration.sha256, /^[a-f0-9]{64}$/);
  assert.ok(migration.body); assert.ok(migration.fixtureBody);
  assert.doesNotMatch(migration.body, /^\s*(?:begin|commit|rollback)\s*;/im);
  assert.doesNotMatch(migration.fixtureBody, /^\s*(?:begin|commit|rollback)\s*;/im);
 }
});

test('a missing or stale review hash cannot reach a database connection', async () => {
 await assert.rejects(runFinanceExceptionMigrations({ apply: true }), /reviewed combined SHA/);
 await assert.rejects(runFinanceExceptionMigrations({ apply: true, sha: '0'.repeat(64) }), /reviewed Finance migration SHA changed/);
});
