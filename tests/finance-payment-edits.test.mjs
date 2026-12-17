import assert from 'node:assert/strict';
import test from 'node:test';
import { typeScriptModules } from './helpers/load-typescript-module.mjs';

const actorId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const recorderId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const projectId = '11111111-1111-4111-8111-111111111111';
const paymentId = '22222222-2222-4222-8222-222222222222';
const editId = '33333333-3333-4333-8333-333333333333';
const foreignId = '44444444-4444-4444-8444-444444444444';
const timestamp = '2026-12-17T10:00:00Z';
const valid = { projectId, paymentId, revision: 5, editRevision: 0, editId, amount: '23403000', note: 'Corrected actual receipt.', confirmed: true };
const saved = { id: paymentId, project_id: projectId, amount: '23403000', currency: 'IQD',
  confirmed_by: recorderId, confirmed_at: '2026-12-01T08:00:00Z', contract_number: 'CT-PAYMENT-EDIT',
  source_workflow_revision: 4, first_payment: true, note: valid.note, edit_revision: 1,
  edited_by: actorId, edited_at: timestamp, workflow_revision: 6 };

class FinanceLoadError extends Error {
  constructor(message, status = 500) { super(message); this.status = status; }
}

function fixture({ role = 'Accountant', contextError = null, ready = true, rpcError = null,
  rpcThrows = false, result = saved } = {}) {
  const calls = [], reads = [];
  const actor = { id: actorId, name: 'Finance editor', role, branch: 'Rasafa' };
  const roles = ['Admin', 'Finance Manager', 'Accountant', 'CFO', 'Finance / Accountant'];
  const admin = { async rpc(name, args) {
    calls.push({ name, args });
    assert.equal(name, 'edit_finance_project_payment');
    if (rpcThrows) throw Error('PRIVATE_TRANSPORT_ERROR');
    return { data: rpcError ? null : result, error: rpcError };
  } };
  function publicFinancePayment(row, names) {
    if (!row) throw Error('Invalid payment row.');
    return { id: row.id, projectId: row.project_id, amount: Number(row.amount), currency: row.currency,
      confirmedBy: row.confirmed_by, confirmedByName: names?.get(row.confirmed_by) ?? null,
      confirmedAt: row.confirmed_at, contractNumber: row.contract_number, revision: row.source_workflow_revision,
      note: row.note ?? null, firstPayment: row.first_payment, editRevision: row.edit_revision ?? 0,
      editedAt: row.edited_at ?? null, editedByName: names?.get(row.edited_by) ?? null };
  }
  const dependencies = {
    'next/server': { NextResponse: { json: (body, options) => Response.json(body, options) } },
    '@/lib/finance/server': {
      financeHeaders: { 'Cache-Control': 'private, no-store' },
      financeUuid: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
      FinanceLoadError,
      financeAccess: async () => roles.includes(role) ? { actor, admin }
        : { response: Response.json({ error: 'Access denied.' }, { status: 403 }) },
      financeProject: async (_admin, _actor, id) => {
        reads.push(id);
        if (contextError) throw new FinanceLoadError('PRIVATE_CONTEXT_ERROR', contextError);
        return { project_id: projectId, revision: 5, stage: 'operations', contract_number: 'CT-PAYMENT-EDIT', contract_currency: 'IQD' };
      },
      requireFinancePaymentEditsReady: async () => {
        if (!ready) throw new FinanceLoadError('Payment editing database update required.', 503);
      },
      publicFinancePayment,
      financeFailure: error => ({ status: ['40001', '23505'].includes(error.code) ? 409 : error.code === '42501' ? 403
        : error.code === 'P0002' ? 404 : ['22023', '23514', 'P0001'].includes(error.code) ? 400
          : ['42P01', '42883', 'PGRST202', 'PGRST205'].includes(error.code) ? 503 : 500,
      error: 'Payment correction could not be saved.' }),
    },
  };
  const route = typeScriptModules(dependencies)('app/api/finance/payments/route');
  return { calls, reads, patch: (body = valid) => route.PATCH(new Request('http://localhost:3003/api/finance/payments', {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })) };
}

for (const role of ['Admin', 'Finance Manager', 'Accountant', 'CFO', 'Finance / Accountant']) test(`${role} corrects a recorded receipt above contract value using the authenticated editor`, async () => {
  const x = fixture({ role, result: { ...saved, private_value: 'PRIVATE_RECEIPT_DATA' } });
  const response = await x.patch(), data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(data.payment.amount, 23403000); assert.equal(data.payment.editRevision, 1);
  assert.equal(data.payment.confirmedBy, recorderId, 'Correction must preserve the original receipt recorder.');
  assert.equal(data.payment.confirmedAt, saved.confirmed_at);
  assert.doesNotMatch(JSON.stringify(data), /PRIVATE_/);
  assert.deepEqual(x.calls, [{ name: 'edit_finance_project_payment', args: {
    p_project: projectId, p_revision: 5, p_payment: paymentId, p_edit_revision: 0,
    p_edit: editId, p_amount: '23403000', p_actor: actorId, p_note: valid.note,
  } }]);
});

for (const role of ['Indoor Sales', 'Outdoor Sales', 'Sales Director', 'Operations Manager', 'Project Engineer', 'Branch Manager']) test(`${role} cannot edit Finance receipts`, async () => {
  const x = fixture({ role }), response = await x.patch();
  assert.equal(response.status, 403); assert.deepEqual(x.reads, []); assert.deepEqual(x.calls, []);
});

const malformed = [null, [], {}, { ...valid, projectId: 'invalid' }, { ...valid, paymentId: 'invalid' },
  { ...valid, editId: 'invalid' }, { ...valid, revision: 0 }, { ...valid, revision: '5' }, { ...valid, revision: 1.5 },
  { ...valid, editRevision: -1 }, { ...valid, editRevision: '0' }, { ...valid, editRevision: 0.5 },
  { ...valid, confirmed: false }, { ...valid, confirmed: 'true' }, { ...valid, actor: foreignId },
  { ...valid, currency: 'USD' }, { ...valid, note: {} }, { ...valid, note: 'x'.repeat(2001) }];
for (const body of malformed) test(`malformed payment correction is rejected before project access: ${JSON.stringify(body)?.slice(0, 70)}`, async () => {
  const x = fixture(), response = await x.patch(body);
  assert.equal(response.status, 400); assert.deepEqual(x.reads, []); assert.deepEqual(x.calls, []);
});

for (const amount of [undefined, null, '', '0', '-1', '1.001', '1e3', '1,000', 'NaN', 'Infinity', {}, true]) test(`invalid correction amount ${JSON.stringify(amount)} cannot reach the receipt RPC`, async () => {
  const x = fixture(), response = await x.patch({ ...valid, amount });
  assert.equal(response.status, 400); assert.deepEqual(x.calls, []);
});

test('corrected amount and note are normalized without altering cents or imposing a contract cap', async () => {
  const x = fixture({ result: { ...saved, amount: '23403000.50', note: 'Changed receipt.' } });
  const response = await x.patch({ ...valid, amount: ' 23403000.50 ', note: '  Changed receipt.  ' });
  assert.equal(response.status, 200);
  assert.equal(x.calls[0].args.p_amount, '23403000.50'); assert.equal(x.calls[0].args.p_note, 'Changed receipt.');
});

for (const status of [403, 404, 503]) test(`project access failure ${status} does not invoke a payment edit`, async () => {
  const x = fixture({ contextError: status }), response = await x.patch();
  assert.equal(response.status, status); assert.deepEqual(x.calls, []);
});

test('missing edit schema prevents a receipt mutation', async () => {
  const x = fixture({ ready: false }), response = await x.patch();
  assert.equal(response.status, 503); assert.deepEqual(x.calls, []);
});

for (const [code, expected] of [['40001', 409], ['23505', 409], ['42501', 403], ['P0002', 404], ['22023', 400],
  ['23514', 400], ['42P01', 503], ['42883', 503], ['PGRST202', 503], ['XX000', 500]]) test(`payment edit failure ${code} is sanitized and mapped to ${expected}`, async () => {
  const x = fixture({ rpcError: { code, message: 'PRIVATE_DATABASE_ERROR' } }), response = await x.patch();
  assert.equal(response.status, expected); assert.doesNotMatch(JSON.stringify(await response.json()), /PRIVATE_/);
});

for (const options of [{ rpcThrows: true }, { result: null }, { result: { ...saved, id: foreignId } },
  { result: { ...saved, project_id: foreignId } }, { result: { ...saved, amount: '1' } },
  { result: { ...saved, edit_revision: 7 } }]) test('ambiguous correction results require checking the saved receipt before retrying', async () => {
  const x = fixture(options), response = await x.patch();
  assert.equal(response.status, 500); assert.doesNotMatch(JSON.stringify(await response.json()), /PRIVATE_/);
});
