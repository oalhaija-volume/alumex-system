import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { parseEnv } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { migrationArguments, transactionBody } from './apply-project-archive-migration.mjs';
import { financeExceptionLedgerState } from './apply-finance-exception-migrations.mjs';
import { errorMetadata, fingerprint, validateTarget } from './revise-contract-opening-schedules.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const version = '20261205040000', name = 'finance_exception_partial_payments';
const changedFunctions = ['release_finance_payment_exception', 'finance_payment_exceptions_ready', 'finance_exception_authorizers_ready'];
const newFunctions = ['release_finance_payment_exception_with_amount', 'finance_exception_payments_ready'];
const haydarId = '1e7b4cac-e541-44c7-a9a5-6c6d7ddce113';
const rollback = new Error('Intentional exception amount rehearsal rollback');
const fixtureRollback = new Error('Intentional exception amount fixture rollback');
const sha256 = value => createHash('sha256').update(value).digest('hex');
class MigrationError extends Error {}
function ensure(value, message) { if (!value) throw new MigrationError(message); }
function localFile(path) {
  const file = realpathSync(resolve(root, path));
  ensure(file.startsWith(root + sep), 'Exception amount migration inputs must remain in this repository.');
  return file;
}
export const financeExceptionAmountMigrationArguments = migrationArguments;
export function financeExceptionAmountMigrationPlan() {
  const path = `supabase/migrations/${version}_${name}.sql`;
  const source = readFileSync(localFile(path), 'utf8');
  const fixturePath = 'tests/database/finance-exception-partial-payments.sql';
  return { version, name, path, sha256: sha256(source), body: transactionBody(source), fixturePath,
    fixtureBody: transactionBody(readFileSync(localFile(fixturePath), 'utf8'), 'rollback') };
}

async function businessState(sql, tables) {
  if (!tables) tables = [...await sql`select n.nspname as schema,c.relname as relation from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where c.relkind in ('r','p') and (n.nspname='public' or n.nspname='auth' and c.relname='users'
      or n.nspname='storage' and c.relname in ('objects','buckets')) order by n.nspname,c.relname`];
  ensure(tables.every(row => /^[a-zA-Z_][a-zA-Z_0-9]*$/.test(row.schema) && /^[a-zA-Z_][a-zA-Z_0-9]*$/.test(row.relation)), 'Unexpected database identifier.');
  const rows = await sql.unsafe(tables.map(row => `select '${row.schema}.${row.relation}' as relation,count(*)::text as count,
    md5(coalesce(string_agg(md5(to_jsonb(t)::text),',' order by md5(to_jsonb(t)::text)),'')) as digest
    from "${row.schema}"."${row.relation}" t`).join(' union all ') + ' order by relation');
  return { tables, rows: [...rows] };
}
async function schemaState(sql) {
  return [...await sql`select 'function' as kind,to_jsonb(p)::text as definition from pg_proc p where pronamespace='public'::regnamespace
    and not(proname=any(${[...changedFunctions, ...newFunctions]}::text[]))
    union all select 'policy',to_jsonb(p)::text from pg_policy p join pg_class c on c.oid=p.polrelid
      join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','storage') and c.relname<>${name}
    union all select 'trigger',to_jsonb(t)::text from pg_trigger t join pg_class c on c.oid=t.tgrelid
      join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','storage') and not t.tgisinternal and c.relname<>${name}
    union all select 'constraint',to_jsonb(p)::text from pg_constraint p join pg_class c on c.oid=p.conrelid
      join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname<>${name}
    union all select 'ledger',to_jsonb(m)::text from supabase_migrations.schema_migrations m where version<>${version}
    order by kind,definition`];
}
async function permissions(sql) {
  return [...await sql`select oid::text,proname,proacl::text,proowner::text,prosecdef,proconfig,prorettype::text,proargtypes::text
    from pg_proc where pronamespace='public'::regnamespace and proname=any(${changedFunctions}::text[]) order by oid`];
}
async function verify(sql) {
  const [ready] = await sql`select public.finance_exception_payments_ready() as payments,
    public.finance_payment_exceptions_ready() as exceptions,public.finance_exception_authorizers_ready() as authorizers`;
  ensure(ready?.payments && ready?.exceptions && ready?.authorizers, 'Finance exception payment safeguards are incomplete.');
  const [employee] = await sql`select p.role::text,p.is_active,p.status,public.finance_exception_authorizer_role(p.id) as title
    from public.profiles p where p.id=${haydarId}`;
  ensure(employee?.role === 'Admin' && employee.is_active && employee.status === 'Active' && employee.title === 'Sales Director',
    'Haydar must retain active Admin access and his Sales Director exception designation.');
  return { financeExceptionPaymentsReady: true, financeAuthorizersReady: true, haydarAdminAndDirectorAccessPreserved: true };
}

export async function runFinanceExceptionAmountMigration(options) {
  ensure(process.cwd() === root, 'Run the exception amount migration from this repository root.');
  const plan = financeExceptionAmountMigrationPlan();
  ensure(!options.sha || options.sha === plan.sha256, 'The reviewed exception amount migration SHA changed.');
  ensure(!options.apply || options.sha === plan.sha256, 'Applying the exception amount migration requires its reviewed SHA.');
  const environment = JSON.stringify(process.env), envFile = readFileSync(localFile('.env.local'));
  const config = parseEnv(envFile.toString()); validateTarget(config);
  ensure(new URL(config.NEXT_PUBLIC_SUPABASE_URL).hostname === 'uxbwmufyllwabqtjpain.supabase.co', 'Unexpected Alumex database target.');
  const { default: postgres } = await import(pathToFileURL(localFile('artifacts/sql-tools/node_modules/postgres/src/index.js')).href);
  const sql = postgres(config.DATABASE_URL, { ssl: 'require', max: 1, connect_timeout: 15, onnotice() {}, connection: { application_name: 'alumex-finance-exception-amount-migration' } });
  const directory = resolve(root, `artifacts/finance-exception-amount-migration-${Date.now()}-${randomUUID()}`);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const save = (path, value) => writeFileSync(resolve(directory, path), JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  let phase = 'baseline', committed = false, before, originalLedger, report;
  try {
    try {
      await sql.begin('isolation level repeatable read', async tx => {
        await tx`set local lock_timeout='3s'`; await tx`set local statement_timeout='60s'`;
        await tx`select pg_advisory_xact_lock(hashtextextended('alumex-migration-deployment',0))`;
        await tx`lock table public.profiles,public.projects in share row exclusive mode nowait`;
        before = { business: await businessState(tx), schema: await schemaState(tx), permissions: await permissions(tx) };
        const [ledger] = await tx`select version,name,statements from supabase_migrations.schema_migrations where version=${version}`;
        originalLedger = ledger ?? null;
        const mode = financeExceptionLedgerState(ledger, plan);
        phase = 'install_reviewed_migration';
        if (mode === 'fresh') {
          await tx.unsafe(plan.body);
          await tx`insert into supabase_migrations.schema_migrations(version,name,statements) values(${version},${name},array[${plan.body}]::text[])`;
        }
        phase = 'verify_exception_payments'; const schema = await verify(tx);
        phase = plan.fixturePath;
        try { await tx.savepoint(async nested => {
          await nested.unsafe(plan.fixtureBody); await nested`set constraints all immediate`; throw fixtureRollback;
        }); } catch (error) { if (error !== fixtureRollback) throw error; }
        phase = 'verify_unchanged_business';
        ensure(fingerprint(before.business.rows) === fingerprint((await businessState(tx, before.business.tables)).rows), 'An existing business record or employee permission changed.');
        ensure(fingerprint(before.schema) === fingerprint(await schemaState(tx)), 'An unrelated schema object or migration changed.');
        ensure(fingerprint(before.permissions) === fingerprint(await permissions(tx)), 'An existing Finance function grant or security setting changed.');
        report = { passed: true, ...schema, fixturePassed: plan.fixturePath, migrationSha256: plan.sha256,
          businessTablesVerified: before.business.tables.length, businessDataAndProfilesUnchanged: true,
          unrelatedSchemaAndLedgerUnchanged: true, existingFunctionPermissionsUnchanged: true,
          migrations: [{ version, path: plan.path, sha256: plan.sha256, mode }], mode: options.apply ? 'apply' : 'rollback-rehearsal' };
        if (!options.apply) throw rollback;
      });
    } catch (error) { if (error !== rollback) throw error; }
    committed = !!options.apply;
    phase = 'transaction_readback';
    await sql.begin('read only', async tx => {
      const [ledger] = await tx`select version,name,statements from supabase_migrations.schema_migrations where version=${version}`;
      if (options.apply) { financeExceptionLedgerState(ledger, plan); await verify(tx); }
      else ensure(fingerprint(ledger ?? null) === fingerprint(originalLedger), 'The exception amount rehearsal was not rolled back.');
    });
    ensure(environment === JSON.stringify(process.env) && envFile.equals(readFileSync(localFile('.env.local'))), 'Environment configuration changed.');
    report = { ...report, committed, rolledBack: !options.apply, migrations: report.migrations.map(item => ({ ...item, committed })),
      environmentUnchanged: true, completedAt: new Date().toISOString(), directory: directory.slice(root.length + 1) };
    save('report.json', report); return report;
  } catch (error) {
    const failure = { passed: false, phase, committed, migrationSha256: plan.sha256,
      error: error instanceof MigrationError ? error.message : 'Exception amount migration failed; no credentials or business records are printed.', ...errorMetadata(error) };
    if (error?.code === 'P0004' && plan.fixtureBody.includes(error.message)) failure.fixtureAssertion = error.message;
    save('failure.json', failure);
    throw new MigrationError(`${failure.error} Phase: ${phase}. Evidence: ${directory.slice(root.length + 1)}`);
  } finally { await sql.end({ timeout: 5 }); }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(await runFinanceExceptionAmountMigration(financeExceptionAmountMigrationArguments(process.argv.slice(2))))); }
  catch (error) { console.error(error instanceof MigrationError ? error.message : 'Exception amount migration failed; no credentials are printed.'); process.exitCode = 1; }
}
