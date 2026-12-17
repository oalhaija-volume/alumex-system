import assert from 'node:assert/strict';
import test from 'node:test';
import { typeScriptModules } from './helpers/load-typescript-module.mjs';

const actorId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const accountantId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const foreignId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const projectId = '11111111-1111-4111-8111-111111111111';
const requestId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const timestamp = '2026-12-05T09:00:00Z';

function requestRow(patch = {}) {
  return { id: requestId, project_id: projectId, assigned_to: actorId, assigned_to_name: 'Selected CFO', assigned_to_role: 'CFO',
    requested_by: accountantId, requested_at: timestamp, note: 'Awaiting remaining payment.', amount: '100000.50', currency: 'IQD',
    contract_number: 'CT-EXCEPTION-0001', contract_total: '1000000', source_workflow_revision: 4,
    contract_fingerprint: 'PRIVATE_FINGERPRINT', status: 'pending', decided_by: null, decided_at: null, decision_note: null, ...patch };
}

function workflow(patch = {}) {
  return { project_id: projectId, revision: 4, stage: 'signed', signed_at: timestamp, accepted_at: null,
    contract: { number: 'CT-EXCEPTION-0001', branch: 'Rasafa', createdAt: timestamp, quotation: { total: 1000000, currency: 'IQD' },
      project: { name: 'Saved contract project', number: 'PRJ-SAVED' }, client: { name: 'Saved contract client', mobile: 'PRIVATE_MOBILE' }, private: 'PRIVATE_CONTRACT' },
    evidence: { method: 'upload', signer: 'Client', path: 'PRIVATE_SIGNED_OBJECT' },
    project: { id: projectId, project_number: 'PRJ-CURRENT', project_name: 'Current project', branch: 'Karkh', archived_at: null,
      sales_status: 'contract_signed', status: 'Contract' }, ...patch };
}

const valueAt = (row, expression) => expression.replaceAll('->>', '->').split(/\.|->/).reduce((value, key) => value?.[key], row);
function columnsList(columns) {
  const fields = []; let start = 0, depth = 0;
  for (let index = 0; index < columns.length; index++) {
    if (columns[index] === '(') depth++;
    if (columns[index] === ')') depth--;
    if (columns[index] === ',' && depth === 0) { fields.push(columns.slice(start, index)); start = index + 1; }
  }
  fields.push(columns.slice(start)); return fields;
}
function projectFields(row, columns) {
  return Object.fromEntries(columnsList(columns).map(field => {
    const colon = field.indexOf(':'), name = colon < 0 ? field : field.slice(0, colon), source = colon < 0 ? field : field.slice(colon + 1);
    return [name, source.includes('!inner(') || source.includes('(') ? row[name] : valueAt(row, source)];
  }));
}

function fixture({ role = 'CFO', designated = false, ready = true, readinessThrows = false, authorizerError = false, authorizerThrows = false, authStatus, serviceAvailable = true,
  requests = [requestRow()], flows = [workflow()], errorAt, rpcError, rpcThrows = false, decisionResult,
  cap = Infinity } = {}) {
  const reads = [], writes = [], authCalls = [];
  const profiles = [
    { id: actorId, full_name: 'Selected CFO', username: 'authorizer', role, is_active: true, status: 'Active' },
    { id: accountantId, full_name: 'Branch Accountant', username: 'accountant', role: 'Accountant', is_active: true, status: 'Active' },
  ];
  const tables = { profiles, finance_exception_authorizers: designated ? [{ profile_id: actorId, authorizer_role: 'Sales Director' }] : [],
    finance_payment_exception_requests: requests, sales_workflows: flows, projects: flows.map(flow => flow.project),
    finance_first_payments: [], finance_first_payment_exceptions: [] };
  const admin = {
    from(table) {
      assert.ok(Object.hasOwn(tables, table), `Unexpected table: ${table}`);
      const predicates = [], orders = []; let columns, start = 0, end = Infinity, single = false;
      return {
        select(value) { columns = value; return this; },
        eq(key, value) { predicates.push(row => valueAt(row, key) === value); return this; },
        is(key, value) { predicates.push(row => valueAt(row, key) === value); return this; },
        in(key, values) { predicates.push(row => values.includes(valueAt(row, key))); return this; },
        lte(key, value) { predicates.push(row => valueAt(row, key) <= value); return this; },
        neq(key, value) { predicates.push(row => valueAt(row, key) !== (value === 'null' ? null : value)); return this; },
        not(key, operator, value) { assert.equal(operator, 'is'); assert.equal(value, null); predicates.push(row => valueAt(row, key) != null); return this; },
        order(key, options = {}) { orders.push([key, options.ascending !== false]); return this; },
        range(from, to) { start = from; end = to; return this; },
        limit(count) { end = Math.min(end, start + count - 1); return this; },
        maybeSingle() { single = true; return this; },
        then(resolve, reject) {
          const filtered = tables[table].filter(row => predicates.every(predicate => predicate(row))).sort((a, b) => {
            for (const [key, ascending] of orders) { const order = String(valueAt(a, key)).localeCompare(String(valueAt(b, key))); if (order) return ascending ? order : -order; }
            return 0;
          }).slice(start, end + 1).slice(0, table === 'finance_payment_exception_requests' ? cap : Infinity);
          reads.push({ table, columns, start, end, count: filtered.length });
          const error = table === errorAt ? { code: '42501', message: 'PRIVATE_DATABASE_ERROR' } : null;
          const selected = filtered.map(row => projectFields(row, columns));
          return Promise.resolve({ data: error ? null : single ? selected[0] ?? null : selected, error }).then(resolve, reject);
        },
      };
    },
    async rpc(name, args) {
      writes.push({ name, args });
      if (name === 'finance_exception_authorizer_role') {
        if (authorizerThrows) throw new Error('PRIVATE_AUTHORIZER_TRANSPORT');
        return { data: designated ? 'Sales Director' : ['CFO', 'Sales Director', 'Company Owner'].includes(role) ? role : null,
          error: authorizerError ? { code: 'XX000', message: 'PRIVATE_AUTHORIZER_ERROR' } : null };
      }
      if (name === 'finance_exception_approvals_ready') {
        if (readinessThrows) throw new Error('PRIVATE_READINESS_TRANSPORT');
        return { data: ready, error: null };
      }
      assert.equal(name, 'decide_finance_payment_exception');
      if (rpcThrows) throw new Error('PRIVATE_TRANSPORT_ERROR');
      const result = decisionResult === undefined ? requestRow({ status: args.p_decision === 'approve' ? 'approved' : 'rejected',
        decided_by: actorId, decided_at: '2026-12-05T10:00:00Z', decision_note: args.p_note }) : decisionResult;
      return { data: rpcError ? null : result, error: rpcError ?? null };
    },
  };
  const load = typeScriptModules({
    'server-only': {}, 'next/server': { NextResponse: { json: (body, options) => Response.json(body, options) } },
    '@/lib/auth/adminServer': { requireRole: async (allowed, options) => {
      authCalls.push({ allowed, options });
      return authStatus || role !== 'Admin' && !allowed.includes(role) ? { ok: false, status: authStatus ?? 403, error: 'Permission denied.' }
        : { ok: true, role, user: { id: actorId }, profile: { full_name: 'Selected CFO', username: 'authorizer', branch: null } };
    } },
    '@/lib/supabase/admin': { createAdminClient: id => { assert.equal(id, actorId); return admin; } },
    '@/lib/supabase/config': { hasSupabaseServiceRoleKey: () => serviceAvailable },
  });
  const route = load('app/api/finance/exceptions/route');
  return { reads, writes, authCalls, tables, load, head: () => route.HEAD(), get: (query = '') => route.GET(new Request(`http://localhost:3003/api/finance/exceptions${query}`)),
    post: body => route.POST(new Request('http://localhost:3003/api/finance/exceptions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })) };
}

test('selected CFO receives only their requests with frozen contract context and no private commercial payloads', async () => {
  const x = fixture({ requests: [requestRow(), requestRow({ id: foreignId, assigned_to: foreignId, note: 'PRIVATE_FOREIGN_NOTE' })] });
  const before = structuredClone(x.tables), response = await x.get(), data = await response.json();
  assert.equal(response.status, 200); assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(response.headers.get('X-Alumex-Actor'), actorId); assert.equal(data.actor.id, actorId);
  assert.equal(data.requests.length, 1); assert.equal(data.requests[0].id, requestId); assert.equal(data.requests[0].status, 'pending');
  assert.equal(data.requests[0].projectName, 'Saved contract project'); assert.equal(data.requests[0].clientName, 'Saved contract client');
  assert.equal(data.requests[0].amount, 100000.5); assert.equal(data.requests[0].recordedByName, 'Branch Accountant');
  assert.doesNotMatch(JSON.stringify(data), /PRIVATE_|"contract"|"quotation"|"evidence"/);
  assert.deepEqual(x.tables, before); assert.ok(x.authCalls.every(call => call.options?.allowFinance === true));
});

for (const role of ['Sales Director', 'Company Owner']) test(`${role} can review assigned requests without a Finance role`, async () => {
  const x = fixture({ role }); assert.equal((await x.get()).status, 200);
});

test('a designated Admin can review exceptions without granting every Admin authority', async () => {
  assert.equal((await fixture({ role: 'Admin', designated: true }).get()).status, 200);
  const unrelated = fixture({ role: 'Admin' }); assert.equal((await unrelated.get()).status, 403);
  assert.ok(unrelated.reads.every(read => ['profiles', 'finance_exception_authorizers'].includes(read.table)));
  assert.ok(unrelated.writes.every(call => ['finance_exception_approvals_ready', 'finance_exception_authorizer_role'].includes(call.name)));
});

for (const role of ['Accountant', 'Finance Manager', 'Finance / Accountant', 'CEO', 'Indoor Sales', 'Operations Manager']) test(`${role} cannot read or decide exception requests without authorizer eligibility`, async () => {
  const x = fixture({ role }); assert.equal((await x.get()).status, 403);
  assert.equal((await x.post({ requestId, action: 'approve' })).status, 403);
  assert.ok(!x.reads.some(read => read.table === 'finance_payment_exception_requests'));
  assert.ok(!x.writes.some(call => call.name === 'decide_finance_payment_exception'));
});

for (const options of [{ ready: false }, { readinessThrows: true }, { authorizerError: true }, { authorizerThrows: true }, { serviceAvailable: false }]) test(`unavailable approval safeguards fail closed: ${JSON.stringify(options)}`, async () => {
  const x = fixture(options);
  for (const response of [await x.get(), await x.post({ requestId, action: 'approve' })]) {
    assert.equal(response.status, 503); assert.doesNotMatch(JSON.stringify(await response.json()), /PRIVATE_/);
  }
  assert.ok(!x.writes.some(call => call.name === 'decide_finance_payment_exception'));
});

test('the navigation access probe checks real authorizer eligibility and readiness without reading requests', async () => {
  for (const [options, status] of [[{}, 200], [{ role: 'Admin' }, 403], [{ ready: false }, 503]]) {
    const x = fixture(options), response = await x.head(); assert.equal(response.status, status);
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store'); assert.deepEqual(x.reads, []);
  }
});

test('foreign request identity and an already decided request fail before approval mutation', async () => {
  const foreign = fixture({ requests: [requestRow({ assigned_to: foreignId })] });
  assert.equal((await foreign.post({ requestId, action: 'approve' })).status, 404);
  assert.ok(!foreign.writes.some(call => call.name === 'decide_finance_payment_exception'));
  const decided = fixture({ requests: [requestRow({ status: 'approved', decided_by: actorId, decided_at: timestamp })] });
  assert.equal((await decided.post({ requestId, action: 'approve' })).status, 409);
  assert.ok(!decided.writes.some(call => call.name === 'decide_finance_payment_exception'));
});

test('the assigned inbox follows actual response caps and rejects extra selectors', async () => {
  const requests = Array.from({ length: 5 }, (_, index) => requestRow({ id: `dddddddd-dddd-4ddd-8ddd-ddddddddddd${index}` }));
  const x = fixture({ requests, cap: 2 }), response = await x.get(); assert.equal(response.status, 200);
  assert.equal((await response.json()).requests.length, 5);
  assert.deepEqual(x.reads.filter(read => read.table === 'finance_payment_exception_requests').map(read => read.start), [0, 2, 4, 5]);
  const invalid = fixture(); assert.equal((await invalid.get('?actor=forged')).status, 400);
  assert.ok(!invalid.reads.some(read => read.table === 'finance_payment_exception_requests'));
});

for (const action of ['approve', 'reject']) test(`${action} uses only the authenticated actor and explicit request identity`, async () => {
  const x = fixture(), before = structuredClone(x.tables);
  const response = await x.post({ requestId, action, note: '  Reviewed saved payment details.  ' });
  const data = await response.json(); assert.equal(response.status, 200); assert.equal(data.ok, true);
  assert.equal(data.request.status, action === 'approve' ? 'approved' : 'rejected'); assert.equal(data.request.decidedBy, actorId);
  assert.equal(data.request.decisionNote, 'Reviewed saved payment details.');
  assert.deepEqual(x.writes.filter(call => call.name === 'decide_finance_payment_exception'), [{ name: 'decide_finance_payment_exception', args: {
    p_request: requestId, p_actor: actorId, p_decision: action, p_note: 'Reviewed saved payment details.',
  } }]);
  assert.doesNotMatch(JSON.stringify(data), /PRIVATE_/); assert.deepEqual(x.tables, before);
});

for (const body of [null, [], {}, { requestId: 'invalid', action: 'approve' }, { requestId, action: 'approved' },
  { requestId, action: 'approve', actor: foreignId }, { requestId, action: 'approve', authorizedBy: foreignId },
  { requestId, action: 'approve', amount: '999999' },
  { requestId, action: 'approve', note: true }, { requestId, action: 'reject', note: 'x'.repeat(2001) }]) test(`malformed decision does not reach the mutation RPC: ${JSON.stringify(body)?.slice(0, 70)}`, async () => {
  const x = fixture(), response = await x.post(body); assert.equal(response.status, 400);
  assert.ok(!x.writes.some(call => call.name === 'decide_finance_payment_exception'));
});

for (const [code, status] of [['40001', 409], ['42501', 403], ['22023', 400], ['P0002', 404], ['PGRST202', 503], ['XX000', 500]]) test(`decision failure ${code} is sanitized and mapped to ${status}`, async () => {
  const x = fixture({ rpcError: { code, message: 'PRIVATE_DATABASE_ERROR' } });
  const response = await x.post({ requestId, action: 'approve' }); assert.equal(response.status, status);
  assert.doesNotMatch(JSON.stringify(await response.json()), /PRIVATE_/);
});

test('an older pending exception without an actual value explains how Finance can record the value first', async () => {
  const x = fixture({ rpcError: { code: '22023', message: 'Save the actual contract value before recording a payment.' } });
  const response = await x.post({ requestId, action: 'approve' });
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, 'Reject this request so Finance can save the actual contract value and record the payment exception again.');
});

for (const options of [{ rpcThrows: true }, { decisionResult: null }, { decisionResult: requestRow({ status: 'approved', decided_by: foreignId, decided_at: timestamp }) },
  { decisionResult: requestRow({ status: 'approved', id: foreignId, decided_by: actorId, decided_at: timestamp }) }]) test('ambiguous or forged decision results require checking saved state without encouraging duplicate approval', async () => {
  const x = fixture(options), response = await x.post({ requestId, action: 'approve' }); assert.equal(response.status, 500);
  assert.match((await response.json()).error, /[Rr]efresh|saved/);
});

test('exceptions route permissions do not broaden Finance access to other business pages', () => {
  const { canAccessRoute } = typeScriptModules()('lib/auth/permissions');
  assert.equal(canAccessRoute('/exceptions', 'CFO'), true);
  assert.equal(canAccessRoute('/exceptions', 'Sales Director'), true);
  assert.equal(canAccessRoute('/exceptions', 'Company Owner'), true);
  assert.equal(canAccessRoute('/operations', 'CFO'), false);
  assert.equal(canAccessRoute('/projects', 'CFO'), false);
});
