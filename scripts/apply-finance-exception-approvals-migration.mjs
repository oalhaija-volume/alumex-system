import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { parseEnv } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { migrationArguments, transactionBody } from './apply-project-archive-migration.mjs';
import { errorMetadata, fingerprint, validateTarget } from './revise-contract-opening-schedules.mjs';
import { quotationFlexiblePricesFailureDiagnostics } from './apply-quotation-flexible-prices-migration.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const version = '20261205070000', name = 'finance_exception_approvals', table = 'finance_payment_exception_requests';
const signature = name => 'public.'+name;
const release = signature('release_finance_payment_exception_with_amount(uuid,integer,uuid,uuid,text,numeric)');
const privateRelease = signature('apply_approved_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric)');
const existingSignatures = [release, signature('require_finance_payment_for_operations()'),
  signature('confirm_finance_first_payment(uuid,integer,numeric,uuid)'), signature('finance_exception_authorizers_ready()'),
  signature('finance_exception_payments_ready()')];
const newSignatures = [privateRelease, signature('request_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric)'),
  signature('decide_finance_payment_exception(uuid,uuid,text,text)'), signature('finance_exception_contract_fingerprint(jsonb,jsonb,timestamptz)'),
  signature('protect_finance_exception_request()'), signature('finance_exception_approvals_ready()')];
const signatures = [...existingSignatures, ...newSignatures];
const privateSignatures = [privateRelease, newSignatures[3], newSignatures[4]];
const rollback = new Error('Intentional Finance approval migration rollback');
const fixtureRollback = new Error('Intentional Finance approval fixture rollback');
const sha256 = value => createHash('sha256').update(value).digest('hex');
class MigrationError extends Error {}
const ensure = (value, message) => { if (!value) throw new MigrationError(message); };
const count = (source, value) => source.split(value).length - 1;
function localFile(path) {
  const file = realpathSync(resolve(root, path));
  ensure(file.startsWith(root + sep), 'Finance approval inputs must remain inside this repository.');
  return file;
}
function staticBody(source, name) {
  const match = source.match(new RegExp('create (?:or replace )?function public\\.'+name+'\\([^;]*?as \\$\\$([\\s\\S]*?)\\$\\$;'));
  ensure(match, 'A reviewed static Finance approval definition is missing.');
  return match[1];
}
function scope(source, name) {
  const match = source.match(new RegExp('do \\$'+name+'\\$([\\s\\S]*?)\\$'+name+'\\$;'));
  ensure(match, 'A reviewed Finance approval migration block is missing.');
  return match[1];
}
export function financeApprovalSqlLiteral(source, name) {
  const quoted = source.match(new RegExp('\\b'+name+"\\s+text\\s*:=\\s*(E)?'((?:''|[^'])*)';"));
  if (quoted) {
    const value = quoted[2].replaceAll("''", "'");
    return quoted[1] ? value.replaceAll('\\n', '\n').replaceAll('\\t', '\t') : value;
  }
  const dollar = source.match(new RegExp('\\b'+name+'\\s+text\\s*:=\\s*\\$([A-Za-z_]+)\\$([\\s\\S]*?)\\$\\1\\$;'));
  ensure(dollar, 'A reviewed Finance approval source anchor is missing.');
  return dollar[2];
}
function replaceOnce(source, previous, updated) {
  ensure(typeof source === 'string' && count(source, previous) === 1, 'A Finance approval predecessor anchor differs from review.');
  return source.replace(previous, updated);
}
function addPending(source, anchor) {
  const updated = anchor.slice(0, -5)+"\n    or exists(select 1 from public.finance_payment_exception_requests where project_id=p_project and status='pending') then";
  if (count(source, updated) === 1 && count(source, anchor) === 0) return source;
  return replaceOnce(source, anchor, updated);
}

export const financeExceptionApprovalsMigrationArguments = migrationArguments;
export function financeExceptionApprovalsLedgerState(ledger, plan) {
  if (!ledger) return 'fresh';
  ensure(ledger.name === plan.name && ledger.statements?.length === 1 && ledger.statements[0] === plan.body,
    'The recorded Finance approval migration differs from the reviewed SQL.');
  return 'existing';
}
export function financeExceptionApprovalsMigrationPlan() {
  const path = 'supabase/migrations/'+version+'_'+name+'.sql', fixturePath = 'tests/database/finance-exception-approvals.sql';
  const source = readFileSync(localFile(path), 'utf8'), fixture = readFileSync(localFile(fixturePath), 'utf8');
  const bodies = {};
  for (const name of ['release_finance_payment_exception_with_amount', 'finance_exception_contract_fingerprint',
    'protect_finance_exception_request', 'decide_finance_payment_exception', 'finance_exception_approvals_ready']) bodies[name] = staticBody(source, name);
  return { version, name, path, body: transactionBody(source), sha256: sha256(source), source, bodies,
    fixturePath, fixtureBody: transactionBody(fixture, 'rollback'), fixtureSha256: sha256(fixture) };
}

/** Reproduce only the reviewed source edits while retaining installed guards. */
export function financeExceptionApprovalsExpectedDefinitions(rows, plan = financeExceptionApprovalsMigrationPlan()) {
  const installed = new Map(rows.map(row => [row.signature, row.prosrc]));
  const definitions = {}, blocks = scope(plan.source, 'finance_exception_request_routines');
  const literal = key => financeApprovalSqlLiteral(blocks, key);
  const audit = literal('audit_actor_anchor'), gate = literal('private_gate');
  let original = installed.get(release);
  ensure(typeof original === 'string', 'The installed Finance exception release is missing.');
  if (original.trim() === plan.bodies.release_finance_payment_exception_with_amount.trim()) {
    original = replaceOnce(installed.get(privateRelease), gate+audit, audit);
  }
  for (const guard of [audit, 'Accountants can only release contracts for their assigned branch.',
    'effective_authorizer_role:=public.finance_exception_authorizer_role(p_authorized_by);',
    'if actual_amount>contract_total then', 'flow.revision<>p_revision', "flow.stage is distinct from 'signed'",
    'select * into project from public.projects where id=p_project for update;',
    'select * into flow from public.sales_workflows where project_id=p_project for update;',
    'insert into public.finance_first_payment_exceptions(']) {
    ensure(original.includes(guard), 'An installed Finance release guard differs from review.');
  }
  definitions[privateRelease] = replaceOnce(original, audit, gate+audit);
  const receiptAnchor = literal('receipt_anchor');
  ensure(count(original, receiptAnchor) === 1, 'The truthful Finance receipt insertion differs from review.');
  let request = original.slice(0, original.indexOf(receiptAnchor))+literal('request_tail');
  const declaration = literal('declaration_anchor');
  request = replaceOnce(request, declaration, declaration+'\n  request_record public.finance_payment_exception_requests;');
  definitions[newSignatures[1]] = addPending(request, literal('exclusion_anchor'));
  definitions[release] = plan.bodies.release_finance_payment_exception_with_amount;
  const pendingBlock = scope(plan.source, 'finance_pending_operations_gate');
  const opsAnchor = financeApprovalSqlLiteral(pendingBlock, 'operations_anchor'), pendingGate = financeApprovalSqlLiteral(pendingBlock, 'pending_gate');
  const operations = installed.get(existingSignatures[1]);
  ensure(typeof operations === 'string' && operations.includes('public.finance_first_payments')
    && operations.includes('public.finance_first_payment_exceptions'), 'An installed Operations Finance guard is missing.');
  definitions[existingSignatures[1]] = count(operations, pendingGate) === 1 ? operations : replaceOnce(operations, opsAnchor, pendingGate+opsAnchor);
  const confirm = installed.get(existingSignatures[2]);
  ensure(typeof confirm === 'string' && confirm.includes('Accountants can only confirm contracts for their assigned branch.')
    && confirm.includes('select * into project from public.projects where id=p_project for update;')
    && confirm.includes('flow.revision<>p_revision'), 'An installed Finance payment guard differs from review.');
  definitions[existingSignatures[2]] = addPending(confirm, financeApprovalSqlLiteral(pendingBlock, 'receipt_anchor'));
  const readyBlock = scope(plan.source, 'finance_approval_readiness_sources');
  const old = financeApprovalSqlLiteral(readyBlock, 'old_signature'), changed = financeApprovalSqlLiteral(readyBlock, 'private_signature');
  const authorizers = installed.get(existingSignatures[3]), amounts = installed.get(existingSignatures[4]);
  ensure(typeof authorizers === 'string' && (count(authorizers, old) === 2 && !authorizers.includes(changed)
    || count(authorizers, changed) === 2 && !authorizers.includes(old)), 'The installed authorizer readiness differs from review.');
  definitions[existingSignatures[3]] = authorizers.replaceAll(old, changed);
  const oldWhere = 'where oid='+old, newWhere = 'where oid='+changed;
  definitions[existingSignatures[4]] = typeof amounts === 'string' && count(amounts, newWhere) === 1 && !amounts.includes(oldWhere)
    ? amounts : replaceOnce(amounts, oldWhere, newWhere);
  for (const target of [newSignatures[2], ...newSignatures.slice(3)]) {
    const name = target.slice(7, target.indexOf('('));
    definitions[target] = plan.bodies[name];
  }
  ensure(Object.keys(definitions).length === signatures.length && signatures.every(key => typeof definitions[key] === 'string'),
    'The expected Finance approval definitions are incomplete.');
  return definitions;
}

const phases = new Set(['transaction_begin','timeouts','migration_lock','business_locks','baseline_business','baseline_schema',
  'baseline_permissions','baseline_definitions','backup_functions','inspect_ledger','install_migration','verify_readiness',
  'verify_definitions','verify_privileges','verify_new_objects','fixture_begin','fixture_sql_complete','fixture_constraints_complete',
  'fixture_rollback_begin','fixture_rollback_complete','verify_business','verify_schema','verify_permissions','outer_rollback_begin',
  'transaction_complete','readback_begin','readback_complete','environment_verified','complete']);
export function financeExceptionApprovalsProgressEvent(phase) {
  ensure(phases.has(phase), 'Unexpected Finance approval progress phase.');
  return { phase, at: new Date().toISOString() };
}
export function financeExceptionApprovalsFailureDiagnostics(error, plan = financeExceptionApprovalsMigrationPlan()) {
  const safe = quotationFlexiblePricesFailureDiagnostics(error);
  if (typeof error?.message === 'string' && error.message.length <= 300
    && [...plan.fixtureBody.matchAll(/'((?:''|[^'])*)'/g)].some(match => match[1].replaceAll("''", "'") === error.message)) {
    safe.schemaMessage = error.message;
    if (error.code === 'P0004') safe.fixtureAssertion = error.message;
  }
  return safe;
}
async function tableInventory(sql) {
  return [...await sql.unsafe("select n.nspname as schema,c.relname as relation from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind in ('r','p') and (n.nspname='public' or n.nspname='auth' and c.relname='users' or n.nspname='storage' and c.relname in ('objects','buckets')) order by n.nspname,c.relname")];
}
async function businessState(sql, tables = null) {
  tables ??= await tableInventory(sql);
  ensure(tables.length && tables.every(row => /^[A-Za-z_][A-Za-z_0-9]*$/.test(row.schema) && /^[A-Za-z_][A-Za-z_0-9]*$/.test(row.relation)), 'Unexpected Finance business table inventory.');
  const query = tables.map(row => "select '"+row.schema+'.'+row.relation+"' as relation,count(*)::text as count,md5(coalesce(string_agg(md5(to_jsonb(t)::text),',' order by md5(to_jsonb(t)::text)),'')) as digest from \""+row.schema+'"."'+row.relation+'" t').join(' union all ')+' order by relation';
  return { tables, rows: [...await sql.unsafe(query)] };
}
async function unrelatedSchema(sql) {
  return [...await sql.unsafe(
    "select 'function' as kind,md5(to_jsonb(p)::text) as definition from pg_proc p where pronamespace='public'::regnamespace and not exists(select 1 from unnest($1::text[]) reviewed(signature) where p.oid=to_regprocedure(reviewed.signature))"
    +" union all select 'policy',md5(to_jsonb(p)::text) from pg_policy p join pg_class c on c.oid=p.polrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','storage') and not(n.nspname='public' and c.relname=$2)"
    +" union all select 'trigger',md5(to_jsonb(t)::text) from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','storage') and not t.tgisinternal and not(n.nspname='public' and c.relname=$2)"
    +" union all select 'constraint',md5(to_jsonb(p)::text) from pg_constraint p join pg_class c on c.oid=p.conrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname<>$2"
    +" union all select 'index',md5(pg_get_indexdef(i.indexrelid)) from pg_index i join pg_class c on c.oid=i.indrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname<>$2"
    +" union all select 'relation',md5(jsonb_build_object('name',c.relname,'kind',c.relkind,'owner',c.relowner,'acl',c.relacl,'rls',c.relrowsecurity,'force',c.relforcerowsecurity,'options',c.reloptions)::text) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p','v','m','S','f') and c.relname<>$2"
    +" union all select 'ledger',md5(to_jsonb(m)::text) from supabase_migrations.schema_migrations m where version<>$3 order by kind,definition",
    [signatures, table, version])];
}
async function permissions(sql) {
  return [...await sql.unsafe("select reviewed.signature,p.oid::text,p.proname,p.proacl::text,p.proowner::text,p.prosecdef,p.proconfig,p.prorettype::text,p.proargtypes::text,p.proallargtypes::text,p.proargmodes::text,p.proargnames::text,p.provolatile,p.proisstrict,p.proleakproof,p.proparallel from unnest($1::text[]) reviewed(signature) join pg_proc p on p.oid=to_regprocedure(reviewed.signature) order by reviewed.signature", [existingSignatures])];
}
async function definitions(sql) {
  return [...await sql.unsafe("select reviewed.signature,p.proname,p.prosrc,pg_get_functiondef(p.oid) as definition from unnest($1::text[]) reviewed(signature) join pg_proc p on p.oid=to_regprocedure(reviewed.signature) order by reviewed.signature", [signatures])];
}
async function verify(sql, expected, progress) {
  progress('verify_readiness');
  const [ready] = await sql.unsafe("select public.accountant_branch_access_ready() as branches,public.finance_exception_authorizers_ready() as authorizers,public.finance_exception_payments_ready() as amounts,public.finance_payment_exceptions_ready() as exceptions,public.finance_exception_approvals_ready() as approvals");
  ensure(ready && Object.values(ready).every(value => value === true), 'Finance approval readiness or a predecessor safeguard is incomplete.');
  progress('verify_definitions');
  const installed = await definitions(sql);
  ensure(installed.length === signatures.length && installed.every(row => row.prosrc.trim() === expected[row.signature]?.trim()), 'An installed Finance definition differs from the exact reviewed source changes.');
  progress('verify_privileges');
  const rights = await sql.unsafe("select reviewed.signature,has_function_privilege('service_role',reviewed.signature,'execute') as service,has_function_privilege('authenticated',reviewed.signature,'execute') as authenticated,has_function_privilege('anon',reviewed.signature,'execute') as anonymous,p.prosecdef,p.proconfig,p.provolatile from unnest($1::text[]) reviewed(signature) join pg_proc p on p.oid=to_regprocedure(reviewed.signature)", [newSignatures]);
  ensure(rights.length === newSignatures.length && rights.every(row => !row.authenticated && !row.anonymous
    && row.service === !privateSignatures.includes(row.signature) && row.proconfig?.includes('search_path=public')
    && row.prosecdef === (row.signature !== newSignatures[3])
    && row.provolatile === (row.signature === newSignatures[3] ? 'i' : row.signature === newSignatures[5] ? 's' : 'v')),
  'A Finance approval helper has unexpected privileges or execution settings.');
  progress('verify_new_objects');
  const [objects] = await sql.unsafe("select (select count(*)::integer from pg_trigger where tgrelid=$1::regclass and not tgisinternal) as triggers,(select count(*)::integer from pg_policy where polrelid=$1::regclass) as policies,(select count(*)::integer from pg_index where indrelid=$1::regclass) as indexes,(select count(*)::integer from pg_constraint where conrelid=$1::regclass and contype='c') as checks,(select count(*)::integer from pg_constraint where conrelid=$1::regclass and contype='f') as foreign_keys,(select count(*)::integer from pg_constraint where conrelid=$1::regclass and contype='p') as primary_keys,(select count(*)::integer from pg_attribute where attrelid=$1::regclass and attnum>0 and not attisdropped) as columns", ['public.'+table]);
  ensure(objects.triggers === 1 && objects.policies === 1 && objects.indexes === 4 && objects.checks === 12
    && objects.foreign_keys === 4 && objects.primary_keys === 1 && objects.columns === 18, 'Unexpected Finance approval table objects.');
  return { financeExceptionApprovalsReady: true, predecessorReadinessVerified: 4, reviewedFunctionsVerified: signatures.length,
    existingFinanceGuardsPreserved: true, privateReleaseNotExposed: true, serviceOnlyEntryPoints: true, expectedNewObjectsOnly: true };
}

export async function runFinanceExceptionApprovalsMigration(options) {
  ensure(process.cwd() === root, 'Run the Finance approval migration from this repository root.');
  const plan = financeExceptionApprovalsMigrationPlan();
  ensure(!options.sha || options.sha === plan.sha256, 'The reviewed Finance approval migration SHA changed.');
  ensure(!options.apply || options.sha === plan.sha256, 'Applying Finance approvals requires the exact reviewed SHA.');
  const environment = JSON.stringify(process.env), envFile = readFileSync(localFile('.env.local'));
  const config = parseEnv(envFile.toString()); validateTarget(config);
  ensure(new URL(config.NEXT_PUBLIC_SUPABASE_URL).hostname === 'uxbwmufyllwabqtjpain.supabase.co', 'Unexpected Alumex database target.');
  const { default: postgres } = await import(pathToFileURL(localFile('artifacts/sql-tools/node_modules/postgres/src/index.js')).href);
  const sql = postgres(config.DATABASE_URL, { ssl: 'require', max: 1, connect_timeout: 15, onnotice() {} });
  const directory = resolve(root, 'artifacts/finance-exception-approvals-migration-'+Date.now()+'-'+randomUUID());
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const save = (path, value) => writeFileSync(resolve(directory, path), JSON.stringify(value, null, 2)+'\n', { flag: 'wx', mode: 0o600 });
  let phase = 'transaction_begin', committed = false, commitAttempted = false, before, expected, originalLedger, report;
  const progress = label => {
    const event = financeExceptionApprovalsProgressEvent(label); phase = event.phase;
    appendFileSync(resolve(directory, 'progress.jsonl'), JSON.stringify(event)+'\n', { mode: 0o600 });
    process.stderr.write('Finance approval migration: '+phase+'\n');
  };
  try {
    try {
      progress('transaction_begin');
      await sql.begin('isolation level repeatable read', async tx => {
        progress('timeouts');
        await tx.unsafe("set local lock_timeout='3s';set local statement_timeout='60s';set local idle_in_transaction_session_timeout='60s';set local application_name='alumex-finance-exception-approvals-migration'");
        progress('migration_lock'); await tx.unsafe("select pg_advisory_xact_lock(hashtextextended('alumex-migration-deployment',0))");
        progress('business_locks'); await tx.unsafe('lock table public.profiles,public.projects in share row exclusive mode nowait');
        before = {};
        progress('baseline_business'); before.business = await businessState(tx);
        progress('baseline_schema'); before.schema = await unrelatedSchema(tx);
        progress('baseline_permissions'); before.permissions = await permissions(tx);
        progress('baseline_definitions'); before.definitions = await definitions(tx);
        ensure(before.permissions.length === existingSignatures.length, 'An installed Finance predecessor function is missing.');
        expected = financeExceptionApprovalsExpectedDefinitions(before.definitions, plan);
        progress('backup_functions'); save('function-backup.json', before.definitions);
        progress('inspect_ledger');
        const [ledger] = await tx.unsafe('select version,name,statements from supabase_migrations.schema_migrations where version=$1', [version]);
        originalLedger = ledger ?? null;
        const mode = financeExceptionApprovalsLedgerState(ledger, plan);
        progress('install_migration');
        if (mode === 'fresh') {
          ensure(before.definitions.length === existingSignatures.length
            && !before.business.tables.some(row => row.schema === 'public' && row.relation === table), 'Unrecorded Finance approval objects already exist.');
          await tx.unsafe(plan.body);
          await tx.unsafe('insert into supabase_migrations.schema_migrations(version,name,statements) values($1,$2,array[$3]::text[])', [version, name, plan.body]);
        }
        const verification = await verify(tx, expected, progress);
        progress('fixture_begin');
        try { await tx.savepoint(async nested => {
          await nested.unsafe(plan.fixtureBody); progress('fixture_sql_complete');
          await nested.unsafe('set constraints all immediate'); progress('fixture_constraints_complete');
          progress('fixture_rollback_begin'); throw fixtureRollback;
        }); } catch (error) { if (error !== fixtureRollback) throw error; }
        progress('fixture_rollback_complete');
        progress('verify_business');
        ensure(fingerprint(before.business.rows) === fingerprint((await businessState(tx, before.business.tables)).rows), 'An existing Finance business record, profile or notification changed.');
        const afterTables = await tableInventory(tx);
        const expectedTables = mode === 'fresh' ? [...before.business.tables, { schema: 'public', relation: table }] : before.business.tables;
        const canonicalTables = rows => rows.map(row => row.schema+'.'+row.relation).sort();
        ensure(fingerprint(canonicalTables(afterTables)) === fingerprint(canonicalTables(expectedTables)), 'The Finance approval migration changed an unrelated table inventory.');
        const [newRows] = await tx.unsafe('select count(*)::integer as count from public.finance_payment_exception_requests');
        ensure(mode !== 'fresh' || newRows.count === 0, 'Synthetic approval requests survived fixture rollback.');
        progress('verify_schema'); ensure(fingerprint(before.schema) === fingerprint(await unrelatedSchema(tx)), 'An unrelated database object or migration ledger changed.');
        progress('verify_permissions'); ensure(fingerprint(before.permissions) === fingerprint(await permissions(tx)), 'An existing Finance function owner, grant or execution setting changed.');
        report = { passed: true, ...verification, migrationSha256: plan.sha256, fixtureSha256: plan.fixtureSha256,
          fixturePassed: plan.fixturePath, fixtureRowsRolledBack: true, businessTablesVerified: before.business.tables.length,
          businessDataAndProfilesUnchanged: true, unrelatedSchemaAndLedgerUnchanged: true, existingFunctionPermissionsUnchanged: true,
          initialRequestsTableEmpty: mode === 'fresh' ? newRows.count === 0 : null, requestsAfterFixture: newRows.count,
          mode: options.apply ? 'apply' : 'rollback-rehearsal',
          migrations: [{ version, path: plan.path, sha256: plan.sha256, mode }] };
        if (!options.apply) { progress('outer_rollback_begin'); throw rollback; }
        commitAttempted = true;
      });
    } catch (error) { if (error !== rollback) throw error; }
    committed = !!options.apply; progress('transaction_complete'); progress('readback_begin');
    await sql.begin('read only', async tx => {
      await tx.unsafe("set local statement_timeout='60s';set local idle_in_transaction_session_timeout='60s';set local application_name='alumex-finance-exception-approvals-migration'");
      const [ledger] = await tx.unsafe('select version,name,statements from supabase_migrations.schema_migrations where version=$1', [version]);
      if (options.apply) { financeExceptionApprovalsLedgerState(ledger, plan); await verify(tx, expected, progress); }
      else {
        ensure(fingerprint(ledger ?? null) === fingerprint(originalLedger), 'The rehearsal migration ledger was not rolled back.');
        ensure(fingerprint(before.definitions) === fingerprint(await definitions(tx)), 'The rehearsal Finance function definitions were not rolled back.');
        ensure(fingerprint(before.business.tables) === fingerprint(await tableInventory(tx)), 'The rehearsal Finance table inventory was not rolled back.');
      }
      ensure(fingerprint(before.schema) === fingerprint(await unrelatedSchema(tx)), 'Readback found an unrelated database schema or ledger change.');
      ensure(fingerprint(before.permissions) === fingerprint(await permissions(tx)), 'Readback found an existing Finance permission change.');
    });
    progress('readback_complete');
    ensure(environment === JSON.stringify(process.env) && envFile.equals(readFileSync(localFile('.env.local'))), 'Environment configuration changed.');
    progress('environment_verified');
    report = { ...report, committed, rolledBack: !options.apply, migrations: report.migrations.map(row => ({ ...row, committed })),
      environmentUnchanged: true, completedAt: new Date().toISOString(), directory: directory.slice(root.length+1) };
    progress('complete'); save('report.json', report); return report;
  } catch (error) {
    const failure = { passed: false, phase, committed, commitStatusUnknown: commitAttempted && !committed,
      migrationSha256: plan.sha256, fixtureSha256: plan.fixtureSha256,
      error: error instanceof MigrationError ? error.message : 'Finance approval migration failed; credentials and business records are not printed.',
      ...errorMetadata(error), ...financeExceptionApprovalsFailureDiagnostics(error, plan) };
    save('failure.json', failure);
    throw new MigrationError(failure.error+' Phase: '+phase+'. Evidence: '+directory.slice(root.length+1));
  } finally { await sql.end({ timeout: 5 }); }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(await runFinanceExceptionApprovalsMigration(financeExceptionApprovalsMigrationArguments(process.argv.slice(2))))); }
  catch (error) { console.error(error instanceof MigrationError ? error.message : 'Finance approval migration failed; credentials are not printed.'); process.exitCode = 1; }
}
