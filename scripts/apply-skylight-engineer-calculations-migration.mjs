import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { parseEnv } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { errorMetadata, fingerprint, validateTarget } from './revise-contract-opening-schedules.mjs';
import { transactionBody } from './apply-project-archive-migration.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const skylightEngineerVersion = '20261207010000';
export const skylightEngineerName = 'skylight_engineer_calculations';
const tables = ['skylight_calculations', 'skylight_calculation_versions'];
const functions = ['sync_pending_skylight_requests', 'notify_skylight_quotation_change', 'notify_skylight_engineer_assignment', 'require_skylight_calculation_write', 'require_pending_skylight', 'save_skylight_calculation', 'complete_skylight_calculation'];
const triggerNames = ['sales_workflows_sync_skylights', 'projects_sync_skylight_assignment'];
const prerequisites = ['public.activity_project_id(text,jsonb)', 'public.quotation_has_pending_skylights(jsonb)', 'public.set_audit_actor(uuid)', 'public.employee_can_access_project_row(uuid,text,uuid,uuid,text)', 'public.effective_project_branch(text,text,text)', 'public.sales_notification_recipients(uuid)', 'public.advance_sales_flow(uuid,text,integer,jsonb,uuid)'];
const rollback = new Error('Expected skylight engineer migration rehearsal rollback');
class MigrationError extends Error {}
const ensure = (condition, message) => { if (!condition) throw new MigrationError(message); };
const same = (actual, expected, message) => ensure(fingerprint(actual) === fingerprint(expected), message);
const plain = value => JSON.parse(JSON.stringify(value));
function local(path) { const file = realpathSync(resolve(root, path)); ensure(file.startsWith(root + sep), 'Migration files must remain inside this repository.'); return file; }

export function skylightEngineerArguments(args) {
  const options = { apply: false, inspect: false };
  for (const argument of args) {
    if (argument === '--apply') { ensure(!options.apply, 'Duplicate apply flag.'); options.apply = true; }
    else if (argument === '--inspect') { ensure(!options.inspect, 'Duplicate inspect flag.'); options.inspect = true; }
    else if (/^--sha=[a-f0-9]{64}$/.test(argument)) { ensure(!options.sha, 'Duplicate reviewed source hash.'); options.sha = argument.slice(6); }
    else throw new MigrationError('Use --inspect for read-only preflight, no arguments for rollback rehearsal, or --apply --sha=<reviewed SHA-256>.');
  }
  ensure(!options.apply || options.sha, 'Apply requires the reviewed migration SHA-256.');
  ensure(!(options.inspect && options.apply), 'Inspect cannot apply a migration.');
  return options;
}

export function skylightEngineerPlan() {
  const path = `supabase/migrations/${skylightEngineerVersion}_${skylightEngineerName}.sql`;
  const source = readFileSync(local(path), 'utf8');
  return { version: skylightEngineerVersion, name: skylightEngineerName, path, source, body: transactionBody(source), sha256: createHash('sha256').update(source).digest('hex') };
}

export function verifySkylightEngineerLedger(entry, plan) {
  ensure(!entry || entry.name === plan.name && entry.statements?.length === 1 && entry.statements[0] === plan.body, 'The migration ledger differs from the reviewed source.');
  return Boolean(entry);
}

async function preflight(tx, plan) {
  const required = plain(await tx`select signature,to_regprocedure(signature) is not null as installed from unnest(${prerequisites}::text[]) signature`);
  ensure(required.every(item => item.installed), 'An installed skylight, authorization or activity prerequisite is missing.');
  const [ledger] = plain(await tx`select name,statements from supabase_migrations.schema_migrations where version=${plan.version}`);
  const applied = verifySkylightEngineerLedger(ledger, plan);
  const installedTables = plain(await tx`select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname=any(${tables}::text[])`);
  const installedFunctions = plain(await tx`select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname=any(${functions}::text[])`);
  ensure(applied || installedTables.length === 0 && installedFunctions.length === 0, 'Unrecorded skylight migration objects already exist.');
  const [pending] = await tx`select count(*)::int as pending_quotations from public.sales_workflows where public.quotation_has_pending_skylights(quotation)`;
  return { applied, required, pendingQuotations: pending.pending_quotations };
}

async function protectedState(tx, version) {
  const existingTables = await tx`select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p') and not(c.relname=any(${[...tables, 'notifications', 'audit_events']}::text[])) order by c.relname`;
  ensure(existingTables.length > 0 && existingTables.every(row => /^[a-z_][a-z0-9_]*$/.test(row.relname)), 'Unexpected public table identifiers.');
  const records = await tx.unsafe(existingTables.map(({ relname }) => `select '${relname}' as name,count(*)::text as count,md5(coalesce(string_agg(md5(to_jsonb(t)::text),',' order by md5(to_jsonb(t)::text)),'')) as digest from public."${relname}" t`).join(' union all ') + ' order by name');
  const functionState = await tx`select p.oid::text,md5(to_jsonb(p)::text) as digest from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and not(p.proname=any(${[...functions, 'activity_project_id']}::text[])) order by p.oid`;
  const schema = await tx`select 'column' as kind,c.relname,a.attnum::text as identity,md5(to_jsonb(a)::text) as digest from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and not(c.relname=any(${tables}::text[]))
    and not exists(select 1 from pg_index i join pg_class t on t.oid=i.indrelid where i.indexrelid=c.oid and t.relname=any(${tables}::text[]))
    union all select 'trigger',c.relname,t.tgname,md5(to_jsonb(t)::text) from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and not(c.relname=any(${tables}::text[])) and not(t.tgname=any(${triggerNames}::text[])) and not exists(select 1 from pg_constraint k join pg_class r on r.oid=k.conrelid where k.oid=t.tgconstraint and r.relname=any(${tables}::text[]))
    union all select 'policy',c.relname,p.polname,md5(to_jsonb(p)::text) from pg_policy p join pg_class c on c.oid=p.polrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and not(c.relname=any(${tables}::text[])) order by kind,relname,identity`;
  const ledger = await tx`select version,name,md5(coalesce(statements::text,'')) as digest from supabase_migrations.schema_migrations where version<>${version} order by version`;
  const notifications = await tx`select id::text,md5(to_jsonb(n)::text) as digest,event_type,entity_type from public.notifications n order by id`;
  const audit = await tx`select id::text,md5(to_jsonb(a)::text) as digest from public.audit_events a order by id`;
  const [activity] = await tx`select pg_get_functiondef(p.oid) as definition,p.proacl::text as grants,p.prosecdef,p.proconfig from pg_proc p where p.oid='public.activity_project_id(text,jsonb)'::regprocedure`;
  return plain({ records, functions: functionState, schema, ledger, notifications, audit, activity });
}

export function verifySkylightEngineerProtectedState(before, after) {
  for (const key of ['records', 'functions', 'schema', 'ledger']) same(after[key], before[key], `Unrelated existing database ${key} changed.`);
  for (const key of ['notifications', 'audit']) {
    const ids = new Set(before[key].map(item => item.id));
    same(after[key].filter(item => ids.has(item.id)), before[key], `An existing ${key} record changed.`);
  }
  const previousIds = new Set(before.notifications.map(item => item.id));
  const added = after.notifications.filter(item => !previousIds.has(item.id));
  ensure(added.every(item => item.event_type === 'skylight_calculation_requested' && item.entity_type === 'skylight_calculation'), 'Migration created an unrelated notification.');
  const anchor = "when 'opening' then select project_id into target from public.openings where id=parent;";
  const mapping = "when 'skylight_calculation' then select project_id into target from public.skylight_calculations where id=parent;";
  const expected = before.activity.definition.includes(mapping) ? before.activity.definition : before.activity.definition.replace(anchor, anchor + '\n      ' + mapping);
  same(after.activity, { ...before.activity, definition: expected }, 'The project activity mapping changed beyond the reviewed skylight case.');
  return { newSkylightNotifications: added.length, existingBusinessRecordsUnchanged: true, unrelatedFunctionsSchemaAndLedgerUnchanged: true };
}

async function verifyInstalled(tx, plan) {
  const installed = plain(await tx`select p.proname,p.prosrc,p.prosecdef,p.proconfig,has_function_privilege('anon',p.oid,'execute') as anon,has_function_privilege('authenticated',p.oid,'execute') as authenticated,has_function_privilege('service_role',p.oid,'execute') as service_role from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname=any(${functions}::text[]) order by p.proname`);
  ensure(installed.length === functions.length, 'The expected skylight calculation functions are incomplete.');
  for (const row of installed) {
    const match = plan.source.match(new RegExp(`create function public\\.${row.proname}\\([\\s\\S]*?as \\$\\$([\\s\\S]*?)\\$\\$;`, 'i'));
    ensure(match && row.prosrc.trim() === match[1].trim(), 'An installed skylight function differs from the reviewed body.');
    ensure(row.prosecdef && row.proconfig?.some(value => value.replaceAll(' ', '') === 'search_path=public') && !row.anon && !row.authenticated, 'Skylight function access or search path is unsafe.');
    ensure(row.service_role === ['sync_pending_skylight_requests', 'save_skylight_calculation', 'complete_skylight_calculation'].includes(row.proname), 'Skylight helper privilege boundary differs from the reviewed source.');
  }
  const permissions = plain(await tx`select name,c.relrowsecurity,has_table_privilege('anon',c.oid,'select') as anon,has_table_privilege('authenticated',c.oid,'select') as authenticated,has_table_privilege('service_role',c.oid,'select') as service_read,has_table_privilege('service_role',c.oid,'insert,update,delete') as service_write from unnest(${tables}::text[]) name join pg_class c on c.oid=to_regclass('public.'||name)`);
  ensure(permissions.length === 2 && permissions.every(item => item.relrowsecurity && !item.anon && !item.authenticated && item.service_read && !item.service_write), 'Skylight calculation tables must be readable only by the server and writable only through approved RPCs.');
  const triggers = plain(await tx`select tgname from pg_trigger where not tgisinternal and tgname=any(${triggerNames}::text[]) order by tgname`);
  ensure(triggers.length === 2, 'Skylight assignment or quotation request trigger is missing.');
  const [counts] = await tx`select (select count(*)::int from public.skylight_calculations) as calculations,(select count(*)::int from public.skylight_calculations where status in ('pending','draft')) as pending,(select count(*)::int from public.skylight_calculation_versions) as versions`;
  return { functionCount: installed.length, tablePermissionsVerified: true, triggerCount: triggers.length, counts: plain(counts) };
}

export async function runSkylightEngineerMigration(args = process.argv.slice(2)) {
  const options = skylightEngineerArguments(args), plan = skylightEngineerPlan();
  ensure(process.cwd() === root, 'Run the migration from the repository root.');
  ensure(!options.sha || options.sha === plan.sha256, 'The migration changed after review.');
  const environment = JSON.stringify(process.env), environmentFile = readFileSync(local('.env.local'));
  const config = parseEnv(environmentFile.toString('utf8')); validateTarget(config);
  const { default: postgres } = await import(pathToFileURL(local('artifacts/sql-tools/node_modules/postgres/src/index.js')).href);
  const sql = postgres(config.DATABASE_URL, { ssl: 'require', max: 1, connect_timeout: 15, onnotice() {} });
  const directory = resolve(root, `artifacts/skylight-engineer-migration-${Date.now()}-${randomUUID()}`);
  mkdirSync(directory, { mode: 0o700 });
  const save = (name, value) => writeFileSync(resolve(directory, name), JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  let committed = false, phase = 'connect';
  try {
    if (options.inspect) {
      const report = await sql.begin('read only', async tx => { await tx`set local statement_timeout='30s'`; return preflight(tx, plan); });
      ensure(environment === JSON.stringify(process.env) && environmentFile.equals(readFileSync(local('.env.local'))), 'Environment configuration changed.');
      const result = { passed: true, mode: 'read-only-inspection', committed: false, migrationVersion: plan.version, migrationSha256: plan.sha256, ...report, directory: directory.slice(root.length + 1) };
      save('report.json', result); return result;
    }
    const execute = async apply => {
      let report, previouslyApplied;
      try {
        await sql.begin('isolation level repeatable read', async tx => {
          await tx`set local lock_timeout='10s'`; await tx`set local statement_timeout='120s'`;
          await tx`select pg_advisory_xact_lock(hashtextextended('alumex-migration-deployment',0))`;
          phase = apply ? 'apply-preflight' : 'rehearsal-preflight';
          const initial = await preflight(tx, plan); previouslyApplied = initial.applied;
          const before = await protectedState(tx, plan.version); save(`${apply ? 'apply' : 'rehearsal'}-before.json`, before);
          phase = apply ? 'apply-schema' : 'rehearsal-schema';
          if (!initial.applied) await tx.unsafe(plan.body);
          const installed = await verifyInstalled(tx, plan);
          const after = await protectedState(tx, plan.version);
          const guards = verifySkylightEngineerProtectedState(before, after);
          if (!initial.applied) await tx`insert into supabase_migrations.schema_migrations(version,name,statements) values(${plan.version},${plan.name},array[${plan.body}]::text[])`;
          report = { ...installed, ...guards, previouslyApplied: initial.applied, pendingQuotations: initial.pendingQuotations };
          save(`${apply ? 'apply' : 'rehearsal'}-after.json`, { installed, fingerprints: Object.fromEntries(Object.entries(after).map(([key, value]) => [key, fingerprint(value)])) });
          if (!apply) throw rollback;
        });
      } catch (error) { if (error !== rollback) throw error; }
      if (apply) committed = true;
      phase = apply ? 'committed-readback' : 'rollback-readback';
      const [ledger] = await sql`select name,statements from supabase_migrations.schema_migrations where version=${plan.version}`;
      ensure(apply || previouslyApplied ? verifySkylightEngineerLedger(ledger, plan) : !ledger, 'Migration ledger readback differs from the intended transaction.');
      if (apply || previouslyApplied) await verifyInstalled(sql, plan);
      else { const [row] = await sql`select to_regclass('public.skylight_calculations') is null and to_regclass('public.skylight_calculation_versions') is null as rolled_back`; ensure(row.rolled_back, 'Migration rehearsal objects did not roll back.'); }
      return { ...report, committed: apply, rollbackVerified: !apply };
    };
    const rehearsal = await execute(false);
    const applied = options.apply ? await execute(true) : undefined;
    ensure(environment === JSON.stringify(process.env) && environmentFile.equals(readFileSync(local('.env.local'))), 'Environment configuration changed.');
    const result = { passed: true, committed, migrationVersion: plan.version, migrationSha256: plan.sha256, rehearsal, ...(applied ? { applied } : {}), syntheticProductionFixtureExecuted: false, environmentUnchanged: true, directory: directory.slice(root.length + 1) };
    save('report.json', result); return result;
  } catch (error) {
    save('private-diagnostic.json', { code: error?.code, message: error?.message, where: error?.where, detail: error?.detail });
    const failure = { passed: false, committed, phase, error: error instanceof MigrationError ? error.message : 'Guarded database operation failed; no credentials or business records are printed.', ...errorMetadata(error), directory: directory.slice(root.length + 1) };
    save('failure.json', failure); throw new MigrationError(`${failure.error} Phase: ${phase}. Evidence: ${failure.directory}`);
  } finally { await sql.end({ timeout: 5 }); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(await runSkylightEngineerMigration())); }
  catch (error) { console.error(error instanceof MigrationError ? error.message : 'Migration failed; no credentials are printed.'); process.exitCode = 1; }
}
