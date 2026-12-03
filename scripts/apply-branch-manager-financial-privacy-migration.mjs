import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { parseEnv } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { errorMetadata, fingerprint, validateTarget } from './revise-contract-opening-schedules.mjs';
import { migrationArguments, transactionBody } from './apply-project-archive-migration.mjs';
export { migrationArguments, transactionBody };

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const version = '20261203040000';
const name = 'branch_manager_financial_privacy';
const policyName = 'branch_manager_financial_privacy';
const helper = 'public.branch_manager_can_read_storage(text,text)';
const expectedProject = 'uxbwmufyllwabqtjpain';
const financialTables = [
  'product_price_settings', 'project_price_settings', 'quotations', 'quotation_items',
  'quotation_versions', 'quotation_version_items', 'contracts', 'operations_handoffs',
  'project_costings', 'project_finance', 'sales_workflows', 'quotation_revisions',
  'contract_document_revisions', 'projects',
];
const requiredTables = ['projects', 'contracts', 'quotations', 'quotation_items', 'quotation_versions', 'quotation_version_items', 'documents'];
const rollback = new Error('Expected financial privacy rehearsal rollback');
const fixtureRollback = new Error('Expected financial privacy fixture rollback');
class MigrationError extends Error {}
function ensure(condition, message) { if (!condition) throw new MigrationError(message); }
const sha256 = value => createHash('sha256').update(value).digest('hex');
function localFile(relative) {
  const file = realpathSync(resolve(root, relative));
  ensure(file.startsWith(root + sep), 'Migration files must remain inside this repository.');
  return file;
}

export function migrationState(state, body) {
  if (!state.ledger) {
    ensure(!state.helper && state.policies.length === 0, 'Unrecorded financial privacy schema already exists.');
    return 'fresh';
  }
  ensure(state.ledger.name === name && state.ledger.statements?.length === 1 && state.ledger.statements[0] === body,
    'Existing financial privacy migration history differs from the reviewed source.');
  ensure(state.helper && state.policies.length > 0, 'Recorded financial privacy schema is incomplete.');
  return 'existing';
}

async function schemaState(sql) {
  const [ledger] = await sql`select name,statements from supabase_migrations.schema_migrations where version=${version}`;
  const [routine] = await sql`select to_regprocedure(${helper}) is not null as present`;
  const policies = await sql`select n.nspname as schema,c.relname as table from pg_policy p
    join pg_class c on c.oid=p.polrelid join pg_namespace n on n.oid=c.relnamespace
    where p.polname=${policyName} and n.nspname in ('public','storage') order by n.nspname,c.relname`;
  return { ledger, helper: routine.present, policies: [...policies] };
}

async function existingState(sql) {
  const tables = await sql`select n.nspname as schema,c.relname as table from pg_class c
    join pg_namespace n on n.oid=c.relnamespace where c.relkind in ('r','p')
      and (n.nspname='public' or n.nspname='storage' and c.relname in ('objects','buckets')) order by n.nspname,c.relname`;
  ensure(tables.every(row => /^[a-zA-Z_][a-zA-Z_0-9]*$/.test(row.schema) && /^[a-zA-Z_][a-zA-Z_0-9]*$/.test(row.table)),
    'Unexpected database table identifier.');
  const business = await sql.unsafe(tables.map(row =>
    `select '${row.schema}.${row.table}' as "table",count(*)::text as count,md5(coalesce(string_agg(md5(to_jsonb(t)::text),',' order by md5(to_jsonb(t)::text)),'')) as digest from "${row.schema}"."${row.table}" t`
  ).join(' union all ') + ' order by "table"');
  const schema = await sql`select 'relation' as kind,to_jsonb(c)::text as definition from pg_class c
    join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','storage')
    union all select 'policy',to_jsonb(p)::text from pg_policy p join pg_class c on c.oid=p.polrelid
      join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','storage') and p.polname<>${policyName}
    union all select 'function',to_jsonb(p)::text from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='public' and p.proname<>'branch_manager_can_read_storage'
    union all select 'trigger',to_jsonb(t)::text from pg_trigger t join pg_class c on c.oid=t.tgrelid
      join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','storage')
    order by kind,definition`;
  const ledger = await sql`select version,name,md5(coalesce(statements::text,'')) as digest
    from supabase_migrations.schema_migrations where version<>${version} order by version`;
  return { business: [...business], schema: [...schema], ledger: [...ledger] };
}

async function verifySchema(sql, source) {
  const tables = await sql`select n.nspname as schema,c.relname as table,c.relrowsecurity as rls
    from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relname=any(${[...financialTables, 'documents']}::text[])
      or n.nspname='storage' and c.relname='objects' order by n.nspname,c.relname`;
  ensure(requiredTables.every(table => tables.some(row => row.schema === 'public' && row.table === table)), 'A required commercial table is missing.');
  ensure(tables.some(row => row.schema === 'storage' && row.table === 'objects') && tables.every(row => row.rls),
    'A protected table is missing or has row security disabled.');
  const policies = await sql`select n.nspname as schema,c.relname as table,p.polcmd,p.polpermissive,
    p.polroles=array[(select oid from pg_roles where rolname='authenticated')] as authenticated_only,
    p.polwithcheck is null as read_only,pg_get_expr(p.polqual,p.polrelid) as expression
    from pg_policy p join pg_class c on c.oid=p.polrelid join pg_namespace n on n.oid=c.relnamespace
    where p.polname=${policyName} and n.nspname in ('public','storage') order by n.nspname,c.relname`;
  ensure(policies.length === tables.length, 'The financial privacy policy inventory is incomplete.');
  for (const table of tables) {
    const policy = policies.find(row => row.schema === table.schema && row.table === table.table);
    ensure(policy?.polcmd === 'r' && !policy.polpermissive && policy.authenticated_only && policy.read_only,
      'A financial policy is missing, permissive, or changes write permissions.');
    if (table.schema === 'storage') ensure(/branch_manager_can_read_storage\(bucket_id, name\)/.test(policy.expression), 'The storage policy uses an unexpected guard.');
    else {
      ensure(/current_user_role\(\)/.test(policy.expression) && /IS DISTINCT FROM 'Branch Manager'/.test(policy.expression), 'A commercial policy is missing its Branch Manager denial.');
      if (table.table === 'documents') ensure(['owner_type', 'quotation_id', 'contract_id', 'storage_bucket', 'signed-contracts-private', 'costing-quotations'].every(value => policy.expression.includes(value)), 'Commercial attachment ownership checks are incomplete.');
    }
  }
  const expectedBody = source.match(/create function public\.branch_manager_can_read_storage\([^]*?as \$\$([^]*?)\$\$;/)?.[1];
  ensure(expectedBody, 'Reviewed storage helper definition is missing.');
  const [routine] = await sql`select p.prosrc,p.prosecdef,p.provolatile,p.proconfig,
    has_function_privilege('anon',p.oid,'EXECUTE') as anonymous,
    has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated,
    has_function_privilege('service_role',p.oid,'EXECUTE') as service
    from pg_proc p where p.oid=to_regprocedure(${helper})`;
  ensure(routine?.prosrc === expectedBody && routine.prosecdef && routine.provolatile === 's'
    && routine.proconfig?.includes('search_path=public') && !routine.anonymous && routine.authenticated && routine.service,
    'The storage helper body, security, search path, or grants differ from reviewed SQL.');
  const [service] = await sql`select rolbypassrls from pg_roles where rolname='service_role'`;
  ensure(service?.rolbypassrls, 'Server-side operational projections require service-role row security bypass.');
  return { restrictiveSelectPolicies: policies.length, storageHelperVerified: true, operationalServiceAccessPreserved: true };
}

export async function runMigration(options) {
  ensure(process.cwd() === root, 'Run this script from the repository root.');
  const source = readFileSync(localFile(`supabase/migrations/${version}_${name}.sql`), 'utf8');
  const body = transactionBody(source), migrationSha256 = sha256(source);
  ensure(!options.sha || options.sha === migrationSha256, 'The reviewed migration hash changed.');
  const fixture = readFileSync(localFile('tests/database/branch-manager-financial-privacy.sql'), 'utf8');
  const fixtureBody = transactionBody(fixture, 'rollback');
  const environmentBefore = JSON.stringify(process.env), environmentFile = readFileSync(localFile('.env.local'));
  const config = parseEnv(environmentFile.toString('utf8')); validateTarget(config);
  ensure(new URL(config.NEXT_PUBLIC_SUPABASE_URL).hostname === `${expectedProject}.supabase.co`, 'The database target differs from the reviewed Alumex production project.');
  const { default: postgres } = await import(pathToFileURL(localFile('artifacts/sql-tools/node_modules/postgres/src/index.js')).href);
  const sql = postgres(config.DATABASE_URL, { ssl: 'require', max: 1, connect_timeout: 15, onnotice() {} });
  const directory = resolve(root, `artifacts/branch-manager-financial-privacy-migration-${Date.now()}-${randomUUID()}`);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const save = (file, value) => writeFileSync(resolve(directory, file), JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  let phase = 'connect', committed = false, report;
  try {
    try {
      await sql.begin('isolation level repeatable read', async tx => {
        await tx`set local lock_timeout='10s'`; await tx`set local statement_timeout='180s'`;
        await tx`select pg_advisory_xact_lock(hashtextextended('alumex-migration-deployment',0))`;
        phase = 'baseline';
        const before = await existingState(tx), initial = await schemaState(tx), mode = migrationState(initial, body);
        if (mode === 'fresh') {
          phase = 'install_reviewed_policy_schema';
          await tx.unsafe(body);
          await tx`insert into supabase_migrations.schema_migrations(version,name,statements) values(${version},${name},array[${body}]::text[])`;
        }
        phase = 'verify_policy_schema';
        const schema = await verifySchema(tx, source);
        phase = 'rollback_synthetic_security_fixture';
        try { await tx.savepoint(async nested => { await nested.unsafe(fixtureBody); throw fixtureRollback; }); }
        catch (error) { if (error !== fixtureRollback) throw error; }
        phase = 'verify_unchanged_data_schema_ledger';
        const after = await existingState(tx);
        for (const key of ['business', 'schema', 'ledger']) ensure(fingerprint(before[key]) === fingerprint(after[key]), `Unrelated database ${key} changed.`);
        ensure(migrationState(await schemaState(tx), body) === 'existing', 'Migration ledger verification failed.');
        report = { passed: true, mode: mode === 'existing' ? 'already-applied' : options.apply ? 'apply' : 'rollback-rehearsal', ...schema,
          syntheticFixturePassed: true, fixtureRolledBack: true, fixtureSha256: sha256(fixture),
          businessTablesVerified: before.business.length, businessDataUnchanged: true, unrelatedSchemaAndLedgerUnchanged: true };
        if (!options.apply) throw rollback;
      });
    } catch (error) { if (error !== rollback) throw error; }
    committed = !!options.apply && report.mode === 'apply';
    phase = 'transaction_readback';
    await sql.begin('read only', async tx => {
      const state = await schemaState(tx);
      if (report.mode === 'rollback-rehearsal') ensure(migrationState(state, body) === 'fresh', 'Rehearsal was not completely rolled back.');
      else { ensure(migrationState(state, body) === 'existing', 'Committed migration ledger is incomplete.'); await verifySchema(tx, source); }
    });
    ensure(environmentBefore === JSON.stringify(process.env) && environmentFile.equals(readFileSync(localFile('.env.local'))), 'Environment configuration changed.');
    report = { ...report, committed, rolledBack: !options.apply, migrationVersion: version, migrationSha256, bodySha256: sha256(body),
      environmentUnchanged: true, directory: directory.slice(root.length + 1), completedAt: new Date().toISOString() };
    save('report.json', report); return report;
  } catch (error) {
    const failure = { passed: false, committed, phase, migrationSha256,
      error: error instanceof MigrationError ? error.message : 'Database operation failed; no credentials or business records are printed.', ...errorMetadata(error) };
    if (error?.code === 'P0004' && fixture.includes("'" + error.message.replaceAll("'", "''") + "'")) failure.fixtureAssertion = error.message;
    save('failure.json', failure); throw new MigrationError(`${failure.error} Phase: ${phase}. Evidence: ${directory.slice(root.length + 1)}`);
  } finally { await sql.end({ timeout: 5 }); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(await runMigration(migrationArguments(process.argv.slice(2))))); }
  catch (error) { console.error(error instanceof MigrationError ? error.message : 'Migration operation failed; no credentials are printed.'); process.exitCode = 1; }
}
