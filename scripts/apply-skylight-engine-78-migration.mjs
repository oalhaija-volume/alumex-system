import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { parseEnv } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { errorMetadata, fingerprint, validateTarget } from './revise-contract-opening-schedules.mjs';
import { transactionBody } from './apply-project-archive-migration.mjs';
import { skylightEngineerArguments, verifySkylightEngineerLedger } from './apply-skylight-engineer-calculations-migration.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const version = '20261212010000', name = 'skylight_engine_78';
const reviewedFunctions = [
  { signature: 'public.save_skylight_calculation(uuid,uuid,integer,integer,jsonb,uuid)', proname: 'save_skylight_calculation',
    previousMd5: '467e881d33de4fb107389fbbe611f2f0', nextMd5: '65276e5ca7f86acd55509681b6564807' },
  { signature: 'public.complete_skylight_calculation(uuid,uuid,integer,integer,jsonb,uuid,numeric,text)', proname: 'complete_skylight_calculation',
    previousMd5: '9651a9dcd3d815ca62dc34da7569f675', nextMd5: 'cc5f1635701841c8d6ef906d7d207e4c' },
];
const signatures = reviewedFunctions.map(row => row.signature);
const protectedTables = ['projects', 'openings', 'sales_workflows', 'quotations', 'quotation_items', 'quotation_versions',
  'quotation_revisions', 'contracts', 'contract_document_revisions', 'documents', 'project_finance', 'operations_handoffs',
  'notifications', 'audit_events', 'skylight_calculations', 'skylight_calculation_versions'];
const rollback = new Error('Expected skylight engine 78 migration rehearsal rollback');
class MigrationError extends Error {}
const ensure = (condition, message) => { if (!condition) throw new MigrationError(message); };
const same = (actual, expected, message) => ensure(fingerprint(actual) === fingerprint(expected), message);
const plain = value => JSON.parse(JSON.stringify(value));
const md5 = value => createHash('md5').update(value).digest('hex');
function local(path) {
  const requested = resolve(root, path);
  ensure(requested.startsWith(root + sep), 'Migration files must remain inside this repository.');
  const actual = realpathSync(requested);
  ensure(actual.startsWith(root + sep), 'Migration files must remain inside this repository.');
  return actual;
}

export function skylightEngine78Definitions(source) {
  const baseline = source.slice(0, source.indexOf('-- engine-definition:'));
  const guards = [...baseline.matchAll(/\('([^']+)','([a-f0-9]{32})','([a-f0-9]{32})'\)/g)]
    .map(([, signature, previousMd5, nextMd5]) => ({ signature, previousMd5, nextMd5 }));
  same(guards, reviewedFunctions.map(({ signature, previousMd5, nextMd5 }) => ({ signature, previousMd5, nextMd5 })),
    'The SQL baseline guard differs from the two reviewed engine routines.');
  const definitions = [...source.matchAll(/-- engine-definition: (public\.([a-z_]+)\([^\n]*\)) ([a-f0-9]{32}) ([a-f0-9]{32})\n([\s\S]*?)\n-- end-engine-definition/g)]
    .map(([, signature, proname, previousMd5, nextMd5, definition]) => {
      const prosrc = definition.match(/(?:as \$\$|AS \$function\$)([\s\S]*?)(?:\$\$;|\$function\$;)/)?.[1];
      const reviewed = reviewedFunctions.find(row => row.signature === signature && row.proname === proname);
      ensure(reviewed && reviewed.previousMd5 === previousMd5 && reviewed.nextMd5 === nextMd5
        && prosrc && md5(prosrc) === nextMd5, 'A skylight engine definition differs from the reviewed source.');
      return { ...reviewed, definition, prosrc };
    });
  ensure(definitions.length === reviewedFunctions.length && new Set(definitions.map(row => row.signature)).size === reviewedFunctions.length,
    'Only the two reviewed skylight calculation routines may be replaced.');
  return definitions;
}

export function skylightEngine78Plan() {
  const path = `supabase/migrations/${version}_${name}.sql`, source = readFileSync(local(path), 'utf8');
  const definitions = skylightEngine78Definitions(source);
  return { version, name, path, source, definitions, body: transactionBody(source),
    sha256: createHash('sha256').update(source).digest('hex') };
}

export function expectedSkylightEngine78Functions(before, plan) {
  ensure(before.length === plan.definitions.length && new Set(before.map(row => row.signature)).size === plan.definitions.length,
    'The installed skylight calculation routine set differs.');
  return before.map(row => {
    const replacement = plan.definitions.find(value => value.signature === row.signature && value.proname === row.proname);
    ensure(replacement && [replacement.previousMd5, replacement.nextMd5].includes(row.body_md5)
      && typeof row.prosrc === 'string' && md5(row.prosrc) === row.body_md5,
    'An installed skylight calculation routine differs from its reviewed baseline.');
    return { ...row, prosrc: replacement.prosrc, body_md5: replacement.nextMd5 };
  });
}

export function verifySkylightEngine78ProtectedState(before, after) {
  for (const key of ['records', 'functions', 'schema', 'ledger']) {
    ensure(typeof before[key] === 'string' && /^[a-f0-9]{64}$/.test(before[key]), 'A protected-state fingerprint is missing.');
    same(after[key], before[key], `Existing database ${key} changed outside the reviewed engine routines.`);
  }
  return true;
}

async function targetFunctions(tx) {
  return plain(await tx`select requested.signature,p.proname,p.prosrc,md5(p.prosrc) as body_md5,
    md5((to_jsonb(p)-'prosrc')::text) as metadata_md5,p.prosecdef,p.proconfig,p.proacl::text as grants
    from unnest(${signatures}::text[]) requested(signature)
    join pg_proc p on p.oid=to_regprocedure(requested.signature) order by requested.signature`);
}

async function protectedState(tx) {
  const tables = await tx`select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relkind in ('r','p')
      and (c.relname=any(${protectedTables}::text[]) or c.relname ~ '^(finance_|contract_|quotation_)') order by c.relname`;
  ensure(tables.length && tables.every(row => /^[a-z_][a-z0-9_]*$/.test(row.relname)), 'Unexpected public table identifiers.');
  ensure(['projects', 'sales_workflows', 'skylight_calculations', 'skylight_calculation_versions', 'notifications']
    .every(name => tables.some(row => row.relname === name)), 'A protected skylight or project table is missing.');
  // Identifiers originate only from the checked catalog. The aggregate covers
  // existing calculations, versions, notifications, contracts and finance too.
  const records = await tx.unsafe(tables.map(({ relname }) => `select '${relname}' as name,count(*)::text as count,
    md5(coalesce(string_agg(md5(to_jsonb(t)::text),',' order by md5(to_jsonb(t)::text)),'')) as digest
    from public."${relname}" t`).join(' union all ') + ' order by name');
  const functions = await tx`select p.oid::text as identity,md5(to_jsonb(p)::text) as digest
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'
    and p.oid not in (select to_regprocedure(signature) from unnest(${signatures}::text[]) signature) order by p.oid`;
  const schema = await tx`select 'column' as kind,c.relname,a.attnum::text as identity,md5(to_jsonb(a)::text) as digest
    from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public'
    union all select 'trigger',c.relname,t.tgname,md5(to_jsonb(t)::text) from pg_trigger t
      join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public'
    union all select 'policy',c.relname,p.polname,md5(to_jsonb(p)::text) from pg_policy p
      join pg_class c on c.oid=p.polrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public'
    union all select 'constraint',c.relname,k.conname,md5(to_jsonb(k)::text) from pg_constraint k
      join pg_class c on c.oid=k.conrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public'
    union all select 'index',c.relname,c.oid::text,md5(pg_get_indexdef(c.oid)) from pg_class c
      join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('i','I')
    union all select 'relation',c.relname,c.oid::text,
      md5(jsonb_build_array(c.relkind,c.relowner,c.relacl,c.relrowsecurity,c.relforcerowsecurity)::text)
      from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public'
    order by kind,relname,identity`;
  const ledger = await tx`select version,name,md5(coalesce(statements::text,'')) as digest
    from supabase_migrations.schema_migrations where version<>${version} order by version`;
  return { records: fingerprint(plain(records)), functions: fingerprint(plain(functions)),
    schema: fingerprint(plain(schema)), ledger: fingerprint(plain(ledger)) };
}

async function preflight(tx, plan) {
  const prerequisites = signatures.concat(['public.require_skylight_calculation_write(uuid,uuid)',
    'public.require_pending_skylight(uuid,uuid,integer)', 'public.set_audit_actor(uuid)']);
  const required = await tx`select signature,to_regprocedure(signature) is not null as installed
    from unnest(${prerequisites}::text[]) signature`;
  ensure(required.length === prerequisites.length && required.every(row => row.installed), 'A skylight calculation prerequisite is missing.');
  const [ledger] = await tx`select name,statements from supabase_migrations.schema_migrations where version=${version}`;
  const applied = verifySkylightEngineerLedger(ledger, plan), targets = await targetFunctions(tx);
  const expected = expectedSkylightEngine78Functions(targets, plan);
  if (applied) same(targets, expected, 'The migration ledger and installed engine routines disagree.');
  const rights = await tx`select requested.signature,p.prosecdef,p.proconfig,
    has_function_privilege('anon',p.oid,'execute') as anon,
    has_function_privilege('authenticated',p.oid,'execute') as authenticated,
    has_function_privilege('service_role',p.oid,'execute') as service
    from unnest(${signatures}::text[]) requested(signature) join pg_proc p on p.oid=to_regprocedure(requested.signature)`;
  ensure(rights.length === 2 && rights.every(row => row.prosecdef && row.proconfig?.includes('search_path=public')
    && row.anon === false && row.authenticated === false && row.service === true), 'Existing engine routine privileges differ from the service-only boundary.');
  return { applied, prerequisiteCount: required.length, changedFunctions: targets.length };
}

export async function runSkylightEngine78Migration(args = process.argv.slice(2)) {
  const options = skylightEngineerArguments(args), plan = skylightEngine78Plan();
  ensure(process.cwd() === root, 'Run from the repository root.');
  ensure(!options.sha || options.sha === plan.sha256, 'The reviewed migration SHA changed.');
  const environment = fingerprint(process.env), environmentFile = readFileSync(local('.env.local'));
  const config = parseEnv(environmentFile.toString()); validateTarget(config);
  const { default: postgres } = await import(pathToFileURL(local('artifacts/sql-tools/node_modules/postgres/src/index.js')).href);
  const sql = postgres(config.DATABASE_URL, { ssl: 'require', max: 1, connect_timeout: 15, onnotice() {},
    connection: { application_name: `alumex-skylight-engine-78-${process.pid}` } });
  const directory = resolve(root, `artifacts/skylight-engine-78-migration-${Date.now()}-${randomUUID()}`);
  mkdirSync(directory, { mode: 0o700 });
  const save = (file, value) => writeFileSync(resolve(directory, file), JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  let committed = false, phase = 'inspection';
  try {
    if (options.inspect) {
      const inspection = await sql.begin('read only', async tx => {
        await tx`set local statement_timeout='30s'`; return preflight(tx, plan);
      });
      const report = { passed: true, mode: 'read-only-inspection', committed: false, migrationVersion: version,
        migrationSha256: plan.sha256, ...inspection, directory: directory.slice(root.length + 1) };
      save('report.json', report); return report;
    }
    async function execute(apply) {
      let result, previouslyApplied, beforeTargets;
      try {
        await sql.begin('isolation level repeatable read', async tx => {
          await tx`set local lock_timeout='5s'`; await tx`set local statement_timeout='60s'`;
          await tx`select pg_advisory_xact_lock(hashtextextended('alumex-migration-deployment',0))`;
          phase = apply ? 'apply-preflight' : 'rehearsal-preflight';
          const initial = await preflight(tx, plan); previouslyApplied = initial.applied;
          const before = await protectedState(tx); beforeTargets = await targetFunctions(tx);
          const expectedTargets = expectedSkylightEngine78Functions(beforeTargets, plan);
          save(`${apply ? 'apply' : 'rehearsal'}-before.json`, { fingerprints: before, targets: beforeTargets });
          phase = apply ? 'apply-definitions' : 'rehearsal-definitions';
          if (!initial.applied) await tx.unsafe(plan.body);
          same(await targetFunctions(tx), expectedTargets, 'Engine routines or permission metadata changed beyond the reviewed version support.');
          verifySkylightEngine78ProtectedState(before, await protectedState(tx));
          // Re-running the exact migration must keep both accepted versions and
          // every existing record, privilege and unrelated schema object exact.
          await tx.unsafe(plan.body);
          same(await targetFunctions(tx), expectedTargets, 'The engine migration is not idempotent.');
          verifySkylightEngine78ProtectedState(before, await protectedState(tx));
          if (!initial.applied) await tx`insert into supabase_migrations.schema_migrations(version,name,statements)
            values(${version},${name},array[${plan.body}]::text[])`;
          result = { ...initial, supportedEngineVersions: ['53', '78'], existingBusinessRecordsUnchanged: true,
            unrelatedSchemaAndFunctionsUnchanged: true, functionMetadataAndPrivilegesUnchanged: true, idempotenceVerified: true };
          save(`${apply ? 'apply' : 'rehearsal'}-verified.json`, result);
          if (!apply) throw rollback;
        });
      } catch (cause) { if (cause !== rollback) throw cause; }
      if (apply) committed = true;
      phase = apply ? 'apply-readback' : 'rollback-readback';
      await sql.begin('isolation level repeatable read read only', async tx => {
        await tx`set local statement_timeout='30s'`;
        const [ledger] = await tx`select name,statements from supabase_migrations.schema_migrations where version=${version}`;
        if (apply || previouslyApplied) ensure(verifySkylightEngineerLedger(ledger, plan), 'Migration ledger readback differs.');
        else ensure(!ledger, 'The rehearsal ledger did not roll back.');
        same(await targetFunctions(tx), apply ? expectedSkylightEngine78Functions(beforeTargets, plan) : beforeTargets,
          'Committed or rolled-back engine routine readback differs.');
      });
      return { ...result, committed: apply, rollbackVerified: !apply };
    }
    const rehearsal = await execute(false), applied = options.apply ? await execute(true) : undefined;
    const report = { passed: true, committed, migrationVersion: version, migrationSha256: plan.sha256,
      rehearsal, ...(applied ? { applied } : {}), environmentUnchanged: true, directory: directory.slice(root.length + 1) };
    save('report.json', report); return report;
  } catch (cause) {
    save('failure.json', { phase, committed, ...errorMetadata(cause),
      ...(cause instanceof MigrationError ? { message: cause.message } : {}) });
    throw new MigrationError(`Skylight engine 78 migration failed; see ${directory.slice(root.length + 1)}. No credentials or business records are printed.`);
  } finally {
    try {
      ensure(fingerprint(process.env) === environment && environmentFile.equals(readFileSync(local('.env.local'))), 'Environment configuration changed.');
    } finally { await sql.end({ timeout: 5 }); }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(await runSkylightEngine78Migration())); }
  catch (cause) { console.error(cause instanceof MigrationError ? cause.message : 'Skylight engine migration verification failed.'); process.exitCode = 1; }
}
