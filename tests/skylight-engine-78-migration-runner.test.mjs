import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fingerprint } from '../scripts/revise-contract-opening-schedules.mjs';
import { skylightEngineerArguments, verifySkylightEngineerLedger } from '../scripts/apply-skylight-engineer-calculations-migration.mjs';
import {
  skylightEngine78Plan, skylightEngine78Definitions, expectedSkylightEngine78Functions,
  verifySkylightEngine78ProtectedState, runSkylightEngine78Migration,
} from '../scripts/apply-skylight-engine-78-migration.mjs';

const md5 = value => createHash('md5').update(value).digest('hex');
function originalFunctions() {
  const engineer = readFileSync(new URL('../supabase/migrations/20261207010000_skylight_engineer_calculations.sql', import.meta.url), 'utf8');
  const standalone = readFileSync(new URL('../supabase/migrations/20261208010000_standalone_skylight_quotations.sql', import.meta.url), 'utf8');
  return {
    save_skylight_calculation: engineer.match(/create function public\.save_skylight_calculation\([\s\S]*?as \$\$([\s\S]*?)\$\$;/)[1],
    complete_skylight_calculation: standalone.match(/CREATE OR REPLACE FUNCTION public\.complete_skylight_calculation\([\s\S]*?AS \$function\$([\s\S]*?)\$function\$;/)[1],
  };
}
function fixture() {
  const plan = skylightEngine78Plan(), original = originalFunctions();
  const before = plan.definitions.map(row => ({ signature: row.signature, proname: row.proname,
    prosrc: original[row.proname], body_md5: md5(original[row.proname]), metadata_md5: fingerprint({ signature: row.signature }),
    prosecdef: true, proconfig: ['search_path=public'], grants: '{postgres=X/postgres,service_role=X/postgres}',
  })).sort((a, b) => a.signature.localeCompare(b.signature));
  return { plan, before, after: expectedSkylightEngine78Functions(before, plan) };
}

test('engine 78 planning reads no credentials, changes no environment and pins only two current routines', () => {
  const environment = fingerprint(process.env), plan = skylightEngine78Plan();
  assert.equal(plan.version, '20261212010000');
  assert.equal(plan.name, 'skylight_engine_78');
  assert.match(plan.sha256, /^[a-f0-9]{64}$/);
  assert.deepEqual(plan, skylightEngine78Plan());
  assert.deepEqual(plan.definitions.map(row => row.proname).sort(), ['complete_skylight_calculation', 'save_skylight_calculation']);
  assert.doesNotMatch(plan.body, /^\s*(begin|commit|rollback)\s*;/im);
  assert.doesNotMatch(plan.body, /^(?:alter table|create table|drop |grant |revoke |update public\.|delete from public\.|insert into public\.)/im);
  assert.equal(fingerprint(process.env), environment);
});

test('permanent engine migration requires an exact reviewed SHA and ambiguous options fail before configuration access', async () => {
  const plan = skylightEngine78Plan();
  assert.deepEqual(skylightEngineerArguments([]), { apply: false, inspect: false });
  assert.deepEqual(skylightEngineerArguments(['--inspect']), { apply: false, inspect: true });
  assert.deepEqual(skylightEngineerArguments(['--apply', `--sha=${plan.sha256}`]), { apply: true, inspect: false, sha: plan.sha256 });
  for (const args of [['--apply'], ['--force'], ['--apply', '--inspect', `--sha=${plan.sha256}`], ['--sha=bad']]) {
    await assert.rejects(runSkylightEngine78Migration(args));
  }
  await assert.rejects(runSkylightEngine78Migration([`--sha=${'0'.repeat(64)}`]), /reviewed migration SHA/);
  assert.equal(verifySkylightEngineerLedger(undefined, plan), false);
  assert.equal(verifySkylightEngineerLedger({ name: plan.name, statements: [plan.body] }, plan), true);
  assert.throws(() => verifySkylightEngineerLedger({ name: plan.name, statements: [plan.body + '\nselect 1;'] }, plan), /differs/);
});

test('draft saving accepts both string versions and records the actual version in the draft and history', () => {
  const { before, after } = fixture();
  const original = before.find(row => row.proname === 'save_skylight_calculation').prosrc;
  const updated = after.find(row => row.proname === 'save_skylight_calculation').prosrc;
  const expected = original
    .replace("or p_snapshot->>'engineVersion' is distinct from '53' then",
      "or jsonb_typeof(p_snapshot->'engineVersion') is distinct from 'string'\n    or coalesce(p_snapshot->>'engineVersion','') not in ('53','78') then")
    .replace("engine_version='53',revision=revision+1", "engine_version=p_snapshot->>'engineVersion',revision=revision+1")
    .replace("'draft',p_snapshot,'53',p_actor", "'draft',p_snapshot,p_snapshot->>'engineVersion',p_actor");
  assert.equal(updated, expected, 'Draft support must change only the reviewed version validation and two version storage values');
  assert.match(updated, /jsonb_typeof\(p_snapshot->'engineVersion'\) is distinct from 'string'/);
  assert.match(updated, /coalesce\(p_snapshot->>'engineVersion',''\) not in \('53','78'\)/);
  assert.doesNotMatch(updated, /engine_version='53'|'draft',p_snapshot,'53'/);
  assert.match(updated, /pg_column_size\(p_snapshot\)>2000000/);
});

test('completion adds engine 78 while retaining exact standalone pricing, authorization, audit and document behavior', () => {
  const { before, after } = fixture();
  const original = before.find(row => row.proname === 'complete_skylight_calculation').prosrc;
  const updated = after.find(row => row.proname === 'complete_skylight_calculation').prosrc;
  assert.equal(updated, original.replace(
    "or p_engine_version is distinct from '53' or p_snapshot->>'engineVersion' is distinct from p_engine_version",
    "or coalesce(p_engine_version,'') not in ('53','78')\n    or jsonb_typeof(p_snapshot->'engineVersion') is distinct from 'string'\n    or p_snapshot->>'engineVersion' is distinct from p_engine_version"),
  'The complete standalone function must remain byte-for-byte the same outside the engine-version guard');
  for (const name of ['save_skylight_calculation', 'complete_skylight_calculation']) {
    const body = after.find(row => row.proname === name).prosrc;
    assert.match(body, /perform public\.set_audit_actor\(p_actor\)/);
    assert.match(body, /perform public\.require_skylight_calculation_write\(p_project,p_actor\)/);
    assert.match(body, /perform public\.require_pending_skylight\(p_project,p_opening,p_workflow_revision\)/);
    assert.match(body, /job\.revision is distinct from p_calculation_revision/);
    assert.match(body, /job\.opening_snapshot is distinct from/);
  }
  assert.match(updated, /p_snapshot->>'engineVersion' is distinct from p_engine_version/);
  assert.match(updated, /p_selling_price_iqd<>trunc\(p_selling_price_iqd\)/);
  assert.match(updated, /p_selling_price_iqd>9007199254740991/);
  assert.match(updated, /line_total:=p_selling_price_iqd\*quantity/);
  assert.match(updated, /source_workflow_revision=flow\.revision,/);
  assert.match(updated, /'independent_quotation',true/);
  assert.doesNotMatch(updated, /update public\.(?:sales_workflows|projects|project_finance|contracts)|delete from/i);
});

test('function upgrades preserve ownership metadata and ACL, reject source drift, and are idempotent', () => {
  const { plan, before, after } = fixture();
  assert.deepEqual(expectedSkylightEngine78Functions(after, plan), after);
  for (const row of after) {
    const original = before.find(value => value.signature === row.signature);
    const { prosrc: oldSource, body_md5: oldHash, ...oldMetadata } = original;
    const { prosrc: newSource, body_md5: newHash, ...newMetadata } = row;
    assert.notEqual(oldSource, newSource);
    assert.notEqual(oldHash, newHash);
    assert.deepEqual(newMetadata, oldMetadata, 'Function owner, grants, SECURITY DEFINER and search_path must remain unchanged');
  }
  const altered = structuredClone(before);
  altered[0].prosrc += '\nperform unexpected_side_effect();';
  altered[0].body_md5 = md5(altered[0].prosrc);
  assert.throws(() => expectedSkylightEngine78Functions(altered, plan), /reviewed baseline/);
  const forgedHash = structuredClone(before); forgedHash[0].prosrc += '\n';
  assert.throws(() => expectedSkylightEngine78Functions(forgedHash, plan), /reviewed baseline/);
  assert.throws(() => expectedSkylightEngine78Functions(before.slice(0, 1), plan), /routine set/);
  assert.throws(() => expectedSkylightEngine78Functions([before[0], before[0]], plan), /routine set/);
});

test('definition markers and both previous/current body digests cannot be silently widened or tampered with', () => {
  const plan = skylightEngine78Plan();
  for (const source of [
    plan.source.replace('public.save_skylight_calculation(uuid,uuid,integer,integer,jsonb,uuid)', 'public.unrelated_routine(uuid)'),
    plan.source.replace('467e881d33de4fb107389fbbe611f2f0', '0'.repeat(32)).replace('467e881d33de4fb107389fbbe611f2f0', '0'.repeat(32)),
    plan.source.replace("not in ('53','78')", "not in ('53','78','unknown')").replace("not in ('53','78')", "not in ('53','78','unknown')"),
    plan.source.replace('65276e5ca7f86acd55509681b6564807', '0'.repeat(32)).replace('65276e5ca7f86acd55509681b6564807', '0'.repeat(32)),
    plan.source.replace('-- end-engine-definition', '-- missing-end-marker'),
  ]) assert.throws(() => skylightEngine78Definitions(source));
});

test('protected-state verification rejects any business, schema, unrelated routine or prior ledger changes', () => {
  const before = Object.fromEntries(['records', 'functions', 'schema', 'ledger'].map(key => [key, fingerprint({ key, unchanged: true })]));
  assert.equal(verifySkylightEngine78ProtectedState(before, structuredClone(before)), true);
  for (const key of Object.keys(before)) {
    const after = { ...before, [key]: fingerprint({ altered: true }) };
    assert.throws(() => verifySkylightEngine78ProtectedState(before, after), /changed outside/);
    const missing = { ...before }; delete missing[key];
    assert.throws(() => verifySkylightEngine78ProtectedState(missing, missing), /fingerprint is missing/);
  }
});
