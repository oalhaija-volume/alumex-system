import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { parseEnv } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fingerprint, validateTarget } from './revise-contract-opening-schedules.mjs';
import { transactionBody } from './apply-project-archive-migration.mjs';
import { skylightEngineerArguments, verifySkylightEngineerLedger } from './apply-skylight-engineer-calculations-migration.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const version = '20261207030000', name = 'tbd_skylight_contract_drafts';
const functions = ['advance_sales_flow', 'sync_pending_skylight_requests', 'require_pending_skylight', 'complete_skylight_calculation', 'sign_contract_document_revision', 'apply_skylight_engineer_routing', 'require_project_employee_branch'];
const prerequisites = ['public.advance_sales_flow(uuid,text,integer,jsonb,uuid)', 'public.sync_pending_skylight_requests(uuid)', 'public.require_pending_skylight(uuid,uuid,integer)', 'public.complete_skylight_calculation(uuid,uuid,integer,integer,jsonb,uuid,numeric,text)', 'public.sign_contract_document_revision(uuid,integer,jsonb,uuid)', 'public.protect_contract_document_revision()', 'public.quotation_has_pending_skylights(jsonb)', 'public.apply_skylight_engineer_routing(uuid)', 'public.require_project_employee_branch()'];
const rollback = new Error('Expected TBD Skylight contract migration rehearsal rollback');
const ensure = (value, message) => { if (!value) throw new Error(message); };
const same = (actual, expected, message) => ensure(fingerprint(actual) === fingerprint(expected), message);
const plain = value => JSON.parse(JSON.stringify(value));
function local(path) { const file = realpathSync(resolve(root, path)); ensure(file.startsWith(root + sep), 'Repository boundary mismatch.'); return file; }

export function tbdSkylightContractPlan() {
  const path = `supabase/migrations/${version}_${name}.sql`, source = readFileSync(local(path), 'utf8');
  return { version, name, source, path, body: transactionBody(source), sha256: createHash('sha256').update(source).digest('hex') };
}

export function tbdContractRewrites(source) {
  const patches = [...source.matchAll(/\('public\.([a-z_]+)\([^']*\)',\s*\$previous\$([\s\S]*?)\$previous\$,\s*\$replacement\$([\s\S]*?)\$replacement\$\)/g)]
    .map(([, routine, previous, replacement]) => ({ routine, previous, replacement }));
  ensure(patches.length === 8 && new Set(patches.map(patch => patch.routine)).size === 7, 'The reviewed function rewrite set differs.');
  return patches;
}

export function expectedTbdContractChanges(before, source) {
  const patches = tbdContractRewrites(source);
  return before.map(row => {
    let definition = row.definition;
    for (const patch of patches.filter(patch => patch.routine === row.proname)) {
      if (definition.split(patch.replacement).length === 2) continue;
      ensure(definition.split(patch.previous).length === 2, `The installed ${row.proname} definition differs from the reviewed source.`);
      definition = definition.replace(patch.previous, patch.replacement);
    }
    return { ...row, definition };
  });
}

async function targetFunctions(tx) {
  return plain(await tx`select p.proname,pg_get_functiondef(p.oid) as definition,p.prosecdef,p.proconfig,p.proacl::text as grants
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname=any(${functions}::text[]) order by p.proname`);
}

async function protectedState(tx) {
  const tables = await tx`select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p') order by c.relname`;
  ensure(tables.length && tables.every(row => /^[a-z_][a-z0-9_]*$/.test(row.relname)), 'Unexpected public tables.');
  const records = await tx.unsafe(tables.map(({ relname }) => `select '${relname}' as name,count(*)::text as count,md5(coalesce(string_agg(md5(to_jsonb(t)::text),',' order by md5(to_jsonb(t)::text)),'')) as digest from public."${relname}" t`).join(' union all ') + ' order by name');
  const otherFunctions = await tx`select p.oid::text,md5(to_jsonb(p)::text) as digest from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and not(p.proname=any(${functions}::text[])) order by p.oid`;
  const schema = await tx`select 'column' as kind,c.relname,a.attnum::text as identity,md5(to_jsonb(a)::text) as digest from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public'
    union all select 'trigger',c.relname,t.tgname,md5(to_jsonb(t)::text) from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public'
    union all select 'policy',c.relname,p.polname,md5(to_jsonb(p)::text) from pg_policy p join pg_class c on c.oid=p.polrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' order by kind,relname,identity`;
  const ledger = await tx`select version,name,md5(coalesce(statements::text,'')) as digest from supabase_migrations.schema_migrations where version<>${version} order by version`;
  return { records: fingerprint(records), functions: fingerprint(otherFunctions), schema: fingerprint(schema), ledger: fingerprint(ledger) };
}

async function preflight(tx, plan) {
  const required = await tx`select signature,to_regprocedure(signature) is not null as installed from unnest(${prerequisites}::text[]) signature`;
  ensure(required.every(row => row.installed), 'A contract or Skylight calculation prerequisite is missing.');
  const [ledger] = await tx`select name,statements from supabase_migrations.schema_migrations where version=${version}`;
  const applied = verifySkylightEngineerLedger(ledger, plan), targets = await targetFunctions(tx);
  ensure(targets.length === functions.length, 'The installed function set differs.');
  expectedTbdContractChanges(targets, plan.source);
  const [trigger] = await tx`select pg_get_functiondef('public.protect_contract_document_revision()'::regprocedure) as definition`;
  ensure(trigger.definition.includes("OLD.status in ('pending_approval','approved') and NEW.status=OLD.status and NEW.superseded_at is not null"), 'The contract revision trigger cannot preserve superseded unsigned copies.');
  return { applied, prerequisiteCount: required.length, changedFunctions: functions.length };
}

export async function runTbdSkylightContractMigration(args = process.argv.slice(2)) {
  const options = skylightEngineerArguments(args), plan = tbdSkylightContractPlan();
  ensure(process.cwd() === root, 'Run from the repository root.'); ensure(!options.sha || options.sha === plan.sha256, 'The reviewed migration SHA changed.');
  const environment = JSON.stringify(process.env), environmentFile = readFileSync(local('.env.local')), config = parseEnv(environmentFile.toString()); validateTarget(config);
  const { default: postgres } = await import(pathToFileURL(local('artifacts/sql-tools/node_modules/postgres/src/index.js')).href);
  const sql = postgres(config.DATABASE_URL, { ssl: 'require', max: 1, connect_timeout: 15, onnotice() {} });
  const directory = resolve(root, `artifacts/tbd-skylight-contract-migration-${Date.now()}-${randomUUID()}`); mkdirSync(directory, { mode: 0o700 });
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
          same(await protectedState(tx), before, 'Existing business records, notifications, schema or unrelated functions changed.');
          same(await targetFunctions(tx), expectedTbdContractChanges(targets, plan.source), 'Workflow definitions or permission metadata changed beyond the reviewed TBD contract guards.');
          // Run the exact SQL a second time to verify migration idempotence.
          await tx.unsafe(plan.body);
          same(await targetFunctions(tx), expectedTbdContractChanges(targets, plan.source), 'Repeated migration changed an installed workflow.');
          if (!initial.applied) await tx`insert into supabase_migrations.schema_migrations(version,name,statements) values(${version},${name},array[${plan.body}]::text[])`;
          result = { ...initial, existingBusinessRecordsUnchanged: true, unrelatedSchemaAndFunctionsUnchanged: true, functionPrivilegesUnchanged: true, reviewedWorkflowChangesOnly: true, idempotenceVerified: true };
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
        same(await sql.begin('read only', tx => targetFunctions(tx)), targets, 'Rehearsal workflow changes did not roll back.');
      }
      return { ...result, committed: apply, rollbackVerified: !apply };
    }
    const rehearsal = await execute(false), applied = options.apply ? await execute(true) : undefined;
    ensure(environment === JSON.stringify(process.env) && environmentFile.equals(readFileSync(local('.env.local'))), 'Environment configuration changed.');
    const report = { passed: true, committed, migrationVersion: version, migrationSha256: plan.sha256, rehearsal, ...(applied ? { applied } : {}), environmentUnchanged: true, directory: directory.slice(root.length + 1) }; save('report.json', report); return report;
  } catch (cause) {
    save('private-diagnostic.json', { message: cause?.message, code: cause?.code, where: cause?.where, detail: cause?.detail });
    throw new Error(`TBD Skylight contract migration failed; see ${directory.slice(root.length + 1)}. No credentials or business records are printed.`);
  } finally { await sql.end({ timeout: 5 }); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(await runTbdSkylightContractMigration())); }
  catch (cause) { console.error(cause.message); process.exitCode = 1; }
}
