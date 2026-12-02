import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

function modules(dependencies = {}) {
  const cache = new Map();
  function load(url) {
    if (cache.has(url.href)) return cache.get(url.href);
    const exports = {}; cache.set(url.href, exports);
    const code = ts.transpileModule(readFileSync(url, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    new Function('require', 'exports', code)(name => Object.hasOwn(dependencies, name) ? dependencies[name]
      : load(name.startsWith('@/') ? new URL(`../src/${name.slice(2)}.ts`, import.meta.url) : new URL(`${name}.ts`, url)), exports);
    return exports;
  }
  return path => load(new URL(`../src/${path}.ts`, import.meta.url));
}

const projectId = '8fa923dd-9156-4b3d-8a91-e0b56100b197';
const projectNumber = 'PRJ-202612-0038';
const pushoutId = 'd513bde1-3afb-44f7-80a9-6e2462e77043';
const actorId = '11111111-1111-4111-8111-111111111111';
const opening = { id: 'curtain-opening', floor: 'GF', room: 'Office', width: 200, height: 100,
  quantity: 1, opening_type: 'Curtain Wall', opening_direction: null };
const choice = { openingId: opening.id, systemId: 'curtain', extras: [] };
const catalog = [
  { id: 'curtain', name: 'Curtain Wall', category: 'facade_service', unit: 'sqm', unit_price: 240000, is_active: true },
  { id: pushoutId, name: 'Curtain Wall Pushout', category: 'addon', unit: 'item', unit_price: 800000, is_active: true },
];
const save = { action: 'save', revision: 0, choices: [choice], additionalItems: [{ id: pushoutId, quantity: 2 }], discountPercent: 0 };

function fixture({ id = projectId, number = projectNumber, access = 'full' } = {}) {
  const project = { id, project_number: number, project_name: 'Project price fixture', client_id: 'client',
    branch: 'Karkh', sales_status: 'ready_for_quotation', additional_openings_state: null };
  const state = { flow: null, catalog: structuredClone(catalog), openings: [structuredClone(opening)] };
  const writes = [];
  const admin = {
    from(table) {
      const read = single => {
        const value = table === 'sales_workflows' ? state.flow : table === 'openings' ? state.openings
          : table === 'product_price_settings' ? state.catalog : table === 'clients' ? [{ name: 'Fixture client', mobile: null }] : [];
        return { data: single && Array.isArray(value) ? value[0] ?? null : value, error: null };
      };
      return { select() { return this; }, eq() { return this; }, order() { return this; },
        maybeSingle: async () => read(true), single: async () => read(true),
        then(resolve, reject) { return Promise.resolve(read(false)).then(resolve, reject); } };
    },
    async rpc(name, args) {
      writes.push({ name, args: structuredClone(args) });
      state.flow = { project_id: id, revision: args.p_revision + 1, stage: 'quotation',
        quotation: structuredClone(args.p_payload), contract: null, signed_at: null, evidence: null,
        accepted_at: null, accepted_by: null };
      return { data: structuredClone(state.flow), error: null };
    },
  };
  const load = modules({
    'next/server': { NextResponse: { json: (body, options) => ({ body, status: options?.status ?? 200 }) } },
    '@/lib/contracts/uploadedTerms': {},
    '@/lib/workflow/access': { salesProject: async () => ({ admin, project, quotationAccess: access,
      auth: { user: { id: actorId }, role: 'Indoor Sales' } }) },
  });
  const route = load('app/api/sales-flow/[projectId]/route');
  const url = `http://localhost:3003/api/sales-flow/${id}`;
  const context = { params: Promise.resolve({ projectId: id }) };
  return { project, state, writes,
    get: () => route.GET(new Request(url), context),
    post: body => route.POST(new Request(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body) }), context) };
}

for (const access of ['full', 'prices']) test(`quotation GET exposes the agreed project Pushout rate for ${access} access without changing the catalog`, async () => {
  const x = fixture({ access }), before = structuredClone(x.state.catalog);
  const response = await x.get();
  assert.equal(response.status, 200);
  assert.equal(response.body.catalog.find(item => item.id === pushoutId).unit_price, 750000);
  assert.equal(response.body.catalog.find(item => item.id === 'curtain').unit_price, 240000);
  assert.deepEqual(x.state.catalog, before);
  assert.deepEqual(x.writes, []);
});

test('quotation save ignores forged client prices and charges two project Pushouts at 750000 IQD each', async () => {
  const x = fixture(), before = structuredClone(x.state.catalog);
  const response = await x.post({ ...save, total: 1, catalog: [{ ...catalog[1], unit_price: 1 }],
    additionalItems: [{ ...save.additionalItems[0], rate: 1, total: 1, unit_price: 1, name: 'Forged item' }] });
  assert.equal(response.status, 200);
  assert.equal(x.writes.length, 1);
  assert.equal(x.writes[0].name, 'advance_sales_flow');
  const quotation = x.writes[0].args.p_payload;
  assert.deepEqual(quotation.additionalItems[0], { id: pushoutId, name: 'Curtain Wall Pushout', unit: 'item', rate: 750000, quantity: 2, total: 1500000 });
  assert.equal(quotation.lines[0].total, 480000);
  assert.equal(quotation.total, 1980000);
  assert.deepEqual(x.state.catalog, before);
});

test('preview and committed price refresh retain the project Pushout agreement against the 800000 catalog', async () => {
  const x = fixture();
  assert.equal((await x.post(save)).status, 200);
  const original = structuredClone(x.state.flow.quotation);
  const preview = await x.post({ action: 'preview-prices', revision: 1 });
  assert.equal(preview.status, 200);
  assert.equal(preview.body.quotation.additionalItems[0].rate, 750000);
  assert.equal(preview.body.quotation.total, 1980000);
  assert.equal(x.writes.length, 1, 'Preview cannot write business records');
  assert.deepEqual(x.state.flow.quotation, original);
  const updated = await x.post({ action: 'update-prices', revision: 1, confirmed: true, priceKey: preview.body.priceKey });
  assert.equal(updated.status, 200);
  assert.equal(x.writes[1].args.p_payload.additionalItems[0].rate, 750000);
  assert.equal(x.writes[1].args.p_payload.total, 1980000);
  assert.equal(x.state.catalog[1].unit_price, 800000);
});

for (const identity of [{ id: '22222222-2222-4222-8222-222222222222' }, { number: 'PRJ-202612-0039' }]) test(`other project identity retains the catalog Pushout price: ${JSON.stringify(identity)}`, async () => {
  const x = fixture(identity);
  assert.equal((await x.get()).body.catalog.find(item => item.id === pushoutId).unit_price, 800000);
  assert.equal((await x.post({ ...save, project_number: projectNumber, projectId })).status, 200);
  assert.equal(x.writes[0].args.p_payload.additionalItems[0].rate, 800000);
  assert.equal(x.writes[0].args.p_payload.total, 2080000);
});

test('offline projection uses the same scoped rate without changing the shared downloaded catalog', () => {
  const projectOfflineQuotation = modules({ './store': {} })('lib/offline/quotations').projectOfflineQuotation;
  for (const id of [projectId, '22222222-2222-4222-8222-222222222222']) {
    const data = { quotationAccess: 'full', project: { id, project_number: projectNumber, project_name: 'Offline fixture',
      branch: 'Karkh', address: null, sales_status: 'ready_for_quotation' }, client: { name: 'Fixture', mobile: null },
    openings: [opening], catalog, flow: null, history: [] };
    const before = structuredClone(data);
    const projected = projectOfflineQuotation(data, save, actorId);
    const rate = id === projectId ? 750000 : 800000;
    assert.equal(projected.flow.quotation.additionalItems[0].rate, rate);
    assert.equal(projected.flow.quotation.additionalItems[0].total, rate * 2);
    assert.equal(projected.flow.quotation.total, 480000 + rate * 2);
    assert.deepEqual(data, before);
  }
});
