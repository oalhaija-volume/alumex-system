import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { parseEnv } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { migrationArguments, transactionBody } from './apply-project-archive-migration.mjs';
import { validateTarget } from './revise-contract-opening-schedules.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const version = '20261216020000', name = 'operations_final_payment';
const tables = ['operations_project_completions', 'finance_final_payment_confirmations'];
const projectTrigger = 'projects_require_final_payment_evidence';
const routines = [
  ['protect_operations_final_payment_record', '', 'trigger', false, 'plpgsql', 'v'],
  ['complete_operations_project', 'uuid,integer,uuid', 'jsonb', true, 'plpgsql', 'v'],
  ['confirm_finance_final_payment', 'uuid,integer,uuid', 'jsonb', true, 'plpgsql', 'v'],
  ['require_operations_final_payment_evidence', '', 'trigger', false, 'plpgsql', 'v'],
  ['operations_final_payment_ready', '', 'boolean', true, 'sql', 's'],
];
const signatures = routines.map(([routine, arguments_]) => `public.${routine}(${arguments_})`);
const originalDepartment = "responsible_department = ANY (ARRAY['indoor_sales'::text, 'outdoor_sales'::text, 'sales_management'::text, 'operations'::text, 'sales'::text, 'unassigned'::text])";
const normalized = value => value.replace(/[\s()]/g, '');
const digest = value => createHash('sha256').update(typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value)).digest('hex');

function local(file) {
  const path = realpathSync(resolve(root, file));
  assert.ok(path.startsWith(root + sep), 'Migration inputs must remain in this repository.');
  return path;
}

export function operationsFinalPaymentPlan() {
  const path = `supabase/migrations/${version}_${name}.sql`, source = readFileSync(local(path), 'utf8');
  return { version, name, path, source, body: transactionBody(source), sha256: digest(source) };
}

export function operationsFinalPaymentDefinitions(source) {
  const matches = [...source.matchAll(/create function public\.([a-z_]+)\([^)]*\)[\s\S]*?as \$\$([\s\S]*?)\$\$;/g)];
  assert.equal(matches.length, routines.length, 'The reviewed Operations routine list changed.');
  const definitions = Object.fromEntries(matches.map(match => [match[1], match[2]]));
  assert.deepEqual(Object.keys(definitions).sort(), routines.map(([routine]) => routine).sort(), 'The reviewed Operations routine names changed.');
  return definitions;
}

export function operationsFinalPaymentState(state, plan = operationsFinalPaymentPlan()) {
  if (!state.entry) {
    assert.equal(state.tables.length + state.routines.length + Number(state.projectTrigger), 0, 'Unrecorded Operations final-payment schema already exists.');
    return 'fresh';
  }
  assert.equal(state.entry.name, plan.name, 'Existing Operations migration name differs from review.');
  assert.deepEqual(state.entry.statements, [plan.body], 'Existing Operations migration SQL differs from review.');
  assert.deepEqual([...state.tables].sort(), [...tables].sort(), 'Recorded Operations tables are incomplete.');
  assert.deepEqual([...state.routines].sort(), [...signatures].sort(), 'Recorded Operations routines are incomplete.');
  assert.equal(state.projectTrigger, true, 'Recorded Operations project protection is missing.');
  return 'existing';
}

export function operationsFinalPaymentDepartment(expression, installed) {
  const expected = originalDepartment + (installed ? " OR responsible_department = 'finance'::text" : '');
  assert.equal(normalized(expression), normalized(expected), 'The project department rule differs from the reviewed Operations baseline.');
}

async function installationState(tx) {
  const [entry] = await tx`select name,statements from supabase_migrations.schema_migrations where version=${version}`;
  const installedTables = await tx`select relname from pg_class where relnamespace='public'::regnamespace and relname=any(${tables}::text[]) and relkind='r' order by relname`;
  const installedRoutines = await tx`select n.nspname||'.'||p.proname||'('||replace(oidvectortypes(p.proargtypes),', ',',')||')' as signature
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace where p.oid=any(array(select to_regprocedure(signature) from unnest(${signatures}::text[]) signature)) order by signature`;
  const [trigger] = await tx`select exists(select 1 from pg_trigger where tgrelid='public.projects'::regclass and tgname=${projectTrigger}) as present`;
  return { entry, tables: installedTables.map(row => row.relname), routines: installedRoutines.map(row => row.signature), projectTrigger: trigger.present };
}

async function businessState(tx, existingTables) {
  const inventory = await tx.unsafe(existingTables.map(({ schema_name, table_name }) =>
    `select '${schema_name}.${table_name}' as name,count(*)::text as count,md5(coalesce(string_agg(md5(to_jsonb(t)::text),',' order by md5(to_jsonb(t)::text)),'')) as digest from "${schema_name}"."${table_name}" t`
  ).join(' union all ') + ' order by name');
  const ledger = await tx`select version,name,md5(coalesce(statements::text,'')) as digest from supabase_migrations.schema_migrations where version<>${version} order by version`;
  return { inventory: [...inventory], ledger: [...ledger] };
}

async function catalogState(tx) {
  // Include every preexisting table, column, constraint, index, policy, trigger
  // and routine in the application schemas. Exclude only the reviewed additions
  // and the one project constraint that this migration intentionally extends.
  const relations = await tx`select n.nspname,c.relname,c.relkind,c.relowner,c.relacl::text,c.relrowsecurity,c.relforcerowsecurity,c.relpersistence,c.reloptions
    from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','auth','storage') and c.relkind in ('r','p','S')
      and not(n.nspname='public' and c.relname=any(${tables}::text[])) order by n.nspname,c.relname`;
  const columns = await tx`select n.nspname,c.relname,a.attnum,a.attname,format_type(a.atttypid,a.atttypmod) as type,a.attnotnull,a.attidentity,a.attgenerated,a.attcollation,
      pg_get_expr(d.adbin,d.adrelid) as default_expression
    from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace
      left join pg_attrdef d on d.adrelid=c.oid and d.adnum=a.attnum
    where n.nspname in ('public','auth','storage') and c.relkind in ('r','p') and a.attnum>0 and not a.attisdropped
      and not(n.nspname='public' and c.relname=any(${tables}::text[])) order by n.nspname,c.relname,a.attnum`;
  const constraints = await tx`select n.nspname,c.relname,con.conname,con.convalidated,pg_get_constraintdef(con.oid) as definition
    from pg_constraint con join pg_class c on c.oid=con.conrelid join pg_namespace n on n.oid=c.relnamespace
    where n.nspname in ('public','auth','storage') and not(n.nspname='public' and (c.relname=any(${tables}::text[]) or c.relname='projects' and con.conname='projects_responsible_department_check'))
    order by n.nspname,c.relname,con.conname`;
  const triggers = await tx`select n.nspname,c.relname,t.tgname,t.tgenabled,pg_get_triggerdef(t.oid) as definition
    from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace
    where n.nspname in ('public','auth','storage') and not t.tgisinternal
      and not(n.nspname='public' and (c.relname=any(${tables}::text[]) or c.relname='projects' and t.tgname=${projectTrigger})) order by n.nspname,c.relname,t.tgname`;
  const policies = await tx`select n.nspname,c.relname,p.polname,p.polcmd,p.polpermissive,p.polroles,pg_get_expr(p.polqual,p.polrelid) as using_expression,pg_get_expr(p.polwithcheck,p.polrelid) as check_expression
    from pg_policy p join pg_class c on c.oid=p.polrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','auth','storage')
      and not(n.nspname='public' and c.relname=any(${tables}::text[])) order by n.nspname,c.relname,p.polname`;
  const indexes = await tx`select i.schemaname,i.tablename,i.indexname,i.indexdef from pg_indexes i where i.schemaname in ('public','auth','storage')
    and not(i.schemaname='public' and i.tablename=any(${tables}::text[])) order by i.schemaname,i.tablename,i.indexname`;
  const functions = await tx`select n.nspname,p.proname,oidvectortypes(p.proargtypes) as arguments,p.prosrc,p.prosecdef,p.provolatile,p.proconfig,p.proacl::text as grants,p.prorettype,p.prolang,p.prokind
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','auth','storage')
      and not(n.nspname='public' and p.proname=any(${routines.map(([routine]) => routine)}::text[])) order by n.nspname,p.proname,arguments`;
  return { relations: [...relations], columns: [...columns], constraints: [...constraints], triggers: [...triggers], policies: [...policies], indexes: [...indexes], functions: [...functions] };
}

async function verifyDepartment(tx, installed) {
  const [rule] = await tx`select pg_get_expr(con.conbin,con.conrelid) as expression,con.convalidated,con.contype,
      con.conkey=array[a.attnum] as department_only
    from pg_constraint con join pg_attribute a on a.attrelid=con.conrelid and a.attname='responsible_department' and not a.attisdropped
    where con.conrelid='public.projects'::regclass and con.conname='projects_responsible_department_check'`;
  assert.ok(rule?.convalidated && rule.contype === 'c' && rule.department_only, 'The reviewed project department constraint is missing or invalid.');
  operationsFinalPaymentDepartment(rule.expression, installed);
}

const sqlLiteral = value => "'" + value.replaceAll("'", "''") + "'";
const sqlList = values => values.map(sqlLiteral).join(',');
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const readiness = { operations: true, direct_exceptions: true, exceptions: true, approvals: true, accountant: true };

export function operationsFinalPaymentVerificationSql(plan = operationsFinalPaymentPlan()) {
  const definitions = operationsFinalPaymentDefinitions(plan.source);
  const columns = {
    operations_project_completions: [['project_id', 'uuid'], ['contract_number', 'text'], ['completed_by', 'uuid'], ['completed_at', 'timestamp with time zone', 'now()'], ['source_workflow_revision', 'integer']],
    finance_final_payment_confirmations: [['project_id', 'uuid'], ['contract_number', 'text'], ['confirmed_by', 'uuid'], ['confirmed_at', 'timestamp with time zone', 'now()'], ['source_workflow_revision', 'integer'], ['contract_total', 'numeric(18,2)'], ['total_paid', 'numeric(18,2)'], ['currency', 'text']],
  };
  const constraints = {
    operations_project_completions: ['PRIMARY KEY (project_id)', 'FOREIGN KEY (project_id) REFERENCES projects(id)', 'FOREIGN KEY (completed_by) REFERENCES profiles(id)',
      'CHECK (((length(btrim(contract_number)) >= 1) AND (length(btrim(contract_number)) <= 200)))', 'CHECK (isfinite(completed_at))', 'CHECK ((source_workflow_revision > 0))'],
    finance_final_payment_confirmations: ['PRIMARY KEY (project_id)', 'FOREIGN KEY (project_id) REFERENCES operations_project_completions(project_id)', 'FOREIGN KEY (confirmed_by) REFERENCES profiles(id)',
      'CHECK (((length(btrim(contract_number)) >= 1) AND (length(btrim(contract_number)) <= 200)))', 'CHECK (isfinite(confirmed_at))', 'CHECK ((source_workflow_revision > 0))',
      "CHECK (((contract_total > (0)::numeric) AND (contract_total < 'Infinity'::numeric)))", 'CHECK ((total_paid = contract_total))', "CHECK ((currency ~ '^[A-Z]{3}$'::text))"],
  };
  const orderedTables = [...tables].sort(), tableList = sqlList(tables), routineList = sqlList(routines.map(([routine]) => routine));
  const expected = {
    department: { expression: normalized(originalDepartment + " OR responsible_department = 'finance'::text"), validated: true, type: 'c', department_only: true },
    routines: routines.map(([routine, arguments_, returns, service, language, volatility]) => ({ routine, arguments: arguments_, source: definitions[routine], security: true, config: ['search_path=public'], volatility, language, returns, service, authenticated: false, anon: false })).sort((a, b) => compare(a.routine, b.routine)),
    columns: orderedTables.flatMap(table_name => columns[table_name].map(([column, type, default_expression = null]) => ({ table_name, column, type, required: true, default_expression, identity: '', generated: '' }))),
    constraints: orderedTables.flatMap(table_name => constraints[table_name].map(normalized).sort().map(definition => ({ table_name, definition, validated: true }))),
    access: orderedTables.map(table_name => ({ table_name, rls: true, force_rls: false, service_select: true, service_write: false, authenticated: false, anon: false })),
    policies: orderedTables.map(table_name => ({ table_name, name: table_name === tables[0] ? 'operations_completion_server_only' : 'final_payment_confirmation_server_only', command: '*', permissive: false, authenticated_only: true, using_expression: 'false', check_expression: 'false' })),
    immutable_triggers: orderedTables.map(table_name => ({ table_name, name: `${table_name}_immutable`, enabled: 'O', type: 27, function_matches: true })),
    project_guard: { enabled: 'O', type: 23, condition: null, function_matches: true, lifecycle_only: true }, readiness,
  };
  return `do $operations_installation_verify$
  declare expected jsonb:=${sqlLiteral(JSON.stringify(expected))}::jsonb; actual jsonb; section text;
  begin
    select jsonb_build_object(
      'department',(select jsonb_build_object('expression',regexp_replace(pg_get_expr(con.conbin,con.conrelid),'[[:space:]()]','','g'),'validated',con.convalidated,'type',con.contype,'department_only',con.conkey=array[a.attnum])
        from pg_constraint con join pg_attribute a on a.attrelid=con.conrelid and a.attname='responsible_department' and not a.attisdropped where con.conrelid='public.projects'::regclass and con.conname='projects_responsible_department_check'),
      'routines',(select jsonb_agg(to_jsonb(r) order by r.routine collate "C") from (select p.proname as routine,replace(oidvectortypes(p.proargtypes),', ',',') as arguments,p.prosrc as source,p.prosecdef as security,p.proconfig as config,p.provolatile as volatility,l.lanname as language,format_type(p.prorettype,null) as returns,
        has_function_privilege('service_role',p.oid,'EXECUTE') as service,has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated,has_function_privilege('anon',p.oid,'EXECUTE') as anon
        from pg_proc p join pg_language l on l.oid=p.prolang where p.pronamespace='public'::regnamespace and p.proname in (${routineList})) r),
      'columns',(select jsonb_agg(to_jsonb(r)-'position' order by r.table_name collate "C",r.position) from (select c.relname as table_name,a.attnum as position,a.attname as column,format_type(a.atttypid,a.atttypmod) as type,a.attnotnull as required,pg_get_expr(d.adbin,d.adrelid) as default_expression,a.attidentity as identity,a.attgenerated as generated
        from pg_attribute a join pg_class c on c.oid=a.attrelid left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum where c.relnamespace='public'::regnamespace and c.relname in (${tableList}) and a.attnum>0 and not a.attisdropped) r),
      'constraints',(select jsonb_agg(to_jsonb(r) order by r.table_name collate "C",r.definition collate "C") from (select c.relname as table_name,regexp_replace(pg_get_constraintdef(con.oid),'[[:space:]()]','','g') as definition,con.convalidated as validated
        from pg_constraint con join pg_class c on c.oid=con.conrelid where c.relnamespace='public'::regnamespace and c.relname in (${tableList}) and con.contype<>'n') r),
      'access',(select jsonb_agg(to_jsonb(r) order by r.table_name collate "C") from (select c.relname as table_name,c.relrowsecurity as rls,c.relforcerowsecurity as force_rls,
        has_table_privilege('service_role',c.oid,'SELECT') as service_select,has_table_privilege('service_role',c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') as service_write,
        has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') as authenticated,has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') as anon
        from pg_class c where c.relnamespace='public'::regnamespace and c.relname in (${tableList})) r),
      'policies',(select jsonb_agg(to_jsonb(r) order by r.table_name collate "C",r.name collate "C") from (select c.relname as table_name,p.polname as name,p.polcmd as command,p.polpermissive as permissive,p.polroles=array[(select oid from pg_roles where rolname='authenticated')] as authenticated_only,pg_get_expr(p.polqual,p.polrelid) as using_expression,pg_get_expr(p.polwithcheck,p.polrelid) as check_expression
        from pg_policy p join pg_class c on c.oid=p.polrelid where c.relnamespace='public'::regnamespace and c.relname in (${tableList})) r),
      'immutable_triggers',(select jsonb_agg(to_jsonb(r) order by r.table_name collate "C",r.name collate "C") from (select c.relname as table_name,t.tgname as name,t.tgenabled as enabled,t.tgtype as type,t.tgfoid='public.protect_operations_final_payment_record()'::regprocedure as function_matches
        from pg_trigger t join pg_class c on c.oid=t.tgrelid where c.relnamespace='public'::regnamespace and c.relname in (${tableList}) and not t.tgisinternal) r),
      'project_guard',(select jsonb_build_object('enabled',t.tgenabled,'type',t.tgtype,'condition',pg_get_expr(t.tgqual,t.tgrelid),'function_matches',t.tgfoid='public.require_operations_final_payment_evidence()'::regprocedure,
        'lifecycle_only',t.tgattr::text=(select attnum::text from pg_attribute where attrelid='public.projects'::regclass and attname='workflow_status' and not attisdropped)) from pg_trigger t where t.tgrelid='public.projects'::regclass and t.tgname='${projectTrigger}' and not t.tgisinternal),
      'readiness',jsonb_build_object('operations',public.operations_final_payment_ready(),'direct_exceptions',public.finance_direct_exceptions_ready(),'exceptions',public.finance_payment_exceptions_ready(),'approvals',public.finance_exception_approvals_ready(),'accountant',public.accountant_branch_access_ready())
    ) into actual;
    foreach section in array array['department','routines','columns','constraints','access','policies','immutable_triggers','project_guard','readiness'] loop
      if actual->section is distinct from expected->section then raise exception using errcode='P0004',message='Operations installation '||section||' differs from review.'; end if;
    end loop;
  end;
  $operations_installation_verify$;`;
}

export async function verifyOperationsFinalPaymentInstallation(tx, plan = operationsFinalPaymentPlan()) {
  await tx.unsafe(operationsFinalPaymentVerificationSql(plan));
  return readiness;
}

export function operationsFinalPaymentBatch(plan, apply, existing = false) {
  const ending = apply ? 'commit' : 'rollback';
  const ledger = `do $operations_migration_ledger$ begin
    if not exists(select 1 from supabase_migrations.schema_migrations where version=${sqlLiteral(plan.version)} and name=${sqlLiteral(plan.name)} and statements=array[${sqlLiteral(plan.body)}]::text[]) then
      raise exception using errcode='P0004',message='Operations migration ledger differs from review.';
    end if;
  end; $operations_migration_ledger$;`;
  const freshGuard = `do $operations_fresh_guard$ begin
    if exists(select 1 from supabase_migrations.schema_migrations where version=${sqlLiteral(plan.version)})
      or to_regclass('public.operations_project_completions') is not null or to_regclass('public.finance_final_payment_confirmations') is not null
      or to_regprocedure('public.operations_final_payment_ready()') is not null then
      raise exception using errcode='P0004',message='Operations migration state changed after preflight.';
    end if;
    if not public.finance_direct_exceptions_ready() then raise exception using errcode='P0004',message='Finance migration prerequisite is incomplete.'; end if;
  end; $operations_fresh_guard$;`;
  return `begin;
    set local lock_timeout='5s'; set local statement_timeout='20s'; set local idle_in_transaction_session_timeout='15s';
    set local plpgsql.check_asserts=on;
    do $operations_transaction_guard$ begin
      if current_setting('server_version_num')::integer>=170000 then perform set_config('transaction_timeout','25s',true); end if;
    end; $operations_transaction_guard$;
    select pg_advisory_xact_lock(hashtextextended('alumex-migration-deployment',0));
    ${existing ? ledger : freshGuard + '\n' + plan.body + `\ninsert into supabase_migrations.schema_migrations(version,name,statements) values(${sqlLiteral(plan.version)},${sqlLiteral(plan.name)},array[${sqlLiteral(plan.body)}]::text[]);\n` + ledger}
    ${operationsFinalPaymentVerificationSql(plan)}
    do $operations_lock_window$ begin
      if clock_timestamp()-transaction_timestamp()>interval '20 seconds' then raise exception using errcode='57014',message='Operations migration exceeded its reviewed lock window.'; end if;
      ${existing ? '' : "if exists(select 1 from public.operations_project_completions) or exists(select 1 from public.finance_final_payment_confirmations) then raise exception using errcode='P0004',message='The additive Operations migration created business records.'; end if;"}
    end; $operations_lock_window$;
    select extract(epoch from (clock_timestamp()-transaction_timestamp()))::numeric(12,3) as server_transaction_seconds;
    ${ending};`;
}

export async function runOperationsFinalPaymentMigration(options = {}) {
  assert.equal(process.cwd(), root, 'Run the Operations migration from this repository.');
  const plan = operationsFinalPaymentPlan();
  if (options.apply) assert.ok(options.sha, 'Applying requires the exact reviewed migration SHA.');
  if (options.sha) assert.equal(options.sha, plan.sha256, 'The reviewed Operations migration SHA changed.');
  const environment = JSON.stringify(process.env), environmentFile = readFileSync(local('.env.local'));
  const config = parseEnv(environmentFile.toString()); validateTarget(config);
  const { default: postgres } = await import(pathToFileURL(local('artifacts/sql-tools/node_modules/postgres/src/index.js')).href);
  const sql = postgres(config.DATABASE_URL, { ssl: 'require', max: 1, prepare: false, connect_timeout: 15, onnotice() {}, connection: { application_name: 'alumex-operations-final-payment-migration' } });
  const directory = resolve(root, `artifacts/operations-final-payment-migration-${Date.now()}`);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const save = (file, value) => writeFileSync(resolve(directory, file), JSON.stringify(value, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  let phase = 'connect', committed = false;
  const progress = value => { phase = value; options.onProgress?.(value); };
  async function preflight() {
    return sql.begin('isolation level repeatable read read only', async tx => {
      await tx`set local statement_timeout='180s'`;
      const mode = operationsFinalPaymentState(await installationState(tx), plan);
      await verifyDepartment(tx, mode === 'existing');
      const [prerequisite] = await tx`select public.finance_direct_exceptions_ready() as ready`;
      assert.equal(prerequisite.ready, true, 'The direct Finance prerequisite is incomplete.');
      const existingTables = [...await tx`select n.nspname as schema_name,c.relname as table_name from pg_class c join pg_namespace n on n.oid=c.relnamespace
        where n.nspname in ('public','auth','storage') and c.relkind in ('r','p') order by n.nspname,c.relname`];
      assert.ok(existingTables.length > 0 && existingTables.every(row => /^[a-z_][a-z_0-9]*$/.test(row.schema_name) && /^[a-z_][a-z_0-9]*$/.test(row.table_name)), 'Unexpected database table inventory.');
      return { mode, existingTables, business: await businessState(tx, existingTables), catalog: digest(await catalogState(tx)) };
    });
  }
  async function execute(apply, before) {
    progress(apply ? 'apply_server_batch' : 'rehearsal_server_batch');
    let batchResults;
    try {
      // This entire BEGIN/DDL/assertion/ledger/COMMIT-or-ROLLBACK sequence is one
      // simple-protocol request. No client round trips occur while projects is
      // locked, and no business fixtures or sequence functions execute.
      batchResults = await sql.unsafe(operationsFinalPaymentBatch(plan, apply, before.mode === 'existing'), [], { simple: true });
      if (apply) committed = true;
    } catch (error) {
      try { await sql.unsafe('rollback'); } catch { /* Server transaction/idle timeout also releases locks. */ }
      throw error;
    }
    const elapsed = batchResults.flatMap(result => [...result]).find(row => row.server_transaction_seconds !== undefined)?.server_transaction_seconds;
    progress(apply ? 'verify_committed_read_only' : 'verify_rollback_read_only');
    const after = await sql.begin('isolation level repeatable read read only', async tx => {
      await tx`set local statement_timeout='180s'`;
      assert.equal(operationsFinalPaymentState(await installationState(tx), plan), apply ? 'existing' : before.mode, 'Operations schema or migration history differs after the server batch.');
      await verifyDepartment(tx, apply || before.mode === 'existing');
      if (apply || before.mode === 'existing') await verifyOperationsFinalPaymentInstallation(tx, plan);
      const business = await businessState(tx, before.existingTables), catalog = digest(await catalogState(tx));
      assert.equal(catalog, before.catalog, 'Unrelated schema changed outside the reviewed Operations additions.');
      assert.equal(digest(business.ledger), digest(before.business.ledger), 'Unrelated migration history changed.');
      return { dataFingerprint: digest(business), existingDataUnchanged: digest(business.inventory) === digest(before.business.inventory) };
    });
    return { mode: before.mode === 'existing' ? 'existing' : apply ? 'apply' : 'rehearsal', readiness: apply || before.mode === 'existing' ? readiness : undefined,
      serverAssertionsPassed: true, serverTransactionSeconds: elapsed, existingDataUnchanged: after.existingDataUnchanged,
      concurrentBusinessDataChangeObserved: !after.existingDataUnchanged, unrelatedSchemaUnchanged: true, unrelatedMigrationHistoryUnchanged: true,
      tablesVerified: before.existingTables.length, baselineDataFingerprint: digest(before.business), dataFingerprint: after.dataFingerprint,
      preservationReadsOutsideDdlTransaction: true, businessFixturesExecuted: false, sequenceCallsExecuted: false, rollbackVerified: !apply };
  }
  try {
    progress('read_only_preflight');
    const before = await preflight();
    const rehearsal = await execute(false, before); save('rehearsal.json', rehearsal);
    const applied = options.apply ? await execute(true, before) : null;
    assert.equal(JSON.stringify(process.env), environment, 'Process environment changed.');
    assert.ok(environmentFile.equals(readFileSync(local('.env.local'))), 'Repository environment configuration changed.');
    const report = { passed: true, committed, version, name, sha256: plan.sha256, rehearsal, applied, environmentUnchanged: true, completedAt: new Date().toISOString(), directory: directory.slice(root.length + 1) };
    save('report.json', report); return report;
  } catch (error) {
    const report = { passed: false, committed, phase, code: typeof error.code === 'string' && /^[A-Z0-9_]{1,64}$/.test(error.code) ? error.code : null,
      message: error instanceof assert.AssertionError ? error.message.split('\n')[0] : 'Operations database operation failed.', sha256: plan.sha256 };
    save('failure.json', report);
    throw new Error(JSON.stringify({ ...report, directory: directory.slice(root.length + 1) }));
  } finally { await sql.end({ timeout: 5 }); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runOperationsFinalPaymentMigration({ ...migrationArguments(process.argv.slice(2)), onProgress: phase => console.log(JSON.stringify({ phase })) })
    .then(report => console.log(JSON.stringify(report)))
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}
