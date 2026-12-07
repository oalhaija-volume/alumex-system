import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { parseEnv } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fingerprint, validateTarget } from './revise-contract-opening-schedules.mjs';
import { transactionBody } from './apply-project-archive-migration.mjs';
import { skylightEngineerArguments, verifySkylightEngineerLedger } from './apply-skylight-engineer-calculations-migration.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const version = '20261207040000', name = 'accountant_engineer_readiness';
const functionName = 'accountant_branch_access_ready';
const prerequisites = ['public.accountant_branch_access_ready()', 'public.require_accountant_employee_branch()', 'public.confirm_finance_first_payment(uuid,integer,numeric,uuid)', 'public.update_employee_profile_with_branch(uuid,uuid,timestamptz,text,text,text,boolean,text)'];
const rollback = new Error('Expected Accountant readiness migration rehearsal rollback');
const ensure = (value, message) => { if (!value) throw new Error(message); };
const same = (actual, expected, message) => ensure(fingerprint(actual) === fingerprint(expected), message);
const plain = value => JSON.parse(JSON.stringify(value));
function local(path) { const file = realpathSync(resolve(root, path)); ensure(file.startsWith(root + sep), 'Repository boundary mismatch.'); return file; }

export function accountantEngineerReadinessPlan() {
  const path = `supabase/migrations/${version}_${name}.sql`, source = readFileSync(local(path), 'utf8');
  return { version, name, source, path, body: transactionBody(source), sha256: createHash('sha256').update(source).digest('hex') };
}

export function accountantReadinessRewrite(source) {
  const previous = source.match(/previous text := \$previous\$([\s\S]*?)\$previous\$;/)?.[1];
  const replacement = source.match(/replacement text := \$replacement\$([\s\S]*?)\$replacement\$;/)?.[1];
  ensure(previous && replacement, 'The reviewed readiness rewrite is missing.');
  return { previous, replacement };
}

export function expectedAccountantReadinessChanges(before, source) {
  const { previous, replacement } = accountantReadinessRewrite(source);
  ensure(before.length === 1 && before[0].proname === functionName, 'The installed readiness function set differs.');
  return before.map(row => {
    if (row.definition.split(replacement).length === 2) return { ...row };
    ensure(row.definition.split(previous).length === 2, 'The installed Accountant readiness definition differs from the reviewed source.');
    return { ...row, definition: row.definition.replace(previous, replacement) };
  });
}

async function targetFunctions(tx) {
  return plain(await tx`select p.oid::text,p.proname,pg_get_functiondef(p.oid) as definition,p.prosecdef,p.provolatile,p.proowner::text,p.proconfig,p.proacl::text as grants
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname=${functionName} order by p.oid`);
}

async function protectedState(tx) {
  const tables = await tx`select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p') order by c.relname`;
  ensure(tables.length && tables.every(row => /^[a-z_][a-z0-9_]*$/.test(row.relname)), 'Unexpected public tables.');
  const records = await tx.unsafe(tables.map(({ relname }) => `select '${relname}' as name,count(*)::text as count,md5(coalesce(string_agg(md5(to_jsonb(t)::text),',' order by md5(to_jsonb(t)::text)),'')) as digest from public."${relname}" t`).join(' union all ') + ' order by name');
  const functions = await tx`select p.oid::text,md5(to_jsonb(p)::text) as digest from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname<>${functionName} order by p.oid`;
  const schema = await tx`select 'column' as kind,c.relname,a.attnum::text as identity,md5(to_jsonb(a)::text) as digest from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public'
    union all select 'trigger',c.relname,t.tgname,md5(to_jsonb(t)::text) from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public'
    union all select 'policy',c.relname,p.polname,md5(to_jsonb(p)::text) from pg_policy p join pg_class c on c.oid=p.polrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' order by kind,relname,identity`;
  const ledger = await tx`select version,name,md5(coalesce(statements::text,'')) as digest from supabase_migrations.schema_migrations where version<>${version} order by version`;
  return { records: fingerprint(records), functions: fingerprint(functions), schema: fingerprint(schema), ledger: fingerprint(ledger) };
}

async function preflight(tx, plan) {
  const required = await tx`select signature,to_regprocedure(signature) is not null as installed from unnest(${prerequisites}::text[]) signature`;
  ensure(required.every(row => row.installed), 'An Accountant branch or Finance prerequisite is missing.');
  const [ledger] = await tx`select name,statements from supabase_migrations.schema_migrations where version=${version}`;
  const applied = verifySkylightEngineerLedger(ledger, plan);
  expectedAccountantReadinessChanges(await targetFunctions(tx), plan.source);
  const [readiness] = await tx`select public.accountant_branch_access_ready() as ready`;
  return { applied, prerequisiteCount: required.length, readinessBefore: readiness.ready };
}

export async function runAccountantEngineerReadinessMigration(args = process.argv.slice(2)) {
  const options = skylightEngineerArguments(args), plan = accountantEngineerReadinessPlan();
  ensure(process.cwd() === root, 'Run from the repository root.'); ensure(!options.sha || options.sha === plan.sha256, 'The reviewed migration SHA changed.');
  const environment = JSON.stringify(process.env), environmentFile = readFileSync(local('.env.local')), config = parseEnv(environmentFile.toString()); validateTarget(config);
  const { default: postgres } = await import(pathToFileURL(local('artifacts/sql-tools/node_modules/postgres/src/index.js')).href);
  const sql = postgres(config.DATABASE_URL, { ssl: 'require', max: 1, connect_timeout: 15, onnotice() {} });
  const directory = resolve(root, `artifacts/accountant-engineer-readiness-migration-${Date.now()}-${randomUUID()}`); mkdirSync(directory, { mode: 0o700 });
  const save = (file, data) => writeFileSync(resolve(directory, file), JSON.stringify(data, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  let committed = false;
  try {
    if (options.inspect) {
      const inspection = await sql.begin('read only', async tx => { await tx`set local statement_timeout='30s'`; return preflight(tx, plan); });
      const report = { passed: true, mode: 'read-only-inspection', committed: false, migrationVersion: version, migrationSha256: plan.sha256, ...inspection, directory: directory.slice(root.length + 1) }; save('report.json', report); return report;
    }
    async function execute(apply) {
      let result, priorApplied, before, targets;
      try {
        await sql.begin('isolation level repeatable read', async tx => {
          await tx`set local lock_timeout='10s'`; await tx`set local statement_timeout='120s'`;
          await tx`select pg_advisory_xact_lock(hashtextextended('alumex-migration-deployment',0))`;
          const initial = await preflight(tx, plan); priorApplied = initial.applied;
          before = await protectedState(tx); targets = await targetFunctions(tx); save(`${apply ? 'apply' : 'rehearsal'}-before.json`, { fingerprints: before, targets });
          if (!initial.applied) await tx.unsafe(plan.body);
          same(await protectedState(tx), before, 'Existing employee records, business records, schema or unrelated functions changed.');
          same(await targetFunctions(tx), expectedAccountantReadinessChanges(targets, plan.source), 'Readiness definition or permission metadata changed beyond the reviewed compatibility update.');
          const [ready] = await tx`select public.accountant_branch_access_ready() as ready`;
          ensure(ready.ready === true, 'Accountant branch readiness did not recover.');
          await tx.unsafe(plan.body);
          same(await targetFunctions(tx), expectedAccountantReadinessChanges(targets, plan.source), 'Repeated migration changed an installed readiness function.');
          if (!initial.applied) await tx`insert into supabase_migrations.schema_migrations(version,name,statements) values(${version},${name},array[${plan.body}]::text[])`;
          result = { ...initial, readinessAfter: true, existingRecordsUnchanged: true, employeeRoleAndBranchGuardsUnchanged: true, unrelatedSchemaAndFunctionsUnchanged: true, functionPrivilegesUnchanged: true, idempotenceVerified: true };
          save(`${apply ? 'apply' : 'rehearsal'}-after.json`, result);
          if (!apply) throw rollback;
        });
      } catch (cause) { if (cause !== rollback) throw cause; }
      if (apply) committed = true;
      const [ledger] = await sql`select name,statements from supabase_migrations.schema_migrations where version=${version}`;
      if (apply || priorApplied) ensure(verifySkylightEngineerLedger(ledger, plan), 'Migration ledger readback differs.');
      else {
        ensure(!ledger, 'Rehearsal ledger did not roll back.');
        same(await sql.begin('read only', tx => protectedState(tx)), before, 'Rehearsal changed protected state.');
        same(await sql.begin('read only', tx => targetFunctions(tx)), targets, 'Rehearsal readiness changes did not roll back.');
      }
      return { ...result, committed: apply, rollbackVerified: !apply };
    }
    const rehearsal = await execute(false), applied = options.apply ? await execute(true) : undefined;
    ensure(environment === JSON.stringify(process.env) && environmentFile.equals(readFileSync(local('.env.local'))), 'Environment configuration changed.');
    const report = { passed: true, committed, migrationVersion: version, migrationSha256: plan.sha256, rehearsal, ...(applied ? { applied } : {}), environmentUnchanged: true, directory: directory.slice(root.length + 1) }; save('report.json', report); return report;
  } catch (cause) {
    save('private-diagnostic.json', { message: cause?.message, code: cause?.code, where: cause?.where, detail: cause?.detail });
    throw new Error(`Accountant readiness migration failed; see ${directory.slice(root.length + 1)}. No credentials or employee records are printed.`);
  } finally { await sql.end({ timeout: 5 }); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(await runAccountantEngineerReadinessMigration())); }
  catch (cause) { console.error(cause.message); process.exitCode = 1; }
}
