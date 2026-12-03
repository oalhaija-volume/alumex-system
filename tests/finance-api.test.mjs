import assert from 'node:assert/strict';
import test from 'node:test';
import { typeScriptModules } from './helpers/load-typescript-module.mjs';

const actorId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const projectId = '11111111-1111-4111-8111-111111111111';
const otherId = '22222222-2222-4222-8222-222222222222';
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

function fixture({ role = 'CFO', authStatus, serviceAvailable = true, flows = [workflow()], receipts = [], errorAt,
  rpcError, rpcThrows = false, cap = Infinity, receiptCap = Infinity, resultReceipt = receipt() } = {}) {
  const reads = [], rpc = [], downloads = [], authCalls = [];
  const tables = { sales_workflows: flows, finance_first_payments: receipts, profiles: [{ id: actorId, full_name: 'Finance confirmer', username: 'finance' }] };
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
          }).slice(start, end + 1).slice(0, table === 'sales_workflows' ? cap : table === 'finance_first_payments' ? receiptCap : Infinity);
          reads.push({ table, columns, start, end, count: source.length });
          const error = table === errorAt ? { code: '42501', message: 'PRIVATE_DATABASE_ERROR' } : null;
          const selected = source.map(row => projection(row, columns));
          return Promise.resolve({ data: error ? null : single ? selected[0] ?? null : selected, error }).then(resolve, reject);
        },
      };
    },
    async rpc(name, args) { rpc.push({ name, args }); if (rpcThrows) throw new Error('PRIVATE_TRANSPORT_ERROR'); return { data: rpcError ? null : resultReceipt, error: rpcError ?? null }; },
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
        : { ok: true, role, user: { id: actorId }, profile: { full_name: 'Finance confirmer', username: 'finance' } };
    } },
    '@/lib/supabase/admin': { createAdminClient: id => { assert.equal(id, actorId); return admin; } },
    '@/lib/supabase/config': { hasSupabaseServiceRoleKey: () => serviceAvailable },
  });
  const route = load('app/api/finance/route');
  return { reads, rpc, downloads, authCalls, tables, load, get: (query = '') => route.GET(new Request(`http://localhost:3003/api/finance${query}`)),
    post: body => route.POST(new Request('http://localhost:3003/api/finance', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })) };
}

for (const role of ['Admin', 'Finance Manager', 'Accountant', 'CFO', 'Finance / Accountant']) test(`${role} receives a central Finance queue from frozen signed contracts`, async () => {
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
  assert.equal(data.canConfirm, true); assert.equal(data.signedCopyAvailable, true);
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
  const x = fixture(); const response = await x.get(`?projectId=${projectId}&download=signed`);
  assert.equal(response.status, 200); assert.equal(await response.text(), 'SAVED_SIGNED_FILE');
  assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.deepEqual(x.downloads, [`${projectId}/signed.pdf`]);
  for (const path of [`${otherId}/signed.pdf`, `${projectId}/../file.pdf`, `${projectId}/%2e%2e%2ffile.pdf`, `${projectId}/`]) {
    const invalid = fixture({ flows: [workflow(projectId, { evidence: { method: 'upload', path, signer: 'Signer' } })] });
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
  assert.deepEqual(x.reads, []); assert.doesNotMatch(JSON.stringify(data), /quotation|evidence|contractTotal/);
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

for (const table of ['sales_workflows', 'finance_first_payments', 'profiles']) test(`Finance ${table} errors fail closed instead of hiding missing receipts`, async () => {
  const x = fixture({ errorAt: table, receipts: [receipt()] }); const response = await x.get();
  assert.equal(response.status, 500); assert.doesNotMatch(JSON.stringify(await response.json()), /PRIVATE_/);
});
