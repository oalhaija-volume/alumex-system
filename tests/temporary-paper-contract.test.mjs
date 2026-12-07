import assert from 'node:assert/strict';
import test from 'node:test';
import { typeScriptModules } from './helpers/load-typescript-module.mjs';

const load = typeScriptModules();
const { canUseTemporaryPaperContract } = load('lib/contracts/paperWorkflow');
const { quotationRoles } = load('lib/auth/permissions');
const projectId = '11111111-1111-4111-8111-111111111111';
const actorId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

test('the temporary paper exception belongs only to the exact Indoor Sales role', () => {
 assert.equal(canUseTemporaryPaperContract('Indoor Sales'), true);
 for (const role of [null, undefined, '', 'Admin', 'Sales Manager', 'Sales Director', 'Company Owner', 'CEO', 'Outdoor Sales',
  'Branch Manager', 'Operations Manager', 'Project Manager', 'Project Engineer', 'Accountant', 'Finance Manager', 'CFO',
  'Finance', 'Finance / Accountant', 'HR', 'indoor sales', 'Indoor sales', 'Indoor Sales ', ' Indoor Sales', 'Indoor Sales,Admin']) {
  assert.equal(canUseTemporaryPaperContract(role), false, String(role));
 }
});

function pageFixture(role) {
 const calls = [];
 const jsx = (type, props) => ({ type, props });
 const loaded = typeScriptModules({
  'react/jsx-runtime': { jsx, jsxs: jsx },
  'next/navigation': { redirect: path => { throw new Error(`REDIRECT:${path}`); } },
  '@/components/intake/RegistrationShell': { RegistrationShell: 'RegistrationShell' },
  '@/components/workflow/ContractWorkspace': { ContractWorkspace: 'ContractWorkspace' },
  '@/lib/auth/adminServer': { requireRole: async allowed => {
   calls.push([...allowed]);
   return allowed.includes(role) ? { ok: true, role, user: { id: actorId }, profile: { branch: 'Karkh' } } : { ok: false, status: 403, error: 'Access denied.' };
  } },
 })('app/contract/[projectId]/page');
 return { calls, render: () => loaded.default({ params: Promise.resolve({ projectId }) }) };
}

test('the server contract page derives paper signing from the authenticated role', async () => {
 for (const role of quotationRoles) {
  const fixture = pageFixture(role), rendered = await fixture.render();
  assert.equal(rendered.type, 'RegistrationShell');
  assert.equal(rendered.props.role, role);
  assert.equal(rendered.props.children.type, 'ContractWorkspace');
  assert.equal(rendered.props.children.props.projectId, projectId);
  assert.equal(rendered.props.children.props.allowPaperSigning, role === 'Indoor Sales', role);
  assert.deepEqual(fixture.calls, [[...quotationRoles]], 'The exception must not widen page roles');
 }
 for (const role of ['Accountant', 'Finance Manager', 'Operations Manager', 'Branch Manager', 'Outdoor Sales', null]) {
  await assert.rejects(pageFixture(role).render(), /REDIRECT:\/unauthorized/);
 }
});

function projectFixture({ branch = 'Karkh', shared = false } = {}) {
 const reads = [], calls = [];
 const project = { id: projectId, branch, archived_at: null, governorate: null, governorate_office: null, created_by: actorId };
 const admin = { from(table) {
  reads.push(table);
  assert.equal(table, 'projects');
  return { select() { return this; }, eq(key, value) { assert.equal(key, 'id'); assert.equal(value, projectId); return this; }, async maybeSingle() { return { data: project, error: null }; } };
 } };
 const loaded = typeScriptModules({
  'next/server': { NextResponse: { json: (body, options) => Response.json(body, options) } },
  '@/lib/auth/adminServer': { requireRole: async allowed => {
   assert.ok(allowed.includes('Indoor Sales'));
   return { ok: true, role: 'Indoor Sales', user: { id: actorId }, profile: { branch: 'Karkh' } };
  } },
  '@/lib/supabase/admin': { createAdminClient: () => admin },
  '@/lib/supabase/config': { hasSupabaseServiceRoleKey: () => true },
  '@/lib/quotations/sharedAccess': { hasSharedQuotationPriceAccess: async (_admin, requestedProject, requestedActor) => {
   calls.push([requestedProject, requestedActor]); return { allowed: shared, error: null };
  } },
 })('lib/workflow/access');
 return { reads, calls, access: () => loaded.salesProject(projectId, 'commercial', true) };
}

test('paper capability leaves full project branch authorization and limited shared quotation access intact', async () => {
 assert.equal(canUseTemporaryPaperContract('Indoor Sales'), true);
 const own = projectFixture(); const ownAccess = await own.access();
 assert.equal(ownAccess.quotationAccess, 'full'); assert.equal(ownAccess.response, undefined); assert.deepEqual(own.calls, []);
 const foreign = projectFixture({ branch: 'Rasafa' }); const denied = await foreign.access();
 assert.equal(denied.response.status, 404); assert.deepEqual(foreign.reads, ['projects']);
 const shared = projectFixture({ branch: 'Rasafa', shared: true }); const priceOnly = await shared.access();
 assert.equal(priceOnly.quotationAccess, 'prices'); assert.equal(priceOnly.response, undefined);
 assert.deepEqual(shared.calls, [[projectId, actorId]], 'A paper-enabled role still needs an explicit shared quotation grant');
});
