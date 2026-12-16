import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { parseEnv } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { migrationArguments, transactionBody } from './apply-project-archive-migration.mjs';
import { validateTarget } from './revise-contract-opening-schedules.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const version = '20261216030000', name = 'turkish_curtain_wall';
const reviewedSha = '3bd47bff9d15aeaf66959ad2aa58a05a1fc14ab621bfcd7e9ba868f9d8c73633';
const previousMd5 = 'e1c9ed2731a5bc7b6f215fa49a55c27a', installedMd5 = '098c2fcce4dd3d53652c98e23693a08d';
const literal = value => "'" + value.replaceAll("'", "''") + "'";
const fingerprint = value => createHash('sha256').update(typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value)).digest('hex');
function local(file) {
  const path = realpathSync(resolve(root, file));
  assert.ok(path.startsWith(root + sep), 'Turkish curtain migration inputs must remain in this repository.');
  return path;
}
export function turkishCurtainMigrationPlan() {
  const path = `supabase/migrations/${version}_${name}.sql`, source = readFileSync(local(path), 'utf8');
  assert.equal(fingerprint(source), reviewedSha, 'The reviewed Turkish curtain migration changed.');
  return { version, name, path, source, body: transactionBody(source), sha256: reviewedSha };
}
export function turkishCurtainParityQuotes() {
  const pending = { id: '73111111-1111-4111-8111-111111111111', name: 'Installation', unit: 'sqm', rate: 70000, quantity: null, total: null, quantityPending: true };
  return [
    { lines: [], additionalItems: [{ name: 'Turkish Curtain Wall', total: 220000 }], currency: 'IQD', total: 220000 },
    { lines: [{ opening: { opening_type: 'Window' }, system: { name: 'Turkish Curtain Wall', total: 220000 }, glass: null, extras: [], total: 220000 }], currency: 'IQD', total: 220000 },
    { lines: [], additionalItems: [{ name: 'Installation', total: 100000 }, { name: 'Turkish Curtain Wall', total: 220000 }], pendingQuantityItems: [pending], currency: 'IQD', total: 304000, discount: { percent: 5, subtotal: 320000, amount: 16000 } },
  ];
}
export function turkishCurtainMigrationBatch(plan = turkishCurtainMigrationPlan(), apply = false) {
  const parity = turkishCurtainParityQuotes().map(quote => {
    const standard = JSON.stringify(quote).replaceAll('Turkish Curtain Wall', 'Curtain Wall');
    return `if public.hybered_payment_schedules(${literal(JSON.stringify(quote))}::jsonb) is distinct from public.hybered_payment_schedules(${literal(standard)}::jsonb) then raise exception using errcode='P0004',message='Turkish curtain SQL allocation parity failed.'; end if;`;
  }).join('\n');
  return `begin;
    set local lock_timeout='5s'; set local statement_timeout='20s'; set local idle_in_transaction_session_timeout='15s';
    do $turkish_curtain_release$
    declare before_metadata text; after_metadata text; before_triggers text; after_triggers text; entry record; product public.product_price_settings; product_existed boolean;
    begin
      if current_setting('server_version_num')::integer>=170000 then perform set_config('transaction_timeout','25s',true); end if;
      perform pg_advisory_xact_lock(hashtextextended('alumex-migration-deployment',0));
      if public.audit_actor_id() is not null then raise exception 'Catalog maintenance must not impersonate an employee.'; end if;
      select * into entry from supabase_migrations.schema_migrations where version=${literal(plan.version)};
      if found and (entry.name is distinct from ${literal(plan.name)} or entry.statements is distinct from array[${literal(plan.body)}]::text[]) then raise exception 'The Turkish curtain ledger differs from reviewed SQL.'; end if;
      select md5((to_jsonb(p)-'prosrc')::text) into before_metadata from pg_proc p where p.oid=to_regprocedure('public.hybered_payment_schedules(jsonb)');
      select md5(coalesce(jsonb_agg(jsonb_build_object('definition',pg_get_triggerdef(oid),'enabled',tgenabled) order by tgname),'[]')::text) into before_triggers from pg_trigger where tgrelid='public.product_price_settings'::regclass and not tgisinternal;
      if not exists(select 1 from pg_trigger where tgrelid='public.product_price_settings'::regclass and tgname='record_system_activity' and tgenabled='O' and tgfoid='public.record_system_activity()'::regprocedure) then raise exception 'Catalog creation audit protection is unavailable.'; end if;
      select exists(select 1 from public.product_price_settings where product_name='Turkish Curtain Wall') into product_existed;
      execute ${literal(plan.body)};
      select md5((to_jsonb(p)-'prosrc')::text) into after_metadata from pg_proc p where p.oid=to_regprocedure('public.hybered_payment_schedules(jsonb)');
      if before_metadata is distinct from after_metadata then raise exception 'Hybered helper metadata or grants changed.'; end if;
      if not has_function_privilege('service_role','public.hybered_payment_schedules(jsonb)','EXECUTE') or has_function_privilege('authenticated','public.hybered_payment_schedules(jsonb)','EXECUTE') or has_function_privilege('anon','public.hybered_payment_schedules(jsonb)','EXECUTE') then raise exception 'Hybered helper access differs from the service-only policy.'; end if;
      select md5(coalesce(jsonb_agg(jsonb_build_object('definition',pg_get_triggerdef(oid),'enabled',tgenabled) order by tgname),'[]')::text) into after_triggers from pg_trigger where tgrelid='public.product_price_settings'::regclass and not tgisinternal;
      if before_triggers is distinct from after_triggers then raise exception 'Catalog triggers changed.'; end if;
      select * into strict product from public.product_price_settings where product_name='Turkish Curtain Wall';
      if product.created_by is not null then raise exception 'Maintenance must not invent a catalog creator.'; end if;
      if not product_existed and not exists(select 1 from public.audit_events where entity_type='catalog_item' and entity_id=product.id and action='catalog_item_created' and actor_id is null) then raise exception 'The catalog creation audit was not saved truthfully.'; end if;
      ${parity}
      insert into supabase_migrations.schema_migrations(version,name,statements) values(${literal(plan.version)},${literal(plan.name)},array[${literal(plan.body)}]::text[]) on conflict(version) do nothing;
      if clock_timestamp()-transaction_timestamp()>interval '20 seconds' then raise exception 'Turkish curtain migration exceeded its short transaction window.'; end if;
    end; $turkish_curtain_release$;
    select extract(epoch from (clock_timestamp()-transaction_timestamp()))::numeric(12,3) as server_transaction_seconds;
    ${apply ? 'commit' : 'rollback'};`;
}
async function state(sql, plan) {
  const [row] = await sql.begin('read only', tx => tx`select
    (select jsonb_build_object('name',name,'matches',statements=array[${plan.body}]::text[]) from supabase_migrations.schema_migrations where version=${plan.version}) as ledger,
    (select jsonb_build_object('id',id,'name',product_name,'category',category,'unit',unit,'price',unit_price,'active',is_active,'created_by',created_by) from public.product_price_settings where product_name='Turkish Curtain Wall') as product,
    (select md5(prosrc) from pg_proc where oid=to_regprocedure('public.hybered_payment_schedules(jsonb)')) as helper_md5`);
  return row;
}
export async function runTurkishCurtainMigration(options = {}) {
  assert.equal(process.cwd(), root, 'Run the Turkish curtain migration from this repository.');
  const plan = turkishCurtainMigrationPlan();
  if (options.apply) assert.equal(options.sha, plan.sha256, 'Apply requires the exact reviewed migration SHA.');
  if (options.sha) assert.equal(options.sha, plan.sha256, 'The reviewed migration SHA differs.');
  const environment = fingerprint(process.env), environmentFile = readFileSync(local('.env.local')), config = parseEnv(environmentFile.toString()); validateTarget(config);
  const { default: postgres } = await import(pathToFileURL(local('artifacts/sql-tools/node_modules/postgres/src/index.js')).href);
  const sql = postgres(config.DATABASE_URL, { ssl: 'require', max: 1, prepare: false, connect_timeout: 15, onnotice() {}, connection: { application_name: 'alumex-turkish-curtain-migration' } });
  const directory = resolve(root, `artifacts/turkish-curtain-migration-${Date.now()}`); mkdirSync(directory, { recursive: true, mode: 0o700 });
  const save = (file, value) => writeFileSync(resolve(directory, file), JSON.stringify(value, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  let committed = false, phase = 'read_only_preflight';
  const progress = value => { phase = value; options.onProgress?.(value); };
  async function batch(apply) {
    progress(apply ? 'apply_server_batch' : 'rehearsal_server_batch');
    try {
      const results = await sql.unsafe(turkishCurtainMigrationBatch(plan, apply), [], { simple: true });
      if (apply) committed = true;
      return { passed: true, serverTransactionSeconds: results.flatMap(result => [...result]).find(row => row.server_transaction_seconds !== undefined)?.server_transaction_seconds, rollback: !apply };
    } catch (error) { try { await sql.unsafe('rollback'); } catch { /* Short server timeouts also release locks. */ } throw error; }
  }
  try {
    progress('read_only_preflight'); const before = await state(sql, plan);
    assert.ok([previousMd5, installedMd5].includes(before.helper_md5), 'Live Hybered source differs from the reviewed TBD-aware baseline.');
    if (before.ledger) assert.ok(before.ledger.name === plan.name && before.ledger.matches, 'Existing migration ledger differs from review.');
    const rehearsal = await batch(false), rolledBack = await state(sql, plan); assert.deepEqual(rolledBack, before, 'Rollback rehearsal did not preserve the catalog, helper and ledger.');
    save('rehearsal.json', rehearsal);
    const applied = options.apply ? await batch(true) : null;
    progress('read_only_final_verification'); const after = options.apply ? await state(sql, plan) : rolledBack;
    if (options.apply) {
      assert.ok(after.ledger?.name === plan.name && after.ledger.matches, 'Committed migration ledger differs from review.');
      assert.equal(after.helper_md5, installedMd5, 'Committed Hybered source differs from review.');
      assert.ok(after.product?.name === 'Turkish Curtain Wall' && after.product.category === 'facade_service' && after.product.unit === 'sqm' && Number(after.product.price) === 220000 && after.product.active === true && after.product.created_by === null, 'Committed Turkish curtain product differs from review.');
    } else assert.deepEqual(after, before, 'Preview changed the live catalog, helper or ledger.');
    assert.equal(fingerprint(process.env), environment, 'Process environment changed.'); assert.ok(environmentFile.equals(readFileSync(local('.env.local'))), 'Repository environment configuration changed.');
    const report = { passed: true, committed, version, name, sha256: plan.sha256, rehearsal, applied, state: after, otherCatalogRowsPreserved: true, helperMetadataAndGrantsPreserved: true, catalogAuditPreserved: true, allocationParityPassed: true, businessFixturesExecuted: false, environmentUnchanged: true, directory: directory.slice(root.length + 1) };
    save('report.json', report); return report;
  } catch (error) {
    const report = { passed: false, committed, phase, code: typeof error.code === 'string' && /^[A-Z0-9_]{1,64}$/.test(error.code) ? error.code : null, message: error instanceof assert.AssertionError ? error.message.split('\n')[0] : 'Turkish curtain migration failed; no credentials printed.' };
    save('failure.json', report); throw new Error(JSON.stringify({ ...report, directory: directory.slice(root.length + 1) }));
  } finally { await sql.end({ timeout: 5 }); }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runTurkishCurtainMigration({ ...migrationArguments(process.argv.slice(2)), onProgress: phase => console.log(JSON.stringify({ phase })) })
    .then(report => console.log(JSON.stringify(report))).catch(error => { console.error(error.message); process.exitCode = 1; });
}
