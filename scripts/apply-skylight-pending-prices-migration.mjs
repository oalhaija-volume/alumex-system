import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { parseEnv } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { errorMetadata, fingerprint, validateTarget } from './revise-contract-opening-schedules.mjs';
import { transactionBody } from './apply-project-archive-migration.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const version = '20261202010000';
const name = 'skylight_pending_prices';
const helper = 'public.quotation_has_pending_skylights(jsonb)';
const signatures = [
  'public.advance_sales_flow(uuid,text,integer,jsonb,uuid)',
  'public.quotation_price_access_shape(jsonb)',
  'public.require_quotation_action_access(uuid,uuid,text,jsonb)',
];
const rollback = new Error('Expected pending Skylight migration rehearsal rollback');
class MigrationError extends Error {}
const ensure = (value, message) => { if (!value) throw new MigrationError(message); };
const sha256 = value => createHash('sha256').update(value).digest('hex');
const localFile = relative => {
  const file = realpathSync(resolve(root, relative));
  ensure(file.startsWith(root + sep), 'Files must remain inside this repository.');
  return file;
};

export function migrationArguments(args) {
  const options = { apply: false };
  for (const argument of args) {
    if (argument === '--apply') { ensure(!options.apply, 'Duplicate apply flag.'); options.apply = true; }
    else if (/^--sha=[a-f0-9]{64}$/.test(argument)) { ensure(!options.sha, 'Duplicate source hash.'); options.sha = argument.slice(6); }
    else throw new MigrationError('Use no arguments for rollback rehearsal, or --apply --sha=<reviewed SHA-256>.');
  }
  ensure(!options.apply || options.sha, 'Apply requires the reviewed migration SHA-256.');
  return options;
}

function patchValue(source, section, variable) {
  const block = source.split(`do $${section}$`)[1]?.split(`$${section}$;`)[0];
  const match = block?.match(new RegExp(`${variable} text\\s*:=\\s*\\$([a-z_]+)\\$([\\s\\S]+?)\\$\\1\\$;`));
  ensure(match, `Missing reviewed migration patch ${section}.${variable}.`);
  return match[2];
}

function patchedDefinition(definition, source, pairs) {
  let value = definition;
  for (const [section, beforeName, afterName] of pairs) {
    const before = patchValue(source, section, beforeName), after = patchValue(source, section, afterName);
    if (value.includes(after)) continue;
    ensure(value.split(before).length === 2, `Installed function differs at ${section}.${beforeName}.`);
    value = value.replace(before, after);
  }
  return value;
}

async function targets(sql) {
  const rows = [];
  for (const signature of [...signatures, helper]) {
    const [row] = await sql`select ${signature}::text as signature,p.oid::text as oid,
      to_jsonb(p) as metadata,pg_get_functiondef(p.oid) as definition
      from pg_proc p where p.oid=to_regprocedure(${signature})`;
    if (row) rows.push(row);
  }
  return rows;
}

async function state(sql, business = false) {
  const functions = await sql`select p.oid::text as oid,to_jsonb(p) as metadata
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' order by p.oid`;
  const schema = await sql`select 'relation' as kind,to_jsonb(c)::text as definition
    from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public'
    union all select 'attribute',to_jsonb(a)::text from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public'
    union all select 'trigger',to_jsonb(t)::text from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public'
    union all select 'policy',to_jsonb(p)::text from pg_policy p join pg_class c on c.oid=p.polrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public'
    union all select 'constraint',to_jsonb(c)::text from pg_constraint c join pg_namespace n on n.oid=c.connamespace where n.nspname='public' order by kind,definition`;
  const ledger = await sql`select version,name,md5(coalesce(statements::text,'')) as digest
    from supabase_migrations.schema_migrations where version<>${version} order by version`;
  const targetRows = await targets(sql);
  let records = [];
  if (business) {
    const tableNames = ['projects', 'openings', 'sales_workflows', 'quotation_revisions', 'clients', 'client_contacts', 'audit_events', 'contract_document_revisions', 'project_quotation_price_access'];
    const tables = await sql`select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='public' and c.relkind in ('r','p') and c.relname=any(${tableNames}::text[]) order by c.relname`;
    ensure(tables.length === tableNames.length, 'A required business table is missing.');
    records = await sql.unsafe(tables.map(({ relname }) => `select '${relname}' as "table",count(*)::text as count,md5(coalesce(string_agg(md5(to_jsonb(t)::text),',' order by md5(to_jsonb(t)::text)),'')) as digest from public."${relname}" t`).join(' union all ') + ' order by "table"');
  }
  return { functions: [...functions], schema: [...schema], ledger: [...ledger], targets: targetRows, records: [...records] };
}

async function helperChecks(tx) {
  const opening = { id: '11111111-1111-4111-8111-111111111111', opening_type: 'Skylight', quantity: 2 };
  const line = { opening, system: { id: `skylight:${opening.id}`, name: 'Skylight', unit: 'item', rate: 0, quantity: 2, total: 0, rateSource: 'quotation', pricePending: true }, glass: null, extras: [], total: 0 };
  const pending = { lines: [line], additionalItems: [], total: 0 };
  const paid = { opening: { id: '22222222-2222-4222-8222-222222222222', opening_type: 'Window', quantity: 1 }, system: { id: 'system', name: 'Alumex System', unit: 'sqm', quantity: 1, rate: 250000, total: 250000 }, glass: null, extras: [], total: 250000 };
  const valid = [[pending, true], [{ lines: [line, paid], additionalItems: [], total: 250000 }, true], [{ lines: [paid], total: 250000 }, false], [{ lines: [], total: 0 }, false]];
  for (const [snapshot, expected] of valid) {
    const [row] = await tx`select public.quotation_has_pending_skylights(${tx.json(snapshot)}::jsonb) as pending`;
    ensure(row.pending === expected, 'Canonical pending Skylight SQL validation failed.');
  }
  const mutate = change => { const value = structuredClone(pending); change(value); return value; };
  const invalid = [
    mutate(value => { value.lines[0].system.rate = 1; }),
    mutate(value => { value.lines[0].system.pricePending = false; }),
    mutate(value => { value.lines[0].system.quantity = 1; }),
    mutate(value => { value.lines[0].system.name = 'Another product'; }),
    mutate(value => { value.lines[0].opening.opening_type = 'Window'; }),
    mutate(value => { value.lines[0].glass = { pricePending: true }; }),
    mutate(value => { value.lines[0].extras.push({ pricePending: true }); }),
    mutate(value => { value.additionalItems.push({ pricePending: true }); }),
    mutate(value => { value.additionalItems.push({ id: 'free-item', rate: 0, quantity: 1, total: 0 }); }),
    mutate(value => { value.lines.push(structuredClone(paid)); }),
    mutate(value => { value.lines[0].system.quantity = 10001; value.lines[0].opening.quantity = 10001; }),
    mutate(value => { value.lines[0].system.motorFor = 'shutter'; }),
  ];
  for (const snapshot of invalid) {
    let rejected = false;
    try { await tx.savepoint(async nested => nested`select public.quotation_has_pending_skylights(${nested.json(snapshot)}::jsonb)`); }
    catch (error) { ensure(error.code === '22023', 'Malformed pending Skylight returned an unexpected SQL error.'); rejected = true; }
    ensure(rejected, 'A malformed pending Skylight was accepted.');
  }
  const [rights] = await tx`select has_function_privilege('anon',${helper},'execute') as anon,
    has_function_privilege('authenticated',${helper},'execute') as authenticated,
    has_function_privilege('service_role',${helper},'execute') as service_role`;
  ensure(!rights.anon && !rights.authenticated && rights.service_role, 'Pending Skylight helper privileges are incorrect.');
  return { validCases: valid.length, rejectedCases: invalid.length, serviceRoleOnly: true };
}

export async function runMigration(options) {
  ensure(process.cwd() === root, 'Run this script from the repository root.');
  const environmentBefore = JSON.stringify(process.env), environmentFile = readFileSync(localFile('.env.local'));
  const config = parseEnv(environmentFile.toString('utf8')); validateTarget(config);
  const source = readFileSync(localFile(`supabase/migrations/${version}_${name}.sql`), 'utf8');
  const body = transactionBody(source), migrationSha256 = sha256(source);
  ensure(!options.sha || options.sha === migrationSha256, 'Migration changed after review.');
  const directory = resolve(root, `artifacts/skylight-pending-migration-${Date.now()}-${randomUUID()}`);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const save = (file, value) => writeFileSync(resolve(directory, file), typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  const { default: postgres } = await import(pathToFileURL(localFile('artifacts/sql-tools/node_modules/postgres/src/index.js')).href);
  const sql = postgres(config.DATABASE_URL, { ssl: 'require', max: 1, connect_timeout: 15, onnotice() {} });
  const replacements = [
    [['pending_workflow', 'previous_check', 'replacement'], ['pending_workflow', 'readiness_anchor', 'readiness_guard'], ['pending_workflow', 'contract_anchor', 'contract_guard']],
    [['pending_shared_shape', 'previous_shape', 'replacement']],
    [['pending_shared_prices', 'price_anchor', 'pending_price'], ['pending_shared_prices', 'total_anchor', 'pending_total'], ['pending_shared_prices', 'validation_anchor', 'validation']],
  ];
  let phase = 'connect', committed = false;
  try {
    async function execute(apply) {
      let before, after, summary;
      try {
        await sql.begin('isolation level repeatable read', async tx => {
          await tx`set local lock_timeout='10s'`; await tx`set local statement_timeout='120s'`;
          await tx`select pg_advisory_xact_lock(hashtextextended('alumex-migration-deployment',0))`;
          phase = apply ? 'apply-preflight' : 'rehearsal-preflight';
          before = await state(tx, true);
          const [previous] = await tx`select name from supabase_migrations.schema_migrations where version='20261201020000'`;
          ensure(previous?.name === 'skylight_quotation_pricing', 'The prerequisite Skylight type migration is not recorded.');
          const [existing] = await tx`select name,statements from supabase_migrations.schema_migrations where version=${version}`;
          ensure(!existing || existing.name === name && existing.statements?.length === 1 && existing.statements[0] === body, 'Existing migration ledger differs from the reviewed source.');
          ensure(existing || !before.targets.some(row => row.signature === helper), 'An unrecorded pending Skylight helper already exists.');
          const expected = signatures.map((signature, index) => {
            const row = before.targets.find(row => row.signature === signature); ensure(row, `Required function ${signature} is missing.`);
            return { signature, definition: patchedDefinition(row.definition, source, replacements[index]) };
          });
          save(`${apply ? 'apply' : 'rehearsal'}-before-functions.json`, before.targets);
          save(`${apply ? 'apply' : 'rehearsal'}-before-fingerprints.json`, Object.fromEntries(Object.entries(before).map(([key, value]) => [key, fingerprint(value)])));
          phase = apply ? 'apply-patch' : 'rehearsal-patch';
          await tx.unsafe(body);
          const patched = await targets(tx);
          for (const item of expected) ensure(patched.find(row => row.signature === item.signature)?.definition === item.definition, `Unexpected installed changes to ${item.signature}.`);
          const checks = await helperChecks(tx);
          await tx.unsafe(body);
          ensure(fingerprint(await targets(tx)) === fingerprint(patched), 'Repeat application changed pending Skylight functions.');
          if (!existing) await tx`insert into supabase_migrations.schema_migrations(version,name,statements) values(${version},${name},array[${body}]::text[])`;
          phase = apply ? 'apply-verify' : 'rehearsal-verify'; after = await state(tx, true);
          const targetOids = new Set([...before.targets, ...after.targets].map(row => row.oid));
          ensure(fingerprint(before.functions.filter(row => !targetOids.has(row.oid))) === fingerprint(after.functions.filter(row => !targetOids.has(row.oid))), 'An unrelated public function changed.');
          for (const row of before.targets) {
            const revised = after.targets.find(value => value.signature === row.signature);
            ensure(revised && fingerprint({ ...row.metadata, prosrc: undefined }) === fingerprint({ ...revised.metadata, prosrc: undefined }), 'Existing function security, grants or signature changed.');
          }
          for (const key of ['schema', 'ledger', 'records']) ensure(fingerprint(before[key]) === fingerprint(after[key]), `Unrelated database ${key} changed.`);
          summary = { mode: existing ? 'already-applied' : apply ? 'apply' : 'rollback-rehearsal', helperChecks: checks, idempotenceVerified: true, functionChangesExact: true, functionSecurityAndGrantsUnchanged: true, unrelatedSchemaAndLedgerUnchanged: true, businessDataUnchanged: true, businessTableCount: before.records.length };
          if (!apply) throw rollback;
        });
      } catch (error) { if (error !== rollback) throw error; }
      if (apply) committed = true;
      phase = apply ? 'committed-readback' : 'rollback-readback';
      const readback = await state(sql);
      const expected = apply ? after : before;
      for (const key of ['functions', 'schema', 'ledger', 'targets']) ensure(fingerprint(readback[key]) === fingerprint(expected[key]), `${phase} ${key} verification failed.`);
      const [savedLedger] = await sql`select name,statements from supabase_migrations.schema_migrations where version=${version}`;
      ensure(apply ? savedLedger?.name === name && savedLedger.statements?.[0] === body : !savedLedger || summary.mode === 'already-applied', 'Migration ledger readback failed.');
      return { ...summary, committed: apply, rollbackVerified: !apply };
    }
    const rehearsal = await execute(false);
    const applied = options.apply ? await execute(true) : undefined;
    ensure(JSON.stringify(process.env) === environmentBefore && environmentFile.equals(readFileSync(localFile('.env.local'))), 'Environment configuration changed.');
    const report = { passed: true, committed, migrationVersion: version, migrationSha256, rehearsal, ...(applied ? { applied } : {}), environmentUnchanged: true, directory: directory.slice(root.length + 1), completedAt: new Date().toISOString() };
    save('report.json', report); return report;
  } catch (error) {
    const failure = { passed: false, committed, phase, migrationSha256, error: error instanceof MigrationError ? error.message : 'Database operation failed; no credentials or business records are printed.', ...errorMetadata(error) };
    save('failure.json', failure); throw new MigrationError(`${failure.error} Phase: ${phase}. Evidence: ${directory.slice(root.length + 1)}`);
  } finally { await sql.end({ timeout: 5 }); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(await runMigration(migrationArguments(process.argv.slice(2))))); }
  catch (error) { console.error(error instanceof MigrationError ? error.message : 'Migration operation failed; no credentials are printed.'); process.exitCode = 1; }
}
