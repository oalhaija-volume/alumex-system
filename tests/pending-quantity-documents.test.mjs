import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as jsx from 'react/jsx-runtime';
import ts from 'typescript';

const translations = {
  locale: 'en', direction: 'ltr',
  term: (value, replacements = {}) => String(value ?? '').replace(/\{(\w+)\}/g, (match, key) => replacements[key] ?? match),
  formatNumber: value => String(value), formatMoney: value => `${value} IQD`, formatDate: value => value,
};
const dependencies = { react: React, 'react/jsx-runtime': jsx, '@/components/i18n/I18nProvider': { useI18n: () => translations } };
const cache = new Map();
function load(path) {
  const initial = path instanceof URL ? path : new URL(path, import.meta.url);
  const url = existsSync(initial) ? initial : ['.ts', '.tsx'].map(extension => new URL(initial.href + extension)).find(candidate => existsSync(candidate));
  assert.ok(url, `Missing module ${initial}`);
  if (cache.has(url.href)) return cache.get(url.href);
  const exports = {}; cache.set(url.href, exports);
  const source = ts.transpileModule(readFileSync(url, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  new Function('require', 'exports', source)(name => {
    if (Object.hasOwn(dependencies, name)) return dependencies[name];
    if (name.startsWith('@/')) return load(`../src/${name.slice(2)}`);
    if (name.startsWith('.')) return load(new URL(name, url));
    throw new Error(`Unexpected module ${name}`);
  }, exports);
  return exports;
}

const { OpeningSchedule } = load('../src/components/workflow/CommercialDocument.tsx');
const serviceId = '11111111-1111-4111-8111-111111111111';
const pendingService = () => ({
  id: serviceId, name: 'Installation / اعمال هيكل وتركيب', unit: 'sqm', rate: 70000,
  quantity: null, total: null, quantityPending: true,
});
const knownQuotation = () => ({
  lines: [{
    opening: { id: 'window', floor: 'GF', room: 'Living', width: 200, height: 100, quantity: 1, opening_type: 'Window', opening_direction: 'Sliding' },
    area: 2, system: { id: 'system', name: 'Alumex System', unit: 'sqm', rate: 100000, quantity: 2, total: 200000 },
    glass: null, extras: [], total: 200000,
  }],
  additionalItems: [], total: 200000, currency: 'IQD', preparedBy: 'indoor', createdAt: '2026-12-14T00:00:00Z',
});
const render = quote => renderToStaticMarkup(React.createElement(OpeningSchedule, { quote }));
const pendingRow = html => html.match(/<tr[^>]*data-quantity-pending="true"[^>]*>([^]*?)<\/tr>/)?.[1];

for (const locale of ['en', 'ar']) {
  test(`${locale}: TBD service quantity and amount retain the known unit rate and existing total`, () => {
    const quote = { ...knownQuotation(), pendingQuantityItems: [pendingService()] }, before = structuredClone(quote);
    const previousLocale = translations.locale;
    translations.locale = locale;
    try {
      const html = render(quote), row = pendingRow(html);
      assert.ok(row);
      assert.match(row, /Installation \/ اعمال هيكل وتركيب/);
      assert.match(row, /<bdi dir="ltr">TBD<\/bdi> m²/);
      assert.match(row, /<td>70000<\/td>/);
      assert.equal((row.match(/<bdi dir="ltr">TBD<\/bdi>/g) ?? []).length, 2);
      assert.doesNotMatch(row, /NaN|undefined|null|>0<|>0 m²</);
      assert.match(html, /class="document-total"[^]*?<strong>200000 IQD \+ TBD<\/strong>/);
      assert.match(html, /Services with TBD quantities are not included in the total\./);
      assert.match(html, /data-area="2" data-opening-count="1" data-area-basis="billable"/);
      assert.doesNotMatch(html, /data-product-name="Installation/);
      assert.equal(quote.total, 200000);
      assert.deepEqual(quote, before);
    } finally {
      translations.locale = previousLocale;
    }
  });
}

test('a service with unknown quantity alone shows a TBD total without inventing an amount or area', () => {
  const quote = { ...knownQuotation(), lines: [], total: 0, pendingQuantityItems: [pendingService()] };
  const html = render(quote);
  assert.ok(pendingRow(html));
  assert.match(html, /class="document-total"[^]*?<strong>TBD<\/strong>/);
  assert.doesNotMatch(html, /0 IQD|\+ TBD|NaN|0 m²|data-item-area-row/);
});

test('pending service rows appear once alongside multiple priced product groups', () => {
  const quote = knownQuotation();
  quote.additionalItems.push({ id: 'door', name: 'A Swing Door', unit: 'item', rate: 100000, quantity: 1, total: 100000 });
  quote.total += 100000;
  quote.pendingQuantityItems = [pendingService()];
  const html = render(quote);
  assert.equal((html.match(/data-pending-quantity-services="true"/g) ?? []).length, 1);
  assert.equal((html.match(/data-service-id="11111111-1111-4111-8111-111111111111"/g) ?? []).length, 1);
  assert.match(html, /300000 IQD \+ TBD/);
});

test('pending service quantities and pending skylight prices keep their separate notices and one grand-total marker', () => {
  const quote = knownQuotation();
  quote.lines.push({
    opening: { id: 'skylight', floor: 'Roof', room: 'Skylight', width: 200, height: 100, quantity: 1, opening_type: 'Skylight' },
    area: 2, system: { id: 'skylight:skylight', name: 'Skylight', unit: 'item', rate: 0, quantity: 1, total: 0, rateSource: 'quotation', pricePending: true },
    glass: null, extras: [], total: 0,
  });
  quote.pendingQuantityItems = [pendingService()];
  const html = render(quote);
  assert.match(html, /Skylight prices marked TBD are not included in the total\./);
  assert.match(html, /Services with TBD quantities are not included in the total\./);
  assert.match(html, /class="document-total"[^]*?<strong>200000 IQD \+ TBD<\/strong>/);
  assert.doesNotMatch(html, /\+ TBD \+ TBD/);
});

test('quotations without pending quantities retain normal numeric totals and omit the pending section', () => {
  const quote = knownQuotation();
  const html = render(quote);
  assert.doesNotMatch(html, /TBD|data-quantity-pending|data-pending-quantity-services/);
  assert.match(html, /class="document-total"[^]*?<strong>200000 IQD<\/strong>/);
  assert.equal(render({ ...quote, pendingQuantityItems: [] }), html);
});
