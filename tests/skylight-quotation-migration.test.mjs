import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const migration = readFileSync(new URL('../supabase/migrations/20261201020000_skylight_quotation_pricing.sql', import.meta.url), 'utf8');
const previous = migration.match(/previous_check text := \$previous\$([\s\S]+?)\$previous\$/)?.[1];
const replacement = migration.match(/replacement text := \$replacement\$([\s\S]+?)\$replacement\$/)?.[1];
const direction = migration.match(/direction_check text := \$direction\$([\s\S]+?)\$direction\$/)?.[1];

test('Skylight migration changes only the installed quotation type check and retains direction validation', () => {
  const installed = readFileSync(new URL('../supabase/migrations/20261018160000_whole_facade_measurements.sql', import.meta.url), 'utf8');
  const start = installed.indexOf('create or replace function public.advance_sales_flow(');
  const definition = installed.slice(start, installed.indexOf('end $$;', start) + 'end $$;'.length);
  assert.ok(previous && replacement && direction);
  assert.equal(definition.split(previous).length, 2, 'The migration must match exactly one real quotation type guard');
  assert.equal(definition.split(direction).length, 2);
  const patched = definition.replace(previous, replacement);
  assert.equal(patched.replace(replacement, previous), definition, 'All measurement, revision, permission and contract code must be retained exactly');
  assert.ok(patched.includes(direction));
  assert.match(replacement, /'Curtain Wall','Skylight'\)$/);
  assert.match(migration, /execute replace\(definition,previous_check,replacement\)/);
  assert.doesNotMatch(migration, /^\s*(?:drop|grant|revoke|insert|update|delete)\s+(?:function|on|into|from|public\.)/im);
});

test('Skylight migration handles repeat application and rejects unexpected or partial workflow definitions', () => {
  assert.match(migration, /if position\(replacement in definition\)>0 then/);
  assert.match(migration, /cardinality\(string_to_array\(definition,replacement\)\)<>2/);
  assert.match(migration, /cardinality\(string_to_array\(definition,previous_check\)\)<>2/);
  assert.match(migration, /cardinality\(string_to_array\(definition,direction_check\)\)<>2/);
  for (const guard of ['perform public.require_quotation_action_access(p_project,p_actor,p_action,p_payload);', 'This project changed. Reload before continuing.', 'Signed contracts cannot be changed.', 'insert into quotation_revisions']) {
    assert.ok(migration.includes(`position('${guard}' in definition)=0`), guard);
  }
  assert.match(migration, /Unexpected partial Skylight quotation pricing migration/);
  assert.match(migration, /^begin;[\s\S]+notify pgrst, 'reload schema';\s*commit;\s*$/);
});

test('the required installed access wrapper delegates ordinary project access to the branch guard', () => {
  const sharing = readFileSync(new URL('../supabase/migrations/20261123010000_project_quotation_price_access.sql', import.meta.url), 'utf8');
  assert.match(sharing, /perform public\.require_indoor_project_branch\(p_project,p_actor\);\s*return;/);
  assert.match(sharing, /replacement text:='perform public\.require_quotation_action_access\(p_project,p_actor,p_action,p_payload\);'/);
  assert.doesNotMatch(migration, /position\('require_indoor_project_branch' in definition\)/);
});

const pendingMigration = readFileSync(new URL('../supabase/migrations/20261202010000_skylight_pending_prices.sql', import.meta.url), 'utf8');
function patchValue(section, name) {
  const source = pendingMigration.split(`do $${section}$`)[1]?.split(`$${section}$;`)[0];
  const match = source?.match(new RegExp(`${name} text:=\\$([a-z]+)\\$([\\s\\S]+?)\\$\\1\\$;`));
  assert.ok(match, `Missing ${section}.${name}`);
  return match[2];
}

test('pending Skylight workflow patch changes only amounts, canonical validation, first Skylight readiness and contract eligibility', () => {
  const installed = readFileSync(new URL('../supabase/migrations/20261018160000_whole_facade_measurements.sql', import.meta.url), 'utf8');
  const start = installed.indexOf('create or replace function public.advance_sales_flow(');
  const definition = installed.slice(start, installed.indexOf('end $$;', start) + 'end $$;'.length).replace(previous, replacement);
  const totalBefore = patchValue('pending_workflow', 'previous_check'), totalAfter = patchValue('pending_workflow', 'replacement');
  const contractBefore = patchValue('pending_workflow', 'contract_anchor'), contractAfter = patchValue('pending_workflow', 'contract_guard');
  const readinessBefore = patchValue('pending_workflow', 'readiness_anchor'), readinessAfter = patchValue('pending_workflow', 'readiness_guard');
  assert.equal(definition.split(totalBefore).length, 2);
  assert.equal(definition.split(contractBefore).length, 2);
  assert.equal(definition.split(readinessBefore).length, 2);
  const patched = definition.replace(totalBefore, totalAfter).replace(contractBefore, contractAfter).replace(readinessBefore, readinessAfter);
  assert.equal(patched.replace(totalAfter, totalBefore).replace(contractAfter, contractBefore).replace(readinessAfter, readinessBefore), definition);
  assert.match(totalAfter, /jsonb_typeof\(p_payload->'total'\) is distinct from 'number'/);
  assert.match(totalAfter, /::numeric < 0/);
  assert.match(totalAfter, /::numeric = 0 and not public\.quotation_has_pending_skylights\(p_payload\)/);
  assert.match(contractAfter, /quotation_has_pending_skylights\(f\.quotation\)/);
  assert.match(contractAfter, /Enter all skylight prices before generating a contract\./);
  assert.match(readinessAfter, /jsonb_array_length\(coalesce\(p_payload->'additionalItems','\[\]'::jsonb\)\)>0/);
  assert.match(readinessAfter, /case when jsonb_typeof\(p_payload->'lines'\)='array' then/);
  assert.match(readinessAfter, /jsonb_array_length\(p_payload->'lines'\)>0/);
  assert.match(readinessAfter, /not exists\(select 1 from jsonb_array_elements\(p_payload->'lines'\) skylight_line\s+where skylight_line#>>'\{opening,opening_type\}' is distinct from 'Skylight'\)/);
  assert.ok(patched.includes("project.sales_status::text='new_lead' and project.structure_readiness::text='ready' and not exists(select 1 from openings where project_id=p_project and opening_type is distinct from 'Skylight')"));
  assert.match(patched, /coalesce\(opening->>'floor',''\)=''/);
  assert.match(patched, /coalesce\(\(opening->>'width'\)::numeric,0\) not between 0\.01 and 100000/);
  assert.match(patched, /elsif p_action='approve' then\s+if f.stage <> 'quotation'/);
});

test('pending workflow patches require exact readiness anchors and verify every guard on repeat application', () => {
  for (const name of ['previous_check', 'contract_anchor', 'readiness_anchor', 'replacement', 'contract_guard', 'readiness_guard']) {
    assert.ok(pendingMigration.includes(`cardinality(string_to_array(definition,${name}))<>2`), name);
  }
  assert.match(pendingMigration, /position\(replacement in definition\)>0 and position\(contract_guard in definition\)>0\s+and position\(readiness_guard in definition\)>0 then/);
  assert.match(pendingMigration, /Unexpected partial pending Skylight prices migration/);
  assert.match(pendingMigration, /execute replace\(definition,readiness_anchor,readiness_guard\)/);
});

test('pending shared price patches retain the installed shape, permission and amount guards', () => {
  const sharing = readFileSync(new URL('../supabase/migrations/20261123010000_project_quotation_price_access.sql', import.meta.url), 'utf8');
  const pairs = [
    ['pending_shared_shape', 'previous_shape', 'replacement'],
    ['pending_shared_prices', 'price_anchor', 'pending_price'],
    ['pending_shared_prices', 'total_anchor', 'pending_total'],
    ['pending_shared_prices', 'validation_anchor', 'validation'],
  ];
  let patched = sharing;
  const changes = pairs.map(([section, before, after]) => [patchValue(section, before), patchValue(section, after)]);
  for (const [before, after] of changes) {
    assert.equal(patched.split(before).length, 2, `Anchor must match exactly once: ${before}`);
    patched = patched.replace(before, after);
  }
  for (const [before, after] of changes.toReversed()) patched = patched.replace(after, before);
  assert.equal(patched, sharing, 'Access, shape and arithmetic code outside the targeted patches must remain exact');
  assert.match(patchValue('pending_shared_shape', 'replacement'), /'rate','total','rateSource','pricePending'/);
  assert.match(patchValue('pending_shared_prices', 'validation'), /^perform public\.quotation_has_pending_skylights\(p_payload\);/);
  assert.match(pendingMigration, /revoke all on function public\.quotation_has_pending_skylights\(jsonb\) from public,anon,authenticated/);
});

test('pending SQL validator permits only an explicit measured Skylight item with no known price', () => {
  const validator = pendingMigration.split('create or replace function public.quotation_has_pending_skylights')[1].split('$$;')[0];
  for (const guard of [
    "charge->'pricePending' is distinct from 'true'::jsonb",
    "line#>>'{opening,opening_type}' is distinct from 'Skylight'",
    "charge->>'name' is distinct from 'Skylight'",
    "charge->>'unit' is distinct from 'item'",
    "charge->>'rateSource' is distinct from 'quotation'",
    "charge->'rate' is distinct from '0'::jsonb",
    "charge->'total' is distinct from '0'::jsonb",
    "line->'total' is distinct from '0'::jsonb",
    "line->'glass' is distinct from 'null'::jsonb",
    "line->'extras' is distinct from '[]'::jsonb",
    'quantity<1 or quantity>10000 or quantity<>trunc(quantity)',
    "quantity is distinct from coalesce((line#>>'{opening,quantity}')::numeric,1)",
  ]) assert.ok(validator.includes(guard), guard);
  assert.equal((validator.match(/Only Skylight prices can be TBD\./g) ?? []).length, 2);
  assert.match(validator, /pending and snapshot->'total'='0'::jsonb/);
  assert.match(validator, /jsonb_array_length\(coalesce\(snapshot->'additionalItems','\[\]'::jsonb\)\)>0/);
  assert.match(validator, /item#>'\{system,pricePending\}' is distinct from 'true'::jsonb/);
  assert.doesNotMatch(pendingMigration, /(?:update|delete from)\s+public\.(?:sales_workflows|openings|projects)/i);
});
