import assert from 'node:assert/strict';
import test from 'node:test';
import { branchManagerBranchAccessMigrationArguments, branchManagerBranchAccessMigrationPlan, runBranchManagerBranchAccessMigration } from '../scripts/apply-branch-manager-branch-access-migration.mjs';
import { financeExceptionLedgerState } from '../scripts/apply-finance-exception-migrations.mjs';

test('Branch Manager migration defaults to rollback and permanent application requires a reviewed SHA', () => {
 assert.deepEqual(branchManagerBranchAccessMigrationArguments([]), { apply: false });
 const hash='a'.repeat(64);
 assert.deepEqual(branchManagerBranchAccessMigrationArguments(['--apply',`--sha=${hash}`]), { apply: true, sha: hash });
 for (const args of [['--apply'],['--apply','--apply'],['--unknown'],['--sha=invalid'],[`--sha=${hash}`,`--sha=${hash}`]]) {
  assert.throws(()=>branchManagerBranchAccessMigrationArguments(args));
 }
});

test('the Branch Manager migration and security fixture have checked transaction boundaries', () => {
 const plan=branchManagerBranchAccessMigrationPlan();
 assert.equal(plan.version,'20261205050000');
 assert.equal(plan.name,'branch_manager_branch_access');
 assert.match(plan.sha256,/^[a-f0-9]{64}$/);
 assert.equal(plan.sha256,branchManagerBranchAccessMigrationPlan().sha256);
 assert.doesNotMatch(plan.body,/^\s*(?:begin|commit|rollback)\s*;/im);
 assert.doesNotMatch(plan.fixtureBody,/^\s*(?:begin|commit|rollback)\s*;/im);
});

test('duplicate application accepts only the exact recorded Branch Manager migration', () => {
 const plan=branchManagerBranchAccessMigrationPlan();
 assert.equal(financeExceptionLedgerState(null,plan),'fresh');
 assert.equal(financeExceptionLedgerState({name:plan.name,statements:[plan.body]},plan),'existing');
 for (const ledger of [{name:'other',statements:[plan.body]},{name:plan.name,statements:['select 1;']},{name:plan.name,statements:[]}]) {
  assert.throws(()=>financeExceptionLedgerState(ledger,plan));
 }
});

test('a stale or missing Branch Manager review hash fails before any database connection', async () => {
 await assert.rejects(runBranchManagerBranchAccessMigration({apply:true}),/requires its reviewed SHA/);
 await assert.rejects(runBranchManagerBranchAccessMigration({apply:true,sha:'0'.repeat(64)}),/migration SHA changed/);
});
