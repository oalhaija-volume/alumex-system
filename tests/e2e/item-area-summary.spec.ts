import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { expect, test, type APIRequestContext, type BrowserContext, type Page } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import { buildAgreement2027Snapshot, emptyAgreement2027Fields } from '../../src/lib/contracts/agreement2027';
import { agreement2027Terms } from '../../src/lib/contracts/agreement2027Content';
import type { Charge, QuoteLine, QuoteSnapshot, StandaloneCharge } from '../../src/lib/workflow/pricing';
import type { ContractSnapshot } from '../../src/lib/workflow/types';

// Browser plugin unavailable. Render actual read-only document components with
// local styles; every API access and business write is blocked by the fixture.
const output = resolve(`.next/cache/qa-item-area-summary-${Date.now()}-${process.pid}`);
const localHeadless = resolve('.next/cache/qa-client-name/chrome-headless-shell-mac-arm64/chrome-headless-shell');
test.use({ serviceWorkers: 'block', video: 'off', launchOptions: { executablePath: existsSync(localHeadless) ? localHeadless : undefined } });
type Mode = 'quotation' | 'legacy' | 'historical' | 'source-compact' | 'source-full';
type ExpectedRow = { name: string; unit: string; quantity: number };
const charge = (id: string, name: string, unit: string, quantity: number, rate: number): Charge => ({ id, name, unit, quantity, rate, total: Math.round(quantity * rate) });

function mixedQuotation(): QuoteSnapshot {
  const line = (id: string, type: string, direction: string, width: number, height: number, count: number, system: Charge, glass: Charge | null, extras: Charge[], systemModel?: QuoteLine['systemModel']): QuoteLine => ({
    opening: { id, floor: 'GF', room: 'Office', width, height, quantity: count, opening_type: type, opening_direction: direction },
    area: width * height * count / 10000, system, ...(systemModel ? { systemModel } : {}), glass, extras,
    total: system.total + (glass?.total ?? 0) + extras.reduce((sum, item) => sum + item.total, 0),
  });
  const lines = [
    line('small-pro-plus', 'Window', 'Sliding', 50, 50, 2, charge('alumex', 'Alumex System', 'sqm', 2, 300000), charge('glass', 'Low-E Glass', 'sqm', 2, 20000), [charge('subframe', 'Sub Frame', 'item', 2, 15000), charge('film', 'Glass film shades', 'sqm', 2, 8000), charge('bars', 'Georgian bars', 'meter', 3, 6000)], 'A16 Pro+'),
    line('discounted-pro-plus', 'Door', 'Sliding', 100, 200, 1, charge('alumex', 'Alumex System', 'sqm', 2, 260000), charge('glass', 'Low-E Glass', 'sqm', 2, 20000), [charge('subframe', 'Sub Frame', 'item', 1, 15000)], 'A16 Pro+'),
    line('a16', 'Window', 'Sliding', 100, 100, 1, charge('alumex', 'Alumex System', 'sqm', 1, 280000), charge('glass', 'Low-E Glass', 'sqm', 1, 20000), [charge('subframe', 'Sub Frame', 'item', 1, 15000), charge('film', 'Glass film shades', 'sqm', 1, 8000)], 'A16'),
    line('address', 'Window', 'Sliding', 125, 260, 2, charge('address', 'The Address System', 'sqm', 6.5, 490000), null, []),
    line('small-hinged', 'Window', 'Hinged', 60, 60, 3, charge('hinged', 'Alumex Hinged Window', 'sqm', 3, 280000), charge('glass', 'Low-E Glass', 'sqm', 3, 20000), [charge('film', 'Glass film shades', 'sqm', 3, 8000), charge('bars', 'Georgian bars', 'meter', 4, 6000)], '4500'),
  ];
  const additionalItems: StandaloneCharge[] = [
    { ...charge('frontek', 'Frontek', 'sqm', 6500, 99999), areaInput: 'total', extras: [charge('subframe', 'Sub Frame', 'item', 2, 15000)] },
    { ...charge('curtain', 'Curtain Wall', 'sqm', 12.3456, 250000), measurements: [{ label: 'Original facade', width: 2.0576, height: 3, quantity: 2 }], extras: [charge('film', 'Glass film shades', 'sqm', 12.3456, 8000), charge('bars', 'Georgian bars', 'meter', 7, 6000)] },
    { ...charge('subframe', 'Sub Frame', 'item', 4, 15000), projectAddon: true },
    charge('installation', 'Installation service', 'project', 1, 100000),
  ];
  const total = lines.reduce((sum, item) => sum + item.total, 0) + additionalItems.reduce((sum, item) => sum + item.total + (item.extras ?? []).reduce((subtotal, extra) => subtotal + extra.total, 0), 0);
  return { lines, additionalItems, total, currency: 'IQD', version: 4, createdAt: '2026-12-01T08:00:00Z', preparedBy: 'fixture-author' };
}

const expectedRows: ExpectedRow[] = [
  { name: 'ALUMEX A16 Pro+', unit: 'sqm', quantity: 4 },
  { name: 'ALUMEX A16', unit: 'sqm', quantity: 1 },
  { name: 'ALUMEX 4500', unit: 'sqm', quantity: 3 },
  { name: 'The Address System', unit: 'sqm', quantity: 6.5 },
  { name: 'Low-E Glass', unit: 'sqm', quantity: 8 },
  { name: 'Glass film shades', unit: 'sqm', quantity: 18.3456 },
  { name: 'Georgian bars', unit: 'meter', quantity: 14 },
  { name: 'Sub Frame', unit: 'item', quantity: 10 },
  { name: 'Frontek', unit: 'sqm', quantity: 6500 },
  { name: 'Curtain Wall', unit: 'sqm', quantity: 12.3456 },
  { name: 'Installation service', unit: 'project', quantity: 1 },
];

function contractFor(quote: QuoteSnapshot, mode: Exclude<Mode, 'quotation'>): ContractSnapshot {
  const fields = emptyAgreement2027Fields(); fields.clientLegalName = 'Approved area client'; fields.directPhone = '07700000000'; fields.clientClassification = 'فرد';
  const agreement = buildAgreement2027Snapshot(quote, 'residential', fields);
  if (mode === 'historical') delete agreement.documentLayout;
  if (mode === 'source-full') { delete agreement.compactLayout; delete agreement.selectedProductsOnly; }
  return { number: `KH-AREA-${mode}`, createdAt: quote.createdAt, template: 'residential', branch: 'Karkh', quotation: structuredClone(quote), client: { name: fields.clientLegalName, mobile: '07700000000', client_type: 'individual' }, project: { name: 'Saved area project', number: 'PRJ-AREA-SUMMARY', address: 'Baghdad', branch: 'Karkh' }, terms: agreement2027Terms('residential'), ...(mode === 'legacy' ? {} : { agreement2027: agreement }) };
}

test.beforeAll(async () => {
  mkdirSync(output, { recursive: true });
  writeFileSync(resolve(output, 'entry.tsx'), `import React from 'react';import {createRoot} from 'react-dom/client';import {I18nProvider} from '@/components/i18n/I18nProvider';import {DocumentPaper,DocumentHeader,DocumentParties,OpeningSchedule,DocumentFooter} from '@/components/workflow/CommercialDocument';import {SavedContractDocument} from '@/components/contracts/SavedContractDocument';const state=window.__qaItemAreaState;createRoot(document.getElementById('root')!).render(<I18nProvider>{state.mode==='quotation'?<DocumentPaper><DocumentHeader kind="Quotation" number="QT-AREA-SUMMARY" createdAt={state.quote.createdAt}/><DocumentParties client={{name:'Approved area client',mobile:null}} project={{name:'Area project',number:'PRJ-AREA-SUMMARY',address:'Baghdad'}}/><OpeningSchedule quote={state.quote} areaBasis="billable"/><DocumentFooter reference="QT-AREA-SUMMARY"/></DocumentPaper>:<SavedContractDocument contract={state.contract} signedAt="2026-12-01T09:00:00Z" evidence={{method:'hard_copy',signer:'Approved area client'}}/>}</I18nProvider>);`);
  writeFileSync(resolve(output, 'loader.cjs'), "const ts=require('typescript');module.exports=function(source){return ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;};");
  writeFileSync(resolve(output, 'css-loader.cjs'), `const postcss=require('postcss');const local=require('next/dist/compiled/postcss-modules-local-by-default');const scope=require('next/dist/compiled/postcss-modules-scope');module.exports=function(source){const done=this.async();postcss([local(),scope({generateScopedName:name=>'qa_item_area_'+name})]).process(source,{from:this.resourcePath}).then(result=>{const names={};result.root.walkRules(':export',rule=>{rule.walkDecls(decl=>{names[decl.prop]=decl.value;});rule.remove();});done(null,'const style=document.createElement("style");style.textContent='+JSON.stringify(result.root.toString())+';document.head.appendChild(style);export default '+JSON.stringify(names)+';');},done);};`);
  writeFileSync(resolve(output, 'extract-pdf.swift'), 'import Foundation\nimport PDFKit\nlet document = PDFDocument(url: URL(fileURLWithPath: CommandLine.arguments[1]))!\nlet data = try JSONSerialization.data(withJSONObject: ["pages": document.pageCount, "text": document.string ?? ""], options: [.sortedKeys])\nprint(String(data: data, encoding: .utf8)!)\n');
  const require = createRequire(resolve('package.json'));
  const { webpack } = require('next/dist/compiled/webpack/webpack');
  type Stats = { hasErrors(): boolean; toString(options: { all: boolean; errors: boolean }): string };
  await new Promise<void>((accept, reject) => webpack({ mode: 'production', target: 'web', context: process.cwd(), devtool: false, entry: resolve(output, 'entry.tsx'), output: { path: output, filename: 'component.js' }, resolve: { extensions: ['.tsx', '.ts', '.js', '.json'], alias: { '@': resolve('src') } }, module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: [resolve(output, 'loader.cjs')] }, { test: /\.module\.css$/, use: [resolve(output, 'css-loader.cjs')] }] }, plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'production' }) }), new webpack.optimize.LimitChunkCountPlugin({ maxChunks: 1 })], optimization: { minimize: false }, performance: { hints: false } }, (error: Error | null, stats: Stats) => error ? reject(error) : stats.hasErrors() ? reject(new Error(stats.toString({ all: false, errors: true }))) : accept()));
});

async function mount(page: Page, context: BrowserContext, request: APIRequestContext, locale: 'en' | 'ar', mode: Mode, quote = mixedQuotation()) {
  const messages = JSON.parse(readFileSync(resolve(`messages/${locale}.json`), 'utf8'));
  const term = (value: string) => messages.terms[value] ?? value;
  const contract = mode === 'quotation' ? null : contractFor(quote, mode);
  // Contracts must keep their own frozen quantities, even when a later working
  // quotation contains a different product and area.
  const currentQuote = mode === 'quotation' ? quote : { ...quote, lines: [], additionalItems: [charge('later', 'LATER WORKING PRODUCT', 'sqm', 999, 1000)], total: 999000, version: 5 };
  const state = { mode, quote: currentQuote, contract };
  const before = structuredClone(state), errors: string[] = [], unexpected: string[] = [];
  const login = await request.get('/login'); expect(login.status()).toBe(200);
  const styles = [...(await login.text()).matchAll(/<link[^>]*rel="stylesheet"[^>]*>/g)].map(match => match[0]).join('');
  const path = `/${mode === 'quotation' ? 'quotation' : 'contract'}/item-area-summary-${mode}`;
  const html = `<!doctype html><html lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${styles}<title>Alumex item area summary</title></head><body><div id="root"></div><script>window.__qaItemAreaState=${JSON.stringify(state).replaceAll('<', '\\u003c')}</script><script src="/qa/item-area-summary.js"></script></body></html>`;
  await context.addInitScript(value => localStorage.setItem('alumex_locale', value), locale);
  await context.route('**/*', route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== 'http://localhost:3003') { unexpected.push(req.method() + ' ' + url.origin); return route.abort('blockedbyclient'); }
    if (url.pathname === path && req.resourceType() === 'document') return route.fulfill({ contentType: 'text/html', body: html });
    if (url.pathname === '/qa/item-area-summary.js') return route.fulfill({ contentType: 'text/javascript', body: readFileSync(resolve(output, 'component.js')) });
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method()) || url.pathname.startsWith('/api/')) { unexpected.push(req.method() + ' ' + url.pathname); return route.fulfill({ status: 405, json: { error: 'Business requests blocked' } }); }
    return route.continue();
  });
  page.on('pageerror', error => errors.push(error.message)); page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.goto(path); await expect(page).toHaveURL('http://localhost:3003' + path); await expect(page).toHaveTitle(messages.app.title);
  const paper = page.locator('.commercial-document'), summary = paper.locator('[data-item-area-summary]');
  await expect(paper).toBeVisible(); await expect(summary).toHaveCount(1); await expect(summary.getByRole('heading', { name: term('Total area by item'), exact: true })).toBeVisible();
  return { term, state, before, errors, unexpected, paper, summary, quote };
}

for (const locale of ['en', 'ar'] as const) for (const mode of ['quotation', 'legacy', 'historical', 'source-compact', 'source-full'] as const) test(`${locale}: ${mode} prints saved area and quantity for every item`, async ({ page, context, request }, testInfo) => {
  test.setTimeout(90000);
  const f = await mount(page, context, request, locale, mode);
  const rows = f.summary.locator('tbody tr[data-item-area-row]'); await expect(rows).toHaveCount(expectedRows.length);
  for (const expected of expectedRows) {
    // Find by the saved expanded product name, including an explicit model.
    const selected = f.summary.locator(`[data-item-area-row][data-product-name=${JSON.stringify(expected.name)}]`);
    await expect(selected).toHaveCount(1); await expect(selected).toHaveAttribute('data-unit', expected.unit);
    expect(Number(await selected.getAttribute('data-quantity'))).toBeCloseTo(expected.quantity, 8);
    await expect(selected).toContainText(new Intl.NumberFormat('en-GB', { maximumFractionDigits: 4 }).format(expected.quantity));
    if (expected.unit !== 'sqm') await expect(selected).not.toContainText(f.term('m²'));
  }
  await expect(f.summary).toContainText('6,500'); await expect(f.summary).toContainText('12.3456');
  await expect(f.summary).not.toContainText('LATER WORKING PRODUCT');
  expect(Number(await f.paper.locator('.document-total [data-area]').getAttribute('data-area'))).toBeCloseTo(6526.8456, 8);
  await expect(f.paper.locator('.document-total strong')).toContainText(new Intl.NumberFormat('en-GB').format(f.quote.total));
  expect(await f.summary.locator('td,th').evaluateAll(cells => cells.filter(cell => cell.scrollWidth > cell.clientWidth + 1).map(cell => cell.textContent))).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await f.summary.screenshot({ path: testInfo.outputPath(`${locale}-${mode}-item-areas-screen.png`) });
  const sourcePages = await f.paper.locator('[data-agreement-page]').count();
  await page.emulateMedia({ media: 'print' }); await expect(f.summary).toBeVisible(); await expect(rows).toHaveCount(expectedRows.length);
  expect(await f.summary.locator('thead').evaluate(element => getComputedStyle(element).display)).toBe('table-header-group');
  expect(await rows.first().evaluate(element => getComputedStyle(element).breakInside)).toBe('avoid');
  await f.summary.screenshot({ path: testInfo.outputPath(`${locale}-${mode}-item-areas-print.png`) });
  if (testInfo.project.name === 'desktop-chromium') {
    await page.evaluate(async () => { await document.fonts.ready; await Promise.all(Array.from(document.querySelectorAll<HTMLImageElement>('.commercial-document img')).map(image => image.decode())); });
    const pdf = await page.pdf({ path: testInfo.outputPath(`${locale}-${mode}-item-areas.pdf`), format: 'A4', preferCSSPageSize: true, printBackground: true });
    expect((await PDFDocument.load(pdf)).getPageCount()).toBeGreaterThanOrEqual(mode.startsWith('source-') ? sourcePages + 1 : 1);
  }
  expect(await page.evaluate(() => (window as unknown as { __qaItemAreaState: unknown }).__qaItemAreaState)).toEqual(f.before);
  assert.deepEqual(f.state, f.before); expect(f.errors).toEqual([]); expect(f.unexpected).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: long item summaries remain readable across printed pages with repeated headers`, async ({ page, context, request }, testInfo) => {
  test.setTimeout(120000);
  const base = mixedQuotation(), items: StandaloneCharge[] = Array.from({ length: 45 }, (_, index) => charge(`long-${index}`, `SKU${String(index + 1).padStart(2, '0')} — Approved custom facade product with a long saved reference — مواصفات معتمدة للواجهة`, 'sqm', 100 + index / 10, 1000));
  const quote: QuoteSnapshot = { ...base, lines: [], additionalItems: items, total: items.reduce((sum, item) => sum + item.total, 0) };
  const f = await mount(page, context, request, locale, 'quotation', quote);
  await expect(f.summary.locator('[data-item-area-row]')).toHaveCount(45);
  expect(await f.summary.locator('td,th').evaluateAll(cells => cells.filter(cell => cell.scrollWidth > cell.clientWidth + 1).map(cell => cell.textContent))).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.emulateMedia({ media: 'print' }); await expect(f.summary).toBeVisible();
  expect(await f.summary.locator('thead').evaluate(element => getComputedStyle(element).display)).toBe('table-header-group');
  if (testInfo.project.name === 'desktop-chromium') {
    const path = testInfo.outputPath(`${locale}-many-item-areas.pdf`);
    const pdf = await page.pdf({ path, format: 'A4', printBackground: true }); expect((await PDFDocument.load(pdf)).getPageCount()).toBeGreaterThan(2);
    if (process.platform === 'darwin') {
      const extracted = JSON.parse(execFileSync('swift', ['-module-cache-path', resolve(output, 'swift-cache'), resolve(output, 'extract-pdf.swift'), path], { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 })) as { pages: number; text: string };
      // PDFKit can insert null glyphs into Arabic runs and expand the initial
      // word's ligatures. The final quantity label is unique to this table's
      // heading and remains stable in both directions.
      const normalized = (value: string) => value.normalize('NFKC').replace(/[\u0000-\u001f\s\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '');
      const text = normalized(extracted.text), heading = normalized(f.term('Total area / quantity').split('/').at(-1)!);
      expect(text).toContain('SKU01'); expect(text).toContain('SKU45'); expect(text.split(heading).length - 1).toBeGreaterThan(1);
      writeFileSync(testInfo.outputPath(`${locale}-many-item-pdf-text.json`), JSON.stringify(extracted, null, 2));
    }
  }
  expect(await page.evaluate(() => (window as unknown as { __qaItemAreaState: unknown }).__qaItemAreaState)).toEqual(f.before);
  expect(f.errors).toEqual([]); expect(f.unexpected).toEqual([]);
});
