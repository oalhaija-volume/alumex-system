import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { parseEnv } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fingerprint, validateTarget } from './revise-contract-opening-schedules.mjs';
import { transactionBody } from './apply-project-archive-migration.mjs';
import { skylightEngineerArguments, verifySkylightEngineerLedger } from './apply-skylight-engineer-calculations-migration.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const version = '20261207020000', name = 'project_engineer_skylight_dashboard';
const newFunctions = ['apply_skylight_engineer_routing', 'configure_skylight_engineer_routing'];
const changedFunctions = ['update_employee_profile', 'update_employee_profile_with_branch', 'require_project_employee_branch', 'notify_skylight_quotation_change'];
const prerequisites = ['public.update_employee_profile(uuid,uuid,timestamptz,text,text,text,boolean)', 'public.update_employee_profile_with_branch(uuid,uuid,timestamptz,text,text,text,boolean,text)', 'public.require_project_employee_branch()', 'public.notify_skylight_quotation_change()', 'public.sync_pending_skylight_requests(uuid)', 'public.quotation_has_pending_skylights(jsonb)', 'public.effective_project_branch(text,text,text)', 'public.set_audit_actor(uuid)'];
const rollback = new Error('Expected engineer dashboard migration rehearsal rollback');
const ensure = (value, message) => { if (!value) throw new Error(message); };
const same = (actual, expected, message) => ensure(fingerprint(actual) === fingerprint(expected), message);
const plain = value => JSON.parse(JSON.stringify(value));
function local(path) { const value = realpathSync(resolve(root, path)); ensure(value.startsWith(root + sep), 'Repository boundary mismatch.'); return value; }

export function projectEngineerDashboardPlan() {
  const path = `supabase/migrations/${version}_${name}.sql`, source = readFileSync(local(path), 'utf8');
  return { version, name, source, path, body: transactionBody(source), sha256: createHash('sha256').update(source).digest('hex') };
}

async function targetFunctions(tx) {
  return plain(await tx`select p.proname,pg_get_functiondef(p.oid) as definition,p.prosecdef,p.proconfig,p.proacl::text as grants
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname=any(${changedFunctions}::text[]) order by p.proname`);
}

export function expectedEngineerAccountChanges(before, source) {
  const central = source.match(/central_guard text:=\$exception\$([\s\S]*?)\$exception\$;/)?.[1];
  ensure(central, 'The reviewed assignment guard is missing.');
  return before.map(row => {
    let definition = row.definition;
    if (row.proname === 'update_employee_profile' && !definition.includes("'Project Manager','Project Engineer','Branch Manager'")) {
      definition = definition.replace("'Project Manager','Branch Manager'", "'Project Manager','Project Engineer','Branch Manager'");
    }
    if (row.proname === 'update_employee_profile_with_branch') {
      definition = definition.replace("p_role not in ('Admin','Sales Director','Company Owner','Finance Manager','CFO','Finance / Accountant','Finance') and p_branch is null",
        "p_role not in ('Admin','Sales Director','Company Owner','Project Engineer','Finance Manager','CFO','Finance / Accountant','Finance') and p_branch is null");
    }
    if (row.proname === 'require_project_employee_branch' && !definition.includes(central)) {
      definition = definition.replace('    if not public.employee_can_access_project_branch(employee_id,project_branch) then', central + '    if not public.employee_can_access_project_branch(employee_id,project_branch) then');
    }
    if (row.proname === 'notify_skylight_quotation_change' && !definition.includes('perform public.apply_skylight_engineer_routing(new.project_id);')) {
      definition = definition.replace('  perform public.sync_pending_skylight_requests(new.project_id);', '  perform public.apply_skylight_engineer_routing(new.project_id);\n  perform public.sync_pending_skylight_requests(new.project_id);');
    }
    return { ...row, definition };
  });
}

async function protectedState(tx) {
  const tables = await tx`select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p') and c.relname<>'skylight_engineer_routing' order by c.relname`;
  ensure(tables.length && tables.every(row => /^[a-z_][a-z0-9_]*$/.test(row.relname)), 'Unexpected public tables.');
  const records = await tx.unsafe(tables.map(({ relname }) => `select '${relname}' as name,count(*)::text as count,md5(coalesce(string_agg(md5(to_jsonb(t)::text),',' order by md5(to_jsonb(t)::text)),'')) as digest from public."${relname}" t`).join(' union all ') + ' order by name');
  const functions = await tx`select p.oid::text,md5(to_jsonb(p)::text) as digest from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and not(p.proname=any(${[...newFunctions, ...changedFunctions]}::text[])) order by p.oid`;
  const schema = await tx`select 'column' as kind,c.relname,a.attnum::text as identity,md5(to_jsonb(a)::text) as digest from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relname<>'skylight_engineer_routing' and not exists(select 1 from pg_index i join pg_class t on t.oid=i.indrelid where i.indexrelid=c.oid and t.relname='skylight_engineer_routing')
    union all select 'trigger',c.relname,t.tgname,md5(to_jsonb(t)::text) from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relname<>'skylight_engineer_routing' and not exists(select 1 from pg_constraint k join pg_class r on r.oid=k.conrelid where k.oid=t.tgconstraint and r.relname='skylight_engineer_routing')
    union all select 'policy',c.relname,p.polname,md5(to_jsonb(p)::text) from pg_policy p join pg_class c on c.oid=p.polrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname<>'skylight_engineer_routing' order by kind,relname,identity`;
  const ledger = await tx`select version,name,md5(coalesce(statements::text,'')) as digest from supabase_migrations.schema_migrations where version<>${version} order by version`;
  return { records: fingerprint(records), functions: fingerprint(functions), schema: fingerprint(schema), ledger: fingerprint(ledger) };
}

async function preflight(tx, plan) {
  const required = await tx`select signature,to_regprocedure(signature) is not null as installed from unnest(${prerequisites}::text[]) signature`;
  ensure(required.every(row => row.installed), 'An account, branch or skylight prerequisite is missing.');
  const [ledger] = await tx`select name,statements from supabase_migrations.schema_migrations where version=${version}`;
  const applied = verifySkylightEngineerLedger(ledger, plan);
  const [state] = await tx`select to_regclass('public.skylight_engineer_routing') is not null as routing_exists,
    to_regprocedure('public.configure_skylight_engineer_routing(text,uuid,uuid,timestamptz)') is not null as configure_exists,
    (select count(*)::int from public.profiles where role::text='Project Engineer' and is_active and status='Active') as active_engineers`;
  ensure(applied || !state.routing_exists && !state.configure_exists, 'Unrecorded routing objects already exist.');
  return { applied, activeEngineers: state.active_engineers, prerequisiteCount: required.length };
}

async function verifyInstalled(tx, plan) {
  const functions = await tx`select p.proname,p.prosrc,p.prosecdef,p.proconfig,has_function_privilege('anon',p.oid,'execute') as anon,
    has_function_privilege('authenticated',p.oid,'execute') as authenticated,has_function_privilege('service_role',p.oid,'execute') as service
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname=any(${newFunctions}::text[]) order by p.proname`;
  ensure(functions.length === 2, 'Engineer routing functions are missing.');
  for (const row of functions) {
    const body = plan.source.match(new RegExp(`create function public\\.${row.proname}\\([\\s\\S]*?as \\$\\$([\\s\\S]*?)\\$\\$;`, 'i'))?.[1];
    ensure(body && row.prosrc.trim() === body.trim() && row.prosecdef && row.proconfig?.some(value => value.replaceAll(' ', '') === 'search_path=public') && !row.anon && !row.authenticated && row.service, 'Engineer routing body, privileges or search path differ.');
  }
  const [table] = await tx`select c.relrowsecurity,has_table_privilege('anon',c.oid,'select') as anon,has_table_privilege('authenticated',c.oid,'select') as authenticated,
    has_table_privilege('service_role',c.oid,'select') as service_read,has_table_privilege('service_role',c.oid,'insert,update,delete') as service_write from pg_class c where c.oid='public.skylight_engineer_routing'::regclass`;
  ensure(table?.relrowsecurity && !table.anon && !table.authenticated && table.service_read && !table.service_write, 'Engineer routing table permissions differ.');
  return { functions: 2, permissionsVerified: true };
}

export async function runProjectEngineerDashboardMigration(args = process.argv.slice(2)) {
  const options = skylightEngineerArguments(args), plan = projectEngineerDashboardPlan();
  ensure(process.cwd() === root, 'Run from the repository root.'); ensure(!options.sha || options.sha === plan.sha256, 'The reviewed migration SHA changed.');
  const environment = JSON.stringify(process.env), environmentFile = readFileSync(local('.env.local')), config = parseEnv(environmentFile.toString()); validateTarget(config);
  const { default: postgres } = await import(pathToFileURL(local('artifacts/sql-tools/node_modules/postgres/src/index.js')).href);
  const sql = postgres(config.DATABASE_URL, { ssl: 'require', max: 1, connect_timeout: 15, onnotice() {} });
  const directory = resolve(root, `artifacts/project-engineer-dashboard-migration-${Date.now()}-${randomUUID()}`); mkdirSync(directory, { mode: 0o700 });
  const save = (name, data) => writeFileSync(resolve(directory, name), JSON.stringify(data, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  let committed = false;
  try {
    if (options.inspect) {
      const state = await sql.begin('read only', async tx => { await tx`set local statement_timeout='30s'`; return preflight(tx, plan); });
      const report = { passed: true, mode: 'read-only-inspection', committed: false, migrationVersion: version, migrationSha256: plan.sha256, ...state, directory: directory.slice(root.length + 1) }; save('report.json', report); return report;
    }
    async function execute(apply) {
      let result, priorApplied;
      try {
        await sql.begin('isolation level repeatable read', async tx => {
          await tx`set local lock_timeout='10s'`; await tx`set local statement_timeout='120s'`;
          await tx`select pg_advisory_xact_lock(hashtextextended('alumex-migration-deployment',0))`;
          const initial = await preflight(tx, plan); priorApplied = initial.applied;
          const before = await protectedState(tx), targets = await targetFunctions(tx); save(`${apply ? 'apply' : 'rehearsal'}-before.json`, { fingerprints: before, targets });
          if (!initial.applied) await tx.unsafe(plan.body);
          const installed = await verifyInstalled(tx, plan);
          same(await protectedState(tx), before, 'Existing business records, notifications, schema or unrelated functions changed.');
          same(await targetFunctions(tx), expectedEngineerAccountChanges(targets, plan.source), 'Account or branch protections changed beyond the reviewed engineer exceptions.');
          if (!initial.applied) await tx`insert into supabase_migrations.schema_migrations(version,name,statements) values(${version},${name},array[${plan.body}]::text[])`;
          result = { ...initial, ...installed, existingBusinessRecordsUnchanged: true, unrelatedSchemaAndFunctionsUnchanged: true, reviewedAccountAndAssignmentChangesOnly: true };
          save(`${apply ? 'apply' : 'rehearsal'}-after.json`, result);
          if (!apply) throw rollback;
        });
      } catch (cause) { if (cause !== rollback) throw cause; }
      if (apply) committed = true;
      const [ledger] = await sql`select name,statements from supabase_migrations.schema_migrations where version=${version}`;
      if (apply || priorApplied) ensure(verifySkylightEngineerLedger(ledger, plan), 'Migration ledger readback differs.');
      else { ensure(!ledger, 'Rehearsal ledger did not roll back.'); const [state] = await sql`select to_regclass('public.skylight_engineer_routing') is null as absent`; ensure(state.absent, 'Rehearsal routing table did not roll back.'); }
      return { ...result, committed: apply, rollbackVerified: !apply };
    }
    const rehearsal = await execute(false), applied = options.apply ? await execute(true) : undefined;
    ensure(environment === JSON.stringify(process.env) && environmentFile.equals(readFileSync(local('.env.local'))), 'Environment configuration changed.');
    const report = { passed: true, committed, migrationVersion: version, migrationSha256: plan.sha256, rehearsal, ...(applied ? { applied } : {}), environmentUnchanged: true, directory: directory.slice(root.length + 1) }; save('report.json', report); return report;
  } catch (cause) {
    save('private-diagnostic.json', { message: cause?.message, code: cause?.code, where: cause?.where, detail: cause?.detail });
    throw new Error(`Engineer dashboard migration failed; see ${directory.slice(root.length + 1)}. No credentials or business records are printed.`);
  } finally { await sql.end({ timeout: 5 }); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(await runProjectEngineerDashboardMigration())); }
  catch (cause) { console.error(cause.message); process.exitCode = 1; }
}
