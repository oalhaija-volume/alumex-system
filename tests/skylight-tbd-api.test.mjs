import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

function modules(dependencies = {}) {
  const cache = new Map();
  function load(url) {
    if (cache.has(url.href)) return cache.get(url.href);
    const exports = {};
    cache.set(url.href, exports);
    const source = ts.transpileModule(readFileSync(url, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    new Function('require', 'exports', source)(name => {
      if (Object.hasOwn(dependencies, name)) return dependencies[name];
      return load(name.startsWith('@/') ? new URL(`../src/${name.slice(2)}.ts`, import.meta.url) : new URL(`${name}.ts`, url));
    }, exports);
    return exports;
  }
  return path => load(new URL(`../src/${path}.ts`, import.meta.url));
}

const { priceQuotation } = modules()('lib/workflow/pricing');
const projectId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const actorId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const existingId = '11111111-1111-4111-8111-111111111111';
const newId = '22222222-2222-4222-8222-222222222222';
const windowId = '33333333-3333-4333-8333-333333333333';
const opening = {
  id: existingId, project_id: projectId, floor: 'Roof', room: 'Rooftop', width: 200, height: 150,
  quantity: 2, opening_type: 'Skylight', opening_direction: null,
};
const selection = (id = existingId, price) => ({ openingId: id, systemId: '', extras: [], ...(price === undefined ? {} : { skylightUnitPrice: price }) });
const window = { ...opening, id: windowId, floor: 'GF', room: 'Office', width: 100, height: 100, quantity: 1, opening_type: 'Window', opening_direction: 'Hinged' };
const windowChoice = { openingId: windowId, systemId: 'system', extras: [] };
const catalog = [{ id: 'system', name: 'Alumex System', category: 'aluminum_system', unit: 'sqm', unit_price: 270000, is_active: true }];

function fixture({ price, missingFlow = false, stage = 'quotation', includeWindow = false, includeSkylight = true, branch = 'Karkh', role = 'Indoor Sales' } = {}) {
  const calls = [], reads = [], documentCalls = [];
  const project = {
    id: projectId, client_id: 'client', branch, building_type: 'residential_building',
    project_name: 'TBD Skylight fixture', project_number: 'PRJ-TBD', created_by: 'outdoor',
    sales_status: stage === 'approved' ? 'quotation_approved' : stage === 'contract' ? 'contract_generated' : missingFlow ? 'ready_for_quotation' : 'quotation_in_progress',
    additional_openings_state: null,
  };
  const measured = [...(includeWindow ? [window] : []), ...(includeSkylight ? [opening] : [])];
  const choices = [...(includeWindow ? [windowChoice] : []), ...(includeSkylight ? [selection(existingId, price)] : [])];
  const snapshot = { ...priceQuotation(measured, choices, catalog, actorId), version: 2 };
  const stored = { project_id: projectId, revision: 4, stage, quotation: snapshot, contract: null, signed_at: null };
  const tables = {
    projects: [project], openings: structuredClone(measured), sales_workflows: missingFlow ? [] : [stored],
    product_price_settings: structuredClone(catalog), profiles: [{ id: actorId, branch }],
  };
  const admin = {
    from(table) {
      const filters = [];
      const result = single => {
        reads.push(table);
        const rows = tables[table].filter(row => filters.every(predicate => predicate(row)));
        return { data: single ? rows[0] ?? null : rows, error: null };
      };
      return {
        select() { return this; }, eq(key, value) { filters.push(row => row[key] === value); return this; }, order() { return this; },
        maybeSingle: async () => result(true), single: async () => result(true),
        then(resolve, reject) { return Promise.resolve(result(false)).then(resolve, reject); },
        update() { throw new Error('Quotation saves must use the existing atomic transaction'); },
        delete() { throw new Error('Quotation pricing must not delete measurements'); },
      };
    },
    async rpc(name, args) {
      calls.push({ name, args });
      return { data: { ...stored, revision: args.p_revision + 1, stage: args.p_action === 'contract' ? 'contract' : 'quotation', quotation: args.p_payload }, error: null };
    },
    get storage() { throw new Error('Pending Skylight signing must fail before file storage.'); },
  };
  const load = modules({
    'next/server': { NextResponse: { json: (body, options) => ({ body, status: options?.status ?? 200 }) } },
    '@/lib/auth/adminServer': { requireRole: async () => ({ ok: true, role, profile: { branch }, user: { id: actorId } }) },
    '@/lib/supabase/config': { hasSupabaseServiceRoleKey: () => true },
    '@/lib/supabase/admin': { createAdminClient: () => admin },
    '@/lib/contracts/uploadedTerms': {},
    '@/lib/contracts/numbering': { formatWorkflowContractNumber: () => { documentCalls.push('number'); return 'CONTRACT-TBD-TEST'; } },
    '@/lib/contracts/agreement2027Server': {
      async loadAgreement2027Snapshot() {
        documentCalls.push('snapshot');
        return { fields: { clientLegalName: 'Fixture client', directPhone: '', clientClassification: 'فرد' } };
      },
      agreement2027Terms: () => { documentCalls.push('terms'); return []; },
    },
  });
  const route = load('app/api/sales-flow/[projectId]/route');
  const post = body => route.POST(new Request(`http://localhost:3003/api/sales-flow/${projectId}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }), { params: Promise.resolve({ projectId }) });
  return { calls, reads, documentCalls, tables, stored, choices, post };
}

for (const missingPrice of [undefined, null, 0, '', ' ', '0', '0.00']) test(`Indoor Sales saves an unpriced Skylight as TBD: ${JSON.stringify(missingPrice)}`, async () => {
  const x = fixture({ missingFlow: true }), before = structuredClone(x.tables);
  const result = await x.post({ action: 'save', revision: 0, choices: [selection(existingId, missingPrice)], total: 900000, preparedBy: 'forged' });
  assert.equal(result.status, 200);
  assert.equal(x.calls.length, 1);
  const { name, args } = x.calls[0];
  assert.equal(name, 'advance_sales_flow');
  assert.equal(args.p_actor, actorId);
  assert.equal(args.p_action, 'save');
  assert.equal(args.p_payload.preparedBy, actorId);
  assert.equal(args.p_payload.total, 0);
  assert.deepEqual(args.p_payload.lines[0].system, {
    id: `skylight:${existingId}`, name: 'Skylight', unit: 'item', rate: 0, quantity: 2, total: 0, rateSource: 'quotation', pricePending: true,
  });
  assert.deepEqual(args.p_payload.lines[0].opening, opening);
  assert.deepEqual(x.tables, before);
});

test('Indoor Sales adds a new unpriced Skylight alongside existing priced work in the same quotation transaction', async () => {
  const x = fixture({ price: 100000, includeWindow: true }), before = structuredClone(x.tables);
  const draft = { id: newId, floor: 'Roof', room: 'Rooftop', width: 300, height: 200, quantity: 3, structuralType: 'Skylight', openingType: null };
  const result = await x.post({ action: 'save', revision: 4, choices: [...x.choices, selection(newId)], newOpenings: [draft] });
  assert.equal(result.status, 200);
  assert.equal(x.calls.length, 1);
  const payload = x.calls[0].args.p_payload;
  assert.equal(payload.total, 270000);
  assert.deepEqual(payload.lines[0], before.sales_workflows[0].quotation.lines[0]);
  assert.equal(payload.lines[1].system.pricePending, true);
  assert.equal(payload.skylightsPricedSeparately, true);
  const added = payload.lines[2];
  assert.equal(added.opening.id, newId);
  assert.equal(added.opening.opening_type, 'Skylight');
  assert.equal(added.opening.opening_direction, null);
  assert.equal(added.system.quantity, 3);
  assert.equal(added.system.pricePending, true);
  assert.equal(added.total, 0);
  assert.deepEqual(x.tables, before);
});

for (const branch of ['Karkh', 'Rasafa', 'Najaf']) test(`${branch} Indoor Sales adds a Skylight to an existing quotation with no Skylights`, async () => {
  const x = fixture({ branch, includeWindow: true, includeSkylight: false });
  const before = structuredClone(x.tables);
  const draft = { id: newId, floor: 'Roof', room: 'Rooftop', width: 300, height: 200, quantity: 2, structuralType: 'Skylight', openingType: null };
  const result = await x.post({ action: 'save', revision: 4, choices: [...x.choices, selection(newId)], newOpenings: [draft] });
  assert.equal(result.status, 200);
  const payload = x.calls[0].args.p_payload;
  assert.equal(payload.branch, branch);
  assert.equal(payload.total, 270000);
  assert.deepEqual(payload.lines[0], before.sales_workflows[0].quotation.lines[0]);
  assert.equal(payload.lines[1].opening.opening_type, 'Skylight');
  assert.equal(payload.lines[1].system.pricePending, true);
  assert.equal(payload.lines[1].system.quantity, 2);
  assert.deepEqual(x.tables, before);
});

test('a supplied sales skylight price cannot replace its independent TBD placeholder', async () => {
  const x = fixture(), before = structuredClone(x.tables);
  const result = await x.post({ action: 'save', revision: 4, choices: [selection(existingId, 350000)] });
  assert.equal(result.status, 200);
  const payload = x.calls[0].args.p_payload;
  assert.equal(payload.lines[0].system.rate, 0);
  assert.equal(payload.lines[0].system.quantity, 2);
  assert.equal(payload.total, 0);
  assert.equal(payload.lines[0].system.pricePending, true);
  assert.equal(payload.skylightsPricedSeparately, true);
  assert.deepEqual(x.tables, before);
});

test('Indoor Sales can clear a saved Skylight price back to TBD without retaining the previous rate', async () => {
  const x = fixture({ price: 350000 }), before = structuredClone(x.tables);
  const result = await x.post({ action: 'save', revision: 4, choices: [selection()] });
  assert.equal(result.status, 200);
  const payload = x.calls[0].args.p_payload;
  assert.equal(payload.lines[0].system.pricePending, true);
  assert.equal(payload.lines[0].system.rate, 0);
  assert.equal(payload.lines[0].system.quantity, 2);
  assert.equal(payload.lines[0].total, 0);
  assert.equal(payload.total, 0);
  assert.deepEqual(x.tables, before);
});

for (const role of ['Indoor Sales', 'Sales Manager', 'Admin']) for (const includeWindow of [false, true]) test(`${role} generates a contract retaining TBD Skylights (${includeWindow ? 'mixed' : 'pending-only'} quotation)`, async () => {
  const x = fixture({ stage: 'approved', includeWindow, role }), before = structuredClone(x.tables);
  const result = await x.post({ action: 'contract', revision: 4, template: 'residential' });
  assert.equal(result.status, 200);
  assert.deepEqual(x.documentCalls, ['number', 'snapshot', 'terms']);
  assert.equal(x.calls.length, 1);
  assert.equal(x.calls[0].name, 'advance_sales_flow');
  assert.equal(x.calls[0].args.p_action, 'contract');
  assert.equal(x.calls[0].args.p_actor, actorId);
  assert.equal(x.stored.quotation.total, includeWindow ? 270000 : 0);
  assert.equal(x.stored.quotation.lines.at(-1).system.pricePending, true);
  assert.equal(Object.hasOwn(x.calls[0].args.p_payload, 'quotation'), false, 'The RPC must attach the authoritative saved quotation');
  assert.deepEqual(x.tables, before);
});

for (const method of ['digital', 'upload']) test(`a TBD contract still requires valid signing evidence for ${method}`, async () => {
  const x = fixture({ stage: 'contract', includeWindow: true });
  x.stored.contract = { quotation: structuredClone(x.stored.quotation) };
  const before = structuredClone(x.tables);
  const result = await x.post({ action: 'sign', revision: 4, method, signer: 'Client', consent: true, signature: 'forged', quotation: { total: 1 } });
  assert.equal(result.status, method === 'digital' ? 400 : 403);
  assert.match(result.body.error, method === 'digital' ? /signature box/ : /signature digitally/);
  assert.deepEqual(x.calls, []);
  assert.deepEqual(x.tables, before);
});

for (const method of ['hard_copy', 'digital']) test(`the main contract can be signed with TBD skylights using valid ${method} evidence`, async () => {
  const x = fixture({ stage: 'contract', includeWindow: true });
  x.stored.contract = { quotation: structuredClone(x.stored.quotation) };
  const before = structuredClone(x.tables);
  const signature = 'data:image/png;base64,' + Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(500)]).toString('base64');
  const response = await x.post({ action: 'sign', revision: 4, method, signer: 'Client', consent: true, signature });
  assert.equal(response.status, 200);
  assert.equal(x.calls.length, 1);
  assert.equal(x.calls[0].args.p_action, 'sign');
  assert.equal(x.calls[0].args.p_payload.signer, 'Client');
  assert.deepEqual(x.tables, before);
});

test('a pending Skylight contract still requires the quotation to be client-approved', async () => {
  const x = fixture();
  const result = await x.post({ action: 'contract', revision: 4, template: 'residential' });
  assert.equal(result.status, 400);
  assert.match(result.body.error, /client-approved/);
  assert.deepEqual(x.calls, []);
  assert.deepEqual(x.documentCalls, []);
});

test('a fully priced approved Skylight quotation can still generate a contract', async () => {
  const x = fixture({ price: 350000, stage: 'approved' });
  const result = await x.post({ action: 'contract', revision: 4, template: 'residential' });
  assert.equal(result.status, 200);
  assert.deepEqual(x.documentCalls, ['number', 'snapshot', 'terms']);
  assert.equal(x.calls.length, 1);
  assert.equal(x.calls[0].name, 'advance_sales_flow');
  assert.equal(x.calls[0].args.p_action, 'contract');
});
