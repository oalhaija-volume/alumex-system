import assert from 'node:assert/strict';
import test from 'node:test';
import { establishRoutingServiceContext, routingSetupArguments, validateRoutingManifest, verifyRoutingEffects } from '../scripts/configure-skylight-engineer-routing.mjs';

const engineerId = '11111111-1111-4111-8111-111111111111';
const actorId = '22222222-2222-4222-8222-222222222222';
const projectId = '33333333-3333-4333-8333-333333333333';
const openingId = '44444444-4444-4444-8444-444444444444';
const otherProject = '55555555-5555-4555-8555-555555555555';
const manifest = { engineerId, actorId, scope: 'all', expectedUpdatedAt: null };

function fixture() {
  const before = {
    records: ['quotations, contracts, profiles and all other saved rows'], schema: ['functions unchanged'], ledger: ['migration ledger unchanged'],
    projects: [{ id: projectId, project_engineer_id: null, digest: 'project-before', protected_digest: 'protected-project' },
      { id: otherProject, project_engineer_id: actorId, digest: 'explicit-assignment', protected_digest: 'protected-other' }],
    jobs: [{ id: 'job', project_id: projectId, opening_id: openingId, assigned_to: null, status: 'pending', revision: 0, request_cycle: 1,
      source_workflow_revision: 3, requested_by: actorId, digest: 'job-before', protected_digest: 'private-design-and-price', opening_digest: 'opening', uncalculated: true }],
    notices: [], audit: [], routes: [],
    eligible: [{ project_id: projectId, opening_id: openingId, workflow_revision: 4, prepared_by: actorId, opening_digest: 'opening' }],
  };
  const after = structuredClone(before);
  after.projects[0] = { ...after.projects[0], project_engineer_id: engineerId, digest: 'project-after' };
  after.jobs[0] = { ...after.jobs[0], assigned_to: engineerId, revision: 1, request_cycle: 2, source_workflow_revision: 4, digest: 'job-after' };
  after.notices.push({ id: 'notice', recipient_id: engineerId, entity_type: 'skylight_calculation', entity_id: 'job', event_type: 'skylight_calculation_requested', notification_kind: 'action_required',
    deduplication_key: 'skylight:job:2:requested', link_path: `/skylight?projectId=${projectId}&openingId=${openingId}`, opening_id: openingId, digest: 'notice' });
  after.audit.push({ source: 'audit_events', id: 'audit', actor_id: actorId, entity_type: 'project', entity_id: projectId, digest: 'audit' });
  after.routes.push({ scope_key: 'all', engineer_id: engineerId, updated_by: actorId, updated_at: '2026-12-07', digest: 'routing' });
  after.eligible = [];
  return { before, after, result: { assignedProjects: 1 } };
}

test('routing application requires a reviewed manifest, pinned SHA and unambiguous options', () => {
  assert.throws(() => routingSetupArguments([]), /manifest/);
  assert.throws(() => routingSetupArguments(['--manifest=artifacts/routing.json', '--apply']), /SHA/);
  const sha = 'a'.repeat(64);
  assert.deepEqual(routingSetupArguments(['--manifest=artifacts/routing.json', '--apply', `--sha=${sha}`]), { apply: true, inspect: false, manifest: 'artifacts/routing.json', sha });
  assert.throws(() => routingSetupArguments(['--manifest=artifacts/a.json', '--manifest=artifacts/b.json']), /Duplicate/);
  assert.throws(() => routingSetupArguments(['--manifest=artifacts/a.json', '--inspect', '--apply', `--sha=${sha}`]), /Inspection/);
});

test('routing manifests contain only approved identity, scope and concurrency fields', () => {
  assert.deepEqual(validateRoutingManifest(manifest), manifest);
  for (const patch of [{ engineerId: 'bad' }, { actorId: engineerId }, { scope: 'Governorates' }, { expectedUpdatedAt: 'bad' }, { password: 'must-never-be-in-a-manifest' }]) {
    assert.throws(() => validateRoutingManifest({ ...manifest, ...patch }));
  }
  const missing = { ...manifest };
  delete missing.expectedUpdatedAt;
  assert.throws(() => validateRoutingManifest(missing), /only/);
});

test('approved routing changes only the unassigned project and request assignment while preserving business records', () => {
  const x = fixture();
  const report = verifyRoutingEffects(x.before, x.after, manifest, x.result);
  assert.equal(report.assignedProjects, 1);
  assert.equal(report.assignedJobs, 1);
  assert.equal(report.newNotifications, 1);
  assert.equal(report.quotationsContractsAndSavedBusinessUnchanged, true);
  assert.equal(x.before.projects[0].project_engineer_id, null);
});

test('guard rejects changed contracts, overwritten assignments, altered designs and incorrect notifications', () => {
  for (const corrupt of [
    x => { x.after.records = ['contract changed']; },
    x => { x.after.projects[1].project_engineer_id = engineerId; x.after.projects[1].digest = 'overwritten'; },
    x => { x.after.projects[0].protected_digest = 'unrelated-project-field-changed'; },
    x => { x.after.jobs[0].protected_digest = 'price-or-design-changed'; },
    x => { x.after.jobs[0].assigned_to = actorId; },
    x => { x.after.jobs[0].revision = 5; },
    x => { x.after.notices[0].recipient_id = actorId; },
    x => { x.after.notices[0].link_path = '/quotation/unrelated'; },
    x => { x.after.audit[0].entity_id = otherProject; },
    x => { x.after.notices = []; },
    x => { x.result.assignedProjects = 7; },
  ]) {
    const x = fixture(); corrupt(x);
    assert.throws(() => verifyRoutingEffects(x.before, x.after, manifest, x.result));
  }
});

test('existing notifications and audit cannot be edited or removed by assignment setup', () => {
  for (const key of ['notices', 'audit']) {
    const x = fixture();
    const prior = { id: 'saved', source: 'audit_events', digest: 'saved-row' };
    x.before[key].push(prior); x.after[key].push({ ...prior, digest: 'changed-row' });
    assert.throws(() => verifyRoutingEffects(x.before, x.after, manifest, x.result), /existing/);
  }
});

test('direct maintenance establishes only transaction-local service context and verifies Supabase readback', async () => {
  const before = JSON.stringify(process.env), statements = [];
  const tx = async (strings, ...values) => {
    const source = strings.join('?'); statements.push({ source, values });
    return source.includes('auth.role()') ? [{ role: 'service_role', claim_role: 'service_role' }] : [];
  };
  await establishRoutingServiceContext(tx);
  assert.match(statements[0].source, /set_config\('request.jwt.claims',\?,true\)/);
  assert.match(statements[0].source, /set_config\('request.jwt.claim.role','service_role',true\)/);
  assert.deepEqual(JSON.parse(statements[0].values[0]), { role: 'service_role' });
  assert.equal(JSON.stringify(process.env), before);
  await assert.rejects(establishRoutingServiceContext(async strings => strings.join('').includes('auth.role()') ? [{ role: null, claim_role: 'service_role' }] : []), /could not be verified/);
});
