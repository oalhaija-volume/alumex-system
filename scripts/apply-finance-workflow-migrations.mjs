import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { parseEnv } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { errorMetadata, fingerprint, validateTarget } from './revise-contract-opening-schedules.mjs';
import { migrationArguments, transactionBody } from './apply-project-archive-migration.mjs';
export { transactionBody };

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const migrations = {
  roles: { version: '20261203050000', name: 'finance_roles' },
  workflow: { version: '20261203060000', name: 'finance_first_payment' },
};
const addedRoles = ['Finance Manager', 'Accountant', 'CFO'];
const functions = ['protect_finance_first_payment', 'require_finance_payment_for_operations', 'confirm_finance_first_payment', 'finance_workflow_ready'];
const changedFunctions = ['advance_sales_flow', 'update_employee_profile', 'update_employee_profile_with_branch'];
const isolatedLegacyFunctions = ['advance_measurement_workflow', 'assign_measurement_request', 'claim_sales_follow_up_task',
  'create_measurement_request', 'create_sales_follow_up_task', 'reassign_sales_project_owner',
  'record_sales_follow_up_activity', 'transition_project_sales_status'];
const triggers = ['finance_first_payments_immutable', 'sales_workflows_require_finance_payment', 'projects_require_finance_payment', 'operations_handoffs_require_finance_payment'];
const rollback = new Error('Expected Finance migration rehearsal rollback');
const fixtureRollback = new Error('Expected Finance fixture rollback');
const legacyGuard = "  if public.current_user_role()::text in ('Finance Manager','Accountant','CFO','Finance / Accountant','Finance') then\n    raise exception using errcode='42501',message='Finance accounts can only use the Finance page.';\n  end if;\n";
class MigrationError extends Error {}
const ensure = (condition, message) => { if (!condition) throw new MigrationError(message); };
const sha256 = value => createHash('sha256').update(value).digest('hex');
function localFile(relative) {
  const path = realpathSync(resolve(root, relative));
  ensure(path.startsWith(root + sep), 'Migration files must remain inside this repository.');
  return path;
}

export function financeMigrationArguments(args) {
  const roles = args.filter(arg => arg === '--roles-only');
  ensure(roles.length <= 1, 'Duplicate roles-only flag.');
  return { ...migrationArguments(args.filter(arg => arg !== '--roles-only')), phase: roles.length ? 'roles' : 'workflow' };
}

export function financeMigrationState(ledger, body, name) {
  if (!ledger) return 'fresh';
  ensure(ledger.name === name && ledger.statements?.length === 1 && ledger.statements[0] === body,
    'The Finance migration history differs from the reviewed source.');
  return 'existing';
}

async function existingState(sql, phase, tableNames) {
  const tables = await sql`select n.nspname as schema,c.relname as table from pg_class c
    join pg_namespace n on n.oid=c.relnamespace where c.relkind in ('r','p')
      and (n.nspname='public' or n.nspname='storage' and c.relname in ('objects','buckets')
        or n.nspname='auth' and c.relname='users') order by n.nspname,c.relname`;
  const selected = tables.filter(row => !tableNames || tableNames.includes(`${row.schema}.${row.table}`));
  ensure(selected.every(row => /^[a-zA-Z_][a-zA-Z_0-9]*$/.test(row.schema) && /^[a-zA-Z_][a-zA-Z_0-9]*$/.test(row.table)), 'Unexpected database identifier.');
  const business = await sql.unsafe(selected.map(row => `select '${row.schema}.${row.table}' as "table",count(*)::text as count,
    md5(coalesce(string_agg(md5(to_jsonb(t)::text),',' order by md5(to_jsonb(t)::text)),'')) as digest from "${row.schema}"."${row.table}" t`).join(' union all ') + ' order by "table"');
  const ignoredFunctions = phase === 'workflow' ? [...functions, ...changedFunctions, ...isolatedLegacyFunctions] : [];
  const schema = await sql`select 'function' as kind,to_jsonb(p)::text as definition from pg_proc p
    join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and not(p.proname=any(${ignoredFunctions}::text[]))
    union all select 'policy',to_jsonb(p)::text from pg_policy p join pg_class c on c.oid=p.polrelid
      join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','storage') and p.polname<>'finance_page_only'
    union all select 'trigger',to_jsonb(t)::text from pg_trigger t join pg_class c on c.oid=t.tgrelid
      join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','storage') and not(t.tgname=any(${triggers}::text[]))
        and c.relname<>'finance_first_payments' and not t.tgisinternal
    order by kind,definition`;
  const ledger = await sql`select version,name,md5(coalesce(statements::text,'')) as digest
    from supabase_migrations.schema_migrations where version<>${migrations[phase].version} order by version`;
  return { business: [...business], schema: [...schema], ledger: [...ledger] };
}

async function verifyRoles(sql) {
  const rows = await sql`select enumlabel from pg_enum where enumtypid='public.app_role'::regtype order by enumsortorder`;
  ensure(addedRoles.every(role => rows.some(row => row.enumlabel === role)), 'Finance role enum values are missing.');
  return { financeRoleEnumsVerified: addedRoles.length };
}

async function modifiedFunctionState(sql) {
  return [...await sql`select p.proname,p.oid::text as id,p.prosrc,p.proacl::text as acl,p.proowner::text as owner,
    p.prosecdef,p.proconfig,p.prorettype::text as result,p.proargtypes::text as arguments
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'
      and p.proname=any(${[...changedFunctions, ...isolatedLegacyFunctions]}::text[]) order by p.oid`];
}

function verifyModifiedFunctions(before, after) {
  ensure(before.length === after.length, 'The installed employee/workflow function inventory changed.');
  for (let index = 0; index < before.length; index++) {
    const previous = before[index], current = after[index];
    const { prosrc: previousBody, ...previousMetadata } = previous;
    const { prosrc: currentBody, ...currentMetadata } = current;
    ensure(fingerprint(previousMetadata) === fingerprint(currentMetadata), 'An existing employee/workflow function grant, owner, signature, or security setting changed.');
    if (isolatedLegacyFunctions.includes(previous.proname)) {
      const original = previousBody.includes(legacyGuard) ? currentBody : currentBody.replace(legacyGuard, '');
      ensure(original === previousBody, 'A legacy workflow function changed beyond its Finance caller guard.');
    }
  }
}

async function verifyWorkflow(sql, source) {
  await verifyRoles(sql);
  const [table] = await sql`select relrowsecurity as rls,
    has_table_privilege('service_role',oid,'SELECT') as service_read,
    has_table_privilege('service_role',oid,'INSERT,UPDATE,DELETE,TRUNCATE') as service_write,
    has_table_privilege('authenticated',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') as authenticated_access,
    has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') as anonymous_access
    from pg_class where oid=to_regclass('public.finance_first_payments')`;
  ensure(table?.rls && table.service_read && !table.service_write && !table.authenticated_access && !table.anonymous_access,
    'Finance receipts do not have the reviewed service-select-only permissions.');
  const foreignKeys = await sql`select confrelid::regclass::text as target from pg_constraint
    where conrelid='public.finance_first_payments'::regclass and contype='f' order by target`;
  ensure(foreignKeys.length === 2 && foreignKeys.some(row => row.target === 'projects') && foreignKeys.some(row => row.target === 'profiles'),
    'Finance receipt identity/actor references differ from review.');
  const definitions = [...source.matchAll(/create function public\.(\w+)\([^]*?as \$\$([^]*?)\$\$;/g)];
  ensure(definitions.length === functions.length, 'Finance migration function inventory differs from review.');
  for (const [, name, body] of definitions) {
    const [routine] = await sql`select p.prosrc,p.prosecdef,p.proconfig,
      has_function_privilege('anon',p.oid,'EXECUTE') as anonymous,
      has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated,
      has_function_privilege('service_role',p.oid,'EXECUTE') as service
      from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname=${name}`;
    ensure(routine?.prosrc === body && routine.prosecdef && routine.proconfig?.includes('search_path=public')
      && !routine.anonymous && !routine.authenticated, 'An installed Finance function differs from reviewed SQL or is exposed to clients.');
    if (['confirm_finance_first_payment', 'finance_workflow_ready'].includes(name)) ensure(routine.service, 'Finance server RPC execution is missing.');
  }
  const [guardCount] = await sql`select count(*)::integer as count from pg_trigger where not tgisinternal and tgenabled='O' and tgname=any(${triggers}::text[])`;
  ensure(guardCount.count === triggers.length, 'A Finance handoff or receipt immutability trigger is missing.');
  const protectedTables = await sql`select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p')`;
  const policies = await sql`select n.nspname,c.relname,p.polcmd,p.polpermissive,p.polroles=array[(select oid from pg_roles where rolname='authenticated')] as authenticated_only,
    pg_get_expr(p.polqual,p.polrelid) as expression,pg_get_expr(p.polwithcheck,p.polrelid) as write_expression
    from pg_policy p join pg_class c on c.oid=p.polrelid join pg_namespace n on n.oid=c.relnamespace where p.polname='finance_page_only'`;
  ensure(policies.length === protectedTables.length + 1, 'Finance-only database/storage policy inventory is incomplete.');
  for (const row of policies) ensure(row.polcmd === '*' && !row.polpermissive && row.authenticated_only
    && ['Finance Manager', 'Accountant', 'CFO', 'Finance / Accountant', 'Finance'].every(role => row.expression.includes(role) && row.write_expression.includes(role)),
  'A Finance-only restrictive database/storage guard is invalid.');
  const [advance] = await sql`select prosrc from pg_proc where oid='public.advance_sales_flow(uuid,text,integer,jsonb,uuid)'::regprocedure`;
  ensure(advance.prosrc.includes("update projects set sales_status='contract_signed',status='Contract' where id=p_project;"), 'Signing still bypasses the Finance queue.');
  const [employee] = await sql`select prosrc from pg_proc where oid='public.update_employee_profile(uuid,uuid,timestamptz,text,text,text,boolean)'::regprocedure`;
  ensure(employee.prosrc.includes('Only Admin can manage Finance accounts.') && addedRoles.every(role => employee.prosrc.includes(role)), 'Finance employee role administration is incomplete.');
  const [branch] = await sql`select prosrc from pg_proc where oid='public.update_employee_profile_with_branch(uuid,uuid,timestamptz,text,text,text,boolean,text)'::regprocedure`;
  ensure(branch.prosrc.includes("'Finance Manager','Accountant','CFO','Finance / Accountant','Finance') and p_branch is null"), 'Finance accounts still require a branch.');
  const legacy = await sql`select p.proname,p.prosrc,p.prosecdef,has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname=any(${isolatedLegacyFunctions}::text[])`;
  ensure(legacy.length === isolatedLegacyFunctions.length && legacy.every(row => row.prosecdef && row.authenticated
    && row.prosrc.includes('Finance accounts can only use the Finance page.')), 'Legacy workflow actions can bypass Finance-only access.');
  return { financeReceiptReadOnly: true, financeFunctionsVerified: definitions.length, financeGuardTriggers: guardCount.count,
    financeOnlyPolicies: policies.length, isolatedLegacyRpcs: legacy.length };
}

export async function runFinanceMigration(options) {
  ensure(process.cwd() === root && options.phase in migrations, 'Run a supported Finance migration phase from this repository root.');
  const { version, name } = migrations[options.phase];
  const source = readFileSync(localFile(`supabase/migrations/${version}_${name}.sql`), 'utf8');
  const body = transactionBody(source), migrationSha256 = sha256(source);
  ensure(!options.sha || options.sha === migrationSha256, 'The reviewed Finance migration SHA changed.');
  const fixture = options.phase === 'workflow' ? readFileSync(localFile('tests/database/finance-first-payment.sql'), 'utf8') : null;
  const fixtureBody = fixture ? transactionBody(fixture, 'rollback') : null;
  const environmentBefore = JSON.stringify(process.env), environmentFile = readFileSync(localFile('.env.local'));
  const config = parseEnv(environmentFile.toString('utf8')); validateTarget(config);
  ensure(new URL(config.NEXT_PUBLIC_SUPABASE_URL).hostname === 'uxbwmufyllwabqtjpain.supabase.co', 'Finance database target differs from the reviewed Alumex project.');
  const { default: postgres } = await import(pathToFileURL(localFile('artifacts/sql-tools/node_modules/postgres/src/index.js')).href);
  const sql = postgres(config.DATABASE_URL, { ssl: 'require', max: 1, connect_timeout: 15, onnotice() {} });
  const directory = resolve(root, `artifacts/finance-${options.phase}-migration-${Date.now()}-${randomUUID()}`);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const save = (path, value) => writeFileSync(resolve(directory, path), JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  let phase = 'connect', committed = false, report;
  try {
    try {
      await sql.begin('isolation level repeatable read', async tx => {
        await tx`set local lock_timeout='10s'`; await tx`set local statement_timeout='180s'`;
        await tx`select pg_advisory_xact_lock(hashtextextended('alumex-migration-deployment',0))`;
        if (options.phase === 'workflow') {
          const [roles] = await tx`select version from supabase_migrations.schema_migrations where version=${migrations.roles.version}`;
          ensure(roles, 'Commit the reviewed Finance roles migration separately before rehearsing the workflow.');
          await verifyRoles(tx);
        }
        phase = 'baseline';
        const before = await existingState(tx, options.phase);
        const protectedFunctions = options.phase === 'workflow' ? await modifiedFunctionState(tx) : null;
        const [ledger] = await tx`select name,statements from supabase_migrations.schema_migrations where version=${version}`;
        const mode = financeMigrationState(ledger, body, name);
        if (mode === 'fresh') {
          if (options.phase === 'workflow') {
            const [partial] = await tx`select to_regclass('public.finance_first_payments') is not null as present`;
            ensure(!partial.present, 'Unrecorded Finance workflow schema already exists.');
          }
          phase = 'install_reviewed_schema';
          await tx.unsafe(body);
          await tx`insert into supabase_migrations.schema_migrations(version,name,statements) values(${version},${name},array[${body}]::text[])`;
        }
        phase = 'verify_schema';
        const schema = options.phase === 'roles' ? await verifyRoles(tx) : await verifyWorkflow(tx, source);
        if (fixtureBody) {
          phase = 'rollback_security_fixture';
          try { await tx.savepoint(async nested => { await nested.unsafe(fixtureBody); throw fixtureRollback; }); }
          catch (error) { if (error !== fixtureRollback) throw error; }
        }
        phase = 'verify_unchanged_business';
        const after = await existingState(tx, options.phase, before.business.map(row => row.table));
        if (protectedFunctions) verifyModifiedFunctions(protectedFunctions, await modifiedFunctionState(tx));
        if (fingerprint(before.schema) !== fingerprint(after.schema)) {
          const describe = row => { const value = JSON.parse(row.definition); return { kind: row.kind, name: value.proname ?? value.polname ?? value.tgname, relation: value.tgrelid ?? value.polrelid }; };
          const prior = new Set(before.schema.map(row => fingerprint(row))), current = new Set(after.schema.map(row => fingerprint(row)));
          save('schema-diff.json', { removed: before.schema.filter(row => !current.has(fingerprint(row))).map(describe), added: after.schema.filter(row => !prior.has(fingerprint(row))).map(describe) });
        }
        for (const key of ['business', 'schema', 'ledger']) ensure(fingerprint(before[key]) === fingerprint(after[key]), `Unrelated database ${key} changed.`);
        report = { passed: true, mode: mode === 'existing' ? 'already-applied' : options.apply ? 'apply' : 'rollback-rehearsal', ...schema,
          syntheticFixturePassed: !!fixtureBody, fixtureRolledBack: !!fixtureBody, fixtureSha256: fixture ? sha256(fixture) : null,
          businessTablesVerified: before.business.length, businessDataUnchanged: true, unrelatedSchemaAndLedgerUnchanged: true,
          existingFunctionPermissionsUnchanged: !!protectedFunctions, legacyFunctionBodiesPreserved: !!protectedFunctions };
        if (!options.apply) throw rollback;
      });
    } catch (error) { if (error !== rollback) throw error; }
    committed = !!options.apply && report.mode === 'apply';
    phase = 'transaction_readback';
    await sql.begin('read only', async tx => {
      const [ledger] = await tx`select name,statements from supabase_migrations.schema_migrations where version=${version}`;
      if (report.mode === 'rollback-rehearsal') ensure(!ledger, 'The Finance migration rehearsal was not rolled back.');
      else {
        ensure(financeMigrationState(ledger, body, name) === 'existing', 'Committed Finance migration ledger differs from review.');
        if (options.phase === 'roles') await verifyRoles(tx); else await verifyWorkflow(tx, source);
      }
    });
    ensure(environmentBefore === JSON.stringify(process.env) && environmentFile.equals(readFileSync(localFile('.env.local'))), 'Environment configuration changed.');
    report = { ...report, committed, rolledBack: !options.apply, migrationVersion: version, migrationSha256,
      environmentUnchanged: true, directory: directory.slice(root.length + 1), completedAt: new Date().toISOString() };
    save('report.json', report); return report;
  } catch (error) {
    const failure = { passed: false, committed, phase, migrationSha256,
      error: error instanceof MigrationError ? error.message : 'Database operation failed; no credentials or business records are printed.', ...errorMetadata(error) };
    if (error?.code === 'P0004' && fixture?.includes("'" + error.message.replaceAll("'", "''") + "'")) failure.fixtureAssertion = error.message;
    save('failure.json', failure); throw new MigrationError(`${failure.error} Phase: ${phase}. Evidence: ${directory.slice(root.length + 1)}`);
  } finally { await sql.end({ timeout: 5 }); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(await runFinanceMigration(financeMigrationArguments(process.argv.slice(2))))); }
  catch (error) { console.error(error instanceof MigrationError ? error.message : 'Finance migration failed; no credentials are printed.'); process.exitCode = 1; }
}
