import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
 quotationFlexiblePricesAccessSource,
 quotationFlexiblePricesFailureDiagnostics,
 quotationFlexiblePricesLedgerState,
 quotationFlexiblePricesMigrationArguments,
 quotationFlexiblePricesMigrationPlan,
 quotationFlexiblePricesProgressEvent,
 runQuotationFlexiblePricesMigration,
} from '../scripts/apply-quotation-flexible-prices-migration.mjs';

test('migration progress events accept only fixed phase labels and include no payload values', () => {
 const event = quotationFlexiblePricesProgressEvent('fixture_rollback_complete');
 assert.deepEqual(Object.keys(event), ['phase', 'at']);
 assert.equal(event.phase, 'fixture_rollback_complete');
 assert.match(event.at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
 assert.throws(() => quotationFlexiblePricesProgressEvent('PRIVATE CUSTOMER'), /Unexpected flexible pricing migration progress phase/);
 for (const phase of ['verify_readiness', 'verify_definitions', 'verify_shape_privileges', 'verify_access_privileges', 'verify_charges_privileges', 'verify_readiness_privileges']) {
  for (const step of ['begin', 'complete']) assert.equal(quotationFlexiblePricesProgressEvent(`${phase}_${step}`).phase, `${phase}_${step}`);
 }
 const runner = readFileSync(new URL('../scripts/apply-quotation-flexible-prices-migration.mjs', import.meta.url), 'utf8');
 assert.equal((runner.match(/set local idle_in_transaction_session_timeout='60s'/g) ?? []).length, 2);
 const schemaQuery = runner.slice(runner.indexOf('async function unrelatedSchema'), runner.indexOf('async function permissions'));
 assert.equal((schemaQuery.match(/md5\(to_jsonb\([ptm]\)::text\)/g) ?? []).length, 5);
 for (const phase of ['fixture_sql_begin', 'fixture_sql_complete', 'fixture_constraints_begin', 'fixture_constraints_complete', 'fixture_rollback_begin', 'fixture_rollback_complete', 'verify_unchanged_business']) {
  assert.ok(runner.includes(`progress('${phase}')`), phase);
 }
});

test('failure diagnostics disclose only exact SQL literals and sanitized function locations', () => {
 const diagnostics = quotationFlexiblePricesFailureDiagnostics({
  message: 'Complete measurements first.',
  where: 'PL/pgSQL function advance_sales_flow(uuid,text,integer,jsonb,uuid) line 44 at RAISE\n'
   +'SQL statement "select PRIVATE_CUSTOMER_DATA"\n'
   +'PL/pgSQL function inline_code_block line 57 at assignment',
  detail: 'PRIVATE_CUSTOMER_DATA', query: 'PRIVATE_CUSTOMER_DATA',
 });
 assert.deepEqual(diagnostics, {
  schemaMessage: 'Complete measurements first.',
  functionLocations: [{ function: 'advance_sales_flow', line: 44 }, { function: 'inline_code_block', line: 57 }],
 });
 assert.doesNotMatch(JSON.stringify(diagnostics), /PRIVATE_CUSTOMER_DATA/);
 assert.deepEqual(quotationFlexiblePricesFailureDiagnostics({
  message: 'PRIVATE CUSTOMER: SQL guard rejected record',
  where: 'PL/pgSQL function "public.advance_sales_flow"(uuid,text) line 19 at PERFORM',
 }), { functionLocations: [{ function: 'public.advance_sales_flow', line: 19 }] });
 assert.deepEqual(quotationFlexiblePricesFailureDiagnostics({ message: 'PRIVATE CUSTOMER', where: { private: true } }), {});
 assert.deepEqual(quotationFlexiblePricesFailureDiagnostics({
  message: 'Shared structural change accepted: PRIVATE_CUSTOMER_DATA',
  where: 'SQL statement "PL/pgSQL function PRIVATE_CUSTOMER_DATA() line 42 at RAISE"',
 }), {});
});

test('flexible pricing deployment requires an exact reviewed hash and valid options', () => {
 assert.deepEqual(quotationFlexiblePricesMigrationArguments([]), { apply: false });
 assert.throws(() => quotationFlexiblePricesMigrationArguments(['--apply']));
 assert.throws(() => quotationFlexiblePricesMigrationArguments(['--sha=invalid']));
 assert.throws(() => quotationFlexiblePricesMigrationArguments(['--apply', '--apply']));
 assert.throws(() => quotationFlexiblePricesMigrationArguments(['--apply=false']));
 assert.throws(() => quotationFlexiblePricesMigrationArguments(['--unsafe']));
 const sha = quotationFlexiblePricesMigrationPlan().sha256;
 assert.deepEqual(quotationFlexiblePricesMigrationArguments(['--apply', `--sha=${sha}`]), { apply: true, sha });
});

test('the plan is deterministic and keeps migration and fixture inside their runner transaction', () => {
 const environment = JSON.stringify(process.env);
 const plan = quotationFlexiblePricesMigrationPlan();
 assert.equal(plan.version, '20261205060000');
 assert.equal(plan.name, 'quotation_flexible_prices');
 assert.match(plan.sha256, /^[a-f0-9]{64}$/);
 assert.match(plan.fixtureSha256, /^[a-f0-9]{64}$/);
 assert.equal(plan.sha256, quotationFlexiblePricesMigrationPlan().sha256);
 assert.doesNotMatch(plan.body, /^\s*(?:begin|commit|rollback)\s*;/im);
 assert.doesNotMatch(plan.fixtureBody, /^\s*(?:begin|commit|rollback)\s*;/im);
 assert.doesNotMatch(plan.body, /\b(?:alter|drop|create)\s+(?:table|policy|trigger)\b/i);
 assert.deepEqual(Object.keys(plan.bodies), ['quotation_price_access_shape', 'quotation_price_access_charges', 'quotation_flexible_prices_ready']);
 assert.match(plan.fixtureBody, /owner_id uuid:=gen_random_uuid\(\)/);
 assert.match(plan.fixtureBody, /site_id uuid:=gen_random_uuid\(\)/);
 assert.equal(JSON.stringify(process.env), environment);
});

test('an existing migration must contain exactly the reviewed statement and name', () => {
 const plan = quotationFlexiblePricesMigrationPlan();
 assert.equal(quotationFlexiblePricesLedgerState(null, plan), 'fresh');
 const record = { name: plan.name, statements: [plan.body] };
 assert.equal(quotationFlexiblePricesLedgerState(record, plan), 'existing');
 for (const changed of [
  { ...record, name: 'other_migration' },
  { ...record, statements: [plan.body+'\n-- drift'] },
  { ...record, statements: [plan.body, plan.body] },
  { ...record, statements: [] },
 ]) assert.throws(() => quotationFlexiblePricesLedgerState(changed, plan), /differs from the reviewed SQL/);
});

function installedPredecessor() {
 const original = readFileSync(new URL('../supabase/migrations/20261123010000_project_quotation_price_access.sql', import.meta.url), 'utf8');
 const pending = readFileSync(new URL('../supabase/migrations/20261202010000_skylight_pending_prices.sql', import.meta.url), 'utf8');
 let source = original.match(/create function public\.require_quotation_action_access\([\s\S]*?as \$\$([\s\S]*?)\$\$;/)[1];
 const literal = name => pending.match(new RegExp(`${name} text:=\\$([a-z_]+)\\$([\\s\\S]*?)\\$\\1\\$;`))[2];
 for (const [from, to] of [['price_anchor', 'pending_price'], ['total_anchor', 'pending_total'], ['validation_anchor', 'validation']]) {
  const before = literal(from);
  assert.equal(source.split(before).length, 2);
  source = source.replace(before, literal(to));
 }
 return source;
}

test('only the approved charge loop and rounding comparison change in the access validator', () => {
 const before = installedPredecessor();
 const after = quotationFlexiblePricesAccessSource(before);
 assert.notEqual(after, before);
 assert.match(after, /public\.quotation_price_access_charges\(p_payload\)/);
 assert.match(after, /greatest\(1,round\(/);
 assert.equal(quotationFlexiblePricesAccessSource(after), after, 'An already applied exact migration is idempotent');
 for (const unchanged of [
  'The actor does not match the authenticated user.',
  'perform public.require_indoor_project_branch(p_project,p_actor);',
  'public.employee_has_quotation_price_access(p_project,p_actor)',
  'Signed contracts cannot be changed.',
  'perform public.quotation_has_pending_skylights(p_payload);',
  'Invalid shared quotation price.',
  'Invalid shared quotation total.',
 ]) assert.ok(after.includes(unchanged), unchanged);
 assert.equal(after.slice(0, after.indexOf('  for charge,previous_charge in')), before.slice(0, before.indexOf('  for charge,previous_charge in')));
 assert.equal(after.slice(after.indexOf('  for line in select')), before.slice(before.indexOf('  for line in select')));
});

test('unexpected validator guards or ambiguous predecessor anchors reject deployment', () => {
 const source = installedPredecessor();
 assert.throws(() => quotationFlexiblePricesAccessSource(undefined), /missing/);
 assert.throws(() => quotationFlexiblePricesAccessSource(source.replace('perform public.require_indoor_project_branch(p_project,p_actor);', '-- drift')), /guard differs/);
 assert.throws(() => quotationFlexiblePricesAccessSource(source.replace('Signed contracts cannot be changed.', 'Signing guard changed')), /guard differs/);
 assert.throws(() => quotationFlexiblePricesAccessSource(source+"\ncharge_total is distinct from round((charge->>'rate')::numeric*(charge->>'quantity')::numeric)"), /reviewed predecessor/);
});

test('missing or stale review hashes stop before reading configuration or connecting', async () => {
 const environment = JSON.stringify(process.env);
 await assert.rejects(runQuotationFlexiblePricesMigration({ apply: true }), /requires its reviewed SHA/);
 await assert.rejects(runQuotationFlexiblePricesMigration({ apply: true, sha: '0'.repeat(64) }), /migration SHA changed/);
 assert.equal(JSON.stringify(process.env), environment);
});
