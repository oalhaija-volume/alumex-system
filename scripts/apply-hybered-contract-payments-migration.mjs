import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { parseEnv } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { transactionBody } from './apply-project-archive-migration.mjs';
import { errorMetadata, fingerprint, validateTarget } from './revise-contract-opening-schedules.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const version = '20261214010000', name = 'hybered_contract_payments';
const sha = value => createHash('sha256').update(value).digest('hex');
const md5 = value => createHash('md5').update(value).digest('hex');
const plain = value => JSON.parse(JSON.stringify(value));
class HyberedMigrationError extends Error {}
const ensure = (value, message) => { if (!value) throw new HyberedMigrationError(message); };
const same = (actual, expected, message) => ensure(fingerprint(actual) === fingerprint(expected), message);
function local(path) {
  const file = realpathSync(resolve(root, path));
  ensure(file.startsWith(root + sep), 'Hybered migration files must remain inside this repository.');
  return file;
}
export function hyberedMigrationArguments(args) {
  const options = { apply: false, inspect: false };
  for (const arg of args) {
    if (arg === '--apply') { ensure(!options.apply, 'Duplicate apply flag.'); options.apply = true; }
    else if (arg === '--inspect') { ensure(!options.inspect, 'Duplicate inspect flag.'); options.inspect = true; }
    else if (/^--sha=[a-f0-9]{64}$/.test(arg)) { ensure(!options.sha, 'Duplicate reviewed hash.'); options.sha = arg.slice(6); }
    else throw new HyberedMigrationError('Use no arguments for rollback rehearsal, --inspect, or --apply --sha=<reviewed SHA-256>.');
  }
  ensure(!options.apply || options.sha, 'Apply requires the reviewed migration SHA-256.');
  ensure(!(options.inspect && options.apply), 'Inspection cannot apply a migration.');
  return options;
}
export function hyberedMigrationDefinitions(source) {
  const definitions = [...source.matchAll(/^-- hybered-definition: ([^\n]+) ([a-f0-9]{32})\n([\s\S]*?)\n-- end-hybered-definition/gm)]
    .map(([, signature, bodyMd5, definition]) => {
      const body = definition.match(/AS \$\$([\s\S]*?)\$\$;/)?.[1];
      ensure(body && md5(body) === bodyMd5, 'A Hybered helper body or SQL dollar delimiter differs from its reviewed digest.');
      ensure(source.includes(`('${signature}','${bodyMd5}')`), 'A Hybered helper baseline pin is missing.');
      return { signature, name: signature.match(/public\.([a-z_]+)\(/)?.[1], body, bodyMd5, definition };
    });
  const patches = [...source.matchAll(/^-- hybered-patch: ([^\n]+) ([a-f0-9]{32}) ([a-f0-9]{32})\n([\s\S]*?)\n-- end-hybered-patch/gm)]
    .map(([, signature, previousMd5, nextMd5, sql]) => {
      const content = sql.match(/patches jsonb := \$hybered_patches\$([\s\S]*?)\$hybered_patches\$::jsonb;/)?.[1];
      ensure(content && source.includes(`('${signature}','${previousMd5}','${nextMd5}')`), 'A reviewed Hybered patch baseline is missing.');
      const changes = JSON.parse(content);
      ensure(Array.isArray(changes) && changes.length > 0 && changes.every(value => typeof value.before === 'string'
        && value.before.length > 0 && typeof value.after === 'string'), 'A reviewed Hybered patch is malformed.');
      return { signature, previousMd5, nextMd5, changes };
    });
  ensure(definitions.length === 4 && patches.length === 4 && new Set([...definitions, ...patches].map(row => row.signature)).size === 8,
    'Only the four reviewed Hybered helpers and four contract routine patches are allowed.');
  return { definitions, patches };
}
export function hyberedMigrationPlan() {
  const path = `supabase/migrations/${version}_${name}.sql`, source = readFileSync(local(path), 'utf8');
  const fixturePath = 'tests/database/hybered-contract-payments.sql', fixture = readFileSync(local(fixturePath), 'utf8');
  return { version, name, path, source, body: transactionBody(source), sha256: sha(source), ...hyberedMigrationDefinitions(source),
    fixturePath, fixtureBody: transactionBody(fixture, 'rollback'), fixtureSha256: sha(fixture) };
}
export function hyberedPatchedSource(source, patch) {
  ensure(typeof source === 'string', 'An installed contract function is missing.');
  if (md5(source) === patch.nextMd5) return source;
  ensure(md5(source) === patch.previousMd5, 'An installed contract routine differs from the reviewed baseline.');
  let next = source;
  for (const change of patch.changes) {
    ensure(next.split(change.before).length === 2, 'An installed Hybered patch anchor is ambiguous.');
    const index = next.indexOf(change.before);
    next = next.slice(0, index) + change.after + next.slice(index + change.before.length);
  }
  ensure(md5(next) === patch.nextMd5, 'The reviewed contract patch digest differs.');
  return next;
}
export function hyberedLedgerState(ledger, plan) {
  if (!ledger) return false;
  ensure(ledger.name === plan.name && ledger.statements?.length === 1 && ledger.statements[0] === plan.body,
    'The recorded Hybered migration differs from the reviewed SQL.');
  return true;
}
export function verifyHyberedFunctions(before, after, plan) {
  for (const patch of plan.patches) {
    const previous = before.find(row => row.signature === patch.signature), saved = after.find(row => row.signature === patch.signature);
    ensure(previous && saved, 'An existing contract routine is missing.');
    ensure(saved.prosrc === hyberedPatchedSource(previous.prosrc, patch) && saved.body_md5 === patch.nextMd5,
      'An installed contract routine differs from the reviewed patch.');
    same(saved.metadata_md5, previous.metadata_md5, 'An existing contract routine owner, grants or security metadata changed.');
  }
  for (const definition of plan.definitions) {
    const saved = after.find(row => row.signature === definition.signature);
    ensure(saved?.prosrc === definition.body && saved.body_md5 === definition.bodyMd5 && saved.service
      && !saved.anonymous && !saved.authenticated && saved.proconfig?.includes('search_path=public'),
    'A Hybered helper definition or service-only permission differs.');
  }
  ensure(after.length === 8, 'The reviewed Hybered function inventory differs.');
}
export function hyberedParityQuotes() {
  const quote = (residential, commercial, discount = false, label = 'Curtain Wall Ex') => {
    const raw = BigInt(residential) + BigInt(commercial), amount = discount ? (raw + 10n) / 20n : 0n;
    return { lines: [], additionalItems: [...(residential ? [{ name: 'Installation', total: residential }] : []),
      ...(commercial ? [{ name: label, total: commercial }] : [])], currency: 'IQD', total: Number(raw - amount),
    ...(discount ? { discount: { percent: 5, subtotal: Number(raw), amount: Number(amount) } } : {}) };
  };
  return [quote(0, 0), quote(1, 0), quote(0, 1), quote(0, 2), quote(101, 299, true), quote(30000000, 40000000),
    quote(7005599420354103, 2001599834386888, true), quote(1, 9007199254740990), quote(15, 16, true, '\tCurtain\tWall Ex\n'),
    ...Array.from({ length: 12 }, (_, index) => quote(101 + index * 43, 209 + index * 67, index % 2 === 0))];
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
async function protectedState(tx, plan) {
  const signatures = [...plan.patches, ...plan.definitions].map(row => row.signature);
  const tables = await tx`select n.nspname as schema,c.relname as name from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where c.relkind in('r','p') and (n.nspname='public' or n.nspname='auth' and c.relname='users') order by n.nspname,c.relname`;
  ensure(tables.length > 0 && tables.every(row => /^[a-z_][a-z0-9_]*$/.test(row.schema) && /^[a-z_][a-z0-9_]*$/.test(row.name)), 'Unexpected business table identifiers.');
  const [records, unrelatedFunctions, schema, ledger] = await Promise.all([
    tx.unsafe(tables.map(row => `select '${row.schema}.${row.name}' as name,count(*)::text as count,md5(coalesce(string_agg(md5(to_jsonb(t)::text),',' order by md5(to_jsonb(t)::text)),'')) as digest from "${row.schema}"."${row.name}" t`).join(' union all ') + ' order by name'),
    tx`select p.oid::text,md5(to_jsonb(p)::text) as digest from pg_proc p where pronamespace='public'::regnamespace
      and not exists(select 1 from unnest(${signatures}::text[]) requested(signature) where p.oid=to_regprocedure(requested.signature)) order by p.oid`,
    tx`select 'relation' as kind,c.oid::text as id,md5(jsonb_build_array(c.relkind,c.relowner,c.relacl,c.relrowsecurity,c.relforcerowsecurity)::text) as digest
      from pg_class c where c.relnamespace='public'::regnamespace
      union all select 'constraint',c.oid::text,md5(to_jsonb(c)::text) from pg_constraint c where c.connamespace='public'::regnamespace
      union all select 'trigger',t.oid::text,md5(to_jsonb(t)::text) from pg_trigger t join pg_class c on c.oid=t.tgrelid where c.relnamespace='public'::regnamespace
      union all select 'policy',p.oid::text,md5(to_jsonb(p)::text) from pg_policy p join pg_class c on c.oid=p.polrelid where c.relnamespace='public'::regnamespace order by kind,id`,
    tx`select version,name,md5(coalesce(statements::text,'')) as digest from supabase_migrations.schema_migrations where version<>${plan.version} order by version`,
  ]);
  return { records: fingerprint(plain(records)), functions: fingerprint(plain(unrelatedFunctions)),
    schema: fingerprint(plain(schema)), ledger: fingerprint(plain(ledger)) };
}
export async function runHyberedMigration(args = process.argv.slice(2)) {
  const options = hyberedMigrationArguments(args), plan = hyberedMigrationPlan();
  ensure(process.cwd() === root, 'Run from this repository root.');
  ensure(!options.sha || options.sha === plan.sha256, 'The migration changed after review.');
  const environment = fingerprint(process.env), envFile = readFileSync(local('.env.local'));
  const config = parseEnv(envFile.toString('utf8')); validateTarget(config);
  const { default: postgres } = await import(pathToFileURL(local('artifacts/sql-tools/node_modules/postgres/src/index.js')).href);
  const sql = postgres(config.DATABASE_URL, { ssl: 'require', max: 1, connect_timeout: 15, onnotice() {} });
  const directory = resolve(root, `artifacts/hybered-contract-migration-${Date.now()}-${randomUUID()}`); mkdirSync(directory, { mode: 0o700 });
  const save = (name, value) => writeFileSync(resolve(directory, name), JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  const rollback = new Error('Expected Hybered migration rollback'), fixtureRollback = new Error('Expected synthetic fixture rollback');
  let committed = false, previous, previousLedger, expected, phase = 'connect', parityCases = 0;
  const progress = value => { phase = value; process.stderr.write(`Hybered migration: ${value}\n`); };
  try {
    if (options.inspect) {
      const report = await sql.begin('read only', async tx => {
        await tx`set local statement_timeout='30s'`;
        const installed = await functions(tx, plan), [ledger] = await tx`select name,statements from supabase_migrations.schema_migrations where version=${plan.version}`;
        for (const patch of plan.patches) hyberedPatchedSource(installed.find(row => row.signature === patch.signature)?.prosrc, patch);
        save('installed-functions.json', installed);
        return { inspected: true, applied: hyberedLedgerState(ledger, plan), reviewedRoutines: plan.patches.length };
      });
      const result = { ...report, migrationSha256: plan.sha256, committed: false, evidence: directory.slice(root.length + 1) }; save('report.json', result); console.log(JSON.stringify(result)); return result;
    }
    try {
      await sql.begin('isolation level repeatable read', async tx => {
        await tx`set local lock_timeout='5s'`; await tx`set local statement_timeout='120s'`;
        await tx`select pg_advisory_xact_lock(hashtextextended('alumex-migration-deployment',0))`;
        progress('baseline'); previous = await functions(tx, plan);
        for (const patch of plan.patches) hyberedPatchedSource(previous.find(row => row.signature === patch.signature)?.prosrc, patch);
        [previousLedger] = plain(await tx`select name,statements from supabase_migrations.schema_migrations where version=${plan.version}`);
        const applied = hyberedLedgerState(previousLedger, plan);
        ensure(applied || previous.length === 4, 'Unrecorded Hybered helper functions require inspection.');
        const protectedBefore = await protectedState(tx, plan); save('before-functions.json', previous); save('before-state.json', protectedBefore);
        progress('install-reviewed-functions'); await tx.unsafe(plan.body); expected = await functions(tx, plan); verifyHyberedFunctions(previous, expected, plan);
        progress('cross-language-parity');
        const { typeScriptModules } = await import(pathToFileURL(local('tests/helpers/load-typescript-module.mjs')).href);
        const { hyberedPaymentSchedules } = typeScriptModules()('lib/contracts/hybered');
        for (const quote of hyberedParityQuotes()) {
          const [row] = await tx`select public.hybered_payment_schedules(${tx.json(quote)}) as schedules`;
          same(row.schedules, hyberedPaymentSchedules(quote), 'SQL and application Hybered payment allocations differ.'); parityCases++;
        }
        progress('synthetic-rpc-and-revision-fixtures');
        try { await tx.savepoint(async fixtureTx => { await fixtureTx.unsafe(plan.fixtureBody); await fixtureTx`set constraints all immediate`; throw fixtureRollback; }); }
        catch (error) { if (error !== fixtureRollback) throw error; }
        progress('verify-business-preservation'); same(await protectedState(tx, plan), protectedBefore, 'Existing business records, history, schema, permissions or unrelated migrations changed.');
        progress('verify-idempotence'); await tx.unsafe(plan.body); same(await functions(tx, plan), expected, 'Repeating the migration changed reviewed functions or permissions.');
        same(await protectedState(tx, plan), protectedBefore, 'Repeating the migration changed business or unrelated schema state.');
        if (!applied) await tx`insert into supabase_migrations.schema_migrations(version,name,statements) values(${plan.version},${plan.name},array[${plan.body}]::text[])`;
        if (!options.apply) throw rollback;
      });
      committed = options.apply;
    } catch (error) { if (error !== rollback) throw error; }
    progress('read-back');
    same(await functions(sql, plan), options.apply ? expected : previous, 'Committed or rolled-back function read-back differs.');
    const [ledger] = plain(await sql`select name,statements from supabase_migrations.schema_migrations where version=${plan.version}`);
    if (options.apply) ensure(hyberedLedgerState(ledger, plan), 'Committed migration ledger is missing.');
    else same(ledger ?? null, previousLedger ?? null, 'Rehearsed migration ledger changes did not roll back.');
    ensure(environment === fingerprint(process.env) && envFile.equals(readFileSync(local('.env.local'))), 'Environment configuration changed.');
    const report = { passed: true, mode: options.apply ? 'apply' : 'rollback-rehearsal', committed, verified: true,
      migrationSha256: plan.sha256, fixtureSha256: plan.fixtureSha256, parityCases, existingContractRoutines: 4, newHelpers: 4,
      syntheticGenerationDetailsTransitionsSignedGuardsAndRevisionsVerified: true, existingBusinessAndHistoryUnchanged: true,
      existingFunctionPermissionsUnchanged: true, idempotenceVerified: true, environmentUnchanged: true, evidence: directory.slice(root.length + 1) };
    save('report.json', report); console.log(JSON.stringify(report)); return report;
  } catch (error) {
    save('private-diagnostic.json', { message: error?.message, where: error?.where, detail: error?.detail, code: error?.code });
    const report = { passed: false, committed, phase, error: error instanceof HyberedMigrationError ? error.message : 'Guarded Hybered migration failed; no credentials are printed.', ...errorMetadata(error), evidence: directory.slice(root.length + 1) };
    save('failure.json', report); console.error(JSON.stringify(report)); throw new HyberedMigrationError(report.error);
  } finally { await sql.end({ timeout: 5 }); }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) runHyberedMigration().catch(() => { process.exitCode = 1; });
