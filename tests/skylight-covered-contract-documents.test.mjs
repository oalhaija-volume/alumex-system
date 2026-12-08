import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import React from 'react';
import * as reactDom from 'react-dom';
import * as jsx from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';

const dependencies = {
 react: React, 'react-dom': reactDom, 'react/jsx-runtime': jsx,
 '@/components/i18n/I18nProvider': { useI18n: () => ({ locale: 'en', direction: 'ltr', term: (value, replacements = {}) => value.replace(/\{([^{}]+)\}/g, (all, key) => replacements[key] ?? all), formatNumber: String, formatMoney: value => `${value} IQD`, formatDate: String }) },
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
 const code = ts.transpileModule(readFileSync(url, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
 new Function('require', 'exports', code)(name => {
  if (Object.hasOwn(dependencies, name)) return dependencies[name];
  if (name.startsWith('@/')) return load(`../src/${name.slice(2)}`);
  if (name.startsWith('.')) return load(new URL(name, url));
  throw new Error(`Unexpected dependency ${name}`);
 }, exports);
 return exports;
}
const { acceptedSkylightQuotationCharge, hasPendingSkylightPrices, skylightCharge } = load('../src/lib/workflow/pricing.ts');
const { buildSkylightQuotationAddition } = load('../src/lib/contracts/skylightQuotationAddition.ts');
const { buildScopeAdditionContract } = load('../src/lib/contracts/scopeAddition.ts');
const { buildAgreement2027Snapshot, emptyAgreement2027Fields } = load('../src/lib/contracts/agreement2027.ts');
const { agreement2027Terms } = load('../src/lib/contracts/agreement2027Content.ts');
const { selectedAgreement2027Products } = load('../src/lib/contracts/agreement2027Products.ts');
const { agreement2027ProductCards } = load('../src/components/contracts/Agreement2027SelectedProducts.tsx');
const { OpeningSchedule } = load('../src/components/workflow/CommercialDocument.tsx');
const { SourceAgreement2027Document } = load('../src/components/contracts/SourceAgreement2027Document.tsx');
const { LegacyAgreement2027Document } = load('../src/components/contracts/LegacyAgreement2027Document.tsx');
const { TypesetCompactAgreement2027Document } = load('../src/components/contracts/TypesetCompactAgreement2027Document.tsx');
const { ContractPaymentSummary } = load('../src/components/contracts/ContractPaymentSummary.tsx');

const at = '2026-12-08T10:00:00Z', projectId = '11111111-1111-4111-8111-111111111111';
function fixture() {
 const first = { id: '22222222-2222-4222-8222-222222222222', opening_type: 'Skylight', opening_direction: null, width: 400, height: 300, quantity: 2, floor: 'Roof', room: 'Atrium' };
 const second = { ...first, id: '33333333-3333-4333-8333-333333333333', quantity: 1, room: 'West' };
 const quote = { lines: [first, second].map(opening => ({ opening, system: skylightCharge(opening, undefined), glass: null, extras: [], area: opening.width * opening.height / 10000 * opening.quantity, total: 0 })), additionalItems: [{ id: 'other', name: 'Other system', unit: 'item', quantity: 1, rate: 500000, total: 500000 }], total: 500000, currency: 'IQD', version: 3, createdAt: at, preparedBy: 'sales', skylightsPricedSeparately: true };
 const source = { quotation: quote, number: 'C1', template: 'commercial', createdAt: at, createdBy: 'sales', client: { name: 'Client', mobile: null, client_type: 'individual' }, project: { number: 'PRJ-1', name: 'Project', address: '' }, terms: agreement2027Terms('commercial'), agreement2027: buildAgreement2027Snapshot(quote, 'commercial', emptyAgreement2027Fields()) };
 const calculations = [first, second].map((opening, index) => ({ id: index ? '55555555-5555-4555-8555-555555555555' : '44444444-4444-4444-8444-444444444444', project_id: projectId, opening_id: opening.id, status: 'completed', revision: 2, request_cycle: 1, opening_snapshot: opening, selling_price_iqd: index ? 125000 : 100000, completed_at: at }));
 const combined = buildSkylightQuotationAddition({ source, currentQuotation: quote, calculations, expectedVersions: calculations.map(job => ({ id: job.id, revision: job.revision, requestCycle: job.request_cycle })), projectId, signerName: 'Client signer', confirmed: true, reference: 'SQ-PRJ-1', actorId: 'sales', createdAt: at, number: 'C1-R1' });
 return { source, combined };
}

test('accepted prices resolve only combined-contract totals while original sales request rows remain TBD', () => {
 const { source, combined } = fixture(), before = structuredClone({ source, combined });
 assert.equal(hasPendingSkylightPrices(source.quotation), true);
 assert.equal(hasPendingSkylightPrices(combined.quotation), false);
 assert.ok(combined.quotation.lines.every(line => line.system.pricePending));
 const html = renderToStaticMarkup(React.createElement(OpeningSchedule, { quote: combined.quotation }));
 assert.match(html, /class="document-total"[^]*?<strong>825000 IQD<\/strong>/);
 assert.match(html, /data-price-pending="true"/);
 assert.match(html, /See signed skylight quotation/);
 assert.match(html, /Signed skylight quotation prices are included in this total\./);
 assert.doesNotMatch(html, /825000 IQD \+ TBD|Skylights are priced separately in the calculator and are not included|Skylight prices marked TBD are not included/);
 assert.deepEqual({ source, combined }, before);
});

test('a partly covered contract remains pending for its unaccepted physical Skylight', () => {
 const { source, combined } = fixture();
 const firstAccepted = combined.quotation.additionalItems[1];
 const partial = buildScopeAdditionContract(source, { lines: [], additionalItems: [firstAccepted], total: firstAccepted.total, currency: 'IQD', createdAt: at, preparedBy: 'sales' }, 'sales', at, 'C1-R1');
 assert.equal(hasPendingSkylightPrices(partial.quotation), true);
 assert.ok(acceptedSkylightQuotationCharge(partial.quotation, partial.quotation.lines[0].opening));
 assert.equal(acceptedSkylightQuotationCharge(partial.quotation, partial.quotation.lines[1].opening), undefined);
 const html = renderToStaticMarkup(React.createElement(OpeningSchedule, { quote: partial.quotation }));
 assert.match(html, /class="document-total"[^]*?<strong>700000 IQD \+ TBD<\/strong>/);
 assert.match(html, /Remaining skylight prices marked TBD are not included in the total\./);
});

test('accepted opening snapshots match scalar fields regardless of JSON key order and reject nested data', () => {
 const { combined } = fixture(), line=combined.quotation.lines[0];
 const charge=combined.quotation.additionalItems[1];
 charge.skylightQuotationOpening=Object.fromEntries(Object.entries(charge.skylightQuotationOpening).reverse());
 assert.equal(acceptedSkylightQuotationCharge(combined.quotation,line.opening),charge);
 charge.skylightQuotationOpening.extra='unexpected';
 assert.equal(acceptedSkylightQuotationCharge(combined.quotation,line.opening),undefined);
 line.opening.extra='unexpected';
 assert.equal(acceptedSkylightQuotationCharge(combined.quotation,line.opening),charge);
 const nested={value:'unsupported'};
 line.opening.extra=nested; charge.skylightQuotationOpening.extra=nested;
 assert.equal(acceptedSkylightQuotationCharge(combined.quotation,line.opening),undefined);
});

test('generic charges and malformed acceptance cannot suppress an unresolved Skylight price', () => {
 for (const alter of [
  item => { delete item.skylightQuotationAcceptance; }, item => { item.skylightQuotationAcceptance.confirmed = false; },
  item => { item.skylightQuotationAcceptance.method = 'draft'; }, item => { item.skylightQuotationAcceptance.signer = ''; },
  item => { item.skylightQuotationAcceptance.calculationId = 'other'; }, item => { item.skylightQuotationAcceptance.requestCycle++; },
  item => { item.skylightQuotationOpening.id = 'another-opening'; }, item => { item.skylightQuotationOpening.width++; },
  item => { item.quantity++; }, item => { item.rate = 0; }, item => { item.total++; }, item => { item.unit = 'sqm'; },
  item => { item.extras = [{ total: 1 }]; },
 ]) {
  const { combined } = fixture(); alter(combined.quotation.additionalItems[1]); const before = structuredClone(combined);
  assert.equal(hasPendingSkylightPrices(combined.quotation), true);
  assert.equal(acceptedSkylightQuotationCharge(combined.quotation, combined.quotation.lines[0].opening), undefined);
  assert.deepEqual(combined, before);
 }
});

for (const [name, component, props] of [
 ['source PDF', SourceAgreement2027Document, {}], ['legacy', LegacyAgreement2027Document, {}],
 ['compact typeset', TypesetCompactAgreement2027Document, { renderHeader: () => null, renderFields: () => null, renderCoverChecks: () => null }],
 ['payment summary', ContractPaymentSummary, {}],
]) test(`${name}: accepted combined contract prints final amount and actual payment schedule`, () => {
 const { combined } = fixture(), before = structuredClone(combined);
 const products = selectedAgreement2027Products(combined.quotation, combined.agreement2027.openingSpecifications);
 const html = renderToStaticMarkup(React.createElement(component, { contract: combined, products, ...props }));
 assert.match(html, /825,000/);
 assert.doesNotMatch(html, /\+ TBD|data-payment-pending|تُحدد الدفعات بعد تسعير جميع السكاي لايت/);
 if (name !== 'payment summary') assert.match(html, /data-payment-stage/);
 assert.deepEqual(combined, before);
 const cards = agreement2027ProductCards(products);
 assert.ok(cards.some(card => card.rows.some(row => row.includes('100,000'))));
 assert.ok(cards.some(card => card.rows.some(row => row.includes('TBD'))), 'The original physical request remains a TBD reference');
 assert.ok(cards.every(card => !card.rows.some(row => /100,000 \/ TBD|125,000 \/ TBD/.test(row))));
});
