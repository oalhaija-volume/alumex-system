import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { parseEnv } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { transactionBody } from './apply-project-archive-migration.mjs';
import { errorMetadata, fingerprint, validateTarget } from './revise-contract-opening-schedules.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const version = '20261214020000', name = 'indoor_own_karkh_projects';
const sha = value => createHash('sha256').update(value).digest('hex');
const md5 = value => createHash('md5').update(value).digest('hex');
const plain = value => JSON.parse(JSON.stringify(value));
class OwnKarkhMigrationError extends Error {}
const ensure = (value, message) => { if (!value) throw new OwnKarkhMigrationError(message); };
const same = (actual, expected, message) => ensure(fingerprint(actual) === fingerprint(expected), message);
function local(path) {
  const file = realpathSync(resolve(root, path));
  ensure(file.startsWith(root + sep), 'Own-Karkh migration files must remain inside this repository.');
  return file;
}
export function ownKarkhMigrationArguments(args) {
  const options = { apply: false, inspect: false };
  for (const arg of args) {
    if (arg === '--apply') { ensure(!options.apply, 'Duplicate apply flag.'); options.apply = true; }
    else if (arg === '--inspect') { ensure(!options.inspect, 'Duplicate inspect flag.'); options.inspect = true; }
    else if (/^--sha=[a-f0-9]{64}$/.test(arg)) { ensure(!options.sha, 'Duplicate reviewed hash.'); options.sha = arg.slice(6); }
    else if (/^--employee-id=[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(arg)) {
      ensure(!options.employeeId, 'Duplicate employee identifier.'); options.employeeId = arg.slice(14);
    } else throw new OwnKarkhMigrationError('Use --employee-id=<reviewed employee UUID> for rollback rehearsal, optionally --inspect or --apply --sha=<reviewed SHA-256>.');
  }
  ensure(options.employeeId, 'The separately reviewed employee identifier is required.');
  ensure(!options.apply || options.sha, 'Apply requires the reviewed migration SHA-256.');
  ensure(!(options.inspect && options.apply), 'Inspection cannot apply a migration.');
  return options;
}
export function ownKarkhMigrationDefinitions(source) {
  const definitions = [...source.matchAll(/^-- own-karkh-definition: ([^\n]+) ([a-f0-9]{32})\n([\s\S]*?)\n-- end-own-karkh-definition/gm)]
    .map(([, signature, bodyMd5, definition]) => {
      const body = definition.match(/AS \$\$([\s\S]*?)\$\$;/)?.[1];
      ensure(body && md5(body) === bodyMd5 && source.includes(`('${signature}','${bodyMd5}')`), 'An own-Karkh helper body or baseline pin differs.');
      return { signature, body, bodyMd5, definition };
    });
  const patches = [...source.matchAll(/^-- own-karkh-patch: ([^\n]+) ([a-f0-9]{32}) ([a-f0-9]{32})\n([\s\S]*?)\n-- end-own-karkh-patch/gm)]
    .map(([, signature, previousMd5, nextMd5, sql]) => {
      const content = sql.match(/patches jsonb := \$own_karkh_patches\$([\s\S]*?)\$own_karkh_patches\$::jsonb;/)?.[1];
      ensure(content && source.includes(`('${signature}','${previousMd5}','${nextMd5}')`), 'A reviewed own-Karkh patch baseline is missing.');
      const changes = JSON.parse(content);
      ensure(Array.isArray(changes) && changes.length > 0 && changes.every(value => typeof value.before === 'string'
        && value.before.length > 0 && typeof value.after === 'string'), 'A reviewed own-Karkh patch is malformed.');
      return { signature, previousMd5, nextMd5, changes };
    });
  ensure(definitions.length === 3 && patches.length === 5 && new Set([...definitions, ...patches].map(row => row.signature)).size === 8,
    'Only three own-Karkh helpers and five reviewed access routine patches are allowed.');
  return { definitions, patches };
}
export function ownKarkhMigrationPlan() {
  const path = `supabase/migrations/${version}_${name}.sql`, source = readFileSync(local(path), 'utf8');
  const fixturePath = 'tests/database/indoor-own-karkh-projects.sql', fixture = readFileSync(local(fixturePath), 'utf8');
  return { version, name, path, source, body: transactionBody(source), sha256: sha(source), ...ownKarkhMigrationDefinitions(source),
    fixturePath, fixtureBody: transactionBody(fixture, 'rollback'), fixtureSha256: sha(fixture) };
}
export function ownKarkhPatchedSource(source, patch) {
  ensure(typeof source === 'string', 'An installed access function is missing.');
  if (md5(source) === patch.nextMd5) return source;
  ensure(md5(source) === patch.previousMd5, 'An installed access routine differs from the reviewed baseline.');
  let next = source;
  for (const change of patch.changes) {
    ensure(next.split(change.before).length === 2, 'An installed own-Karkh patch anchor is ambiguous.');
    const index = next.indexOf(change.before);
    next = next.slice(0, index) + change.after + next.slice(index + change.before.length);
  }
  ensure(md5(next) === patch.nextMd5, 'The reviewed access patch digest differs.');
  return next;
}
export function ownKarkhLedgerState(ledger, plan) {
  if (!ledger) return false;
  ensure(ledger.name === plan.name && ledger.statements?.length === 1 && ledger.statements[0] === plan.body,
    'The recorded own-Karkh migration differs from the reviewed SQL.');
  return true;
}
export function verifyOwnKarkhFunctions(before, after, plan) {
  for (const patch of plan.patches) {
    const previous = before.find(row => row.signature === patch.signature), saved = after.find(row => row.signature === patch.signature);
    ensure(previous && saved && saved.prosrc === ownKarkhPatchedSource(previous.prosrc, patch) && saved.body_md5 === patch.nextMd5,
      'An installed access routine differs from the reviewed patch.');
    same(saved.metadata_md5, previous.metadata_md5, 'An existing access routine owner, grants or security metadata changed.');
  }
  for (const definition of plan.definitions) {
    const saved = after.find(row => row.signature === definition.signature);
    ensure(saved?.prosrc === definition.body && saved.body_md5 === definition.bodyMd5 && saved.service
      && !saved.anonymous && !saved.authenticated && saved.proconfig?.includes('search_path=public'),
    'An own-Karkh helper or service-only permission differs.');
  }
  ensure(after.length === 8, 'The reviewed own-Karkh function inventory differs.');
}
async function functions(tx, plan) {
  const signatures = [...plan.patches, ...plan.definitions].map(row => row.signature);
  return plain(await tx`select requested.signature,p.proname,p.prosrc,md5(p.prosrc) as body_md5,
    md5((to_jsonb(p)-'prosrc')::text) as metadata_md5,p.prosecdef,p.proconfig,p.proacl::text as grants,
    has_function_privilege('service_role',p.oid,'execute') as service,
    has_function_privilege('anon',p.oid,'execute') as anonymous,
    has_function_privilege('authenticated',p.oid,'execute') as authenticated
    from unnest(${signatures}::text[]) requested(signature) join pg_proc p on p.oid=to_regprocedure(requested.signature) order by requested.signature`);
}
async function protectedState(tx, plan, employeeId, allowedAuditIds = []) {
  const signatures = [...plan.patches, ...plan.definitions].map(row => row.signature);
  const tables = await tx`select n.nspname as schema,c.relname as name from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where c.relkind in('r','p') and (n.nspname='public' or n.nspname='auth' and c.relname='users') order by n.nspname,c.relname`;
  ensure(tables.length > 0 && tables.every(row => /^[a-z_][a-z0-9_]*$/.test(row.schema) && /^[a-z_][a-z0-9_]*$/.test(row.name)), 'Unexpected business table identifiers.');
  ensure([employeeId, ...allowedAuditIds].every(value => /^[a-f0-9-]{36}$/.test(value)), 'Unexpected reviewed record identifiers.');
  const queries = tables.map(row => {
    const value = row.schema === 'public' && row.name === 'profiles'
      ? `(to_jsonb(t)-'indoor_own_karkh_projects')-case when t.id='${employeeId}'::uuid then 'updated_at' else '__none__' end`
      : 'to_jsonb(t)';
    const filter = row.schema === 'public' && row.name === 'audit_events' && allowedAuditIds.length
      ? ` where t.id not in (${allowedAuditIds.map(id => `'${id}'::uuid`).join(',')})` : '';
    return `select '${row.schema}.${row.name}' as name,count(*)::text as count,md5(coalesce(string_agg(md5((${value})::text),',' order by md5((${value})::text)),'')) as digest from "${row.schema}"."${row.name}" t${filter}`;
  });
  const [records, unrelatedFunctions, schema, ledger] = await Promise.all([
    tx.unsafe(queries.join(' union all ') + ' order by name'),
    tx`select p.oid::text,md5(to_jsonb(p)::text) as digest from pg_proc p where pronamespace='public'::regnamespace
      and not exists(select 1 from unnest(${signatures}::text[]) requested(signature) where p.oid=to_regprocedure(requested.signature)) order by p.oid`,
    tx`select 'relation' as kind,c.oid::text as id,md5(jsonb_build_array(c.relkind,c.relowner,c.relacl,c.relrowsecurity,c.relforcerowsecurity)::text) as digest
      from pg_class c where c.relnamespace='public'::regnamespace
      union all select 'attribute',a.attrelid::text||':'||a.attnum::text,md5(to_jsonb(a)::text) from pg_attribute a join pg_class c on c.oid=a.attrelid
        where c.relnamespace='public'::regnamespace and a.attnum>0 and not a.attisdropped
          and not(c.oid='public.profiles'::regclass and a.attname='indoor_own_karkh_projects')
      union all select 'constraint',c.oid::text,md5(to_jsonb(c)::text) from pg_constraint c where c.connamespace='public'::regnamespace
      union all select 'trigger',t.oid::text,md5(to_jsonb(t)::text) from pg_trigger t join pg_class c on c.oid=t.tgrelid
        where c.relnamespace='public'::regnamespace and not(t.tgrelid='public.profiles'::regclass and t.tgname='profiles_protect_indoor_own_karkh_projects')
      union all select 'policy',p.oid::text,md5(to_jsonb(p)::text) from pg_policy p join pg_class c on c.oid=p.polrelid where c.relnamespace='public'::regnamespace order by kind,id`,
    tx`select version,name,md5(coalesce(statements::text,'')) as digest from supabase_migrations.schema_migrations where version<>${plan.version} order by version`,
  ]);
  return { records: fingerprint(plain(records)), functions: fingerprint(plain(unrelatedFunctions)), schema: fingerprint(plain(schema)), ledger: fingerprint(plain(ledger)) };
}
export function verifyOwnKarkhEmployee(profile) {
  ensure(profile?.full_name === 'Duaa Ali' && profile.username === 'duaa' && profile.role === 'Indoor Sales'
    && profile.branch === 'Rasafa' && profile.is_active === true && profile.status === 'Active',
  'The reviewed active Duaa Ali Indoor Sales/Rasafa employee is required.');
}
export async function runOwnKarkhMigration(args = process.argv.slice(2)) {
  const options = ownKarkhMigrationArguments(args), plan = ownKarkhMigrationPlan();
  ensure(process.cwd() === root, 'Run from this repository root.');
  ensure(!options.sha || options.sha === plan.sha256, 'The migration changed after review.');
  const environment = fingerprint(process.env), envFile = readFileSync(local('.env.local'));
  const config = parseEnv(envFile.toString('utf8')); validateTarget(config);
  const { default: postgres } = await import(pathToFileURL(local('artifacts/sql-tools/node_modules/postgres/src/index.js')).href);
  const sql = postgres(config.DATABASE_URL, { ssl: 'require', max: 1, connect_timeout: 15, onnotice() {} });
  const correlationId = randomUUID(), directory = resolve(root, `artifacts/indoor-own-karkh-migration-${Date.now()}-${correlationId}`);
  mkdirSync(directory, { mode: 0o700 });
  const save = (file, value) => writeFileSync(resolve(directory, file), JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  const rollback = new Error('Expected own-Karkh migration rollback'), fixtureRollback = new Error('Expected synthetic fixture rollback');
  let committed = false, previous, previousLedger, expected, beforeEmployee, afterEmployee, phase = 'connect';
  let addedAudits = [];
  const progress = value => { phase = value; process.stderr.write(`Own-Karkh migration: ${value}\n`); };
  const employee = async tx => (await tx`select to_jsonb(p) as value from public.profiles p where id=${options.employeeId}`)[0]?.value;
  try {
    if (options.inspect) {
      const report = await sql.begin('read only', async tx => {
        await tx`set local statement_timeout='45s'`;
        const installed = await functions(tx, plan), profile = await employee(tx);
        verifyOwnKarkhEmployee(profile);
        for (const patch of plan.patches) ownKarkhPatchedSource(installed.find(row => row.signature === patch.signature)?.prosrc, patch);
        const [ledger] = await tx`select name,statements from supabase_migrations.schema_migrations where version=${plan.version}`;
        save('installed-functions.json', installed); save('employee.json', profile);
        return { inspected: true, applied: ownKarkhLedgerState(ledger, plan), reviewedRoutines: plan.patches.length, employeeGrantPresent: profile.indoor_own_karkh_projects === true };
      });
      const result = { ...report, migrationSha256: plan.sha256, committed: false, evidence: directory.slice(root.length + 1) }; save('report.json', result); console.log(JSON.stringify(result)); return result;
    }
    try {
      await sql.begin('isolation level repeatable read', async tx => {
        await tx`set local lock_timeout='5s'`; await tx`set local statement_timeout='120s'`;
        await tx`select pg_advisory_xact_lock(hashtextextended('alumex-migration-deployment',0))`;
        await tx`select id from public.profiles where id=${options.employeeId} for update`;
        progress('baseline'); previous = await functions(tx, plan); beforeEmployee = plain(await employee(tx)); verifyOwnKarkhEmployee(beforeEmployee);
        for (const patch of plan.patches) ownKarkhPatchedSource(previous.find(row => row.signature === patch.signature)?.prosrc, patch);
        [previousLedger] = plain(await tx`select name,statements from supabase_migrations.schema_migrations where version=${plan.version}`);
        const applied = ownKarkhLedgerState(previousLedger, plan);
        ensure(applied || previous.length === 5, 'Unrecorded own-Karkh helper functions require inspection.');
        const protectedBefore = await protectedState(tx, plan, options.employeeId);
        save('before-functions.json', previous); save('before-state.json', protectedBefore); save('before-employee.json', beforeEmployee);
        progress('install-reviewed-schema'); await tx.unsafe(plan.body); expected = await functions(tx, plan); verifyOwnKarkhFunctions(previous, expected, plan);
        same(await protectedState(tx, plan, options.employeeId), protectedBefore, 'Installing the access schema changed existing business, history, permissions or unrelated schema.');
        progress('synthetic-registration-rls-and-follow-up-fixtures');
        try { await tx.savepoint(async fixtureTx => { await fixtureTx.unsafe(plan.fixtureBody); await fixtureTx`set constraints all immediate`; throw fixtureRollback; }); }
        catch (error) { if (error !== fixtureRollback) throw error; }
        same(await protectedState(tx, plan, options.employeeId), protectedBefore, 'Synthetic fixture records or permissions escaped rollback.');
        progress('verify-idempotence'); await tx.unsafe(plan.body); same(await functions(tx, plan), expected, 'Repeating the migration changed reviewed function definitions or grants.');
        same(await protectedState(tx, plan, options.employeeId), protectedBefore, 'Repeating the migration changed business or unrelated schema state.');
        progress('grant-reviewed-employee');
        await tx`select set_config('request.jwt.claims','{"role":"service_role"}',true),set_config('request.jwt.claim.role','service_role',true),set_config('request.jwt.claim.sub','',true)`;
        const [actor] = await tx`select auth.uid() as uid,public.audit_actor_id() as audit`;
        ensure(actor.uid === null && actor.audit === null, 'Maintenance must not impersonate a human employee.');
        const previousAudits = (await tx`select id from public.audit_events`).map(row => row.id);
        if (beforeEmployee.indoor_own_karkh_projects !== true) {
          const changed = await tx`update public.profiles set indoor_own_karkh_projects=true where id=${options.employeeId}
            and role::text='Indoor Sales' and branch='Rasafa' and username='duaa' and full_name='Duaa Ali' and is_active and status='Active'
            and indoor_own_karkh_projects=false returning id`;
          ensure(changed.length === 1, 'Exactly the reviewed Duaa Ali capability must change.');
          const reason = 'User authorized Duaa Ali to create and follow her own Karkh projects while retaining all Rasafa project access. Keep the Indoor Sales role and Rasafa branch. Administrative maintenance; no human approval or signature recorded.';
          await tx`insert into public.audit_events(actor_id,actor_role,actor_name,action,entity_type,entity_id,previous_value,new_value,changed_fields,reason,correlation_id)
            values(null,null,'System maintenance','indoor_own_karkh_projects_granted','employee',${options.employeeId},
              ${tx.json({ indoor_own_karkh_projects: false })},${tx.json({ indoor_own_karkh_projects: true, scope: 'Karkh projects created by this employee; all Rasafa projects' })},
              ${['indoor_own_karkh_projects']}::text[],${reason},${correlationId})`;
        }
        addedAudits = plain(await tx`select * from public.audit_events where not(id=any(${previousAudits}::uuid[])) order by id`);
        if (beforeEmployee.indoor_own_karkh_projects === true) ensure(addedAudits.length === 0, 'Idempotent grant created another audit.');
        else {
          ensure(addedAudits.length === 2 && addedAudits.every(row => row.actor_id === null && row.actor_role === null
            && row.entity_type === 'employee' && row.entity_id === options.employeeId
            && fingerprint(row.changed_fields) === fingerprint(['indoor_own_karkh_projects'])), 'Only truthful employee grant audit events may be added.');
          ensure(addedAudits.some(row => row.action === 'employee_updated') && addedAudits.some(row => row.action === 'indoor_own_karkh_projects_granted'
            && row.actor_name === 'System maintenance' && row.correlation_id === correlationId), 'The capability grant lacks its maintenance audit.');
        }
        afterEmployee = plain(await employee(tx)); verifyOwnKarkhEmployee(afterEmployee);
        same(afterEmployee, { ...beforeEmployee, indoor_own_karkh_projects: true, updated_at: afterEmployee.updated_at }, 'An unrelated Duaa Ali profile field changed.');
        ensure((await tx`select id from public.profiles where indoor_own_karkh_projects and id<>${options.employeeId}`).length === 0,
          'No other employee may receive this access grant.');
        same(await protectedState(tx, plan, options.employeeId, addedAudits.map(row => row.id)), protectedBefore,
          'An unrelated employee, business row, audit history, schema, permission or migration changed.');
        const [ready] = await tx`select public.indoor_own_karkh_projects_ready() as ready,
          public.employee_can_access_own_karkh_project(${options.employeeId},'Karkh',${options.employeeId}) as own,
          public.employee_can_access_own_karkh_project(${options.employeeId},'Karkh',gen_random_uuid()) as other,
          public.employee_can_access_project_branch(${options.employeeId},'Karkh') as entire_branch`;
        ensure(ready.ready && ready.own && !ready.other && !ready.entire_branch, 'The saved grant is broader or narrower than own-created Karkh work.');
        await tx`set constraints all immediate`;
        if (!applied) await tx`insert into supabase_migrations.schema_migrations(version,name,statements) values(${plan.version},${plan.name},array[${plan.body}]::text[])`;
        save('proposed-employee.json', afterEmployee); save('grant-audits.json', addedAudits);
        if (!options.apply) throw rollback;
      });
      committed = options.apply;
    } catch (error) { if (error !== rollback) throw error; }
    progress('read-back');
    same(await functions(sql, plan), options.apply ? expected : previous, 'Committed or rolled-back function read-back differs.');
    same(await employee(sql), options.apply ? afterEmployee : beforeEmployee, 'Committed or rolled-back employee grant read-back differs.');
    const [ledger] = plain(await sql`select name,statements from supabase_migrations.schema_migrations where version=${plan.version}`);
    if (options.apply) ensure(ownKarkhLedgerState(ledger, plan), 'Committed migration ledger is missing.');
    else same(ledger ?? null, previousLedger ?? null, 'Rehearsed migration ledger changes did not roll back.');
    const persistedAudits = addedAudits.length ? plain(await sql`select * from public.audit_events where id in ${sql(addedAudits.map(row => row.id))} order by id`) : [];
    same(persistedAudits, options.apply ? addedAudits : [], 'Grant audit persistence differs.');
    ensure(environment === fingerprint(process.env) && envFile.equals(readFileSync(local('.env.local'))), 'Environment configuration changed.');
    const report = { passed: true, mode: options.apply ? 'apply' : 'rollback-rehearsal', committed, verified: true,
      migrationSha256: plan.sha256, fixtureSha256: plan.fixtureSha256, existingAccessRoutines: 5, newHelpers: 3,
      syntheticRegistrationDirectRlsLinkedClientsNotificationsFollowupAndSelfGrantGuardsVerified: true,
      onlyReviewedEmployeeGranted: true, allRasafaAndOnlyOwnCreatedKarkh: true, existingBusinessAndHistoryUnchanged: true,
      existingFunctionPermissionsUnchanged: true, idempotenceVerified: true, environmentUnchanged: true,
      evidence: directory.slice(root.length + 1) };
    save('report.json', report); console.log(JSON.stringify(report)); return report;
  } catch (error) {
    save('private-diagnostic.json', { message: error?.message, where: error?.where, detail: error?.detail, code: error?.code });
    const report = { passed: false, committed, phase, error: error instanceof OwnKarkhMigrationError ? error.message : 'Guarded own-Karkh migration failed; no credentials are printed.', ...errorMetadata(error), evidence: directory.slice(root.length + 1) };
    save('failure.json', report); console.error(JSON.stringify(report)); throw new OwnKarkhMigrationError(report.error);
  } finally { await sql.end({ timeout: 5 }); }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) runOwnKarkhMigration().catch(() => { process.exitCode = 1; });
