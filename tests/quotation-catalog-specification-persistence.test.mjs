import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

// Exercise the actual route and projection with isolated in-memory data.
// No authentication account, network request or database record is changed.
function modules(dependencies = {}) {
 const cache = new Map();
 function load(url) {
  if (cache.has(url.href)) return cache.get(url.href);
  const exports = {};
  cache.set(url.href, exports);
  const code = ts.transpileModule(readFileSync(url, 'utf8'), {
   compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  new Function('require', 'exports', code)(name => Object.hasOwn(dependencies, name) ? dependencies[name]
   : load(name.startsWith('@/') ? new URL(`../src/${name.slice(2)}.ts`, import.meta.url) : new URL(`${name}.ts`, url)), exports);
  return exports;
 }
 return path => load(new URL(`../src/${path}.ts`, import.meta.url));
}

const load = modules();
const { priceQuotation, repriceQuotation } = load('lib/workflow/pricing');
const { catalogSpecificationProducts, selectedCatalogSpecifications } = load('lib/quotations/catalogSpecificationSelection');
const { reviseSharedQuotationPrices } = load('lib/quotations/sharedPrices');
const { projectOfflineQuotation } = modules({ './store': {} })('lib/offline/quotations');
const projectId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const actorId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const openingId = '11111111-1111-4111-8111-111111111111';

function freeze(value) {
 if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
 return value;
}

function fixture({ exactModel = false, savedChoices = false } = {}) {
 const opening = { id: openingId, project_id: projectId, floor: 'GF', room: 'Facade', width: 200, height: 300, quantity: 2,
  opening_type: exactModel ? 'Window' : 'Curtain Wall', opening_direction: exactModel ? 'Sliding' : null };
 const catalog = [
  { id: 'system', name: exactModel ? 'Alumex System' : 'Curtain Wall', category: exactModel ? 'aluminum_system' : 'facade_service', unit: 'sqm', unit_price: 225000, is_active: true },
  { id: 'other-system', name: 'Curtain Wall', category: 'facade_service', unit: 'sqm', unit_price: 240000, is_active: true },
  { id: 'glass', name: 'Low-E Glass', category: 'glass_option', unit: 'sqm', unit_price: 20000, is_active: true },
  { id: 'swisspearl', name: 'Swisspearl', category: 'facade_service', unit: 'sqm', unit_price: 100000, is_active: true },
 ];
 const choice = { openingId, systemId: 'system', systemRate: 215000, glassId: 'glass', extras: [], ...(exactModel ? { systemModel: 'A16 Pro' } : {}) };
 const additionalItems = [{ id: 'swisspearl', quantity: 2, measurements: [{ label: 'Front elevation', width: 1, height: 2, quantity: 1 }] }];
 const snapshot = { ...priceQuotation([opening], [choice], catalog, 'original-author', additionalItems), version: 3 };
 const [product] = catalogSpecificationProducts(snapshot);
 const mapping = { productKey: product.productKey, specificationId: 'alu-cw' };
 if (savedChoices) snapshot.catalogSpecificationSelections = [mapping];
 const project = { id: projectId, project_number: 'PRJ-CATALOG-PERSIST', project_name: 'Catalog persistence fixture', branch: 'Karkh',
  client_id: 'fixture-client', building_type: 'commercial_building', sales_status: 'quotation_in_progress', additional_openings_state: null };
 const stored = { project_id: projectId, revision: 4, stage: 'quotation', quotation: snapshot,
  contract: null, evidence: null, signed_at: null, accepted_at: null, accepted_by: null };
 const data = { quotationAccess: 'full', project, client: { name: 'Fixture client', mobile: null }, openings: [opening], catalog, flow: stored, history: [] };
 const tables = { openings: data.openings, product_price_settings: catalog, sales_workflows: [stored] };
 const calls = [];
 const admin = {
  from(table) {
   const filters = [];
   const result = single => {
    const rows = tables[table].filter(row => filters.every(match => match(row)));
    return { data: single ? rows[0] ?? null : rows, error: null };
   };
   return {
    select() { return this; }, eq(key, value) { filters.push(row => row[key] === value); return this; }, order() { return this; },
    maybeSingle: async () => result(true), then(resolve, reject) { return Promise.resolve(result(false)).then(resolve, reject); },
    update() { throw new Error('Business data can only be persisted through the existing workflow RPC'); },
    insert() { throw new Error('Catalog selections must not create new products or measurements'); },
    delete() { throw new Error('Catalog selections must not delete products or measurements'); },
   };
  },
  async rpc(name, args) {
   calls.push({ name, args: structuredClone(args) });
   if (name === 'replay_offline_quotation') return { data: null, error: null };
   if (name === 'sync_offline_quotation') return { data: { flow: { ...stored, revision: stored.revision + 1, quotation: args.p_payload } }, error: null };
   return { data: { ...stored, revision: stored.revision + 1, quotation: args.p_payload }, error: null };
  },
 };
 const route = modules({
  'next/server': { NextResponse: { json: (body, options) => ({ body, status: options?.status ?? 200 }) } },
  '@/lib/workflow/access': { salesProject: async () => ({ admin, project, quotationAccess: 'full', auth: { role: 'Indoor Sales', user: { id: actorId } } }) },
  '@/lib/contracts/uploadedTerms': {},
 })('app/api/sales-flow/[projectId]/route');
 const request = { action: 'save', revision: stored.revision, choices: [choice], additionalItems, newOpenings: [], excludedOpeningIds: [], discountPercent: 0 };
 const post = (body, offline = false) => route.POST(new Request(`http://localhost:3003/api/sales-flow/${projectId}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...(offline ? {
   'X-Alumex-Offline-Operation': '33333333-3333-4333-8333-333333333333',
   'X-Alumex-Offline-Recorded-At': '2026-12-06T08:00:00.000Z',
   'X-Alumex-Offline-Actor': actorId,
  } : {}) }, body: JSON.stringify(body),
 }), { params: Promise.resolve({ projectId }) });
 return { data, stored, request, mapping, calls, post };
}

test('API quotation save sends validated catalog selections with trusted pricing through the existing workflow RPC', async () => {
 const x = fixture(), before = structuredClone(x.data);
 freeze(x.data);
 const result = await x.post({ ...x.request, catalogSpecificationSelections: [x.mapping], total: 1,
  preparedBy: 'forged-author', lines: [{ system: { id: 'unselected', name: 'Reynaers CW 50' } }] });
 assert.equal(result.status, 200);
 assert.equal(x.calls.length, 1);
 const { name, args } = x.calls[0];
 assert.equal(name, 'advance_sales_flow');
 assert.equal(args.p_action, 'save'); assert.equal(args.p_actor, actorId); assert.equal(args.p_project, projectId);
 assert.deepEqual(args.p_payload.catalogSpecificationSelections, [x.mapping]);
 assert.deepEqual(args.p_payload.lines, before.flow.quotation.lines);
 assert.deepEqual(args.p_payload.additionalItems, before.flow.quotation.additionalItems);
 assert.equal(args.p_payload.total, before.flow.quotation.total);
 assert.equal(args.p_payload.preparedBy, actorId);
 assert.deepEqual(result.body.flow.quotation.catalogSpecificationSelections, [x.mapping], 'The saved response carries choices back to the reloaded workspace');
 assert.deepEqual(selectedCatalogSpecifications(args.p_payload).map(row => row.id), ['alu-cw', 'swisspearl']);
 assert.deepEqual(x.data, before);
});

test('old API clients retain saved choices, prune changed products and remove excluded product mappings', async () => {
 const retained = fixture({ savedChoices: true });
 assert.equal((await retained.post(retained.request)).status, 200);
 assert.deepEqual(retained.calls[0].args.p_payload.catalogSpecificationSelections, [retained.mapping]);
 const changed = fixture({ savedChoices: true });
 const changedRequest = { ...changed.request, choices: [{ ...changed.request.choices[0], systemId: 'other-system' }] };
 assert.equal((await changed.post(changedRequest)).status, 200);
 assert.equal(Object.hasOwn(changed.calls[0].args.p_payload, 'catalogSpecificationSelections'), false);
 assert.deepEqual(selectedCatalogSpecifications(changed.calls[0].args.p_payload).map(row => row.id), ['swisspearl']);
 const removed = fixture({ savedChoices: true });
 assert.equal((await removed.post({ ...removed.request, choices: [], excludedOpeningIds: [openingId] })).status, 200);
 assert.equal(Object.hasOwn(removed.calls[0].args.p_payload, 'catalogSpecificationSelections'), false);
 assert.equal(removed.calls[0].args.p_payload.lines.length, 0);
 assert.equal(removed.data.openings.length, 1, 'Quotation exclusion does not delete the measured opening');
});

test('API metadata rejects invalid, unselected, duplicate and incomplete selections before writing', async () => {
 const inputs = [
  x => [{ ...x.mapping, specificationId: 'missing-sheet' }],
  x => [{ ...x.mapping, productKey: 'not-a-selected-product' }],
  x => [x.mapping, x.mapping],
  () => [], () => null, x => [{ ...x.mapping, extra: 'forged' }],
 ];
 for (const input of inputs) {
  const x = fixture(), before = structuredClone(x.data);
  const result = await x.post({ ...x.request, catalogSpecificationSelections: input(x) });
  assert.equal(result.status, 400);
  assert.match(result.body.error, /catalog specification/);
  assert.equal(x.calls.length, 0);
  assert.deepEqual(x.data, before);
 }
});

test('API exact-model catalog sheets cannot be overridden and explicit no-match choices stay unresolved', async () => {
 const exact = fixture({ exactModel: true });
 assert.equal((await exact.post({ ...exact.request, catalogSpecificationSelections: [exact.mapping] })).status, 400);
 assert.equal(exact.calls.length, 0);
 assert.equal((await exact.post({ ...exact.request, catalogSpecificationSelections: [] })).status, 200);
 assert.equal(Object.hasOwn(exact.calls[0].args.p_payload, 'catalogSpecificationSelections'), false);
 assert.deepEqual(selectedCatalogSpecifications(exact.calls[0].args.p_payload).map(row => row.id), ['alu-16-pro', 'swisspearl']);
 const missing = fixture();
 const choice = { ...missing.mapping, specificationId: null };
 assert.equal((await missing.post({ ...missing.request, catalogSpecificationSelections: [choice] })).status, 200);
 assert.deepEqual(missing.calls[0].args.p_payload.catalogSpecificationSelections, [choice]);
 assert.deepEqual(selectedCatalogSpecifications(missing.calls[0].args.p_payload).map(row => row.id), ['swisspearl']);
});

test('offline projection and the server replay request retain explicit choices without mutating cached data', async () => {
 const x = fixture(), before = structuredClone(x.data);
 const request = { ...x.request, catalogSpecificationSelections: [x.mapping] };
 freeze(x.data); freeze(request);
 const draft = projectOfflineQuotation(x.data, request, actorId);
 assert.deepEqual(draft.flow.quotation.catalogSpecificationSelections, [x.mapping]);
 assert.deepEqual(draft.flow.quotation.lines, before.flow.quotation.lines);
 assert.equal(draft.flow.quotation.total, before.flow.quotation.total);
 assert.equal(draft.flow.quotation.version, before.flow.quotation.version + 1);
 assert.equal(draft.flow.stage, 'quotation'); assert.equal(draft.flow.contract, null);
 const replayed = JSON.parse(JSON.stringify(request));
 assert.equal((await x.post(replayed)).status, 200);
 assert.deepEqual(x.calls[0].args.p_payload.catalogSpecificationSelections, draft.flow.quotation.catalogSpecificationSelections);
 assert.deepEqual(selectedCatalogSpecifications(x.calls[0].args.p_payload), selectedCatalogSpecifications(draft.flow.quotation));
 const next = projectOfflineQuotation(draft, { ...x.request, revision: draft.flow.revision }, actorId);
 assert.deepEqual(next.flow.quotation.catalogSpecificationSelections, [x.mapping], 'A later old-client draft save preserves the stored mapping');
 assert.deepEqual(x.data, before);
});

test('offline API replay and synchronization bind the original request and normalized catalog choices to one operation', async () => {
 const x = fixture(), before = structuredClone(x.data);
 const body = { ...x.request, catalogSpecificationSelections: [x.mapping] };
 const projected = projectOfflineQuotation(x.data, body, actorId);
 const result = await x.post(JSON.parse(JSON.stringify(body)), true);
 assert.equal(result.status, 200);
 assert.deepEqual(x.calls.map(call => call.name), ['replay_offline_quotation', 'sync_offline_quotation']);
 const [replay, sync] = x.calls.map(call => call.args);
 assert.equal(replay.p_operation, sync.p_operation);
 assert.equal(sync.p_actor, actorId); assert.equal(sync.p_project, projectId); assert.equal(sync.p_expected_revision, 4);
 assert.deepEqual(replay.p_request, body);
 assert.deepEqual(sync.p_request, body);
 assert.deepEqual(sync.p_payload.catalogSpecificationSelections, projected.flow.quotation.catalogSpecificationSelections);
 assert.deepEqual(result.body.flow.quotation.catalogSpecificationSelections, [x.mapping]);
 assert.deepEqual(sync.p_payload.lines, before.flow.quotation.lines);
 assert.equal(sync.p_payload.total, before.flow.quotation.total);
 assert.deepEqual(x.data, before);
});

test('offline projection prunes removed or changed products and rejects stale choices from explicit requests', () => {
 const x = fixture({ savedChoices: true }), before = structuredClone(x.data);
 const changedRequest = { ...x.request, choices: [{ ...x.request.choices[0], systemId: 'other-system' }] };
 const changed = projectOfflineQuotation(x.data, changedRequest, actorId);
 assert.equal(Object.hasOwn(changed.flow.quotation, 'catalogSpecificationSelections'), false);
 assert.throws(() => projectOfflineQuotation(x.data, { ...changedRequest, catalogSpecificationSelections: [x.mapping] }, actorId), /selected product or system/);
 const removed = projectOfflineQuotation(x.data, { ...x.request, choices: [], excludedOpeningIds: [openingId] }, actorId);
 assert.equal(Object.hasOwn(removed.flow.quotation, 'catalogSpecificationSelections'), false);
 assert.equal(removed.flow.quotation.lines.length, 0);
 assert.deepEqual(x.data, before);
});

test('offline projection validates complete and supported mappings before producing a saved draft', () => {
 const x = fixture();
 for (const input of [[], null, [x.mapping, x.mapping], [{ ...x.mapping, specificationId: 'unknown' }]]) {
  assert.throws(() => projectOfflineQuotation(x.data, { ...x.request, catalogSpecificationSelections: input }, actorId), /catalog specification/);
 }
 const unresolved = { ...x.mapping, specificationId: null };
 const draft = projectOfflineQuotation(x.data, { ...x.request, catalogSpecificationSelections: [unresolved] }, actorId);
 assert.deepEqual(draft.flow.quotation.catalogSpecificationSelections, [unresolved]);
 assert.deepEqual(selectedCatalogSpecifications(draft.flow.quotation).map(row => row.id), ['swisspearl']);
 const exact = fixture({ exactModel: true });
 assert.throws(() => projectOfflineQuotation(exact.data, { ...exact.request, catalogSpecificationSelections: [exact.mapping] }, actorId), /already determines/);
});

test('price refresh and shared price edits retain chosen catalog specifications without altering saved measurements', () => {
 const x = fixture({ savedChoices: true }), before = structuredClone(x.data);
 freeze(x.data);
 const refreshed = repriceQuotation(x.stored.quotation, x.data.catalog, actorId);
 assert.deepEqual(refreshed.catalogSpecificationSelections, [x.mapping]);
 assert.deepEqual(refreshed.lines.map(row => row.opening), before.flow.quotation.lines.map(row => row.opening));
 const prices = { systemRates: [{ openingId, rate: 220000 }], additionalRates: [{ id: 'swisspearl', rate: 100000 }] };
 const shared = reviseSharedQuotationPrices(x.stored.quotation, prices, x.data.catalog, actorId);
 assert.deepEqual(shared.catalogSpecificationSelections, [x.mapping]);
 assert.deepEqual(shared.lines.map(row => row.opening), before.flow.quotation.lines.map(row => row.opening));
 assert.notEqual(shared.total, before.flow.quotation.total);
 const projected = projectOfflineQuotation({ ...x.data, quotationAccess: 'prices' }, { action: 'save-shared-prices', revision: 4, ...prices,
  catalogSpecificationSelections: [{ ...x.mapping, specificationId: 'frontek' }] }, actorId);
 assert.deepEqual(projected.flow.quotation.catalogSpecificationSelections, [x.mapping], 'A shared price request cannot replace the stored selected catalog sheet');
 assert.deepEqual(x.data, before);
});
