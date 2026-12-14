import assert from 'node:assert/strict';
import test from 'node:test';
import {
 normalizePendingQuantityItems, hasPendingQuantityItems, preservePendingQuantityItems,
} from '../src/lib/quotations/pendingQuantities.ts';

const serviceId = '3b0deb11-c9fe-4c2b-874f-e6af96408508';
const pending = () => ({ id: serviceId, name: 'اعمال هيكل وتركيب', unit: 'sqm', rate: 70000,
 quantity: null, total: null, quantityPending: true });
const quote = () => ({ lines: [], additionalItems: [], total: 149275632, currency: 'IQD', pendingQuantityItems: [pending()] });
const resolved = (patch = {}) => ({ id: serviceId, name: 'Installation / اعمال هيكل وتركيب', unit: 'sqm', rate: 70000,
 quantity: 2.5, total: 175000, ...patch });

test('pending quantity has an agreed rate but no manufactured quantity or amount', () => {
 const source = [pending()], before = structuredClone(source);
 const normalized = normalizePendingQuantityItems(source);
 assert.deepEqual(normalized, source);
 assert.notEqual(normalized, source);
 assert.notEqual(normalized[0], source[0]);
 assert.equal(normalized[0].quantity, null);
 assert.equal(normalized[0].total, null);
 assert.equal(normalized[0].rate, 70000);
 assert.deepEqual(source, before);
 assert.deepEqual(normalizePendingQuantityItems(undefined), []);
 assert.equal(hasPendingQuantityItems({ pendingQuantityItems: normalized }), true);
 for (const value of [undefined, null, {}, { pendingQuantityItems: [] }]) assert.equal(hasPendingQuantityItems(value), false);
});

test('normalization trims display names and detects duplicate catalog identities across case', () => {
 assert.deepEqual(normalizePendingQuantityItems([{ ...pending(), id: serviceId.toUpperCase(), name: '  اعمال  هيكل وتركيب  ' }]), [pending()]);
 assert.throws(() => normalizePendingQuantityItems([pending(), { ...pending(), id: serviceId.toUpperCase() }]), /only once/);
});

test('malformed pending rows cannot turn unknown quantities or totals into numeric charges', () => {
 const invalidPatches = [
  { id: '' }, { id: 'missing-service' }, { id: null }, { id: ` ${serviceId}` },
  { name: '' }, { name: '   ' }, { name: 'a'.repeat(101) }, { name: 123 },
  { unit: 'item' }, { unit: 'meter' }, { rate: 0 }, { rate: -1 }, { rate: null }, { rate: '70000' },
  { rate: NaN }, { rate: Infinity }, { rate: 1.5 }, { rate: 10_000_000_001 },
  { quantity: 0 }, { quantity: 1 }, { quantity: 'TBD' }, { quantity: undefined },
  { total: 0 }, { total: 70000 }, { total: 'TBD' }, { total: undefined },
  { quantityPending: false }, { quantityPending: 'true' }, { pricePending: true },
 ];
 for (const patch of invalidPatches) assert.throws(() => normalizePendingQuantityItems([{ ...pending(), ...patch }]), undefined, JSON.stringify(patch));
 for (const value of [null, {}, '', [null], [[]], [70000], [Object.fromEntries(Object.entries(pending()).filter(([key]) => key !== 'rate'))], Array.from({ length: 101 }, pending)]) {
  assert.throws(() => normalizePendingQuantityItems(value));
 }
 assert.throws(() => hasPendingQuantityItems({ pendingQuantityItems: [{ ...pending(), quantity: 0 }] }));
});

test('saving an older-client draft preserves pending services, fixed rates and the known quotation total', () => {
 const saved = quote(), next = { lines: [], additionalItems: [], total: 149275632, currency: 'IQD' };
 const before = structuredClone({ saved, next });
 Object.freeze(saved.pendingQuantityItems[0]); Object.freeze(saved.pendingQuantityItems); Object.freeze(saved);
 Object.freeze(next.additionalItems); Object.freeze(next.lines); Object.freeze(next);
 const result = preservePendingQuantityItems(saved, next);
 assert.deepEqual(result.pendingQuantityItems, [pending()]);
 assert.equal(result.total, 149275632);
 assert.equal(result.pendingQuantityItems[0].quantity, null);
 assert.equal(result.pendingQuantityItems[0].total, null);
 assert.notEqual(result.lines, next.lines);
 assert.deepEqual({ saved, next }, before);
 const replayed = preservePendingQuantityItems(JSON.parse(JSON.stringify(result)), { ...next, pendingQuantityItems: [] });
 assert.deepEqual(replayed.pendingQuantityItems, [pending()], 'Omitting or sending an empty pending array must not discard an unresolved saved service');
});

test('a real positive quantity and amount on the same service explicitly resolve its pending row', () => {
 const saved = quote(), next = { lines: [], additionalItems: [resolved()], total: 149450632 };
 const before = structuredClone({ saved, next });
 const result = preservePendingQuantityItems(saved, next);
 assert.equal(Object.hasOwn(result, 'pendingQuantityItems'), false);
 assert.deepEqual(result.additionalItems, [resolved()]);
 assert.equal(result.total, next.total);
 assert.deepEqual({ saved, next }, before);
});

test('zero, string, missing or nonfinite measurements cannot silently resolve a pending service', () => {
 for (const patch of [
  { quantity: 0 }, { quantity: -1 }, { quantity: null }, { quantity: 'TBD' }, { quantity: '2.5' },
  { quantity: NaN }, { quantity: Infinity }, { quantity: 1_000_001 }, { total: 0 }, { total: -1 },
  { total: null }, { total: '175000' }, { total: NaN }, { total: Infinity }, { total: 1.5 },
  { total: 174999 },
  { rate: 0 }, { rate: '70000' }, { rate: NaN }, { unit: 'item' }, { name: '' },
  { quantityPending: true }, { pricePending: true },
 ]) {
  const result = preservePendingQuantityItems(quote(), { additionalItems: [resolved(patch)], total: 149275632 });
  assert.deepEqual(result.pendingQuantityItems, [pending()], JSON.stringify(patch));
 }
 const unrelated = resolved({ id: '11111111-1111-4111-8111-111111111111' });
 assert.deepEqual(preservePendingQuantityItems(quote(), { additionalItems: [unrelated] }).pendingQuantityItems, [pending()]);
 assert.throws(() => preservePendingQuantityItems(quote(), { additionalItems: [resolved(), resolved()] }), /only once/);
});

test('quantity resolution uses exact decimal half-up amounts and the quotation minimum', () => {
 for (const charge of [resolved({ quantity: 1.005, rate: 100, total: 101 }), resolved({ quantity: 0.000001, rate: 1, total: 1 })]) {
  assert.equal(Object.hasOwn(preservePendingQuantityItems(quote(), { additionalItems: [charge] }), 'pendingQuantityItems'), false);
 }
 assert.deepEqual(preservePendingQuantityItems(quote(), { additionalItems: [resolved({ quantity: 1.005, rate: 100, total: 100 })] }).pendingQuantityItems, [pending()]);
});

test('new pending rows survive and catalog refreshes cannot overwrite a previously agreed rate', () => {
 const created = preservePendingQuantityItems(undefined, quote());
 assert.deepEqual(created.pendingQuantityItems, [pending()]);
 const additionalPending = { ...pending(), id: '11111111-1111-4111-8111-111111111111', name: 'Another service', rate: 90000 };
 const merged = preservePendingQuantityItems(quote(), { pendingQuantityItems: [pending(), additionalPending], total: 149275632 });
 assert.deepEqual(merged.pendingQuantityItems, [pending(), additionalPending]);
 for (const patch of [{ rate: 80000 }, { name: 'A different service' }]) {
  assert.throws(() => preservePendingQuantityItems(quote(), { pendingQuantityItems: [{ ...pending(), ...patch }] }), /saved service and rate/);
 }
 const ordinary = { additionalItems: [resolved()], total: 175000 };
 assert.deepEqual(preservePendingQuantityItems(undefined, ordinary), ordinary);
 assert.equal(Object.hasOwn(preservePendingQuantityItems(undefined, ordinary), 'pendingQuantityItems'), false);
});
