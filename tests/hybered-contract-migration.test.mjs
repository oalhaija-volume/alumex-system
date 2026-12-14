import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { typeScriptModules } from './helpers/load-typescript-module.mjs';
import {
  hyberedLedgerState, hyberedMigrationArguments, hyberedMigrationDefinitions, hyberedMigrationPlan,
  hyberedParityQuotes, hyberedPatchedSource, verifyHyberedFunctions,
} from '../scripts/apply-hybered-contract-payments-migration.mjs';

const md5 = value => createHash('md5').update(value).digest('hex');
const plan = hyberedMigrationPlan();

test('planning is deterministic, repository scoped and does not read credentials or mutate environment', () => {
  const before = JSON.stringify(process.env);
  assert.deepEqual(hyberedMigrationPlan(), plan);
  assert.equal(plan.version, '20261214010000');
  assert.equal(plan.name, 'hybered_contract_payments');
  assert.match(plan.sha256, /^[a-f0-9]{64}$/);
  assert.equal(plan.definitions.length, 4); assert.equal(plan.patches.length, 4);
  assert.equal(plan.source.split('\n').length, 350);
  assert.doesNotMatch(plan.body, /^\s*(?:begin|commit|rollback)\s*;/im);
  assert.equal(JSON.stringify(process.env), before);
});

test('permanent application requires a reviewed source checksum and ambiguous options fail closed', () => {
  assert.deepEqual(hyberedMigrationArguments([]), { apply: false, inspect: false });
  assert.deepEqual(hyberedMigrationArguments(['--inspect']), { apply: false, inspect: true });
  assert.deepEqual(hyberedMigrationArguments(['--apply', `--sha=${plan.sha256}`]), { apply: true, inspect: false, sha: plan.sha256 });
  for (const args of [['--apply'], ['--apply', '--inspect'], ['--apply', '--apply'], ['--sha=bad'], ['--force']]) assert.throws(() => hyberedMigrationArguments(args));
});

test('helper dollar delimiters, definition pins and exact routine inventory reject corruption', () => {
  const literal = plan.definitions.find(row => row.name === 'hybered_agreement_valid').definition;
  assert.match(literal, /AS \$\$\nbegin/);
  assert.match(literal, /end;\n\$\$;/);
  for (const source of [plan.source.replace('AS $$\n', 'AS $\n'), plan.source + '\n' + plan.source,
    plan.source.replace(plan.definitions[0].body, () => plan.definitions[0].body + '\n-- drift')]) {
    assert.throws(() => hyberedMigrationDefinitions(source));
  }
});

test('source patching uses exact literal splices rather than JavaScript dollar replacement expansion', () => {
  const source = "before\nSIGNED_GUARD\nanchor\nBRANCH_GUARD\nafter\n", replacement = "regex '$' and $$ and $& and $` stay literal";
  const next = source.split('anchor').join(replacement);
  const patch = { previousMd5: md5(source), nextMd5: md5(next), changes: [{ before: 'anchor', after: replacement }] };
  assert.equal(hyberedPatchedSource(source, patch), next);
  assert.equal(hyberedPatchedSource(next, patch), next);
  assert.throws(() => hyberedPatchedSource(source + 'drift', patch));
  assert.throws(() => hyberedPatchedSource(source, { ...patch, changes: [{ before: 'missing', after: replacement }] }));
});

test('stage constants and labels exactly match the application policy with exact integer rounding', () => {
  const { agreement2027PaymentSchedule } = typeScriptModules()('lib/contracts/agreement2027Content');
  const body = plan.definitions.find(row => row.name === 'hybered_payment_stages').body;
  const policies = [...body.matchAll(/\$stages\$([\s\S]*?)\$stages\$::jsonb/g)].map(match => JSON.parse(match[1]));
  for (const [index, kind] of ['residential', 'commercial'].entries()) {
    assert.deepEqual(policies[index], agreement2027PaymentSchedule(100, kind).map(stage => Object.fromEntries(Object.entries(stage).filter(([key]) => key !== 'amount'))));
  }
  assert.ok(body.includes("least(remaining,div(p_total*(stage->>'percent')::numeric+50,100))"));
  const split = plan.definitions.find(row => row.name === 'hybered_payment_schedules').body;
  assert.ok(split.includes('div(total*raw_commercial+div(raw_total,2),raw_total)'));
  assert.ok(split.includes('div(raw_total+10,20)'));
  assert.doesNotMatch(split, /round\(total\*raw_commercial\/raw_total\)/);
});

test('migration confines legacy changes to approved Hybered branches and protects the legacy type-change path', () => {
  const update = plan.patches.find(row => row.signature.includes('update_agreement_contract')).changes.map(row => row.after).join('\n');
  assert.ok(update.includes("elsif flow.contract->>'template'='hybered' then"));
  assert.ok(update.includes("p_template is not distinct from flow.contract->>'template'"));
  assert.ok(update.includes("flow.contract#>'{agreement2027,paymentSchedule}' is not distinct from public.hybered_payment_stages(total,p_template)"));
  const advance = plan.patches.find(row => row.signature.includes('advance_sales_flow')).changes.map(row => row.after).join('\n');
  assert.ok(advance.includes("if f.contract->>'template'='hybered' then"));
  assert.ok(advance.includes('Use the agreement details update to change a Hybered contract type.'));
  for (const name of ['skylight_removal_contract_valid', 'contract_scope_addition_valid']) {
    const changes = plan.patches.find(row => row.signature.includes(name)).changes.map(row => row.after).join('\n');
    assert.ok(changes.includes('public.hybered_payment_schedules(quote)'));
    assert.ok(changes.includes("elsif agreement ? 'paymentSchedules' then"));
  }
  assert.doesNotMatch(plan.source, /^\s*(?:alter\s+table|drop\s|update\s+public\.|delete\s+from|insert\s+into)/im);
});

test('pure parity fixtures cover near-maximum fractional ties, tiny amounts and whitespace aliases', () => {
  const { hyberedPaymentSchedules } = typeScriptModules()('lib/contracts/hybered');
  const fixtures = hyberedParityQuotes();
  assert.equal(fixtures.length, 21);
  for (const quote of fixtures) {
    const groups = hyberedPaymentSchedules(quote);
    assert.equal(groups.reduce((sum, group) => sum + group.subtotal, 0), quote.total);
    for (const group of groups) assert.equal(group.stages.reduce((sum, stage) => sum + stage.amount, 0), group.subtotal);
  }
  assert.equal(hyberedPaymentSchedules(fixtures[6])[1].subtotal, 1901519842667543);
});

test('migration ledger and routine metadata cannot be replaced by a superficially matching deployment', () => {
  assert.equal(hyberedLedgerState(undefined, plan), false);
  assert.equal(hyberedLedgerState({ name: plan.name, statements: [plan.body] }, plan), true);
  assert.throws(() => hyberedLedgerState({ name: plan.name, statements: [plan.body + '\n'] }, plan));
  assert.throws(() => verifyHyberedFunctions([], [], plan));
  const runner = readFileSync(new URL('../scripts/apply-hybered-contract-payments-migration.mjs', import.meta.url), 'utf8');
  assert.ok(runner.includes("same(saved.metadata_md5, previous.metadata_md5"));
  assert.ok(runner.includes('if (!options.apply) throw rollback'));
  assert.ok(runner.includes('throw fixtureRollback'));
  assert.ok(runner.includes('cross-language-parity'));
  assert.doesNotMatch(runner, /process\.env\.[A-Za-z_]+\s*=|\.delete\(|delete from/i);
});

test('rolled-back SQL fixtures cover native generation, detail edits, type transitions, signed guards and both revision paths', () => {
  for (const marker of ['hybered_rpc_fixtures', 'hybered_small_residential_followup', 'hybered_revision_fixtures',
    'The legacy type-change path retained Hybered split payments', 'A signed Hybered contract was changed',
    'public.contract_scope_addition_valid', 'public.skylight_removal_contract_valid', '1901519842667543']) {
    assert.ok(plan.fixtureBody.includes(marker), marker);
  }
  assert.doesNotMatch(plan.fixtureBody, /^\s*(?:commit|rollback)\s*;/im);
});
