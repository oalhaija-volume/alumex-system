import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { financePaymentEditsBatch, financePaymentEditsDefinitions, financePaymentEditsPlan } from '../scripts/apply-finance-payment-edits-migration.mjs';

const pglitePath = path.resolve('artifacts/facade-db-validation/node_modules/@electric-sql/pglite/dist/index.js');
const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');

test('PostgreSQL preserves receipts, permits unlimited actual payments and completes Finance review with overpayments', {
  skip: existsSync(pglitePath) ? false : 'Optional repository-local PGlite is unavailable; run tests/database/operations-final-payment.sql in a disposable database.',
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
    for (const [file, name] of [['20261114050000_baghdad_outdoor_rotation_and_scope.sql', 'effective_project_branch'], ['20261118010000_karkh_indoor_najaf_governorate.sql', 'effective_project_branch']]) {
      const source = read('supabase/migrations/' + file);
      const definition = source.match(new RegExp('create (?:or replace )?function public\\.' + name + '\\([\\s\\S]*?\\$\\$;'))?.[0];
      assert.ok(definition, 'The real project branch helper is required.');
      await db.exec(definition);
    }
    const initial = read('supabase/migrations/20261203060000_finance_first_payment.sql');
    await db.exec(initial.slice(0, initial.indexOf('-- Update only the existing signed-state assignment;')).replace(/^begin;\s*/, ''));
    const branch = read('supabase/migrations/20261205010000_accountant_branch_access.sql').match(/do \$accountant_payment_branch\$[\s\S]*?\$accountant_payment_branch\$;/)?.[0];
    assert.ok(branch); await db.exec(branch);
    for (const file of [
      '20261205020000_finance_payment_exceptions.sql', '20261205030000_finance_exception_authorizers.sql',
      '20261205040000_finance_exception_partial_payments.sql', '20261205070000_finance_exception_approvals.sql',
      '20261207060000_finance_project_payment_ledger.sql', '20261207080000_contract_finance_access.sql',
      '20261207090000_finance_payment_readiness.sql', '20261216010000_finance_direct_exception_release.sql',
      '20261216020000_operations_final_payment.sql',
    ]) await db.exec(read('supabase/migrations/' + file));
    await db.exec(read('tests/database/operations-final-payment.sql'));
    await db.exec(read('supabase/migrations/20261217010000_finance_unlimited_payments.sql'));
    await db.exec(read('tests/database/finance-unlimited-payments.sql'));
    const editMigration = read('supabase/migrations/20261217020000_finance_payment_edits.sql');
    await db.exec(`
      create schema supabase_migrations;
      create table supabase_migrations.schema_migrations(version text primary key,name text,statements text[]);
      create table public.finance_edit_batch_sentinel(id integer primary key,amount numeric not null);
      insert into public.finance_edit_batch_sentinel values(1,37.50);
    `);
    const editPlan = financePaymentEditsPlan();
    const deploymentState = async () => (await db.query(`select
      to_regclass('public.finance_payment_edits')::text edit_table,
      to_regclass('public.finance_final_payment_reconfirmations')::text reconfirmation_table,
      to_regprocedure('public.finance_payment_edits_ready()')::text readiness_function,
      (select count(*)::integer from pg_attribute where attrelid='public.finance_project_payments'::regclass and attname='edit_revision' and not attisdropped) edit_column,
      (select count(*)::integer from supabase_migrations.schema_migrations where version='20261217020000') migration_count,
      (select amount::text from public.finance_edit_batch_sentinel where id=1) existing_amount`)).rows[0];
    const beforeDeployment = await deploymentState();
    await db.exec(financePaymentEditsBatch(editPlan, false));
    assert.deepEqual(await deploymentState(), beforeDeployment, 'A server-batch rehearsal must roll back its schema, ledger and data changes.');
    await db.exec(financePaymentEditsBatch(editPlan, true));
    const deployed = await deploymentState();
    assert.equal(deployed.edit_table, 'finance_payment_edits');
    assert.equal(deployed.reconfirmation_table, 'finance_final_payment_reconfirmations');
    assert.equal(deployed.edit_column, 1); assert.equal(deployed.migration_count, 1);
    assert.equal(deployed.existing_amount, beforeDeployment.existing_amount, 'The deployment batch changed an existing business value.');
    await db.exec(financePaymentEditsBatch(editPlan, true));
    assert.deepEqual(await deploymentState(), deployed, 'Reapplying the recorded batch must verify the existing installation without changing it.');
    await db.exec("update supabase_migrations.schema_migrations set name='unreviewed_edit_migration' where version='20261217020000'");
    await assert.rejects(db.exec(financePaymentEditsBatch(editPlan, true)), /ledger|migration|review|differs/i,
      'A conflicting migration record must stop the deployment batch.');
    await db.exec('rollback');
    await db.exec("update supabase_migrations.schema_migrations set name='finance_payment_edits' where version='20261217020000'");
    assert.deepEqual(await deploymentState(), deployed, 'A rejected deployment batch changed the installed schema or business value.');
    const installedEdits = new Map((await db.query(`select n.nspname||'.'||p.proname||'('||replace(oidvectortypes(p.proargtypes),', ',',')||')' as signature,p.prosrc
      from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'`)).rows.map(row => [row.signature, row.prosrc]));
    for (const [signature, body] of Object.entries(financePaymentEditsDefinitions(editMigration))) {
      assert.equal(installedEdits.get(signature), body, 'The migration runner must verify exact installed payment-edit definitions.');
    }
    await db.exec(read('tests/database/finance-payment-edits.sql'));
    const { rows } = await db.query('select (select count(*)::integer from public.operations_project_completions) completions,(select count(*)::integer from public.finance_final_payment_confirmations) confirmations,(select count(*)::integer from public.profiles) profiles');
    assert.deepEqual(rows[0], { completions: 0, confirmations: 0, profiles: 0 }, 'All synthetic completion and payment fixtures must roll back.');
  } finally { await db.close(); }
});
