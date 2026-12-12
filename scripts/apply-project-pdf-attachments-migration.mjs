import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { parseEnv } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { errorMetadata, fingerprint, validateTarget } from './revise-contract-opening-schedules.mjs';
import { transactionBody } from './apply-project-archive-migration.mjs';
import { skylightEngineerArguments, verifySkylightEngineerLedger } from './apply-skylight-engineer-calculations-migration.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const version = '20261212020000', name = 'project_pdf_attachments';
const signatureByName = {
  require_project_pdf_access: 'public.require_project_pdf_access(uuid,uuid,boolean)',
  list_project_pdfs: 'public.list_project_pdfs(uuid,uuid)',
  reserve_project_pdf: 'public.reserve_project_pdf(uuid,uuid,uuid,text,bigint)',
  get_project_pdf: 'public.get_project_pdf(uuid,uuid,uuid,boolean)',
  finalize_project_pdf: 'public.finalize_project_pdf(uuid,uuid,uuid,bigint)',
  fail_project_pdf: 'public.fail_project_pdf(uuid,uuid,uuid)',
};
const signatures = Object.values(signatureByName);
const rollback = new Error('Expected project PDF migration rehearsal rollback');
const fixtureRollback = new Error('Expected project PDF semantic verification rollback');
class MigrationError extends Error {}
const ensure = (condition, message) => { if (!condition) throw new MigrationError(message); };
const same = (actual, expected, message) => ensure(fingerprint(actual) === fingerprint(expected), message);
const plain = value => JSON.parse(JSON.stringify(value));
const md5 = value => createHash('md5').update(value).digest('hex');
function local(path) {
  const requested = resolve(root, path); ensure(requested.startsWith(root + sep), 'Repository boundary mismatch.');
  const actual = realpathSync(requested); ensure(actual.startsWith(root + sep), 'Repository boundary mismatch.'); return actual;
}

export function projectPdfMigrationPlan() {
  const path = `supabase/migrations/${version}_${name}.sql`, source = readFileSync(local(path), 'utf8');
  const definitions = [...source.matchAll(/create or replace function public\.([a-z_]+)\([\s\S]*?as \$\$([\s\S]*?)\$\$;/g)]
    .map(([, proname, prosrc]) => ({ proname, signature: signatureByName[proname], prosrc, body_md5: md5(prosrc) }));
  ensure(definitions.length === signatures.length && new Set(definitions.map(row => row.signature)).size === signatures.length
    && definitions.every(row => row.signature), 'Only the reviewed project PDF routines may be installed.');
  const guards = [...source.matchAll(/\('(public\.[^']+)','([a-f0-9]{32})'\)/g)].map(([, signature, body_md5]) => ({ signature, body_md5 }));
  same(guards, definitions.map(({ signature, body_md5 }) => ({ signature, body_md5 })), 'Project PDF baseline digests differ from their definitions.');
  const fixturePath = 'tests/database/project-pdf-attachments.sql', fixtureSource = readFileSync(local(fixturePath), 'utf8');
  return { version, name, path, source, body: transactionBody(source), definitions,
    fixturePath, fixtureBody: transactionBody(fixtureSource, 'rollback'), fixtureSha256: createHash('sha256').update(fixtureSource).digest('hex'),
    sha256: createHash('sha256').update(source).digest('hex') };
}

async function targets(tx) {
  const functions = plain(await tx`select requested.signature,p.proname,p.prosrc,md5(p.prosrc) as body_md5,
    p.prosecdef,p.proconfig,p.proowner::text as owner,p.proacl::text as grants,
    has_function_privilege('anon',p.oid,'execute') as anon,
    has_function_privilege('authenticated',p.oid,'execute') as authenticated,
    has_function_privilege('service_role',p.oid,'execute') as service
    from unnest(${signatures}::text[]) requested(signature) join pg_proc p on p.oid=to_regprocedure(requested.signature) order by requested.signature`);
  const column = plain(await tx`select a.atttypid::regtype::text as type,a.attnotnull as required,pg_get_expr(d.adbin,d.adrelid) as default_value
    from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum
    where a.attrelid='public.documents'::regclass and a.attname='upload_status' and not a.attisdropped`);
  const constraints = plain(await tx`select conname,pg_get_constraintdef(oid) as definition,convalidated
    from pg_constraint where conrelid='public.documents'::regclass and conname='documents_upload_status_check'`);
  const policies = plain(await tx`select schemaname,tablename,policyname,permissive,roles,cmd,qual,with_check
    from pg_policies where policyname='project_pdf_service_only' and (schemaname,tablename) in (('public','documents'),('storage','objects'))
    order by schemaname,tablename`);
  return { functions, column, constraints, policies };
}

export function verifyProjectPdfTargets(state, plan) {
  ensure(state.functions.length === signatures.length, 'The project PDF function set differs.');
  for (const row of state.functions) {
    const reviewed = plan.definitions.find(value => value.signature === row.signature && value.proname === row.proname);
    ensure(reviewed && row.prosrc === reviewed.prosrc && row.body_md5 === reviewed.body_md5 && row.prosecdef
      && fingerprint(row.proconfig) === fingerprint(['search_path=public']) && !row.anon && !row.authenticated && row.service,
    'A project PDF routine body or its service-only privileges differ.');
  }
  same(state.column, [{ type: 'text', required: true, default_value: "'ready'::text" }], 'The PDF upload-status column differs.');
  same(state.constraints, [{ conname: 'documents_upload_status_check',
    definition: "CHECK ((upload_status = ANY (ARRAY['uploading'::text, 'ready'::text, 'failed'::text])))", convalidated: true }],
  'The PDF upload-status constraint differs.');
  const expression = (bucket, path) => `(NOT ((${bucket} = 'project-attachments'::text) AND (split_part(${path}, '/'::text, 2) = 'project-pdfs'::text)))`;
  const expectedPolicies = [{ schemaname: 'public', tablename: 'documents', bucket: 'storage_bucket', path: 'storage_path' },
    { schemaname: 'storage', tablename: 'objects', bucket: 'bucket_id', path: 'name' }].map(({ bucket, path, ...relation }) => ({
    ...relation, policyname: 'project_pdf_service_only', permissive: 'RESTRICTIVE', roles: ['anon', 'authenticated'], cmd: 'ALL',
    qual: expression(bucket, path), with_check: expression(bucket, path),
  }));
  same(state.policies, expectedPolicies, 'The PDF metadata or storage namespace restriction differs.');
  return true;
}

async function protectedState(tx, excludeNewStatus) {
  const tables = await tx`select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relkind in ('r','p') and (c.relname in ('projects','documents','openings','sales_workflows',
      'notifications','audit_events','contracts','quotations','project_finance','operations_handoffs') or c.relname ~ '^(finance_|contract_|quotation_|skylight_)') order by c.relname`;
  ensure(tables.length && tables.every(row => /^[a-z_][a-z0-9_]*$/.test(row.relname)), 'Unexpected protected-table identifiers.');
  const records = await tx.unsafe(tables.map(({ relname }) => {
    const row = excludeNewStatus && relname === 'documents' ? "to_jsonb(t)-'upload_status'" : 'to_jsonb(t)';
    return `select '${relname}' as name,count(*)::text as count,md5(coalesce(string_agg(md5((${row})::text),',' order by md5((${row})::text)),'')) as digest from public."${relname}" t`;
  }).concat(["select 'storage.buckets',count(*)::text,md5(coalesce(string_agg(md5(to_jsonb(t)::text),',' order by md5(to_jsonb(t)::text)),'')) from storage.buckets t",
    "select 'storage.objects',count(*)::text,md5(coalesce(string_agg(md5(to_jsonb(t)::text),',' order by md5(to_jsonb(t)::text)),'')) from storage.objects t"]).join(' union all ') + ' order by name');
  const functions = await tx`select p.oid::text as identity,md5(to_jsonb(p)::text) as digest from pg_proc p
    join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','storage')
    and p.oid not in (select routine from (select to_regprocedure(signature) as routine from unnest(${signatures}::text[]) signature) expected where routine is not null)
    order by p.oid`;
  const schema = await tx`select 'column' as kind,n.nspname,c.relname,a.attnum::text as identity,md5(to_jsonb(a)::text) as digest
    from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace
    where n.nspname in ('public','storage') and not(n.nspname='public' and c.relname='documents' and a.attname='upload_status')
    union all select 'default',n.nspname,c.relname,a.attname,md5(pg_get_expr(d.adbin,d.adrelid)) from pg_attrdef d
      join pg_attribute a on a.attrelid=d.adrelid and a.attnum=d.adnum join pg_class c on c.oid=d.adrelid join pg_namespace n on n.oid=c.relnamespace
      where n.nspname in ('public','storage') and not(n.nspname='public' and c.relname='documents' and a.attname='upload_status')
    union all select 'trigger',n.nspname,c.relname,t.tgname,md5(to_jsonb(t)::text) from pg_trigger t
      join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','storage')
    union all select 'constraint',n.nspname,c.relname,k.conname,md5(to_jsonb(k)::text) from pg_constraint k
      join pg_class c on c.oid=k.conrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','storage')
      and not(n.nspname='public' and c.relname='documents' and k.conname='documents_upload_status_check')
    union all select 'policy',n.nspname,c.relname,p.polname,md5(to_jsonb(p)::text) from pg_policy p
      join pg_class c on c.oid=p.polrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','storage')
      and not(p.polname='project_pdf_service_only' and (n.nspname,c.relname) in (('public','documents'),('storage','objects')))
    union all select 'relation',n.nspname,c.relname,c.oid::text,md5(jsonb_build_array(c.relkind,c.relowner,c.relacl,c.relrowsecurity,c.relforcerowsecurity)::text)
      from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','storage')
    order by kind,nspname,relname,identity`;
  const ledger = await tx`select version,name,md5(coalesce(statements::text,'')) as digest from supabase_migrations.schema_migrations where version<>${version} order by version`;
  return Object.fromEntries(Object.entries({ records, functions, schema, ledger }).map(([key, value]) => [key, fingerprint(plain(value))]));
}

async function preflight(tx, plan) {
  const required = await tx`select signature,to_regprocedure(signature) is not null as installed from unnest(${[
    'public.employee_can_access_project_row(uuid,text,uuid,uuid,text)', 'public.effective_project_branch(text,text,text)', 'public.set_audit_actor(uuid)',
  ]}::text[]) signature`;
  ensure(required.every(row => row.installed), 'A project authorization prerequisite is missing.');
  const [bucket] = await tx`select public,file_size_limit,allowed_mime_types from storage.buckets where id='project-attachments'`;
  ensure(bucket && !bucket.public && Number(bucket.file_size_limit) === 26214400
    && (!bucket.allowed_mime_types || bucket.allowed_mime_types.includes('application/pdf')), 'The existing private PDF storage bucket differs.');
  const [ledger] = await tx`select name,statements from supabase_migrations.schema_migrations where version=${version}`;
  const applied = verifySkylightEngineerLedger(ledger, plan), current = await targets(tx);
  for (const row of current.functions) ensure(plan.definitions.some(value => value.signature === row.signature && value.body_md5 === row.body_md5), 'An existing PDF routine differs from the reviewed source.');
  if (applied) verifyProjectPdfTargets(current, plan);
  else ensure(current.column.length === 0 && current.constraints.length === 0 && current.policies.length === 0 && current.functions.length === 0,
    'A partial project PDF schema exists without its reviewed migration ledger.');
  return { applied, hasStatus: current.column.length > 0, targets: current };
}

export async function runProjectPdfAttachmentsMigration(args = process.argv.slice(2)) {
  const options = skylightEngineerArguments(args), plan = projectPdfMigrationPlan();
  ensure(process.cwd() === root, 'Run from the repository root.');
  ensure(!options.sha || options.sha === plan.sha256, 'The reviewed migration SHA changed.');
  const environment = fingerprint(process.env), environmentFile = readFileSync(local('.env.local'));
  const config = parseEnv(environmentFile.toString()); validateTarget(config);
  const { default: postgres } = await import(pathToFileURL(local('artifacts/sql-tools/node_modules/postgres/src/index.js')).href);
  const sql = postgres(config.DATABASE_URL, { ssl: 'require', max: 1, connect_timeout: 15, onnotice() {}, connection: { application_name: `alumex-project-pdf-${process.pid}` } });
  const directory = resolve(root, `artifacts/project-pdf-migration-${Date.now()}-${randomUUID()}`); mkdirSync(directory, { mode: 0o700 });
  const save = (file, data) => writeFileSync(resolve(directory, file), JSON.stringify(data, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  let committed = false, phase = 'inspection';
  try {
    if (options.inspect) {
      const inspection = await sql.begin('read only', async tx => { await tx`set local statement_timeout='30s'`; const result = await preflight(tx, plan); return { applied: result.applied }; });
      const report = { passed: true, mode: 'read-only-inspection', committed: false, migrationVersion: version, migrationSha256: plan.sha256, ...inspection };
      save('report.json', report); return report;
    }
    async function execute(apply) {
      let result, initial, after, semanticVerification;
      try {
        await sql.begin('isolation level repeatable read', async tx => {
          await tx`set local lock_timeout='5s'`; await tx`set local statement_timeout='60s'`;
          await tx`select pg_advisory_xact_lock(hashtextextended('alumex-migration-deployment',0))`;
          phase = apply ? 'apply-preflight' : 'rehearsal-preflight'; initial = await preflight(tx, plan);
          const before = await protectedState(tx, !initial.hasStatus);
          save(`${apply ? 'apply' : 'rehearsal'}-before.json`, { fingerprints: before, targets: initial.targets });
          phase = apply ? 'apply-schema' : 'rehearsal-schema';
          if (!initial.applied) await tx.unsafe(plan.body);
          after = await targets(tx); verifyProjectPdfTargets(after, plan);
          same(await protectedState(tx, !initial.hasStatus), before, 'Existing files, business records, storage settings or unrelated schema changed.');
          if (!initial.hasStatus) {
            const [legacy] = await tx`select count(*)::text as invalid from public.documents where upload_status is distinct from 'ready'`;
            ensure(legacy.invalid === '0', 'Existing documents did not retain the ready default.');
          }
          await tx.unsafe(plan.body);
          same(await targets(tx), after, 'The project PDF migration is not idempotent.');
          same(await protectedState(tx, !initial.hasStatus), before, 'Repeated migration changed existing files, metadata or unrelated schema.');
          if (!apply) {
            phase = 'rehearsal-semantic-verification';
            const [contextBefore] = await tx`select current_user as role,public.audit_actor_id()::text as actor`;
            let cases;
            try {
              await tx.savepoint(async fixture => {
                await fixture.unsafe(plan.fixtureBody);
                cases = plain(await fixture`select case_name,status,detail from pg_temp.project_pdf_verification_results order by case_name`);
                throw fixtureRollback;
              });
            } catch (error) { if (error !== fixtureRollback) throw error; }
            ensure(cases?.length && cases.every(row => ['passed', 'skipped'].includes(row.status)), 'Semantic verification did not report its actual coverage.');
            const [contextAfter] = await tx`select current_user as role,public.audit_actor_id()::text as actor`;
            same(plain(contextAfter), plain(contextBefore), 'A verification role or audit actor escaped its savepoint.');
            same(await targets(tx), after, 'Semantic verification changed the reviewed PDF schema.');
            same(await protectedState(tx, !initial.hasStatus), before, 'Semantic verification did not roll back document reservations, audit rows or other existing records.');
            semanticVerification = { cases, passed: cases.filter(row => row.status === 'passed').length,
              skipped: cases.filter(row => row.status === 'skipped').length, rolledBack: true,
              fileBytesUploaded: false, fixtureSha256: plan.fixtureSha256 };
            save('rehearsal-semantic-verification.json', semanticVerification);
          }
          if (!initial.applied) await tx`insert into supabase_migrations.schema_migrations(version,name,statements) values(${version},${name},array[${plan.body}]::text[])`;
          result = { previouslyApplied: initial.applied, existingFilesAndRecordsUnchanged: true, bucketConfigurationUnchanged: true,
            unrelatedSchemaAndPermissionsUnchanged: true, exactPdfSchemaVerified: true, idempotenceVerified: true,
            ...(semanticVerification ? { semanticVerification } : {}) };
          save(`${apply ? 'apply' : 'rehearsal'}-verified.json`, { ...result, targets: after });
          if (!apply) throw rollback;
        });
      } catch (error) { if (error !== rollback) throw error; }
      if (apply) committed = true;
      phase = apply ? 'apply-readback' : 'rollback-readback';
      await sql.begin('read only', async tx => {
        await tx`set local statement_timeout='30s'`;
        const [ledger] = await tx`select name,statements from supabase_migrations.schema_migrations where version=${version}`;
        if (apply || initial.applied) ensure(verifySkylightEngineerLedger(ledger, plan), 'Migration ledger readback differs.');
        else ensure(!ledger, 'The rehearsal migration ledger did not roll back.');
        same(await targets(tx), apply ? after : initial.targets, 'Committed or rolled-back project PDF schema readback differs.');
      });
      return { ...result, committed: apply, rollbackVerified: !apply };
    }
    const rehearsal = await execute(false), applied = options.apply ? await execute(true) : undefined;
    const report = { passed: true, committed, migrationVersion: version, migrationSha256: plan.sha256,
      rehearsal, ...(applied ? { applied } : {}), environmentUnchanged: true, directory: directory.slice(root.length + 1) };
    save('report.json', report); return report;
  } catch (error) {
    save('failure.json', { phase, committed, ...errorMetadata(error), ...(error instanceof MigrationError ? { message: error.message } : {}) });
    throw new MigrationError(`Project PDF migration failed; see ${directory.slice(root.length + 1)}. No credentials or business records are printed.`);
  } finally {
    try { ensure(fingerprint(process.env) === environment && environmentFile.equals(readFileSync(local('.env.local'))), 'Environment configuration changed.'); }
    finally { await sql.end({ timeout: 5 }); }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(await runProjectPdfAttachmentsMigration())); }
  catch (error) { console.error(error instanceof MigrationError ? error.message : 'Project PDF migration verification failed.'); process.exitCode = 1; }
}
