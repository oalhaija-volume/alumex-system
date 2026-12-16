import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { operationsFinalPaymentBatch, operationsFinalPaymentDefinitions, operationsFinalPaymentDepartment, operationsFinalPaymentPlan, operationsFinalPaymentState, verifyOperationsFinalPaymentInstallation } from '../scripts/apply-operations-final-payment-migration.mjs';

const plan = operationsFinalPaymentPlan();
const empty = { entry: null, tables: [], routines: [], projectTrigger: false };
const baseline = "(responsible_department = ANY (ARRAY['indoor_sales'::text, 'outdoor_sales'::text, 'sales_management'::text, 'operations'::text, 'sales'::text, 'unassigned'::text]))";

test('migration runner refuses unrecorded or partial Operations schema', () => {
  assert.equal(operationsFinalPaymentState(empty, plan), 'fresh');
  for (const partial of [{ tables: ['operations_project_completions'] }, { routines: ['public.operations_final_payment_ready()'] }, { projectTrigger: true }]) {
    assert.throws(() => operationsFinalPaymentState({ ...empty, ...partial }, plan), /Unrecorded/);
  }
});

test('existing migration requires the exact reviewed ledger and complete objects', () => {
  const state = { entry: { name: plan.name, statements: [plan.body] }, tables: ['finance_final_payment_confirmations', 'operations_project_completions'], projectTrigger: true,
    routines: ['public.protect_operations_final_payment_record()', 'public.complete_operations_project(uuid,integer,uuid)', 'public.confirm_finance_final_payment(uuid,integer,uuid)', 'public.require_operations_final_payment_evidence()', 'public.operations_final_payment_ready()'] };
  assert.equal(operationsFinalPaymentState(state, plan), 'existing');
  for (const changed of [{ entry: { ...state.entry, name: 'other_migration' } }, { entry: { ...state.entry, statements: [plan.body + '\n-- changed'] } }, { tables: [] }, { routines: [] }, { projectTrigger: false }]) {
    assert.throws(() => operationsFinalPaymentState({ ...state, ...changed }, plan));
  }
});

test('department verification permits only the reviewed Finance extension', () => {
  operationsFinalPaymentDepartment(baseline, false);
  operationsFinalPaymentDepartment(`(${baseline} OR (responsible_department = 'finance'::text))`, true);
  for (const expression of [baseline, `${baseline} OR responsible_department='finance'::text OR true`, baseline.replace("'sales'::text, ", '')]) {
    assert.throws(() => operationsFinalPaymentDepartment(expression, true), /department rule/);
  }
});

test('reviewed routine inventory cannot silently gain or lose definitions', () => {
  assert.equal(Object.keys(operationsFinalPaymentDefinitions(plan.source)).length, 5);
  assert.throws(() => operationsFinalPaymentDefinitions(plan.source.replace('create function public.complete_operations_project', 'create function public.unreviewed_operation')), /routine names/);
  assert.throws(() => operationsFinalPaymentDefinitions(plan.source + '\ncreate function public.unreviewed() returns boolean language sql as $$ select true $$;'), /routine list/);
});

const pglitePath = resolve('artifacts/facade-db-validation/node_modules/@electric-sql/pglite/dist/index.js');
test('installed-schema verifier accepts the reviewed SQL and rejects disabled immutability', { skip: existsSync(pglitePath) ? false : 'Optional repository-local PGlite is unavailable.' }, async () => {
  const { PGlite } = await import(pathToFileURL(pglitePath).href), db = new PGlite();
  const tx = async (strings, ...values) => (await db.query(strings.reduce((text, fragment, index) => text + (index ? '$' + index : '') + fragment, ''), values)).rows;
  tx.unsafe = text => db.exec(text);
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role;
      create table public.profiles(id uuid primary key);
      create table public.projects(id uuid primary key,workflow_status text,responsible_department text not null,
        constraint projects_responsible_department_check check(${baseline}));
      create table public.sales_workflows(project_id uuid primary key);
      create function public.finance_direct_exceptions_ready() returns boolean language sql as $$ select true $$;
      create function public.finance_payment_exceptions_ready() returns boolean language sql as $$ select true $$;
      create function public.finance_exception_approvals_ready() returns boolean language sql as $$ select true $$;
      create function public.accountant_branch_access_ready() returns boolean language sql as $$ select true $$;
      create schema supabase_migrations;
      create table supabase_migrations.schema_migrations(version text primary key,name text,statements text[]);`);
    await db.exec(operationsFinalPaymentBatch(plan, false));
    assert.equal((await db.query("select to_regclass('public.operations_project_completions') is null as rolled_back")).rows[0].rolled_back, true);
    await db.exec(operationsFinalPaymentBatch(plan, true));
    await db.exec(operationsFinalPaymentBatch(plan, false, true));
    await db.exec(operationsFinalPaymentBatch(plan, true, true));
    assert.deepEqual(await verifyOperationsFinalPaymentInstallation(tx, plan), { operations: true, direct_exceptions: true, exceptions: true, approvals: true, accountant: true });
    assert.equal((await db.query('select count(*)::integer as count from supabase_migrations.schema_migrations')).rows[0].count, 1);
    await db.exec('alter table public.operations_project_completions disable trigger operations_project_completions_immutable;');
    await assert.rejects(verifyOperationsFinalPaymentInstallation(tx, plan), /immutable_triggers/);
  } finally { await db.close(); }
});
