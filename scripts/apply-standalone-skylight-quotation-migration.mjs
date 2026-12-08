import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { parseEnv } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fingerprint, validateTarget } from './revise-contract-opening-schedules.mjs';
import { transactionBody } from './apply-project-archive-migration.mjs';
import { skylightEngineerArguments, verifySkylightEngineerLedger } from './apply-skylight-engineer-calculations-migration.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const version = '20261208010000', name = 'standalone_skylight_quotations';
const allowedFunctions = ['complete_skylight_calculation', 'sync_pending_skylight_requests', 'advance_sales_flow',
  'sign_contract_document_revision', 'require_pending_skylight', 'contract_scope_addition_valid'];
const rollback = new Error('Expected standalone skylight migration rehearsal rollback');
const fixtureRollback = new Error('Expected independent skylight fixture rollback');
class MigrationError extends Error {}
const ensure = (value, message) => { if (!value) throw new MigrationError(message); };
const same = (actual, expected, message) => ensure(fingerprint(actual) === fingerprint(expected), message);
const plain = value => JSON.parse(JSON.stringify(value));
const md5 = value => createHash('md5').update(value).digest('hex');
function local(path) {
  const requested = resolve(root, path);
  ensure(requested.startsWith(root + sep), 'Migration files must remain inside the repository.');
  const actual = realpathSync(requested);
  ensure(actual.startsWith(root + sep), 'Migration files must remain inside the repository.');
  return actual;
}

export function standaloneSkylightDefinitions(source) {
  const definitions = [...source.matchAll(/-- independent-definition: (public\.([a-z_]+)\([^\n]*\)) ([a-f0-9]{32}) ([a-f0-9]{32})\n([\s\S]*?)\n-- end-independent-definition/g)]
    .map(([, signature, proname, previousMd5, nextMd5, definition]) => {
      const prosrc = definition.match(/AS \$function\$([\s\S]*?)\$function\$;/)?.[1];
      ensure(prosrc && md5(prosrc) === nextMd5, 'A reviewed standalone function body differs from its pinned digest.');
      return { signature, proname, previousMd5, nextMd5, definition, prosrc };
    });
  ensure(definitions.length === allowedFunctions.length
    && new Set(definitions.map(row => row.proname)).size === definitions.length
    && definitions.every(row => allowedFunctions.includes(row.proname))
    && ['complete_skylight_calculation', 'sync_pending_skylight_requests'].every(name => definitions.some(row => row.proname === name)),
  'The standalone skylight function allowlist differs from the reviewed scope.');
  return definitions;
}

export function standaloneSkylightPlan() {
  const path = `supabase/migrations/${version}_${name}.sql`, source = readFileSync(local(path), 'utf8');
  const body = transactionBody(source), definitions = standaloneSkylightDefinitions(source);
  const start = body.indexOf('-- independent-definition:'), endMarker = '-- end-independent-definition';
  const end = body.lastIndexOf(endMarker) + endMarker.length;
  ensure(start > 0 && end > start, 'The migration statement boundaries differ.');
  return { version, name, path, source, body,
    sha256: createHash('sha256').update(source).digest('hex'), definitions,
    statements: [body.slice(0, start), ...definitions.map(row => row.definition), body.slice(end)] };
}

export function expectedStandaloneSkylightFunctions(before, plan) {
  ensure(before.length === plan.definitions.length, 'The installed function count differs.');
  return before.map(row => {
    const replacement = plan.definitions.find(value => value.proname === row.proname);
    ensure(replacement && [replacement.previousMd5, replacement.nextMd5].includes(row.body_md5), 'An installed standalone skylight function differs from its reviewed baseline.');
    if (row.prosrc !== undefined) ensure(md5(row.prosrc) === row.body_md5, 'An installed function body fingerprint differs.');
    return { ...row, body_md5: replacement.nextMd5, ...(row.prosrc === undefined ? {} : { prosrc: replacement.prosrc }) };
  });
}

async function targetFunctions(tx, plan) {
  return plain(await tx`select p.proname,md5(p.prosrc) as body_md5,md5((to_jsonb(p)-'prosrc')::text) as metadata_md5
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname=any(${plan.definitions.map(row => row.proname)}::text[]) order by p.proname`);
}

async function protectedState(tx, plan) {
  const tables = await tx`select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relkind in ('r','p') order by c.relname`;
  ensure(tables.length && tables.every(row => /^[a-z_][a-z0-9_]*$/.test(row.relname)), 'Unexpected public table identifiers.');
  const records = tables.map(({ relname }) => `select '${relname}' as name,count(*)::text as count,
    md5(coalesce(string_agg(md5(to_jsonb(t)::text),',' order by md5(to_jsonb(t)::text)),'')) as digest from public."${relname}" t`).join(' union all ');
  const functionNames = plan.definitions.map(row => `'${row.proname}'`).join(',');
  const [state] = await tx.unsafe(`/* alumex standalone protected-state fingerprints */
    with records as (${records}), functions as (
      select p.oid::text as identity,md5(to_jsonb(p)::text) as digest from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='public' and p.proname not in (${functionNames})
    ), schema_rows as (select 'column' as kind,c.relname,a.attnum::text as identity,md5(to_jsonb(a)::text) as digest
      from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public'
    union all select 'trigger',c.relname,t.tgname,md5(to_jsonb(t)::text) from pg_trigger t join pg_class c on c.oid=t.tgrelid
      join pg_namespace n on n.oid=c.relnamespace where n.nspname='public'
    union all select 'policy',c.relname,p.polname,md5(to_jsonb(p)::text) from pg_policy p join pg_class c on c.oid=p.polrelid
      join pg_namespace n on n.oid=c.relnamespace where n.nspname='public'
    union all select 'constraint',c.relname,k.conname,md5(to_jsonb(k)::text) from pg_constraint k join pg_class c on c.oid=k.conrelid
      join pg_namespace n on n.oid=c.relnamespace where n.nspname='public'
    ), ledger as (select version,name,md5(coalesce(statements::text,'')) as digest
      from supabase_migrations.schema_migrations where version<>'${plan.version}')
    select (select md5(coalesce(string_agg(name||':'||count||':'||digest,',' order by name),'')) from records) as records,
      (select md5(coalesce(string_agg(identity||':'||digest,',' order by identity),'')) from functions) as functions,
      (select md5(coalesce(string_agg(kind||':'||relname||':'||identity||':'||digest,',' order by kind,relname,identity),'')) from schema_rows) as schema,
      (select md5(coalesce(string_agg(version||':'||name||':'||digest,',' order by version),'')) from ledger) as ledger`);
  return plain(state);
}

async function preflight(tx, plan) {
  const prerequisites = plan.definitions.map(row => row.signature).concat(['public.require_skylight_calculation_write(uuid,uuid)',
    'public.require_pending_skylight(uuid,uuid,integer)', 'public.set_audit_actor(uuid)']);
  const required = await tx`select signature,to_regprocedure(signature) is not null as installed from unnest(${prerequisites}::text[]) signature`;
  ensure(required.every(row => row.installed), 'An installed skylight, signing, or authorization prerequisite is missing.');
  const [ledger] = await tx`select name,statements from supabase_migrations.schema_migrations where version=${plan.version}`;
  const applied = verifySkylightEngineerLedger(ledger, plan);
  const targets = await targetFunctions(tx, plan);
  expectedStandaloneSkylightFunctions(targets, plan);
  const rights = await tx`select p.proname,p.prosecdef,p.proconfig,
    has_function_privilege('anon',p.oid,'execute') as anon,has_function_privilege('authenticated',p.oid,'execute') as authenticated,
    has_function_privilege('service_role',p.oid,'execute') as service
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'
      and p.proname=any(${plan.definitions.map(row => row.proname)}::text[])`;
  ensure(rights.length === plan.definitions.length && rights.every(row => row.prosecdef === (row.proname !== 'contract_scope_addition_valid')
    && row.proconfig?.some(value => value.replaceAll(' ', '') === 'search_path=public') && !row.anon && !row.authenticated
    && (['require_pending_skylight', 'contract_scope_addition_valid'].includes(row.proname) ? !row.service : row.service)), 'The reviewed service-only function permission boundary differs.');
  return { applied, changedFunctions: targets.length, prerequisiteCount: required.length, functionPrivilegesVerified: true };
}

export async function runStandaloneSkylightMigration(args = process.argv.slice(2)) {
  const runFixture = args.includes('--fixture');
  ensure(args.filter(arg => arg === '--fixture').length <= 1, 'Duplicate fixture flag.');
  const options = skylightEngineerArguments(args.filter(arg => arg !== '--fixture')), plan = standaloneSkylightPlan();
  ensure(!(options.inspect && runFixture), 'Read-only inspection cannot execute a fixture.');
  ensure(process.cwd() === root, 'Run this migration only from the repository root.');
  ensure(!options.sha || options.sha === plan.sha256, 'The migration changed after review.');
  const environment = JSON.stringify(process.env), environmentFile = readFileSync(local('.env.local'));
  const config = parseEnv(environmentFile.toString('utf8')); validateTarget(config);
  const { default: postgres } = await import(pathToFileURL(local('artifacts/sql-tools/node_modules/postgres/src/index.js')).href);
  const applicationName = `alumex-standalone-${Date.now()}-${randomUUID().slice(0, 8)}`;
  const sql = postgres(config.DATABASE_URL, { ssl: 'require', max: 1, connect_timeout: 45,
    prepare: false, max_pipeline: 1, connection: { application_name: applicationName }, onnotice() {} });
  const directory = resolve(root, `artifacts/standalone-skylight-migration-${Date.now()}-${randomUUID()}`); mkdirSync(directory, { mode: 0o700 });
  const save = (file, value) => writeFileSync(resolve(directory, file), JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  save('process.json', { nodePid: process.pid, applicationName, startedAt: new Date().toISOString() });
  let committed = false, phase = 'connect';
  try {
    if (options.inspect) {
      const inspection = await sql.begin('read only', async tx => { await tx`set local statement_timeout='30s'`; return preflight(tx, plan); });
      const result = { passed: true, mode: 'read-only-inspection', committed: false, migrationVersion: plan.version,
        migrationSha256: plan.sha256, ...inspection, directory: directory.slice(root.length + 1) }; save('report.json', result); return result;
    }
    async function execute(apply) {
      let verification, before, targets, previouslyApplied;
      try {
        await sql.begin('isolation level repeatable read', async tx => {
          await tx`set local lock_timeout='10s'`; await tx`set local statement_timeout='120s'`;
          await tx`set local idle_in_transaction_session_timeout='60s'`;
          await tx`select set_config('application_name',${applicationName},true)`;
          const [backend] = await tx`select pg_backend_pid() as pid,current_setting('application_name') as application_name`;
          save(`${apply ? 'apply' : 'rehearsal'}-session.json`, { backend, startedAt: new Date().toISOString() });
          await tx`select pg_advisory_xact_lock(hashtextextended('alumex-migration-deployment',0))`;
          phase = apply ? 'apply-preflight' : 'rehearsal-preflight';
          const initial = await preflight(tx, plan); previouslyApplied = initial.applied;
          before = await protectedState(tx, plan); targets = await targetFunctions(tx, plan);
          save(`${apply ? 'apply' : 'rehearsal'}-before.json`, { backend, protectedState: before, functions: targets });
          phase = apply ? 'apply-definitions' : 'rehearsal-definitions';
          async function executeStatements(pass) {
            for (const [index, statement] of plan.statements.entries()) {
              phase = `${apply ? 'apply' : 'rehearsal'}-${pass}-statement-${index}`;
              writeFileSync(resolve(directory, 'progress.json'), JSON.stringify({ phase, backend, at: new Date().toISOString() }), { mode: 0o600 });
              await tx.unsafe(statement);
            }
          }
          if (!initial.applied) await executeStatements('definitions');
          same(await targetFunctions(tx, plan), expectedStandaloneSkylightFunctions(targets, plan), 'A function or its metadata differs from the reviewed replacement.');
          await executeStatements('idempotence');
          same(await targetFunctions(tx, plan), expectedStandaloneSkylightFunctions(targets, plan), 'The migration is not idempotent.');
          same(await protectedState(tx, plan), before, 'Existing business records, schema or unrelated functions changed.');
          if (runFixture && !apply) {
            phase = 'rollback-fixture';
            const fixture = transactionBody(readFileSync(local('tests/database/standalone-skylight-quotations.sql'), 'utf8'), 'rollback');
            try { await tx.savepoint(async test => { await test.unsafe(fixture); throw fixtureRollback; }); }
            catch (cause) { if (cause !== fixtureRollback) throw cause; }
          }
          if (!initial.applied) await tx`insert into supabase_migrations.schema_migrations(version,name,statements)
            values(${plan.version},${plan.name},array[${plan.body}]::text[])`;
          verification = { ...initial, existingBusinessRecordsUnchanged: true, unrelatedSchemaAndFunctionsUnchanged: true,
            functionMetadataAndPrivilegesUnchanged: true, idempotenceVerified: true, fixturePassed: runFixture && !apply };
          save(`${apply ? 'apply' : 'rehearsal'}-verified.json`, verification);
          if (!apply) throw rollback;
        });
      } catch (cause) { if (cause !== rollback) throw cause; }
      if (apply) committed = true;
      const [ledger] = await sql`select name,statements from supabase_migrations.schema_migrations where version=${plan.version}`;
      if (apply || previouslyApplied) ensure(verifySkylightEngineerLedger(ledger, plan), 'Migration ledger readback differs.');
      else ensure(!ledger, 'The rehearsal ledger did not roll back.');
      if (!apply) {
        same(await sql.begin('read only', tx => targetFunctions(tx, plan)), targets, 'Rehearsal functions did not roll back.');
      } else {
        same(await sql.begin('read only', tx => targetFunctions(tx, plan)), expectedStandaloneSkylightFunctions(targets, plan), 'Committed function readback differs.');
      }
      return { ...verification, committed: apply, rollbackVerified: !apply };
    }
    const rehearsal = await execute(false);
    const orphanSessions = await sql`select pid,application_name,state,xact_start::text as xact_start from pg_stat_activity
      where datname=current_database() and pid<>pg_backend_pid() and application_name like 'alumex-standalone-%'
      and xact_start is not null and state like 'idle in transaction%'`;
    ensure(orphanSessions.length === 0, 'An identified orphan rehearsal session must close before application.');
    const applied = options.apply ? await execute(true) : undefined;
    const result = { passed: true, committed, migrationVersion: plan.version, migrationSha256: plan.sha256,
      rehearsal, ...(applied ? { applied } : {}), noOrphanRehearsalSessions: true,
      environmentUnchanged: true, directory: directory.slice(root.length + 1) };
    save('report.json', result); return result;
  } catch (cause) {
    save('private-diagnostic.json', { phase, message: cause?.message, code: cause?.code, where: cause?.where, detail: cause?.detail,
      position: cause?.position, internal_position: cause?.internal_position, internal_query: cause?.internal_query });
    throw new MigrationError(`Standalone skylight migration failed; see ${directory.slice(root.length + 1)}. No credentials or business records are printed.`);
  } finally {
    ensure(environment === JSON.stringify(process.env) && environmentFile.equals(readFileSync(local('.env.local'))), 'Environment configuration changed.');
    await sql.end({ timeout: 5 });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(await runStandaloneSkylightMigration())); }
  catch (cause) { console.error(cause instanceof MigrationError ? cause.message : 'Migration verification failed.'); process.exitCode = 1; }
}
