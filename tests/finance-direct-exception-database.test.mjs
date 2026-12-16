import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { financeDirectExceptionExpectedDefinitions } from '../scripts/apply-finance-direct-exception-migration.mjs';

const pglitePath = path.resolve('artifacts/facade-db-validation/node_modules/@electric-sql/pglite/dist/index.js');
const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const migrations = [
  '20261205020000_finance_payment_exceptions.sql',
  '20261205030000_finance_exception_authorizers.sql',
  '20261205040000_finance_exception_partial_payments.sql',
  '20261205070000_finance_exception_approvals.sql',
  '20261207060000_finance_project_payment_ledger.sql',
  '20261207080000_contract_finance_access.sql',
  '20261207090000_finance_payment_readiness.sql',
  '20261216010000_finance_direct_exception_release.sql',
];

test('PostgreSQL records payments above 50% and releases authorized zero/partial-payment exceptions atomically', {
  skip: existsSync(pglitePath) ? false : 'Optional repository-local PGlite is unavailable; run tests/database/finance-direct-exception-release.sql in a disposable database.',
}, async () => {
  const { PGlite } = await import(pathToFileURL(pglitePath).href);
  const db = new PGlite();
  try {
    // Minimal surrounding application schema; all Finance tables, routines,
    // grants and triggers below come from the real reviewed migrations.
    await db.exec(`
      create role authenticated; create role anon; create role service_role bypassrls;
      create schema auth;
      grant usage on schema public,auth to authenticated,anon,service_role;
      create table auth.users(id uuid primary key,email text);
      create type public.app_role as enum('Admin','Finance Manager','Accountant','CFO','Finance / Accountant','Finance','Sales Director','Company Owner','Indoor Sales');
      create table public.profiles(id uuid primary key references auth.users(id),email text,full_name text,username text,role public.app_role,is_active boolean,status text,branch text);
      create table public.clients(id uuid primary key,client_name text,created_by uuid);
      create table public.projects(id uuid primary key,project_number text,project_name text,client_id uuid,branch text,created_by uuid,owner_id uuid,
        sales_status text,status text,responsible_department text,structure_readiness text,archived_at timestamptz,last_updated_by uuid,updated_at timestamptz);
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
    const initial = read('supabase/migrations/20261203060000_finance_first_payment.sql');
    await db.exec(initial.slice(0, initial.indexOf('-- Update only the existing signed-state assignment;')).replace(/^begin;\s*/, '') + '\n');
    const branch = read('supabase/migrations/20261205010000_accountant_branch_access.sql');
    const branchGuard = branch.match(/do \$accountant_payment_branch\$[\s\S]*?\$accountant_payment_branch\$;/)?.[0];
    assert.ok(branchGuard, 'The real accountant branch guard must be included.');
    await db.exec(branchGuard);
    for (const migration of migrations) {
      const signatures = `select n.nspname||'.'||p.proname||'('||replace(oidvectortypes(p.proargtypes),', ',',')||')' as signature,p.prosrc
        from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'`;
      const expected = migration === migrations.at(-1) ? financeDirectExceptionExpectedDefinitions((await db.query(signatures)).rows) : null;
      await db.exec(read('supabase/migrations/' + migration));
      if (expected) {
        const installed = new Map((await db.query(signatures)).rows.map(row => [row.signature, row.prosrc]));
        for (const [signature, source] of Object.entries(expected)) assert.equal(installed.get(signature), source, 'The deployment runner must verify the exact installed Finance definitions.');
      }
    }
    await db.exec(read('tests/database/finance-direct-exception-release.sql'));
    const { rows } = await db.query('select (select count(*)::integer from public.profiles) profiles,(select count(*)::integer from public.finance_first_payments) receipts,(select count(*)::integer from public.finance_first_payment_exceptions) exceptions');
    assert.deepEqual(rows[0], { profiles: 0, receipts: 0, exceptions: 0 }, 'Synthetic Finance fixtures must roll back.');
  } finally { await db.close(); }
});
