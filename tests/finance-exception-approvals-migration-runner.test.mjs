import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  financeApprovalSqlLiteral, financeExceptionApprovalsExpectedDefinitions, financeExceptionApprovalsFailureDiagnostics,
  financeExceptionApprovalsLedgerState, financeExceptionApprovalsMigrationArguments, financeExceptionApprovalsMigrationPlan,
  financeExceptionApprovalsProgressEvent, runFinanceExceptionApprovalsMigration,
} from '../scripts/apply-finance-exception-approvals-migration.mjs';

const read = name => readFileSync(new URL('../supabase/migrations/'+name, import.meta.url), 'utf8');
const body = (source, name) => source.match(new RegExp('create (?:or replace )?function public\\.'+name+'\\([^;]*?as \\$\\$([\\s\\S]*?)\\$\\$;'))[1];
const block = (source, name) => source.match(new RegExp('do \\$'+name+'\\$([\\s\\S]*?)\\$'+name+'\\$;'))[1];
const sig = name => 'public.'+name;
const release = sig('release_finance_payment_exception_with_amount(uuid,integer,uuid,uuid,text,numeric)');

function predecessors() {
  const finance = read('20261203060000_finance_first_payment.sql'), exception = read('20261205020000_finance_payment_exceptions.sql');
  const branch = read('20261205010000_accountant_branch_access.sql'), title = read('20261205030000_finance_exception_authorizers.sql');
  const amount = read('20261205040000_finance_exception_partial_payments.sql');
  let releaseBody = body(exception, 'release_finance_payment_exception');
  const titles = block(title, 'effective_exception_authorizer'), titleValue = key => financeApprovalSqlLiteral(titles, key);
  releaseBody = releaseBody.replace(titleValue('declaration_anchor'), titleValue('declaration_anchor')+' effective_authorizer_role text;')
    .replace(titleValue('guard_anchor'), titleValue('guard_updated'))
    .replace(titleValue('values_anchor'), 'values(p_project,p_authorized_by,authorizer_name,effective_authorizer_role,p_actor,now(),normalized_note,number,flow.revision)');
  const amounts = block(amount, 'exception_amount_rpc'), amountValue = key => financeApprovalSqlLiteral(amounts, key);
  releaseBody = releaseBody.replace(amountValue('declaration_anchor'), amountValue('declaration_anchor')+'\n  receipt public.finance_first_payments; actual_amount numeric:=coalesce(p_amount,0);')
    .replace(amountValue('project_anchor'), amountValue('amount_guard')+amountValue('project_anchor'))
    .replace(amountValue('authorizer_anchor'), amountValue('total_guard')+amountValue('authorizer_anchor'))
    .replace(amountValue('exception_anchor'), amountValue('receipt_insert')+amountValue('exception_anchor'))
    .replace(amountValue('audit_anchor'), amountValue('receipt_audit')+amountValue('audit_anchor'))
    .replace(amountValue('audit_fields_anchor'), "'source_workflow_revision',exception_record.source_workflow_revision,'note',exception_record.note,'payment_received',actual_amount>0,'amount',actual_amount,'currency',contract_currency)")
    .replace(amountValue('return_anchor'), "  return to_jsonb(exception_record)||jsonb_build_object('workflow_revision',flow.revision+1,'receipt',case when actual_amount>0 then to_jsonb(receipt) else null end);");
  const ops = block(exception, 'finance_exception_operations_gate');
  let opsBody = body(finance, 'require_finance_payment_for_operations')
    .replace(financeApprovalSqlLiteral(ops, 'previous'), financeApprovalSqlLiteral(ops, 'updated'))
    .replace('Finance must confirm the first payment before Operations handoff.', 'Finance must confirm the first payment or record an authorized exception before Operations handoff.');
  const branchBlock = block(branch, 'accountant_payment_branch'), payment = block(exception, 'finance_receipt_exception_exclusion');
  let paymentBody = body(finance, 'confirm_finance_first_payment')
    .replace(financeApprovalSqlLiteral(branchBlock, 'anchor'), financeApprovalSqlLiteral(branchBlock, 'branch_guard')+financeApprovalSqlLiteral(branchBlock, 'anchor'))
    .replace(financeApprovalSqlLiteral(payment, 'previous'), financeApprovalSqlLiteral(payment, 'updated'))
    .replace('The first payment was already confirmed. Reload Finance.', 'Finance already released this contract. Reload Finance.');
  return [
    { signature: release, prosrc: releaseBody },
    { signature: sig('require_finance_payment_for_operations()'), prosrc: opsBody },
    { signature: sig('confirm_finance_first_payment(uuid,integer,numeric,uuid)'), prosrc: paymentBody },
    { signature: sig('finance_exception_authorizers_ready()'), prosrc: body(title, 'finance_exception_authorizers_ready').replaceAll("'public.release_finance_payment_exception(uuid,integer,uuid,uuid,text)'::regprocedure", "'public.release_finance_payment_exception_with_amount(uuid,integer,uuid,uuid,text,numeric)'::regprocedure") },
    { signature: sig('finance_exception_payments_ready()'), prosrc: body(amount, 'finance_exception_payments_ready') },
  ];
}

test('Finance approval deployment accepts only explicit pinned application and known options', () => {
  assert.deepEqual(financeExceptionApprovalsMigrationArguments([]), { apply: false });
  const sha = financeExceptionApprovalsMigrationPlan().sha256;
  assert.deepEqual(financeExceptionApprovalsMigrationArguments(['--apply', '--sha='+sha]), { apply: true, sha });
  for (const args of [['--apply'], ['--apply', '--apply'], ['--sha=invalid'], ['--unsafe'], ['--apply=false']]) {
    assert.throws(() => financeExceptionApprovalsMigrationArguments(args));
  }
});

test('migration and fixture bodies stay inside the runner rollback boundary', () => {
  const plan = financeExceptionApprovalsMigrationPlan();
  assert.equal(plan.version, '20261205070000');
  assert.equal(plan.name, 'finance_exception_approvals');
  assert.match(plan.sha256, /^[a-f0-9]{64}$/);
  assert.match(plan.fixtureSha256, /^[a-f0-9]{64}$/);
  assert.equal(plan.sha256, financeExceptionApprovalsMigrationPlan().sha256);
  assert.doesNotMatch(plan.body, /^\s*(?:begin|commit|rollback)\s*;/im);
  assert.doesNotMatch(plan.fixtureBody, /^\s*(?:begin|commit|rollback)\s*;/im);
  assert.match(plan.fixtureBody, /public\.archive_projects\(array\[site\]/);
  assert.match(plan.fixtureBody, /administrator uuid:=gen_random_uuid\(\)/);
});

test('an existing ledger must match the exact reviewed migration name and SQL body', () => {
  const plan = financeExceptionApprovalsMigrationPlan();
  assert.equal(financeExceptionApprovalsLedgerState(null, plan), 'fresh');
  assert.equal(financeExceptionApprovalsLedgerState({ name: plan.name, statements: [plan.body] }, plan), 'existing');
  for (const ledger of [{ name: 'other', statements: [plan.body] }, { name: plan.name, statements: [] },
    { name: plan.name, statements: [plan.body+'\n-- altered'] }, { name: plan.name, statements: [plan.body, plan.body] }]) {
    assert.throws(() => financeExceptionApprovalsLedgerState(ledger, plan), /differs from the reviewed SQL/);
  }
});

test('exact source modeling preserves release guards and makes every legacy request stop at pending', () => {
  const before = predecessors(), expected = financeExceptionApprovalsExpectedDefinitions(before);
  assert.equal(Object.keys(expected).length, 11);
  const privateBody = expected[sig('apply_approved_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric)')];
  for (const guard of ['Accountants can only release contracts for their assigned branch.', 'flow.revision<>p_revision',
    'if actual_amount>contract_total then', 'effective_authorizer_role:=public.finance_exception_authorizer_role(p_authorized_by);',
    "flow.stage is distinct from 'signed'", 'select * into project from public.projects where id=p_project for update;']) assert.ok(privateBody.includes(guard), guard);
  assert.match(privateBody, /request\.status='approved'/);
  assert.match(privateBody, /public\.audit_actor_id\(\)=p_authorized_by/);
  assert.match(expected[release], /return public\.request_finance_payment_exception/);
  const request = expected[sig('request_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric)')];
  assert.match(request, /insert into public\.finance_payment_exception_requests/);
  assert.doesNotMatch(request, /insert into public\.finance_first_payments|insert into public\.finance_first_payment_exceptions|update public\.sales_workflows|update public\.projects/);
  assert.match(expected[sig('confirm_finance_first_payment(uuid,integer,numeric,uuid)')], /finance_payment_exception_requests/);
  assert.match(expected[sig('require_finance_payment_for_operations()')], /if requires_payment and exists\(/);
  const installed = Object.entries(expected).map(([signature, prosrc]) => ({ signature, prosrc }));
  assert.deepEqual(financeExceptionApprovalsExpectedDefinitions(installed), expected, 'Already-applied source verification must remain exact and idempotent.');
});

test('missing or ambiguous installed guards reject before any SQL migration can run', () => {
  const rows = predecessors();
  for (const guard of ['Accountants can only release contracts for their assigned branch.', 'flow.revision<>p_revision',
    'select * into project from public.projects where id=p_project for update;', 'effective_authorizer_role:=public.finance_exception_authorizer_role(p_authorized_by);']) {
    assert.throws(() => financeExceptionApprovalsExpectedDefinitions(rows.map(row => row.signature === release
      ? { ...row, prosrc: row.prosrc.replace(guard, '-- unexpected predecessor drift') } : row)), /guard differs from review/);
  }
  assert.throws(() => financeExceptionApprovalsExpectedDefinitions(rows.filter(row => row.signature !== release)), /release is missing/);
});

test('fixed progress labels and SQL literal diagnostics never publish dynamic records or query text', () => {
  assert.equal(financeExceptionApprovalsProgressEvent('fixture_rollback_complete').phase, 'fixture_rollback_complete');
  assert.throws(() => financeExceptionApprovalsProgressEvent('PRIVATE_CUSTOMER'), /Unexpected Finance approval progress/);
  const diagnostics = financeExceptionApprovalsFailureDiagnostics({ code: 'P0004', message: 'Pending requests invented a payment receipt',
    where: 'SQL statement "PRIVATE_CUSTOMER_DATA"\nPL/pgSQL function inline_code_block line 17 at ASSERT',
    detail: 'PRIVATE_CUSTOMER_DATA' });
  assert.equal(diagnostics.fixtureAssertion, 'Pending requests invented a payment receipt');
  assert.deepEqual(diagnostics.functionLocations, [{ function: 'inline_code_block', line: 17 }]);
  assert.doesNotMatch(JSON.stringify(diagnostics), /PRIVATE_CUSTOMER_DATA/);
  assert.deepEqual(financeExceptionApprovalsFailureDiagnostics({ message: 'PRIVATE_CUSTOMER_DATA', query: 'PRIVATE_CUSTOMER_DATA' }), {});
});

test('stale or missing deployment hashes cannot read configuration or open a database connection', async () => {
  const environment = JSON.stringify(process.env);
  await assert.rejects(runFinanceExceptionApprovalsMigration({ apply: true }), /exact reviewed SHA/);
  await assert.rejects(runFinanceExceptionApprovalsMigration({ apply: true, sha: '0'.repeat(64) }), /migration SHA changed/);
  assert.equal(JSON.stringify(process.env), environment);
});
