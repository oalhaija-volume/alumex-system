import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { tbdSkylightContractPlan, tbdContractRewrites, expectedTbdContractChanges } from '../scripts/apply-tbd-skylight-contract-migration.mjs';
import { skylightEngineerArguments, verifySkylightEngineerLedger } from '../scripts/apply-skylight-engineer-calculations-migration.mjs';

test('TBD contract migration planning and pinned application do not read credentials or change the environment', () => {
  const environment = JSON.stringify(process.env), plan = tbdSkylightContractPlan();
  assert.equal(plan.version, '20261207030000');
  assert.equal(plan.name, 'tbd_skylight_contract_drafts');
  assert.match(plan.sha256, /^[a-f0-9]{64}$/);
  assert.equal(tbdContractRewrites(plan.source).length, 8);
  assert.equal(JSON.stringify(process.env), environment);
  assert.throws(() => skylightEngineerArguments(['--apply']), /reviewed/);
  assert.deepEqual(skylightEngineerArguments(['--apply', `--sha=${plan.sha256}`]), { apply: true, inspect: false, sha: plan.sha256 });
  assert.equal(verifySkylightEngineerLedger({ name: plan.name, statements: [plan.body] }, plan), true);
  assert.throws(() => verifySkylightEngineerLedger({ name: plan.name, statements: [plan.body + '\nselect 1;'] }, plan), /differs/);
});

function installedFixture() {
  const plan = tbdSkylightContractPlan(), patches = tbdContractRewrites(plan.source);
  const metadata = { prosecdef: true, proconfig: ['search_path=public'], grants: '{postgres=X/postgres,service_role=X/postgres}' };
  const originalEngineer = readFileSync(new URL('../supabase/migrations/20261207010000_skylight_engineer_calculations.sql', import.meta.url), 'utf8');
  const before = [...new Set(patches.map(patch => patch.routine))].map(proname => ({ ...metadata, proname,
    definition: 'existing branch/role/revision/signature guards\n' + (originalEngineer.match(new RegExp(`create function public\\.${proname}\\([\\s\\S]*?\\$\\$;`))?.[0]
      ?? patches.filter(patch => patch.routine === proname).map(patch => patch.previous).join('\n')) + '\nexisting audit/history/totals behavior',
  }));
  return { plan, before, after: expectedTbdContractChanges(before, plan.source), metadata };
}

test('contract creation keeps authoritative pending-price validation and signing requires final pricing', () => {
  const { after } = installedFixture(), advance = after.find(row => row.proname === 'advance_sales_flow').definition;
  assert.doesNotMatch(advance, /Enter all skylight prices before generating/);
  assert.match(advance, /perform public\.quotation_has_pending_skylights\(f\.quotation\)/);
  assert.match(advance, /quotation_has_pending_skylights\(f\.contract->'quotation'\)/);
  assert.match(advance, /Complete all TBD skylight prices before signing/);
  assert.match(after.find(row => row.proname === 'sign_contract_document_revision').definition,
    /quotation_has_pending_skylights\(saved\.contract->'quotation'\)/);
});

test('draft contracts retain pending calculation requests and allow active assigned engineer routing', () => {
  const { after } = installedFixture();
  for (const name of ['sync_pending_skylight_requests', 'require_pending_skylight', 'apply_skylight_engineer_routing', 'require_project_employee_branch']) {
    const definition = after.find(row => row.proname === name).definition;
    assert.match(definition, /'quotation','approved','contract'/);
    assert.match(definition, /flow\.signed_at/);
    assert.match(definition, /flow\.evidence/);
    assert.match(definition, /flow\.accepted_at/);
    assert.match(definition, /flow\.accepted_by/);
  }
  const assignment = after.find(row => row.proname === 'require_project_employee_branch').definition;
  assert.match(assignment, /current_row->>'archived_at' is null/);
  assert.match(assignment, /'contract_signed','transferred_to_operations'/);
});

test('completion clears the unsigned contract and supersedes only unsigned copies of its exact obsolete quotation', () => {
  const { after } = installedFixture(), completion = after.find(row => row.proname === 'complete_skylight_calculation').definition;
  assert.match(completion, /stage='quotation',\s*contract=null,approved_by=null,approved_at=null/);
  assert.match(completion, /where project_id=p_project and flow\.contract is not null and source_workflow_revision<=flow\.revision/);
  assert.match(completion, /source_contract->'quotation' is not distinct from flow\.contract->'quotation'/);
  assert.match(completion, /status in \('pending_approval','approved'\) and superseded_at is null\s*and source_signed_at is null and signed_at is null and evidence is null/);
  assert.doesNotMatch(completion, /delete|status='signed'/i);
});

test('function metadata and unrelated guards remain unchanged and repeated rewrites are idempotent', () => {
  const { plan, before, after, metadata } = installedFixture();
  for (const row of after) {
    assert.deepEqual({ prosecdef: row.prosecdef, proconfig: row.proconfig, grants: row.grants }, metadata);
    assert.match(row.definition, /^existing branch\/role\/revision\/signature guards/);
    assert.match(row.definition, /existing audit\/history\/totals behavior$/);
  }
  assert.deepEqual(expectedTbdContractChanges(after, plan.source), after);
  const changed = structuredClone(before);
  changed[0].definition = 'unexpected production function';
  assert.throws(() => expectedTbdContractChanges(changed, plan.source), /differs/);
  assert.throws(() => tbdContractRewrites(plan.source.replace("('public.apply_skylight_engineer_routing(uuid)'", "('unexpected'")), /differs/);
});
