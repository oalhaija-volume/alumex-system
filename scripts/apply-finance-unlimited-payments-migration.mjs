import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { parseEnv } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { migrationArguments, transactionBody } from './apply-project-archive-migration.mjs';
import { validateTarget } from './revise-contract-opening-schedules.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const version = '20261217010000', name = 'finance_unlimited_payments';
const newRoutine = 'public.finance_unlimited_payments_ready()';
const mutableSources = new Set([
  'public.confirm_finance_first_payment(uuid,integer,numeric,uuid)',
  'public.record_finance_project_payment(uuid,integer,numeric,uuid,uuid,text)',
  'public.record_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric)',
  'public.request_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric)',
  'public.apply_approved_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric)',
  'public.confirm_finance_final_payment(uuid,integer,uuid)',
  'public.finance_exception_payments_ready()',
  'public.finance_direct_exceptions_ready()',
]);
const readinessNames = ['accountant_branch_access_ready', 'finance_payment_exceptions_ready',
  'finance_exception_authorizers_ready', 'finance_exception_payments_ready', 'finance_exception_approvals_ready',
  'finance_direct_exceptions_ready', 'operations_final_payment_ready'];
const normalized = value => value.replace(/[\s()]/g, '').toLowerCase();
const fingerprint = value => createHash('sha256').update(typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value)).digest('hex');
const rollback = new Error('Expected unlimited Finance migration rehearsal rollback');

function local(file) {
  const path = realpathSync(resolve(root, file));
  assert.ok(path.startsWith(root + sep), 'Finance migration inputs must remain in this repository.');
  return path;
}

export function financeUnlimitedPaymentsPlan() {
  const path = `supabase/migrations/${version}_${name}.sql`, source = readFileSync(local(path), 'utf8');
  return { version, name, path, source, body: transactionBody(source), sha256: fingerprint(source) };
}

export function financeUnlimitedExpectedDefinitions(rows, plan = financeUnlimitedPaymentsPlan()) {
  const sources = new Map(rows.map(row => [row.signature, row.prosrc]));
  function replaceOnce(signature, previous, updated) {
    const source = sources.get(signature);
    assert.equal(typeof source, 'string', 'A reviewed Finance predecessor routine is missing.');
    assert.equal(source.split(previous).length, 2, 'A reviewed Finance predecessor anchor differs.');
    sources.set(signature, source.replace(previous, updated));
  }
  replaceOnce('public.confirm_finance_first_payment(uuid,integer,numeric,uuid)',
    'if contract_total<=0 or p_amount>contract_total then', 'if contract_total<=0 then');
  replaceOnce('public.confirm_finance_first_payment(uuid,integer,numeric,uuid)',
    'The first payment cannot exceed the signed contract amount.', 'The signed contract amount is invalid.');
  replaceOnce('public.record_finance_project_payment(uuid,integer,numeric,uuid,uuid,text)',
    'if contract_total<=0 or p_amount>contract_total-paid then', 'if contract_total<=0 then');
  replaceOnce('public.record_finance_project_payment(uuid,integer,numeric,uuid,uuid,text)',
    'The payment cannot exceed the remaining contract balance.', 'The signed contract amount is invalid.');
  replaceOnce('public.confirm_finance_final_payment(uuid,integer,uuid)', 'if paid<>contract_total then', 'if paid<contract_total then');
  const exceptionCap = "  if actual_amount>contract_total then\n    raise exception using errcode='22023',message='The payment cannot exceed the signed contract amount.';\n  end if;\n";
  for (const signature of ['public.record_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric)',
    'public.request_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric)',
    'public.apply_approved_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric)']) {
    replaceOnce(signature, exceptionCap, '  -- Finance records actual receipts without a contract-value ceiling.\n');
  }
  for (const signature of ['public.finance_exception_payments_ready()', 'public.finance_direct_exceptions_ready()']) {
    replaceOnce(signature, "and position('if actual_amount>contract_total then' in prosrc)>0",
      "and position('Finance records actual receipts without a contract-value ceiling.' in prosrc)>0");
  }
  const ready = plan.source.match(/create function public\.finance_unlimited_payments_ready\(\)[\s\S]*?as \$\$([\s\S]*?)\$\$;/)?.[1];
  assert.ok(ready, 'The reviewed unlimited Finance readiness source is missing.');
  return { ...Object.fromEntries([...mutableSources].map(signature => [signature, sources.get(signature)])), [newRoutine]: ready };
}

async function businessState(tx) {
  const tables = await tx`select n.nspname,c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname in ('public','auth','storage') and c.relkind in ('r','p') order by n.nspname,c.relname`;
  assert.ok(tables.length > 0 && tables.every(row => /^[a-z_][a-z_0-9]*$/.test(row.nspname) && /^[a-z_][a-z_0-9]*$/.test(row.relname)),
    'Unexpected database table inventory.');
  const inventory = await tx.unsafe(tables.map(({ nspname, relname }) =>
    `select '${nspname}.${relname}' as name,count(*)::text as count,md5(coalesce(string_agg(md5(to_jsonb(t)::text),',' order by md5(to_jsonb(t)::text)),'')) as digest from "${nspname}"."${relname}" t`
  ).join(' union all ') + ' order by name');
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

function reviewedConstraints(rows) {
  const request = rows.filter(row => row.nspname === 'public' && row.relname === 'finance_payment_exception_requests'
    && /contract_total >/.test(row.definition) && row.definition.includes('Infinity'));
  const final = rows.filter(row => row.nspname === 'public' && row.relname === 'finance_final_payment_confirmations'
    && /total_paid (?:=|>=) contract_total/.test(row.definition));
  assert.equal(request.length, 1, 'The reviewed Finance request constraint is missing or ambiguous.');
  assert.equal(final.length, 1, 'The reviewed final-payment constraint is missing or ambiguous.');
  return { request: request[0], final: final[0] };
}

export function verifyFinanceUnlimitedSchemaPreservation(before, after) {
  for (const key of ['relations', 'columns', 'indexes', 'triggers', 'policies']) {
    assert.equal(fingerprint(after[key]), fingerprint(before[key]), `Unrelated ${key} changed during the Finance migration.`);
  }
  const previousConstraints = reviewedConstraints(before.constraints), installedConstraints = reviewedConstraints(after.constraints);
  const protectedConstraints = rows => rows.filter(row => !Object.values(previousConstraints).some(target =>
    row.nspname === target.nspname && row.relname === target.relname && row.conname === target.conname));
  assert.equal(fingerprint(protectedConstraints(after.constraints)), fingerprint(protectedConstraints(before.constraints)),
    'Unrelated database constraints changed.');
  for (const key of ['request', 'final']) {
    const { definition: oldDefinition, ...previous } = previousConstraints[key];
    const { definition: newDefinition, ...installed } = installedConstraints[key];
    assert.equal(fingerprint(installed), fingerprint(previous), 'Reviewed Finance constraint metadata changed.');
    assert.ok(installed.convalidated && installed.contype === 'c', 'Reviewed Finance constraint is invalid.');
    const expected = key === 'request' ? "CHECKcontract_total>0::numericANDcontract_total<'Infinity'::numeric"
      : "CHECKtotal_paid>=contract_totalANDtotal_paid<'Infinity'::numeric";
    assert.equal(normalized(newDefinition), normalized(expected), 'The Finance amount constraint differs from the reviewed unlimited policy.');
    assert.ok(oldDefinition, 'The predecessor Finance constraint is invalid.');
  }
  const original = new Map(before.routines.filter(row => row.signature !== newRoutine).map(row => [row.signature, row]));
  const current = new Map(after.routines.filter(row => row.signature !== newRoutine).map(row => [row.signature, row]));
  assert.deepEqual([...current.keys()], [...original.keys()], 'Unrelated database routines were added or removed.');
  for (const [signature, previous] of original) {
    const next = current.get(signature);
    assert.equal(fingerprint(next.metadata), fingerprint(previous.metadata), 'Existing routine metadata or grants changed.');
    if (!mutableSources.has(signature)) assert.equal(next.prosrc, previous.prosrc, 'An unrelated routine source changed.');
  }
  for (const signature of mutableSources) assert.ok(current.has(signature), 'A required Finance routine is missing.');
}

async function readiness(tx, includeUnlimited) {
  const checks = [...readinessNames, ...(includeUnlimited ? ['finance_unlimited_payments_ready'] : [])];
  const [result] = await tx.unsafe('select ' + checks.map(check => `public.${check}() as "${check}"`).join(','));
  assert.ok(Object.values(result).every(value => value === true), 'Finance workflow readiness is incomplete.');
  return { ...result };
}

async function verifyInstalled(tx) {
  const [routine] = await tx`select p.prosecdef,p.provolatile,p.proconfig,pg_get_function_result(p.oid) as returns,
      has_function_privilege('service_role',p.oid,'EXECUTE') as service,
      has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated,
      has_function_privilege('anon',p.oid,'EXECUTE') as anon
    from pg_proc p where p.oid=to_regprocedure(${newRoutine})`;
  assert.ok(routine?.prosecdef && routine.provolatile === 's' && routine.proconfig?.includes('search_path=public')
    && routine.returns === 'boolean' && routine.service && !routine.authenticated && !routine.anon,
  'Unlimited Finance readiness permissions or metadata differ from review.');
  return readiness(tx, true);
}

export async function runFinanceUnlimitedPaymentsMigration(options = {}) {
  assert.equal(process.cwd(), root, 'Run the Finance migration from this repository.');
  const plan = financeUnlimitedPaymentsPlan();
  if (options.apply) assert.equal(options.sha, plan.sha256, 'Apply requires the exact reviewed migration SHA.');
  if (options.sha) assert.equal(options.sha, plan.sha256, 'The reviewed migration SHA changed.');
  const environment = fingerprint(process.env), environmentFile = readFileSync(local('.env.local'));
  const config = parseEnv(environmentFile.toString()); validateTarget(config);
  const { default: postgres } = await import(pathToFileURL(local('artifacts/sql-tools/node_modules/postgres/src/index.js')).href);
  const sql = postgres(config.DATABASE_URL, { ssl: 'require', max: 1, prepare: false, connect_timeout: 15,
    onnotice() {}, connection: { application_name: 'alumex-finance-unlimited-payments-migration' } });
  const directory = resolve(root, `artifacts/finance-unlimited-payments-migration-${Date.now()}`);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const save = (file, value) => writeFileSync(resolve(directory, file), JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  let committed = false, phase = 'connect';
  const progress = value => { phase = value; options.onProgress?.(value); };

  async function execute(apply) {
    let result, baseline;
    try {
      await sql.begin('isolation level repeatable read', async tx => {
        await tx`set local lock_timeout='5s'`; await tx`set local statement_timeout='60s'`;
        await tx`set local idle_in_transaction_session_timeout='15s'`;
        await tx`select pg_advisory_xact_lock(hashtextextended('alumex-migration-deployment',0))`;
        progress(apply ? 'apply_baseline' : 'rehearsal_baseline');
        const beforeData = await businessState(tx), beforeSchema = await schemaState(tx);
        const [entry] = await tx`select name,statements from supabase_migrations.schema_migrations where version=${version}`;
        baseline = { schema: fingerprint(beforeSchema), ledger: entry ?? null };
        await readiness(tx, Boolean(entry));
        const expected = entry ? null : financeUnlimitedExpectedDefinitions(beforeSchema.routines, plan);
        if (entry) {
          assert.equal(entry.name, name, 'Existing Finance migration ledger name differs from review.');
          assert.deepEqual(entry.statements, [plan.body], 'Existing Finance migration SQL differs from review.');
        } else {
          assert.ok(!beforeSchema.routines.some(row => row.signature === newRoutine), 'Unrecorded unlimited Finance schema already exists.');
          progress(apply ? 'apply_migration' : 'rehearsal_migration');
          await tx.unsafe(plan.body);
          await tx`insert into supabase_migrations.schema_migrations(version,name,statements) values(${version},${name},array[${plan.body}]::text[])`;
        }
        progress(apply ? 'apply_verification' : 'rehearsal_verification');
        const checks = await verifyInstalled(tx), afterSchema = await schemaState(tx), afterData = await businessState(tx);
        verifyFinanceUnlimitedSchemaPreservation(beforeSchema, afterSchema);
        if (expected) for (const [signature, source] of Object.entries(expected)) {
          assert.equal(afterSchema.routines.find(row => row.signature === signature)?.prosrc, source,
            'The installed Finance routine source differs from the exact reviewed change.');
        }
        assert.equal(fingerprint(afterData), fingerprint(beforeData), 'Existing business records or unrelated migration history changed.');
        result = { mode: entry ? 'existing' : apply ? 'apply' : 'rehearsal', readiness: checks,
          tablesVerified: beforeData.inventory.length, dataFingerprint: fingerprint(beforeData),
          businessRecordsUnchanged: true, unrelatedSchemaUnchanged: true, existingRoutineMetadataAndGrantsUnchanged: true,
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
      assert.deepEqual(restored, baseline, 'The Finance rehearsal did not restore schema and ledger state.');
      result.rollbackVerified = true;
    }
    return result;
  }

  try {
    const rehearsal = await execute(false); save('rehearsal.json', rehearsal);
    const applied = options.apply ? await execute(true) : null;
    committed = Boolean(applied);
    progress('final_readiness');
    const finalReadiness = committed ? await sql.begin('read only', tx => verifyInstalled(tx)) : null;
    assert.equal(fingerprint(process.env), environment, 'Process environment changed.');
    assert.ok(environmentFile.equals(readFileSync(local('.env.local'))), 'Repository environment configuration changed.');
    const report = { passed: true, committed, version, name, sha256: plan.sha256, rehearsal, applied, finalReadiness,
      businessFixturesExecuted: false, paymentCallsExecuted: false, environmentUnchanged: true,
      completedAt: new Date().toISOString(), directory: directory.slice(root.length + 1) };
    save('report.json', report); return report;
  } catch (error) {
    const report = { passed: false, committed, phase,
      code: typeof error.code === 'string' && /^[A-Z0-9_]{1,64}$/.test(error.code) ? error.code : null,
      message: error instanceof assert.AssertionError ? error.message.split('\n')[0] : 'Finance migration failed; no credentials or source records are printed.' };
    save('failure.json', report); throw new Error(JSON.stringify({ ...report, directory: directory.slice(root.length + 1) }));
  } finally { await sql.end({ timeout: 5 }); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runFinanceUnlimitedPaymentsMigration({ ...migrationArguments(process.argv.slice(2)), onProgress: phase => console.log(JSON.stringify({ phase })) })
    .then(report => console.log(JSON.stringify(report))).catch(error => { console.error(error.message); process.exitCode = 1; });
}
