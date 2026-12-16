import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { parseEnv } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { migrationArguments, transactionBody } from './apply-project-archive-migration.mjs';
import { financeApprovalSqlLiteral } from './apply-finance-exception-approvals-migration.mjs';
import { validateTarget } from './revise-contract-opening-schedules.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const version = '20261216010000', name = 'finance_direct_exception_release';
const direct = 'public.record_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric)';
const directReady = 'public.finance_direct_exceptions_ready()';
const gate = 'public.require_finance_payment_for_operations()';
const ready = 'public.finance_payment_exceptions_ready()';
const privateRelease = 'public.apply_approved_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric)';
const changed = new Set([gate, ready]), added = new Set([direct, directReady]);
const digest = value => createHash('sha256').update(typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value)).digest('hex');
const rehearsalRollback = new Error('Expected direct Finance migration rehearsal rollback');
const fixtureRollback = new Error('Expected direct Finance fixture rollback');

function local(file) {
  const path = realpathSync(resolve(root, file));
  assert.ok(path.startsWith(root + sep), 'Finance migration inputs must remain in this repository.');
  return path;
}
export function financeDirectExceptionPlan() {
  const path = `supabase/migrations/${version}_${name}.sql`, fixturePath = 'tests/database/finance-direct-exception-release.sql';
  const source = readFileSync(local(path), 'utf8'), fixture = readFileSync(local(fixturePath), 'utf8');
  return { version, name, path, fixturePath, source, fixture, body: transactionBody(source), fixtureBody: transactionBody(fixture, 'rollback'),
    sha256: digest(source), fixtureSha256: digest(fixture) };
}
const block = (source, label) => {
  const match = source.match(new RegExp('do \\$' + label + '\\$([\\s\\S]*?)\\$' + label + '\\$;'));
  assert.ok(match, 'A reviewed Finance migration block is missing.');
  return match[1];
};
function replaceOnce(source, previous, updated) {
  assert.equal(source.split(previous).length, 2, 'A reviewed Finance predecessor anchor changed.');
  return source.replace(previous, updated);
}
export function financeDirectExceptionExpectedDefinitions(rows, plan = financeDirectExceptionPlan()) {
  const sources = new Map(rows.map(row => [row.signature, row.prosrc]));
  const clone = block(plan.source, 'direct_finance_exception'), literal = key => financeApprovalSqlLiteral(clone, key);
  let body = replaceOnce(sources.get(privateRelease), literal('approval_gate'), '');
  body = replaceOnce(body, literal('positive_gate'), '');
  body = replaceOnce(body, literal('exclusion_anchor'), "    or exists(select 1 from public.finance_first_payment_exceptions where project_id=p_project)\n    or exists(select 1 from public.finance_payment_exception_requests where project_id=p_project and status='pending') then");
  body = replaceOnce(body, 'contract_total numeric;', 'contract_total numeric; effective_contract jsonb;');
  body = replaceOnce(body, literal('total_anchor'), "  select contract into effective_contract from public.contract_document_revisions\n    where project_id=p_project and status='signed' and superseded_at is null order by document_revision desc limit 1 for share;\n  effective_contract:=coalesce(effective_contract,flow.contract);\n" + literal('total_anchor'));
  body = body.replaceAll('flow.contract#>', 'effective_contract#>').replaceAll('flow.contract#>>', 'effective_contract#>>');
  const gateBlock = block(plan.source, 'direct_finance_operations_gate'), gateLiteral = key => financeApprovalSqlLiteral(gateBlock, key);
  let gateBody = replaceOnce(sources.get(gate), gateLiteral('declaration_anchor'), gateLiteral('declaration_anchor') + '\n  release_contract_number text;');
  gateBody = replaceOnce(gateBody, gateLiteral('payment_anchor'), gateLiteral('contract_lookup') + gateLiteral('payment_anchor'));
  gateBody = replaceOnce(gateBody, gateLiteral('previous'), gateLiteral('updated'));
  const readiness = block(plan.source, 'direct_finance_readiness');
  const readyBody = replaceOnce(sources.get(ready), financeApprovalSqlLiteral(readiness, 'previous'), financeApprovalSqlLiteral(readiness, 'updated'));
  const staticReady = plan.source.match(/create function public\.finance_direct_exceptions_ready\(\)[\s\S]*?as \$\$([\s\S]*?)\$\$;/)?.[1];
  assert.ok(staticReady, 'Direct Finance readiness definition is missing.');
  return { [direct]: body, [gate]: gateBody, [ready]: readyBody, [directReady]: staticReady };
}
async function routineState(tx) {
  return [...await tx`select n.nspname||'.'||p.proname||'('||replace(oidvectortypes(p.proargtypes),', ',',')||')' as signature,
    p.prosrc,p.prosecdef,p.provolatile,p.proconfig,p.proacl::text as grants
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' order by signature`];
}
async function businessState(tx) {
  const tables = await tx`select n.nspname,c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname in ('public','auth','storage') and c.relkind in ('r','p') order by n.nspname,c.relname`;
  assert.ok(tables.every(row => /^[a-z_][a-z_0-9]*$/.test(row.nspname) && /^[a-z_][a-z_0-9]*$/.test(row.relname)), 'Unexpected database table identifier.');
  const inventory = await tx.unsafe(tables.map(({ nspname, relname }) =>
    `select '${nspname}.${relname}' as name,count(*)::text as count,md5(coalesce(string_agg(md5(to_jsonb(t)::text),',' order by md5(to_jsonb(t)::text)),'')) as digest from "${nspname}"."${relname}" t`
  ).join(' union all ') + ' order by name');
  const ledger = await tx`select version,name,md5(coalesce(statements::text,'')) as digest from supabase_migrations.schema_migrations where version<>${version} order by version`;
  return { inventory: [...inventory], ledger: [...ledger] };
}
async function verifyInstalled(tx, expected, beforeRoutines) {
  const afterRoutines = await routineState(tx), bySignature = new Map(afterRoutines.map(row => [row.signature, row]));
  for (const [signature, body] of Object.entries(expected)) assert.equal(bySignature.get(signature)?.prosrc, body, 'An installed Finance function differs from reviewed SQL.');
  const untouched = rows => rows.filter(row => !changed.has(row.signature) && !added.has(row.signature));
  assert.equal(digest(untouched(afterRoutines)), digest(untouched(beforeRoutines)), 'An unrelated database function changed.');
  for (const signature of [direct, directReady]) {
    const [acl] = await tx`select p.prosecdef,p.proconfig,has_function_privilege('service_role',p.oid,'EXECUTE') as service,
      has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated,has_function_privilege('anon',p.oid,'EXECUTE') as anon
      from pg_proc p where p.oid=to_regprocedure(${signature})`;
    assert.ok(acl?.prosecdef && acl.proconfig?.includes('search_path=public') && acl.service && !acl.authenticated && !acl.anon, 'Direct Finance RPC access is unsafe.');
  }
  const [checks] = await tx`select public.finance_direct_exceptions_ready() as direct,public.finance_payment_exceptions_ready() as exceptions,
    public.finance_exception_approvals_ready() as approvals,public.accountant_branch_access_ready() as accountant`;
  assert.ok(Object.values(checks).every(value => value === true), 'Finance schema safeguards are incomplete.');
  return checks;
}

export async function runFinanceDirectExceptionMigration(options = {}) {
  assert.equal(process.cwd(), root, 'Run the Finance migration from this repository.');
  const plan = financeDirectExceptionPlan();
  if (options.apply) assert.ok(options.sha, 'Applying requires the exact reviewed migration SHA.');
  if (options.sha) assert.equal(options.sha, plan.sha256, 'The reviewed Finance migration SHA changed.');
  const environment = JSON.stringify(process.env), environmentFile = readFileSync(local('.env.local'));
  const config = parseEnv(environmentFile.toString()); validateTarget(config);
  const { default: postgres } = await import(pathToFileURL(local('artifacts/sql-tools/node_modules/postgres/src/index.js')).href);
  const sql = postgres(config.DATABASE_URL, { ssl: 'require', max: 1, prepare: false, connect_timeout: 15, onnotice() {}, connection: { application_name: 'alumex-finance-direct-exception-migration' } });
  const directory = resolve(root, `artifacts/finance-direct-exception-migration-${Date.now()}`);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const save = (name, value) => writeFileSync(resolve(directory, name), JSON.stringify(value, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  let phase = 'connect', committed = false, diagnosticSources = [];
  const progress = value => { phase = value; options.onProgress?.(value); };
  async function execute(apply) {
    let result;
    try {
      await sql.begin('isolation level repeatable read', async tx => {
        await tx`set local lock_timeout='10s'`; await tx`set local statement_timeout='180s'`;
        await tx`select pg_advisory_xact_lock(hashtextextended('alumex-migration-deployment',0))`;
        progress(apply ? 'apply_baseline' : 'rehearsal_baseline');
        const before = await businessState(tx), routines = await routineState(tx);
        diagnosticSources = routines.map(row => row.prosrc);
        const [entry] = await tx`select name,statements from supabase_migrations.schema_migrations where version=${version}`;
        let expected;
        if (entry) {
          assert.equal(entry.name, name, 'The existing migration ledger name differs from review.');
          assert.deepEqual(entry.statements, [plan.body], 'The existing migration ledger SQL differs from review.');
          // A repeat invocation verifies the unchanged committed definitions.
          const previous = routines.map(row => row.signature === gate || row.signature === ready ? { ...row } : row);
          const gateBlock = block(plan.source, 'direct_finance_operations_gate'), readiness = block(plan.source, 'direct_finance_readiness');
          previous.find(row => row.signature === gate).prosrc = replaceOnce(previous.find(row => row.signature === gate).prosrc,
            financeApprovalSqlLiteral(gateBlock, 'updated'), financeApprovalSqlLiteral(gateBlock, 'previous'))
            .replace(financeApprovalSqlLiteral(gateBlock, 'contract_lookup'), '')
            .replace('\n  release_contract_number text;', '');
          previous.find(row => row.signature === ready).prosrc = replaceOnce(previous.find(row => row.signature === ready).prosrc,
            financeApprovalSqlLiteral(readiness, 'updated'), financeApprovalSqlLiteral(readiness, 'previous'));
          expected = financeDirectExceptionExpectedDefinitions(previous, plan);
        } else {
          assert.ok(!routines.some(row => added.has(row.signature)), 'Unrecorded direct Finance schema already exists.');
          expected = financeDirectExceptionExpectedDefinitions(routines, plan);
          if (!apply) save('function-backup.json', routines.filter(row => changed.has(row.signature) || row.signature === privateRelease));
          progress(apply ? 'apply_migration' : 'rehearsal_migration');
          await tx.unsafe(plan.body);
          await tx`insert into supabase_migrations.schema_migrations(version,name,statements) values(${version},${name},array[${plan.body}]::text[])`;
        }
        progress(apply ? 'apply_verify_schema' : 'rehearsal_verify_schema');
        const readiness = await verifyInstalled(tx, expected, routines);
        progress(apply ? 'apply_fixture' : 'rehearsal_fixture');
        try { await tx.savepoint(async fixture => { await fixture.unsafe(plan.fixtureBody); throw fixtureRollback; }); }
        catch (error) { if (error !== fixtureRollback) throw error; }
        progress(apply ? 'apply_verify_preservation' : 'rehearsal_verify_preservation');
        assert.equal(digest(await businessState(tx)), digest(before), 'The migration or rolled-back fixtures changed existing data or unrelated migration history.');
        await verifyInstalled(tx, expected, routines);
        result = { mode: entry ? 'existing' : apply ? 'apply' : 'rehearsal', readiness, fixturePassed: true, fixtureRolledBack: true,
          existingDataUnchanged: true, unrelatedFunctionsUnchanged: true, tablesVerified: before.inventory.length, dataFingerprint: digest(before) };
        if (!apply) throw rehearsalRollback;
      });
    } catch (error) { if (error !== rehearsalRollback) throw error; }
    return result;
  }
  try {
    const rehearsal = await execute(false); save('rehearsal.json', rehearsal);
    const applied = options.apply ? await execute(true) : null;
    committed = Boolean(applied);
    progress('final_readiness');
    if (committed) {
      const [check] = await sql.begin('read only', tx => tx`select public.finance_direct_exceptions_ready() as ready`);
      assert.equal(check.ready, true, 'Committed Finance readiness failed.');
    }
    assert.equal(JSON.stringify(process.env), environment, 'Process environment changed.');
    assert.ok(environmentFile.equals(readFileSync(local('.env.local'))), 'Repository environment configuration changed.');
    const report = { passed: true, committed, version, name, sha256: plan.sha256, fixtureSha256: plan.fixtureSha256, rehearsal, applied,
      environmentUnchanged: true, completedAt: new Date().toISOString(), directory: directory.slice(root.length + 1) };
    save('report.json', report); return report;
  } catch (error) {
    const message = error instanceof assert.AssertionError ? error.message.split('\n')[0] : 'Finance database operation failed.';
    const code = typeof error.code === 'string' && /^[A-Z0-9_]{1,64}$/.test(error.code) ? error.code : null;
    const assertion = code === 'P0004' && plan.fixture.includes("'" + String(error.message).replaceAll("'", "''") + "'") ? error.message : undefined;
    const staticMessages = diagnosticSources.flatMap(source => [...source.matchAll(/\bmessage\s*=\s*'((?:''|[^'])*)'/gi)].map(match => match[1].replaceAll("''", "'")));
    const guardMessage = staticMessages.includes(error.message) ? error.message : undefined;
    const functionFrames = (error.where ?? '').match(/PL\/pgSQL function [a-zA-Z_0-9()., ]+ line [0-9]+ at [a-zA-Z_ ]+/g);
    const report = { passed: false, committed, phase, code, message, guardMessage, functionFrames: functionFrames ?? undefined, fixtureAssertion: assertion, sha256: plan.sha256 };
    save('failure.json', report);
    throw new Error(JSON.stringify({ ...report, directory: directory.slice(root.length + 1) }));
  } finally { await sql.end({ timeout: 5 }); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runFinanceDirectExceptionMigration({ ...migrationArguments(process.argv.slice(2)), onProgress: phase => console.log(JSON.stringify({ phase })) })
    .then(report => console.log(JSON.stringify(report)))
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}
