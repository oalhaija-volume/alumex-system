import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { parseEnv } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fingerprint, publicError, validateTarget } from './revise-contract-opening-schedules.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const version = '20261201010000';
const name = 'project_archives_and_admin_activity';
const migrationPath = `supabase/migrations/${version}_${name}.sql`;
const fixturePath = 'tests/database/project-archive-activity.sql';
const auditAdditions = ['actor_name', 'project_id', 'project_label', 'changed_fields'];
const rpcSignatures = ['public.archive_projects(uuid[],uuid,text)', 'public.restore_project(uuid,uuid)', 'public.delete_projects_as_admin(uuid[],uuid)'];
const rollback = new Error('Expected migration rehearsal rollback');
const fixtureRollback = new Error('Expected synthetic fixture rollback');
const sha = value => createHash('sha256').update(value).digest('hex');
class MigrationError extends Error {}
function ensure(value, message) { if (!value) throw new MigrationError(message); }
function localFile(path) {
  const file = realpathSync(resolve(root, path));
  ensure(file.startsWith(root + sep), 'Migration files must remain inside this repository.');
  return file;
}

export function migrationArguments(args) {
  const options = { apply: false };
  for (const argument of args) {
    if (argument === '--apply') { ensure(!options.apply, 'Duplicate apply flag.'); options.apply = true; }
    else if (argument.startsWith('--sha=')) {
      ensure(!options.sha, 'Duplicate reviewed migration hash.');
      options.sha = argument.slice(6);
      ensure(/^[a-f0-9]{64}$/.test(options.sha), 'Reviewed SHA-256 must contain 64 lowercase hexadecimal characters.');
    } else throw new MigrationError('Use no options for rollback rehearsal, or --apply --sha=<reviewed SHA-256>.');
  }
  ensure(!options.apply || options.sha, 'Permanent application requires the reviewed migration SHA-256.');
  return options;
}

export function transactionBody(source, ending = 'commit') {
  const opening = /^\s*(?:--[^\n]*\n\s*)*begin;\s*/i;
  const closing = new RegExp(`\\s*${ending};\\s*$`, 'i');
  ensure(opening.test(source) && closing.test(source), 'SQL must have the expected outer transaction.');
  const body = source.replace(opening, '').replace(closing, '');
  ensure(!/^\s*(?:begin|commit|rollback)\s*;/im.test(body), 'SQL cannot close its containing transaction.');
  return body;
}

async function businessState(sql, auditIds, tableNames) {
  const tables = await sql`select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relkind in ('r','p') and c.relname<>'audit_events' order by c.relname`;
  const selectedTables = tables.filter(row => !tableNames || tableNames.includes(row.relname));
  ensure(selectedTables.every(row => /^[a-zA-Z_][a-zA-Z_0-9]*$/.test(row.relname)), 'Unexpected public table identifier.');
  // All identifiers come from the checked database catalog. Batch these reads
  // so the repeatable-read verification uses one database round trip.
  const inventory = await sql.unsafe(`select * from (${selectedTables.map(({ relname }) =>
    `select '${relname}' as "table",count(*)::text as count,md5(coalesce(string_agg(md5(to_jsonb(t)::text),',' order by md5(to_jsonb(t)::text)),'')) as digest from public."${relname}" t`
  ).join(' union all ')}) verified_tables order by "table"`);
  const audit = auditIds === undefined
    ? await sql`select id::text,md5((to_jsonb(a)-${auditAdditions}::text[])::text) as digest from public.audit_events a order by id`
    : await sql`select id::text,md5((to_jsonb(a)-${auditAdditions}::text[])::text) as digest from public.audit_events a where id=any(${auditIds}::uuid[]) order by id`;
  const ledger = await sql`select version,name,md5(coalesce(statements::text,'')) as digest from supabase_migrations.schema_migrations where version<>${version} order by version`;
  return { inventory: [...inventory], audit: [...audit], ledger: [...ledger] };
}

function unchanged(before, after) {
  ensure(fingerprint(before.inventory) === fingerprint(after.inventory), 'An existing business table changed during the migration.');
  ensure(fingerprint(before.audit) === fingerprint(after.audit), 'An existing audit record was removed or its original evidence changed.');
  ensure(fingerprint(before.ledger) === fingerprint(after.ledger), 'An unrelated migration ledger record changed.');
}

async function schemaState(sql) {
  const [ledger] = await sql`select name,statements from supabase_migrations.schema_migrations where version=${version}`;
  const columns = await sql`select column_name from information_schema.columns where table_schema='public' and table_name='audit_events'
    and column_name=any(${auditAdditions}::text[]) order by column_name`;
  const [view] = await sql`select to_regclass('public.admin_activity_log') is not null as present`;
  return { ledger, columns: columns.map(row => row.column_name), view: view.present };
}

export function migrationState(state, body) {
  if (!state.ledger) {
    ensure(state.columns.length === 0 && !state.view, 'Unrecorded archive/audit schema already exists.');
    return 'fresh';
  }
  ensure(state.ledger.name === name && state.ledger.statements?.length === 1 && state.ledger.statements[0] === body,
    'Existing migration history differs from the reviewed migration.');
  ensure(fingerprint(state.columns) === fingerprint([...auditAdditions].sort()) && state.view, 'Recorded archive/audit schema is incomplete.');
  return 'existing';
}

async function verifySchema(sql, source) {
  const [table] = await sql`select relrowsecurity as rls,
    has_table_privilege('service_role',oid,'SELECT') as service_read,
    has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') as anon_access,
    has_table_privilege('authenticated',oid,'INSERT,UPDATE,DELETE,TRUNCATE') as authenticated_write,
    has_table_privilege('service_role',oid,'INSERT,UPDATE,DELETE,TRUNCATE') as service_write
    from pg_class where oid='public.audit_events'::regclass`;
  ensure(table?.rls && table.service_read && !table.anon_access && !table.authenticated_write && !table.service_write, 'Audit RLS or table permissions do not match the admin-only policy.');
  const [policy] = await sql`select polpermissive,pg_get_expr(polqual,polrelid) as expression from pg_policy
    where polrelid='public.audit_events'::regclass and polname='admin_activity_only' and polcmd='r'`;
  ensure(policy && !policy.polpermissive && /is_active_user\(\)/.test(policy.expression)
    && /current_user_role\(\)/.test(policy.expression) && /'Admin'/.test(policy.expression), 'The restrictive active Admin audit policy is missing.');
  const [intents] = await sql`select relrowsecurity as rls,
    has_table_privilege('service_role',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') as service_access,
    has_table_privilege('authenticated',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') as authenticated_access,
    has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') as anon_access
    from pg_class where oid='public.project_archive_write_intents'::regclass`;
  ensure(intents?.rls && !intents.service_access && !intents.authenticated_access && !intents.anon_access, 'Archive write intents are not restricted to validated database operations.');
  const [intentRows] = await sql`select count(*)::integer as count from public.project_archive_write_intents`;
  ensure(intentRows.count === 0, 'Archive write intents leaked outside their archive/restore operation.');
  const [view] = await sql`select has_table_privilege('service_role',oid,'SELECT') as service_read,
    has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE') as anon_access,
    has_table_privilege('authenticated',oid,'SELECT,INSERT,UPDATE,DELETE') as authenticated_access
    from pg_class where oid='public.admin_activity_log'::regclass`;
  ensure(view?.service_read && !view.anon_access && !view.authenticated_access, 'Activity view is not restricted to the authenticated server.');
  for (const signature of rpcSignatures) {
    const [routine] = await sql`select p.prosecdef,p.proconfig,
      has_function_privilege('service_role',p.oid,'EXECUTE') as service,
      has_function_privilege('anon',p.oid,'EXECUTE') as anon,
      has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated
      from pg_proc p where p.oid=to_regprocedure(${signature})`;
    ensure(routine?.prosecdef && routine.proconfig?.includes('search_path=public') && routine.service && !routine.anon && !routine.authenticated,
      'An archive/restore RPC has unsafe permissions or search path.');
  }
  const definitions = [...source.matchAll(/^create\s+(?:or\s+replace\s+)?function\s+public\.(\w+)\s*\([\s\S]*?\$\$([\s\S]*?)\$\$\s*;/gim)];
  ensure(definitions.length >= 5, 'Reviewed archive migration is missing its expected guards and RPC definitions.');
  for (const [, functionName, body] of definitions) {
    const routines = await sql`select p.prosrc from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname=${functionName}`;
    const expected = functionName === 'delete_projects_as_admin'
      ? body.replace(/\bbegin\b/i, 'begin\n  perform public.set_audit_actor(actor_user_id);') : body;
    ensure(routines.some(row => row.prosrc === expected), 'An installed archive/audit function differs from the reviewed SQL.');
  }
  const [triggers] = await sql`select count(*)::integer as count from pg_trigger where not tgisinternal and tgenabled='O'
    and tgrelid in ('public.projects'::regclass,'public.audit_events'::regclass)`;
  ensure(triggers.count >= 4, 'Project protection or audit immutability triggers are missing.');
  return { auditAdminOnly: true, rpcServiceOnly: true, functionBodiesVerified: definitions.length, activeProtectionTriggers: triggers.count };
}

export async function runMigration(options) {
  ensure(process.cwd() === root, 'Run this script from the repository root.');
  const source = readFileSync(localFile(migrationPath), 'utf8');
  const body = transactionBody(source);
  const migrationSha256 = sha(source);
  ensure(!options.sha || options.sha === migrationSha256, 'Migration source changed after review.');
  ensure(existsSync(resolve(root, fixturePath)), 'The synthetic archive/restore security fixture is required.');
  const fixture = readFileSync(localFile(fixturePath), 'utf8');
  const fixtureBody = transactionBody(fixture, 'rollback');
  const environmentBefore = JSON.stringify(process.env);
  const environmentFile = readFileSync(localFile('.env.local'));
  const config = parseEnv(environmentFile.toString('utf8'));
  validateTarget(config);
  const { default: postgres } = await import(pathToFileURL(localFile('artifacts/sql-tools/node_modules/postgres/src/index.js')).href);
  const sql = postgres(config.DATABASE_URL, { ssl: 'require', max: 1, connect_timeout: 15, onnotice() {} });
  const directory = resolve(root, `artifacts/project-archive-migration-${Date.now()}-${randomUUID()}`);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  let report, committed = false, phase = 'connect';
  try {
    try {
      await sql.begin('isolation level repeatable read', async tx => {
        await tx`set local lock_timeout='10s'`;
        await tx`set local statement_timeout='180s'`;
        await tx`select pg_advisory_xact_lock(hashtextextended('alumex-migration-deployment',0))`;
        phase = 'business_fingerprint_before';
        const before = await businessState(tx);
        const state = await schemaState(tx);
        const mode = migrationState(state, body);
        if (mode === 'fresh') {
          phase = 'install_reviewed_schema';
          await tx.unsafe(body);
          await tx`insert into supabase_migrations.schema_migrations(version,name,statements) values(${version},${name},array[${body}]::text[])`;
        }
        phase = 'verify_schema';
        const schema = await verifySchema(tx, source);
        // A savepoint always rolls fixtures back, including when permanently
        // applying the migration. Only schema and documented audit backfill persist.
        try {
          phase = 'synthetic_archive_restore_fixture';
          await tx.savepoint(async fixtureTx => { await fixtureTx.unsafe(fixtureBody); throw fixtureRollback; });
        } catch (error) { if (error !== fixtureRollback) throw error; }
        phase = 'business_fingerprint_after';
        unchanged(before, await businessState(tx, before.audit.map(row => row.id), before.inventory.map(row => row.table)));
        ensure(migrationState(await schemaState(tx), body) === 'existing', 'Migration ledger verification failed.');
        const [backfill] = await tx`select count(*)::integer as count from public.audit_events where not(id=any(${before.audit.map(row => row.id)}::uuid[]))`;
        report = {
          passed: true, mode: mode === 'existing' ? 'no-op' : options.apply ? 'apply' : 'rollback-rehearsal',
          ...schema, syntheticFixturePassed: true, fixtureRolledBack: true,
          fixtureSha256: sha(fixture), existingBusinessTablesUnchanged: true,
          existingAuditEvidenceUnchanged: true, existingMigrationLedgerUnchanged: true,
          businessTablesVerified: before.inventory.length, auditBackfillRows: backfill.count,
          beforeFingerprint: fingerprint(before),
        };
        if (!options.apply) throw rollback;
      });
    } catch (error) { if (error !== rollback) throw error; }
    committed = !!options.apply && report.mode === 'apply';
    phase = 'verify_after_transaction';
    await sql.begin('read only', async tx => {
      const state = await schemaState(tx);
      if (report.mode === 'rollback-rehearsal') ensure(!state.ledger && !state.view && state.columns.length === 0, 'Rehearsal schema was not rolled back.');
      else { ensure(migrationState(state, body) === 'existing', 'Committed migration verification failed.'); await verifySchema(tx, source); }
    });
    ensure(environmentBefore === JSON.stringify(process.env) && environmentFile.equals(readFileSync(localFile('.env.local'))), 'Environment configuration changed.');
    report = { ...report, committed, rolledBack: !options.apply, migrationVersion: version, migrationSha256,
      bodySha256: sha(body), environmentChanges: 0, completedAt: new Date().toISOString() };
    writeFileSync(resolve(directory, 'report.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    return { ...report, directory: directory.slice(root.length + 1) };
  } catch (error) {
    const detail = error instanceof MigrationError ? error.message : publicError(error);
    const metadata = Object.fromEntries(['code', 'constraint_name', 'routine'].filter(key => typeof error?.[key] === 'string' && /^[a-zA-Z_0-9]{1,128}$/.test(error[key])).map(key => [key, error[key]]));
    if (/^permission denied for (?:table|function|schema|relation) [a-zA-Z_0-9().]+$/.test(error?.message ?? '')) metadata.permission = error.message;
    if (error?.code === 'P0004' && (error.message === 'assertion failed' || fixture.includes("'" + error.message.replaceAll("'", "''") + "'"))) metadata.fixtureAssertion = error.message;
    const functionFrames = (error?.where ?? '').match(/PL\/pgSQL function [a-zA-Z_0-9()., ]+ line [0-9]+ at [a-zA-Z_ ]+/g);
    if (functionFrames) metadata.functionFrames = functionFrames;
    writeFileSync(resolve(directory, 'failure.json'), JSON.stringify({ passed: false, committed, phase, error: detail, metadata, migrationSha256 }, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    throw new MigrationError(`${detail} Phase: ${phase}. ${metadata.permission ?? ''} Evidence: ${directory.slice(root.length + 1)}`);
  } finally { await sql.end({ timeout: 5 }); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(await runMigration(migrationArguments(process.argv.slice(2))))); }
  catch (error) { console.error(error instanceof MigrationError ? error.message : publicError(error)); process.exitCode = 1; }
}
