import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, realpathSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { parseEnv } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { employeeChatArguments, employeeChatPlan, verifyEmployeeChatLedger, validateEmployeeChatTarget } from './apply-employee-chat-migration.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const adminSupportVersion = '20261210020000';
export const adminSupportName = 'chat_admin_support';
export const reviewedAdminSupportSha = 'd5ebc71a55cdf4e801c85f72dad7d4949b8cd32d649ec92c754dc3e76fd6fb66';
const rollback = new Error('Expected support migration rehearsal rollback');
class SupportMigrationError extends Error {}
const hash = value => createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex');
const ensure = (value, message) => { if (!value) throw new SupportMigrationError(message); };
const local = path => { const file = realpathSync(resolve(root, path)); ensure(file.startsWith(root + sep), 'Repository boundary mismatch.'); return file; };
const plain = rows => JSON.parse(JSON.stringify(rows));

export function adminSupportPlan() {
  const path = `supabase/migrations/${adminSupportVersion}_${adminSupportName}.sql`, source = readFileSync(local(path), 'utf8');
  ensure(hash(source) === reviewedAdminSupportSha, 'Reviewed support migration hash changed.');
  ensure(/^\s*begin;/i.test(source) && /\scommit;\s*$/i.test(source), 'Unexpected migration transaction.');
  const body = source.replace(/^\s*begin;\s*/i, '').replace(/\s*commit;\s*$/i, '');
  const definition = body.match(/create or replace function public\.chat_pair_allowed\(p_first uuid,\s*p_second uuid\) returns boolean\s+language sql stable security definer set search_path=public as \$\$([^]*?)\$\$;/i);
  ensure(definition && body.replace(definition[0], '').replace(/--[^\n]*/g, '').trim() === '', 'Only the reviewed contact authorization helper may change.');
  return { version: adminSupportVersion, name: adminSupportName, path, source, body, helperBody: definition[1].trim(), sha256: reviewedAdminSupportSha };
}

export async function supportProtectedState(tx, plan) {
  const inventory = await tx`select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p') order by c.relname`;
  ensure(inventory.length && inventory.every(row => /^[a-z_][a-z0-9_]*$/.test(row.relname)), 'Unexpected public table inventory.');
  const rows = await tx.unsafe(inventory.map(({ relname }) => `select '${relname}' name,count(*)::text count,md5(coalesce(string_agg(md5(to_jsonb(t)::text),',' order by md5(to_jsonb(t)::text)),'')) digest from public."${relname}" t`).join(' union all ') + ' order by name');
  const functions = await tx`select p.oid::text,md5(to_jsonb(p)::text) digest from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.oid<>'public.chat_pair_allowed(uuid,uuid)'::regprocedure order by p.oid`;
  const schema = await tx`select 'column' kind,c.oid::text object,a.attnum::text identity,md5(to_jsonb(a)::text) digest from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public'
    union all select 'relation',c.oid::text,c.relname,md5((to_jsonb(c)-'relpages'-'reltuples'-'relallvisible'-'relallfrozen')::text) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public'
    union all select 'policy',c.oid::text,p.polname,md5(to_jsonb(p)::text) from pg_policy p join pg_class c on c.oid=p.polrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public'
    union all select 'trigger',c.oid::text,t.tgname,md5(to_jsonb(t)::text) from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' order by kind,object,identity`;
  const storage = await tx`select 'bucket' kind,id::text identity,md5(to_jsonb(b)::text) digest from storage.buckets b
    union all select 'object',id::text,md5(to_jsonb(o)::text) from storage.objects o
    union all select 'policy',polname,md5(to_jsonb(p)::text) from pg_policy p where polrelid='storage.objects'::regclass order by kind,identity`;
  const ledger = await tx`select version,name,md5(coalesce(statements::text,'')) digest from supabase_migrations.schema_migrations where version<>${plan.version} order by version`;
  const publications = await tx`select pubname,schemaname,tablename from pg_publication_tables order by pubname,schemaname,tablename`;
  return { tables: inventory.length, records: hash(plain(rows)), functions: hash(plain(functions)), schema: hash(plain(schema)), storage: hash(plain(storage)), ledger: hash(plain(ledger)), publications: hash(plain(publications)) };
}

async function helper(tx) {
  const [row] = await tx`select p.prosrc source,md5((to_jsonb(p)-'prosrc')::text) metadata from pg_proc p where p.oid='public.chat_pair_allowed(uuid,uuid)'::regprocedure`;
  ensure(row, 'The contact authorization helper is missing.'); return row;
}

async function inspect(tx, plan) {
  const original = employeeChatPlan();
  const [baseLedger] = await tx`select name,statements from supabase_migrations.schema_migrations where version=${original.version}`;
  ensure(verifyEmployeeChatLedger(baseLedger, original), 'The original chat migration must already be installed.');
  const [entry] = await tx`select name,statements from supabase_migrations.schema_migrations where version=${plan.version}`;
  const applied = verifyEmployeeChatLedger(entry, plan);
  const oldBody = original.source.match(/create function public\.chat_pair_allowed\([^]*?as \$\$([^]*?)\$\$;/)?.[1].trim();
  const current = await helper(tx);
  ensure(current.source.trim() === (applied ? plan.helperBody : oldBody), 'The installed helper differs from the reviewed migration chain.');
  return { applied, helperMetadata: current.metadata };
}

export async function verifySupportPolicy(tx, plan) {
  ensure((await helper(tx)).source.trim() === plan.helperBody, 'The installed support policy differs from review.');
  const [checks] = await tx`select
    (select count(*)::integer from public.profiles where role::text='Admin' and is_active and status='Active') active_admins,
    (select count(*)::integer from public.profiles a cross join public.profiles e where a.role::text='Admin' and a.is_active and a.status='Active'
      and e.is_active and e.status='Active' and e.role::text<>'Company Owner' and a.id<>e.id
      and not(public.chat_pair_allowed(a.id,e.id) and public.chat_pair_allowed(e.id,a.id))) denied_support_pairs,
    (select count(*)::integer from public.profiles a cross join public.profiles e where a.role::text='Company Owner'
      and (public.chat_pair_allowed(a.id,e.id) or public.chat_pair_allowed(e.id,a.id))) visible_owner_pairs,
    (select count(*)::integer from public.profiles a cross join public.profiles e where a.id<e.id and a.role::text not in ('Admin','Company Owner') and e.role::text not in ('Admin','Company Owner')
      and not exists(select 1 from public.chat_contacts_allowed p where p.user_low=a.id and p.user_high=e.id)
      and public.chat_pair_allowed(a.id,e.id)) unexpected_employee_pairs`;
  ensure(checks.active_admins > 0 && !checks.denied_support_pairs && !checks.visible_owner_pairs && !checks.unexpected_employee_pairs, 'Automatic support or owner/employee restrictions failed verification.');
  return { activeAdmins: checks.active_admins, automaticMutualSupportVerified: true, ownerHidden: true, ordinaryEmployeePermissionsPreserved: true };
}

export async function runAdminSupportMigration(args = process.argv.slice(2)) {
  const options = employeeChatArguments(args), plan = adminSupportPlan();
  ensure(process.cwd() === root, 'Run from the repository root.');
  ensure(!options.sha || options.sha === plan.sha256, 'Reviewed source hash mismatch.');
  const environment = JSON.stringify(process.env), originalConfig = readFileSync(local('.env.local'));
  const config = parseEnv(originalConfig.toString()); validateEmployeeChatTarget(config);
  const { default: postgres } = await import(pathToFileURL(local('artifacts/sql-tools/node_modules/postgres/src/index.js')).href);
  const sql = postgres(config.DATABASE_URL, { ssl: 'require', max: 1, connect_timeout: 15, onnotice() {} });
  const directory = resolve(root, `artifacts/chat-admin-support-migration-${Date.now()}-${randomUUID()}`); mkdirSync(directory, { mode: 0o700 });
  const save = (name, value) => writeFileSync(resolve(directory, name), JSON.stringify(value, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  let committed = false, phase = 'inspect';
  try {
    if (options.inspect) {
      const state = await sql.begin('read only', tx => inspect(tx, plan));
      const report = { passed: true, committed: false, mode: 'read-only-inspection', ...state, migrationVersion: plan.version, migrationSha256: plan.sha256, directory: directory.slice(root.length + 1) };
      save('report.json', report); return report;
    }
    async function execute(apply) {
      let result;
      try {
        await sql.begin('isolation level repeatable read', async tx => {
          await tx`set local lock_timeout='10s'`; await tx`set local statement_timeout='120s'`;
          await tx`select pg_advisory_xact_lock(hashtextextended('alumex-migration-deployment',0))`;
          phase = apply ? 'apply' : 'rehearsal';
          const state = await inspect(tx, plan), before = await supportProtectedState(tx, plan);
          if (!state.applied) await tx.unsafe(plan.body);
          const policy = await verifySupportPolicy(tx, plan);
          ensure((await helper(tx)).metadata === state.helperMetadata, 'Helper identity, grants or security properties changed.');
          ensure(hash(await supportProtectedState(tx, plan)) === hash(before), 'Existing messages, files, business records, schema or other functions changed.');
          if (!state.applied) await tx`insert into supabase_migrations.schema_migrations(version,name,statements) values(${plan.version},${plan.name},array[${plan.body}]::text[])`;
          if (apply) await tx`notify pgrst,'reload schema'`;
          result = { alreadyApplied: state.applied, ...policy, protectedTables: before.tables, existingDataUnchanged: true, helperSecurityUnchanged: true };
          if (!apply) throw rollback;
        });
      } catch (error) { if (error !== rollback) throw error; }
      if (apply) committed = !result.alreadyApplied;
      await sql.begin('read only', tx => inspect(tx, plan));
      return { ...result, committed: apply && !result.alreadyApplied, rollbackVerified: !apply };
    }
    const rehearsal = await execute(false), applied = options.apply ? await execute(true) : undefined;
    ensure(environment === JSON.stringify(process.env) && originalConfig.equals(readFileSync(local('.env.local'))), 'Environment configuration changed.');
    const report = { passed: true, committed, mode: applied ? 'applied' : 'rollback-rehearsal', migrationVersion: plan.version, migrationSha256: plan.sha256, rehearsal, ...(applied ? { applied } : {}), environmentUnchanged: true, directory: directory.slice(root.length + 1) };
    save('report.json', report); return report;
  } catch (error) {
    const report = { passed: false, committed, phase, message: error instanceof SupportMigrationError ? error.message : 'Database operation failed.', code: /^[A-Z_0-9]{1,64}$/.test(error?.code ?? '') ? error.code : undefined };
    save('failure.json', report);
    throw new Error(`Support migration failed during ${phase}; no credentials or message contents are printed. Evidence: ${directory.slice(root.length + 1)}`);
  } finally { await sql.end({ timeout: 5 }); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(await runAdminSupportMigration())); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
