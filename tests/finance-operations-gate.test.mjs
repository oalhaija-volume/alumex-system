import assert from 'node:assert/strict';
import test from 'node:test';
import { typeScriptModules } from './helpers/load-typescript-module.mjs';

const projectId = '11111111-1111-4111-8111-111111111111';
function fixture({ role = 'Operations Manager', receipt = null, receiptError = null, exception = null, exceptionError = null, pending = null, pendingError = null, branch = 'Karkh', rpcError = null } = {}) {
  const reads = [], calls = [];
  const admin = { from(table) {
    assert.ok(['projects', 'finance_first_payments', 'finance_first_payment_exceptions', 'finance_payment_exception_requests'].includes(table));
    return { select() { return this; }, eq() { return this; }, is() { return this; }, async maybeSingle() {
      reads.push(table); return table === 'projects' ? { data: { branch, governorate: null, governorate_office: null }, error: null }
        : table === 'finance_payment_exception_requests' ? { data: pending, error: pendingError }
        : table === 'finance_first_payment_exceptions' ? { data: exception, error: exceptionError } : { data: receipt, error: receiptError };
    } };
  }, async rpc(name, args) { calls.push({ name, args }); return { data: { contract: { quotation: { total: 987654321 } } }, error: rpcError }; } };
  const load = typeScriptModules({
    'next/server': { NextResponse: { json: (body, options) => Response.json(body, options) } },
    '@/lib/auth/adminServer': { requireRole: async allowed => allowed.includes(role)
      ? { ok: true, role, user: { id: 'operator' }, profile: { branch: 'Karkh' } }
      : { ok: false, status: 403, error: 'Access denied.' } },
    '@/lib/supabase/admin': { createAdminClient: () => admin },
  });
  const route = load('app/api/operations/route');
  return { reads, calls, post: body => route.POST(new Request('http://localhost:3003/api/operations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? { projectId, revision: 4 }) })) };
}

for (const role of ['Admin', 'CEO', 'Company Owner', 'Operations Manager']) test(`${role} cannot bypass Finance through the old Operations accept endpoint`, async () => {
  const x = fixture({ role }); const response = await x.post();
  assert.equal(response.status, 409); assert.match((await response.json()).error, /Finance must confirm/);
  assert.deepEqual(x.calls, []); assert.deepEqual(x.reads, ['projects', 'finance_payment_exception_requests', 'finance_first_payments', 'finance_first_payment_exceptions']);
});

for (const role of ['Admin', 'CEO', 'Company Owner', 'Operations Manager']) test(`${role} cannot bypass a pending exception even when an old payment or release exists`, async () => {
  const x = fixture({ role, pending: { id: 'request' }, receipt: { project_id: projectId, amount: 100, confirmed_at: '2026-12-07T10:00:00Z' }, exception: { project_id: projectId } });
  const response = await x.post(); assert.equal(response.status, 409); assert.match((await response.json()).error, /exception|approv/i);
  assert.deepEqual(x.calls, []); assert.deepEqual(x.reads, ['projects', 'finance_payment_exception_requests']);
});

for (const code of ['42P01', 'PGRST205', '42501']) test(`pending exception lookup failure ${code} cannot authorize Operations`, async () => {
  const x = fixture({ pendingError: { code, message: 'PRIVATE_DATABASE_ERROR' }, receipt: { project_id: projectId, amount: 100, confirmed_at: '2026-12-07T10:00:00Z' } });
  const response = await x.post(); assert.equal(response.status, code === '42501' ? 500 : 503);
  assert.doesNotMatch(JSON.stringify(await response.json()), /PRIVATE_/); assert.deepEqual(x.calls, []);
});

test('an existing receipt is rechecked by the guarded workflow transaction without returning commercial values', async () => {
  const x = fixture({ receipt: { project_id: projectId, amount: 100, confirmed_at: '2026-12-07T10:00:00Z' } }); const response = await x.post();
  assert.equal(response.status, 200); assert.deepEqual(await response.json(), { ok: true });
  assert.deepEqual(x.calls, [{ name: 'advance_sales_flow', args: { p_project: projectId, p_action: 'accept', p_revision: 4, p_payload: {}, p_actor: 'operator' } }]);
});

test('an authorized unpaid exception is rechecked by the guarded workflow transaction', async () => {
 const x = fixture({ exception: { project_id: projectId, contract_number: 'CT-SAFE', recorded_at: '2026-12-16T10:00:00Z', note: 'PRIVATE_FINANCE_NOTE' } }); const response = await x.post();
 assert.equal(response.status, 200); assert.deepEqual(await response.json(), { ok: true });
 assert.deepEqual(x.calls, [{ name: 'advance_sales_flow', args: { p_project: projectId, p_action: 'accept', p_revision: 4, p_payload: {}, p_actor: 'operator' } }]);
});

test('an unavailable exception record cannot authorize Operations', async () => {
 const x = fixture({ exceptionError: { code: 'PGRST205', message: 'PRIVATE_DATABASE_ERROR' } }); const response = await x.post();
 assert.equal(response.status, 503); assert.deepEqual(x.calls, []); assert.doesNotMatch(JSON.stringify(await response.json()), /PRIVATE_/);
});

for (const exception of [{ project_id: projectId },
 { project_id: 'foreign', contract_number: 'CT-SAFE', recorded_at: '2026-12-16T10:00:00Z' },
 { project_id: projectId, contract_number: '', recorded_at: '2026-12-16T10:00:00Z' },
 { project_id: projectId, contract_number: 'CT-SAFE', recorded_at: 'invalid' }]) test('a malformed or foreign exception cannot authorize Operations', async () => {
 const x = fixture({ exception }), response = await x.post();
 assert.equal(response.status, 409); assert.deepEqual(x.calls, []);
});

test('a stale exception release is refused by the guarded workflow transaction', async () => {
 const x = fixture({ exception: { project_id: projectId, contract_number: 'OLD-CONTRACT', recorded_at: '2026-12-16T10:00:00Z' }, rpcError: { code: '40001', message: 'PRIVATE_DATABASE_ERROR' } });
 const response = await x.post(); assert.equal(response.status, 409);
 assert.doesNotMatch(JSON.stringify(await response.json()), /PRIVATE_/);
});

for (const code of ['42P01', 'PGRST205', '42501']) test(`receipt lookup failure ${code} cannot start Operations`, async () => {
  const x = fixture({ receiptError: { code, message: 'PRIVATE_DATABASE_ERROR' } }); const response = await x.post();
  assert.equal(response.status, code === '42501' ? 500 : 503); assert.doesNotMatch(JSON.stringify(await response.json()), /PRIVATE_/); assert.deepEqual(x.calls, []);
});

test('foreign branch projects are denied before any receipt lookup', async () => {
  const x = fixture({ branch: 'Rasafa', receipt: { project_id: projectId, amount: 100, confirmed_at: '2026-12-07T10:00:00Z' } }); assert.equal((await x.post()).status, 404);
  assert.deepEqual(x.reads, ['projects']); assert.deepEqual(x.calls, []);
});

for (const role of ['CFO', 'Accountant', 'Finance Manager', 'Finance / Accountant', 'Branch Manager', 'Indoor Sales']) test(`${role} cannot use the Operations endpoint directly`, async () => {
  const x = fixture({ role }); assert.equal((await x.post()).status, 403); assert.deepEqual(x.reads, []); assert.deepEqual(x.calls, []);
});

for (const amount of [0,-1,'NaN',null]) test(`invalid actual receipt ${amount} cannot authorize Operations`,async()=>{
 const x=fixture({receipt:{project_id:projectId,amount,confirmed_at:'2026-12-07T10:00:00Z'}});assert.equal((await x.post()).status,409);assert.deepEqual(x.calls,[]);
});
