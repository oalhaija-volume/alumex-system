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
  const source = ts.transpileModule(readFileSync(url, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  new Function('require', 'exports', source)(name => {
    if (Object.hasOwn(dependencies, name)) return dependencies[name];
    if (name.startsWith('@/')) return load(`../src/${name.slice(2)}`);
    if (name.startsWith('.')) return load(new URL(name, url));
    throw new Error(`Unexpected module ${name}`);
  }, exports);
  return exports;
}
const { priceQuotation } = load('../src/lib/workflow/pricing.ts');
const { OpeningSchedule } = load('../src/components/workflow/CommercialDocument.tsx');
const first = { id: 'first', floor: 'F3', room: 'Skylight', width: 73, height: 252, quantity: 1, opening_type: 'Skylight', opening_direction: null };
const second = { ...first, id: 'second', width: 200, height: 150, quantity: 2 };
const quotation = () => priceQuotation([first, second], [
  { openingId: first.id, systemId: '', skylightUnitPrice: 150000, extras: [] },
  { openingId: second.id, systemId: '', skylightUnitPrice: 225000, extras: [] },
], [], 'indoor');

test('quotation schedule renders each Skylight unit price, quantity and amount in its total', () => {
  const quote = quotation(), before = structuredClone(quote);
  const html = renderToStaticMarkup(React.createElement(OpeningSchedule, { quote }));
  assert.equal(quote.total, 600000);
  assert.match(html, /data-item-group="skylight"/);
  for (const amount of ['150000', '225000', '450000', '600000 IQD']) assert.ok(html.includes(amount), amount);
  assert.match(html, />1 item</);
  assert.match(html, />2 item</);
  assert.match(html, /73 × 252/);
  assert.match(html, /3 openings/);
  assert.doesNotMatch(html, /Billable area|Aluminum \/ system|Skylights are priced separately/);
  assert.deepEqual(quote, before);
});

test('historical quotations retain their Skylight exclusion notice without changing saved totals', () => {
  const quote = { lines: [], total: 100000, currency: 'IQD', preparedBy: 'indoor', createdAt: '2026-11-01T00:00:00Z', skylightsPricedSeparately: true };
  const before = structuredClone(quote);
  const html = renderToStaticMarkup(React.createElement(OpeningSchedule, { quote }));
  assert.match(html, /Skylights are priced separately in the calculator and are not included in this quotation\./);
  assert.match(html, /100000 IQD/);
  assert.deepEqual(quote, before);
});

test('mixed quotation summaries keep sqm charges separate from Skylight item prices', () => {
  const quote = quotation();
  quote.lines.unshift({ opening: { ...first, id: 'window', opening_type: 'Window', opening_direction: 'Sliding', width: 200, height: 100 }, area: 2, system: { id: 'system', name: 'Alumex System', unit: 'sqm', rate: 280000, quantity: 2, total: 560000 }, glass: null, extras: [], total: 560000 });
  quote.total += 560000;
  const html = renderToStaticMarkup(React.createElement(OpeningSchedule, { quote }));
  assert.match(html, /Billable area: 2 m²/);
  assert.match(html, /1160000 IQD/);
  assert.match(html, /data-group-subtotal="skylight"[^]*?600000 IQD/);
});

function withPendingPrices(indices) {
  const quote = quotation();
  for (const index of indices) {
    const line = quote.lines[index];
    quote.total -= line.total;
    line.system = { ...line.system, rate: 0, total: 0, pricePending: true };
    line.total = 0;
  }
  return quote;
}

for (const locale of ['en', 'ar']) {
  test(`${locale}: an unpriced Skylight retains its measurements and shows TBD for all price fields`, () => {
    const quote = withPendingPrices([1]), before = structuredClone(quote);
    const previousLocale = translations.locale;
    translations.locale = locale;
    try {
      const html = renderToStaticMarkup(React.createElement(OpeningSchedule, { quote }));
      const pendingRow = html.match(/<tbody[^>]*data-price-pending="true"[^>]*>([^]*?)<\/tbody>/)?.[1];
      assert.ok(pendingRow);
      assert.equal((pendingRow.match(/<bdi dir="ltr">TBD<\/bdi>/g) ?? []).length, 3);
      assert.match(pendingRow, /200 × 150/);
      assert.match(pendingRow, />2 item</);
      assert.doesNotMatch(pendingRow, /class="document-table-number[^>]*>0</);
      assert.match(html, /data-group-subtotal="skylight"[^]*?150000 IQD \+ TBD/);
      assert.match(html, /class="document-total"[^]*?150000 IQD \+ TBD/);
      assert.match(html, /Skylight prices marked TBD are not included in the total\./);
      assert.deepEqual(quote, before);
    } finally {
      translations.locale = previousLocale;
    }
  });
}

test('a quotation containing only unpriced Skylights shows TBD instead of a zero subtotal or grand total', () => {
  const quote = withPendingPrices([0, 1]);
  const html = renderToStaticMarkup(React.createElement(OpeningSchedule, { quote }));
  assert.match(html, /data-group-subtotal="skylight"[^]*?<strong><bdi>TBD<\/bdi><\/strong>/);
  assert.match(html, /class="document-total"[^]*?<strong>TBD<\/strong>/);
  assert.doesNotMatch(html, /0 IQD|\+ TBD/);
});

test('entering a pending Skylight price restores normal quotation amounts and removes the pending notice', () => {
  const quote = withPendingPrices([1]);
  quote.lines[1].system = { ...quote.lines[1].system, rate: 225000, total: 450000 };
  delete quote.lines[1].system.pricePending;
  quote.lines[1].total = 450000;
  quote.total = 600000;
  const html = renderToStaticMarkup(React.createElement(OpeningSchedule, { quote }));
  assert.match(html, /600000 IQD/);
  assert.doesNotMatch(html, /TBD|data-price-pending/);
});
