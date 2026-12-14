import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { typeScriptModules } from './helpers/load-typescript-module.mjs';
import {
  tbdQuantityLedgerState, tbdQuantityMigrationArguments, tbdQuantityMigrationDefinitions, tbdQuantityMigrationPlan,
  tbdQuantityParityQuotes, tbdQuantityPatchedSource, verifyTbdQuantityFunctions,
} from '../scripts/apply-tbd-quantity-contracts-migration.mjs';

const md5 = value => createHash('md5').update(value).digest('hex');
const plan = tbdQuantityMigrationPlan();
const runner = readFileSync(new URL('../scripts/apply-tbd-quantity-contracts-migration.mjs', import.meta.url), 'utf8');

test('planning is deterministic and does not read credentials or change the environment', () => {
  const before = JSON.stringify(process.env);
  assert.deepEqual(tbdQuantityMigrationPlan(), plan);
  assert.equal(plan.version, '20261214040000');
  assert.equal(plan.name, 'tbd_quantity_contracts');
  assert.equal(plan.definitions.length, 1); assert.equal(plan.patches.length, 3);
  assert.match(plan.sha256, /^[a-f0-9]{64}$/);
  assert.doesNotMatch(plan.body, /^\s*(?:begin|commit|rollback)\s*;/im);
  assert.equal(JSON.stringify(process.env), before);
});

test('permanent application requires a reviewed SHA and ambiguous options fail closed', () => {
  assert.deepEqual(tbdQuantityMigrationArguments([]), { apply: false, inspect: false });
  assert.deepEqual(tbdQuantityMigrationArguments(['--inspect']), { apply: false, inspect: true });
  assert.deepEqual(tbdQuantityMigrationArguments(['--apply', `--sha=${plan.sha256}`]), { apply: true, inspect: false, sha: plan.sha256 });
  for (const args of [['--apply'], ['--apply', '--inspect'], ['--apply', '--apply'], ['--sha=bad'], ['--force']]) {
    assert.throws(() => tbdQuantityMigrationArguments(args));
  }
});

test('reviewed helper dollar delimiters, pins and exact routine inventory reject source drift', () => {
  for (const source of [plan.source.replace('AS $$\n', 'AS $\n'), plan.source + '\n' + plan.source,
    plan.source.replace(plan.definitions[0].body, () => plan.definitions[0].body + '\n-- drift')]) {
    assert.throws(() => tbdQuantityMigrationDefinitions(source));
  }
  assert.deepEqual(plan.patches.map(row => row.signature), [
    'public.advance_sales_flow(uuid,text,integer,jsonb,uuid)',
    'public.hybered_payment_schedules(jsonb)',
    'public.require_quotation_action_access(uuid,uuid,text,jsonb)',
  ]);
});

test('literal source splicing preserves dollar text and rejects stale installed baselines', () => {
  const source = 'before\nSIGNED_GUARD\nanchor\nBRANCH_GUARD\nafter\n';
  const replacement = "regex '$' and $$ and $& and $` stay literal";
  const next = source.split('anchor').join(replacement);
  const patch = { previousMd5: md5(source), nextMd5: md5(next), changes: [{ before: 'anchor', after: replacement }] };
  assert.equal(tbdQuantityPatchedSource(source, patch), next);
  assert.equal(tbdQuantityPatchedSource(next, patch), next);
  assert.throws(() => tbdQuantityPatchedSource(source + 'drift', patch));
  assert.throws(() => tbdQuantityPatchedSource(source, { ...patch, changes: [{ before: 'missing', after: replacement }] }));

});

test('strict metadata retains null amounts, known rates and duplicate protections without a generic price schema', () => {
  const helper = plan.definitions[0].body;
  for (const marker of ['jsonb_array_length(items)>100', "array['id','name','unit','rate','quantity','total','quantityPending']",
    "item->'quantity' is distinct from 'null'::jsonb", "item->'total' is distinct from 'null'::jsonb",
    "(item->>'rate')::numeric>10000000000", 'item_id=any(seen)', "lower(known->>'id')=item_id"]) assert.ok(helper.includes(marker), marker);
  assert.doesNotMatch(helper, /jsonb_build_object\('(?:quantity|total)',0|quantityPending.*false/);
  assert.match(plan.source, /REVOKE ALL ON FUNCTION public\.quotation_has_pending_quantities\(jsonb\) FROM PUBLIC, anon, authenticated/);
});

test('only eligibility changes; canonical schedules, signing, finance, allocator and access guards stay intact', () => {
  const hybered = plan.patches.find(row => row.signature.includes('hybered_payment_schedules'));
  assert.ok(hybered.changes.some(row => row.after.includes('perform public.quotation_has_pending_quantities(p_quote)')));
  assert.ok(hybered.changes.every(row => !row.before.includes('raw_residential') && !row.before.includes('commercial_total')));
  const access = plan.patches.find(row => row.signature.includes('require_quotation_action_access'));
  assert.equal(access.changes.length, 2);
  assert.ok(access.changes.every(row => !row.before.includes('quotation_price_access_shape') && !row.before.includes('employee_can_access_project_row')));
  const advance = plan.patches.find(row => row.signature.includes('advance_sales_flow'));
  assert.equal(advance.changes.length, 5);
  assert.ok(advance.changes.every(row => !row.before.includes('shared_project') && !row.before.includes("p_action='sign'")));
  assert.doesNotMatch(plan.source, /^\s*(?:alter\s+table|drop\s|update\s+public\.|delete\s+from|insert\s+into)/im);
  assert.doesNotMatch(plan.source, /CREATE OR REPLACE FUNCTION public\.(?:quotation_has_pending_skylights|confirm_finance_first_payment|sign_contract_document_revision)/);
});

test('cross-language parity inputs cover pending-only, known subtotal, discounts, Skylight mixes and safe-integer limits', () => {
  const { hyberedPaymentSchedules } = typeScriptModules()('lib/contracts/hybered');
  const cases = tbdQuantityParityQuotes();
  assert.equal(cases.length, 12);
  for (const quote of cases) {
    const groups = hyberedPaymentSchedules(quote);
    assert.equal(groups.reduce((sum, group) => sum + group.subtotal, 0), quote.total);
    for (const group of groups) assert.equal(group.stages.reduce((sum, stage) => sum + stage.amount, 0), group.subtotal);
    if (quote.pendingQuantityItems) assert.deepEqual(groups, hyberedPaymentSchedules(Object.fromEntries(Object.entries(quote).filter(([key]) => key !== 'pendingQuantityItems'))));
  }
  assert.deepEqual(hyberedPaymentSchedules(cases[0]), []);
  assert.equal(hyberedPaymentSchedules(cases[5])[1].subtotal, 1901519842667543);
});

test('ledger, permissions, protected-state hashes and mandatory savepoint rollback cannot be omitted', () => {
  assert.equal(tbdQuantityLedgerState(undefined, plan), false);
  assert.equal(tbdQuantityLedgerState({ name: plan.name, statements: [plan.body] }, plan), true);
  assert.throws(() => tbdQuantityLedgerState({ name: plan.name, statements: [plan.body + '\n'] }, plan));
  assert.throws(() => verifyTbdQuantityFunctions([], [], plan));
  for (const marker of ['same(saved.metadata_md5, previous.metadata_md5', 'if (!options.apply) throw rollback', 'throw fixtureRollback',
    'set constraints all immediate', "n.nspname='public'", "c.relname='users'", "await tx`select pg_advisory_xact_lock", 'cross-language-parity']) assert.ok(runner.includes(marker), marker);
  assert.doesNotMatch(runner, /process\.env\.[A-Za-z_]+\s*=|\.delete\(|delete from/i);
});

test('native fixtures cover all contract types and guards while never resetting active shared numbering', () => {
  for (const marker of ["array['residential','commercial','hybered']", 'for case_number in 1..4', 'public.sync_field_change',
    'public.advance_sales_flow', 'public.update_agreement_contract', 'Malformed pending metadata was accepted',
    'TBD creation skipped client approval', 'TBD creation bypassed branch access', 'TBD creation accepted a stale revision',
    'Shared price access altered agreed pending service metadata', 'An authenticated request spoofed the TBD quote actor',
    'A pending contract detail amendment did not advance its copy exactly once', 'Pending values bypassed the signed agreement lock',
    'Legacy TBD generation changed numbering', 'counter_before+12']) assert.ok(plan.fixtureBody.includes(marker), marker);
  assert.doesNotMatch(plan.fixtureBody, /update\s+public\.shared_project_reference_counter|last_sequence\s*:=\s*4051|set\s+enabled\s*=/i);
  assert.doesNotMatch(plan.fixtureBody, /^\s*(?:commit|rollback)\s*;/im);
});
