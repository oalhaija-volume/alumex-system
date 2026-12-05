import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { parseEnv } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { migrationArguments, transactionBody } from './apply-project-archive-migration.mjs';
import { errorMetadata, fingerprint, validateTarget } from './revise-contract-opening-schedules.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const version = '20261205060000', name = 'quotation_flexible_prices';
const existingSignatures = ['public.quotation_price_access_shape(jsonb)', 'public.require_quotation_action_access(uuid,uuid,text,jsonb)'];
const newSignatures = ['public.quotation_price_access_charges(jsonb)', 'public.quotation_flexible_prices_ready()'];
const signatures = [...existingSignatures, ...newSignatures];
const rollback = new Error('Intentional flexible pricing migration rehearsal rollback');
const fixtureRollback = new Error('Intentional flexible pricing fixture rollback');
const sha256 = value => createHash('sha256').update(value).digest('hex');
class MigrationError extends Error {}
function ensure(value, message) { if (!value) throw new MigrationError(message); }
function localFile(path) {
  const file = realpathSync(resolve(root, path));
  ensure(file.startsWith(root + sep), 'Flexible pricing migration inputs must remain in this repository.');
  return file;
}

const progressPhases = new Set([
  'transaction_begin', 'set_transaction_timeouts', 'acquire_migration_lock', 'acquire_business_table_locks',
  'baseline_business', 'baseline_schema', 'baseline_permissions', 'baseline_definitions', 'backup_functions',
  'inspect_ledger', 'install_reviewed_migration', 'verify_pricing_guards', 'fixture_savepoint_begin',
  'fixture_sql_begin', 'fixture_sql_complete', 'fixture_constraints_begin', 'fixture_constraints_complete',
  'fixture_rollback_begin', 'fixture_rollback_complete', 'verify_unchanged_business', 'verify_unchanged_schema',
  'verify_existing_permissions', 'outer_rollback_begin', 'transaction_complete', 'transaction_readback',
  'transaction_readback_complete', 'environment_verified', 'complete',
  'verify_readiness_begin', 'verify_readiness_complete', 'verify_definitions_begin', 'verify_definitions_complete',
  'verify_shape_privileges_begin', 'verify_shape_privileges_complete',
  'verify_access_privileges_begin', 'verify_access_privileges_complete',
  'verify_charges_privileges_begin', 'verify_charges_privileges_complete',
  'verify_readiness_privileges_begin', 'verify_readiness_privileges_complete',
]);
export function quotationFlexiblePricesProgressEvent(phase) {
  ensure(progressPhases.has(phase), 'Unexpected flexible pricing migration progress phase.');
  return { phase, at: new Date().toISOString() };
}

export function quotationFlexiblePricesFailureDiagnostics(error) {
  const diagnostics = {};
  // Only exact repository SQL literals may be disclosed. Database error details,
  // SQL statements, parameters, and messages containing dynamic data stay private.
  if (typeof error?.message === 'string' && error.message.length <= 300) {
    try {
      const sqlFiles = [localFile('tests/database/quotation-flexible-prices.sql')];
      const directories = [localFile('supabase')];
      while (directories.length) {
        const directory = directories.pop();
        for (const entry of readdirSync(directory, { withFileTypes: true })) {
          if (entry.isDirectory()) directories.push(localFile(resolve(directory, entry.name)));
          else if (entry.isFile() && entry.name.endsWith('.sql')) sqlFiles.push(localFile(resolve(directory, entry.name)));
        }
      }
      const knownLiteral = sqlFiles.some(file => [...readFileSync(file, 'utf8').matchAll(/'((?:''|[^'])*)'/g)]
        .some(match => match[1].replaceAll("''", "'") === error.message));
      if (knownLiteral) diagnostics.schemaMessage = error.message;
    } catch { /* Diagnostics must never mask the original database failure. */ }
  }
  if (typeof error?.where === 'string') {
    const pattern = /^(?:PL\/pgSQL|SQL) function (?:(?:"([A-Za-z_][A-Za-z_0-9.]{0,127})")|([A-Za-z_][A-Za-z_0-9.]{0,127}))(?:\([A-Za-z_0-9., \[\]"]*\))? line ([1-9][0-9]{0,6}) at [A-Za-z ]+$/gm;
    const locations = [...error.where.matchAll(pattern)].slice(0, 30)
      .map(match => ({ function: match[1] ?? match[2], line: Number(match[3]) }));
    if (locations.length) diagnostics.functionLocations = locations;
  }
  return diagnostics;
}

const previousLoop = `  for charge,previous_charge in
    select candidate.entry->'system',previous.entry->'system'
      from jsonb_array_elements(p_payload->'lines') with ordinality candidate(entry,ordinal)
      join jsonb_array_elements(flow.quotation->'lines') with ordinality previous(entry,ordinal) using(ordinal)
    union all
    select candidate.entry,previous.entry
      from jsonb_array_elements(coalesce(p_payload->'additionalItems','[]'::jsonb)) with ordinality candidate(entry,ordinal)
      join jsonb_array_elements(coalesce(flow.quotation->'additionalItems','[]'::jsonb)) with ordinality previous(entry,ordinal) using(ordinal)
  loop`;
const replacementLoop = `  for charge,previous_charge in
    select candidate.charge,previous.charge
      from public.quotation_price_access_charges(p_payload) candidate
      join public.quotation_price_access_charges(flow.quotation) previous using(charge_path)
  loop`;
const previousRounding = "charge_total is distinct from round((charge->>'rate')::numeric*(charge->>'quantity')::numeric)";
const replacementRounding = "charge_total is distinct from greatest(1,round((charge->>'rate')::numeric*(charge->>'quantity')::numeric))";
const count = (source, value) => source.split(value).length - 1;

/** Preserve the complete installed validator, replacing only reviewed anchors. */
export function quotationFlexiblePricesAccessSource(source) {
  ensure(typeof source === 'string', 'The shared quotation access validator is missing.');
  for (const guard of [
    "coalesce(auth.role(),'')<>'service_role'",
    "auth.role() is distinct from 'authenticated' or p_actor is distinct from auth.uid()",
    'perform 1 from public.profiles where id=p_actor for share;',
    'perform public.require_indoor_project_branch(p_project,p_actor);',
    'public.employee_has_quotation_price_access(p_project,p_actor)',
    "where project_id=p_project and employee_id=p_actor and revoked_at is null for share;",
    'public.quotation_price_access_shape(p_payload)',
    'Signed contracts cannot be changed.',
    "if charge->'pricePending'='true'::jsonb then continue; end if;",
    'perform public.quotation_has_pending_skylights(p_payload);',
  ]) ensure(source.includes(guard), 'A required shared quotation access guard differs from review.');
  if (count(source, replacementLoop) === 1 && count(source, replacementRounding) === 1) return source;
  ensure(count(source, previousLoop) === 1 && count(source, previousRounding) === 1
    && !source.includes(replacementLoop) && !source.includes(replacementRounding),
  'The installed shared quotation validator differs from the reviewed predecessor.');
  return source.replace(previousLoop, replacementLoop).replace(previousRounding, replacementRounding);
}

export const quotationFlexiblePricesMigrationArguments = migrationArguments;
export function quotationFlexiblePricesLedgerState(ledger, plan) {
  if (!ledger) return 'fresh';
  ensure(ledger.name === plan.name && ledger.statements?.length === 1 && ledger.statements[0] === plan.body,
    'The recorded flexible pricing migration differs from the reviewed SQL.');
  return 'existing';
}
export function quotationFlexiblePricesMigrationPlan() {
  const path = `supabase/migrations/${version}_${name}.sql`;
  const source = readFileSync(localFile(path), 'utf8');
  const fixturePath = 'tests/database/quotation-flexible-prices.sql';
  const fixture = readFileSync(localFile(fixturePath), 'utf8');
  const bodies = {};
  for (const functionName of ['quotation_price_access_shape', 'quotation_price_access_charges', 'quotation_flexible_prices_ready']) {
    const match = source.match(new RegExp(`create or replace function public\\.${functionName}\\([^;]*?as \\$\\$([\\s\\S]*?)\\$\\$;`));
    ensure(match, 'A reviewed flexible pricing function definition is missing.');
    bodies[functionName] = match[1];
  }
  return { version, name, path, sha256: sha256(source), body: transactionBody(source), bodies,
    fixturePath, fixtureSha256: sha256(fixture), fixtureBody: transactionBody(fixture, 'rollback') };
}

async function businessState(sql, tables) {
  if (!tables) tables = [...await sql`select n.nspname as schema,c.relname as relation from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where c.relkind in ('r','p') and (n.nspname='public' or n.nspname='auth' and c.relname='users'
      or n.nspname='storage' and c.relname in ('objects','buckets')) order by n.nspname,c.relname`];
  ensure(tables.length && tables.every(row => /^[a-zA-Z_][a-zA-Z_0-9]*$/.test(row.schema) && /^[a-zA-Z_][a-zA-Z_0-9]*$/.test(row.relation)), 'Unexpected database inventory.');
  const rows = await sql.unsafe(tables.map(row => `select '${row.schema}.${row.relation}' as relation,count(*)::text as count,
    md5(coalesce(string_agg(md5(to_jsonb(t)::text),',' order by md5(to_jsonb(t)::text)),'')) as digest
    from "${row.schema}"."${row.relation}" t`).join(' union all ') + ' order by relation');
  return { tables, rows: [...rows] };
}
async function unrelatedSchema(sql) {
  return [...await sql`select 'function' as kind,md5(to_jsonb(p)::text) as definition from pg_proc p where pronamespace='public'::regnamespace
    and not exists(select 1 from unnest(${signatures}::text[]) as reviewed(signature) where p.oid=to_regprocedure(reviewed.signature))
    union all select 'policy',md5(to_jsonb(p)::text) from pg_policy p join pg_class c on c.oid=p.polrelid
      join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','storage')
    union all select 'trigger',md5(to_jsonb(t)::text) from pg_trigger t join pg_class c on c.oid=t.tgrelid
      join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','storage') and not t.tgisinternal
    union all select 'constraint',md5(to_jsonb(p)::text) from pg_constraint p join pg_class c on c.oid=p.conrelid
      join pg_namespace n on n.oid=c.relnamespace where n.nspname='public'
    union all select 'ledger',md5(to_jsonb(m)::text) from supabase_migrations.schema_migrations m where version<>${version}
    order by kind,definition`];
}
async function permissions(sql) {
  return [...await sql`select reviewed.signature,p.oid::text,p.proname,p.proacl::text,p.proowner::text,p.prosecdef,p.proconfig,
    p.prorettype::text,p.proargtypes::text,p.proallargtypes::text,p.proargmodes::text,p.proargnames::text,p.provolatile,p.proisstrict,p.proleakproof,p.proparallel
    from unnest(${existingSignatures}::text[]) reviewed(signature) join pg_proc p on p.oid=to_regprocedure(reviewed.signature)
    order by reviewed.signature`];
}
async function definitions(sql) {
  return [...await sql`select reviewed.signature,p.proname,p.prosrc,pg_get_functiondef(p.oid) as definition
    from unnest(${signatures}::text[]) reviewed(signature) join pg_proc p on p.oid=to_regprocedure(reviewed.signature)
    order by reviewed.signature`];
}
async function verify(sql, plan, expectedAccessSource, progress) {
  progress('verify_readiness_begin');
  const [ready] = await sql`select public.quotation_flexible_prices_ready() as ready`;
  progress('verify_readiness_complete');
  ensure(ready?.ready, 'Flexible quotation pricing safeguards are incomplete.');
  progress('verify_definitions_begin');
  const installed = await definitions(sql);
  progress('verify_definitions_complete');
  ensure(installed.length === signatures.length, 'A flexible quotation pricing helper is missing.');
  for (const row of installed) {
    const expected = row.proname === 'require_quotation_action_access' ? expectedAccessSource : plan.bodies[row.proname];
    ensure(typeof expected === 'string' && row.prosrc.trim() === expected.trim(), 'A flexible quotation pricing function differs from its reviewed definition.');
  }
  const privilegeSteps = [
    [existingSignatures[0], 'verify_shape_privileges_begin', 'verify_shape_privileges_complete'],
    [existingSignatures[1], 'verify_access_privileges_begin', 'verify_access_privileges_complete'],
    [newSignatures[0], 'verify_charges_privileges_begin', 'verify_charges_privileges_complete'],
    [newSignatures[1], 'verify_readiness_privileges_begin', 'verify_readiness_privileges_complete'],
  ];
  for (const [signature, begin, complete] of privilegeSteps) {
    progress(begin);
    const [access] = await sql`select has_function_privilege('service_role', ${signature}, 'EXECUTE') as service,
      has_function_privilege('authenticated', ${signature}, 'EXECUTE') as authenticated,
      has_function_privilege('anon', ${signature}, 'EXECUTE') as anonymous`;
    progress(complete);
    ensure(access?.service && !access.authenticated && !access.anonymous, 'An internal quotation pricing helper is exposed to client sessions.');
  }
  return { flexibleQuotationPricesReady: true, reviewedFunctionsVerified: signatures.length, internalHelpersRemainServiceOnly: true, accessValidatorGuardsPreserved: true };
}

export async function runQuotationFlexiblePricesMigration(options) {
  ensure(process.cwd() === root, 'Run the flexible pricing migration from this repository root.');
  const plan = quotationFlexiblePricesMigrationPlan();
  ensure(!options.sha || options.sha === plan.sha256, 'The reviewed flexible pricing migration SHA changed.');
  ensure(!options.apply || options.sha === plan.sha256, 'Applying the flexible pricing migration requires its reviewed SHA.');
  const environment = JSON.stringify(process.env), envFile = readFileSync(localFile('.env.local'));
  const config = parseEnv(envFile.toString()); validateTarget(config);
  ensure(new URL(config.NEXT_PUBLIC_SUPABASE_URL).hostname === 'uxbwmufyllwabqtjpain.supabase.co', 'Unexpected Alumex database target.');
  const { default: postgres } = await import(pathToFileURL(localFile('artifacts/sql-tools/node_modules/postgres/src/index.js')).href);
  const sql = postgres(config.DATABASE_URL, { ssl: 'require', max: 1, connect_timeout: 15, onnotice() {}, connection: { application_name: 'alumex-quotation-flexible-prices-migration' } });
  const directory = resolve(root, `artifacts/quotation-flexible-prices-migration-${Date.now()}-${randomUUID()}`);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const save = (path, value) => writeFileSync(resolve(directory, path), JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  let phase = 'baseline', committed = false, before, originalLedger, expectedAccessSource, report;
  const progress = label => {
    const event = quotationFlexiblePricesProgressEvent(label);
    phase = event.phase;
    appendFileSync(resolve(directory, 'progress.jsonl'), JSON.stringify(event) + '\n', { mode: 0o600 });
    process.stderr.write(`Flexible pricing migration: ${event.phase}\n`);
  };
  try {
    try {
      progress('transaction_begin');
      await sql.begin('isolation level repeatable read', async tx => {
        progress('set_transaction_timeouts');
        await tx`set local lock_timeout='3s'`; await tx`set local statement_timeout='60s'`;
        await tx`set local idle_in_transaction_session_timeout='60s'`;
        await tx`set local application_name='alumex-quotation-flexible-prices-migration'`;
        progress('acquire_migration_lock');
        await tx`select pg_advisory_xact_lock(hashtextextended('alumex-migration-deployment',0))`;
        progress('acquire_business_table_locks');
        await tx`lock table public.profiles,public.projects in share row exclusive mode nowait`;
        before = {};
        progress('baseline_business'); before.business = await businessState(tx);
        progress('baseline_schema'); before.schema = await unrelatedSchema(tx);
        progress('baseline_permissions'); before.permissions = await permissions(tx);
        progress('baseline_definitions'); before.definitions = await definitions(tx);
        ensure(before.permissions.length === existingSignatures.length, 'An existing quotation access helper is missing.');
        expectedAccessSource = quotationFlexiblePricesAccessSource(before.definitions.find(row => row.proname === 'require_quotation_action_access')?.prosrc);
        progress('backup_functions');
        save('function-backup.json', before.definitions);
        progress('inspect_ledger');
        const [ledger] = await tx`select version,name,statements from supabase_migrations.schema_migrations where version=${version}`;
        originalLedger = ledger ?? null;
        const mode = quotationFlexiblePricesLedgerState(ledger, plan);
        progress('install_reviewed_migration');
        if (mode === 'fresh') {
          ensure(!before.definitions.some(row => newSignatures.includes(row.signature)), 'Unrecorded flexible pricing helpers already exist.');
          await tx.unsafe(plan.body);
          await tx`insert into supabase_migrations.schema_migrations(version,name,statements) values(${version},${name},array[${plan.body}]::text[])`;
        }
        progress('verify_pricing_guards'); const schema = await verify(tx, plan, expectedAccessSource, progress);
        progress('fixture_savepoint_begin');
        try { await tx.savepoint(async nested => {
          progress('fixture_sql_begin'); await nested.unsafe(plan.fixtureBody); progress('fixture_sql_complete');
          progress('fixture_constraints_begin'); await nested`set constraints all immediate`; progress('fixture_constraints_complete');
          progress('fixture_rollback_begin'); throw fixtureRollback;
        }); } catch (error) { if (error !== fixtureRollback) throw error; }
        progress('fixture_rollback_complete');
        progress('verify_unchanged_business');
        ensure(fingerprint(before.business.rows) === fingerprint((await businessState(tx, before.business.tables)).rows), 'An existing business record or employee permission changed.');
        progress('verify_unchanged_schema');
        ensure(fingerprint(before.schema) === fingerprint(await unrelatedSchema(tx)), 'An unrelated schema object or migration changed.');
        progress('verify_existing_permissions');
        ensure(fingerprint(before.permissions) === fingerprint(await permissions(tx)), 'An existing quotation function grant or security setting changed.');
        report = { passed: true, ...schema, fixturePassed: plan.fixturePath, fixtureSha256: plan.fixtureSha256, migrationSha256: plan.sha256,
          businessTablesVerified: before.business.tables.length, businessDataAndProfilesUnchanged: true, fixtureRowsRolledBack: true,
          unrelatedSchemaAndLedgerUnchanged: true, existingFunctionPermissionsUnchanged: true,
          migrations: [{ version, path: plan.path, sha256: plan.sha256, mode }], mode: options.apply ? 'apply' : 'rollback-rehearsal' };
        if (!options.apply) { progress('outer_rollback_begin'); throw rollback; }
      });
    } catch (error) { if (error !== rollback) throw error; }
    committed = !!options.apply;
    progress('transaction_complete');
    progress('transaction_readback');
    await sql.begin('read only', async tx => {
      await tx`set local statement_timeout='60s'`;
      await tx`set local idle_in_transaction_session_timeout='60s'`;
      await tx`set local application_name='alumex-quotation-flexible-prices-migration'`;
      const [ledger] = await tx`select version,name,statements from supabase_migrations.schema_migrations where version=${version}`;
      if (options.apply) { quotationFlexiblePricesLedgerState(ledger, plan); await verify(tx, plan, expectedAccessSource, progress); }
      else {
        ensure(fingerprint(ledger ?? null) === fingerprint(originalLedger), 'The flexible pricing rehearsal ledger was not rolled back.');
        ensure(fingerprint(before.definitions) === fingerprint(await definitions(tx)), 'The flexible pricing rehearsal function changes were not rolled back.');
      }
      ensure(fingerprint(before.schema) === fingerprint(await unrelatedSchema(tx)), 'The readback found an unrelated schema or migration change.');
      ensure(fingerprint(before.permissions) === fingerprint(await permissions(tx)), 'The readback found a quotation helper permission change.');
    });
    progress('transaction_readback_complete');
    ensure(environment === JSON.stringify(process.env) && envFile.equals(readFileSync(localFile('.env.local'))), 'Environment configuration changed.');
    progress('environment_verified');
    report = { ...report, committed, rolledBack: !options.apply, migrations: report.migrations.map(item => ({ ...item, committed })),
      environmentUnchanged: true, completedAt: new Date().toISOString(), directory: directory.slice(root.length + 1) };
    progress('complete'); save('report.json', report); return report;
  } catch (error) {
    const failure = { passed: false, phase, committed, migrationSha256: plan.sha256,
      error: error instanceof MigrationError ? error.message : 'Flexible pricing migration failed; no credentials or business records are printed.',
      ...errorMetadata(error), ...quotationFlexiblePricesFailureDiagnostics(error) };
    if (error?.code === 'P0004' && failure.schemaMessage && plan.fixtureBody.includes("'"+failure.schemaMessage.replaceAll("'", "''")+"'")) failure.fixtureAssertion = failure.schemaMessage;
    save('failure.json', failure);
    throw new MigrationError(`${failure.error} Phase: ${phase}. Evidence: ${directory.slice(root.length + 1)}`);
  } finally { await sql.end({ timeout: 5 }); }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(await runQuotationFlexiblePricesMigration(quotationFlexiblePricesMigrationArguments(process.argv.slice(2))))); }
  catch (error) { console.error(error instanceof MigrationError ? error.message : 'Flexible pricing migration failed; no credentials are printed.'); process.exitCode = 1; }
}
