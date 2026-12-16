import assert from 'node:assert/strict';
import test from 'node:test';
import { typeScriptModules } from './helpers/load-typescript-module.mjs';

const actorId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const projectId = '11111111-1111-4111-8111-111111111111';
const foreignId = '22222222-2222-4222-8222-222222222222';
const completedAt = '2026-12-16T14:00:00Z';
const valid = { action: 'complete', projectId, revision: 4, confirmed: true };
const saved = { project_id: projectId, contract_number: 'CT-OPERATIONS-0001', completed_by: actorId,
  completed_at: completedAt, source_workflow_revision: 4, workflow_revision: 5 };

function fixture({ role = 'Operations Manager', project = { branch: 'Karkh', governorate: null, governorate_office: null },
  projectError = null, rpcError = null, rpcThrows = false, result = saved, rejectReplay = false } = {}) {
  const reads = [], calls = [];
  const admin = { from(table) {
    assert.equal(table, 'projects');
    return { select(columns) { assert.equal(columns, 'branch,governorate,governorate_office'); return this; },
      eq(column, value) { assert.equal(column, 'id'); assert.equal(value, projectId); return this; },
      is(column, value) { assert.equal(column, 'archived_at'); assert.equal(value, null); return this; },
      async maybeSingle() { reads.push(table); return { data: project, error: projectError }; } };
  }, async rpc(name, args) {
    calls.push({ name, args }); assert.equal(name, 'complete_operations_project');
    if (rpcThrows) throw Error('PRIVATE_TRANSPORT_ERROR');
    const error = rejectReplay && calls.length > 1 ? { code: '40001', message: 'PRIVATE_REPLAY_ERROR' } : rpcError;
    return { data: error ? null : result, error };
  } };
  const load = typeScriptModules({
    'next/server': { NextResponse: { json: (body, options) => Response.json(body, options) } },
    '@/lib/auth/adminServer': { requireRole: async roles => roles.includes(role)
      ? { ok: true, role, user: { id: actorId }, profile: { branch: 'Karkh' } }
      : { ok: false, status: 403, error: 'Access denied.' } },
    '@/lib/supabase/admin': { createAdminClient: actor => { assert.equal(actor, actorId); return admin; } },
  });
  const route = load('app/api/operations/route');
  return { reads, calls, patch: (body = valid) => route.PATCH(new Request('http://localhost:3003/api/operations', {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })) };
}

for (const role of ['Admin', 'CEO', 'Company Owner', 'Operations Manager']) test(`${role} sends completed work to Finance with only the authenticated actor`, async () => {
  const x = fixture({ role, result: { ...saved, amount: 123456789, balance: 987654321, quotation: 'PRIVATE_QUOTATION' } });
  const response = await x.patch();
  assert.equal(response.status, 200); assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(await response.json(), { ok: true, completion: { projectId, completedBy: actorId, completedAt, revision: 5 } });
  assert.deepEqual(x.calls, [{ name: 'complete_operations_project', args: { p_project: projectId, p_revision: 4, p_actor: actorId } }]);
});

for (const role of ['Sales Director', 'Project Manager', 'Branch Manager', 'CFO', 'Accountant', 'Finance Manager', 'Indoor Sales', 'Outdoor Sales']) test(`${role} cannot mark Operations work completed`, async () => {
  const x = fixture({ role }), response = await x.patch();
  assert.equal(response.status, 403); assert.deepEqual(x.reads, []); assert.deepEqual(x.calls, []);
});

for (const body of [null, [], {}, { ...valid, action: 'close' }, { ...valid, projectId: 'invalid' },
  { ...valid, revision: 0 }, { ...valid, revision: '4' }, { ...valid, revision: 1.5 }, { ...valid, revision: 2147483647 },
  { ...valid, confirmed: false }, { ...valid, actor: foreignId }, { ...valid, amount: 100 }, { ...valid, status: 'Closed' }]) test(`malformed completion is rejected before project access: ${JSON.stringify(body)?.slice(0, 80)}`, async () => {
  const x = fixture(), response = await x.patch(body);
  assert.equal(response.status, 400); assert.deepEqual(x.reads, []); assert.deepEqual(x.calls, []);
});

for (const project of [null, { branch: 'Rasafa', governorate: null, governorate_office: null }, { branch: 'Najaf', governorate: 'Najaf', governorate_office: 'Najaf' }]) test('unknown, archived or foreign-branch projects are denied before completion', async () => {
  const x = fixture({ project }), response = await x.patch();
  assert.equal(response.status, 404); assert.deepEqual(x.calls, []);
});

for (const [code, status] of [['42P01', 503], ['PGRST205', 503], ['42501', 500]]) test(`project lookup failure ${code} cannot complete work`, async () => {
  const x = fixture({ projectError: { code, message: 'PRIVATE_DATABASE_ERROR' } }), response = await x.patch();
  assert.equal(response.status, status); assert.doesNotMatch(JSON.stringify(await response.json()), /PRIVATE_/); assert.deepEqual(x.calls, []);
});

for (const [code, status] of [['42P01', 503], ['42883', 503], ['PGRST202', 503], ['PGRST205', 503],
  ['40001', 409], ['23505', 409], ['42501', 403], ['P0002', 404], ['22023', 400], ['23514', 400], ['XX000', 500]]) test(`completion failure ${code} is sanitized and mapped to ${status}`, async () => {
  const x = fixture({ rpcError: { code, message: 'PRIVATE_DATABASE_ERROR' } }), response = await x.patch();
  assert.equal(response.status, status); assert.doesNotMatch(JSON.stringify(await response.json()), /PRIVATE_/);
});

for (const options of [{ rpcThrows: true }, { result: null }, { result: { ...saved, project_id: foreignId } },
  { result: { ...saved, completed_by: foreignId } }, { result: { ...saved, completed_at: 'invalid' } },
  { result: { ...saved, source_workflow_revision: 5 } }, { result: { ...saved, workflow_revision: 8 } },
  { result: { ...saved, contract_number: '' } }]) test('ambiguous or malformed completion requires checking saved Operations state', async () => {
  const x = fixture(options), response = await x.patch();
  assert.equal(response.status, 500); assert.match((await response.json()).error, /Refresh Operations/);
});

test('replaying a saved completion returns a conflict without fabricating another transfer', async () => {
  const x = fixture({ rejectReplay: true });
  assert.equal((await x.patch()).status, 200);
  const response = await x.patch(); assert.equal(response.status, 409);
  assert.match((await response.json()).error, /already completed/);
  assert.deepEqual(x.calls[0], x.calls[1]);
});
