import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { parseEnv } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { migrationArguments, transactionBody } from './apply-project-archive-migration.mjs';
import { validateTarget } from './revise-contract-opening-schedules.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const version = '20261217030000', name = 'finance_actual_contract_values';
const table = 'finance_contract_values';
const newRoutines = new Map([
  ['public.finance_actual_contract_total(uuid,text,text,boolean)', false],
  ['public.record_finance_contract_value(uuid,integer,uuid,numeric,uuid,text)', true],
  ['public.finance_contract_values_ready()', true],
]);
const totalRoutines = [
  ['public.confirm_finance_first_payment(uuid,integer,numeric,uuid)', true, 'effective_contract'],
  ['public.record_finance_project_payment(uuid,integer,numeric,uuid,uuid,text)', true, 'effective_contract'],
  ['public.record_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric)', true, 'effective_contract'],
  ['public.request_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric)', true, 'flow.contract'],
  ['public.apply_approved_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric)', true, 'flow.contract'],
  ['public.confirm_finance_final_payment(uuid,integer,uuid)', true, 'effective_contract'],
  ['public.edit_finance_project_payment(uuid,integer,uuid,integer,uuid,numeric,uuid,text)', false, 'effective_contract'],
];
const evidenceSignature = 'public.require_operations_final_payment_evidence()';
const mutableRoutines = [...totalRoutines.map(([signature]) => signature), evidenceSignature];
const evidenceBefore = '        from public.finance_payment_edits where project_id=new.id and final_payment_reopened),0)) then';
const evidenceAfter = `        from (
          select project_id,source_workflow_revision,final_payment_reopened from public.finance_payment_edits
          union all select project_id,source_workflow_revision,final_payment_reopened from public.finance_contract_values
        ) reopened where project_id=new.id and final_payment_reopened),0)) then`;
const fingerprint = value => createHash('sha256').update(typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value)).digest('hex');
const literal = value => "'" + value.replaceAll("'", "''") + "'";
const list = values => values.map(literal).join(',');

function local(file) {
  const path = realpathSync(resolve(root, file));
  assert.ok(path.startsWith(root + sep), 'Actual-value migration inputs must remain in this repository.');
  return path;
}

export function financeActualContractValuesPlan() {
  const path = `supabase/migrations/${version}_${name}.sql`, source = readFileSync(local(path), 'utf8');
  return { version, name, path, source, body: transactionBody(source), sha256: fingerprint(source) };
}

export function financeActualContractValuesDefinitions(source = financeActualContractValuesPlan().source) {
  const bodies = new Map([...source.matchAll(/create function public\.([a-z_]+)\([^;]*?\)[\s\S]*?as \$\$([\s\S]*?)\$\$;/gi)]
    .map(match => [match[1], match[2]]));
  assert.equal(bodies.size, newRoutines.size, 'The new actual-value routine inventory differs from review.');
  return Object.fromEntries([...newRoutines].map(([signature]) => {
    const body = bodies.get(signature.slice(7, signature.indexOf('(')));
    assert.ok(body, 'A reviewed actual-value routine definition is missing.');
    return [signature, body];
  }));
}

export function financeActualContractValuesExpectedDefinitions(rows, plan = financeActualContractValuesPlan()) {
  const sources = new Map(rows.map(row => [row.signature, row.prosrc]));
  function replaceOnce(signature, previous, replacement) {
    const source = sources.get(signature);
    assert.equal(typeof source, 'string', 'A reviewed actual-value predecessor routine is missing.');
    assert.equal(source.split(previous).length, 2, 'A reviewed actual-value predecessor anchor differs.');
    sources.set(signature, source.replace(previous, replacement));
  }
  for (const [signature, required, expression] of totalRoutines) {
    const previous = `  contract_total:=(${expression}#>>'{quotation,total}')::numeric;`;
    replaceOnce(signature, previous, previous + `\n  contract_total:=coalesce(public.finance_actual_contract_total(p_project,${expression}#>>'{quotation,currency}',flow.contract->>'number',${required}),contract_total);`);
  }
  replaceOnce(evidenceSignature, evidenceBefore, evidenceAfter);
  return { ...Object.fromEntries(mutableRoutines.map(signature => [signature, sources.get(signature)])), ...financeActualContractValuesDefinitions(plan.source) };
}

// One simple-protocol request contains the entire DDL window, catalog/data
// preservation checks, exact source checks and commit/rollback. A pooler cannot
// leave a transaction waiting between metadata reads.
export function financeActualContractValuesBatch(plan = financeActualContractValuesPlan(), apply = false) {
  const signature = "n.nspname||'.'||p.proname||'('||replace(oidvectortypes(p.proargtypes),', ',',')||')'";
  const ordinary = `not(n.nspname='public' and c.relname=${literal(table)})`;
  const catalog = `select jsonb_build_object(
    'relations',(select coalesce(jsonb_agg(to_jsonb(r) order by r.nspname collate "C",r.relname collate "C"),'[]'::jsonb) from
      (select n.nspname,c.relname,c.relkind,c.relrowsecurity,c.relforcerowsecurity,c.relacl::text,c.reloptions
       from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','auth','storage')
         and c.relkind in ('r','p','v','m','S','f') and ${ordinary}) r),
    'columns',(select coalesce(jsonb_agg(to_jsonb(r) order by r.nspname collate "C",r.relname collate "C",r.attnum),'[]'::jsonb) from
      (select n.nspname,c.relname,a.attname,a.attnum,format_type(a.atttypid,a.atttypmod) as type,a.attnotnull,a.attidentity,a.attgenerated,
         a.attacl::text,pg_get_expr(d.adbin,d.adrelid) as default_expression
       from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace
         left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum
       where n.nspname in ('public','auth','storage') and c.relkind in ('r','p','v','m','f') and a.attnum>0 and not a.attisdropped and ${ordinary}) r),
    'constraints',(select coalesce(jsonb_agg(to_jsonb(r) order by r.nspname collate "C",r.relname collate "C",r.conname collate "C"),'[]'::jsonb) from
      (select n.nspname,c.relname,con.conname,con.contype,con.convalidated,con.condeferrable,con.condeferred,pg_get_constraintdef(con.oid) as definition
       from pg_constraint con join pg_class c on c.oid=con.conrelid join pg_namespace n on n.oid=c.relnamespace
       where n.nspname in ('public','auth','storage') and ${ordinary}) r),
    'indexes',(select coalesce(jsonb_agg(to_jsonb(r) order by r.schemaname collate "C",r.tablename collate "C",r.indexname collate "C"),'[]'::jsonb) from
      (select schemaname,tablename,indexname,indexdef from pg_indexes where schemaname in ('public','auth','storage')
        and not(schemaname='public' and tablename=${literal(table)})) r),
    'triggers',(select coalesce(jsonb_agg(to_jsonb(r) order by r.nspname collate "C",r.relname collate "C",r.tgname collate "C"),'[]'::jsonb) from
      (select n.nspname,c.relname,t.tgname,t.tgenabled,pg_get_triggerdef(t.oid) as definition from pg_trigger t
        join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace
       where n.nspname in ('public','auth','storage') and not t.tgisinternal and ${ordinary}) r),
    'policies',(select coalesce(jsonb_agg(to_jsonb(r) order by r.schemaname collate "C",r.tablename collate "C",r.policyname collate "C"),'[]'::jsonb) from
      (select schemaname,tablename,policyname,permissive,roles,cmd,qual,with_check from pg_policies where schemaname in ('public','auth','storage')
        and not(schemaname='public' and tablename=${literal(table)})) r),
    'routines',(select coalesce(jsonb_agg(to_jsonb(r) order by r.signature collate "C"),'[]'::jsonb) from
      (select ${signature} as signature,to_jsonb(p)-'prosrc' as metadata,
        case when ${signature} in (${list(mutableRoutines)}) then null else p.prosrc end as source
       from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','auth','storage')
         and ${signature} not in (${list([...newRoutines.keys()])})) r))`;
  const totalChanges = totalRoutines.map(([routine, required, expression]) => {
    const previous = `  contract_total:=(${expression}#>>'{quotation,total}')::numeric;`;
    const replacement = previous + `\n  contract_total:=coalesce(public.finance_actual_contract_total(p_project,${expression}#>>'{quotation,currency}',flow.contract->>'number',${required}),contract_total);`;
    return `(${literal(routine)},${literal(previous)},${literal(replacement)})`;
  });
  const changes = [...totalChanges, `(${literal(evidenceSignature)},${literal(evidenceBefore)},${literal(evidenceAfter)})`].join(',\n');
  const body = literal(plan.body), reviewedVersion = literal(plan.version), reviewedName = literal(plan.name);
  return `begin isolation level repeatable read;
set local lock_timeout='5s'; set local statement_timeout='60s'; set local idle_in_transaction_session_timeout='15s';
select pg_advisory_xact_lock(hashtextextended('alumex-migration-deployment',0));
do $finance_actual_values_batch$
declare existing boolean; entry record; item record; routine record; access record; source text; inventory_query text;
  before_business jsonb; after_business jsonb; before_ledger jsonb; after_ledger jsonb;
  before_catalog jsonb; after_catalog jsonb; section text; checks jsonb; report jsonb;
  expected jsonb:=${literal(JSON.stringify(financeActualContractValuesDefinitions(plan.source)))}::jsonb;
  grants jsonb:=${literal(JSON.stringify(Object.fromEntries(newRoutines)))}::jsonb;
begin
  if not public.finance_payment_edits_ready() then raise exception 'Finance actual-value prerequisites are unavailable.'; end if;
  select name,statements into entry from supabase_migrations.schema_migrations where version=${reviewedVersion};
  existing:=found;
  if existing and (entry.name is distinct from ${reviewedName} or entry.statements is distinct from array[${body}]::text[]) then
    raise exception 'Existing actual-value migration ledger differs from review.';
  end if;
  if not existing then
    if to_regclass('public.finance_contract_values') is not null or exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where ${signature} in (${list([...newRoutines.keys()])})) then raise exception 'Unrecorded actual-value schema exists.'; end if;
    for item in select * from (values ${changes}) changes(signature,previous,replacement) loop
      select p.prosrc into source from pg_proc p where p.oid=to_regprocedure(item.signature);
      if source is null or cardinality(string_to_array(source,item.previous))<>2 then raise exception 'Actual-value predecessor source differs from review.'; end if;
      expected:=expected||jsonb_build_object(item.signature,replace(source,item.previous,item.replacement));
    end loop;
  end if;
  select string_agg(format('select %L as name,count(*)::text as count,md5(coalesce(string_agg(md5(to_jsonb(t)::text),'','' order by md5(to_jsonb(t)::text)),'''')) as digest from %I.%I t',
    n.nspname||'.'||c.relname,n.nspname,c.relname),' union all ' order by n.nspname,c.relname) into inventory_query
    from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','auth','storage') and c.relkind in ('r','p') and ${ordinary};
  if inventory_query is null then raise exception 'Business table inventory is empty.'; end if;
  inventory_query:='select jsonb_agg(to_jsonb(r) order by r.name collate "C") from ('||inventory_query||') r';
  execute inventory_query into before_business;
  select coalesce(jsonb_agg(jsonb_build_object('version',version,'name',name,'digest',md5(coalesce(statements::text,''))) order by version),'[]'::jsonb)
    into before_ledger from supabase_migrations.schema_migrations where version<>${reviewedVersion};
  ${catalog} into before_catalog;
  if not existing then
    execute ${body};
    insert into supabase_migrations.schema_migrations(version,name,statements) values(${reviewedVersion},${reviewedName},array[${body}]::text[]);
    if exists(select 1 from public.finance_contract_values) then raise exception 'The migration invented actual contract values.'; end if;
  end if;
  ${catalog} into after_catalog;
  foreach section in array array['relations','columns','constraints','indexes','triggers','policies','routines'] loop
    if before_catalog->section is distinct from after_catalog->section then raise exception 'Actual-value migration changed protected %.',section; end if;
  end loop;
  execute inventory_query into after_business;
  select coalesce(jsonb_agg(jsonb_build_object('version',version,'name',name,'digest',md5(coalesce(statements::text,''))) order by version),'[]'::jsonb)
    into after_ledger from supabase_migrations.schema_migrations where version<>${reviewedVersion};
  if before_business is distinct from after_business or before_ledger is distinct from after_ledger then raise exception 'Actual-value migration changed existing business records or unrelated history.'; end if;
  for item in select key as signature,value#>>'{}' as source from jsonb_each(expected) loop
    select p.prosrc,p.prosecdef,p.proconfig,
      has_function_privilege('service_role',p.oid,'EXECUTE') as service,
      has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated,
      has_function_privilege('anon',p.oid,'EXECUTE') as anon into routine from pg_proc p where p.oid=to_regprocedure(item.signature);
    if not found or routine.prosrc is distinct from item.source or not routine.prosecdef
      or not coalesce(routine.proconfig @> array['search_path=public']::text[],false) then raise exception 'Actual-value routine source or security metadata differs from review.'; end if;
    if grants ? item.signature and (routine.service is distinct from (grants->>item.signature)::boolean or routine.authenticated or routine.anon) then
      raise exception 'Actual-value routine grants differ from review.';
    end if;
  end loop;
  select c.relrowsecurity,has_table_privilege('service_role',c.oid,'SELECT') as service_read,
    has_table_privilege('service_role',c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') as service_write,
    has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') as authenticated,
    has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') as anon
    into access from pg_class c where c.oid='public.finance_contract_values'::regclass;
  if not access.relrowsecurity or not access.service_read or access.service_write or access.authenticated or access.anon then raise exception 'Actual-value history access differs from review.'; end if;
  select jsonb_build_object('finance_payment_edits_ready',public.finance_payment_edits_ready(),
    'finance_contract_values_ready',public.finance_contract_values_ready()) into checks;
  if exists(select 1 from jsonb_each(checks) where value is distinct from 'true'::jsonb) then raise exception 'Finance actual-value readiness is incomplete.'; end if;
  report:=jsonb_build_object('mode',case when existing then 'existing' when ${apply ? 'true' : 'false'} then 'apply' else 'rehearsal' end,
    'readiness',checks,'businessRecordsUnchanged',true,'unrelatedSchemaUnchanged',true,'existingRoutineMetadataAndGrantsUnchanged',true,
    'serverAssertionsPassed',true,'businessFixturesExecuted',false,'paymentCallsExecuted',false,'rollback',${apply ? 'false' : 'true'});
  perform set_config('app.finance_actual_value_migration_report',report::text,true);
end;
$finance_actual_values_batch$;
select current_setting('app.finance_actual_value_migration_report')::jsonb as migration_report;
${apply ? 'commit' : 'rollback'};`;
}

export async function runFinanceActualContractValuesMigration(options = {}) {
  assert.equal(process.cwd(), root, 'Run the actual-value migration from this repository.');
  const plan = financeActualContractValuesPlan();
  if (options.apply) assert.equal(options.sha, plan.sha256, 'Apply requires the exact reviewed migration SHA.');
  if (options.sha) assert.equal(options.sha, plan.sha256, 'The reviewed migration SHA changed.');
  const environment = fingerprint(process.env), environmentFile = readFileSync(local('.env.local'));
  const config = parseEnv(environmentFile.toString()); validateTarget(config);
  const { default: postgres } = await import(pathToFileURL(local('artifacts/sql-tools/node_modules/postgres/src/index.js')).href);
  const sql = postgres(config.DATABASE_URL, { ssl: 'require', max: 1, prepare: false, connect_timeout: 15,
    onnotice() {}, connection: { application_name: 'alumex-finance-actual-contract-values-migration' } });
  const directory = resolve(root, `artifacts/finance-actual-contract-values-migration-${Date.now()}`);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const save = (file, value) => writeFileSync(resolve(directory, file), JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  let committed = false;
  async function execute(apply) {
    options.onProgress?.(apply ? 'apply_server_batch' : 'rehearsal_server_batch');
    const results = await sql.unsafe(financeActualContractValuesBatch(plan, apply), [], { simple: true });
    if (apply) committed = true;
    const report = results.flatMap(result => [...result]).find(row => row.migration_report)?.migration_report;
    assert.ok(report?.serverAssertionsPassed && report.businessRecordsUnchanged && report.unrelatedSchemaUnchanged,
      'The actual-value migration did not return a verified preservation report.');
    return report;
  }
  try {
    const rehearsal = await execute(false); save('rehearsal.json', rehearsal);
    const applied = options.apply ? await execute(true) : null;
    assert.equal(fingerprint(process.env), environment, 'Process environment changed.');
    assert.ok(environmentFile.equals(readFileSync(local('.env.local'))), 'Repository environment configuration changed.');
    const report = { passed: true, committed, version, name, sha256: plan.sha256, rehearsal, applied,
      environmentUnchanged: true, completedAt: new Date().toISOString(), directory: directory.slice(root.length + 1) };
    save('report.json', report); return report;
  } catch (error) {
    const report = { passed: false, committed,
      code: typeof error.code === 'string' && /^[A-Z0-9_]{1,64}$/.test(error.code) ? error.code : null,
      message: error instanceof assert.AssertionError ? error.message.split('\n')[0] : 'Actual-value migration failed; no credentials or source records are printed.' };
    save('failure.json', report); throw new Error(JSON.stringify({ ...report, directory: directory.slice(root.length + 1) }));
  } finally { await sql.end({ timeout: 5 }); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runFinanceActualContractValuesMigration({ ...migrationArguments(process.argv.slice(2)), onProgress: phase => console.log(JSON.stringify({ phase })) })
    .then(report => console.log(JSON.stringify(report))).catch(error => { console.error(error.message); process.exitCode = 1; });
}
