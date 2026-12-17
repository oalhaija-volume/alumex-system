import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { parseEnv } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { migrationArguments, transactionBody } from './apply-project-archive-migration.mjs';
import { validateTarget } from './revise-contract-opening-schedules.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const version = '20261217020000', name = 'finance_payment_edits';
const ledgerTable = 'finance_project_payments';
const newTables = ['finance_payment_edits', 'finance_final_payment_reconfirmations'];
const mutableRoutines = new Set(['public.protect_finance_first_payment()', 'public.confirm_finance_final_payment(uuid,integer,uuid)',
  'public.require_operations_final_payment_evidence()']);
const newRoutines = new Map([
  ['public.edit_finance_project_payment(uuid,integer,uuid,integer,uuid,numeric,uuid,text)', true],
  ['public.protect_finance_payment_edit()', false],
  ['public.finance_payment_edits_ready()', true],
]);
const readinessNames = ['accountant_branch_access_ready', 'finance_payment_exceptions_ready',
  'finance_exception_authorizers_ready', 'finance_exception_payments_ready', 'finance_exception_approvals_ready',
  'finance_direct_exceptions_ready', 'operations_final_payment_ready', 'finance_unlimited_payments_ready'];
const fingerprint = value => createHash('sha256').update(typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value)).digest('hex');
const rollback = new Error('Expected payment-edit migration rehearsal rollback');

function local(file) {
  const path = realpathSync(resolve(root, file));
  assert.ok(path.startsWith(root + sep), 'Payment-edit migration inputs must remain in this repository.');
  return path;
}

export function financePaymentEditsPlan() {
  const path = `supabase/migrations/${version}_${name}.sql`, source = readFileSync(local(path), 'utf8');
  return { version, name, path, source, body: transactionBody(source), sha256: fingerprint(source) };
}

export function financePaymentEditsDefinitions(source) {
  const definitions = new Map([...source.matchAll(/create (?:or replace )?function public\.([a-z_]+)\([^;]*?\)[\s\S]*?as \$\$([\s\S]*?)\$\$;/gi)]
    .map(match => [match[1], match[2]]));
  // This routine is patched in place so its installed metadata and grants stay
  // intact. Reconstruct the exact reviewed predecessor independently of the
  // installed source, then apply the migration's two explicit replacements.
  const predecessor = readFileSync(local('supabase/migrations/20261216020000_operations_final_payment.sql'), 'utf8');
  let finalConfirmation = predecessor.match(/create function public\.confirm_finance_final_payment\([^;]*?\)[\s\S]*?as \$\$([\s\S]*?)\$\$;/)?.[1];
  assert.ok(finalConfirmation, 'The reviewed final-payment predecessor definition is missing.');
  function replaceOnce(previous, replacement) {
    assert.equal(finalConfirmation.split(previous).length, 2, 'The reviewed final-payment predecessor anchor differs.');
    finalConfirmation = finalConfirmation.replace(previous, replacement);
  }
  replaceOnce('if paid<>contract_total then', 'if paid<contract_total then');
  function sqlLiteral(variable) {
    const literal = source.match(new RegExp(`\\b${variable}\\s+text\\s*:=\\s*(?:\\$([A-Za-z_][A-Za-z_0-9]*)\\$([\\s\\S]*?)\\$\\1\\$|'((?:''|[^'])*)')\\s*;`));
    assert.ok(literal, 'A reviewed final-payment replacement literal is missing.');
    return literal[2] ?? literal[3].replaceAll("''", "'");
  }
  replaceOnce(sqlLiteral('previous_guard'), sqlLiteral('replacement_guard'));
  replaceOnce(sqlLiteral('previous_insert'), sqlLiteral('replacement_insert'));
  definitions.set('confirm_finance_final_payment', finalConfirmation);
  const expected = [...mutableRoutines, ...newRoutines.keys()];
  for (const signature of expected) assert.ok(definitions.has(signature.slice(7, signature.indexOf('('))), 'A reviewed payment-edit routine definition is missing.');
  assert.equal(definitions.size, expected.length, 'The reviewed payment-edit routine inventory differs.');
  return Object.fromEntries(expected.map(signature => [signature, definitions.get(signature.slice(7, signature.indexOf('(')))]));
}

async function tableInventory(tx) {
  const rows = await tx`select n.nspname,c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname in ('public','auth','storage') and c.relkind in ('r','p') order by n.nspname,c.relname`;
  assert.ok(rows.length > 0 && rows.every(row => /^[a-z_][a-z_0-9]*$/.test(row.nspname) && /^[a-z_][a-z_0-9]*$/.test(row.relname)),
    'Unexpected payment-edit database table inventory.');
  return [...rows];
}

async function businessState(tx, tables) {
  const inventory = await tx.unsafe(tables.map(({ nspname, relname }) => {
    const row = nspname === 'public' && relname === ledgerTable ? "to_jsonb(t)-'edit_revision'" : 'to_jsonb(t)';
    return `select '${nspname}.${relname}' as name,count(*)::text as count,md5(coalesce(string_agg(md5((${row})::text),',' order by md5((${row})::text)),'')) as digest from "${nspname}"."${relname}" t`;
  }).join(' union all ') + ' order by name');
  const ledger = await tx`select version,name,md5(coalesce(statements::text,'')) as digest
    from supabase_migrations.schema_migrations where version<>${version} order by version`;
  return { inventory: [...inventory], ledger: [...ledger] };
}

async function schemaState(tx) {
  const relations = await tx`select n.nspname,c.relname,c.relkind,c.relrowsecurity,c.relforcerowsecurity,c.relacl::text,c.reloptions
    from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname in ('public','auth','storage') and c.relkind in ('r','p','v','m','S','f') order by n.nspname,c.relname`;
  const columns = await tx`select n.nspname,c.relname,a.attname,a.attnum,format_type(a.atttypid,a.atttypmod) as type,
      a.attnotnull,a.attidentity,a.attgenerated,a.attacl::text,pg_get_expr(d.adbin,d.adrelid) as default_expression
    from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace
      left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum
    where n.nspname in ('public','auth','storage') and c.relkind in ('r','p','v','m','f') and a.attnum>0 and not a.attisdropped
    order by n.nspname,c.relname,a.attnum`;
  const constraints = await tx`select n.nspname,c.relname,con.conname,con.contype,con.convalidated,con.condeferrable,con.condeferred,
      pg_get_constraintdef(con.oid) as definition
    from pg_constraint con join pg_class c on c.oid=con.conrelid join pg_namespace n on n.oid=c.relnamespace
    where n.nspname in ('public','auth','storage') order by n.nspname,c.relname,con.conname`;
  const indexes = await tx`select schemaname,tablename,indexname,indexdef from pg_indexes
    where schemaname in ('public','auth','storage') order by schemaname,tablename,indexname`;
  const triggers = await tx`select n.nspname,c.relname,t.tgname,t.tgenabled,pg_get_triggerdef(t.oid) as definition
    from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace
    where n.nspname in ('public','auth','storage') and not t.tgisinternal order by n.nspname,c.relname,t.tgname`;
  const policies = await tx`select schemaname,tablename,policyname,permissive,roles,cmd,qual,with_check from pg_policies
    where schemaname in ('public','auth','storage') order by schemaname,tablename,policyname`;
  const routines = await tx`select n.nspname||'.'||p.proname||'('||replace(oidvectortypes(p.proargtypes),', ',',')||')' as signature,
      p.prosrc,to_jsonb(p)-'prosrc' as metadata
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','auth','storage') order by signature`;
  return { relations: [...relations], columns: [...columns], constraints: [...constraints], indexes: [...indexes],
    triggers: [...triggers], policies: [...policies], routines: [...routines] };
}

const newTableRow = row => (row.nspname ?? row.schemaname) === 'public' && newTables.includes(row.relname ?? row.tablename);
const editColumn = row => row.nspname === 'public' && row.relname === ledgerTable && row.attname === 'edit_revision';
const editConstraint = row => row.nspname === 'public' && row.relname === ledgerTable
  && (row.contype === 'c' && row.definition.replace(/[\s()]/g, '') === 'CHECKedit_revision>=0'
    || row.contype === 'n' && row.definition === 'NOT NULL edit_revision');

export function verifyFinancePaymentEditsPreservation(before, after) {
  for (const key of ['relations', 'columns', 'constraints', 'indexes', 'triggers', 'policies']) {
    const protectedRows = rows => rows.filter(row => !newTableRow(row) && !(key === 'columns' && editColumn(row)) && !(key === 'constraints' && editConstraint(row)));
    assert.equal(fingerprint(protectedRows(after[key])), fingerprint(protectedRows(before[key])), `Unrelated ${key} changed during the payment-edit migration.`);
  }
  const [column] = after.columns.filter(editColumn);
  assert.ok(column && column.type === 'integer' && column.attnotnull && column.default_expression === '0'
    && !column.attidentity && !column.attgenerated && column.attacl === null, 'The payment edit revision column differs from review.');
  const original = new Map(before.routines.filter(row => !newRoutines.has(row.signature)).map(row => [row.signature, row]));
  const installed = new Map(after.routines.filter(row => !newRoutines.has(row.signature)).map(row => [row.signature, row]));
  assert.deepEqual([...installed.keys()], [...original.keys()], 'Unrelated routines were added or removed.');
  for (const [signature, previous] of original) {
    const current = installed.get(signature);
    assert.equal(fingerprint(current.metadata), fingerprint(previous.metadata), 'Existing routine metadata or grants changed.');
    if (!mutableRoutines.has(signature)) assert.equal(current.prosrc, previous.prosrc, 'An unrelated routine source changed.');
  }
  for (const signature of mutableRoutines) assert.ok(installed.has(signature), 'A reviewed predecessor routine is missing.');
}

async function readiness(tx, includeEdits) {
  const checks = [...readinessNames, ...(includeEdits ? ['finance_payment_edits_ready'] : [])];
  const [result] = await tx.unsafe('select ' + checks.map(check => `public.${check}() as "${check}"`).join(','));
  assert.ok(Object.values(result).every(value => value === true), 'Finance workflow readiness is incomplete.');
  return { ...result };
}

async function verifyInstalled(tx, plan) {
  const definitions = financePaymentEditsDefinitions(plan.source);
  const routineRows = await tx`select n.nspname||'.'||p.proname||'('||replace(oidvectortypes(p.proargtypes),', ',',')||')' as signature,
      p.prosrc,p.prosecdef,p.provolatile,p.proconfig,pg_get_function_result(p.oid) as returns,
      has_function_privilege('service_role',p.oid,'EXECUTE') as service,
      has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated,
      has_function_privilege('anon',p.oid,'EXECUTE') as anon
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace where p.oid=any(array(select to_regprocedure(signature) from unnest(${Object.keys(definitions)}::text[]) signature))`;
  const routines = new Map(routineRows.map(row => [row.signature, row]));
  for (const [signature, source] of Object.entries(definitions)) {
    const row = routines.get(signature);
    assert.equal(row?.prosrc, source, 'An installed payment-edit routine differs from reviewed SQL.');
    assert.ok(row.prosecdef && row.proconfig?.includes('search_path=public'), 'Payment-edit routine security metadata differs.');
    if (newRoutines.has(signature)) assert.ok(row.service === newRoutines.get(signature) && !row.authenticated && !row.anon,
      'Payment-edit routine grants differ from review.');
  }
  for (const table of newTables) {
    const [row] = await tx`select c.relrowsecurity,
      has_table_privilege('service_role',c.oid,'SELECT') as service_read,
      has_table_privilege('service_role',c.oid,'INSERT,UPDATE,DELETE,TRUNCATE') as service_write,
      has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') as authenticated,
      has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') as anon
      from pg_class c where c.oid=to_regclass(${'public.' + table})`;
    assert.ok(row?.relrowsecurity && row.service_read && !row.service_write && !row.authenticated && !row.anon,
      'Payment-edit history table access differs from review.');
  }
  return readiness(tx, true);
}

const sqlLiteral = value => "'" + value.replaceAll("'", "''") + "'";
const sqlList = values => values.map(sqlLiteral).join(',');

// Keep the complete DDL window inside one simple-protocol request. A pooler
// cannot strand the transaction between separate client metadata reads.
export function financePaymentEditsBatch(plan = financePaymentEditsPlan(), apply = false) {
  const tableList = sqlList(newTables), newSignatureList = sqlList([...newRoutines.keys()]);
  const mutableSignatureList = sqlList([...mutableRoutines]);
  const signature = "n.nspname||'.'||p.proname||'('||replace(oidvectortypes(p.proargtypes),', ',',')||')'";
  const ordinaryTable = `not(n.nspname='public' and c.relname in (${tableList}))`;
  const catalog = `select jsonb_build_object(
    'relations',(select coalesce(jsonb_agg(to_jsonb(r) order by r.nspname collate "C",r.relname collate "C"),'[]'::jsonb) from
      (select n.nspname,c.relname,c.relkind,c.relrowsecurity,c.relforcerowsecurity,c.relacl::text,c.reloptions
       from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','auth','storage')
         and c.relkind in ('r','p','v','m','S','f') and ${ordinaryTable}) r),
    'columns',(select coalesce(jsonb_agg(to_jsonb(r) order by r.nspname collate "C",r.relname collate "C",r.attnum),'[]'::jsonb) from
      (select n.nspname,c.relname,a.attname,a.attnum,format_type(a.atttypid,a.atttypmod) as type,a.attnotnull,a.attidentity,a.attgenerated,
         a.attacl::text,pg_get_expr(d.adbin,d.adrelid) as default_expression
       from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace
         left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum
       where n.nspname in ('public','auth','storage') and c.relkind in ('r','p','v','m','f') and a.attnum>0 and not a.attisdropped
         and ${ordinaryTable} and not(n.nspname='public' and c.relname='${ledgerTable}' and a.attname='edit_revision')) r),
    'constraints',(select coalesce(jsonb_agg(to_jsonb(r) order by r.nspname collate "C",r.relname collate "C",r.conname collate "C"),'[]'::jsonb) from
      (select n.nspname,c.relname,con.conname,con.contype,con.convalidated,con.condeferrable,con.condeferred,pg_get_constraintdef(con.oid) as definition
       from pg_constraint con join pg_class c on c.oid=con.conrelid join pg_namespace n on n.oid=c.relnamespace
       where n.nspname in ('public','auth','storage') and ${ordinaryTable}
         and not(n.nspname='public' and c.relname='${ledgerTable}' and (
           (con.contype='c' and regexp_replace(pg_get_constraintdef(con.oid),'[[:space:]()]','','g')='CHECKedit_revision>=0')
           or (con.contype='n' and con.conkey=array[(select a.attnum from pg_attribute a
             where a.attrelid=c.oid and a.attname='edit_revision' and not a.attisdropped)])))) r),
    'indexes',(select coalesce(jsonb_agg(to_jsonb(r) order by r.schemaname collate "C",r.tablename collate "C",r.indexname collate "C"),'[]'::jsonb) from
      (select schemaname,tablename,indexname,indexdef from pg_indexes where schemaname in ('public','auth','storage')
       and not(schemaname='public' and tablename in (${tableList}))) r),
    'triggers',(select coalesce(jsonb_agg(to_jsonb(r) order by r.nspname collate "C",r.relname collate "C",r.tgname collate "C"),'[]'::jsonb) from
      (select n.nspname,c.relname,t.tgname,t.tgenabled,pg_get_triggerdef(t.oid) as definition
       from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace
       where n.nspname in ('public','auth','storage') and not t.tgisinternal and ${ordinaryTable}) r),
    'policies',(select coalesce(jsonb_agg(to_jsonb(r) order by r.schemaname collate "C",r.tablename collate "C",r.policyname collate "C"),'[]'::jsonb) from
      (select schemaname,tablename,policyname,permissive,roles,cmd,qual,with_check from pg_policies
       where schemaname in ('public','auth','storage') and not(schemaname='public' and tablename in (${tableList}))) r),
    'routines',(select coalesce(jsonb_agg(to_jsonb(r) order by r.signature collate "C"),'[]'::jsonb) from
      (select ${signature} as signature,to_jsonb(p)-'prosrc' as metadata,
         case when ${signature} in (${mutableSignatureList}) then null else p.prosrc end as source
       from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','auth','storage')
         and ${signature} not in (${newSignatureList})) r)
  )`;
  const readinessSql = 'select jsonb_build_object(' + [...readinessNames, 'finance_payment_edits_ready']
    .flatMap(check => [sqlLiteral(check), `public.${check}()`]).join(',') + ')';
  const prerequisites = readinessNames.map(check => `if not public.${check}() then raise exception using errcode='P0004',message='Finance payment-edit prerequisite is unavailable.'; end if;`).join('\n');
  const expected = sqlLiteral(JSON.stringify(financePaymentEditsDefinitions(plan.source)));
  const grants = sqlLiteral(JSON.stringify(Object.fromEntries(newRoutines)));
  const body = sqlLiteral(plan.body), reviewedVersion = sqlLiteral(plan.version), reviewedName = sqlLiteral(plan.name);
  const captureBusiness = `execute inventory_query into current_business;
    select coalesce(jsonb_agg(jsonb_build_object('version',version,'name',name,'digest',md5(coalesce(statements::text,''))) order by version),'[]'::jsonb)
      into current_ledger from supabase_migrations.schema_migrations where version<>${reviewedVersion};`;
  return `begin isolation level repeatable read;
set local lock_timeout='5s'; set local statement_timeout='60s'; set local idle_in_transaction_session_timeout='15s';
do $finance_payment_edits_batch$
declare before_business jsonb; current_business jsonb; before_catalog jsonb; after_catalog jsonb;
  before_ledger jsonb; current_ledger jsonb; inventory_query text; table_count integer; entry record;
  existing boolean; item record; routine record; access record; expected jsonb:=${expected}; grants jsonb:=${grants};
  checks jsonb; report jsonb; section text;
begin
  if current_setting('server_version_num')::integer>=170000 then perform set_config('transaction_timeout','70s',true); end if;
  perform pg_advisory_xact_lock(hashtextextended('alumex-migration-deployment',0));
  if public.audit_actor_id() is not null then raise exception using errcode='P0004',message='Schema maintenance must not impersonate an employee.'; end if;
  ${prerequisites}
  select name,statements into entry from supabase_migrations.schema_migrations where version=${reviewedVersion};
  existing:=found;
  if existing and (entry.name is distinct from ${reviewedName} or entry.statements is distinct from array[${body}]::text[]) then
    raise exception using errcode='P0004',message='Payment-edit migration history differs from reviewed SQL.';
  end if;
  if not existing and (to_regclass('public.finance_payment_edits') is not null
    or to_regclass('public.finance_final_payment_reconfirmations') is not null
    or to_regprocedure('public.finance_payment_edits_ready()') is not null
    or exists(select 1 from pg_attribute where attrelid='public.finance_project_payments'::regclass and attname='edit_revision' and not attisdropped)) then
    raise exception using errcode='P0004',message='Unrecorded payment-edit schema already exists.';
  end if;
  select count(*), 'select coalesce(jsonb_agg(to_jsonb(inventory) order by name),''[]''::jsonb) from ('||string_agg(
    format('select %L as name,count(*)::text as count,md5(coalesce(string_agg(md5((%s)::text),'','' order by md5((%s)::text)),'''')) as digest from %I.%I t',
      n.nspname||'.'||c.relname,
      case when n.nspname='public' and c.relname='finance_project_payments' then 'to_jsonb(t)-''edit_revision''' else 'to_jsonb(t)' end,
      case when n.nspname='public' and c.relname='finance_project_payments' then 'to_jsonb(t)-''edit_revision''' else 'to_jsonb(t)' end,
      n.nspname,c.relname),' union all ' order by n.nspname,c.relname)||') inventory'
    into table_count,inventory_query
    from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','auth','storage') and c.relkind in ('r','p');
  if table_count=0 then raise exception using errcode='P0004',message='Database business table inventory is empty.'; end if;
  ${captureBusiness}
  before_business:=current_business; before_ledger:=current_ledger;
  ${catalog} into before_catalog;
  if not existing then
    execute ${body};
    insert into supabase_migrations.schema_migrations(version,name,statements) values(${reviewedVersion},${reviewedName},array[${body}]::text[]);
  end if;
  ${catalog} into after_catalog;
  foreach section in array array['relations','columns','constraints','indexes','triggers','policies','routines'] loop
    if before_catalog->section is distinct from after_catalog->section then
      raise exception using errcode='P0004',message='Payment-edit migration changed protected '||section||'.';
    end if;
  end loop;
  ${captureBusiness}
  if current_business is distinct from before_business or current_ledger is distinct from before_ledger then
    raise exception using errcode='P0004',message='Payment-edit migration changed existing business records or unrelated history.';
  end if;
  if not exists(select 1 from supabase_migrations.schema_migrations where version=${reviewedVersion}
    and name=${reviewedName} and statements=array[${body}]::text[]) then
    raise exception using errcode='P0004',message='The committed payment-edit ledger differs from review.';
  end if;
  if not exists(select 1 from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum
    where a.attrelid='public.finance_project_payments'::regclass and a.attname='edit_revision' and not a.attisdropped
      and a.atttypid='integer'::regtype and a.attnotnull and a.attidentity='' and a.attgenerated='' and a.attacl is null
      and pg_get_expr(d.adbin,d.adrelid)='0') then
    raise exception using errcode='P0004',message='Payment edit revision column differs from review.';
  end if;
  if not exists(select 1 from pg_constraint where conrelid='public.finance_project_payments'::regclass and contype='c' and convalidated
    and regexp_replace(pg_get_constraintdef(oid),'[[:space:]()]','','g')='CHECKedit_revision>=0') then
    raise exception using errcode='P0004',message='Payment edit revision constraint differs from review.';
  end if;
  for item in select key as signature,value#>>'{}' as source from jsonb_each(expected) loop
    select p.prosrc,p.prosecdef,p.proconfig,
      has_function_privilege('service_role',p.oid,'EXECUTE') as service,
      has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated,
      has_function_privilege('anon',p.oid,'EXECUTE') as anon into routine from pg_proc p where p.oid=to_regprocedure(item.signature);
    if not found or routine.prosrc is distinct from item.source or not routine.prosecdef
      or not coalesce(routine.proconfig @> array['search_path=public']::text[],false) then
      raise exception using errcode='P0004',message='Payment-edit routine source or security metadata differs from review.';
    end if;
    if grants ? item.signature and (routine.service is distinct from (grants->>item.signature)::boolean or routine.authenticated or routine.anon) then
      raise exception using errcode='P0004',message='Payment-edit routine grants differ from review.';
    end if;
  end loop;
  for item in select unnest(array[${tableList}]) as table_name loop
    select c.relrowsecurity,
      has_table_privilege('service_role',c.oid,'SELECT') as service_read,
      has_table_privilege('service_role',c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') as service_write,
      has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') as authenticated,
      has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') as anon
      into access from pg_class c where c.oid=to_regclass('public.'||item.table_name);
    if not found or not access.relrowsecurity or not access.service_read or access.service_write or access.authenticated or access.anon then
      raise exception using errcode='P0004',message='Payment-edit history table access differs from review.';
    end if;
    if not existing then
      execute format('select exists(select 1 from public.%I)',item.table_name) into existing;
      if existing then raise exception using errcode='P0004',message='The migration invented payment history.'; end if;
    end if;
  end loop;
  if not existing and exists(select 1 from public.finance_project_payments where edit_revision<>0) then
    raise exception using errcode='P0004',message='The migration changed existing edit revision values.';
  end if;
  ${readinessSql} into checks;
  if exists(select 1 from jsonb_each(checks) where value is distinct from 'true'::jsonb) then
    raise exception using errcode='P0004',message='Finance payment-edit workflow readiness is incomplete.';
  end if;
  report:=jsonb_build_object('mode',case when existing then 'existing' when ${apply ? 'true' : 'false'} then 'apply' else 'rehearsal' end,
    'readiness',checks,'tablesVerified',table_count,'dataFingerprint',md5(before_business::text||before_ledger::text),
    'businessRecordsUnchanged',true,'unrelatedSchemaUnchanged',true,'existingRoutineMetadataAndGrantsUnchanged',true,
    'serverAssertionsPassed',true,'serverTransactionSeconds',extract(epoch from (clock_timestamp()-transaction_timestamp())),
    'businessFixturesExecuted',false,'paymentCallsExecuted',false,'rollback',${apply ? 'false' : 'true'});
  perform set_config('app.finance_payment_edit_migration_report',report::text,true);
end;
$finance_payment_edits_batch$;
select current_setting('app.finance_payment_edit_migration_report')::jsonb as migration_report;
${apply ? 'commit' : 'rollback'};`;
}

export async function runFinancePaymentEditsMigration(options = {}) {
  assert.equal(process.cwd(), root, 'Run the payment-edit migration from this repository.');
  const plan = financePaymentEditsPlan();
  if (options.apply) assert.equal(options.sha, plan.sha256, 'Apply requires the exact reviewed migration SHA.');
  if (options.sha) assert.equal(options.sha, plan.sha256, 'The reviewed migration SHA changed.');
  const environment = fingerprint(process.env), environmentFile = readFileSync(local('.env.local'));
  const config = parseEnv(environmentFile.toString()); validateTarget(config);
  assert.ok(options.tlsVersion === undefined || options.tlsVersion === 'TLSv1.2', 'Unsupported database TLS override.');
  const databaseHost = new URL(config.DATABASE_URL).hostname;
  if (options.poolerAddress !== undefined) {
    assert.equal(typeof options.poolerAddress, 'string', 'Invalid pooler endpoint.');
    assert.ok(databaseHost.endsWith('.pooler.supabase.com'), 'Endpoint selection requires the configured project pooler.');
    assert.ok((await lookup(databaseHost, { all: true })).some(entry => entry.address === options.poolerAddress), 'Pooler endpoint is outside the configured host DNS records.');
  }
  const connectionSsl = options.tlsVersion === 'TLSv1.2' || options.poolerAddress
    ? { rejectUnauthorized: false, servername: databaseHost, ...(options.tlsVersion === 'TLSv1.2' ? { minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2' } : {}) } : 'require';
  const { default: postgres } = await import(pathToFileURL(local('artifacts/sql-tools/node_modules/postgres/src/index.js')).href);
  const sql = postgres(config.DATABASE_URL, { ...(options.poolerAddress ? { host: options.poolerAddress } : {}), ssl: connectionSsl, max: 1, prepare: false, connect_timeout: 15,
    onnotice() {}, connection: { application_name: 'alumex-finance-payment-edits-migration' } });
  const directory = resolve(root, `artifacts/finance-payment-edits-migration-${Date.now()}`);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const save = (file, value) => writeFileSync(resolve(directory, file), JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  let committed = false, phase = 'connect';
  const progress = value => { phase = value; options.onProgress?.(value); };

  async function execute(apply) {
    if (options.serverBatch !== false) {
      progress(apply ? 'apply_server_batch' : 'rehearsal_server_batch');
      const results = await sql.unsafe(financePaymentEditsBatch(plan, apply), [], { simple: true });
      if (apply) committed = true;
      const report = results.flatMap(result => [...result]).find(row => row.migration_report)?.migration_report;
      assert.ok(report?.serverAssertionsPassed && report.businessRecordsUnchanged && report.unrelatedSchemaUnchanged,
        'The payment-edit server batch did not return its verified preservation report.');
      if (!apply) report.rollbackVerified = true;
      return report;
    }
    let result, baseline;
    try {
      await sql.begin('isolation level repeatable read', async tx => {
        await tx`set local lock_timeout='5s'`; await tx`set local statement_timeout='60s'`;
        await tx`set local idle_in_transaction_session_timeout='15s'`;
        await tx`select pg_advisory_xact_lock(hashtextextended('alumex-migration-deployment',0))`;
        progress(apply ? 'apply_baseline' : 'rehearsal_baseline');
        const tables = await tableInventory(tx), beforeData = await businessState(tx, tables), beforeSchema = await schemaState(tx);
        const [entry] = await tx`select name,statements from supabase_migrations.schema_migrations where version=${version}`;
        baseline = { schema: fingerprint(beforeSchema), ledger: entry ?? null };
        await readiness(tx, Boolean(entry));
        if (entry) {
          assert.equal(entry.name, name, 'Existing payment-edit migration ledger name differs from review.');
          assert.deepEqual(entry.statements, [plan.body], 'Existing payment-edit migration SQL differs from review.');
        } else {
          assert.ok(!beforeSchema.relations.some(newTableRow) && !beforeSchema.columns.some(editColumn)
            && !beforeSchema.routines.some(row => newRoutines.has(row.signature)), 'Unrecorded payment-edit schema already exists.');
          progress(apply ? 'apply_migration' : 'rehearsal_migration');
          await tx.unsafe(plan.body);
          await tx`insert into supabase_migrations.schema_migrations(version,name,statements) values(${version},${name},array[${plan.body}]::text[])`;
        }
        progress(apply ? 'apply_verification' : 'rehearsal_verification');
        const checks = await verifyInstalled(tx, plan), afterSchema = await schemaState(tx), afterData = await businessState(tx, tables);
        verifyFinancePaymentEditsPreservation(beforeSchema, afterSchema);
        assert.equal(fingerprint(afterData), fingerprint(beforeData), 'Existing business records or unrelated migration history changed.');
        if (!entry) {
          const [defaults] = await tx`select count(*)::integer as changed from public.finance_project_payments where edit_revision<>0`;
          assert.equal(defaults.changed, 0, 'Initial payment edit revisions changed existing receipts.');
          for (const table of newTables) assert.equal(Number((await tx.unsafe(`select count(*)::text as count from public."${table}"`))[0].count), 0,
            'The migration invented payment edit history.');
        }
        result = { mode: entry ? 'existing' : apply ? 'apply' : 'rehearsal', readiness: checks,
          tablesVerified: tables.length, dataFingerprint: fingerprint(beforeData), businessRecordsUnchanged: true,
          unrelatedSchemaUnchanged: true, existingRoutineMetadataAndGrantsUnchanged: true,
          businessFixturesExecuted: false, paymentCallsExecuted: false, rollback: !apply };
        if (!apply) throw rollback;
      });
    } catch (error) { if (error !== rollback) throw error; }
    if (!apply) {
      const restored = await sql.begin('read only', async tx => {
        const schema = await schemaState(tx);
        const [entry] = await tx`select name,statements from supabase_migrations.schema_migrations where version=${version}`;
        return { schema: fingerprint(schema), ledger: entry ?? null };
      });
      assert.deepEqual(restored, baseline, 'The payment-edit rehearsal did not restore schema and ledger state.');
      result.rollbackVerified = true;
    }
    return result;
  }

  try {
    const rehearsal = await execute(false); save('rehearsal.json', rehearsal);
    const applied = options.apply ? await execute(true) : null;
    committed = Boolean(applied);
    progress('final_readiness');
    const finalReadiness = committed ? options.serverBatch !== false ? applied.readiness
      : await sql.begin('read only', tx => verifyInstalled(tx, plan)) : null;
    assert.equal(fingerprint(process.env), environment, 'Process environment changed.');
    assert.ok(environmentFile.equals(readFileSync(local('.env.local'))), 'Repository environment configuration changed.');
    const report = { passed: true, committed, version, name, sha256: plan.sha256, rehearsal, applied, finalReadiness,
      businessFixturesExecuted: false, paymentCallsExecuted: false, environmentUnchanged: true,
      completedAt: new Date().toISOString(), directory: directory.slice(root.length + 1) };
    save('report.json', report); return report;
  } catch (error) {
    const report = { passed: false, committed, phase,
      code: typeof error.code === 'string' && /^[A-Z0-9_]{1,64}$/.test(error.code) ? error.code : null,
      message: error instanceof assert.AssertionError ? error.message.split('\n')[0] : 'Payment-edit migration failed; no credentials or source records are printed.' };
    save('failure.json', report); throw new Error(JSON.stringify({ ...report, directory: directory.slice(root.length + 1) }));
  } finally { await sql.end({ timeout: 5 }); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runFinancePaymentEditsMigration({ ...migrationArguments(process.argv.slice(2)), onProgress: phase => console.log(JSON.stringify({ phase })) })
    .then(report => console.log(JSON.stringify(report))).catch(error => { console.error(error.message); process.exitCode = 1; });
}
