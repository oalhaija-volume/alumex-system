import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { parseEnv } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const employeeChatVersion = '20261210010000';
export const employeeChatName = 'employee_chat';
export const reviewedEmployeeChatSha = 'e7080f49148ab1fcedfa09f4d6fffaac49f616f113b770d26fd970fb792b183d';
const tables = ['chat_settings', 'chat_contacts_allowed', 'chat_monitors', 'chat_conversations', 'chat_participants', 'chat_messages', 'chat_attachments', 'chat_upload_budgets', 'chat_monitor_audit'];
const published = ['chat_conversations', 'chat_messages', 'chat_participants'];
const participantTables = ['chat_conversations', 'chat_messages', 'chat_participants', 'chat_attachments'];
const serviceRpcs = ['chat_finalize_attachment', 'chat_abandon_attachment', 'chat_orphan_candidates', 'chat_finish_cleanup'];
const rollback = new Error('Expected employee chat migration rehearsal rollback');
class MigrationError extends Error {}
const ensure = (condition, message) => { if (!condition) throw new MigrationError(message); };
const hash = value => createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex');
const plain = value => JSON.parse(JSON.stringify(value));
function local(path) { const file = realpathSync(resolve(root, path)); ensure(file.startsWith(root + sep), 'Files must remain inside this repository.'); return file; }

export function employeeChatArguments(args) {
  const options = { apply: false, inspect: false };
  for (const argument of args) {
    if (argument === '--apply') { ensure(!options.apply, 'Duplicate apply flag.'); options.apply = true; }
    else if (argument === '--inspect') { ensure(!options.inspect, 'Duplicate inspection flag.'); options.inspect = true; }
    else if (/^--sha=[a-f0-9]{64}$/.test(argument)) { ensure(!options.sha, 'Duplicate reviewed source hash.'); options.sha = argument.slice(6); }
    else throw new MigrationError('Use --inspect, no arguments for rollback rehearsal, or --apply --sha=<reviewed SHA-256>.');
  }
  ensure(!options.apply || options.sha, 'Apply requires the reviewed migration SHA-256.');
  ensure(!(options.apply && options.inspect), 'Inspection cannot apply a migration.');
  return options;
}

export function employeeChatPlan() {
  const path = `supabase/migrations/${employeeChatVersion}_${employeeChatName}.sql`, source = readFileSync(local(path), 'utf8');
  ensure(hash(source) === reviewedEmployeeChatSha, 'The pinned employee chat migration source changed.');
  ensure(/^\s*begin;/i.test(source) && /\scommit;\s*$/i.test(source), 'Migration outer transaction differs from review.');
  const body = source.replace(/^\s*begin;\s*/i, '').replace(/\s*commit;\s*$/i, '');
  ensure(!/^\s*(?:begin|commit|rollback)\s*;/im.test(body), 'Migration cannot close its containing transaction.');
  return { version: employeeChatVersion, name: employeeChatName, path, source, body, sha256: reviewedEmployeeChatSha };
}

export function verifyEmployeeChatLedger(entry, plan) {
  ensure(!entry || entry.name === plan.name && entry.statements?.length === 1 && entry.statements[0] === plan.body, 'The migration ledger differs from the pinned source.');
  return Boolean(entry);
}

export function validateEmployeeChatTarget(config) {
  ensure(config.DATABASE_URL && config.NEXT_PUBLIC_SUPABASE_URL, 'Repository database configuration is incomplete.');
  let database, service;
  try { database = new URL(config.DATABASE_URL); service = new URL(config.NEXT_PUBLIC_SUPABASE_URL); }
  catch { throw new MigrationError('Repository database configuration is invalid.'); }
  const reference = 'uxbwmufyllwabqtjpain';
  ensure(service.protocol === 'https:' && service.hostname === `${reference}.supabase.co`
    && ['postgres:', 'postgresql:'].includes(database.protocol)
    && (database.hostname === `db.${reference}.supabase.co`
      || database.hostname.endsWith('.pooler.supabase.com') && decodeURIComponent(database.username) === `postgres.${reference}`),
  'Database target does not match this repository Alumex Supabase project.');
}

async function inspect(tx, plan) {
  const columns = await tx`select column_name from information_schema.columns where table_schema='public' and table_name='profiles'
    and column_name=any(${['id', 'full_name', 'username', 'role', 'is_active', 'status']}::text[])`;
  ensure(columns.length === 6, 'Employee profile prerequisites are missing.');
  const ledgerColumns = await tx`select column_name from information_schema.columns where table_schema='supabase_migrations' and table_name='schema_migrations'
    and column_name=any(${['version', 'name', 'statements']}::text[])`;
  ensure(ledgerColumns.length === 3, 'Supabase migration ledger prerequisites are missing.');
  const [required] = await tx`select to_regclass('storage.buckets') is not null as buckets,to_regclass('storage.objects') is not null as objects,
    to_regprocedure('auth.uid()') is not null as identity,to_regprocedure('auth.role()') is not null as role,
    exists(select 1 from pg_publication where pubname='supabase_realtime') as realtime,
    exists(select 1 from pg_enum e join pg_type t on t.oid=e.enumtypid join pg_namespace n on n.oid=t.typnamespace where n.nspname='public' and t.typname='app_role' and e.enumlabel='Company Owner') as owner_role`;
  ensure(Object.values(required).every(Boolean), 'Private storage, session identity, owner role or Realtime prerequisites are missing.');
  const [ledger] = await tx`select name,statements from supabase_migrations.schema_migrations where version=${plan.version}`;
  const applied = verifyEmployeeChatLedger(ledger, plan);
  const objects = await tx`select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname=any(${tables}::text[])`;
  const functions = await tx`select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and left(p.proname,5)='chat_'`;
  const [bucket] = await tx`select count(*)::integer count from storage.buckets where id='employee-chat'`;
  const [guard] = await tx`select count(*)::integer count from pg_policy where polrelid='storage.objects'::regclass and polname='employee_chat_private_guard'`;
  ensure(applied || !objects.length && !functions.length && !bucket.count && !guard.count, 'Unrecorded employee chat objects already exist.');
  const [admins] = await tx`select count(*)::integer count from public.profiles where role::text='Admin' and is_active and status='Active'`;
  ensure(applied || admins.count > 0, 'No active Admin profile is available to receive the explicit initial monitoring permission.');
  return { applied, activeAdminProfiles: admins.count, realtimeAvailable: true };
}

export async function employeeChatProtectedState(tx, plan) {
  const inventory = await tx`select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public'
    and c.relkind in ('r','p') and not(c.relname=any(${tables}::text[])) order by c.relname`;
  ensure(inventory.length && inventory.every(row => /^[a-z_][a-z0-9_]*$/.test(row.relname)), 'Unexpected existing public table inventory.');
  const records = await tx.unsafe(inventory.map(({ relname }) => `select '${relname}' as name,count(*)::text as count,md5(coalesce(string_agg(md5(to_jsonb(t)::text),',' order by md5(to_jsonb(t)::text)),'')) as digest from public."${relname}" t`).join(' union all ') + ' order by name');
  const functions = await tx`select p.oid::text,md5(to_jsonb(p)::text) digest from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and left(p.proname,5)<>'chat_' order by p.oid`;
  const schema = await tx`select 'column' kind,c.relname,a.attnum::text identity,md5(to_jsonb(a)::text) digest from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and not(c.relname=any(${tables}::text[])) and not exists(select 1 from pg_index i join pg_class t on t.oid=i.indrelid where i.indexrelid=c.oid and t.relname=any(${tables}::text[]))
    and not exists(select 1 from pg_depend d join pg_class owner on owner.oid=d.refobjid where d.classid='pg_class'::regclass and d.objid=c.oid and d.refclassid='pg_class'::regclass and owner.relname=any(${tables}::text[]))
    union all select 'trigger',c.relname,t.tgname,md5(to_jsonb(t)::text) from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and not(c.relname=any(${tables}::text[])) and not exists(select 1 from pg_constraint k join pg_class c2 on c2.oid=k.conrelid where k.oid=t.tgconstraint and c2.relname=any(${tables}::text[]))
    union all select 'policy',c.relname,p.polname,md5(to_jsonb(p)::text) from pg_policy p join pg_class c on c.oid=p.polrelid join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and not(c.relname=any(${tables}::text[])) order by kind,relname,identity`;
  const storage = await tx`select 'bucket' kind,id::text identity,md5(to_jsonb(b)::text) digest from storage.buckets b where id<>'employee-chat'
    union all select 'object',id::text,md5(to_jsonb(o)::text) from storage.objects o
    union all select 'policy',p.polname,md5(to_jsonb(p)::text) from pg_policy p where polrelid='storage.objects'::regclass and polname<>'employee_chat_private_guard' order by kind,identity`;
  const ledger = await tx`select version,name,md5(coalesce(statements::text,'')) digest from supabase_migrations.schema_migrations where version<>${plan.version} order by version`;
  const publications = await tx`select pubname,schemaname,tablename from pg_publication_tables where not(schemaname='public' and tablename=any(${published}::text[])) order by pubname,schemaname,tablename`;
  return { businessTables: inventory.length, records: hash(plain(records)), functions: hash(plain(functions)), schema: hash(plain(schema)), storage: hash(plain(storage)), ledger: hash(plain(ledger)), publications: hash(plain(publications)) };
}

export async function verifyEmployeeChatInstalled(tx, plan) {
  const installed = await tx`select c.relname,c.relrowsecurity,
    has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') anonymous_access,
    has_table_privilege('authenticated',c.oid,'SELECT') participant_select,
    has_table_privilege('authenticated',c.oid,'INSERT,UPDATE,DELETE,TRUNCATE') browser_write,
    has_table_privilege('service_role',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') service_direct
    from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname=any(${tables}::text[]) order by c.relname`;
  ensure(installed.length === tables.length && installed.every(row => row.relrowsecurity && !row.anonymous_access && !row.browser_write && !row.service_direct
    && row.participant_select === participantTables.includes(row.relname)), 'Chat table RLS or direct privileges differ from review.');
  const expectedFunctions = [...plan.source.matchAll(/create function public\.(chat_\w+)\([^]*?as \$\$([^]*?)\$\$;/g)];
  const routines = await tx`select p.proname,p.prosrc,p.prosecdef,p.proconfig,
    has_function_privilege('anon',p.oid,'EXECUTE') anonymous_access,
    has_function_privilege('authenticated',p.oid,'EXECUTE') browser_access,
    has_function_privilege('service_role',p.oid,'EXECUTE') service_access
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and left(p.proname,5)='chat_' order by p.proname`;
  ensure(routines.length === expectedFunctions.length, 'Chat function inventory differs from review.');
  const browserRpcs = new Set(plan.source.slice(plan.source.indexOf('grant execute on function public.chat_can_read')).split(' to authenticated;')[0].match(/chat_\w+(?=\()/g));
  for (const [, name, body] of expectedFunctions) {
    const row = routines.find(item => item.proname === name);
    ensure(row?.prosrc.trim() === body.trim() && row.prosecdef && row.proconfig?.includes('search_path=public') && !row.anonymous_access
      && row.browser_access === browserRpcs.has(name) && row.service_access === serviceRpcs.includes(name), 'A chat function body, grants or search path differs from review.');
  }
  const [bucket] = await tx`select public,file_size_limit,allowed_mime_types from storage.buckets where id='employee-chat'`;
  ensure(bucket && !bucket.public && Number(bucket.file_size_limit) === 3670016 && hash([...bucket.allowed_mime_types].sort()) === hash(['application/pdf', 'image/jpeg', 'audio/webm', 'audio/ogg', 'audio/mp4'].sort()), 'Private chat storage configuration differs from review.');
  const [guard] = await tx`select polpermissive,polcmd,pg_get_expr(polqual,polrelid) expression,pg_get_expr(polwithcheck,polrelid) write_expression from pg_policy where polrelid='storage.objects'::regclass and polname='employee_chat_private_guard'`;
  ensure(guard && !guard.polpermissive && guard.polcmd === '*' && guard.expression.includes('employee-chat') && guard.write_expression.includes('employee-chat'), 'Private chat storage restrictive guard is missing.');
  const changes = await tx`select tablename from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename=any(${published}::text[])`;
  ensure(changes.length === published.length, 'Chat Realtime publication is incomplete.');
  const policies = await tx`select p.polname,p.polcmd,p.polpermissive,c.relname,pg_get_expr(p.polqual,p.polrelid) expression from pg_policy p join pg_class c on c.oid=p.polrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname=any(${tables}::text[]) order by p.polname`;
  ensure(policies.length === 4 && policies.every(row => row.polcmd === 'r' && row.polpermissive && participantTables.includes(row.relname) && row.expression.includes('chat_can_read')), 'Participant-only chat read policies differ from review.');
  return { tables: installed.length, functions: routines.length, participantReadPolicies: policies.length, privateBucketVerified: true, realtimeTables: changes.length };
}

export async function runEmployeeChatMigration(args = process.argv.slice(2)) {
  const options = employeeChatArguments(args), plan = employeeChatPlan();
  ensure(process.cwd() === root, 'Run the migration from this repository root.');
  ensure(!options.sha || options.sha === plan.sha256, 'The supplied reviewed SHA-256 differs from the pinned migration.');
  const environment = JSON.stringify(process.env), originalConfig = readFileSync(local('.env.local'));
  const config = parseEnv(originalConfig.toString()); validateEmployeeChatTarget(config);
  const { default: postgres } = await import(pathToFileURL(local('artifacts/sql-tools/node_modules/postgres/src/index.js')).href);
  const sql = postgres(config.DATABASE_URL, { ssl: 'require', max: 1, connect_timeout: 15, onnotice() {} });
  const directory = resolve(root, `artifacts/employee-chat-migration-${Date.now()}-${randomUUID()}`); mkdirSync(directory, { mode: 0o700 });
  const save = (name, value) => writeFileSync(resolve(directory, name), JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  let committed = false, phase = 'preflight';
  try {
    if (options.inspect) {
      const state = await sql.begin('read only', async tx => { await tx`set local statement_timeout='30s'`; return inspect(tx, plan); });
      const report = { passed: true, mode: 'read-only-inspection', committed: false, migrationVersion: plan.version, migrationSha256: plan.sha256, ...state, directory: directory.slice(root.length + 1) };
      save('report.json', report); return report;
    }
    async function execute(apply) {
      let result, previouslyApplied;
      try {
        await sql.begin('isolation level repeatable read', async tx => {
          await tx`set local lock_timeout='10s'`; await tx`set local statement_timeout='120s'`;
          await tx`select pg_advisory_xact_lock(hashtextextended('alumex-migration-deployment',0))`;
          phase = `${apply ? 'apply' : 'rehearsal'}-preflight`;
          const state = await inspect(tx, plan); previouslyApplied = state.applied;
          const before = await employeeChatProtectedState(tx, plan);
          phase = `${apply ? 'apply' : 'rehearsal'}-schema`;
          if (!state.applied) await tx.unsafe(plan.body);
          const installed = await verifyEmployeeChatInstalled(tx, plan);
          const after = await employeeChatProtectedState(tx, plan);
          ensure(hash(before) === hash(after), 'Existing business rows, schema, storage, functions or unrelated migration records changed.');
          if (!state.applied) await tx`insert into supabase_migrations.schema_migrations(version,name,statements) values(${plan.version},${plan.name},array[${plan.body}]::text[])`;
          if (apply) await tx`notify pgrst,'reload schema'`;
          result = { ...state, ...installed, businessTablesVerified: before.businessTables, existingDataAndSchemaUnchanged: true, protectedStateSha256: hash(before) };
          if (!apply) throw rollback;
        });
      } catch (error) { if (error !== rollback) throw error; }
      if (apply) committed = !previouslyApplied;
      phase = 'transaction-readback';
      const [ledger] = await sql`select name,statements from supabase_migrations.schema_migrations where version=${plan.version}`;
      if (apply || previouslyApplied) {
        ensure(verifyEmployeeChatLedger(ledger, plan), 'Migration ledger readback differs.');
        await sql.begin('read only', tx => verifyEmployeeChatInstalled(tx, plan));
      } else {
        ensure(!ledger, 'The rehearsal ledger did not roll back.');
        await sql.begin('read only', tx => inspect(tx, plan));
      }
      return { ...result, committed: apply && !previouslyApplied, rollbackVerified: !apply };
    }
    const rehearsal = await execute(false), applied = options.apply ? await execute(true) : undefined;
    ensure(environment === JSON.stringify(process.env) && originalConfig.equals(readFileSync(local('.env.local'))), 'Environment configuration changed.');
    const report = { passed: true, committed, mode: applied ? applied.applied ? 'already-applied' : 'applied' : 'rollback-rehearsal', migrationVersion: plan.version, migrationSha256: plan.sha256,
      rehearsal, ...(applied ? { applied } : {}), environmentUnchanged: true, directory: directory.slice(root.length + 1) };
    save('report.json', report); return report;
  } catch (error) {
    const metadata = Object.fromEntries([['code', error?.code], ['constraint', error?.constraint_name], ['routine', error?.routine]].filter(([, value]) => typeof value === 'string' && /^[A-Za-z_0-9]{1,128}$/.test(value)));
    const message = error instanceof MigrationError ? error.message : 'Database operation failed; no credentials or business records are printed.';
    save('failure.json', { passed: false, committed, phase, message, ...metadata });
    throw new MigrationError(`${message} Phase: ${phase}. Evidence: ${directory.slice(root.length + 1)}`);
  } finally { await sql.end({ timeout: 5 }); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(await runEmployeeChatMigration())); }
  catch (error) { console.error(error instanceof MigrationError ? error.message : 'Employee chat migration failed; no credentials are printed.'); process.exitCode = 1; }
}
