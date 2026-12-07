import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as jsx from 'react/jsx-runtime';
import ts from 'typescript';

const dependencies = {
 react: React, 'react/jsx-runtime': jsx,
 '@/components/i18n/I18nProvider': { useI18n: () => ({ locale: 'en', direction: 'ltr', term: value => value, formatNumber: value => String(value), formatMoney: value => `${value} IQD`, formatDate: value => value }) },
};
const cache = new Map();
function load(path) {
 const initial = path instanceof URL ? path : new URL(path, import.meta.url);
 const url = existsSync(initial) ? initial : ['.ts', '.tsx', '.json'].map(extension => new URL(initial.href + extension)).find(candidate => existsSync(candidate));
 assert.ok(url, `Missing module ${initial}`);
 if (url.pathname.endsWith('.css')) return {};
 if (url.pathname.endsWith('.json')) return JSON.parse(readFileSync(url, 'utf8'));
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
const { buildAgreement2027Snapshot, emptyAgreement2027Fields } = load('../src/lib/contracts/agreement2027.ts');
const { agreement2027Terms } = load('../src/lib/contracts/agreement2027Content.ts');
const { selectedAgreement2027Products } = load('../src/lib/contracts/agreement2027Products.ts');
const { agreement2027ProductCards } = load('../src/components/contracts/Agreement2027SelectedProducts.tsx');
const { LegacyAgreement2027Document } = load('../src/components/contracts/LegacyAgreement2027Document.tsx');
const skylight = { id: 'skylight', floor: 'RF', room: 'Skylight', width: 200, height: 300, quantity: 1, opening_type: 'Skylight', opening_direction: null };

function fixture(knownPrice) {
 const openings = [skylight, ...(knownPrice ? [{ ...skylight, id: 'priced' }] : [])];
 const quote = priceQuotation(openings, openings.map(opening => ({ openingId: opening.id, systemId: '', extras: [], ...(opening.id === 'priced' ? { skylightUnitPrice: knownPrice } : {}) })), [], 'sales');
 return { number: 'KAR-PRJ-1-1', template: 'commercial', createdAt: '2026-12-07T10:00:00Z', createdBy: 'sales', branch: 'Karkh',
  client: { name: 'Client', mobile: '07700000000', client_type: 'individual' }, project: { name: 'Project', number: 'PRJ-1', address: 'Address' }, quotation: quote,
  terms: agreement2027Terms('commercial'), agreement2027: buildAgreement2027Snapshot(quote, 'commercial', emptyAgreement2027Fields()) };
}

for (const knownPrice of [undefined, 500000]) test(`pending contract product retains TBD without a zero rate (${knownPrice ?? 'all TBD'})`, () => {
 const contract = fixture(knownPrice), before = structuredClone(contract);
 const products = selectedAgreement2027Products(contract.quotation);
 assert.equal(products.length, knownPrice ? 2 : 1);
 const pending = products.find(product => product.pricePending);
 assert.ok(pending);
 assert.deepEqual(pending.rates, []);
 if (knownPrice) assert.deepEqual(products.find(product => !product.pricePending).rates, [knownPrice]);
 const rows = agreement2027ProductCards(products).flatMap(card => card.rows).join('\n');
 assert.match(rows, /TBD/); assert.doesNotMatch(rows, /: 0 دينار/);
 assert.deepEqual(contract, before);
});

for (const knownPrice of [undefined, 500000]) test(`legacy contract keeps pending value and payment schedule provisional (${knownPrice ?? 'all TBD'})`, () => {
 const contract = fixture(knownPrice), before = structuredClone(contract);
 const html = renderToStaticMarkup(React.createElement(LegacyAgreement2027Document, { contract }));
 assert.match(html, knownPrice ? /500,000 د\.ع \+ TBD/ : /<bdi>TBD<\/bdi>/);
 assert.match(html, /data-payment-pending/);
 assert.doesNotMatch(html, /data-payment-stage=|فقط صفر دينار عراقي لا غير/);
 assert.deepEqual(contract, before);
});

