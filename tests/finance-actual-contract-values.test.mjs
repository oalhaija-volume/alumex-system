import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { financeActualContractValuesBatch, financeActualContractValuesExpectedDefinitions, financeActualContractValuesPlan } from '../scripts/apply-finance-actual-contract-values-migration.mjs';

const pglitePath = path.resolve('artifacts/facade-db-validation/node_modules/@electric-sql/pglite/dist/index.js');
const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');

test('PostgreSQL saves actual contract values before receipts, preserves signed documents and reopens unpaid final balances', {
  skip: existsSync(pglitePath) ? false : 'Optional repository-local PGlite is unavailable; run tests/database/finance-actual-contract-values.sql in a disposable database.',
}, async () => {
  const { PGlite } = await import(pathToFileURL(pglitePath).href), db = new PGlite();
  try {
    await db.exec(`
      create role authenticated; create role anon; create role service_role bypassrls;
      create schema auth; grant usage on schema public,auth to authenticated,anon,service_role;
      create table auth.users(id uuid primary key,email text);
      create type public.app_role as enum('Admin','CEO','Finance Manager','Accountant','CFO','Finance / Accountant','Finance','Sales Director','Company Owner','Indoor Sales','Operations Manager','Project Manager');
      create type public.project_workflow_status as enum('sales_client_created','final_payment_requested','final_payment_received');
      create table public.profiles(id uuid primary key references auth.users(id),email text,full_name text,username text,role public.app_role,is_active boolean,status text,branch text);
      create table public.clients(id uuid primary key,client_name text,created_by uuid);
      create table public.projects(id uuid primary key,project_number text,project_name text,client_id uuid,branch text,governorate text,governorate_office text,created_by uuid,owner_id uuid,
        sales_status text,status text,responsible_department text default 'unassigned' not null,structure_readiness text,archived_at timestamptz,last_updated_by uuid,updated_at timestamptz,
        workflow_status public.project_workflow_status default 'sales_client_created',
        constraint projects_responsible_department_check check(responsible_department in ('indoor_sales','outdoor_sales','sales_management','operations','sales','unassigned')));
      create table public.sales_workflows(project_id uuid primary key references public.projects(id),revision integer,stage text,
        quotation jsonb,contract jsonb,evidence jsonb,signed_at timestamptz,accepted_at timestamptz,accepted_by uuid,updated_at timestamptz);
      create table public.operations_handoffs(project_id uuid primary key references public.projects(id),status text,accepted_at timestamptz);
      create table public.contract_document_revisions(project_id uuid,contract jsonb,status text,superseded_at timestamptz,document_revision integer,
        source_workflow_revision integer,source_contract jsonb,format_version text,source_signed_at timestamptz,created_by uuid,
        revision_reason text,revision integer,approved_at timestamptz,approved_by uuid,signed_at timestamptz,evidence jsonb);
      create table public.audit_events(actor_id uuid,actor_role public.app_role,action text,entity_type text,entity_id uuid,new_value jsonb);
      create table public.notifications(recipient_id uuid,notification_kind text,event_type text,entity_type text,entity_id uuid,title_key text,message_key text,
        link_path text,payload jsonb,deduplication_key text,read_at timestamptz);
      create function public.set_audit_actor(p_actor uuid) returns void language sql as $$ select set_config('test.audit_actor',p_actor::text,true)::void $$;
      create function public.audit_actor_id() returns uuid language sql stable as $$ select nullif(current_setting('test.audit_actor',true),'')::uuid $$;
      create function public.current_user_role() returns public.app_role language sql stable as $$ select role from public.profiles where id=nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      create function public.accountant_branch_access_ready() returns boolean language sql stable as $$ select true $$;
    `);
    for (const file of ['20261114050000_baghdad_outdoor_rotation_and_scope.sql', '20261118010000_karkh_indoor_najaf_governorate.sql']) {
      const definition = read('supabase/migrations/' + file).match(/create (?:or replace )?function public\.effective_project_branch\([\s\S]*?\$\$;/)?.[0];
      assert.ok(definition); await db.exec(definition);
    }
    const initial = read('supabase/migrations/20261203060000_finance_first_payment.sql');
    await db.exec(initial.slice(0, initial.indexOf('-- Update only the existing signed-state assignment;')).replace(/^begin;\s*/, ''));
    const branchGuard = read('supabase/migrations/20261205010000_accountant_branch_access.sql').match(/do \$accountant_payment_branch\$[\s\S]*?\$accountant_payment_branch\$;/)?.[0];
    assert.ok(branchGuard); await db.exec(branchGuard);
    for (const file of [
      '20261205020000_finance_payment_exceptions.sql', '20261205030000_finance_exception_authorizers.sql',
      '20261205040000_finance_exception_partial_payments.sql', '20261205070000_finance_exception_approvals.sql',
      '20261207060000_finance_project_payment_ledger.sql', '20261207080000_contract_finance_access.sql',
      '20261207090000_finance_payment_readiness.sql', '20261216010000_finance_direct_exception_release.sql',
      '20261216020000_operations_final_payment.sql', '20261217010000_finance_unlimited_payments.sql',
      '20261217020000_finance_payment_edits.sql',
    ]) await db.exec(read('supabase/migrations/' + file));
    await db.exec(`
      create schema supabase_migrations;
      create table supabase_migrations.schema_migrations(version text primary key,name text,statements text[]);
      create table public.finance_value_sentinel(id integer primary key,amount numeric not null);
      insert into public.finance_value_sentinel values(1,37.50);
    `);
    const plan = financeActualContractValuesPlan();
    const state = async () => (await db.query(`select
      to_regclass('public.finance_contract_values')::text values_table,
      to_regprocedure('public.finance_contract_values_ready()')::text readiness,
      (select count(*)::integer from supabase_migrations.schema_migrations where version='20261217030000') migration_count,
      (select amount::text from public.finance_value_sentinel where id=1) sentinel`)).rows[0];
    const before = await state();
    await db.exec(financeActualContractValuesBatch(plan, false));
    assert.deepEqual(await state(), before, 'Rehearsal must roll back schema, ledger and existing business data.');
    for (const unreviewed of [
      "update public.finance_value_sentinel set amount=1;",
      "create or replace function public.accountant_branch_access_ready() returns boolean language sql stable as $$ select false $$;",
    ]) {
      await assert.rejects(db.exec(financeActualContractValuesBatch({ ...plan, body: plan.body + '\n' + unreviewed }, true)), /protected|business|unrelated/i,
        'Preservation checks must reject changes to existing records or unrelated routines.');
      await db.exec('rollback');
      assert.deepEqual(await state(), before, 'Rejected source changes must roll back the entire migration.');
    }
    const routinesQuery = `select n.nspname||'.'||p.proname||'('||replace(oidvectortypes(p.proargtypes),', ',',')||')' as signature,p.prosrc
      from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'`;
    const expected = financeActualContractValuesExpectedDefinitions((await db.query(routinesQuery)).rows, plan);
    await db.exec(financeActualContractValuesBatch(plan, true));
    const deployed = await state();
    assert.equal(deployed.values_table, 'finance_contract_values'); assert.equal(deployed.migration_count, 1);
    assert.equal(deployed.sentinel, before.sentinel);
    const installed = new Map((await db.query(routinesQuery)).rows.map(row => [row.signature, row.prosrc]));
    for (const [signature, source] of Object.entries(expected)) assert.equal(installed.get(signature), source, 'Installed routine source must match the exact reviewed transformation.');
    await db.exec(financeActualContractValuesBatch(plan, true));
    assert.deepEqual(await state(), deployed, 'Reapplying must verify the same recorded migration without mutation.');
    await db.exec("update supabase_migrations.schema_migrations set name='unreviewed_actual_values' where version='20261217030000'");
    await assert.rejects(db.exec(financeActualContractValuesBatch(plan, true)), /ledger|review|differs/i);
    await db.exec('rollback');
    await db.exec("update supabase_migrations.schema_migrations set name='finance_actual_contract_values' where version='20261217030000'");
    assert.deepEqual(await state(), deployed, 'Rejecting conflicting migration history must preserve the installation.');
    await db.exec(read('tests/database/finance-actual-contract-values.sql'));
    const { rows } = await db.query(`select (select count(*)::integer from public.finance_contract_values) values,
      (select count(*)::integer from public.finance_project_payments) payments,(select count(*)::integer from public.profiles) profiles`);
    assert.deepEqual(rows[0], { values: 0, payments: 0, profiles: 0 }, 'All synthetic values, receipts and profiles must roll back.');
  } finally { await db.close(); }
});
