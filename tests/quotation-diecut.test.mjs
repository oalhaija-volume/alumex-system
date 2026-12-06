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
  new Function('require', 'exports', code)(name => {
   if (Object.hasOwn(dependencies, name)) return dependencies[name];
   return load(name.startsWith('@/') ? new URL(`../src/${name.slice(2)}.ts`, import.meta.url) : new URL(`${name}.ts`, url));
  }, exports);
  return exports;
 }
 return path => load(new URL(`../src/${path}.ts`, import.meta.url));
}

const load = modules();
const pricing = load('lib/workflow/pricing');
const rules = load('lib/workflow/catalogRules');
const specifications = load('lib/quotations/catalogSpecificationSelection');
const service = { id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', name: 'Diecut', category: 'service', unit: 'item', unit_price: 150000, is_active: true };
const projectId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const actorId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

test('Diecut is a quotation service priced by piece, with matching English and Arabic names', () => {
 for (const name of ['Diecut', ' Diecut ', 'DIECUT', 'Die cut', 'Die-cut', 'طبعة']) {
  const product = { ...service, name, category: 'addon', unit: 'sqm' };
  assert.equal(rules.isDiecut(product), true);
  assert.equal(rules.catalogKind(product), 'standalone');
  assert.equal(rules.normalizeCatalogItem(product).unit, 'item');
  assert.ok(pricing.additionalOptions([product]).some(item => item.id === service.id));
  assert.equal(rules.compatibleAddon(product, 'Window'), false);
  assert.equal(rules.compatibleAddon(product, 'Door'), false);
 }
 assert.equal(rules.isDiecut(null), false);
 assert.equal(rules.isDiecut({ name: 'Diecutting machine' }), false);
 const english = JSON.parse(readFileSync(new URL('../messages/en.json', import.meta.url), 'utf8'));
 const arabic = JSON.parse(readFileSync(new URL('../messages/ar.json', import.meta.url), 'utf8'));
 assert.equal(english.terms.Diecut, 'Diecut');
 assert.equal(arabic.terms.Diecut, 'طبعة');
});

test('each Diecut piece uses the 150000 IQD catalog rate and entered quantity', () => {
 for (const quantity of [1, 2, 3, 1000000]) {
  const quote = pricing.priceQuotation([], [], [service], actorId, [{ id: service.id, quantity, rate: 1, total: 1, unit: 'sqm' }]);
  assert.deepEqual(quote.additionalItems, [{ id: service.id, name: 'Diecut', unit: 'item', rate: 150000, quantity, total: quantity * 150000 }]);
  assert.equal(quote.total, quantity * 150000);
  assert.deepEqual(quote.lines, []);
 }
});

test('a Diecut service needs an explicit positive whole quantity', () => {
 for (const quantity of [undefined, null, '', '3', 0, -1, 0.5, 1.5, NaN, Infinity, 1000001]) {
  assert.throws(() => pricing.priceQuotation([], [], [service], actorId, [{ id: service.id, quantity }]));
 }
 assert.throws(() => pricing.priceQuotation([], [], [service], actorId, [{ id: service.id, quantity: 1 }, { id: service.id, quantity: 2 }]), /once/);
});

test('Diecut requires no product catalog-sheet choice and cannot claim an unrelated system specification', () => {
 const quote = pricing.priceQuotation([], [], [service], actorId, [{ id: service.id, quantity: 3 }]);
 assert.deepEqual(specifications.catalogSpecificationProducts(quote), []);
 assert.deepEqual(specifications.normalizeCatalogSpecificationSelections(quote, [], { requireComplete: true }), []);
 assert.deepEqual(specifications.selectedCatalogSpecifications(quote), []);
 assert.throws(() => specifications.normalizeCatalogSpecificationSelections(quote, [
  { productKey: JSON.stringify(['standalone', service.id, service.name, null, null, null]), specificationId: 'alu-16-pro' },
 ]), /selected product or system/);
});

test('saving and reopening keeps the Diecut quantity while a later quantity edit leaves the earlier quotation intact', () => {
 const original = pricing.priceQuotation([], [], [service], actorId, [{ id: service.id, quantity: 3 }]);
 const saved = JSON.parse(JSON.stringify(original)), before = structuredClone(saved);
 assert.deepEqual(pricing.quotationAdditionalChoices(saved), [{ id: service.id, quantity: 3, extras: [] }]);
 const next = pricing.priceQuotation([], [], [service], actorId, pricing.quotationAdditionalChoices(saved).map(item => ({ ...item, quantity: 2 })));
 assert.equal(next.additionalItems[0].quantity, 2);
 assert.equal(next.additionalItems[0].rate, 150000);
 assert.equal(next.total, 300000);
 assert.deepEqual(saved, before);
});

function apiFixture() {
 const writes = [];
 const project = { id: projectId, project_number: 'PRJ-DIECUT', project_name: 'Diecut fixture', branch: 'Karkh', created_by: actorId,
  building_type: 'residential_building', sales_status: 'ready_for_quotation', additional_openings_state: null, archived_at: null };
 const tables = { projects: [project], sales_workflows: [], openings: [], product_price_settings: [service] };
 const admin = {
  from(table) {
   const result = single => ({ data: single ? tables[table][0] ?? null : tables[table], error: null });
   return { select() { return this; }, eq() { return this; }, order() { return this; }, maybeSingle: async () => result(true), then(resolve, reject) { return Promise.resolve(result(false)).then(resolve, reject); } };
  },
  async rpc(name, args) { writes.push({ name, args }); return { data: { project_id: projectId, revision: 1, stage: 'quotation', quotation: args.p_payload }, error: null }; },
 };
 const route = modules({
  'next/server': { NextResponse: { json: (body, options) => ({ body, status: options?.status ?? 200 }) } },
  '@/lib/auth/adminServer': { requireRole: async () => ({ ok: true, role: 'Indoor Sales', user: { id: actorId }, profile: { branch: 'Karkh' } }) },
  '@/lib/supabase/config': { hasSupabaseServiceRoleKey: () => true },
  '@/lib/supabase/admin': { createAdminClient: () => admin },
  '@/lib/contracts/uploadedTerms': {},
 })('app/api/sales-flow/[projectId]/route');
 return { writes, post: quantity => route.POST(new Request(`http://localhost:3003/api/sales-flow/${projectId}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'save', revision: 0, choices: [],
   additionalItems: [{ id: service.id, quantity, rate: 1, total: 1 }], catalogSpecificationSelections: [], total: 1 }),
 }), { params: Promise.resolve({ projectId }) }) };
}

test('Indoor Sales saves a Diecut-only quotation at the server-calculated rate and quantity', async () => {
 const fixture = apiFixture();
 const response = await fixture.post(3);
 assert.equal(response.status, 200);
 assert.equal(fixture.writes.length, 1);
 assert.equal(fixture.writes[0].name, 'advance_sales_flow');
 const quote = fixture.writes[0].args.p_payload;
 assert.equal(quote.total, 450000);
 assert.deepEqual(quote.additionalItems[0], { id: service.id, name: 'Diecut', unit: 'item', rate: 150000, quantity: 3, total: 450000 });
});

test('the save API rejects missing, zero and fractional Diecut quantities before writing a revision', async () => {
 for (const quantity of [undefined, 0, -1, 1.5]) {
  const fixture = apiFixture();
  assert.equal((await fixture.post(quantity)).status, 400);
  assert.equal(fixture.writes.length, 0);
 }
});
