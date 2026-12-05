import assert from 'node:assert/strict';
import test from 'node:test';
import { financeAuthorizersMigrationArguments, financeAuthorizersMigrationPlan, runFinanceAuthorizersMigration } from '../scripts/apply-finance-authorizers-migration.mjs';

test('authorizer deployment requires a reviewed SHA and rejects malformed deployment options', () => {
 assert.deepEqual(financeAuthorizersMigrationArguments([]), { apply: false });
 assert.throws(() => financeAuthorizersMigrationArguments(['--apply']));
 assert.throws(() => financeAuthorizersMigrationArguments(['--sha=invalid']));
 assert.throws(() => financeAuthorizersMigrationArguments(['--apply', '--apply']));
 assert.throws(() => financeAuthorizersMigrationArguments(['--unsafe']));
});

test('the designation migration plan includes a bounded rollback-only security fixture', () => {
 const plan = financeAuthorizersMigrationPlan();
 assert.equal(plan.version, '20261205030000'); assert.match(plan.sha256, /^[a-f0-9]{64}$/);
 assert.equal(plan.sha256, financeAuthorizersMigrationPlan().sha256);
 assert.doesNotMatch(plan.body, /^\s*(?:begin|commit|rollback)\s*;/im);
 assert.doesNotMatch(plan.fixtureBody, /^\s*(?:begin|commit|rollback)\s*;/im);
});

test('missing and stale authorizer review hashes fail before reaching the database', async () => {
 await assert.rejects(runFinanceAuthorizersMigration({ apply: true }), /reviewed SHA/);
 await assert.rejects(runFinanceAuthorizersMigration({ apply: true, sha: '0'.repeat(64) }), /reviewed authorizer migration SHA changed/);
});
