import assert from 'node:assert/strict';
import test from 'node:test';
import { financeExceptionAmountMigrationArguments, financeExceptionAmountMigrationPlan, runFinanceExceptionAmountMigration } from '../scripts/apply-finance-exception-amount-migration.mjs';

test('exception amount deployment requires a reviewed SHA and rejects malformed deployment options', () => {
 assert.deepEqual(financeExceptionAmountMigrationArguments([]), { apply: false });
 assert.throws(() => financeExceptionAmountMigrationArguments(['--apply']));
 assert.throws(() => financeExceptionAmountMigrationArguments(['--sha=invalid']));
 assert.throws(() => financeExceptionAmountMigrationArguments(['--apply', '--apply']));
 assert.throws(() => financeExceptionAmountMigrationArguments(['--unsafe']));
});

test('the exception amount migration plan includes a bounded rollback-only security fixture', () => {
 const plan = financeExceptionAmountMigrationPlan();
 assert.equal(plan.version, '20261205040000'); assert.match(plan.sha256, /^[a-f0-9]{64}$/);
 assert.equal(plan.sha256, financeExceptionAmountMigrationPlan().sha256);
 assert.doesNotMatch(plan.body, /^\s*(?:begin|commit|rollback)\s*;/im);
 assert.doesNotMatch(plan.fixtureBody, /^\s*(?:begin|commit|rollback)\s*;/im);
});

test('missing and stale exception amount review hashes fail before reaching the database', async () => {
 await assert.rejects(runFinanceExceptionAmountMigration({ apply: true }), /reviewed SHA/);
 await assert.rejects(runFinanceExceptionAmountMigration({ apply: true, sha: '0'.repeat(64) }), /reviewed exception amount migration SHA changed/);
});
