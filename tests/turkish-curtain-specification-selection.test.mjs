import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as jsxRuntime from 'react/jsx-runtime';
import { typeScriptModules } from './helpers/load-typescript-module.mjs';

const load = typeScriptModules();
const { catalogSpecificationProducts, normalizeCatalogSpecificationSelections, selectedCatalogSpecifications } = load('lib/quotations/catalogSpecificationSelection');
const catalog = JSON.parse(readFileSync(new URL('../src/data/catalogSpecifications.json', import.meta.url), 'utf8'));
const charge = (name = 'Turkish Curtain Wall', patch = {}) => ({ id: 'turkish-product', name, unit: 'sqm', rate: 220000, quantity: 6, total: 1320000, ...patch });
const line = (name = 'Turkish Curtain Wall', patch = {}) => ({
  opening: { id: 'wall', floor: 'GF', room: 'Facade', width: 200, height: 300, quantity: 1, opening_type: 'Curtain Wall', opening_direction: null },
  system: charge(name), glass: null, extras: [], area: 6, total: 1320000, ...patch,
});
const quote = (patch = {}) => ({ lines: [line()], additionalItems: [], total: 1320000, currency: 'IQD', createdAt: '2026-12-16T00:00:00Z', preparedBy: 'saved-sales', version: 4, ...patch });
const ids = snapshot => selectedCatalogSpecifications(snapshot).map(sheet => sheet.id);
function freeze(value) {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}

test('exact Turkish products automatically attach one deduplicated sheet across measured and standalone scope', () => {
  const saved = quote({ lines: [line(), line('Turkish Curtain Wall', { opening: { ...line().opening, id: 'second-wall' } })], additionalItems: [charge()] });
  assert.deepEqual(selectedCatalogSpecifications(saved), [{ id: 'turkish-curtain-wall', quotedNames: ['Turkish Curtain Wall'] }]);
  assert.ok(catalogSpecificationProducts(saved).every(product => product.specificationId === 'turkish-curtain-wall'));
  assert.deepEqual(normalizeCatalogSpecificationSelections(saved, [], { requireComplete: true }), []);
  assert.deepEqual(ids(quote({ lines: [], additionalItems: [charge()] })), ['turkish-curtain-wall']);
  assert.deepEqual(ids(quote({ lines: [line('  TURKISH–CURTAIN   WALL  ')] })), ['turkish-curtain-wall']);
});

test('generic curtain systems, lookalike names, accessories and zero quantities do not inherit the Turkish sheet', () => {
  for (const name of ['Curtain Wall', 'Curtain Wall Ex', 'Premium Turkish Curtain Wall', 'Turkish Curtain Wall Extra', 'Turkish Curtain Wall Arch', 'Turkish Curtain Wall Pushout']) {
    assert.deepEqual(ids(quote({ lines: [line(name)] })), [], name);
  }
  assert.deepEqual(ids(quote({ lines: [line('Turkish Curtain Wall', { system: charge(undefined, { quantity: 0 }) })] })), []);
  assert.deepEqual(ids(quote({ lines: [], additionalItems: [] })), []);
});

test('historical manual none or another sheet cannot suppress the automatic Turkish identity', () => {
  const saved = quote({ additionalItems: [charge('Generic Stone', { id: 'stone' })] });
  const [turkish, stone] = catalogSpecificationProducts(saved);
  const otherChoice = { productKey: stone.productKey, specificationId: 'portuguese-stone' };
  for (const specificationId of [null, 'alu-cw']) {
    const oldChoices = [{ productKey: turkish.productKey, specificationId }, otherChoice];
    const snapshot = { ...saved, catalogSpecificationSelections: oldChoices };
    const before = structuredClone(snapshot);
    freeze(snapshot);
    assert.deepEqual(ids(snapshot), ['turkish-curtain-wall', 'portuguese-stone']);
    assert.deepEqual(normalizeCatalogSpecificationSelections(snapshot, oldChoices, { prune: true, requireComplete: true }), [otherChoice]);
    assert.deepEqual(snapshot, before, 'Reading or normalizing returned edit metadata must not rewrite the saved quote');
  }
});

test('new Turkish quotes need no manual choice while unrelated unresolved products retain complete validation', () => {
  const saved = quote({ additionalItems: [charge('Generic Stone', { id: 'stone' })] });
  const [turkish, stone] = catalogSpecificationProducts(saved);
  assert.throws(() => normalizeCatalogSpecificationSelections(saved, [], { requireComplete: true }), /every selected product/);
  const none = { productKey: stone.productKey, specificationId: null };
  assert.deepEqual(normalizeCatalogSpecificationSelections(saved, [none], { requireComplete: true }), [none]);
  assert.throws(() => normalizeCatalogSpecificationSelections(saved, [{ productKey: turkish.productKey, specificationId: 'alu-cw' }]), /already determines/);
});

test('automatic rendering leaves frozen historical business snapshots and returned lists independent', () => {
  const saved = quote();
  const product = catalogSpecificationProducts(saved)[0];
  saved.catalogSpecificationSelections = [{ productKey: product.productKey, specificationId: null }];
  const before = structuredClone(saved);
  freeze(saved);
  const selected = selectedCatalogSpecifications(saved);
  selected[0].quotedNames.push('Changed result only');
  assert.deepEqual(selectedCatalogSpecifications(saved), [{ id: 'turkish-curtain-wall', quotedNames: ['Turkish Curtain Wall'] }]);
  assert.deepEqual(saved, before);
});

function selectorMarkup(locale, snapshot, selections) {
  const terms = JSON.parse(readFileSync(new URL(`../messages/${locale}.json`, import.meta.url), 'utf8')).terms;
  const component = typeScriptModules({
    react: React, 'react/jsx-runtime': jsxRuntime,
    '@/components/i18n/I18nProvider': { useI18n: () => ({ locale, term: value => terms[value] ?? value, formatNumber: String }) },
    '@/components/workflow/ui': { card: 'card', field: 'field' },
    '@/data/catalogSpecifications.json': catalog,
  })('components/quotations/QuotationCatalogSheetSelector');
  return renderToStaticMarkup(React.createElement(component.QuotationCatalogSheetSelector, { quote: snapshot, selections, onChange() {} }));
}

for (const locale of ['en', 'ar']) test(`${locale}: automatic Turkish selector preview shows one source image and a truthful custom source`, () => {
  const saved = quote();
  const oldNone = [{ productKey: catalogSpecificationProducts(saved)[0].productKey, specificationId: null }];
  const sheet = catalog.find(specification => specification.id === 'turkish-curtain-wall');
  assert.equal(sheet.images.length, 1);
  assert.equal(sheet.sourcePage, undefined);
  const markup = selectorMarkup(locale, saved, oldNone);
  assert.ok(markup.includes(sheet.sourceLabel[locale]));
  assert.ok(markup.includes(`/catalog/specifications/${sheet.images[0].file}`));
  assert.equal([...markup.matchAll(/<img\b/g)].length, 1);
  assert.equal(markup.includes('<select'), false, 'An automatic exact match needs no manual catalog picker');
  assert.equal(markup.includes('Catalog page'), false);
  assert.equal(markup.includes('صفحة الكتالوج'), false);
});

for (const locale of ['en', 'ar']) test(`${locale}: existing PDF catalog selector previews retain their real page labels`, () => {
  const saved = quote({ lines: [line('Curtain Wall')] });
  const product = catalogSpecificationProducts(saved)[0];
  const markup = selectorMarkup(locale, saved, [{ productKey: product.productKey, specificationId: 'alu-cw' }]);
  assert.ok(markup.includes(locale === 'ar' ? 'صفحة الكتالوج' : 'Catalog page'));
  assert.ok(markup.includes('<bdi>8</bdi>'));
});
