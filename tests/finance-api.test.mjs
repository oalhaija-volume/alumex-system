import assert from 'node:assert/strict';
import test from 'node:test';
import { typeScriptModules } from './helpers/load-typescript-module.mjs';

const actorId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const projectId = '11111111-1111-4111-8111-111111111111';
const otherId = '22222222-2222-4222-8222-222222222222';
const authorizerId = '33333333-3333-4333-8333-333333333333';
const signedAt = '2026-12-01T08:00:00Z';
const quote = total => ({ lines: [], total, currency: 'IQD', createdAt: signedAt, preparedBy: 'Commercial employee' });
function workflow(id = projectId, patch = {}) {
  const contract = { number: `CT-${id}`, branch: 'Rasafa', createdAt: signedAt, quotation: quote(1_000_000),
    project: { name: 'Frozen contract project', number: 'PRJ-FROZEN', address: 'Saved address' },
    client: { name: 'Frozen legal client', mobile: '07700000000', client_type: 'individual' }, terms: [], nested: { path: 'PRIVATE_NESTED_PATH' } };
  return { project_id: id, revision: 4, stage: 'signed', signed_at: signedAt, accepted_at: null,
    contract, quotation: quote(99_000_000), evidence: { method: 'upload', signer: 'Saved signer', path: `${id}/signed.pdf` },
    project: { id, project_number: 'PRJ-CURRENT', project_name: 'Current project', branch: 'Karkh', archived_at: null, sales_status: 'contract_signed', status: 'Contract' }, ...patch };
}
function receipt(id = projectId, patch = {}) {
  return { project_id: id, amount: '250000.50', currency: 'IQD', confirmed_by: actorId,
    confirmed_at: '2026-12-02T08:00:00Z', contract_number: `CT-${id}`, source_workflow_revision: 4, ...patch };
}
function exceptionRow(id = projectId, patch = {}) {
  return { project_id: id, authorized_by: authorizerId, authorized_by_name: 'Director authorizer', authorized_by_role: 'Sales Director',
    recorded_by: actorId, recorded_at: '2026-12-05T09:00:00Z', note: 'Payment due next week.', contract_number: `CT-${id}`, source_workflow_revision: 4, ...patch };
}
function exceptionRelease(amount = '0', patch = {}) {
  const saved = exceptionRow();
  const payment = Number(amount) > 0 ? receipt(projectId, { amount: String(Number(amount)), confirmed_at: saved.recorded_at }) : null;
  return { ...saved, workflow_revision: saved.source_workflow_revision + 1, receipt: payment, ...patch };
}
function requestRow(id = projectId, patch = {}) {
  return { id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', project_id: id,
    contract_number: `CT-${id}`, contract_total: '1000000', amount: '0', currency: 'IQD',
    assigned_to: authorizerId, assigned_to_name: 'Director authorizer', assigned_to_role: 'Sales Director',
    requested_by: actorId, requested_at: '2026-12-05T09:00:00Z', note: 'Payment due next week.', source_workflow_revision: 4,
    contract_fingerprint: 'PRIVATE_CONTRACT_FINGERPRINT',
    status: 'pending', decided_by: null, decided_at: null, decision_note: null, ...patch };
}
function completionRow(id = projectId, patch = {}) {
  return { project_id: id, contract_number: `CT-${id}`, completed_by: otherId,
    completed_at: '2026-12-16T10:00:00Z', source_workflow_revision: 5, ...patch };
}
function finalConfirmationRow(id = projectId, patch = {}) {
  return { project_id: id, contract_number: `CT-${id}`, confirmed_by: actorId,
    confirmed_at: '2026-12-16T11:00:00Z', source_workflow_revision: 6,
    contract_total: '1000000', total_paid: '1000000', currency: 'IQD', ...patch };
}
function completedWorkflow(id = projectId, patch = {}) {
  return workflow(id, { stage: 'operations', revision: 6, accepted_at: signedAt, ...patch });
}
function contractValueRow(id = projectId, patch = {}) {
  return { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', project_id: id, amount: '1000000', previous_amount: null,
    currency: 'IQD', contract_number: `CT-${id}`, recorded_by: actorId, recorded_at: '2026-12-01T09:00:00Z',
    note: null, source_workflow_revision: 3, ...patch };
}
const fieldValue = (row, expression) => {
  if (expression.includes('->')) return expression.replaceAll('->>', '->').split('->').reduce((value, key) => value?.[key], row);
  return expression.split('.').reduce((value, key) => value?.[key], row);
};
function fieldsList(columns) {
  const fields = []; let depth = 0, start = 0;
  for (let index = 0; index < columns.length; index++) {
    if (columns[index] === '(') depth++;
    if (columns[index] === ')') depth--;
    if (columns[index] === ',' && !depth) { fields.push(columns.slice(start, index)); start = index + 1; }
  }
  fields.push(columns.slice(start)); return fields;
}
function projection(row, columns) {
  return Object.fromEntries(fieldsList(columns).map(field => {
    const colon = field.indexOf(':'), name = colon < 0 ? field : field.slice(0, colon), expression = colon < 0 ? field : field.slice(colon + 1);
    return [name, expression.includes('!inner(') ? row[name] : fieldValue(row, expression)];
  }));
}

function fixture({ role = 'CFO', branch = 'Rasafa', accountantReady = true, readinessError = false, readinessThrows = false, exceptionReady = true, exceptionReadinessThrows = false, finalReady = true, finalReadinessThrows = false,
  contractValueReady = true, contractValueReadinessThrows = false,
  authStatus, serviceAvailable = true, flows = [workflow()], receipts = [], exceptions = [], requests = [], completions = [], finalConfirmations = [], paymentEdits = [], reconfirmations = [], profiles, authorizerDesignations = [], errorAt,
  rpcError, rpcThrows = false, cap = Infinity, receiptCap = Infinity, valueCap = Infinity, payments, revisions = [], contractValues,
  resultReceipt = receipt(), resultPayment, resultException = exceptionRelease(), resultFinalConfirmation = { ...finalConfirmationRow(), workflow_revision: 7 },
  resultValue = { ...contractValueRow(projectId, { id: otherId, amount: '1200000', previous_amount: '1000000', source_workflow_revision: 4 }), workflow_revision: 5 } } = {}) {
  const reads = [], rpc = [], downloads = [], authCalls = [];
  const savedValues = contractValues ?? flows.filter(flow => /^[0-9a-f-]{36}$/i.test(flow.project_id)).map((flow, index) => {
    const signed = revisions.filter(row => row.project_id === flow.project_id && row.status === 'signed' && !row.superseded_at)
      .sort((a, b) => b.document_revision - a.document_revision)[0];
    return contractValueRow(flow.project_id, { id: `cccccccc-cccc-4ccc-8ccc-${String(index).padStart(12, '0')}`,
      amount: String((signed?.contract ?? flow.contract)?.quotation?.total ?? 1000000),
      contract_number: flow.contract?.number ?? `CT-${flow.project_id}`, currency: flow.contract?.quotation?.currency ?? 'IQD',
      source_workflow_revision: Math.max(1, flow.revision - 1) });
  });
  const tables = { sales_workflows: flows, finance_first_payments: receipts, finance_project_payments: payments ?? receipts.map((row, index) => ({ ...row, id: `bbbbbbbb-bbbb-4bbb-8bbb-${String(index).padStart(12, '0')}`, note: null, first_payment: true })), contract_document_revisions: revisions, finance_first_payment_exceptions: exceptions, finance_payment_exception_requests: requests, finance_exception_authorizers: authorizerDesignations, operations_project_completions: completions, finance_final_payment_confirmations: finalConfirmations, finance_payment_edits: paymentEdits, finance_final_payment_reconfirmations: reconfirmations,
    finance_contract_values: savedValues,
    profiles: profiles ?? [{ id: actorId, full_name: 'Finance confirmer', username: 'finance', role, is_active: true, status: 'Active' }] };
  const admin = {
    from(table) {
      assert.ok(table in tables, `Unexpected table ${table}`);
      const predicates = [], orders = []; let columns, start = 0, end = Infinity, single = false;
      return {
        select(value) { columns = value; return this; },
        eq(key, value) { predicates.push(row => fieldValue(row, key) === value); return this; },
        is(key, value) { predicates.push(row => fieldValue(row, key) === value); return this; },
        in(key, values) { predicates.push(row => values.includes(fieldValue(row, key))); return this; },
        not(key, operator, value) { assert.equal(operator, 'is'); assert.equal(value, null); predicates.push(row => fieldValue(row, key) != null); return this; },
        neq(key, value) { predicates.push(row => fieldValue(row, key) !== (value === 'null' ? null : value)); return this; },
        lte(key, value) { predicates.push(row => fieldValue(row, key) <= value); return this; },
        order(key, options = {}) { orders.push([key, options.ascending !== false]); return this; },
        range(from, to) { start = from; end = to; return this; },
        maybeSingle() { single = true; return this; },
        then(resolve, reject) {
          const source = tables[table].filter(row => predicates.every(predicate => predicate(row))).sort((a, b) => {
            for (const [key, ascending] of orders) { const order = String(fieldValue(a, key)).localeCompare(String(fieldValue(b, key))); if (order) return order * (ascending ? 1 : -1); }
            return 0;
          }).slice(start, end + 1).slice(0, table === 'sales_workflows' ? cap : table === 'finance_first_payments' ? receiptCap : table === 'finance_contract_values' ? valueCap : Infinity);
          reads.push({ table, columns, start, end, count: source.length });
          const error = table === errorAt ? { code: '42501', message: 'PRIVATE_DATABASE_ERROR' } : null;
          const selected = source.map(row => projection(row, columns));
          return Promise.resolve({ data: error ? null : single ? selected[0] ?? null : selected, error }).then(resolve, reject);
        },
      };
    },
    async rpc(name, args) {
      rpc.push({ name, args });
      if (name === 'accountant_branch_access_ready') {
        if (readinessThrows) throw new Error('PRIVATE_TRANSPORT_ERROR');
        return { data: accountantReady, error: readinessError ? { code: 'PGRST202', message: 'PRIVATE_DATABASE_ERROR' } : null };
      }
      if (name === 'finance_direct_exceptions_ready') {
        if (exceptionReadinessThrows) throw new Error('PRIVATE_TRANSPORT_ERROR');
        return { data: exceptionReady, error: null };
      }
      if (name === 'operations_final_payment_ready') {
        if (finalReadinessThrows) throw new Error('PRIVATE_TRANSPORT_ERROR');
        return { data: finalReady, error: null };
      }
      if (name === 'finance_contract_values_ready') {
        if (contractValueReadinessThrows) throw new Error('PRIVATE_TRANSPORT_ERROR');
        return { data: contractValueReady, error: null };
      }
      if (rpcThrows) throw new Error('PRIVATE_TRANSPORT_ERROR');
      return { data: rpcError ? null : name === 'record_finance_contract_value' ? resultValue : name === 'confirm_finance_final_payment' ? resultFinalConfirmation : name === 'record_finance_payment_exception' ? resultException : name === 'record_finance_project_payment' ? resultPayment : resultReceipt, error: rpcError ?? null };
    },
    storage: { from(bucket) {
      assert.equal(bucket, 'signed-contracts-private');
      return { async download(path) { downloads.push(path); return { data: new Blob(['SAVED_SIGNED_FILE'], { type: 'application/pdf' }), error: null }; } };
    } },
  };
  const load = typeScriptModules({
    'server-only': {}, 'next/server': { NextResponse: { json: (body, options) => Response.json(body, options) } },
    '@/lib/auth/adminServer': { requireRole: async (allowed, options) => {
      authCalls.push({ allowed, options });
      assert.equal(options?.allowFinance, true);
      return authStatus || !allowed.includes(role) ? { ok: false, status: authStatus ?? 403, error: 'Authentication denied.' }
        : { ok: true, role, user: { id: actorId }, profile: { full_name: 'Finance confirmer', username: 'finance', branch } };
    } },
    '@/lib/supabase/admin': { createAdminClient: id => { assert.equal(id, actorId); return admin; } },
    '@/lib/supabase/config': { hasSupabaseServiceRoleKey: () => serviceAvailable },
  });
  const route = load('app/api/finance/route');
  const paymentRoute = load('app/api/finance/payments/route');
  return { reads, rpc, downloads, authCalls, tables, load, get: (query = '') => route.GET(new Request(`http://localhost:3003/api/finance${query}`)),
    setValue: body => load('app/api/finance/contract-value/route').POST(new Request('http://localhost:3003/api/finance/contract-value', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })),
    finalize: body => load('app/api/finance/final-payment/route').POST(new Request('http://localhost:3003/api/finance/final-payment', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })),
    pay: body => paymentRoute.POST(new Request('http://localhost:3003/api/finance/payments', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })),
    post: body => route.POST(new Request('http://localhost:3003/api/finance', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })) };
}

for (const role of ['Admin', 'Finance Manager', 'CFO', 'Finance / Accountant']) test(`${role} receives a central Finance queue from frozen signed contracts`, async () => {
  const x = fixture({ role, flows: [workflow(), workflow(otherId, { project: { ...workflow().project, id: otherId, branch: 'Najaf' } })] });
  const response = await x.get(), data = await response.json();
  assert.equal(response.status, 200); assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(response.headers.get('X-Alumex-Actor'), actorId);
  assert.equal(data.projects.length, 2); assert.equal(data.canConfirm, true);
  assert.equal(data.projects[0].clientName, 'Frozen legal client');
  assert.equal(data.projects[0].project_name, 'Frozen contract project');
  assert.equal(data.projects[0].project_number, 'PRJ-FROZEN');
  assert.equal(data.projects[0].contractTotal, 1_000_000); assert.equal(data.projects[0].status, 'awaiting_payment');
  assert.doesNotMatch(JSON.stringify(data), /PRIVATE_|99000000|quotation|evidence|07700000000/);
  assert.ok(x.reads.filter(read => read.table === 'sales_workflows').every(read => !fieldsList(read.columns).includes('contract')));
});

for (const branch of ['Rasafa', 'Karkh', 'Najaf']) test(`${branch} Accountant sees only contracts issued by that office`, async () => {
  const branches = ['Rasafa', 'Karkh', 'Najaf'];
  const flows = branches.map((office, index) => workflow(`project-${index}`, {
    contract: { ...workflow().contract, branch: office },
    // The issuing office owns the contract even for a Governorates project.
    project: { ...workflow().project, branch: office === 'Karkh' ? 'Governorates' : office },
  }));
  const x = fixture({ role: 'Accountant', branch, flows, receipts: flows.map(flow => receipt(flow.project_id)) });
  const response = await x.get(), data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.actor.branch, branch);
  assert.deepEqual(data.projects.map(project => project.id), [`project-${branches.indexOf(branch)}`]);
  assert.equal(data.projects[0].branch, branch);
  assert.ok(x.reads.filter(read => read.table === 'finance_first_payments').every(read => read.count <= 1));
});

for (const branch of [null, '', 'Governorates', 'Unsupported']) test(`Accountant with branch ${JSON.stringify(branch)} fails before Finance data access`, async () => {
  const x = fixture({ role: 'Accountant', branch });
  assert.equal((await x.get()).status, 403);
  assert.equal((await x.post({ projectId, revision: 4, amount: '100', confirmed: true })).status, 403);
  assert.deepEqual(x.reads, []); assert.deepEqual(x.rpc, []); assert.deepEqual(x.downloads, []);
});

for (const options of [{ accountantReady: false }, { readinessError: true }, { readinessThrows: true }]) test(`Accountant fails closed before its database safeguards are ready: ${JSON.stringify(options)}`, async () => {
  const x = fixture({ role: 'Accountant', ...options });
  for (const response of [await x.get(), await x.post({ projectId, revision: 4, amount: '100', confirmed: true })]) {
    assert.equal(response.status, 503); assert.doesNotMatch(JSON.stringify(await response.json()), /PRIVATE_/);
  }
  assert.deepEqual(x.reads, []); assert.deepEqual(x.downloads, []);
  assert.ok(x.rpc.every(call => call.name === 'accountant_branch_access_ready'));
});

test('Accountant uses the signed office and falls back only for missing or blank legacy offices', async () => {
  const snapshots = [' Rasafa ', undefined, null, '', '   ', 'Karkh', 'Governorates', { branch: 'Rasafa' }, [], true, 1, '\t', '\tRasafa\t'];
  const x = fixture({ role: 'Accountant', branch: 'Rasafa', flows: snapshots.map((branch, index) => workflow(`project-${index}`, {
    contract: { ...workflow().contract, branch }, project: { ...workflow().project, branch: 'Rasafa' },
  })) });
  const data = await (await x.get()).json();
  assert.deepEqual(data.projects.map(project => project.id), ['project-0', 'project-1', 'project-2', 'project-3', 'project-4']);
  assert.ok(data.projects.every(project => project.branch === 'Rasafa'));
});

test('Accountant queue keeps paging past contracts belonging to other branches', async () => {
  const flows = Array.from({ length: 6 }, (_, index) => workflow(`project-${index}`, {
    contract: { ...workflow().contract, branch: index < 4 ? 'Karkh' : 'Rasafa' },
  }));
  const x = fixture({ role: 'Accountant', branch: 'Rasafa', cap: 2, flows });
  const data = await (await x.get()).json();
  assert.deepEqual(data.projects.map(project => project.id), ['project-4', 'project-5']);
  assert.deepEqual(x.reads.filter(read => read.table === 'sales_workflows').map(read => read.start), [0, 2, 4, 6]);
});

test('Accountant cannot guess another branch contract for details, download or payment confirmation', async () => {
  const x = fixture({ role: 'Accountant', branch: 'Karkh' });
  assert.equal((await x.get(`?projectId=${projectId}`)).status, 404);
  assert.equal((await x.get(`?projectId=${projectId}&download=signed`)).status, 404);
  assert.equal((await x.post({ projectId, revision: 4, amount: '100', confirmed: true, branch: 'Rasafa' })).status, 404);
  assert.deepEqual(x.downloads, []);
  assert.ok(x.rpc.every(call => call.name === 'accountant_branch_access_ready'));
  assert.ok(x.reads.every(read => read.table === 'sales_workflows'));
});

test('Accountant can open, download and confirm a contract issued by their assigned branch', async () => {
  const x = fixture({ role: 'Accountant', branch: 'Rasafa', resultReceipt: receipt(projectId, { amount: '100' }) });
  const detail = await x.get(`?projectId=${projectId}`);
  assert.equal(detail.status, 200); assert.equal((await detail.json()).project.branch, 'Rasafa');
  assert.equal((await x.get(`?projectId=${projectId}&download=signed`)).status, 403);
  assert.equal((await x.post({ projectId, revision: 4, amount: '100', confirmed: true })).status, 200);
  assert.deepEqual(x.downloads, []);
  assert.deepEqual(x.rpc.filter(call => call.name === 'confirm_finance_first_payment'), [
    { name: 'confirm_finance_first_payment', args: { p_project: projectId, p_revision: 4, p_amount: '100', p_actor: actorId } },
  ]);
});

for (const role of ['Sales Director', 'CEO', 'Company Owner', 'Sales Manager', 'Indoor Sales', 'Outdoor Sales', 'Branch Manager', 'Operations Manager', 'HR']) test(`${role} cannot read or confirm Finance payments`, async () => {
  const x = fixture({ role });
  assert.equal((await x.get()).status, 403);
  assert.equal((await x.post({ projectId, revision: 4, amount: '100', confirmed: true })).status, 403);
  assert.deepEqual(x.reads, []); assert.deepEqual(x.rpc, []);
});

test('unauthenticated and unconfigured requests fail before database reads', async () => {
  for (const options of [{ authStatus: 401 }, { serviceAvailable: false }]) {
    const x = fixture(options); assert.equal((await x.get()).status, options.authStatus ?? 503);
    assert.deepEqual(x.reads, []); assert.deepEqual(x.rpc, []);
  }
});

test('Finance queue hides unsigned, archived and cancelled contracts while marking historical Operations honestly', async () => {
  const x = fixture({ flows: [workflow(), workflow(otherId, { stage: 'operations', accepted_at: signedAt }),
    workflow('unsigned', { signed_at: null }), workflow('draft', { stage: 'contract' }),
    workflow('archived', { project: { ...workflow().project, archived_at: signedAt } }),
    workflow('cancelled', { project: { ...workflow().project, sales_status: 'cancelled' } })] });
  const data = await (await x.get()).json();
  assert.deepEqual(data.projects.map(project => project.id), [projectId, otherId]);
  assert.equal(data.projects[1].status, 'already_in_operations'); assert.equal(data.projects[1].receipt, null);
});

test('receipt summaries name the confirmer without mixing contract or live quotation totals', async () => {
  const x = fixture({ flows: [workflow(projectId, { stage: 'operations', revision: 5, accepted_at: signedAt })], receipts: [receipt()] });
  const row = (await (await x.get()).json()).projects[0];
  assert.equal(row.status, 'received'); assert.equal(row.receipt.amount, 250000.5);
  assert.equal(row.receipt.confirmedByName, 'Finance confirmer'); assert.equal(row.revision, 5); assert.equal(row.receipt.revision, 4);
});

test('Finance queue walks actual response caps rather than silently losing contracts', async () => {
  const x = fixture({ cap: 2, flows: Array.from({ length: 5 }, (_, index) => workflow(`project-${index}`)) });
  const data = await (await x.get()).json();
  assert.equal(data.projects.length, 5);
  assert.deepEqual(x.reads.filter(read => read.table === 'sales_workflows').map(read => read.start), [0, 2, 4, 5]);
});

test('Finance receipts retain all confirmed payments when the database response cap is smaller than the query batch', async () => {
  const ids = Array.from({ length: 5 }, (_, index) => `project-${index}`);
  const x = fixture({ receiptCap: 2, flows: ids.map(id => workflow(id, { stage: 'operations', accepted_at: signedAt })), receipts: ids.map(id => receipt(id)) });
  const data = await (await x.get()).json();
  assert.equal(data.projects.length, 5); assert.ok(data.projects.every(project => project.status === 'received'));
  assert.ok(data.projects.every(project => project.receipt.confirmedByName === 'Finance confirmer'));
  assert.deepEqual(x.reads.filter(read => read.table === 'finance_first_payments').map(read => read.start), [0, 2, 4, 5]);
});

test('Finance detail exposes the signed snapshot and signing evidence without private object paths', async () => {
  const x = fixture(), before = structuredClone(x.tables);
  const response = await x.get(`?projectId=${projectId}`), data = await response.json();
  assert.equal(response.status, 200); assert.equal(data.contract.quotation.total, 1_000_000);
  assert.equal(data.contract.client.name, 'Frozen legal client'); assert.equal(data.signedEvidence.signer, 'Saved signer');
  assert.equal(data.canConfirm, true); assert.equal(data.signedCopyAvailable, false); assert.equal(data.canPrint, false);
  assert.doesNotMatch(JSON.stringify(data), /PRIVATE_|signed\.pdf|"path"|99000000/);
  assert.deepEqual(x.tables, before);
});

test('historical Operations detail stays read-only without inventing a payment', async () => {
  const x = fixture({ flows: [workflow(projectId, { stage: 'operations', accepted_at: signedAt })] });
  const data = await (await x.get(`?projectId=${projectId}`)).json();
  assert.equal(data.canConfirm, false); assert.equal(data.receipt, null); assert.equal(data.project.status, 'already_in_operations');
});

for (const query of ['?projectId=invalid', '?projectId=', `?projectId=${projectId}&projectId=${otherId}`, '?download=signed', `?projectId=${projectId}&download=other`, '?section=contract']) test(`invalid Finance selector ${query} fails without data reads`, async () => {
  const x = fixture(); assert.equal((await x.get(query)).status, 400); assert.deepEqual(x.reads, []);
});

test('signed uploads download only through the project-bound private path', async () => {
  const x = fixture({ receipts: [receipt()] }); const response = await x.get(`?projectId=${projectId}&download=signed`);
  assert.equal(response.status, 200); assert.equal(await response.text(), 'SAVED_SIGNED_FILE');
  assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.deepEqual(x.downloads, [`${projectId}/signed.pdf`]);
  for (const path of [`${otherId}/signed.pdf`, `${projectId}/../file.pdf`, `${projectId}/%2e%2e%2ffile.pdf`, `${projectId}/`]) {
    const invalid = fixture({ receipts: [receipt()], flows: [workflow(projectId, { evidence: { method: 'upload', path, signer: 'Signer' } })] });
    assert.equal((await invalid.get(`?projectId=${projectId}&download=signed`)).status, 404); assert.deepEqual(invalid.downloads, []);
  }
});

test('missing or archived signed contracts cannot be downloaded', async () => {
  for (const flows of [[], [workflow(projectId, { signed_at: null })], [workflow(projectId, { project: { ...workflow().project, archived_at: signedAt } })]]) {
    const x = fixture({ flows }); assert.equal((await x.get(`?projectId=${projectId}&download=signed`)).status, 404); assert.deepEqual(x.downloads, []);
  }
});

for (const amount of [undefined, null, '', '0', '0.00', '-1', '-0.01', '1.234', '1e3', '1,000', 'NaN', 'Infinity', '10000000000000', {}, true]) test(`invalid first payment ${JSON.stringify(amount)} never invokes the confirmation RPC`, async () => {
  const x = fixture(); assert.equal((await x.post({ projectId, revision: 4, amount, confirmed: true })).status, 400);
  assert.deepEqual(x.rpc, []); assert.deepEqual(x.reads, []);
});

for (const confirmed of [undefined, false, 'true', 1]) test(`receipt confirmation requires explicit consent ${JSON.stringify(confirmed)}`, async () => {
  const x = fixture(); assert.equal((await x.post({ projectId, revision: 4, amount: '250000.50', confirmed })).status, 400); assert.deepEqual(x.rpc, []);
});

for (const patch of [{ projectId: 'invalid' }, { revision: 0 }, { revision: '4' }, { revision: 1.5 }]) test(`malformed payment identity ${JSON.stringify(patch)} is rejected`, async () => {
  const x = fixture(); assert.equal((await x.post({ projectId, revision: 4, amount: '250000.50', confirmed: true, ...patch })).status, 400); assert.deepEqual(x.rpc, []);
});

test('payment confirmation sends only trusted actor and exact amount to the atomic handoff RPC', async () => {
  const x = fixture(); const response = await x.post({ projectId, revision: 4, amount: ' 250000.50 ', confirmed: true, actor: 'forged', currency: 'USD', contractTotal: 9 });
  const data = await response.json(); assert.equal(response.status, 200); assert.equal(data.ok, true);
  assert.deepEqual(x.rpc, [{ name: 'confirm_finance_first_payment', args: { p_project: projectId, p_revision: 4, p_amount: '250000.50', p_actor: actorId } }]);
  assert.equal(data.receipt.amount, 250000.5); assert.equal(data.receipt.currency, 'IQD'); assert.equal(data.receipt.confirmedByName, 'Finance confirmer');
  assert.deepEqual([...new Set(x.reads.map(read => read.table))], ['sales_workflows', 'finance_payment_exception_requests', 'finance_contract_values', 'profiles']); assert.doesNotMatch(JSON.stringify(data), /quotation|evidence|contractTotal/);
});

for (const amount of ['500000.01', '750000', '1000000', '23403000']) test(`Finance records a first payment of ${amount} above the 50% milestone`, async () => {
 const x = fixture({ resultReceipt: receipt(projectId, { amount }) });
 const response = await x.post({ projectId, revision: 4, amount, confirmed: true });
 assert.equal(response.status, 200); assert.equal((await response.json()).receipt.amount, Number(amount));
 assert.deepEqual(x.rpc, [{ name: 'confirm_finance_first_payment', args: { p_project: projectId, p_revision: 4, p_amount: amount, p_actor: actorId } }]);
});

for (const [code, status] of [['40001', 409], ['23505', 409], ['42501', 403], ['22023', 400], ['42P01', 503], ['PGRST202', 503], ['P0002', 404], ['XX000', 500]]) test(`confirmation failure ${code} returns ${status} without leaking database details`, async () => {
  const x = fixture({ rpcError: { code, message: 'PRIVATE_DATABASE_ERROR' } });
  const response = await x.post({ projectId, revision: 4, amount: '250000.50', confirmed: true });
  assert.equal(response.status, status); assert.doesNotMatch(JSON.stringify(await response.json()), /PRIVATE_/); assert.equal(x.rpc.length, 1);
});

test('a malformed receipt response asks to refresh instead of encouraging duplicate payment', async () => {
  const x = fixture({ resultReceipt: null }); const response = await x.post({ projectId, revision: 4, amount: '100', confirmed: true });
  assert.equal(response.status, 500); assert.match((await response.json()).error, /Refresh Finance to check/); assert.equal(x.rpc.length, 1);
});

test('an interrupted confirmation asks to verify the saved receipt without leaking the transport error', async () => {
  const x = fixture({ rpcThrows: true }); const response = await x.post({ projectId, revision: 4, amount: '100', confirmed: true });
  assert.equal(response.status, 500); assert.match((await response.json()).error, /Refresh Finance to check/); assert.equal(x.rpc.length, 1);
});

for (const table of ['sales_workflows', 'finance_first_payments', 'finance_first_payment_exceptions', 'profiles']) test(`Finance ${table} errors fail closed instead of hiding missing receipts`, async () => {
  const x = fixture({ errorAt: table, receipts: [receipt()] }); const response = await x.get();
  assert.equal(response.status, 500); assert.doesNotMatch(JSON.stringify(await response.json()), /PRIVATE_/);
});

test('Finance lists payment exceptions as deferred with no received amount', async () => {
 const x = fixture({ flows: [workflow(projectId, { stage: 'operations', revision: 5, accepted_at: signedAt })], exceptions: [exceptionRow()] });
 const data = await (await x.get()).json(), row = data.projects[0];
 assert.equal(row.status, 'payment_deferred'); assert.equal(row.receipt, null);
 assert.equal(row.exception.authorizedByName, 'Director authorizer'); assert.equal(row.exception.recordedByName, 'Finance confirmer');
 assert.equal(row.exception.note, 'Payment due next week.'); assert.equal(row.exception.recordedAt, '2026-12-05T09:00:00Z');
 assert.doesNotMatch(JSON.stringify(row.exception), /amount|currency/);
 const detail = await (await x.get(`?projectId=${projectId}`)).json();
 assert.equal(detail.canConfirm, false); assert.equal(detail.exception.authorizedBy, authorizerId); assert.deepEqual(detail.approvers, []);
});

test('a pending exception is visible in Finance without a receipt, workflow acceptance or a second confirmation form', async () => {
 const x = fixture({ requests: [requestRow(projectId, { amount: '100000.50' })] });
 const before = structuredClone(x.tables), queue = await (await x.get()).json(), row = queue.projects[0];
 assert.equal(row.status, 'exception_pending'); assert.equal(row.receipt, null); assert.equal(row.exception, null); assert.equal(row.acceptedAt, null);
 assert.equal(row.exceptionRequest.amount, 100000.5); assert.equal(row.exceptionRequest.authorizedBy, authorizerId);
 assert.equal(row.exceptionRequest.revision, 4); assert.equal(row.revision, 4);
 const detail = await (await x.get(`?projectId=${projectId}`)).json();
 assert.equal(detail.canConfirm, false); assert.deepEqual(detail.approvers, []); assert.equal(detail.exceptionRequest.status, 'pending');
 assert.doesNotMatch(JSON.stringify(queue), /PRIVATE_|contract_fingerprint/); assert.deepEqual(x.tables, before);
});

test('pending approval blocks ordinary Finance confirmation and duplicate exception submissions before mutation', async () => {
 const x = fixture({ requests: [requestRow()] });
 for (const body of [{ projectId, revision: 4, amount: '100', confirmed: true },
  { projectId, revision: 4, exception: true, authorizedBy: authorizerId, amount: '100', confirmed: true }]) {
  const response = await x.post(body); assert.equal(response.status, 409); assert.match((await response.json()).error, /awaiting|approv/i);
 }
 assert.deepEqual(x.rpc, []); assert.equal(x.tables.sales_workflows[0].stage, 'signed');
});

test('the latest rejected request remains visible while Finance can submit a new request', async () => {
 const rejected = requestRow(projectId, { status: 'rejected', decided_by: authorizerId, decided_at: '2026-12-05T10:00:00Z', decision_note: 'Collect the first payment.' });
 const x = fixture({ requests: [rejected] }), detail = await (await x.get(`?projectId=${projectId}`)).json();
 assert.equal(detail.canConfirm, true); assert.equal(detail.project.status, 'awaiting_payment');
 assert.equal(detail.exceptionRequest.status, 'rejected'); assert.equal(detail.exceptionRequest.decisionNote, 'Collect the first payment.');
});

test('an Accountant never receives a foreign branch pending request or note', async () => {
 const x = fixture({ role: 'Accountant', branch: 'Rasafa', flows: [workflow(), workflow(otherId, { contract: { ...workflow().contract, branch: 'Karkh' } })],
  requests: [requestRow(), requestRow(otherId, { note: 'PRIVATE_FOREIGN_PENDING_NOTE' })] });
 const response = await x.get(), data = await response.json(); assert.equal(response.status, 200); assert.equal(data.projects.length, 1);
 assert.doesNotMatch(JSON.stringify(data), /PRIVATE_FOREIGN_PENDING_NOTE/);
 assert.ok(x.reads.filter(read => read.table === 'finance_payment_exception_requests').every(read => read.count <= 1));
});

test('Exception authorizer choices contain only active Sales Directors, CFOs and Owners and minimum identity fields', async () => {
 const profiles = ['Sales Director', 'CFO', 'Company Owner', 'Admin', 'Finance Manager', 'Sales Manager'].map((role, index) => ({
  id: `choice-${index}`, full_name: `${role} employee`, username: 'PRIVATE_USERNAME', email: 'PRIVATE_EMAIL', role, is_active: true, status: 'Active',
 }));
 profiles.push({ ...profiles[0], id: 'inactive-director', is_active: false, status: 'Inactive' });
 profiles.push({ ...profiles[0], id: 'unnamed-director', full_name: '   ', username: '   ' });
 const x = fixture({ profiles }); const data = await (await x.get(`?projectId=${projectId}`)).json();
 assert.deepEqual(data.approvers.map(person => person.role).sort(), ['CFO', 'Company Owner', 'Sales Director']);
 assert.ok(data.approvers.every(person => Object.keys(person).sort().join(',') === 'id,name,role'));
 assert.doesNotMatch(JSON.stringify(data.approvers), /PRIVATE_/);
});

test('Haydar is listed as the Sales Director while his technical Admin role is preserved', async () => {
 const profiles = [
  { id: actorId, full_name: 'CFO employee', username: 'cfo', role: 'CFO', is_active: true, status: 'Active' },
  { id: authorizerId, full_name: 'Eng. Haydar Jabbar', username: 'haydar', role: 'Admin', is_active: true, status: 'Active' },
  { id: otherId, full_name: 'Other Admin', username: 'other.admin', role: 'Admin', is_active: true, status: 'Active' },
 ];
 const x = fixture({ profiles, authorizerDesignations: [{ profile_id: authorizerId, authorizer_role: 'Sales Director', assignment_note: 'PRIVATE_ASSIGNMENT_NOTE' }] });
 const before = structuredClone(x.tables);
 const response = await x.get(`?projectId=${projectId}`), data = await response.json();
 assert.equal(response.status, 200);
 assert.deepEqual(data.approvers, [{ id: actorId, name: 'CFO employee', role: 'CFO' }, { id: authorizerId, name: 'Eng. Haydar Jabbar', role: 'Sales Director' }]);
 assert.doesNotMatch(JSON.stringify(data.approvers), /Other Admin|PRIVATE_ASSIGNMENT_NOTE|"Admin"/);
 assert.deepEqual(x.tables, before);
});

for (const state of [{ is_active: false, status: 'Inactive' }, { is_active: true, status: 'Inactive' }]) test('Inactive designated authorizers are excluded', async () => {
 const x = fixture({ profiles: [{ id: authorizerId, full_name: 'Director', username: 'director', role: 'Admin', ...state }],
  authorizerDesignations: [{ profile_id: authorizerId, authorizer_role: 'Sales Director' }] });
 const data = await (await x.get(`?projectId=${projectId}`)).json(); assert.deepEqual(data.approvers, []);
});

test('Native and designated authorizer roles produce one entry per employee with the assigned business title', async () => {
 const x = fixture({ authorizerDesignations: [{ profile_id: actorId, authorizer_role: 'Sales Director' }] });
 const data = await (await x.get(`?projectId=${projectId}`)).json();
 assert.deepEqual(data.approvers, [{ id: actorId, name: 'Finance confirmer', role: 'Sales Director' }]);
});

test('Unavailable authorizer assignments fail closed rather than silently omitting the Sales Director', async () => {
 const x = fixture({ errorAt: 'finance_exception_authorizers' });
 const response = await x.get(`?projectId=${projectId}`); assert.equal(response.status, 500);
 assert.doesNotMatch(JSON.stringify(await response.json()), /PRIVATE_/);
});

for (const amount of [undefined, null, '', '   ', 0, '0', '0.00']) test(`A zero-payment exception (${JSON.stringify(amount)}) records its authorizer and releases to Operations without a receipt`, async () => {
 const x = fixture(); const response = await x.post({ projectId, revision: 4, exception: true, authorizedBy: authorizerId,
  amount, note: '  Payment due next week.  ', confirmed: true, actor: 'forged', authorizedByName: 'forged' });
 const data = await response.json(); assert.equal(response.status, 200);
 assert.equal(data.receipt, null); assert.equal(data.request, undefined);
 assert.equal(data.exception.projectId, projectId); assert.equal(data.exception.authorizedBy, authorizerId);
 assert.equal(data.exception.authorizedByName, 'Director authorizer'); assert.equal(data.exception.recordedBy, actorId);
 assert.equal(data.exception.recordedByName, 'Finance confirmer'); assert.equal(data.exception.note, 'Payment due next week.');
 assert.deepEqual(x.rpc, [{ name: 'finance_direct_exceptions_ready', args: {} }, { name: 'record_finance_payment_exception', args: {
  p_project: projectId, p_revision: 4, p_authorized_by: authorizerId, p_actor: actorId, p_note: 'Payment due next week.', p_amount: null,
 } }]);
 assert.ok(!x.rpc.some(call => call.name === 'request_finance_payment_exception'));
});

for (const note of [undefined, null, '', '   ']) test(`An exception note remains optional (${JSON.stringify(note)})`, async () => {
 const x = fixture({ resultException: exceptionRelease('100', { note: null }) });
 const response = await x.post({ projectId, revision: 4, exception: true, authorizedBy: authorizerId, amount: '100', note, confirmed: true });
 assert.equal(response.status, 200); assert.equal(x.rpc[1].args.p_note, null); assert.equal((await response.json()).exception.note, null);
});

for (const patch of [{ authorizedBy: undefined }, { authorizedBy: 'Director authorizer' }, { note: true }, { note: 'a'.repeat(2001) }, { exception: 'true' }, { confirmed: false }]) test(`Invalid exception input ${Object.keys(patch).join(',')} is rejected before a release`, async () => {
 const x = fixture(); const response = await x.post({ projectId, revision: 4, exception: true, authorizedBy: authorizerId, confirmed: true, ...patch });
 assert.equal(response.status, 400); assert.deepEqual(x.rpc, []); assert.deepEqual(x.reads, []);
});

for (const options of [{ exceptionReady: false }, { exceptionReadinessThrows: true }]) test('An unavailable exception safeguard fails closed', async () => {
 const x = fixture(options); const response = await x.post({ projectId, revision: 4, exception: true, authorizedBy: authorizerId, amount: '100', confirmed: true });
 assert.equal(response.status, 503); assert.ok(x.rpc.every(call => call.name === 'finance_direct_exceptions_ready'));
});

test('An Accountant cannot release an exception for a foreign branch, even with a valid authorizer', async () => {
 const x = fixture({ role: 'Accountant', branch: 'Karkh' });
 const response = await x.post({ projectId, revision: 4, exception: true, authorizedBy: authorizerId, amount: '100', confirmed: true });
 assert.equal(response.status, 404); assert.ok(x.rpc.every(call => call.name === 'accountant_branch_access_ready'));
});

test('An Accountant never receives another branch exception metadata', async () => {
 const x = fixture({ role: 'Accountant', branch: 'Rasafa', flows: [workflow(), workflow(otherId, { contract: { ...workflow().contract, branch: 'Karkh' } })],
  exceptions: [exceptionRow(projectId), exceptionRow(otherId, { note: 'PRIVATE_FOREIGN_NOTE' })] });
 const response = await x.get(), data = await response.json(); assert.equal(data.projects.length, 1);
 assert.doesNotMatch(JSON.stringify(data), /PRIVATE_FOREIGN_NOTE/); assert.ok(x.reads.filter(read => read.table === 'finance_first_payment_exceptions').every(read => read.count <= 1));
});

for (const [code, status] of [['40001',409], ['42501',403], ['22023',400], ['P0002',404]]) test(`Exception release failure ${code} is sanitized`, async () => {
 const x = fixture({ rpcError: { code, message: 'PRIVATE_DATABASE_ERROR' } });
 const response = await x.post({ projectId, revision: 4, exception: true, authorizedBy: authorizerId, amount: '100', confirmed: true });
 assert.equal(response.status, status); assert.doesNotMatch(JSON.stringify(await response.json()), /PRIVATE_/);
});

test('Ambiguous exception results ask Finance to verify saved state before retrying', async () => {
 for (const options of [{ resultException: null }, { rpcThrows: true }]) {
  const x = fixture(options); const response = await x.post({ projectId, revision: 4, exception: true, authorizedBy: authorizerId, amount: '100', confirmed: true });
  assert.equal(response.status, 500); assert.match((await response.json()).error, /Refresh Finance to check/);
 }
});

for (const amount of ['1', '100000.50', 250000, ' 250000.50 ', '500000.01', '750000', '1000000', '1250000.50']) test(`An exception records the actual payment (${JSON.stringify(amount)}) and directly releases to Operations`, async () => {
 const saved = exceptionRelease(amount);
 const x = fixture({ resultException: saved });
 const response = await x.post({ projectId, revision: 4, exception: true, authorizedBy: authorizerId,
  amount, note: saved.note, confirmed: true, actor: 'forged', currency: 'USD' });
 const data = await response.json(); assert.equal(response.status, 200);
 assert.equal(data.request, undefined); assert.equal(data.receipt.amount, Number(amount)); assert.equal(data.receipt.currency, 'IQD');
 assert.equal(data.receipt.confirmedBy, actorId); assert.equal(data.receipt.confirmedAt, data.exception.recordedAt);
 assert.equal(data.exception.recordedBy, actorId); assert.equal(data.exception.authorizedBy, authorizerId);
 assert.equal(data.exception.note, saved.note); assert.equal(data.exception.contractNumber, `CT-${projectId}`);
 assert.deepEqual(x.rpc, [{ name: 'finance_direct_exceptions_ready', args: {} }, { name: 'record_finance_payment_exception', args: {
  p_project: projectId, p_revision: 4, p_authorized_by: authorizerId, p_actor: actorId, p_note: saved.note, p_amount: String(amount).trim(),
 } }]);
 assert.ok(!x.rpc.some(call => call.name === 'request_finance_payment_exception'), 'Saving an exception must not create a pending approval request.');
});

for (const amount of ['-1', '1.234', '0.000', '1e3', '1,000', 'NaN', 'Infinity', '10000000000000', true, {}]) test(`An invalid exception amount (${JSON.stringify(amount)}) never reaches the database`, async () => {
 const x = fixture(); const response = await x.post({ projectId, revision: 4, exception: true, authorizedBy: authorizerId, amount, confirmed: true });
 assert.equal(response.status, 400); assert.deepEqual(x.rpc, []); assert.deepEqual(x.reads, []);
});

test('A partially paid exception stays received while preserving the authorizer and note in queue and detail', async () => {
 const saved = exceptionRow();
 const actualReceipt = receipt(projectId, { amount: '100000.50', confirmed_at: saved.recorded_at });
 const x = fixture({ flows: [workflow(projectId, { stage: 'operations', revision: 5, accepted_at: saved.recorded_at })], receipts: [actualReceipt], exceptions: [saved] });
 const queue = await (await x.get()).json(); const row = queue.projects[0];
 assert.equal(row.status, 'received'); assert.equal(row.receipt.amount, 100000.5); assert.equal(row.exception.authorizedBy, authorizerId);
 assert.equal(row.exception.note, saved.note);
 const response = await x.get(`?projectId=${projectId}`), data = await response.json();
 assert.equal(response.status, 200); assert.equal(data.canConfirm, false); assert.deepEqual(data.approvers, []);
 assert.equal(data.receipt.amount, 100000.5); assert.equal(data.exception.note, saved.note);
});

test('An inconsistent payment and exception pair is not presented as a valid Finance release', async () => {
 const x = fixture({ receipts: [receipt()], exceptions: [exceptionRow()] });
 assert.equal((await x.get()).status, 500);
});

test('Missing or mismatched direct exception results require checking the saved record before retrying', async () => {
 const valid = exceptionRelease('100000.50');
 for (const resultException of [null,
  { ...valid, project_id: otherId }, { ...valid, authorized_by: otherId }, { ...valid, recorded_by: otherId },
  { ...valid, source_workflow_revision: 3 }, { ...valid, workflow_revision: 4 }, { ...valid, contract_number: 'OTHER-CONTRACT' },
  { ...valid, receipt: null }, { ...valid, receipt: { ...valid.receipt, amount: '100' } },
  { ...valid, receipt: { ...valid.receipt, project_id: otherId } },
  { ...valid, receipt: { ...valid.receipt, confirmed_by: otherId } },
  { ...valid, receipt: { ...valid.receipt, source_workflow_revision: 3 } },
  { ...valid, receipt: { ...valid.receipt, contract_number: 'OTHER-CONTRACT' } },
  { ...valid, receipt: { ...valid.receipt, currency: 'USD' } },
  { ...valid, receipt: { ...valid.receipt, confirmed_at: signedAt } }]) {
  const x = fixture({ resultException });
  const response = await x.post({ projectId, revision: 4, exception: true, authorizedBy: authorizerId, amount: '100000.50', note: valid.note, confirmed: true });
  assert.equal(response.status, 500); assert.match((await response.json()).error, /Refresh Finance to check/);
 }
});

test('A zero-payment exception cannot return an invented payment receipt', async () => {
 const x = fixture({ resultException: exceptionRelease('100') });
 const response = await x.post({ projectId, revision: 4, exception: true, authorizedBy: authorizerId, confirmed: true });
 assert.equal(response.status, 500); assert.match((await response.json()).error, /Refresh Finance to check/);
});

test('Finance sums every receipt, applies signed additions, and separates pending added charges', async () => {
 const first = receipt();
 const second = { ...receipt(), id: otherId, amount: '149999.50', note: 'Second actual payment', first_payment: false };
 const signed = { project_id: projectId, document_revision: 1, revision_reason: 'scope_addition', status: 'signed', superseded_at: null,
  signed_at: signedAt, evidence: { method: 'digital', signer: 'Client' }, contract: { ...workflow().contract, number: `CT-${projectId}-R1`, quotation: quote(1200000) } };
 const pending = { ...signed, document_revision: 2, status: 'approved', signed_at: null, evidence: null,
  contract: { ...signed.contract, number: `CT-${projectId}-R2`, quotation: quote(1350000) } };
 const x = fixture({ flows: [workflow(projectId, { revision: 5, stage: 'operations' })], receipts: [first], revisions: [signed, pending], payments: [
  { ...first, id: actorId, note: null, first_payment: true }, second,
 ] });
 const queue = await (await x.get()).json();
 assert.equal(queue.projects[0].contractTotal, 1200000);
 assert.deepEqual(queue.projects[0].balance, { originalTotal: 1000000, actualTotal: 1200000, addedCost: 200000, pendingAddedCost: 150000, totalPaid: 400000, remainingAmount: 800000, installmentCount: 2 });
 const detail = await (await x.get(`?projectId=${projectId}`)).json();
 assert.equal(detail.contract.number, `CT-${projectId}-R1`); assert.equal(detail.documentRevision, 1);
 assert.equal(detail.payments.length, 2); assert.equal(detail.canPrint, true); assert.equal(detail.canRecordPayment, true);
 assert.equal(x.tables.sales_workflows[0].contract.quotation.total, 1000000, 'Finance rewrote the original contract');
});

test('Finance payment endpoint binds amount, project, revision and replay identity to the authenticated accountant', async () => {
 const saved = { ...receipt(), id: otherId, amount: '150000.25', note: 'Partial second installment', first_payment: false };
 const x = fixture({ resultPayment: saved });
 const response = await x.pay({ projectId, revision: 4, paymentId: otherId, amount: '150000.25', note: saved.note, confirmed: true, actor: 'forged' });
 assert.equal(response.status, 200); const data = await response.json(); assert.equal(data.payment.amount, 150000.25);
 assert.deepEqual(x.rpc, [{ name: 'record_finance_project_payment', args: { p_project: projectId, p_revision: 4, p_payment: otherId, p_amount: '150000.25', p_actor: actorId, p_note: saved.note } }]);
});

test('Finance shows the saved installment count on historical signed contracts', async () => {
 const flow = workflow();
 flow.contract = { ...flow.contract, template: 'commercial', agreement2027: { paymentSchedule: Array.from({ length: 6 }, (_, index) => ({ id: String(index), percent: 0, amount: 0 })) } };
 const x = fixture({ flows: [flow] });
 const data = await (await x.get()).json();
 assert.equal(data.projects[0].balance.installmentCount, 6);
});

for (const role of ['Indoor Sales', 'Outdoor Sales', 'Operations Manager', 'Branch Manager']) test(`${role} cannot use the additional payment endpoint`, async () => {
 const x = fixture({ role });
 assert.equal((await x.pay({ projectId, revision: 4, paymentId: otherId, amount: '100', confirmed: true })).status, 403);
 assert.deepEqual(x.reads, []); assert.deepEqual(x.rpc, []);
});

test('an accountant cannot record another branch payment through the new endpoint', async () => {
 const x = fixture({ role: 'Accountant', branch: 'Karkh' });
 assert.equal((await x.pay({ projectId, revision: 4, paymentId: otherId, amount: '100', confirmed: true })).status, 404);
 assert.ok(x.rpc.every(call => call.name === 'accountant_branch_access_ready'));
});

for (const patch of [{ amount: '0' }, { amount: '1.234' }, { confirmed: false }, { paymentId: 'invalid' }, { revision: 0 }, { note: 'a'.repeat(2001) }]) test('invalid subsequent payment is rejected before data access', async () => {
 const x = fixture();
 assert.equal((await x.pay({ projectId, revision: 4, paymentId: otherId, amount: '100', confirmed: true, ...patch })).status, 400);
 assert.deepEqual(x.rpc, []); assert.deepEqual(x.reads, []);
});


for (const paid of ['250000.50', '1000000', '1250000.50']) test(`Operations completion returns a ${Number(paid) >= 1000000 ? 'fully' : 'partially'} paid project to Finance final review while retaining its payments`, async () => {
 const first = receipt(projectId, { amount: paid });
 const x = fixture({ flows: [completedWorkflow()], receipts: [first], completions: [completionRow()] });
 const row = (await (await x.get()).json()).projects[0];
 assert.equal(row.status, 'awaiting_final_payment'); assert.equal(row.receipt.amount, Number(paid));
 assert.equal(row.finalReview.projectId, projectId); assert.equal(row.finalReview.completedAt, completionRow().completed_at);
 assert.equal(row.finalConfirmation, null); assert.equal(row.balance.totalPaid, Number(paid));
 const response = await x.get(`?projectId=${projectId}`), data = await response.json();
 assert.equal(response.status, 200); assert.equal(data.finalReview.completedBy, otherId);
 assert.equal(data.canConfirm, false); assert.equal(data.canRecordPayment, true);
 assert.equal(data.canConfirmFinalPayment, Number(paid) >= 1000000); assert.equal(data.payments.length, 1);
 assert.equal(x.tables.finance_project_payments.length, 1); assert.deepEqual(x.tables.finance_final_payment_confirmations, []);
});

test('a deferred zero-payment exception returns to Finance final review with its original authorization and no invented receipt', async () => {
 const x = fixture({ flows: [completedWorkflow()], exceptions: [exceptionRow()], completions: [completionRow()] });
 const response = await x.get(`?projectId=${projectId}`), data = await response.json();
 assert.equal(response.status, 200); assert.equal(data.project.status, 'awaiting_final_payment');
 assert.equal(data.receipt, null); assert.equal(data.exception.authorizedBy, authorizerId);
 assert.equal(data.project.balance.remainingAmount, 1000000); assert.equal(data.project.balance.totalPaid, 0);
 assert.equal(data.canConfirmFinalPayment, false); assert.equal(data.canRecordPayment, true);
 assert.deepEqual(data.payments, []); assert.deepEqual(x.tables.finance_first_payments, []);
});

test('a fully paid active Operations project needs completion before final Finance review becomes available', async () => {
 const x = fixture({ flows: [completedWorkflow()], receipts: [receipt(projectId, { amount: '1000000' })] });
 const data = await (await x.get(`?projectId=${projectId}`)).json();
 assert.equal(data.project.status, 'received'); assert.equal(data.finalReview, null);
 assert.equal(data.finalConfirmation, null); assert.equal(data.canConfirmFinalPayment, false);
});

test('final Finance confirmation supersedes the old first-payment queue status without adding a payment', async () => {
 const saved = finalConfirmationRow();
 const x = fixture({ flows: [completedWorkflow(projectId, { revision: 7 })], completions: [completionRow()],
  finalConfirmations: [saved], receipts: [receipt(projectId, { amount: '1000000' })] });
 const queue = await (await x.get()).json(); assert.equal(queue.projects[0].status, 'final_payment_confirmed');
 const data = await (await x.get(`?projectId=${projectId}`)).json();
 assert.equal(data.finalConfirmation.confirmedBy, actorId); assert.equal(data.finalConfirmation.totalPaid, 1000000);
 assert.equal(data.finalConfirmation.contractTotal, 1000000); assert.equal(data.finalConfirmation.currency, 'IQD');
 assert.equal(data.canConfirmFinalPayment, false); assert.equal(data.canRecordPayment, true);
 assert.equal(data.payments.length, 1); assert.equal(data.project.balance.totalPaid, 1000000);
});

test('pending exception approval retains its pending status when an Operations completion exists', async () => {
 const x = fixture({ flows: [completedWorkflow()], completions: [completionRow()], requests: [requestRow()], receipts: [receipt(projectId, { amount: '1000000' })] });
 const data = await (await x.get(`?projectId=${projectId}`)).json();
 assert.equal(data.project.status, 'exception_pending'); assert.equal(data.canConfirmFinalPayment, false); assert.equal(data.canRecordPayment, false);
});

test('unsigned additional charges prevent final Finance confirmation even when the current contract is fully paid', async () => {
 const flow = completedWorkflow();
 const pending = { project_id: projectId, document_revision: 1, status: 'approved', revision_reason: 'scope_addition', superseded_at: null,
  signed_at: null, contract: { ...flow.contract, number: `CT-${projectId}-R1`, quotation: quote(1200000) } };
 const x = fixture({ flows: [flow], receipts: [receipt(projectId, { amount: '1000000' })], completions: [completionRow()], revisions: [pending] });
 const data = await (await x.get(`?projectId=${projectId}`)).json();
 assert.equal(data.project.balance.remainingAmount, 0); assert.equal(data.project.balance.pendingAddedCost, 200000);
 assert.equal(data.canConfirmFinalPayment, false);
});

for (const role of ['Admin', 'Finance Manager', 'CFO', 'Finance / Accountant', 'Accountant']) test(`${role} explicitly confirms a settled completed project without creating another receipt`, async () => {
 const x = fixture({ role, branch: 'Rasafa', flows: [completedWorkflow()], completions: [completionRow()], receipts: [receipt(projectId, { amount: '1000000' })] });
 const before = structuredClone(x.tables);
 const response = await x.finalize({ projectId, revision: 6, confirmed: true });
 const data = await response.json(); assert.equal(response.status, 200);
 assert.equal(data.finalConfirmation.projectId, projectId); assert.equal(data.finalConfirmation.confirmedBy, actorId);
 assert.equal(data.finalConfirmation.totalPaid, 1000000); assert.equal(data.receipt, undefined); assert.equal(data.payment, undefined);
 assert.deepEqual(x.rpc.filter(call => call.name === 'confirm_finance_final_payment'), [{ name: 'confirm_finance_final_payment', args: { p_project: projectId, p_revision: 6, p_actor: actorId } }]);
 assert.ok(!x.rpc.some(call => ['confirm_finance_first_payment', 'record_finance_project_payment'].includes(call.name)));
 assert.deepEqual(x.tables, before, 'Final review fabricated a payment or mutated immutable receipt history in application code.');
});

for (const role of ['Indoor Sales', 'Outdoor Sales', 'Operations Manager', 'Project Manager', 'Branch Manager', 'Sales Director', 'Company Owner']) test(`${role} cannot confirm Finance final payment`, async () => {
 const x = fixture({ role });
 assert.equal((await x.finalize({ projectId, revision: 6, confirmed: true })).status, 403);
 assert.deepEqual(x.reads, []); assert.deepEqual(x.rpc, []);
});

test('Accountant cannot inspect or finalize another office completion and final-payment proof', async () => {
 const x = fixture({ role: 'Accountant', branch: 'Karkh', flows: [completedWorkflow()], completions: [completionRow()], finalConfirmations: [finalConfirmationRow()] });
 assert.equal((await x.get(`?projectId=${projectId}`)).status, 404);
 assert.equal((await x.finalize({ projectId, revision: 6, confirmed: true })).status, 404);
 assert.ok(x.rpc.every(call => call.name === 'accountant_branch_access_ready'));
 assert.ok(x.reads.every(read => read.table === 'sales_workflows'));
});

for (const patch of [{ projectId: 'invalid' }, { revision: 0 }, { revision: '6' }, { revision: 1.5 }, { confirmed: false }, { confirmed: 'true' }, { actor: 'forged' }, { amount: '1000000' }, { contractTotal: 1 }]) test(`malformed final Finance confirmation ${JSON.stringify(patch)} cannot reach the database`, async () => {
 const x = fixture(); assert.equal((await x.finalize({ projectId, revision: 6, confirmed: true, ...patch })).status, 400);
 assert.deepEqual(x.reads, []); assert.deepEqual(x.rpc, []);
});

for (const options of [{ finalReady: false }, { finalReadinessThrows: true }]) test('unavailable final-review database safeguards fail closed', async () => {
 const x = fixture({ ...options, flows: [completedWorkflow()], completions: [completionRow()], receipts: [receipt(projectId, { amount: '1000000' })] });
 assert.equal((await x.finalize({ projectId, revision: 6, confirmed: true })).status, 503);
 assert.ok(!x.rpc.some(call => call.name === 'confirm_finance_final_payment'));
});

for (const [code, status] of [['40001', 409], ['23505', 409], ['42501', 403], ['22023', 400], ['P0002', 404], ['PGRST202', 503], ['XX000', 500]]) test(`final-review failure ${code} is sanitized and mapped to ${status}`, async () => {
 const x = fixture({ flows: [completedWorkflow()], completions: [completionRow()], receipts: [receipt(projectId, { amount: '1000000' })], rpcError: { code, message: 'PRIVATE_DATABASE_ERROR' } });
 const response = await x.finalize({ projectId, revision: 6, confirmed: true });
 assert.equal(response.status, status); assert.doesNotMatch(JSON.stringify(await response.json()), /PRIVATE_/);
});

test('final-review results must match the project, contract, workflow revision, authenticated confirmer and settled balance', async () => {
 const valid = { ...finalConfirmationRow(), workflow_revision: 7 };
 for (const resultFinalConfirmation of [null, { ...valid, project_id: otherId }, { ...valid, contract_number: 'OTHER-CONTRACT' },
  { ...valid, confirmed_by: otherId }, { ...valid, source_workflow_revision: 5 }, { ...valid, workflow_revision: 6 },
  { ...valid, contract_total: '900000' }, { ...valid, total_paid: '900000' }, { ...valid, currency: 'USD' }, { ...valid, confirmed_at: 'invalid' }]) {
  const x = fixture({ flows: [completedWorkflow()], completions: [completionRow()], receipts: [receipt(projectId, { amount: '1000000' })], resultFinalConfirmation });
  const response = await x.finalize({ projectId, revision: 6, confirmed: true });
  assert.equal(response.status, 500); assert.match((await response.json()).error, /Refresh Finance/i);
 }
});

for (const [reason, options, revision, status] of [
 ['remaining balance', { completions: [completionRow()], receipts: [receipt()] }, 6, 400],
 ['missing completion', { receipts: [receipt(projectId, { amount: '1000000' })] }, 6, 409],
 ['pending exception', { completions: [completionRow()], receipts: [receipt(projectId, { amount: '1000000' })], requests: [requestRow()] }, 6, 409],
 ['stale workflow', { completions: [completionRow()], receipts: [receipt(projectId, { amount: '1000000' })] }, 5, 409],
 ['already confirmed', { completions: [completionRow()], receipts: [receipt(projectId, { amount: '1000000' })], finalConfirmations: [finalConfirmationRow()], flows: [completedWorkflow(projectId, { revision: 7 })] }, 7, 409],
]) test(`Finance cannot close final review with ${reason}`, async () => {
 const x = fixture({ flows: [completedWorkflow()], ...options });
 const response = await x.finalize({ projectId, revision, confirmed: true });
 assert.equal(response.status, status); assert.ok(!x.rpc.some(call => call.name === 'confirm_finance_final_payment'));
});

test('Finance final review cannot bypass an unsigned charge after full payment', async () => {
 const flow = completedWorkflow();
 const x = fixture({ flows: [flow], receipts: [receipt(projectId, { amount: '1000000' })], completions: [completionRow()], revisions: [
  { project_id: projectId, document_revision: 1, status: 'pending_approval', revision_reason: 'scope_addition', superseded_at: null,
   signed_at: null, contract: { ...flow.contract, number: `CT-${projectId}-R1`, quotation: quote(1100000) } },
 ] });
 assert.equal((await x.finalize({ projectId, revision: 6, confirmed: true })).status, 409);
 assert.ok(!x.rpc.some(call => call.name === 'confirm_finance_final_payment'));
});

test('Finance records a payment above 50% toward a returned project without prematurely confirming its final review', async () => {
 const payment = { ...receipt(projectId, { amount: '600000', source_workflow_revision: 6 }), id: otherId, first_payment: false, note: 'Final balance installment' };
 const x = fixture({ flows: [completedWorkflow()], completions: [completionRow()], receipts: [receipt()], resultPayment: payment });
 const response = await x.pay({ projectId, revision: 6, paymentId: otherId, amount: '600000', note: payment.note, confirmed: true });
 assert.equal(response.status, 200); assert.equal((await response.json()).payment.amount, 600000);
 assert.ok(x.rpc.some(call => call.name === 'record_finance_project_payment'));
 assert.ok(!x.rpc.some(call => call.name === 'confirm_finance_final_payment'));
 assert.deepEqual(x.tables.finance_final_payment_confirmations, []);
});

for (const table of ['operations_project_completions', 'finance_final_payment_confirmations']) test(`Finance fails closed if ${table} cannot be verified`, async () => {
 const x = fixture({ flows: [completedWorkflow()], completions: [completionRow()], receipts: [receipt(projectId, { amount: '1000000' })], errorAt: table });
 const response = await x.get(`?projectId=${projectId}`);
 assert.equal(response.status, 500); assert.doesNotMatch(JSON.stringify(await response.json()), /PRIVATE_/);
});

for (const completion of [completionRow(projectId, { contract_number: 'OTHER-CONTRACT' }), completionRow(projectId, { completed_at: 'invalid' }),
 completionRow(projectId, { source_workflow_revision: 6 }), completionRow(projectId, { completed_by: 'invalid' })]) test('invalid or stale Operations completion proof cannot enable Finance final review', async () => {
 const x = fixture({ flows: [completedWorkflow()], completions: [completion], receipts: [receipt(projectId, { amount: '1000000' })] });
 assert.equal((await x.get(`?projectId=${projectId}`)).status, 500);
 assert.equal((await x.finalize({ projectId, revision: 6, confirmed: true })).status, 500);
 assert.ok(!x.rpc.some(call => call.name === 'confirm_finance_final_payment'));
});

test('final Finance review uses the latest signed amendment total and preserves the original completion contract identity', async () => {
 const flow = completedWorkflow(), first = receipt(projectId, { amount: '1000000' });
 const addition = { project_id: projectId, document_revision: 1, status: 'signed', revision_reason: 'scope_addition', superseded_at: null,
  signed_at: '2026-12-10T10:00:00Z', contract: { ...flow.contract, number: `CT-${projectId}-R1`, quotation: quote(1200000) } };
 const x = fixture({ flows: [flow], completions: [completionRow()], receipts: [first], revisions: [addition], payments: [
  { ...first, id: actorId, first_payment: true, note: null },
  { ...receipt(projectId, { amount: '200000', source_workflow_revision: 6 }), id: otherId, first_payment: false, note: 'Signed addition paid' },
 ], resultFinalConfirmation: { ...finalConfirmationRow(projectId, { contract_total: '1200000', total_paid: '1200000' }), workflow_revision: 7 } });
 const detailResponse = await x.get(`?projectId=${projectId}`), detail = await detailResponse.json();
 assert.equal(detailResponse.status, 200); assert.equal(detail.contract.number, `CT-${projectId}-R1`);
 assert.equal(detail.project.contractTotal, 1200000); assert.equal(detail.finalReview.contractNumber, `CT-${projectId}`);
 assert.equal(detail.canConfirmFinalPayment, true);
 const response = await x.finalize({ projectId, revision: 6, confirmed: true }), result = await response.json();
 assert.equal(response.status, 200); assert.equal(result.finalConfirmation.contractNumber, `CT-${projectId}`);
 assert.equal(result.finalConfirmation.totalPaid, 1200000); assert.equal(x.tables.finance_project_payments.length, 2);
});


test('Accountant records the reported 23,403,000 payment against a 17,250,576 contract and preserves the overpayment', async () => {
 const flow = workflow(); flow.contract.quotation.total = 17250576;
 const first = receipt(projectId, { amount: '23403000' });
 const x = fixture({ role: 'Accountant', branch: 'Rasafa', flows: [flow], resultReceipt: first });
 const response = await x.post({ projectId, revision: 4, amount: '23403000', confirmed: true });
 assert.equal(response.status, 200); assert.equal((await response.json()).receipt.amount, 23403000);
 x.tables.sales_workflows[0].stage = 'operations'; x.tables.sales_workflows[0].revision = 5;
 x.tables.finance_first_payments.push(first);
 x.tables.finance_project_payments.push({ ...first, id: otherId, first_payment: true, note: null });
 const detail = await (await x.get(`?projectId=${projectId}`)).json();
 assert.equal(detail.project.contractTotal, 17250576); assert.equal(detail.project.balance.totalPaid, 23403000);
 assert.equal(detail.project.balance.remainingAmount, -6152424); assert.equal(detail.canRecordPayment, true);
});

for (const paid of ['1000000', '1250000.50']) test(`Finance records additional money when current receipts already total ${paid}`, async () => {
 const payment = { ...receipt(projectId, { amount: '250000', source_workflow_revision: 6 }), id: otherId, first_payment: false, note: 'Actual additional money received' };
 const x = fixture({ flows: [completedWorkflow()], completions: [completionRow()], receipts: [receipt(projectId, { amount: paid })], resultPayment: payment });
 const detail = await (await x.get(`?projectId=${projectId}`)).json();
 assert.equal(detail.canRecordPayment, true);
 const response = await x.pay({ projectId, revision: 6, paymentId: otherId, amount: '250000', note: payment.note, confirmed: true });
 assert.equal(response.status, 200); assert.equal((await response.json()).payment.amount, 250000);
});

test('overpaid completed work can be explicitly confirmed while retaining the actual paid total', async () => {
 const first = receipt(projectId, { amount: '1250000.50' });
 const saved = { ...finalConfirmationRow(projectId, { total_paid: first.amount }), workflow_revision: 7 };
 const x = fixture({ flows: [completedWorkflow()], completions: [completionRow()], receipts: [first], resultFinalConfirmation: saved });
 const before = structuredClone(x.tables.finance_project_payments);
 const detail = await (await x.get(`?projectId=${projectId}`)).json();
 assert.equal(detail.project.balance.remainingAmount, -250000.5); assert.equal(detail.canConfirmFinalPayment, true);
 const response = await x.finalize({ projectId, revision: 6, confirmed: true });
 assert.equal(response.status, 200); assert.equal((await response.json()).finalConfirmation.totalPaid, 1250000.5);
 assert.deepEqual(x.tables.finance_project_payments, before);
});

test('a payment after final confirmation preserves the immutable historical confirmation and current overpayment', async () => {
 const first = receipt(projectId, { amount: '1000000' });
 const later = { ...receipt(projectId, { amount: '250000', source_workflow_revision: 7 }), id: otherId, first_payment: false, note: null };
 const saved = finalConfirmationRow();
 const x = fixture({ flows: [completedWorkflow(projectId, { revision: 7 })], completions: [completionRow()], finalConfirmations: [saved], receipts: [first], resultPayment: later });
 const response = await x.pay({ projectId, revision: 7, paymentId: otherId, amount: '250000', confirmed: true });
 assert.equal(response.status, 200);
 x.tables.finance_project_payments.push(later);
 const detail = await (await x.get(`?projectId=${projectId}`)).json();
 assert.equal(detail.project.status, 'final_payment_confirmed'); assert.equal(detail.project.balance.totalPaid, 1250000);
 assert.equal(detail.project.balance.remainingAmount, -250000); assert.equal(detail.finalConfirmation.totalPaid, 1000000);
 assert.equal(detail.canRecordPayment, true); assert.deepEqual(x.tables.finance_final_payment_confirmations, [saved]);
});

test('corrected payment history exposes revised totals and its original amount without changing original confirmation metadata', async () => {
 const paymentId = 'bbbbbbbb-bbbb-4bbb-8bbb-000000000000';
 const first = receipt(projectId, { amount: '1250000.50' });
 const payment = { ...first, id: paymentId, first_payment: true, note: 'Corrected actual payment', edit_revision: 1 };
 const correction = { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', payment_id: paymentId, project_id: projectId,
  previous_amount: '250000.50', amount: '1250000.50', previous_note: null, note: payment.note,
  edited_by: actorId, edited_at: '2026-12-17T10:00:00Z', source_workflow_revision: 5,
  previous_edit_revision: 0, edit_revision: 1, final_payment_reopened: false };
 const x = fixture({ flows: [completedWorkflow()], receipts: [first], payments: [payment], paymentEdits: [correction] });
 const response = await x.get(`?projectId=${projectId}`), data = await response.json();
 assert.equal(response.status, 200); assert.equal(data.project.balance.totalPaid, 1250000.5);
 assert.equal(data.project.balance.remainingAmount, -250000.5); assert.equal(data.payments[0].editRevision, 1);
 assert.equal(data.payments[0].confirmedAt, first.confirmed_at); assert.equal(data.payments[0].confirmedBy, first.confirmed_by);
 assert.equal(data.payments[0].edits[0].previousAmount, 250000.5); assert.equal(data.payments[0].edits[0].amount, 1250000.5);
 assert.equal(data.payments[0].edits[0].editedByName, 'Finance confirmer');
 assert.equal(data.canEditPayments, true);
});

test('payment correction history failures do not silently hide previous amounts', async () => {
 const first = receipt(), payment = { ...first, id: otherId, first_payment: true, note: null, edit_revision: 1 };
 const x = fixture({ flows: [completedWorkflow()], receipts: [first], payments: [payment], errorAt: 'finance_payment_edits' });
 const response = await x.get(`?projectId=${projectId}`);
 assert.equal(response.status, 500); assert.doesNotMatch(JSON.stringify(await response.json()), /PRIVATE_/);
});

test('a corrected unpaid project returns to final Finance review while the original final snapshot remains stored', async () => {
 const original = finalConfirmationRow();
 const flow = completedWorkflow(projectId, { revision: 8 }); flow.project.workflow_status = 'final_payment_requested';
 const x = fixture({ flows: [flow], receipts: [receipt(projectId, { amount: '400000' })],
  completions: [completionRow()], finalConfirmations: [original] });
 const response = await x.get(`?projectId=${projectId}`), data = await response.json();
 assert.equal(response.status, 200); assert.equal(data.project.status, 'awaiting_final_payment');
 assert.equal(data.finalConfirmation, null); assert.equal(data.project.balance.remainingAmount, 600000);
 assert.equal(data.canConfirmFinalPayment, false); assert.deepEqual(x.tables.finance_final_payment_confirmations, [original]);
});

test('the latest immutable reconfirmation is shown after an edited project is paid and confirmed again', async () => {
 const original = finalConfirmationRow(), latest = { ...finalConfirmationRow(projectId, { source_workflow_revision: 9,
  confirmed_at: '2026-12-17T11:00:00Z', total_paid: '1100000' }), id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee' };
 const flow = completedWorkflow(projectId, { revision: 10 }); flow.project.workflow_status = 'final_payment_received';
 const x = fixture({ flows: [flow], receipts: [receipt(projectId, { amount: '1100000' })],
  completions: [completionRow()], finalConfirmations: [original], reconfirmations: [latest] });
 const response = await x.get(`?projectId=${projectId}`), data = await response.json();
 assert.equal(response.status, 200); assert.equal(data.project.status, 'final_payment_confirmed');
 assert.equal(data.finalConfirmation.revision, 9); assert.equal(data.finalConfirmation.totalPaid, 1100000);
 assert.equal(data.finalConfirmation.confirmedAt, latest.confirmed_at);
 assert.deepEqual(x.tables.finance_final_payment_confirmations, [original]);
});

const valueSaveBody = { projectId, revision: 4, valueId: otherId, amount: '1200000', confirmed: true };

test('an actual contract value must be saved before Finance can receive a first payment', async () => {
 const x = fixture({ contractValues: [] });
 const response = await x.get(`?projectId=${projectId}`), detail = await response.json();
 assert.equal(response.status, 200);
 assert.equal(detail.project.actualContractValue, null); assert.equal(detail.project.balance.actualTotal, null);
 assert.equal(detail.canConfirm, false); assert.equal(detail.canSetContractValue, true); assert.deepEqual(detail.contractValues, []);
 const payment = await x.post({ projectId, revision: 4, amount: '100', confirmed: true });
 assert.equal(payment.status, 409); assert.match((await payment.json()).error, /actual contract value/i);
 assert.ok(!x.rpc.some(call => call.name === 'confirm_finance_first_payment'));
});

for (const amount of [undefined, '100000.50']) test(`a direct exception ${amount ? 'with a partial payment' : 'without a payment'} requires the actual contract value first`, async () => {
 const x = fixture({ contractValues: [] });
 const response = await x.post({ projectId, revision: 4, exception: true, authorizedBy: authorizerId, amount, confirmed: true });
 assert.equal(response.status, 409); assert.match((await response.json()).error, /actual contract value/i);
 assert.ok(!x.rpc.some(call => call.name === 'record_finance_payment_exception'));
});

test('historical Operations contracts keep their balances but need an actual value before another payment', async () => {
 const x = fixture({ flows: [completedWorkflow()], receipts: [receipt()], contractValues: [] });
 const detail = await (await x.get(`?projectId=${projectId}`)).json();
 assert.equal(detail.project.balance.remainingAmount, 749999.5); assert.equal(detail.payments.length, 1);
 assert.equal(detail.canRecordPayment, false); assert.equal(detail.canSetContractValue, true);
 const response = await x.pay({ projectId, revision: 6, paymentId: otherId, amount: '100', confirmed: true });
 assert.equal(response.status, 409); assert.match((await response.json()).error, /actual contract value/i);
 assert.ok(!x.rpc.some(call => call.name === 'record_finance_project_payment'));
});

test('final settlement requires a saved actual value even when historical payments cover the signed total', async () => {
 const x = fixture({ flows: [completedWorkflow()], receipts: [receipt(projectId, { amount: '1000000' })], completions: [completionRow()], contractValues: [] });
 const detail = await (await x.get(`?projectId=${projectId}`)).json();
 assert.equal(detail.canConfirmFinalPayment, false);
 const response = await x.finalize({ projectId, revision: 6, confirmed: true });
 assert.equal(response.status, 409); assert.match((await response.json()).error, /actual contract value/i);
 assert.ok(!x.rpc.some(call => call.name === 'confirm_finance_final_payment'));
});

test('Finance uses the actual contract value for balances while retaining the signed quotation and every payment', async () => {
 const saved = contractValueRow(projectId, { amount: '1400000.75', note: 'Two extra openings and a section' });
 const x = fixture({ flows: [completedWorkflow()], receipts: [receipt()], contractValues: [saved] });
 const before = structuredClone(x.tables);
 const summary = (await (await x.get()).json()).projects[0];
 assert.equal(summary.contractTotal, 1000000); assert.equal(summary.actualContractValue.amount, 1400000.75);
 assert.equal(summary.balance.actualTotal, 1400000.75); assert.equal(summary.balance.totalPaid, 250000.5);
 assert.equal(summary.balance.remainingAmount, 1150000.25);
 const detail = await (await x.get(`?projectId=${projectId}`)).json();
 assert.equal(detail.contract.quotation.total, 1000000); assert.equal(detail.payments.length, 1);
 assert.equal(detail.contractValues[0].note, saved.note); assert.equal(detail.contractValues[0].recordedByName, 'Finance confirmer');
 assert.deepEqual(x.tables, before);
});

test('Finance retains actual value changes in revision order even when history responses are capped', async () => {
 const flow = completedWorkflow(projectId, { revision: 13 });
 const values = [
  contractValueRow(projectId, { id: authorizerId, amount: '1200000', previous_amount: '1000000', source_workflow_revision: 10 }),
  contractValueRow(projectId, { id: otherId, amount: '1500000', previous_amount: '1200000', source_workflow_revision: 12 }),
  contractValueRow(projectId, { amount: '1000000', source_workflow_revision: 9 }),
 ];
 const x = fixture({ flows: [flow], contractValues: values, valueCap: 1 });
 const response = await x.get(`?projectId=${projectId}`), detail = await response.json();
 assert.equal(response.status, 200); assert.equal(detail.project.actualContractValue.id, otherId);
 assert.deepEqual(detail.contractValues.map(value => value.revision), [12, 10, 9]);
 assert.deepEqual(detail.contractValues.map(value => value.previousAmount), [1200000, 1000000, null]);
 assert.equal(detail.project.balance.remainingAmount, 1500000);
 assert.ok(x.reads.filter(read => read.table === 'finance_contract_values').length >= 3);
});

test('raising the actual value returns a completed unpaid project to Finance review without rewriting its final receipt', async () => {
 const original = finalConfirmationRow(), flow = completedWorkflow(projectId, { revision: 9 });
 flow.project.workflow_status = 'final_payment_requested';
 const x = fixture({ flows: [flow], completions: [completionRow()], finalConfirmations: [original],
  receipts: [receipt(projectId, { amount: '1000000' })], contractValues: [contractValueRow(projectId, { amount: '1300000', source_workflow_revision: 8 })] });
 const detail = await (await x.get(`?projectId=${projectId}`)).json();
 assert.equal(detail.project.status, 'awaiting_final_payment'); assert.equal(detail.finalConfirmation, null);
 assert.equal(detail.project.balance.remainingAmount, 300000); assert.equal(detail.canConfirmFinalPayment, false);
 assert.deepEqual(x.tables.finance_final_payment_confirmations, [original]);
});

test('final Finance confirmation verifies the actual total rather than the signed quotation total', async () => {
 const x = fixture({ flows: [completedWorkflow()], receipts: [receipt(projectId, { amount: '1400000' })], completions: [completionRow()],
  contractValues: [contractValueRow(projectId, { amount: '1400000' })],
  resultFinalConfirmation: { ...finalConfirmationRow(projectId, { contract_total: '1400000', total_paid: '1400000' }), workflow_revision: 7 } });
 const detail = await (await x.get(`?projectId=${projectId}`)).json();
 assert.equal(detail.project.contractTotal, 1000000); assert.equal(detail.canConfirmFinalPayment, true);
 const response = await x.finalize({ projectId, revision: 6, confirmed: true });
 assert.equal(response.status, 200); assert.equal((await response.json()).finalConfirmation.contractTotal, 1400000);
});

for (const role of ['Admin', 'Finance Manager', 'CFO', 'Finance / Accountant', 'Accountant']) test(`${role} saves the actual contract value through an audited transaction`, async () => {
 const x = fixture({ role }); const before = structuredClone(x.tables.sales_workflows);
 const response = await x.setValue({ ...valueSaveBody, amount: ' 1200000 ' });
 assert.equal(response.status, 200); const data = await response.json();
 assert.equal(data.ok, true); assert.equal(data.value.amount, 1200000); assert.equal(data.value.recordedBy, actorId);
 assert.equal(data.value.recordedByName, 'Finance confirmer'); assert.equal(data.value.revision, 4);
 assert.deepEqual(x.rpc.filter(call => call.name === 'record_finance_contract_value'), [{ name: 'record_finance_contract_value', args: {
  p_project: projectId, p_revision: 4, p_value: otherId, p_amount: '1200000', p_actor: actorId, p_note: null,
 } }]);
 assert.deepEqual(x.tables.sales_workflows, before);
 assert.equal(response.headers.get('Cache-Control'), 'private, no-store'); assert.equal(response.headers.get('X-Alumex-Actor'), actorId);
});

test('actual value notes and decimal amounts are preserved without silent rounding', async () => {
 const saved = { ...contractValueRow(projectId, { id: otherId, amount: '1200000.25', previous_amount: '1000000', note: 'Added openings', source_workflow_revision: 4 }), workflow_revision: 5 };
 const x = fixture({ resultValue: saved });
 const response = await x.setValue({ ...valueSaveBody, amount: '1200000.25', note: '  Added openings  ' });
 assert.equal(response.status, 200); assert.equal((await response.json()).value.amount, 1200000.25);
 assert.equal(x.rpc.find(call => call.name === 'record_finance_contract_value').args.p_note, 'Added openings');
});

for (const amount of [undefined, null, '', '0', '0.00', '-1', '1.234', '1e3', '1,000', 'Infinity', 'NaN', '10000000000000', {}, true]) test(`invalid actual contract value ${JSON.stringify(amount)} never accesses Finance data`, async () => {
 const x = fixture(); const response = await x.setValue({ ...valueSaveBody, amount });
 assert.equal(response.status, 400); assert.deepEqual(x.reads, []); assert.deepEqual(x.rpc, []);
});

for (const patch of [{ projectId: 'invalid' }, { valueId: 'invalid' }, { revision: 0 }, { revision: 1.5 }, { revision: '4' },
 { confirmed: false }, { confirmed: 'true' }, { note: 'a'.repeat(2001) }, { actor: authorizerId }, { currency: 'USD' }]) test(`invalid actual value request ${JSON.stringify(patch)} fails before data access`, async () => {
 const x = fixture(); assert.equal((await x.setValue({ ...valueSaveBody, ...patch })).status, 400);
 assert.deepEqual(x.reads, []); assert.deepEqual(x.rpc, []);
});

for (const role of ['Indoor Sales', 'Outdoor Sales', 'Sales Director', 'Company Owner', 'Operations Manager', 'Branch Manager']) test(`${role} cannot set the actual contract value`, async () => {
 const x = fixture({ role }); assert.equal((await x.setValue(valueSaveBody)).status, 403);
 assert.deepEqual(x.reads, []); assert.deepEqual(x.rpc, []);
});

test('an accountant cannot set an actual value for another issuing branch', async () => {
 const x = fixture({ role: 'Accountant', branch: 'Karkh' });
 assert.equal((await x.setValue(valueSaveBody)).status, 404);
 assert.ok(!x.rpc.some(call => call.name === 'record_finance_contract_value'));
 assert.ok(x.reads.every(read => read.table === 'sales_workflows'));
});

for (const options of [{ contractValueReady: false }, { contractValueReadinessThrows: true }]) test('actual values cannot be saved before the audited database transaction is ready', async () => {
 const x = fixture(options); const response = await x.setValue(valueSaveBody);
 assert.equal(response.status, 503); assert.doesNotMatch(JSON.stringify(await response.json()), /PRIVATE_/);
 assert.ok(!x.rpc.some(call => call.name === 'record_finance_contract_value'));
});

test('pending payment exceptions prevent changes to their contract value', async () => {
 const x = fixture({ requests: [requestRow()] });
 const detail = await (await x.get(`?projectId=${projectId}`)).json();
 assert.equal(detail.canSetContractValue, false);
 const response = await x.setValue(valueSaveBody);
 assert.equal(response.status, 409); assert.ok(!x.rpc.some(call => call.name === 'record_finance_contract_value'));
});

for (const [code, status] of [['40001', 409], ['23505', 409], ['42501', 403], ['22023', 400], ['42P01', 503], ['PGRST202', 503], ['P0002', 404], ['XX000', 500]]) test(`actual value save failure ${code} returns ${status} without leaking private details`, async () => {
 const x = fixture({ rpcError: { code, message: 'PRIVATE_DATABASE_ERROR' } });
 const response = await x.setValue(valueSaveBody);
 assert.equal(response.status, status); assert.doesNotMatch(JSON.stringify(await response.json()), /PRIVATE_/);
 assert.equal(x.rpc.filter(call => call.name === 'record_finance_contract_value').length, 1);
});

test('replaying an actual value request retains the same transaction identity', async () => {
 const x = fixture();
 for (let attempt = 0; attempt < 2; attempt++) assert.equal((await x.setValue(valueSaveBody)).status, 200);
 const mutations = x.rpc.filter(call => call.name === 'record_finance_contract_value');
 assert.equal(mutations.length, 2); assert.deepEqual(mutations[0].args, mutations[1].args);
});

for (const patch of [{ id: actorId }, { project_id: otherId }, { amount: '1300000' }, { currency: 'USD' },
 { contract_number: 'OTHER-CONTRACT' }, { recorded_by: authorizerId }, { recorded_at: 'invalid' }, { source_workflow_revision: 3 },
 { workflow_revision: 4 }, { note: 'Different note' }]) test('an inconsistent saved actual value asks Finance to verify its record before retrying', async () => {
 const valid = { ...contractValueRow(projectId, { id: otherId, amount: '1200000', previous_amount: '1000000', source_workflow_revision: 4 }), workflow_revision: 5 };
 const x = fixture({ resultValue: { ...valid, ...patch } }); const response = await x.setValue(valueSaveBody);
 assert.equal(response.status, 500); assert.match((await response.json()).error, /Refresh Finance/i);
});

test('an interrupted actual value save asks Finance to check for the saved value before retrying', async () => {
 const x = fixture({ rpcThrows: true }); const response = await x.setValue(valueSaveBody);
 assert.equal(response.status, 500); assert.match((await response.json()).error, /Refresh Finance/i);
 assert.doesNotMatch(JSON.stringify(await (await x.get()).json()), /PRIVATE_/);
});

test('actual value history failures do not silently fall back to the signed contract balance', async () => {
 const x = fixture({ errorAt: 'finance_contract_values' }); const response = await x.get(`?projectId=${projectId}`);
 assert.equal(response.status, 500); assert.doesNotMatch(JSON.stringify(await response.json()), /PRIVATE_/);
});

test('an accountant receives only actual values for contracts issued by their office', async () => {
 const foreign = workflow(otherId); foreign.contract.branch = 'Karkh';
 const x = fixture({ role: 'Accountant', branch: 'Rasafa', flows: [workflow(), foreign], contractValues: [
  contractValueRow(), contractValueRow(otherId, { id: otherId, amount: '9000000', note: 'PRIVATE_FOREIGN_ACTUAL_VALUE_NOTE' }),
 ] });
 const response = await x.get(), data = await response.json();
 assert.equal(response.status, 200); assert.deepEqual(data.projects.map(project => project.id), [projectId]);
 assert.equal(data.projects[0].actualContractValue.amount, 1000000);
 assert.doesNotMatch(JSON.stringify(data), /PRIVATE_FOREIGN_ACTUAL_VALUE_NOTE|9000000/);
 assert.ok(x.reads.filter(read => read.table === 'finance_contract_values').every(read => read.count <= 1));
});

for (const patch of [{ id: 'invalid' }, { amount: '-1' }, { amount: '1.234' }, { amount: 'Infinity' },
 { recorded_by: 'invalid' }, { recorded_at: 'invalid' }, { source_workflow_revision: 4 }, { source_workflow_revision: 0 },
 { currency: 'USD' }, { contract_number: 'OTHER-CONTRACT' }, { previous_amount: '900000' }]) test('invalid or incomplete actual value history cannot enable payment recording', async () => {
 const x = fixture({ contractValues: [contractValueRow(projectId, patch)] });
 const response = await x.get(`?projectId=${projectId}`);
 assert.equal(response.status, 500);
 assert.ok(!x.rpc.some(call => call.name === 'confirm_finance_first_payment'));
});

test('duplicate source revisions in actual value history cannot select an arbitrary total', async () => {
 const x = fixture({ contractValues: [contractValueRow(), contractValueRow(projectId, { id: otherId, amount: '1200000' })] });
 assert.equal((await x.get(`?projectId=${projectId}`)).status, 500);
});
