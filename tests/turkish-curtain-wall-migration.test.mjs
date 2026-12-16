import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { runTurkishCurtainMigration, turkishCurtainMigrationBatch, turkishCurtainMigrationPlan, turkishCurtainParityQuotes } from '../scripts/apply-turkish-curtain-wall-migration.mjs';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const plan = turkishCurtainMigrationPlan();
const pglitePath = resolve('artifacts/facade-db-validation/node_modules/@electric-sql/pglite/dist/index.js');
test('applying requires the exact reviewed SHA before any credential or database access', async () => {
  await assert.rejects(runTurkishCurtainMigration({ apply: true }), /exact reviewed migration SHA/);
  await assert.rejects(runTurkishCurtainMigration({ apply: true, sha: '0'.repeat(64) }), /exact reviewed migration SHA/);
});
test('Turkish curtain migration preserves current TBD behavior, catalog prices, grants, audit and repeat safety', {
  skip: existsSync(pglitePath) ? false : 'Optional repository-local PGlite is unavailable.',
}, async () => {
  const { PGlite } = await import(pathToFileURL(pglitePath).href), db = new PGlite();
  const hybered = read('supabase/migrations/20261214010000_hybered_contract_payments.sql');
  const tbd = read('supabase/migrations/20261214040000_tbd_quantity_contracts.sql');
  const definition = (source, name) => {
    const found = source.match(new RegExp('CREATE OR REPLACE FUNCTION public\\.' + name + '\\([\\s\\S]*?AS \\$\\$[\\s\\S]*?\\$\\$;'))?.[0];
    assert.ok(found, 'The actual reviewed function definition is required.'); return found;
  };
  let schedules = definition(hybered, 'hybered_payment_schedules');
  const patches = JSON.parse(tbd.match(/do \$tbd_quantity_patch_hybered_payment_schedules\$[\s\S]*?\$tbd_quantity_patches\$([\s\S]*?)\$tbd_quantity_patches\$::jsonb;/)[1]);
  for (const patch of patches) { assert.equal(schedules.split(patch.before).length, 2); schedules = schedules.replace(patch.before, patch.after); }
  const catalog = () => db.query('select * from public.product_price_settings order by id').then(result => result.rows);
  const helper = () => db.query("select md5(prosrc) as body,md5((to_jsonb(p)-'prosrc')::text) as metadata from pg_proc p where oid='public.hybered_payment_schedules(jsonb)'::regprocedure").then(result => result.rows[0]);
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role;
      create table public.profiles(id uuid primary key);
      create schema supabase_migrations; create table supabase_migrations.schema_migrations(version text primary key,name text,statements text[]);
      create table public.audit_events(id uuid primary key default gen_random_uuid(),actor_id uuid,action text,entity_type text,entity_id uuid);
      create function public.audit_actor_id() returns uuid language sql as $$ select null::uuid $$;
      create function public.quotation_has_pending_skylights(p_quote jsonb) returns boolean language sql immutable as $$ select false $$;
      create function public.record_system_activity() returns trigger language plpgsql as $$ begin
        insert into public.audit_events(actor_id,action,entity_type,entity_id) values(null,'catalog_item_created','catalog_item',new.id); return new; end $$;`);
    await db.exec(read('supabase/migrations/20260613113000_product_price_settings.sql').match(/create table if not exists public\.product_price_settings[\s\S]*?\n\);/)[0]);
    await db.exec(`create trigger record_system_activity after insert on public.product_price_settings for each row execute function public.record_system_activity();
      insert into public.product_price_settings(product_name,category,unit,unit_price,is_active)
      values('Curtain Wall','facade_service','sqm',270000,true),('المقطع التركي','aluminum_section','sqm',240000,true);`);
    await db.exec(definition(hybered, 'hybered_payment_stages'));
    await db.exec(definition(tbd, 'quotation_has_pending_quantities'));
    await db.exec(schedules);
    await db.exec(`revoke all on function public.hybered_payment_schedules(jsonb) from public,anon,authenticated,service_role;
      grant execute on function public.hybered_payment_schedules(jsonb) to service_role;`);
    const before = await catalog(), beforeHelper = await helper();
    assert.equal(beforeHelper.body, 'e1c9ed2731a5bc7b6f215fa49a55c27a', 'The real current TBD-aware source must be tested.');
    await db.exec(turkishCurtainMigrationBatch(plan, false));
    assert.deepEqual(await catalog(), before); assert.deepEqual(await helper(), beforeHelper);
    assert.equal((await db.query('select count(*)::integer as count from supabase_migrations.schema_migrations')).rows[0].count, 0);
    await db.exec(turkishCurtainMigrationBatch(plan, true));
    const after = await catalog(), product = after.find(row => row.product_name === 'Turkish Curtain Wall');
    assert.ok(product && product.category === 'facade_service' && product.unit === 'sqm' && Number(product.unit_price) === 220000 && product.is_active && product.created_by === null);
    assert.deepEqual(after.filter(row => row.id !== product.id), before, 'Existing products and prices must remain exact.');
    assert.deepEqual(await helper(), { body: '098c2fcce4dd3d53652c98e23693a08d', metadata: beforeHelper.metadata });
    for (const quote of turkishCurtainParityQuotes()) {
      const result = (await db.query('select public.hybered_payment_schedules($1::jsonb) as schedules', [JSON.stringify(quote)])).rows[0].schedules;
      assert.ok(result.some(portion => portion.id === 'commercial'), 'The new product must use commercial payments.');
    }
    await assert.rejects(db.query('select public.hybered_payment_schedules($1::jsonb)', [JSON.stringify({ ...turkishCurtainParityQuotes()[0], pendingQuantityItems: [{}] })]), /Invalid quotation item with a pending quantity/);
    await db.exec(turkishCurtainMigrationBatch(plan, false));
    await db.exec(turkishCurtainMigrationBatch(plan, true));
    assert.deepEqual(await catalog(), after, 'Repeating the release must not reprice, recreate or reactivate products.');
    assert.equal((await db.query('select count(*)::integer as count from supabase_migrations.schema_migrations')).rows[0].count, 1);
    assert.equal((await db.query('select count(*)::integer as count from public.audit_events where entity_id=$1', [product.id])).rows[0].count, 1, 'Exactly one creation audit must persist.');
    await db.query('update public.product_price_settings set unit_price=1 where id=$1', [product.id]);
    await assert.rejects(db.exec(turkishCurtainMigrationBatch(plan, true)), /An existing Turkish curtain-wall catalog entry needs review/);
    await db.exec('rollback');
    assert.equal(Number((await db.query('select unit_price from public.product_price_settings where id=$1', [product.id])).rows[0].unit_price), 1, 'A conflicting existing product must never be overwritten.');
  } finally { await db.close(); }
});
