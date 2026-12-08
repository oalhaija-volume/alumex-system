import assert from 'node:assert/strict';
import test from 'node:test';
import { typeScriptModules } from './helpers/load-typescript-module.mjs';

const load = typeScriptModules();
const { separateSkylightSalesQuotation, otherSystemsQuotation } = load('lib/skylight-workflow/salesQuotation');
const { applyQuotationDiscount, skylightCharge } = load('lib/workflow/pricing');

function quotation() {
 const opening = { id: 'sky', floor: 'Roof', room: 'Atrium', width: 400, height: 300, quantity: 2, opening_type: 'Skylight', opening_direction: null };
 const window = { ...opening, id: 'window', quantity: 1, width: 200, height: 100, opening_type: 'Window', opening_direction: 'Sliding' };
 const system = { id: 'aluminum', name: 'Alumex System', unit: 'sqm', quantity: 2, rate: 250000, total: 500000 };
 return {
  lines: [
   { opening: window, area: 2, system, glass: null, extras: [], total: system.total },
   { opening, area: 24, system: skylightCharge(opening, 100000), glass: null, extras: [], total: 200000 },
  ],
  additionalItems: [{ id: 'service', name: 'Installation', unit: 'item', quantity: 1, rate: 50000, total: 50000 }],
  total: 750000, currency: 'IQD', version: 3, preparedBy: 'sales', createdAt: '2026-12-08T10:00:00Z',
  branch: 'Karkh', excludedOpeningIds: ['removed'],
 };
}

test('new sales quotation keeps Skylights TBD and preserves every other charge and original snapshot', () => {
 const original = quotation(), before = structuredClone(original);
 const separate = separateSkylightSalesQuotation(original);
 assert.deepEqual(original, before);
 assert.equal(separate.skylightsPricedSeparately, true);
 assert.equal(separate.total, 550000);
 assert.deepEqual(separate.lines[0], original.lines[0]);
 assert.deepEqual(separate.additionalItems, original.additionalItems);
 assert.deepEqual(separate.lines[1].opening, original.lines[1].opening);
 assert.deepEqual(separate.lines[1].system, skylightCharge(original.lines[1].opening, undefined));
 assert.equal(separate.lines[1].total, 0);
 assert.equal(separate.lines[1].glass, null);
 assert.deepEqual(separate.lines[1].extras, []);
 for (const key of ['version', 'preparedBy', 'createdAt', 'branch', 'excludedOpeningIds']) assert.deepEqual(separate[key], original[key]);
});

test('independent Skylight prices never enter a saved five-percent discount base', () => {
 const original = applyQuotationDiscount(quotation(), 5), before = structuredClone(original);
 const separate = separateSkylightSalesQuotation(original);
 assert.deepEqual(original, before);
 assert.deepEqual(separate.discount, { percent: 5, subtotal: 550000, amount: 27500 });
 assert.equal(separate.total, 522500);
});

test('other-system document projects pending Skylights out while source request lines and totals remain intact', () => {
 const original = separateSkylightSalesQuotation(quotation()), before = structuredClone(original);
 const projected = otherSystemsQuotation(original);
 assert.deepEqual(original, before);
 assert.deepEqual(projected.lines.map(line => line.opening.id), ['window']);
 assert.equal(projected.total, original.total);
 assert.deepEqual(projected.additionalItems, original.additionalItems);
 assert.equal(projected.skylightsPricedSeparately, true);
 assert.deepEqual(otherSystemsQuotation(quotation()), quotation(), 'Legacy priced document is never projected');
});

test('pure Skylight source retains a pending job while its other-system document has no priced scope', () => {
 const original = quotation(); original.lines = [original.lines[1]]; delete original.additionalItems; original.total = 200000;
 const separate = separateSkylightSalesQuotation(original);
 assert.equal(separate.total, 0);
 assert.equal(separate.lines.length, 1);
 assert.equal(separate.lines[0].system.pricePending, true);
 assert.equal(otherSystemsQuotation(separate).lines.length, 0);
});

test('quotations without Skylights and malformed pending legacy lines are left untouched for display', () => {
 const original = quotation(); original.lines = [original.lines[0]]; original.total = 550000;
 assert.equal(separateSkylightSalesQuotation(original), original);
 assert.equal(otherSystemsQuotation(original), original);
 const invalid = separateSkylightSalesQuotation(quotation()); invalid.lines[1].total = 1;
 assert.equal(otherSystemsQuotation(invalid), invalid);
});
