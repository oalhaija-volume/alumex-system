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
   assert.ok(name.startsWith('@/') || name.startsWith('.'), `Unexpected dependency: ${name}`);
   return load(name.startsWith('@/') ? new URL(`../src/${name.slice(2)}.ts`, import.meta.url) : new URL(`${name}.ts`, url));
  }, exports);
  return exports;
 }
 return path => load(new URL(`../src/${path}.ts`, import.meta.url));
}

const load = modules();
const { priceQuotation, repriceQuotation, applyQuotationDiscount, quotationPriceKey } = load('lib/workflow/pricing');
const { priceQuotationWithSizeChanges } = load('lib/workflow/openingSizeChanges');
const { reviseSharedQuotationPrices } = load('lib/quotations/sharedPrices');
const projectId = '1e6ebc30-23c5-4fbd-94ef-95f0c35cc273';
const actorId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const systemId = '06533f04-e6f1-414b-b1c5-88da2f76cc05';
const serviceId = '3b0deb11-c9fe-4c2b-874f-e6af96408508';
const opening = { id: '11111111-1111-4111-8111-111111111111', floor: 'GF', room: 'Office',
 width: 200, height: 100, quantity: 1, opening_type: 'Curtain Wall', opening_direction: null };
const choice = { openingId: opening.id, systemId, extras: [] };
const catalog = [
 { id: systemId, name: 'Curtain Wall', category: 'facade_service', unit: 'sqm', unit_price: 220000, is_active: true },
 { id: serviceId, name: 'Installation / اعمال هيكل وتركيب', category: 'service', unit: 'sqm', unit_price: 70000, is_active: true },
];
const pending = () => ({ id: serviceId, name: 'Installation / اعمال هيكل وتركيب', unit: 'sqm', rate: 70000,
 quantity: null, total: null, quantityPending: true });
const quotation = () => ({ ...priceQuotation([opening], [choice], catalog, actorId), version: 2, pendingQuantityItems: [pending()] });

test('catalog repricing updates known work while the pending installation quantity and agreed rate remain unchanged', () => {
 const saved = quotation(), before = structuredClone(saved);
 const updatedCatalog = catalog.map(item => ({ ...item, unit_price: item.id === serviceId ? 95000 : 250000 }));
 const refreshed = repriceQuotation(saved, updatedCatalog, actorId);
 assert.equal(refreshed.total, 500000);
 assert.equal(refreshed.lines[0].system.rate, 250000);
 assert.deepEqual(refreshed.pendingQuantityItems, [pending()]);
 assert.deepEqual(refreshed.additionalItems, []);
 assert.deepEqual(saved, before);
 assert.notEqual(refreshed.pendingQuantityItems[0], saved.pendingQuantityItems[0]);
});

test('discount recalculation applies only to known charges and retains literal null quantity and amount', () => {
 const saved = quotation(), before = structuredClone(saved);
 const withoutDiscount = applyQuotationDiscount(saved, 0);
 assert.equal(withoutDiscount.total, 440000);
 assert.deepEqual(withoutDiscount.pendingQuantityItems, [pending()]);
 const discounted = applyQuotationDiscount(saved, 5);
 assert.equal(discounted.total, 418000);
 assert.deepEqual(discounted.discount, { percent: 5, subtotal: 440000, amount: 22000 });
 assert.deepEqual(discounted.pendingQuantityItems, [pending()]);
 assert.deepEqual(saved, before);
});

test('shared quotation rate edits preserve pending service terms without consulting its changed catalog rate', () => {
 const saved = quotation(), before = structuredClone(saved);
 const revised = reviseSharedQuotationPrices(saved, {
  systemRates: [{ openingId: opening.id, rate: 230000 }], additionalRates: [], chargeRates: [],
 }, catalog.map(item => item.id === serviceId ? { ...item, unit_price: 95000 } : item), actorId);
 assert.equal(revised.total, 460000);
 assert.equal(revised.lines[0].system.rate, 230000);
 assert.deepEqual(revised.pendingQuantityItems, [pending()]);
 assert.deepEqual(revised.additionalItems, []);
 assert.deepEqual(saved, before);
});

test('an ordinary quotation save retains the pending service even when no opening size changed', () => {
 const saved = quotation(), before = structuredClone(saved);
 const result = priceQuotationWithSizeChanges([opening], [choice], catalog, actorId, [], 0, saved);
 assert.deepEqual(result.pendingQuantityItems, [pending()]);
 assert.equal(result.total, 440000);
 assert.deepEqual(result.lines[0], saved.lines[0]);
 assert.deepEqual(result.additionalItems, []);
 assert.deepEqual(saved, before);
});

test('entering an explicit installation area converts its TBD row into exactly one priced service', () => {
 const saved = quotation(), before = structuredClone(saved);
 const result = priceQuotationWithSizeChanges([opening], [choice], catalog, actorId,
  [{ id: serviceId, quantity: 2.5 }], 0, saved);
 assert.equal(Object.hasOwn(result, 'pendingQuantityItems'), false);
 assert.equal(result.additionalItems.length, 1);
 assert.deepEqual(result.additionalItems[0], { id: serviceId, name: catalog[1].name, unit: 'sqm', rate: 70000, quantity: 2.5, total: 175000 });
 assert.equal(result.total, 615000);
 assert.deepEqual(saved, before);
});

test('quotation price keys identify pending service additions and changes to the agreed rate', () => {
 const saved = quotation(), withoutPending = structuredClone(saved), changedRate = structuredClone(saved);
 delete withoutPending.pendingQuantityItems;
 changedRate.pendingQuantityItems[0].rate = 71000;
 assert.notEqual(quotationPriceKey(saved), quotationPriceKey(withoutPending));
 assert.notEqual(quotationPriceKey(saved), quotationPriceKey(changedRate));
 const same = structuredClone(saved); same.createdAt = 'later'; same.preparedBy = 'another employee';
 assert.equal(quotationPriceKey(saved), quotationPriceKey(same));
});

function contractFixture(withPending) {
 const documentCalls = [], rpcCalls = [];
 const project = { id: projectId, project_number: 'PRJ-202611-0038', project_name: 'Pending quantity fixture',
  branch: 'Karkh', governorate: null, sales_status: 'quotation_approved', additional_openings_state: null };
 const snapshot = quotation();
 if (!withPending) delete snapshot.pendingQuantityItems;
 const stored = { project_id: projectId, revision: 4, stage: 'approved', quotation: snapshot,
  contract: null, signed_at: null, evidence: null, accepted_at: null, accepted_by: null };
 const admin = {
  from(table) {
   assert.equal(table, 'sales_workflows', 'The approved quotation comes from the saved workflow');
   return { select() { return this; }, eq() { return this; }, async maybeSingle() { return { data: stored, error: null }; } };
  },
  async rpc(name, args) { rpcCalls.push({ name, args }); return { data: { ...stored, stage: 'contract' }, error: null }; },
 };
 const route = modules({
  'next/server': { NextResponse: { json: (body, options) => ({ body, status: options?.status ?? 200 }) } },
  '@/lib/workflow/access': { salesProject: async () => ({ admin, auth: { role: 'Admin', user: { id: actorId } }, project }) },
  '@/lib/contracts/uploadedTerms': {},
  '@/lib/contracts/numbering': { formatWorkflowContractNumber: () => { documentCalls.push('number'); return 'CONTRACT-FIXTURE'; } },
  '@/lib/auth/projectBranchAccess': { effectiveProjectBranch: value => value.branch },
  '@/lib/contracts/agreement2027Server': {
   async loadAgreement2027Snapshot() { documentCalls.push('snapshot'); return { fields: { clientLegalName: 'Fixture client', directPhone: '', clientClassification: 'فرد' } }; },
   agreement2027Terms() { documentCalls.push('terms'); return []; },
  },
 })('app/api/sales-flow/[projectId]/route');
 const post = () => route.POST(new Request(`http://localhost:3003/api/sales-flow/${projectId}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'contract', revision: 4, template: 'commercial' }),
 }), { params: Promise.resolve({ projectId }) });
 return { stored, documentCalls, rpcCalls, post };
}

test('contract generation retains a pending service quantity while preparing the approved contract', async () => {
 const fixture = contractFixture(true), before = structuredClone(fixture.stored);
 const result = await fixture.post();
 assert.equal(result.status, 200);
 assert.deepEqual(fixture.documentCalls, ['number', 'snapshot', 'terms']);
 assert.equal(fixture.rpcCalls.length, 1);
 assert.equal(fixture.rpcCalls[0].name, 'advance_sales_flow');
 assert.equal(fixture.rpcCalls[0].args.p_action, 'contract');
 assert.deepEqual(fixture.stored.quotation.pendingQuantityItems, [pending()]);
 assert.deepEqual(fixture.stored, before);
});

test('the contract guard permits the existing approved quotation flow once no pending service remains', async () => {
 const fixture = contractFixture(false), before = structuredClone(fixture.stored);
 const result = await fixture.post();
 assert.equal(result.status, 200);
 assert.deepEqual(fixture.documentCalls, ['number', 'snapshot', 'terms']);
 assert.equal(fixture.rpcCalls.length, 1);
 assert.equal(fixture.rpcCalls[0].name, 'advance_sales_flow');
 assert.equal(fixture.rpcCalls[0].args.p_action, 'contract');
 assert.deepEqual(fixture.stored, before);
});
