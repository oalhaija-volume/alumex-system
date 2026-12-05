import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { parseEnv } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { migrationArguments, transactionBody } from './apply-project-archive-migration.mjs';
import { errorMetadata, fingerprint, validateTarget } from './revise-contract-opening-schedules.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const migrations = [
  { version: '20261205010000', name: 'accountant_branch_access', fixture: 'accountant-branch-access' },
  { version: '20261205020000', name: 'finance_payment_exceptions', fixture: 'finance-payment-exceptions' },
];
const changedFunctions = ['confirm_finance_first_payment', 'update_employee_profile_with_branch', 'require_finance_payment_for_operations'];
const newFunctions = ['require_accountant_employee_branch', 'accountant_branch_access_ready', 'protect_finance_payment_exception', 'release_finance_payment_exception', 'finance_payment_exceptions_ready'];
const newTriggers = ['profiles_accountant_branch_required', 'finance_first_payment_exceptions_immutable'];
const newTable = 'finance_first_payment_exceptions';
const rollback = new Error('Intentional Finance migration rollback');
const fixtureRollback = new Error('Intentional security fixture rollback');
const sha256 = value => createHash('sha256').update(value).digest('hex');
class MigrationError extends Error {}
const ensure = (value, message) => { if (!value) throw new MigrationError(message); };
function localFile(path) {
  const file = realpathSync(resolve(root, path));
  ensure(file.startsWith(root + sep), 'Finance migration inputs must remain in this repository.');
  return file;
}

export function financeExceptionMigrationArguments(args) { return migrationArguments(args); }
export function financeExceptionLedgerState(ledger, migration) {
  if (!ledger) return 'fresh';
  ensure(ledger.name === migration.name && ledger.statements?.length === 1 && ledger.statements[0] === migration.body,
    'The recorded Finance migration differs from the reviewed SQL.');
  return 'existing';
}
export function financeExceptionMigrationPlan() {
  const plan = migrations.map(migration => {
    const path = `supabase/migrations/${migration.version}_${migration.name}.sql`;
    const source = readFileSync(localFile(path), 'utf8');
    return { ...migration, path, sha256: sha256(source), body: transactionBody(source),
      fixturePath: `tests/database/${migration.fixture}.sql`,
      fixtureBody: transactionBody(readFileSync(localFile(`tests/database/${migration.fixture}.sql`), 'utf8'), 'rollback') };
  });
  return { migrations: plan, sha256: fingerprint(plan.map(({ version, path, sha256 }) => ({ version, path, sha256 }))) };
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

async function unrelatedSchema(sql) {
  return [...await sql`select 'function' as kind,to_jsonb(p)::text as definition from pg_proc p where pronamespace='public'::regnamespace
    and not(proname=any(${[...changedFunctions, ...newFunctions]}::text[]))
    union all select 'policy',to_jsonb(p)::text from pg_policy p join pg_class c on c.oid=p.polrelid
      join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','storage') and c.relname<>${newTable}
    union all select 'trigger',to_jsonb(t)::text from pg_trigger t join pg_class c on c.oid=t.tgrelid
      join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','storage') and not t.tgisinternal
      and not(t.tgname=any(${newTriggers}::text[])) and c.relname<>${newTable}
    union all select 'constraint',to_jsonb(p)::text from pg_constraint p join pg_class c on c.oid=p.conrelid
      join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname<>${newTable}
      and p.conname<>'profiles_accountant_branch_required'
    union all select 'ledger',to_jsonb(m)::text from supabase_migrations.schema_migrations m
      where not(version=any(${migrations.map(item => item.version)}::text[])) order by kind,definition`];
}

async function functionPermissions(sql) {
  return [...await sql`select oid::text,proname,proacl::text,proowner::text,prosecdef,proconfig,prorettype::text,proargtypes::text
    from pg_proc where pronamespace='public'::regnamespace and proname=any(${changedFunctions}::text[]) order by oid`];
}

async function verifySchema(sql) {
  const [row] = await sql`select public.accountant_branch_access_ready() as branches,public.finance_payment_exceptions_ready() as exceptions`;
  ensure(row?.branches && row?.exceptions, 'The installed Finance access and exception safeguards are incomplete.');
  const [table] = await sql`select count(*)::integer as count from public.finance_first_payment_exceptions`;
  return { accountantBranchGuardReady: true, financeExceptionsReady: true, existingExceptions: table.count };
}

export async function runFinanceExceptionMigrations(options) {
  ensure(process.cwd() === root, 'Run Finance migrations from the repository root.');
  const plan = financeExceptionMigrationPlan();
  ensure(!options.sha || options.sha === plan.sha256, 'The reviewed Finance migration SHA changed.');
  ensure(!options.apply || options.sha === plan.sha256, 'Applying Finance migrations requires the reviewed combined SHA.');
  const environment = JSON.stringify(process.env), envFile = readFileSync(localFile('.env.local'));
  const config = parseEnv(envFile.toString()); validateTarget(config);
  ensure(new URL(config.NEXT_PUBLIC_SUPABASE_URL).hostname === 'uxbwmufyllwabqtjpain.supabase.co', 'Unexpected Alumex database target.');
  const { default: postgres } = await import(pathToFileURL(localFile('artifacts/sql-tools/node_modules/postgres/src/index.js')).href);
  const sql = postgres(config.DATABASE_URL, { ssl: 'require', max: 1, connect_timeout: 15, onnotice() {}, connection: { application_name: 'alumex-finance-exception-migration' } });
  const directory = resolve(root, `artifacts/finance-exception-migration-${Date.now()}-${randomUUID()}`);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const save = (name, value) => writeFileSync(resolve(directory, name), JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  let phase = 'baseline', before, report, committed = false;
  try {
    try {
      await sql.begin('isolation level repeatable read', async tx => {
        await tx`set local lock_timeout='3s'`; await tx`set local statement_timeout='60s'`;
        await tx`select pg_advisory_xact_lock(hashtextextended('alumex-migration-deployment',0))`;
        // Acquire the parent-table DDL locks together without waiting behind an
        // in-flight customer write, avoiding later foreign-key lock upgrades.
        await tx`lock table public.profiles,public.projects in share row exclusive mode nowait`;
        before = { business: await businessState(tx), schema: await unrelatedSchema(tx), permissions: await functionPermissions(tx), ledger: [] };
        const installed = [];
        for (const migration of plan.migrations) {
          phase = `install_${migration.version}`;
          const [ledger] = await tx`select version,name,statements from supabase_migrations.schema_migrations where version=${migration.version}`;
          before.ledger.push(ledger ?? null);
          const mode = financeExceptionLedgerState(ledger, migration);
          if (mode === 'fresh') {
            await tx.unsafe(migration.body);
            await tx`insert into supabase_migrations.schema_migrations(version,name,statements) values(${migration.version},${migration.name},array[${migration.body}]::text[])`;
          }
          installed.push({ version: migration.version, path: migration.path, sha256: migration.sha256, mode });
        }
        phase = 'verify_schema'; const schema = await verifySchema(tx);
        for (const migration of plan.migrations) {
          phase = migration.fixturePath;
          try { await tx.savepoint(async nested => {
            await nested.unsafe(migration.fixtureBody); await nested`set constraints all immediate`; throw fixtureRollback;
          }); } catch (error) { if (error !== fixtureRollback) throw error; }
        }
        phase = 'verify_existing_business';
        const after = await businessState(tx, before.business.tables);
        ensure(fingerprint(before.business.rows) === fingerprint(after.rows), 'An existing business record changed.');
        ensure(fingerprint(before.schema) === fingerprint(await unrelatedSchema(tx)), 'An unrelated database object or migration changed.');
        ensure(fingerprint(before.permissions) === fingerprint(await functionPermissions(tx)), 'An existing Finance function grant or security setting changed.');
        report = { passed: true, ...schema, fixturesPassed: plan.migrations.map(item => item.fixturePath), businessTablesVerified: before.business.tables.length,
          businessDataUnchanged: true, unrelatedSchemaAndLedgerUnchanged: true, existingFunctionPermissionsUnchanged: true,
          migrations: installed, migrationSha256: plan.sha256, mode: options.apply ? 'apply' : 'rollback-rehearsal' };
        if (!options.apply) throw rollback;
      });
    } catch (error) { if (error !== rollback) throw error; }
    committed = !!options.apply;
    phase = 'transaction_readback';
    await sql.begin('read only', async tx => {
      for (const [index, migration] of plan.migrations.entries()) {
        const [ledger] = await tx`select version,name,statements from supabase_migrations.schema_migrations where version=${migration.version}`;
        if (options.apply) financeExceptionLedgerState(ledger, migration);
        else ensure(fingerprint(ledger ?? null) === fingerprint(before.ledger[index]), 'A migration rehearsal was not rolled back.');
      }
      if (options.apply) await verifySchema(tx);
      else ensure(fingerprint(before.schema) === fingerprint(await unrelatedSchema(tx)), 'The rehearsal changed unrelated schema.');
    });
    ensure(environment === JSON.stringify(process.env) && envFile.equals(readFileSync(localFile('.env.local'))), 'Environment configuration changed.');
    report = { ...report, committed, rolledBack: !options.apply, migrations: report.migrations.map(item => ({ ...item, committed: !!options.apply })),
      environmentUnchanged: true, completedAt: new Date().toISOString(), directory: directory.slice(root.length + 1) };
    save('report.json', report); return report;
  } catch (error) {
    const failure = { passed: false, phase, committed, migrationSha256: plan.sha256,
      error: error instanceof MigrationError ? error.message : 'Finance migration failed; credentials and business rows are not printed.', ...errorMetadata(error) };
    if (error?.code === 'P0004' && plan.migrations.some(item => item.fixtureBody.includes(error.message))) failure.fixtureAssertion = error.message;
    save('failure.json', failure);
    throw new MigrationError(`${failure.error} Phase: ${phase}. Evidence: ${directory.slice(root.length + 1)}`);
  } finally { await sql.end({ timeout: 5 }); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(await runFinanceExceptionMigrations(financeExceptionMigrationArguments(process.argv.slice(2))))); }
  catch (error) { console.error(error instanceof MigrationError ? error.message : 'Finance migration failed; no credentials are printed.'); process.exitCode = 1; }
}
