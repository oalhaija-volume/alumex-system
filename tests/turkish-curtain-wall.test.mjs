import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { typeScriptModules } from './helpers/load-typescript-module.mjs';

const load = typeScriptModules();
const rules = load('lib/workflow/catalogRules');
const pricing = load('lib/workflow/pricing');
const { quotationRateGroups } = load('lib/quotations/groupRates');
const { quotationItemGroups } = load('lib/quotations/itemGroups');
const { hyberedPaymentSubtotals, hyberedPaymentSchedules } = load('lib/contracts/hybered');
const curtain = { id: 'turkish-curtain', name: 'Turkish Curtain Wall', category: 'facade_service', unit: 'sqm', unit_price: 220000, is_active: true };
const catalog = [curtain,
  { id: 'glass', name: 'Low-E Glass', category: 'glass_option', unit: 'sqm', unit_price: 20000, is_active: true },
  { id: 'film', name: 'Glass film shades', category: 'addon', unit: 'sqm', unit_price: 10000, is_active: true },
];
const wall = { id: 'wall', floor: 'GF', room: 'Facade', opening_type: 'Curtain Wall', opening_direction: null, width: 200, height: 300, quantity: 2 };
const choice = { openingId: wall.id, systemId: curtain.id, extras: [] };
const facade = { id: curtain.id, quantity: 1, measurements: [{ label: 'North facade', width: 2, height: 3, quantity: 2 }], extras: [] };

test('Turkish curtain wall is an exact curtain family and facade product, independent of a legacy section category', () => {
  for (const name of ['Turkish Curtain Wall', '  TURKISH   CURTAIN WALL  ']) {
    const product = { ...curtain, name, category: 'aluminum_section' };
    assert.equal(rules.isCurtainWall(product), true);
    assert.equal(rules.catalogKind(product), 'facade');
    assert.equal(rules.normalizeCatalogItem(product).category, 'facade_service');
    assert.equal(pricing.isQuotationCurtainRateEditable(rules.normalizeCatalogItem(product)), true);
  }
  for (const name of ['Turkish Curtain Wall Extra', 'Turkish Curtain Wall Arch', 'Premium Turkish Curtain Wall']) {
    assert.equal(rules.isCurtainWall({ name }), false);
  }
  assert.deepEqual(pricing.systemOptions(wall, catalog), [curtain]);
  for (const opening_type of ['Window', 'Door']) {
    assert.deepEqual(pricing.systemOptions({ ...wall, opening_type, opening_direction: 'Sliding' }, catalog), []);
  }
  assert.deepEqual(pricing.systemOptions(wall, [{ ...curtain, is_active: false }]), []);
});

test('measured Turkish curtain walls use the 220000 IQD default for every repeated square metre', () => {
  const quote = pricing.priceQuotation([wall], [choice], catalog, 'sales');
  assert.equal(quote.lines[0].system.name, 'Turkish Curtain Wall');
  assert.equal(quote.lines[0].area, 12);
  assert.deepEqual([quote.lines[0].system.rate, quote.lines[0].system.quantity, quote.total], [220000, 12, 2640000]);
});

test('standalone Turkish curtain walls use measured facade repetitions at the same catalog default', () => {
  assert.ok(pricing.additionalOptions(catalog).some(product => product.id === curtain.id));
  const quote = pricing.priceQuotation([], [], catalog, 'sales', [facade]);
  assert.deepEqual([quote.additionalItems[0].rate, quote.additionalItems[0].quantity, quote.total], [220000, 12, 2640000]);
  assert.deepEqual(quote.additionalItems[0].measurements, facade.measurements);
});

test('measured Turkish curtain walls retain compatible glass, glazing type, film and per-opening arches', () => {
  assert.deepEqual(pricing.glassOptions(wall, catalog, curtain.id).map(product => product.id), ['glass']);
  assert.deepEqual(pricing.addonOptions(wall, catalog, curtain.id).map(product => product.id), ['film']);
  const quote = pricing.priceQuotation([wall], [{ ...choice, glassId: 'glass', curtainWallGlassType: 'double',
    extras: [{ id: 'film', quantity: 1 }], hasCurtainWallArch: true }], catalog, 'sales');
  const line = quote.lines[0];
  assert.equal(line.curtainWallGlassType, 'double');
  assert.equal(line.glass.total, 240000);
  assert.deepEqual(line.extras.map(extra => [extra.name, extra.quantity, extra.total]), [
    ['Glass film shades', 12, 120000], ['Curtain Wall Arch', 2, 300000],
  ]);
  assert.equal(quote.total, 3300000);
  assert.deepEqual(pricing.repriceQuotation(quote, catalog, 'editor').lines[0], line);
});

test('standalone Turkish curtain walls retain glazing, facade film and a project arch', () => {
  const quote = pricing.priceQuotation([], [], catalog, 'sales', [{ ...facade, curtainWallGlassType: 'single',
    extras: [{ id: 'film', quantity: 1 }], hasCurtainWallArch: true }]);
  const item = quote.additionalItems[0];
  assert.equal(item.curtainWallGlassType, 'single');
  assert.deepEqual(item.extras.map(extra => [extra.name, extra.quantity, extra.total]), [
    ['Glass film shades', 12, 120000], ['Curtain Wall Arch', 1, 150000],
  ]);
  assert.equal(quote.total, 2910000);
  assert.deepEqual(pricing.repriceQuotation(quote, catalog, 'editor').additionalItems[0], item);
});

test('measured and standalone Turkish curtain walls join the curtain group and commercial Hybered schedule', () => {
  for (const quote of [pricing.priceQuotation([wall], [choice], catalog, 'sales'), pricing.priceQuotation([], [], catalog, 'sales', [facade])]) {
    const groups = quotationItemGroups(quote);
    assert.equal(groups.length, 1);
    assert.equal(groups[0].label, 'Curtain Wall');
    assert.equal(groups[0].area, 12);
    assert.equal(groups[0].subtotal, 2640000);
    assert.deepEqual(hyberedPaymentSubtotals(quote), { residential: 0, commercial: 2640000, rawResidential: 0, rawCommercial: 2640000, total: 2640000 });
    assert.deepEqual(hyberedPaymentSchedules(quote).map(schedule => [schedule.id, schedule.subtotal]), [['commercial', 2640000]]);
  }
  const rateGroup = quotationRateGroups([wall], [choice], [facade], catalog).find(group => group.id === 'curtain-wall');
  assert.equal(rateGroup.count, 2);
  assert.equal(rateGroup.rate, 220000);
});

test('future catalog changes and explicit repricing leave saved Turkish curtain quotations intact', () => {
  const saved = pricing.priceQuotation([wall], [choice], catalog, 'sales', [facade]);
  const before = structuredClone(saved);
  const changed = catalog.map(product => product.id === curtain.id ? { ...product, unit_price: 250000 } : product);
  assert.equal(pricing.priceQuotation([wall], [choice], changed, 'sales', [facade]).total, 6000000);
  assert.equal(pricing.repriceQuotation(saved, changed, 'editor').total, 6000000);
  assert.deepEqual(saved, before);
  assert.equal(saved.total, 5280000);
  const negotiated = pricing.priceQuotation([wall], [{ ...choice, systemRate: 210000 }], catalog, 'sales');
  assert.equal(pricing.repriceQuotation(negotiated, changed, 'editor').lines[0].system.rate, 210000);
});

test('English and Arabic labels use the same canonical catalog identity', () => {
  for (const [locale, label] of [['en', 'Turkish Curtain Wall'], ['ar', 'كيرتن تركي']]) {
    const messages = JSON.parse(readFileSync(new URL(`../messages/${locale}.json`, import.meta.url), 'utf8'));
    assert.equal(messages.terms[curtain.name], label);
  }
});
