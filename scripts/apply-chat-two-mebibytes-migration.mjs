import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, realpathSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { parseEnv } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { employeeChatArguments, employeeChatPlan, verifyEmployeeChatLedger, validateEmployeeChatTarget } from './apply-employee-chat-migration.mjs';
import { adminSupportPlan } from './apply-chat-admin-support-migration.mjs';
import { generalFilesPlan } from './apply-chat-general-files-migration.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const twoMiBVersion = '20261210040000';
export const twoMiBName = 'chat_two_mebibytes';
export const reviewedTwoMiBSha = 'd3520d48bfed638a7e3a6e45a0b70076d3aa5ebf84abe4cc0323b5b6ccdd8556';
const replacements = ['chat_send', 'chat_admin_limits', 'chat_bootstrap'];
const changed = replacements;
const rollback = new Error('Expected two-mebibyte migration rehearsal rollback');
class TwoMiBMigrationError extends Error {}
const ensure = (condition, message) => { if (!condition) throw new TwoMiBMigrationError(message); };
const hash = value => createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex');
const plain = value => JSON.parse(JSON.stringify(value));
const local = path => { const file = realpathSync(resolve(root, path)); ensure(file.startsWith(root + sep), 'Repository boundary mismatch.'); return file; };

function definitions(source) {
  return [...source.matchAll(/create(?: or replace)? function public\.(chat_\w+)\(([^)]*)\) returns jsonb\s+language plpgsql( stable)? security definer set search_path=public as \$\$([^]*?)\$\$;/g)]
    .map(([, name, args, stable, body]) => ({ name, signature: `public.${name}(${args.split(',').filter(argument => argument.trim()).map(argument => argument.trim().split(/\s+/)[1]).join(',')})`, stable: Boolean(stable), body: body.trim() }));
}

export function twoMiBPlan() {
  const path = `supabase/migrations/${twoMiBVersion}_${twoMiBName}.sql`, source = readFileSync(local(path), 'utf8');
  ensure(hash(source) === reviewedTwoMiBSha, 'Reviewed two-mebibyte migration hash changed.');
  ensure(/^\s*begin;/i.test(source) && /\scommit;\s*$/i.test(source), 'Unexpected migration transaction.');
  const body = source.replace(/^\s*begin;\s*/i, '').replace(/\s*commit;\s*$/i, '');
  ensure(!/^\s*(?:begin|commit|rollback)\s*;/im.test(body), 'Migration cannot close its containing transaction.');
  const routines = definitions(source);
  ensure(routines.length === changed.length && hash(routines.map(item => item.name).sort()) === hash([...changed].sort()), 'Only the reviewed three chat routines may change.');
  return { version: twoMiBVersion, name: twoMiBName, path, source, body, routines, sha256: reviewedTwoMiBSha };
}

export async function twoMiBProtectedState(tx, plan) {
  const tables = await tx`select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p') order by c.relname`;
  ensure(tables.length && tables.every(row => /^[a-z_][a-z0-9_]*$/.test(row.relname)), 'Unexpected public table inventory.');
  const records = await tx.unsafe(tables.map(({ relname }) => {
    const row = relname === 'chat_settings' ? "to_jsonb(t)-'file_bytes'-'voice_bytes'" : 'to_jsonb(t)';
    return `select '${relname}' name,count(*)::text count,md5(coalesce(string_agg(md5((${row})::text),',' order by md5((${row})::text)),'')) digest from public."${relname}" t`;
  }).join(' union all ') + ' order by name');
  const functions = await tx`select p.oid::text,md5(to_jsonb(p)::text) digest from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and not(p.proname=any(${changed}::text[])) order by p.oid`;
  const schema = await tx`select 'column' kind,c.oid::text object,a.attnum::text identity,md5(to_jsonb(a)::text) digest from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public'
    union all select 'relation',c.oid::text,c.relname,md5((to_jsonb(c)-'relpages'-'reltuples'-'relallvisible'-'relallfrozen')::text) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public'
    union all select 'policy',c.oid::text,p.polname,md5(to_jsonb(p)::text) from pg_policy p join pg_class c on c.oid=p.polrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public'
    union all select 'trigger',c.oid::text,t.tgname,md5(to_jsonb(t)::text) from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public'
    union all select 'index',c.oid::text,c.relname,md5(to_jsonb(i)::text) from pg_index i join pg_class c on c.oid=i.indexrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public'
    union all select 'constraint',c.oid::text,k.conname,md5(to_jsonb(k)::text) from pg_constraint k join pg_class c on c.oid=k.conrelid join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='public' and not(c.relname='chat_settings' and k.conname in('chat_settings_file_bytes_check','chat_settings_voice_bytes_check'))
    union all select 'default',c.oid::text,a.attname,md5(to_jsonb(d)::text) from pg_attrdef d join pg_class c on c.oid=d.adrelid join pg_attribute a on a.attrelid=d.adrelid and a.attnum=d.adnum join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='public' and not(c.relname='chat_settings' and a.attname in('file_bytes','voice_bytes')) order by kind,object,identity`;
  const storage = await tx`select 'bucket' kind,id::text identity,md5((case when id='employee-chat' then to_jsonb(b)-'file_size_limit' else to_jsonb(b) end)::text) digest from storage.buckets b
    union all select 'object',id::text,md5(to_jsonb(o)::text) from storage.objects o
    union all select 'policy',polname,md5(to_jsonb(p)::text) from pg_policy p where polrelid='storage.objects'::regclass order by kind,identity`;
  const ledger = await tx`select version,name,md5(coalesce(statements::text,'')) digest from supabase_migrations.schema_migrations where version<>${plan.version} order by version`;
  const publications = await tx`select pubname,schemaname,tablename from pg_publication_tables order by pubname,schemaname,tablename`;
  return { tables: tables.length, records: hash(plain(records)), functions: hash(plain(functions)), schema: hash(plain(schema)), storage: hash(plain(storage)), ledger: hash(plain(ledger)), publications: hash(plain(publications)) };
}

export async function twoMiBReplacementMetadata(tx) {
  return plain(await tx`select p.oid::text,p.proname,md5((to_jsonb(p)-'prosrc')::text) metadata from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname=any(${replacements}::text[]) order by p.proname`);
}

function allDefinitions(source) {
  return [...source.matchAll(/create(?: or replace)? function public\.(chat_\w+)\([^]*?as \$\$([^]*?)\$\$;/g)].map(([, name, body]) => [name, body.trim()]);
}

async function verifyRoutines(tx, plan, applied) {
  const base = employeeChatPlan(), support = adminSupportPlan(), general = generalFilesPlan();
  const expected = new Map([base.source, support.source, general.source, ...(applied ? [plan.source] : [])].flatMap(allDefinitions));
  const browser = new Set(base.source.slice(base.source.indexOf('grant execute on function public.chat_can_read')).split(' to authenticated;')[0].match(/chat_\w+(?=\()/g));
  browser.add('chat_upload_attachment');
  const service = new Set(['chat_finalize_attachment', 'chat_abandon_attachment', 'chat_orphan_candidates', 'chat_finish_cleanup', 'chat_finalize_uploaded_attachment']);
  const rows = await tx`select p.proname,p.prosrc,p.prosecdef,p.proconfig,
    has_function_privilege('anon',p.oid,'EXECUTE') anonymous_access,has_function_privilege('authenticated',p.oid,'EXECUTE') browser_access,has_function_privilege('service_role',p.oid,'EXECUTE') service_access
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and left(p.proname,5)='chat_' order by p.proname`;
  ensure(rows.length === expected.size, 'The chat routine inventory differs from the pinned migration chain.');
  for (const row of rows) ensure(expected.get(row.proname) === row.prosrc.trim() && row.prosecdef && row.proconfig?.includes('search_path=public')
    && !row.anonymous_access && row.browser_access === browser.has(row.proname) && row.service_access === service.has(row.proname), 'A chat function body, grants or security setting differs from the reviewed chain.');
  return rows.length;
}

export async function inspectTwoMiB(tx, plan) {
  for (const previous of [employeeChatPlan(), adminSupportPlan(), generalFilesPlan()]) {
    const [entry] = await tx`select name,statements from supabase_migrations.schema_migrations where version=${previous.version}`;
    ensure(verifyEmployeeChatLedger(entry, previous), 'A prerequisite migration is missing or differs from its pinned source.');
  }
  const [entry] = await tx`select name,statements from supabase_migrations.schema_migrations where version=${plan.version}`;
  const applied = verifyEmployeeChatLedger(entry, plan);
  await verifyRoutines(tx, plan, applied);
  const [bucket] = await tx`select public,allowed_mime_types,file_size_limit from storage.buckets where id='employee-chat'`;
  ensure(bucket?.public === false && bucket.allowed_mime_types === null && Number(bucket.file_size_limit) === (applied ? 2097152 : 5242880), 'The private general-file bucket differs from the migration chain.');
  return { applied, replacementMetadata: await twoMiBReplacementMetadata(tx) };
}

export async function verifyTwoMiBInstalled(tx, plan, requireDefaultSettings = false) {
  const routines = await verifyRoutines(tx, plan, true);
  const [settings] = await tx`select file_bytes,voice_bytes,voice_seconds from public.chat_settings where singleton`;
  ensure(settings && settings.file_bytes >= 1024 && settings.file_bytes <= 2097152 && settings.voice_bytes >= 1024 && settings.voice_bytes <= 2097152
    && settings.voice_seconds >= 1 && settings.voice_seconds <= 300 && (!requireDefaultSettings || settings.file_bytes === 2097152 && settings.voice_bytes === 2097152), 'Configured file limits differ from the reviewed two-mebibyte change.');
  const defaults = await tx`select a.attname,pg_get_expr(d.adbin,d.adrelid) expression from pg_attrdef d join pg_attribute a on a.attrelid=d.adrelid and a.attnum=d.adnum where d.adrelid='public.chat_settings'::regclass and a.attname in('file_bytes','voice_bytes')`;
  ensure(defaults.length === 2 && defaults.every(row => row.expression === '2097152'), 'File limit defaults differ from review.');
  const constraints = await tx`select k.conname,k.convalidated,pg_get_expr(k.conbin,k.conrelid) expression from pg_constraint k where k.conrelid='public.chat_settings'::regclass and k.conname in('chat_settings_file_bytes_check','chat_settings_voice_bytes_check')`;
  ensure(constraints.length === 2 && constraints.every(row => row.convalidated && row.expression.includes('2097152')), 'Reviewed two-mebibyte setting constraints are missing.');
  const [historical] = await tx`select pg_get_expr(conbin,conrelid) expression from pg_constraint where conrelid='public.chat_attachments'::regclass and conname='chat_attachments_bytes_check'`;
  ensure(historical?.expression.includes('5242880'), 'Existing saved five-mebibyte attachments must remain valid.');
  const [bucket] = await tx`select public,file_size_limit,allowed_mime_types from storage.buckets where id='employee-chat'`;
  ensure(bucket?.public === false && Number(bucket.file_size_limit) === 2097152 && bucket.allowed_mime_types === null, 'Private two-mebibyte storage configuration differs from review.');
  const [guard] = await tx`select polpermissive,polcmd,pg_get_expr(polqual,polrelid) expression,pg_get_expr(polwithcheck,polrelid) write_expression from pg_policy where polrelid='storage.objects'::regclass and polname='employee_chat_private_guard'`;
  ensure(guard && !guard.polpermissive && guard.polcmd === '*' && guard.expression.includes('employee-chat') && guard.write_expression.includes('employee-chat'), 'The private storage guard is missing.');
  return { functions: routines, replacedFunctions: 3, privateBucketVerified: true, maximumFileBytes: 2097152, generalFilesEnabled: true, savedLargerAttachmentsPreserved: true, notificationSnapshotAvailable: true };
}

export async function runTwoMiBMigration(args = process.argv.slice(2)) {
  const options = employeeChatArguments(args), plan = twoMiBPlan();
  ensure(process.cwd() === root, 'Run the migration from this repository root.'); ensure(!options.sha || options.sha === plan.sha256, 'Reviewed migration SHA mismatch.');
  const environment = JSON.stringify(process.env), originalConfig = readFileSync(local('.env.local'));
  const config = parseEnv(originalConfig.toString()); validateEmployeeChatTarget(config);
  const { default: postgres } = await import(pathToFileURL(local('artifacts/sql-tools/node_modules/postgres/src/index.js')).href);
  const sql = postgres(config.DATABASE_URL, { ssl: 'require', max: 1, connect_timeout: 15, onnotice() {} });
  const directory = resolve(root, `artifacts/chat-two-mebibytes-migration-${Date.now()}-${randomUUID()}`); mkdirSync(directory, { mode: 0o700 });
  const save = (name, value) => writeFileSync(resolve(directory, name), JSON.stringify(value, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  let committed = false, phase = 'inspect';
  try {
    if (options.inspect) {
      const state = await sql.begin('read only', tx => inspectTwoMiB(tx, plan));
      const report = { passed: true, committed: false, mode: 'read-only-inspection', ...state, migrationVersion: plan.version, migrationSha256: plan.sha256, directory: directory.slice(root.length + 1) };
      save('report.json', report); return report;
    }
    async function execute(apply) {
      let result;
      try {
        await sql.begin('isolation level repeatable read', async tx => {
          await tx`set local lock_timeout='10s'`; await tx`set local statement_timeout='120s'`; await tx`select pg_advisory_xact_lock(hashtextextended('alumex-migration-deployment',0))`;
          phase = apply ? 'apply' : 'rehearsal';
          const state = await inspectTwoMiB(tx, plan), before = await twoMiBProtectedState(tx, plan);
          if (!state.applied) await tx.unsafe(plan.body);
          const verified = await verifyTwoMiBInstalled(tx, plan, !state.applied);
          ensure(hash(await twoMiBReplacementMetadata(tx)) === hash(state.replacementMetadata), 'Existing chat function identity, grants or security properties changed.');
          ensure(hash(await twoMiBProtectedState(tx, plan)) === hash(before), 'Existing messages, files, business records, private policies or unrelated schema changed.');
          if (!state.applied) await tx`insert into supabase_migrations.schema_migrations(version,name,statements) values(${plan.version},${plan.name},array[${plan.body}]::text[])`;
          if (apply) await tx`notify pgrst,'reload schema'`;
          result = { alreadyApplied: state.applied, ...verified, protectedTables: before.tables, existingDataUnchanged: true, helperSecurityUnchanged: true };
          if (!apply) throw rollback;
        });
      } catch (error) { if (error !== rollback) throw error; }
      if (apply) committed = !result.alreadyApplied;
      await sql.begin('read only', async tx => { await inspectTwoMiB(tx, plan); if (apply || result.alreadyApplied) await verifyTwoMiBInstalled(tx, plan); });
      return { ...result, committed: apply && !result.alreadyApplied, rollbackVerified: !apply };
    }
    const rehearsal = await execute(false), applied = options.apply ? await execute(true) : undefined;
    ensure(environment === JSON.stringify(process.env) && originalConfig.equals(readFileSync(local('.env.local'))), 'Environment configuration changed.');
    const report = { passed: true, committed, mode: applied ? applied.alreadyApplied ? 'already-applied' : 'applied' : 'rollback-rehearsal', migrationVersion: plan.version, migrationSha256: plan.sha256,
      rehearsal, ...(applied ? { applied } : {}), environmentUnchanged: true, directory: directory.slice(root.length + 1) };
    save('report.json', report); return report;
  } catch (error) {
    const message = error instanceof TwoMiBMigrationError ? error.message : 'Database operation failed.';
    save('failure.json', { passed: false, committed, phase, message, code: /^[A-Z_0-9]{1,64}$/.test(error?.code ?? '') ? error.code : undefined });
    throw new TwoMiBMigrationError(`Two-mebibyte migration failed during ${phase}: ${message} Evidence: ${directory.slice(root.length + 1)}. No credentials or message contents are printed.`);
  } finally { await sql.end({ timeout: 5 }); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(await runTwoMiBMigration())); }
  catch (error) { console.error(error instanceof TwoMiBMigrationError ? error.message : 'Two-mebibyte migration failed; no credentials are printed.'); process.exitCode = 1; }
}
