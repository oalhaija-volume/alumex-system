import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import React from 'react';
import * as reactDom from 'react-dom';
import * as jsx from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';

let locale = 'en';
const dictionaries = Object.fromEntries(['en', 'ar'].map(language => [language,
 JSON.parse(readFileSync(new URL(`../messages/${language}.json`, import.meta.url), 'utf8')).terms]));
const dependencies = {
 react: React, 'react-dom': reactDom, 'react/jsx-runtime': jsx,
 '@/components/i18n/I18nProvider': { useI18n: () => ({ locale, direction: locale === 'ar' ? 'rtl' : 'ltr',
  term: (value, replacements = {}) => (dictionaries[locale][value] ?? value ?? '').replace(/\{([^{}]+)\}/g, (all, key) => replacements[key] ?? all),
  formatNumber: value => new Intl.NumberFormat('en-GB', { maximumFractionDigits: 2 }).format(value),
  formatMoney: value => `${new Intl.NumberFormat('en-GB').format(value)} IQD`, formatDate: String, formatDateTime: String,
 }) },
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
 const source = ts.transpileModule(readFileSync(url, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
 }).outputText;
 new Function('require', 'exports', source)(name => {
  if (Object.hasOwn(dependencies, name)) return dependencies[name];
  if (name.startsWith('@/')) return load(`../src/${name.slice(2)}`);
  if (name.startsWith('.')) return load(new URL(name, url));
  throw new Error(`Unexpected document dependency ${name}`);
 }, exports);
 return exports;
}
const { buildAgreement2027Snapshot, emptyAgreement2027Fields } = load('../src/lib/contracts/agreement2027.ts');
const { agreement2027Terms } = load('../src/lib/contracts/agreement2027Content.ts');
const { ContractPaymentPreview } = load('../src/components/contracts/ContractPaymentPreview.tsx');
const { ContractPaymentSummary } = load('../src/components/contracts/ContractPaymentSummary.tsx');
const { SavedContractDocument } = load('../src/components/contracts/SavedContractDocument.tsx');
const { SourceAgreement2027Document } = load('../src/components/contracts/SourceAgreement2027Document.tsx');
const { selectedAgreement2027Products } = load('../src/lib/contracts/agreement2027Products.ts');
const { agreement2027ProductCards } = load('../src/components/contracts/Agreement2027SelectedProducts.tsx');
const render = (component, props) => renderToStaticMarkup(React.createElement(component, props));
const at = '2026-12-14T08:00:00Z';
const pendingId = '11111111-1111-4111-8111-111111111111';
const pendingItem = () => ({ id: pendingId, name: 'اعمال هيكل وتركيب', unit: 'sqm', rate: 70000, quantity: null, total: null, quantityPending: true });
function contract(kind, scenario = 'mixed') {
 const line = (id, name, amount, type, direction, model) => ({
  opening: { id, floor: 'F1', room: 'Office', width: 100, height: 100, quantity: 1, opening_type: type, opening_direction: direction },
  system: { id: `system-${id}`, name, unit: 'sqm', rate: amount, quantity: 1, total: amount },
  ...(model ? { systemModel: model } : {}), glass: null, extras: [], area: 1, total: amount,
 });
 const quote = { version: 2, lines: scenario === 'only' ? [] : [
  line('sliding', 'Alumex System', 1500000, 'Window', 'Sliding', 'A16'),
  line('hinged', 'Alumex System', 500000, 'Window', 'Hinged', '4500'),
  line('curtain', 'Curtain Wall', 1000000, 'Curtain Wall', null),
 ], additionalItems: [], pendingQuantityItems: [pendingItem()], total: scenario === 'only' ? 0 : 3000000, currency: 'IQD', createdAt: at, preparedBy: 'fixture-sales' };
 if (scenario === 'quantity-and-price') quote.lines.push({
  opening: { id: 'roof', floor: 'Roof', room: 'Atrium', width: 300, height: 285, quantity: 1, opening_type: 'Skylight', opening_direction: null },
  system: { id: 'skylight:roof', name: 'Skylight', unit: 'item', rate: 0, quantity: 1, total: 0, pricePending: true },
  glass: null, extras: [], area: 8.55, total: 0,
 });
 const fields = emptyAgreement2027Fields();
 fields.clientLegalName = 'Fixture client'; fields.directPhone = '00000000000'; fields.salesEngineerName = 'Fixture sales';
 return { template: kind, number: 'KH-202612-4052', createdAt: at, quotation: quote,
  client: { name: 'Fixture client', mobile: null, client_type: 'individual' },
  project: { number: 'KH-202612-4052', name: 'Fixture project', address: 'Baghdad' },
  terms: agreement2027Terms(kind), agreement2027: buildAgreement2027Snapshot(quote, kind, fields) };
}

for (const language of ['en', 'ar']) for (const kind of ['residential', 'commercial', 'hybered']) for (const scenario of ['mixed', 'only', 'quantity-and-price']) {
 test(`${language}: ${kind} ${scenario} preview keeps amounts provisional`, () => {
  locale = language;
  const source = contract(kind, scenario), before = structuredClone(source);
  const html = render(ContractPaymentPreview, { total: source.quotation.total, quotation: source.quotation, kind });
  assert.match(html, /data-payment-pending="true"/);
  assert.doesNotMatch(html, /data-contract-payment-stage|data-amount=|data-payment-schedule=|data-schedule-subtotal=|NaN/);
  assert.match(html, scenario === 'only' ? /<bdi>TBD<\/bdi>/ : /3,000,000 IQD \+ TBD/);
  assert.doesNotMatch(html, /(?:>|\s)0 IQD/);
  assert.ok(html.includes(dictionaries[language]['The contract can be created with TBD quantities or prices. The total and payment amounts remain provisional until they are finalized.']));
  assert.deepEqual(source, before);
 });
 test(`${language}: ${kind} ${scenario} contract retains unknown scope and its known rate`, () => {
  locale = language;
  const source = contract(kind, scenario), before = structuredClone(source);
  const html = render(SavedContractDocument, { contract: source });
  assert.match(html, /data-payment-pending="true"/);
  assert.match(html, /اعمال هيكل وتركيب/);
  assert.match(html, /الكمية: TBD المتر المربع\./);
  assert.match(html, /المبلغ: TBD دينار عراقي\./);
  assert.match(html, /سعر المتر المربع: 70,000 دينار عراقي\./);
  assert.match(html, /استكمال جميع الكميات والأسعار/);
  assert.doesNotMatch(html, /data-payment-stage=|data-payment-scope-subtotal=|data-contract-payment-value="combined-signing-amount"|NaN/);
  assert.match(html, scenario === 'only' ? /قيمة العقد حسب عرض السعر المعتمد: TBD دينار عراقي\./ : /3,000,000 \+ TBD/);
  if (scenario === 'only') assert.doesNotMatch(html, /(?:>|\s)0 (?:د\.ع|دينار عراقي|IQD)|صفر دينار/);
  assert.deepEqual(source, before);
 });
}

for (const kind of ['residential', 'commercial', 'hybered']) test(`${kind} summary withholds final advance and balance while retaining a confirmed receipt`, () => {
 const source = contract(kind), before = structuredClone(source);
 const html = render(ContractPaymentSummary, { contract: source, payment: { status: 'confirmed', totalPaid: 400000,
  receipt: { amount: 400000, currency: 'IQD', confirmedAt: at, contractNumber: source.number } } });
 assert.match(html, /3,000,000 د.ع \+ TBD/);
 assert.match(html, /data-contract-payment-value="agreed-amount">TBD/);
 assert.match(html, /data-contract-payment-value="balance">TBD/);
 assert.match(html, /data-contract-payment-value="received-amount"[^]*?400,000 د.ع/);
 assert.doesNotMatch(html, /data-contract-signing-scope=|data-contract-payment-value="combined-signing-amount"|2,600,000/);
 assert.deepEqual(source, before);
});

for (const scenario of ['mixed', 'only', 'quantity-and-price']) test(`legacy ${scenario} contract includes TBD quantity schedule without finalized installments`, () => {
 const source = contract('residential', scenario);
 delete source.agreement2027.documentLayout; delete source.agreement2027.selectedProductsOnly; delete source.agreement2027.compactLayout;
 const before = structuredClone(source), html = render(SavedContractDocument, { contract: source });
 assert.match(html, /data-agreement-section="specifications"/);
 assert.match(html, /اعمال هيكل وتركيب/);
 assert.match(html, /70,000/);
 assert.match(html, /data-quantity-pending="true"/);
 assert.match(html, /data-payment-pending="true"/);
 assert.match(html, /استكمال جميع الكميات والأسعار/);
 assert.doesNotMatch(html, /data-payment-stage=|data-contract-payment-value="combined-signing-amount"/);
 assert.deepEqual(source, before);
});

test('old source layout gains selected pending scope and its known unit rate', () => {
 const source = contract('commercial');
 source.agreement2027.selectedProductsOnly = false; source.agreement2027.compactLayout = false;
 source.agreement2027.fields.clientLegalName = ''; source.agreement2027.fields.directPhone = ''; source.client.mobile = '07700000000';
 const html = render(SourceAgreement2027Document, { contract: source });
 assert.match(html, /data-agreement-product=/);
 assert.match(html, /اعمال هيكل وتركيب/);
 assert.match(html, /الكمية: TBD المتر المربع/);
 assert.match(html, /70,000/);
 assert.match(html, /data-agreement-field="firstPartyName"[^>]*>Fixture client/);
 assert.match(html, /07700000000/);
 assert.doesNotMatch(html, /data-payment-stage=/);
});

test('pending service card never invents quantity or area and paginates all saved details', () => {
 const source = contract('residential', 'only');
 const before = structuredClone(source), products = selectedAgreement2027Products(source.quotation, []);
 assert.equal(products.length, 1);
 assert.equal(products[0].quantityPending, true);
 assert.deepEqual(products[0].rates, [70000]);
 const cards = agreement2027ProductCards(products, 60), rows = cards.flatMap(card => card.rows).join('\n');
 assert.match(rows, /الكمية: TBD المتر المربع/);
 assert.match(rows, /المبلغ: TBD دينار عراقي/);
 assert.match(rows, /70,000/);
 assert.doesNotMatch(rows, /^الكمية: [01]|^المبلغ: 0 /m);
 assert.ok(cards.length > 1);
 assert.deepEqual(source, before);
});
