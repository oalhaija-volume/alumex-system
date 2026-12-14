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
const { agreement2027Terms, agreement2027PaymentSchedule } = load('../src/lib/contracts/agreement2027Content.ts');
const { ContractPaymentPreview } = load('../src/components/contracts/ContractPaymentPreview.tsx');
const { ContractPaymentSummary } = load('../src/components/contracts/ContractPaymentSummary.tsx');
const { SavedContractDocument } = load('../src/components/contracts/SavedContractDocument.tsx');
const render = (component, props) => renderToStaticMarkup(React.createElement(component, props));
const at = '2026-12-14T08:00:00Z';
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9WlrfVkAAAAASUVORK5CYII=';

function quotation() {
 const line = (id, name, amount, type, direction, model) => ({
  opening: { id, floor: 'F1', room: 'Office', width: 100, height: 100, quantity: 1,
   opening_type: type, opening_direction: direction },
  system: { id: `system-${id}`, name, unit: 'sqm', rate: amount, quantity: 1, total: amount },
  ...(model ? { systemModel: model } : {}), glass: null, extras: [], area: 1, total: amount,
 });
 return { version: 2, lines: [line('sliding', 'Alumex System', 1500000, 'Window', 'Sliding', 'A16'),
  line('hinged', 'Alumex System', 500000, 'Window', 'Hinged', '4500'),
  line('curtain', 'Curtain Wall', 1000000, 'Curtain Wall', null)],
 additionalItems: [], total: 3000000, currency: 'IQD', createdAt: at, preparedBy: 'fixture-sales' };
}

function contract(kind = 'hybered') {
 const quote = quotation(), fields = emptyAgreement2027Fields();
 fields.clientLegalName = 'Fixture client'; fields.directPhone = '00000000000'; fields.salesEngineerName = 'Fixture sales';
 return { template: kind, number: 'KH-PRJ-FIXTURE-2', createdAt: at, quotation: quote,
  client: { name: 'Fixture client', mobile: null, client_type: 'individual' },
  project: { number: 'PRJ-FIXTURE', name: 'Fixture project', address: 'Baghdad' },
  terms: agreement2027Terms(kind), agreement2027: buildAgreement2027Snapshot(quote, kind, fields) };
}

for (const language of ['en', 'ar']) test(`${language}: Hybered preview calculates each schedule against its own subtotal`, () => {
 locale = language;
 const quote = quotation(), before = structuredClone(quote);
 const html = render(ContractPaymentPreview, { total: quote.total, quotation: quote, kind: 'hybered' });
 assert.match(html, /data-payment-schedule="residential" data-schedule-subtotal="2000000"/);
 assert.match(html, /data-payment-schedule="commercial" data-schedule-subtotal="1000000"/);
 assert.deepEqual([...html.matchAll(/data-percent="([^"]+)" data-amount="([^"]+)"/g)].map(row => [Number(row[1]), Number(row[2])]),
  [[50, 1000000], [50, 1000000], [30, 300000], [30, 300000], [35, 350000], [5, 50000]]);
 assert.match(html, /3,000,000 IQD/);
 assert.doesNotMatch(html, /data-amount="1500000"|data-amount="900000"|NaN/);
 assert.deepEqual(quote, before);
});

test('Hybered preview requires the actual matching quotation instead of splitting a fabricated total', () => {
 assert.throws(() => render(ContractPaymentPreview, { total: 3000000, kind: 'hybered' }), /Quotation details/);
 assert.throws(() => render(ContractPaymentPreview, { total: 1, quotation: quotation(), kind: 'hybered' }), /Quotation details/);
});

test('Hybered summary states both scope advances and their combined amount without claiming receipt', () => {
 const source = contract(), before = structuredClone(source);
 const html = render(ContractPaymentSummary, { contract: source, payment: { status: 'unconfirmed', receipt: null } });
 assert.match(html, /data-contract-signing-scope="residential"[^]*?50%[^]*?2,000,000 د.ع[^]*?1,000,000 د.ع/);
 assert.match(html, /data-contract-signing-scope="commercial"[^]*?30%[^]*?1,000,000 د.ع[^]*?300,000 د.ع/);
 assert.match(html, /data-contract-payment-value="combined-signing-amount"[^]*?1,300,000 د.ع/);
 assert.match(html, /لم تؤكد المالية استلام دفعة لهذا العقد/);
 assert.match(html, /لا تُعد إقراراً باستلامها/);
 assert.deepEqual(source, before);
});

test('Hybered printed document shows a distinct type and scoped schedules without exclusive source checkboxes', () => {
 locale = 'ar';
 const source = contract(), before = structuredClone(source);
 const html = render(SavedContractDocument, { contract: source });
 assert.match(html, /data-agreement-contract-type="hybered"/);
 assert.match(html, /عقد هجين \(Hybered\)/);
 assert.match(html, /data-payment-scope-subtotal="residential" data-subtotal="2000000"/);
 assert.match(html, /data-payment-scope-subtotal="commercial" data-subtotal="1000000"/);
 assert.equal((html.match(/data-payment-stage="/g) ?? []).length, 6);
 assert.match(html, /data-contract-type="commercial"[^>]*>[^<]*<\/span>/);
 assert.doesNotMatch(html, /aria-checked="true"[^>]*data-contract-type="(?:commercial|residential)"/);
 assert.match(html, /تطبق نسب هذا الجدول على هذه القيمة فقط/);
 assert.deepEqual(source, before);
});

test('Hybered type changes still use the compact renderer when a saved agreement has no source-layout flags', () => {
 const source = contract();
 delete source.agreement2027.documentLayout; delete source.agreement2027.selectedProductsOnly; delete source.agreement2027.compactLayout;
 const html = render(SavedContractDocument, { contract: source });
 assert.match(html, /data-agreement-typesetting="uniform"/);
 assert.match(html, /data-agreement-contract-type="hybered"/);
 assert.match(html, /data-payment-scope-subtotal="commercial"/);
 assert.doesNotMatch(html, /data-contract-signature-space/);
});

test('Hybered signed copies render saved signatures once while preserving payment due amounts', () => {
 const source = contract();
 source.agreement2027.fields.companyRepresentativeName = 'Fixture company';
 source.agreement2027.fields.companyRepresentativeDate = '2026-12-14';
 source.agreement2027.fields.companyRepresentativeSignature = png;
 const html = render(SavedContractDocument, { contract: source, signedAt: at,
  evidence: { method: 'digital', signer: 'Fixture client', signature: png }, payment: { status: 'unconfirmed', receipt: null } });
 assert.equal((html.match(/alt="توقيع العميل"/g) ?? []).length, 1);
 assert.equal((html.match(/alt="توقيع ممثل الشركة"/g) ?? []).length, 1);
 assert.match(html, /data-contract-payment-value="combined-signing-amount"[^]*?1,300,000 د.ع/);
 assert.doesNotMatch(html, /data-contract-signature-space|data-contract-payment-value="received-amount"[^]*?>1,300,000 د.ع/);
});

test('a provisional Hybered contract retains TBD Skylight handling instead of presenting final installments', () => {
 const source = contract();
 source.quotation.lines.push({ opening: { id: 'roof', floor: 'F2', room: 'Rooftop', width: 300, height: 285, quantity: 1, opening_type: 'Skylight', opening_direction: null },
  system: { id: 'skylight:roof', name: 'Skylight', rate: 0, unit: 'item', quantity: 1, total: 0, rateSource: 'quotation', pricePending: true },
  glass: null, extras: [], area: 8.55, total: 0 });
 source.agreement2027 = buildAgreement2027Snapshot(source.quotation, 'hybered', emptyAgreement2027Fields());
 const html = render(SavedContractDocument, { contract: source });
 assert.match(html, /data-agreement-contract-type="hybered"/);
 assert.match(html, /data-payment-pending="true"/);
 assert.doesNotMatch(html, /data-payment-stage="|data-contract-payment-value="combined-signing-amount"/);
});

test('Hybered signing amount remains separate from a genuine partial Finance receipt and balance', () => {
 const source = contract();
 const html = render(ContractPaymentSummary, { contract: source, payment: { status: 'confirmed',
  receipt: { amount: 1000000, currency: 'IQD', confirmedAt: at, contractNumber: source.number } } });
 assert.match(html, /data-contract-payment-value="combined-signing-amount"[^]*?1,300,000 د.ع/);
 assert.match(html, /data-contract-payment-value="received-amount"[^]*?1,000,000 د.ع/);
 assert.match(html, /data-contract-payment-value="balance"[^]*?2,000,000 د.ع/);
});

test('one-portion Hybered previews omit empty scopes rather than displaying zero-value payment groups', () => {
 const quote = quotation(); quote.lines = quote.lines.filter(line => line.opening.opening_type === 'Curtain Wall'); quote.total = 1000000;
 const html = render(ContractPaymentPreview, { total: quote.total, quotation: quote, kind: 'hybered' });
 assert.match(html, /data-payment-schedule="commercial" data-schedule-subtotal="1000000"/);
 assert.doesNotMatch(html, /data-payment-schedule="residential"/);
 assert.equal((html.match(/data-contract-payment-stage=/g) ?? []).length, 4);
});

for (const kind of ['residential', 'commercial']) test(`existing ${kind} previews keep their flat full-total policy`, () => {
 const quote = quotation();
 const html = render(ContractPaymentPreview, { total: quote.total, kind });
 const expected = agreement2027PaymentSchedule(quote.total, kind);
 assert.deepEqual([...html.matchAll(/data-percent="([^"]+)" data-amount="([^"]+)"/g)].map(row => [Number(row[1]), Number(row[2])]),
  expected.map(stage => [stage.percent, stage.amount]));
 assert.doesNotMatch(html, /data-payment-schedule=|data-schedule-subtotal=|Hybered/);
 const saved = render(SavedContractDocument, { contract: contract(kind) });
 assert.doesNotMatch(saved, /data-agreement-contract-type="hybered"|data-payment-scope-subtotal=/);
});
