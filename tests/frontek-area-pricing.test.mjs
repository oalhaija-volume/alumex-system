import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

function load(path, dependencies = {}) {
 const source = ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
 }).outputText;
 const exports = {};
 new Function('require', 'exports', source)(name => {
  assert.ok(name in dependencies, `Unexpected dependency: ${name}`);
  return dependencies[name];
 }, exports);
 return exports;
}
const rules = load('../src/lib/workflow/catalogRules.ts');
const models = load('../src/lib/workflow/alumexModels.ts', { './catalogRules': rules });
const pricing = load('../src/lib/workflow/pricing.ts', { './catalogRules': rules, './alumexModels': models });
const { isFrontek, priceQuotation, quotationAdditionalChoices, quotationPriceKey, repriceQuotation } = pricing;
const catalog = [
 { id: 'frontek', name: 'Frontek', category: 'facade_service', unit: 'sqm', unit_price: 140123, is_active: true },
 { id: 'cladding', name: 'Cladding', category: 'facade_service', unit: 'sqm', unit_price: 80000, is_active: true },
 { id: 'curtain', name: 'Curtain Wall', category: 'facade_service', unit: 'sqm', unit_price: 250000, is_active: true },
 { id: 'door', name: 'Photocell Door', category: 'standalone_product', unit: 'item', unit_price: 1000000, is_active: true },
];
const surfaces = [
 { label: 'Front', width: 2.5, height: 3, quantity: 2 },
 { label: 'Side', width: 2.05, height: 5, quantity: 1 },
];
const direct = (quantity = 25.25, patch = {}) => ({ id: 'frontek', quantity, areaInput: 'total', extras: [], ...patch });
const quote = (items, products = catalog, policy) => priceQuotation([], [], products, 'sales', items, 0, policy);

test('Frontek accepts an entered total m² and rounds money once without inventing dimensions', () => {
 const choice = direct(), before = structuredClone({ choice, catalog });
 const saved = quote([choice]);
 assert.equal(saved.total, 3538106);
 assert.deepEqual(saved.additionalItems, [{ id: 'frontek', name: 'Frontek', unit: 'sqm', rate: 140123, quantity: 25.25, total: 3538106, areaInput: 'total' }]);
 assert.equal(Object.hasOwn(saved.additionalItems[0], 'measurements'), false);
 assert.equal(saved.lines.length, 0);
 assert.deepEqual({ choice, catalog }, before);
});

test('the entered Frontek area survives save, JSON reload and reopening the quotation editor', () => {
 const saved = JSON.parse(JSON.stringify(quote([direct()])));
 const before = structuredClone(saved);
 const choices = quotationAdditionalChoices(saved);
 assert.deepEqual(choices, [direct()]);
 const reconstructed = quote(choices);
 assert.deepEqual(reconstructed.additionalItems, saved.additionalItems);
 assert.equal(reconstructed.total, saved.total);
 assert.deepEqual(saved, before);
});

test('legacy Frontek height/width measurements and saved amounts remain intact when reopened', () => {
 const saved = quote([{ id: 'frontek', quantity: 0, measurements: surfaces, extras: [] }]);
 const before = structuredClone(saved);
 assert.equal(saved.additionalItems[0].quantity, 25.25);
 assert.equal(saved.total, 3538106);
 assert.equal(Object.hasOwn(saved.additionalItems[0], 'areaInput'), false);
 const choices = quotationAdditionalChoices(saved);
 assert.deepEqual(choices[0].measurements, surfaces);
 assert.equal(Object.hasOwn(choices[0], 'areaInput'), false);
 const reconstructed = quote(choices);
 assert.deepEqual(reconstructed.additionalItems, saved.additionalItems);
 assert.deepEqual(saved, before);
});

test('an intentional legacy-to-total conversion drops dimensions only in the new quotation', () => {
 const saved = quote([{ id: 'frontek', quantity: 0, measurements: surfaces }]);
 const before = structuredClone(saved);
 const converted = quote([direct(30.5)]);
 assert.equal(converted.additionalItems[0].quantity, 30.5);
 assert.equal(converted.additionalItems[0].areaInput, 'total');
 assert.equal(Object.hasOwn(converted.additionalItems[0], 'measurements'), false);
 assert.deepEqual(saved, before);
});

test('explicit price refresh retains the entered area and updates only the copied monetary snapshot', () => {
 const saved = quote([direct()]);
 const contract = { number: 'CT-ORIGINAL', quotation: structuredClone(saved), terms: [{ title: 'Delivery', text: 'Saved terms' }] };
 const before = structuredClone({ saved, contract });
 const refreshed = repriceQuotation(saved, catalog.map(item => item.id === 'frontek' ? { ...item, unit_price: 160000 } : item), 'editor');
 assert.equal(refreshed.additionalItems[0].quantity, 25.25);
 assert.equal(refreshed.additionalItems[0].areaInput, 'total');
 assert.equal(refreshed.additionalItems[0].rate, 160000);
 assert.equal(refreshed.total, 4040000);
 assert.equal(Object.hasOwn(refreshed.additionalItems[0], 'measurements'), false);
 assert.deepEqual({ saved, contract }, before);
});

test('legacy measured Frontek remains measured during an explicit catalog price refresh', () => {
 const saved = quote([{ id: 'frontek', quantity: 0, measurements: surfaces }]);
 const before = structuredClone(saved);
 const refreshed = repriceQuotation(saved, catalog.map(item => item.id === 'frontek' ? { ...item, unit_price: 160000 } : item), 'editor');
 assert.deepEqual(refreshed.additionalItems[0].measurements, surfaces);
 assert.equal(Object.hasOwn(refreshed.additionalItems[0], 'areaInput'), false);
 assert.equal(refreshed.additionalItems[0].quantity, 25.25);
 assert.equal(refreshed.total, 4040000);
 assert.deepEqual(saved, before);
});

test('Frontek total-area quotes preserve pricing authorization and coexist with other measured facades', () => {
 const policy = { curtainWallMinimumRate: 210000 };
 const saved = quote([direct(), { id: 'cladding', quantity: 999, measurements: [{ label: 'Facade', width: 2, height: 3, quantity: 2 }] }], catalog, policy);
 assert.deepEqual(saved.pricingPolicy, policy);
 assert.equal(saved.additionalItems[1].quantity, 12);
 assert.deepEqual(saved.additionalItems[1].measurements, [{ label: 'Facade', width: 2, height: 3, quantity: 2 }]);
 assert.equal(Object.hasOwn(saved.additionalItems[1], 'areaInput'), false);
 assert.equal(saved.total, 4498106);
});

for (const quantity of [0, -1, NaN, Infinity, -Infinity, 1000000.000001, '25.25', null, true, {}, []]) {
 test(`total-area validation rejects invalid Frontek input ${String(quantity)}`, () => {
  assert.throws(() => quote([direct(quantity)]), /total Frontek area greater than zero/);
 });
}

test('the documented area limit is accepted, unsafe totals are rejected and tiny positive charges round to one IQD', () => {
 assert.equal(quote([direct(1000000)]).additionalItems[0].quantity, 1000000);
 assert.throws(() => quote([direct()], catalog.map(item => item.id === 'frontek' ? { ...item, unit_price: Number.MAX_SAFE_INTEGER } : item)), /supported limit/);
 assert.equal(quote([direct(1e-12)]).additionalItems[0].total,1);
});

test('total area cannot be combined with measurements, including an empty or malformed measurement list', () => {
 for (const measurements of [surfaces, [], null, {}, '']) assert.throws(() => quote([direct(25.25, { measurements })]), /either total area or measured areas, not both/);
});

test('only Frontek permits total-area entry; other facade and standalone calculations remain unchanged', () => {
 for (const id of ['cladding', 'curtain', 'door']) assert.throws(() => quote([direct(25.25, { id })]), /only for Frontek/);
 assert.throws(() => quote([{ id: 'cladding', quantity: 25.25 }]), /measured areas for this facade/);
 assert.throws(() => quote([{ id: 'frontek', quantity: 25.25 }]), /measured areas for this facade/);
 assert.equal(quote([{ id: 'door', quantity: 2 }]).total, 2000000);
 for (const areaInput of ['measured', '', null, 1, false, {}]) assert.throws(() => quote([direct(25.25, { areaInput })]), /supported facade area input/);
 assert.equal(isFrontek({ name: ' FRONTEK ' }), true);
 assert.equal(isFrontek({ name: 'Frontek accessories' }), false);
});

test('price refresh rejects forged total-area markers or conflicting dimensions without changing saved data', () => {
 const saved = quote([direct()]);
 for (const patch of [{ areaInput: 'measured' }, { measurements: [] }, { quantity: 0 }, { id: 'cladding', name: 'Cladding' }]) {
  const forged = structuredClone(saved);Object.assign(forged.additionalItems[0], patch);
  const before = structuredClone(forged);
  assert.throws(() => repriceQuotation(forged, catalog, 'editor'));
  assert.deepEqual(forged, before);
 }
});

test('the price-preview identity distinguishes a measured Frontek selection from an entered total', () => {
 const total = quote([direct()]);
 const measured = quote([{ id: 'frontek', quantity: 0, measurements: surfaces }]);
 assert.equal(total.total, measured.total);
 assert.notEqual(quotationPriceKey(total), quotationPriceKey(measured));
});
