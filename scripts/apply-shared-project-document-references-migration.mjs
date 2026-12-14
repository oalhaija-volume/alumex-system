import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { parseEnv } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { transactionBody } from './apply-project-archive-migration.mjs';
import { errorMetadata, fingerprint, validateTarget } from './revise-contract-opening-schedules.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const version = '20261214030000', name = 'shared_project_document_references';
const newTables = ['shared_project_reference_counter', 'shared_project_references'];
const newConstraints = ['projects_reference_scheme_valid', 'skylight_calculations_reference_copy_valid', 'skylight_calculation_versions_reference_copy_valid'];
const newTriggers = ['projects_guard_shared_reference', 'skylight_calculations_guard_reference_copy', 'skylight_calculation_versions_guard_reference_copy'];
const sha = value => createHash('sha256').update(value).digest('hex');
const md5 = value => createHash('md5').update(value).digest('hex');
const plain = value => JSON.parse(JSON.stringify(value));
class SharedReferenceMigrationError extends Error {}
const ensure = (value, message) => { if (!value) throw new SharedReferenceMigrationError(message); };
const same = (actual, expected, message) => ensure(fingerprint(actual) === fingerprint(expected), message);
function local(path) {
  ensure(typeof path === 'string' && !path.split('/').includes('..'), 'Evidence must stay inside this repository.');
  const file = realpathSync(resolve(root, path));
  ensure(file.startsWith(root + sep), 'Shared reference files must stay inside this repository.');
  return file;
}
export function sharedReferenceMigrationArguments(args) {
  const options = { apply: false, activate: false, inspect: false };
  for (const arg of args) {
    if (['--apply', '--activate', '--inspect'].includes(arg)) {
      const key = arg.slice(2); ensure(!options[key], 'Duplicate operation flag.'); options[key] = true;
    } else if (/^--sha=[a-f0-9]{64}$/.test(arg)) {
      ensure(!options.sha, 'Duplicate reviewed hash.'); options.sha = arg.slice(6);
    } else if (/^--deployment-evidence=artifacts\/[A-Za-z0-9_./-]+\.json$/.test(arg) && !arg.includes('..')) {
      ensure(!options.deploymentEvidence, 'Duplicate deployment evidence.'); options.deploymentEvidence = arg.slice(22);
    } else throw new SharedReferenceMigrationError('Use --apply --sha=<reviewed hash>, --inspect, or --activate --sha=<reviewed hash> --deployment-evidence=artifacts/<verified report>.json.');
  }
  ensure(Number(options.apply) + Number(options.activate) + Number(options.inspect) <= 1, 'Choose one migration operation.');
  ensure(!(options.apply || options.activate) || options.sha, 'Writes require the separately reviewed migration SHA-256.');
  ensure(!options.activate || options.deploymentEvidence, 'Activation requires verified production deployment evidence.');
  ensure(!options.deploymentEvidence || options.activate, 'Deployment evidence is only valid for activation.');
  return options;
}
export function sharedReferenceMigrationDefinitions(source) {
  const definitions = [...source.matchAll(/^-- shared-reference-definition: ([^\n]+) ([a-f0-9]{32})\n([\s\S]*?)\n-- end-shared-reference-definition/gm)]
    .map(([, signature, bodyMd5, definition]) => {
      const body = definition.match(/AS \$\$([\s\S]*?)\$\$;/)?.[1];
      ensure(body && md5(body) === bodyMd5 && source.includes(`('${signature}','${bodyMd5}')`), 'A shared-reference helper body or baseline pin differs.');
      return { signature, body, bodyMd5, definition };
    });
  const patches = [...source.matchAll(/^-- shared-reference-patch: ([^\n]+) ([a-f0-9]{32}) ([a-f0-9]{32})\n([\s\S]*?)\n-- end-shared-reference-patch/gm)]
    .map(([, signature, previousMd5, nextMd5, sql]) => {
      const content = sql.match(/patches\s+jsonb\s*:=\s*\$shared_reference_patches\$([\s\S]*?)\$shared_reference_patches\$::jsonb;/)?.[1];
      ensure(content && source.includes(`('${signature}','${previousMd5}','${nextMd5}')`), 'A shared-reference patch baseline is missing.');
      const changes = JSON.parse(content);
      ensure(Array.isArray(changes) && changes.length > 0 && changes.every(value => typeof value.before === 'string' && value.before.length > 0 && typeof value.after === 'string'), 'A shared-reference patch is malformed.');
      return { signature, previousMd5, nextMd5, changes };
    });
  ensure(definitions.length === 8 && patches.length === 14 && new Set([...definitions, ...patches].map(row => row.signature)).size === 22,
    'Only eight helpers and fourteen reviewed routine patches are allowed.');
  return { definitions, patches };
}
export function sharedReferenceMigrationPlan() {
  const path = `supabase/migrations/${version}_${name}.sql`, source = readFileSync(local(path), 'utf8');
  const fixturePath = 'tests/database/shared-project-document-references.sql', fixture = readFileSync(local(fixturePath), 'utf8');
  return { version, name, path, source, body: transactionBody(source), sha256: sha(source), ...sharedReferenceMigrationDefinitions(source),
    fixturePath, fixtureBody: transactionBody(fixture, 'rollback'), fixtureSha256: sha(fixture) };
}
export function sharedReferencePatchedSource(source, patch) {
  ensure(typeof source === 'string', 'An installed routine is missing.');
  if (md5(source) === patch.nextMd5) return source;
  ensure(md5(source) === patch.previousMd5, 'An installed routine differs from the reviewed baseline.');
  let next = source;
  for (const change of patch.changes) {
    ensure(next.split(change.before).length === 2, 'A shared-reference patch anchor is ambiguous.');
    const offset = next.indexOf(change.before);
    next = next.slice(0, offset) + change.after + next.slice(offset + change.before.length);
  }
  ensure(md5(next) === patch.nextMd5, 'A reviewed patch digest differs.');
  return next;
}
export function sharedReferenceLedgerState(ledger, plan) {
  if (!ledger) return false;
  ensure(ledger.name === plan.name && ledger.statements?.length === 1 && ledger.statements[0] === plan.body, 'The recorded migration differs from the reviewed SQL.');
  return true;
}
export function verifySharedReferenceFunctions(before, after, plan) {
  for (const patch of plan.patches) {
    const previous = before.find(row => row.signature === patch.signature), saved = after.find(row => row.signature === patch.signature);
    ensure(previous && saved && saved.prosrc === sharedReferencePatchedSource(previous.prosrc, patch) && saved.body_md5 === patch.nextMd5, 'An installed routine differs from its reviewed patch.');
    same(saved.metadata_md5, previous.metadata_md5, 'An existing routine owner, grants or security metadata changed.');
  }
  for (const definition of plan.definitions) {
    const saved = after.find(row => row.signature === definition.signature);
    ensure(saved?.prosrc === definition.body && saved.body_md5 === definition.bodyMd5 && saved.service && !saved.anonymous && !saved.authenticated
      && saved.proconfig?.includes('search_path=public'), 'A private shared-reference helper or its execute grants differ.');
  }
  ensure(after.length === plan.patches.length + plan.definitions.length, 'The reviewed function inventory differs.');
}
async function functions(tx, plan) {
  const signatures = [...plan.patches, ...plan.definitions].map(row => row.signature);
  return plain(await tx`select requested.signature,p.prosrc,md5(p.prosrc) as body_md5,md5((to_jsonb(p)-'prosrc')::text) as metadata_md5,
    p.prosecdef,p.proconfig,p.proacl::text as grants,has_function_privilege('service_role',p.oid,'execute') as service,
    has_function_privilege('anon',p.oid,'execute') as anonymous,has_function_privilege('authenticated',p.oid,'execute') as authenticated
    from unnest(${signatures}::text[]) requested(signature) join pg_proc p on p.oid=to_regprocedure(requested.signature) order by requested.signature`);
}
async function protectedState(tx, plan, allowedAuditIds = []) {
  ensure(allowedAuditIds.every(id => /^[a-f0-9-]{36}$/.test(id)), 'Unexpected audit record identifier.');
  const signatures = [...plan.patches, ...plan.definitions].map(row => row.signature);
  const tables = await tx`select n.nspname as schema,c.relname as name from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where c.relkind in('r','p') and (n.nspname='public' or n.nspname='auth' and c.relname='users')
      and not(n.nspname='public' and c.relname=any(${newTables}::text[])) order by n.nspname,c.relname`;
  ensure(tables.length > 0 && tables.every(row => /^[a-z_][a-z0-9_]*$/.test(row.schema) && /^[a-z_][a-z0-9_]*$/.test(row.name)), 'Unexpected business table identifier.');
  const queries = tables.map(row => {
    const removed = row.schema === 'public' && row.name === 'projects' ? "-'reference_scheme'"
      : row.schema === 'public' && ['skylight_calculations', 'skylight_calculation_versions'].includes(row.name) ? "-'reference_copy'" : '';
    const filter = row.schema === 'public' && row.name === 'audit_events' && allowedAuditIds.length
      ? ` where t.id not in (${allowedAuditIds.map(id => `'${id}'::uuid`).join(',')})` : '';
    return `select '${row.schema}.${row.name}' as name,count(*)::text as count,md5(coalesce(string_agg(md5((to_jsonb(t)${removed})::text),',' order by md5((to_jsonb(t)${removed})::text)),'')) as digest from "${row.schema}"."${row.name}" t${filter}`;
  });
  const excluded = `select c.oid from pg_class c where c.relnamespace='public'::regnamespace and c.relname in ('shared_project_reference_counter','shared_project_references')
    union select i.indexrelid from pg_index i join pg_class t on t.oid=i.indrelid where t.relnamespace='public'::regnamespace and t.relname in ('shared_project_reference_counter','shared_project_references')`;
  const [records, unrelatedFunctions, schema, ledger] = await Promise.all([
    tx.unsafe(queries.join(' union all ') + ' order by name'),
    tx`select p.oid::text,md5(to_jsonb(p)::text) as digest from pg_proc p where pronamespace='public'::regnamespace
      and not exists(select 1 from unnest(${signatures}::text[]) r(signature) where p.oid=to_regprocedure(r.signature)) order by p.oid`,
    tx.unsafe(`select 'relation' as kind,c.oid::text as id,md5(jsonb_build_array(c.relkind,c.relowner,c.relacl,c.relrowsecurity,c.relforcerowsecurity)::text) as digest from pg_class c
      where c.relnamespace='public'::regnamespace and c.oid not in (${excluded})
      union all select 'attribute',a.attrelid::text||':'||a.attnum::text,md5(to_jsonb(a)::text) from pg_attribute a join pg_class c on c.oid=a.attrelid
      where c.relnamespace='public'::regnamespace and a.attnum>0 and not a.attisdropped and c.oid not in (${excluded})
        and not(c.relname='projects' and a.attname='reference_scheme' or c.relname in ('skylight_calculations','skylight_calculation_versions') and a.attname='reference_copy')
      union all select 'constraint',c.oid::text,md5(to_jsonb(c)::text) from pg_constraint c where c.connamespace='public'::regnamespace and c.conrelid not in (${excluded})
        and not(c.conrelid='public.projects'::regclass and c.conname='projects_reference_scheme_valid'
          or c.conrelid='public.skylight_calculations'::regclass and c.conname='skylight_calculations_reference_copy_valid'
          or c.conrelid='public.skylight_calculation_versions'::regclass and c.conname='skylight_calculation_versions_reference_copy_valid')
      union all select 'trigger',t.oid::text,md5(to_jsonb(t)::text) from pg_trigger t join pg_class c on c.oid=t.tgrelid where c.relnamespace='public'::regnamespace and c.oid not in (${excluded})
        and not(c.relname='projects' and t.tgname='projects_guard_shared_reference'
          or c.relname='skylight_calculations' and t.tgname='skylight_calculations_guard_reference_copy'
          or c.relname='skylight_calculation_versions' and t.tgname='skylight_calculation_versions_guard_reference_copy')
        and not(t.tgisinternal and exists(select 1 from pg_constraint fk join pg_class owner_table on owner_table.oid=fk.conrelid
          where fk.oid=t.tgconstraint and owner_table.relnamespace='public'::regnamespace and owner_table.relname='shared_project_references'))
      union all select 'policy',p.oid::text,md5(to_jsonb(p)::text) from pg_policy p join pg_class c on c.oid=p.polrelid where c.relnamespace='public'::regnamespace and c.oid not in (${excluded}) order by kind,id`),
    tx`select version,name,md5(coalesce(statements::text,'')) as digest from supabase_migrations.schema_migrations where version<>${plan.version} order by version`,
  ]);
  return { records: fingerprint(plain(records)), functions: fingerprint(plain(unrelatedFunctions)), schema: fingerprint(plain(schema)), ledger: fingerprint(plain(ledger)) };
}
async function control(tx) {
  const rows = await tx`select reference_scheme,last_sequence::text,enabled from public.shared_project_reference_counter order by reference_scheme`;
  ensure(rows.length === 1 && rows[0].reference_scheme === 'shared-v1' && /^[0-9]+$/.test(rows[0].last_sequence), 'The shared reference counter differs.');
  return plain(rows[0]);
}
async function referenceState(tx) {
  // Activation changes only enabled. Include private allocations, all other
  // control fields and metadata excluded from historical business-row hashes.
  return plain(await tx`select 'control' as kind,count(*)::text,
      md5(coalesce(string_agg(md5((to_jsonb(t)-'enabled')::text),',' order by md5((to_jsonb(t)-'enabled')::text)),'')) as digest
      from public.shared_project_reference_counter t
    union all select 'allocations',count(*)::text,md5(coalesce(string_agg(md5(to_jsonb(t)::text),',' order by md5(to_jsonb(t)::text)),''))
      from public.shared_project_references t
    union all select 'project-markers',count(*)::text,md5(coalesce(string_agg(md5(to_jsonb(t)::text),',' order by md5(to_jsonb(t)::text)),''))
      from public.projects t where reference_scheme is not null
    union all select 'calculation-copies',count(*)::text,md5(coalesce(string_agg(md5(to_jsonb(t)::text),',' order by md5(to_jsonb(t)::text)),''))
      from public.skylight_calculations t where reference_copy is not null
    union all select 'calculation-version-copies',count(*)::text,md5(coalesce(string_agg(md5(to_jsonb(t)::text),',' order by md5(to_jsonb(t)::text)),''))
      from public.skylight_calculation_versions t where reference_copy is not null order by kind`);
}
async function verifyStructure(tx, inactive = false) {
  const [ready] = await tx`select public.shared_project_reference_ready() as ready`;
  ensure(ready.ready === true, 'The installed shared reference schema is not ready.');
  const columns = await tx`select table_name,column_name,data_type,is_nullable,column_default from information_schema.columns where table_schema='public'
    and (table_name='projects' and column_name='reference_scheme' or table_name in('skylight_calculations','skylight_calculation_versions') and column_name='reference_copy') order by table_name`;
  ensure(columns.length === 3 && columns.every(row => row.is_nullable === 'YES' && row.column_default === null
    && row.data_type === (row.column_name === 'reference_scheme' ? 'text' : 'integer')), 'Shared reference nullable columns differ.');
  const tables = await tx`select c.relname,c.relrowsecurity,
    has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') as anonymous,
    has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') as authenticated,
    has_table_privilege('service_role',c.oid,'SELECT') as service_read,
    has_table_privilege('service_role',c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') as service_write
    from pg_class c where c.relnamespace='public'::regnamespace and c.relname=any(${newTables}::text[]) order by c.relname`;
  ensure(tables.length === 2 && tables.every(row => row.relrowsecurity && !row.anonymous && !row.authenticated && row.service_read && !row.service_write), 'Private reference table privileges differ.');
  const checks = await tx`select conname,convalidated,pg_get_constraintdef(oid,true) as definition from pg_constraint where connamespace='public'::regnamespace and (
    conrelid='public.projects'::regclass and conname='projects_reference_scheme_valid'
    or conrelid='public.skylight_calculations'::regclass and conname='skylight_calculations_reference_copy_valid'
    or conrelid='public.skylight_calculation_versions'::regclass and conname='skylight_calculation_versions_reference_copy_valid') order by conname`;
  const triggers = await tx`select t.tgname,t.tgenabled,t.tgtype,
    case when c.relname='projects' then t.tgfoid='public.protect_shared_project_reference()'::regprocedure
      else t.tgfoid='public.protect_skylight_reference_copy()'::regprocedure end as expected_function
    from pg_trigger t join pg_class c on c.oid=t.tgrelid where c.relnamespace='public'::regnamespace and (
    c.relname='projects' and t.tgname='projects_guard_shared_reference'
    or c.relname='skylight_calculations' and t.tgname='skylight_calculations_guard_reference_copy'
    or c.relname='skylight_calculation_versions' and t.tgname='skylight_calculation_versions_guard_reference_copy') order by t.tgname`;
  same(checks.map(row => row.conname), [...newConstraints].sort(), 'Reference constraints differ.');
  ensure(checks.every(row => row.convalidated && row.definition.replace(/[()\s]/g, '').toLowerCase()
    === (row.conname === 'projects_reference_scheme_valid' ? "checkreference_schemeisnullorreference_scheme='shared-v1'::text"
      : 'checkreference_copyisnullorreference_copy>=1')), 'A reference check constraint has an unexpected definition.');
  same(triggers.map(row => row.tgname), [...newTriggers].sort(), 'Reference triggers differ.');
  ensure(triggers.every(row => row.tgenabled === 'O' && row.tgtype === 23 && row.expected_function), 'A reference protection trigger differs or is disabled.');
  const saved = await control(tx);
  if (inactive) {
    same(saved, { reference_scheme: 'shared-v1', last_sequence: '4051', enabled: false }, 'Installation must leave the new series disabled at 4051.');
    const [metadata] = await tx`select (select count(*) from public.shared_project_references)::text as allocations,
      (select count(*) from public.projects where reference_scheme is not null)::text as projects,
      (select count(*) from public.skylight_calculations where reference_copy is not null)::text as calculations,
      (select count(*) from public.skylight_calculation_versions where reference_copy is not null)::text as versions`;
    ensure(Object.values(metadata).every(value => value === '0'), 'Installation must not renumber or mark any existing record.');
  }
  return saved;
}
function verifyDeployment(path, plan) {
  const report = JSON.parse(readFileSync(local(path), 'utf8'));
  ensure(report.passed === true && /^[a-f0-9]{40}$/.test(report.commit) && /^[a-f0-9]{40}$/.test(report.tree)
    && /^dpl_[A-Za-z0-9]+$/.test(report.deployment) && report.productionOrigin === 'https://www.alumexflow.com', 'Activation requires a verified production deployment report.');
  const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  ensure(git(['ls-remote', 'origin', 'refs/heads/main']).split(/\s/)[0] === report.commit && git(['rev-parse', `${report.commit}^{tree}`]) === report.tree, 'Production no longer matches the verified deployment.');
  ensure(git(['show', `${report.commit}:src/lib/projects/sharedReference.ts`]).includes("'shared-v1'"), 'The deployed source lacks shared-reference support.');
  ensure(sha(execFileSync('git', ['show', `${report.commit}:${plan.path}`], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] })) === plan.sha256,
    'The deployed migration differs from the reviewed installed schema.');
  return { path, commit: report.commit, tree: report.tree, deployment: report.deployment };
}
export async function runSharedReferenceMigration(args = process.argv.slice(2)) {
  const options = sharedReferenceMigrationArguments(args), plan = sharedReferenceMigrationPlan();
  ensure(process.cwd() === root, 'Run from this repository root.');
  ensure(!options.sha || options.sha === plan.sha256, 'The migration changed after review.');
  const deployment = options.activate ? verifyDeployment(options.deploymentEvidence, plan) : null;
  const environment = fingerprint(process.env), envFile = readFileSync(local('.env.local'));
  const config = parseEnv(envFile.toString('utf8')); validateTarget(config);
  const { default: postgres } = await import(pathToFileURL(local('artifacts/sql-tools/node_modules/postgres/src/index.js')).href);
  const sql = postgres(config.DATABASE_URL, { ssl: 'require', max: 1, connect_timeout: 15, onnotice() {} });
  const correlationId = randomUUID(), directory = resolve(root, `artifacts/shared-reference-migration-${Date.now()}-${correlationId}`);
  mkdirSync(directory, { mode: 0o700 });
  const save = (file, value) => writeFileSync(resolve(directory, file), JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  const rollback = new Error('Expected shared-reference rollback'), fixtureRollback = new Error('Expected fixture rollback');
  let committed = false, previous, previousLedger, expected, phase = 'connect', installedControl;
  const progress = value => { phase = value; process.stderr.write(`Shared references: ${value}\n`); };
  try {
    if (options.inspect) {
      const result = await sql.begin('read only', async tx => {
        await tx`set local statement_timeout='45s'`;
        const installed = await functions(tx, plan); save('installed-functions.json', installed);
        for (const patch of plan.patches) sharedReferencePatchedSource(installed.find(row => row.signature === patch.signature)?.prosrc, patch);
        const [ledger] = await tx`select name,statements from supabase_migrations.schema_migrations where version=${plan.version}`;
        const applied = sharedReferenceLedgerState(ledger, plan);
        return { passed: true, mode: 'inspect', applied, ...(applied ? { control: await verifyStructure(tx) } : {}) };
      });
      const report = { ...result, migrationSha256: plan.sha256, evidence: directory.slice(root.length + 1) }; save('report.json', report); console.log(JSON.stringify(report)); return report;
    }
    if (options.activate) {
      let audits = [], changed = false, beforeControl;
      await sql.begin('isolation level repeatable read', async tx => {
        await tx`set local lock_timeout='5s'`; await tx`set local statement_timeout='120s'`;
        await tx`select pg_advisory_xact_lock(hashtextextended('alumex-migration-deployment',0))`;
        progress('verify-deployed-inactive-schema');
        previous = await functions(tx, plan); verifySharedReferenceFunctions(previous, previous, plan);
        const [ledger] = await tx`select name,statements from supabase_migrations.schema_migrations where version=${plan.version}`;
        ensure(sharedReferenceLedgerState(ledger, plan), 'Activation requires the committed reviewed schema.');
        await tx`select reference_scheme from public.shared_project_reference_counter where reference_scheme='shared-v1' for update`;
        beforeControl = await verifyStructure(tx); const before = await protectedState(tx, plan), referencesBefore = await referenceState(tx);
        if (!beforeControl.enabled) {
          await verifyStructure(tx, true);
          await tx`select set_config('request.jwt.claims','{"role":"service_role"}',true),set_config('request.jwt.claim.role','service_role',true),set_config('request.jwt.claim.sub','',true)`;
          const [actor] = await tx`select auth.uid() as uid,public.audit_actor_id() as audit`;
          ensure(actor.uid === null && actor.audit === null, 'Maintenance must not impersonate a human employee.');
          const result = await tx`update public.shared_project_reference_counter set enabled=true where reference_scheme='shared-v1' and enabled=false and last_sequence=4051 returning reference_scheme`;
          ensure(result.length === 1, 'Exactly the unused shared reference series must be enabled.'); changed = true;
          audits = plain(await tx`insert into public.audit_events(actor_id,actor_role,actor_name,action,entity_type,entity_id,previous_value,new_value,changed_fields,reason,correlation_id)
            values(null,null,'System maintenance','shared_project_reference_series_enabled','system',null,
              ${tx.json({ enabled: false, last_sequence: 4051 })},${tx.json({ enabled: true, next_sequence: 4052, existing_numbers_preserved: true })},
              ${['enabled']}::text[],'User authorized shared KH/RA project, quotation and contract references from 4052 for new records only. Verified application deployed; no human signature or approval recorded.',${correlationId}) returning *`);
          ensure(audits.length === 1 && audits[0].actor_id === null && audits[0].actor_role === null && audits[0].correlation_id === correlationId, 'The activation maintenance audit differs.');
        }
        same(await protectedState(tx, plan, audits.map(row => row.id)), before, 'Activation changed an existing business row, history, function, permission, or unrelated schema.');
        same(await referenceState(tx), referencesBefore, 'Activation changed an allocation, reference metadata, or an unrelated control field.');
        same(await functions(tx, plan), previous, 'Activation changed a routine.');
        installedControl = await control(tx);
        same(installedControl, { ...beforeControl, enabled: true }, 'Activation changed the sequence or another control field.');
        save('activation-audits.json', audits); save('activation-before-state.json', before);
      });
      committed = true; progress('read-back');
      same(await functions(sql, plan), previous, 'Activated schema function read-back differs.');
      const current = await verifyStructure(sql);
      ensure(current.enabled && BigInt(current.last_sequence) >= BigInt(installedControl.last_sequence), 'Activated series read-back differs.');
      if (audits.length) same(plain(await sql`select * from public.audit_events where correlation_id=${correlationId}`), audits, 'The activation audit did not persist.');
      ensure(environment === fingerprint(process.env) && envFile.equals(readFileSync(local('.env.local'))), 'Environment configuration changed.');
      const report = { passed: true, mode: 'activate', committed: true, verified: true, changed, migrationSha256: plan.sha256, fixtureSha256: plan.fixtureSha256,
        seriesEnabled: true, startingSequence: 4052, nextSequence: (BigInt(current.last_sequence) + 1n).toString(), deployment,
        existingBusinessAndHistoryUnchanged: true, existingFunctionPermissionsUnchanged: true, environmentUnchanged: true, evidence: directory.slice(root.length + 1) };
      save('report.json', report); console.log(JSON.stringify(report)); return report;
    }
    try {
      await sql.begin('isolation level repeatable read', async tx => {
        await tx`set local lock_timeout='5s'`; await tx`set local statement_timeout='120s'`;
        await tx`select pg_advisory_xact_lock(hashtextextended('alumex-migration-deployment',0))`;
        progress('baseline'); previous = await functions(tx, plan);
        for (const patch of plan.patches) sharedReferencePatchedSource(previous.find(row => row.signature === patch.signature)?.prosrc, patch);
        [previousLedger] = plain(await tx`select name,statements from supabase_migrations.schema_migrations where version=${plan.version}`);
        const applied = sharedReferenceLedgerState(previousLedger, plan);
        ensure(applied || previous.length === plan.patches.length, 'Unrecorded shared-reference helpers require inspection.');
        if (applied) await verifyStructure(tx, true);
        const before = await protectedState(tx, plan); save('before-functions.json', previous); save('before-state.json', before);
        progress('install-inactive-schema'); await tx.unsafe(plan.body); expected = await functions(tx, plan); verifySharedReferenceFunctions(previous, expected, plan);
        installedControl = await verifyStructure(tx, true);
        same(await protectedState(tx, plan), before, 'Installing the schema changed existing records, history, functions, grants or unrelated schema.');
        progress('synthetic-reference-copy-and-legacy-fixtures');
        try { await tx.savepoint(async fixtureTx => { await fixtureTx.unsafe(plan.fixtureBody); await fixtureTx`set constraints all immediate`; throw fixtureRollback; }); }
        catch (error) { if (error !== fixtureRollback) throw error; }
        await verifyStructure(tx, true);
        same(await protectedState(tx, plan), before, 'Synthetic fixture data escaped rollback.');
        progress('verify-idempotence'); await tx.unsafe(plan.body); same(await functions(tx, plan), expected, 'Repeating the migration changed definitions or grants.');
        same(await verifyStructure(tx, true), installedControl, 'Repeating the migration reset or enabled the reference series.');
        same(await protectedState(tx, plan), before, 'Repeating the migration changed existing data or unrelated schema.');
        if (!applied) await tx`insert into supabase_migrations.schema_migrations(version,name,statements) values(${plan.version},${plan.name},array[${plan.body}]::text[])`;
        if (!options.apply) throw rollback;
      });
      committed = options.apply;
    } catch (error) { if (error !== rollback) throw error; }
    progress('read-back'); same(await functions(sql, plan), options.apply ? expected : previous, 'Committed or rolled-back function read-back differs.');
    const [ledger] = plain(await sql`select name,statements from supabase_migrations.schema_migrations where version=${plan.version}`);
    if (options.apply) { ensure(sharedReferenceLedgerState(ledger, plan), 'Committed migration ledger is missing.'); await verifyStructure(sql, true); }
    else {
      same(ledger ?? null, previousLedger ?? null, 'Rehearsed ledger changes did not roll back.');
      if (!previousLedger) {
        const [restored] = await sql`select to_regclass('public.shared_project_reference_counter') is null as no_counter,to_regclass('public.shared_project_references') is null as no_allocations,
          not exists(select 1 from information_schema.columns where table_schema='public' and table_name='projects' and column_name='reference_scheme') as no_marker`;
        ensure(restored.no_counter && restored.no_allocations && restored.no_marker, 'Rehearsed reference schema did not roll back.');
      }
    }
    ensure(environment === fingerprint(process.env) && envFile.equals(readFileSync(local('.env.local'))), 'Environment configuration changed.');
    const report = { passed: true, mode: options.apply ? 'apply' : 'rollback-rehearsal', committed, verified: true,
      migrationSha256: plan.sha256, fixtureSha256: plan.fixtureSha256, existingReferenceRoutines: plan.patches.length, newHelpers: plan.definitions.length,
      installedInactive: true, startingSequence: 4052, existingNumbersAndBusinessHistoryUnchanged: true, syntheticReferencesCopiesAndLegacyGuardsVerified: true,
      existingFunctionPermissionsUnchanged: true, idempotenceVerified: true, environmentUnchanged: true, evidence: directory.slice(root.length + 1) };
    save('report.json', report); console.log(JSON.stringify(report)); return report;
  } catch (error) {
    save('private-diagnostic.json', { message: error?.message, where: error?.where, detail: error?.detail, code: error?.code });
    const report = { passed: false, committed, phase, error: error instanceof SharedReferenceMigrationError ? error.message : 'Guarded shared-reference migration failed; no credentials are printed.', ...errorMetadata(error), evidence: directory.slice(root.length + 1) };
    save('failure.json', report); console.error(JSON.stringify(report)); throw new SharedReferenceMigrationError(report.error);
  } finally { await sql.end({ timeout: 5 }); }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) runSharedReferenceMigration().catch(error => {
  if (error instanceof SharedReferenceMigrationError) console.error(error.message);
  process.exitCode = 1;
});
