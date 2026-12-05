import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import { messagesByLocale } from '../../src/lib/i18n';
import { translateTerm } from '../../src/lib/i18nFormatting';
import { priceQuotation, type CatalogItem, type MeasuredOpening, type QuoteSnapshot } from '../../src/lib/workflow/pricing';
import type { QuotationRevision } from '../../src/lib/workflow/types';

// Browser plugin not available. Render the real quotation workspace against
// read-only local fixtures; every attempted business write is rejected.
const output = resolve(`.next/cache/catalog-specs-qa-20261205-${process.pid}`);
const localHeadless = resolve('.next/cache/qa-client-name/chrome-headless-shell-mac-arm64/chrome-headless-shell');
test.use({ serviceWorkers: 'block', video: 'off', launchOptions: { executablePath: existsSync(localHeadless) ? localHeadless : undefined } });
const projectId = '11111111-1111-4111-8111-111111111111';
const actor = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', name: 'Catalog fixture employee', role: 'Indoor Sales', branch: 'Karkh' };
const project = { id: projectId, project_name: 'Catalog specification project', project_number: 'PRJ-CATALOG', address: 'Baghdad', branch: 'Karkh', sales_status: 'quotation_in_progress', structure_readiness: 'ready', created_by: actor.id, registeredBy: actor.name, created_at: '2026-12-05T08:00:00Z', updated_at: '2026-12-05T08:00:00Z' };
const catalog: CatalogItem[] = [
  { id: 'alumex', name: 'Alumex System', category: 'aluminum_system', unit: 'sqm', unit_price: 300000, is_active: true },
  { id: 'swisspearl', name: 'Swisspearl', category: 'facade_service', unit: 'sqm', unit_price: 100000, is_active: true },
];
const openings: MeasuredOpening[] = [
  { id: 'sliding-one', floor: 'GF', room: 'Office', width: 120, height: 140, quantity: 1, opening_type: 'Window', opening_direction: 'Sliding' },
  { id: 'sliding-two', floor: 'F1', room: 'Bedroom', width: 100, height: 150, quantity: 2, opening_type: 'Window', opening_direction: 'Sliding' },
  { id: 'hinged', floor: 'GF', room: 'Hall', width: 100, height: 200, quantity: 1, opening_type: 'Door', opening_direction: 'Hinged' },
];
const current: QuoteSnapshot = {
  ...priceQuotation(openings, openings.map(opening => ({ openingId: opening.id, systemId: 'alumex', systemModel: opening.opening_direction === 'Sliding' ? 'A16 Pro' as const : '4500' as const, glassId: '', extras: [] })), catalog, actor.id, [{ id: 'swisspearl', quantity: 6, measurements: [{ label: 'Front elevation', width: 2, height: 3, quantity: 1 }] }]),
  version: 2, createdAt: '2026-12-05T09:00:00Z',
};
const skylight: MeasuredOpening = { id: 'skylight', floor: 'Roof', room: 'Hall', width: 200, height: 300, quantity: 1, opening_type: 'Skylight', opening_direction: null };
const archived: QuoteSnapshot = { ...priceQuotation([skylight], [{ openingId: skylight.id, systemId: '', skylightUnitPrice: 800000, extras: [] }], catalog, actor.id), version: 1, createdAt: '2026-12-04T09:00:00Z' };
const history: QuotationRevision[] = [{ version: 1, quotation: archived, contract: null, previous_stage: 'quotation', superseded_at: current.createdAt }];
let bundle = '', stylesheet = '';

test.beforeAll(async ({ request }) => {
  test.setTimeout(60000);
  mkdirSync(output, { recursive: true });
  writeFileSync(resolve(output, 'entry.tsx'), `import React from 'react';import {createRoot} from 'react-dom/client';import {I18nProvider} from '@/components/i18n/I18nProvider';import {QuotationWorkspace} from '@/components/workflow/QuotationWorkspace';import {DocumentPaper} from '@/components/workflow/CommercialDocument';import {QuotationCatalogSpecifications} from '@/components/quotations/QuotationCatalogSpecifications';const book=window.catalogBook;createRoot(document.getElementById('root')!).render(<I18nProvider><aside data-private-print-widget>PRIVATE EMPLOYEE TOOL</aside>{book?<DocumentPaper><QuotationCatalogSpecifications quote={book} reference="QT-CATALOG-BOOK"/></DocumentPaper>:<QuotationWorkspace projectId="${projectId}"/>}</I18nProvider>);`);
  writeFileSync(resolve(output, 'typescript-loader.cjs'), "const ts=require('typescript');module.exports=function(source){return ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;};");
  writeFileSync(resolve(output, 'css-module-loader.cjs'), "module.exports=function(source){const names=[...source.matchAll(/\\.([a-zA-Z_][\\w-]*)/g)].map(match=>match[1]);const css=source.replace(/:global\\(([^)]+)\\)/g,'$1');return 'const sheet=document.createElement(\"style\");sheet.textContent='+JSON.stringify(css)+';document.head.appendChild(sheet);export default '+JSON.stringify(Object.fromEntries(names.map(name=>[name,name])))+';';};");
  writeFileSync(resolve(output, 'extract-pages.swift'), 'import Foundation\nimport PDFKit\nlet document = PDFDocument(url: URL(fileURLWithPath: CommandLine.arguments[1]))!\nlet texts = (0..<document.pageCount).map { document.page(at: $0)?.string ?? "" }\nlet data = try JSONSerialization.data(withJSONObject: texts)\nprint(String(data: data, encoding: .utf8)!)\n');
  const require = createRequire(resolve('package.json'));
  const { webpack } = require('next/dist/compiled/webpack/webpack');
  type Stats = { hasErrors(): boolean; toString(options: { all: boolean; errors: boolean }): string };
  await new Promise<void>((accept, reject) => webpack({ mode: 'production', target: 'web', context: process.cwd(), devtool: false,
    entry: resolve(output, 'entry.tsx'), output: { path: output, filename: 'quotation-catalog.js' },
    resolve: { extensions: ['.tsx', '.ts', '.js', '.json'], alias: { '@': resolve('src') } },
    module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: [resolve(output, 'typescript-loader.cjs')] }, { test: /\.module\.css$/, use: [resolve(output, 'css-module-loader.cjs')] }] },
    plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'production' }) })], optimization: { minimize: false }, performance: { hints: false },
  }, (error: Error | null, stats: Stats) => error ? reject(error) : stats.hasErrors() ? reject(new Error(stats.toString({ all: false, errors: true }))) : accept()));
  bundle = readFileSync(resolve(output, 'quotation-catalog.js'), 'utf8');
  const login = await request.get('/login'); expect(login.status()).toBe(200);
  const links = [...(await login.text()).matchAll(/<link\b[^>]*rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/g)].map(match => match[1].replaceAll('&amp;', '&'));
  expect(links.length).toBeGreaterThan(0);
  stylesheet = (await Promise.all(links.map(async link => { const response = await request.get(link); expect(response.status()).toBe(200); return response.text(); }))).join('\n');
});

async function mountQuotation(page: Page, locale: 'en' | 'ar', quote: QuoteSnapshot, revisions: QuotationRevision[] = history, book = false) {
  const errors: string[] = [], unexpected: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.addInitScript(value => {
    localStorage.setItem('alumex_locale', value);
    const browser = window as Window & { catalogPrintCalls?: number };
    browser.catalogPrintCalls = 0;
    window.print = () => { browser.catalogPrintCalls = (browser.catalogPrintCalls ?? 0) + 1; };
  }, locale);
  await page.route('**/*', route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== 'http://localhost:3003') { unexpected.push(`${request.method()} ${url.origin}`); return route.abort('blockedbyclient'); }
    if (url.pathname === `/quotation/${projectId}` && request.resourceType() === 'document') return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${messagesByLocale[locale].app.title}</title><style>${stylesheet}</style></head><body><div id="root"></div>${book ? `<script>window.catalogBook=${JSON.stringify(quote)};</script>` : ''}<script src="/qa/quotation-catalog.js"></script></body></html>` });
    if (url.pathname === '/qa/quotation-catalog.js') return route.fulfill({ contentType: 'text/javascript', body: bundle });
    if (/^\/qa\/[0-9]+\.quotation-catalog\.js$/.test(url.pathname)) return route.fulfill({ contentType: 'text/javascript', body: readFileSync(resolve(output, url.pathname.slice('/qa/'.length))) });
    if (request.method() !== 'GET') { unexpected.push(`${request.method()} ${url.pathname}`); return route.fulfill({ status: 405, json: { error: 'Business writes blocked in catalog fixture' } }); }
    if (url.pathname === `/api/sales-flow/${projectId}`) return route.fulfill({ json: { project, client: { name: 'Catalog fixture client', mobile: '07700000000', client_type: 'individual' }, openings, catalog, history: revisions, flow: { project_id: projectId, revision: 2, stage: 'quotation', quotation: quote, contract: null, signed_at: null, evidence: null, accepted_at: null, accepted_by: null } } });
    if (url.pathname === '/api/workspace') return route.fulfill({ json: { actor, projects: [project], indoorSales: [actor], outdoorSales: [] } });
    if (url.pathname.startsWith('/api/measurement-reports/')) return route.fulfill({ json: { reports: [] } });
    if (url.pathname.startsWith('/api/')) return route.fulfill({ json: { actor, projects: [project], queue: [], openings: [], indoorSales: [], outdoorSales: [], syncedAt: null } });
    return route.continue();
  });
  await page.goto(`/quotation/${projectId}`);
  await expect(page).toHaveURL(`http://localhost:3003/quotation/${projectId}`);
  await expect(page).toHaveTitle(messagesByLocale[locale].app.title);
  await expect(page.locator('.commercial-document')).toBeVisible();
  if (!book) await expect(page.locator('.document-schedule')).toBeVisible();
  await expect(page.locator('nextjs-portal')).toHaveCount(0);
  return { errors, unexpected };
}

async function waitForDocumentImages(page: Page) {
  return page.locator('.commercial-document').evaluate(async paper => {
    await document.fonts.ready;
    const images = Array.from(paper.querySelectorAll('img'));
    await Promise.all(images.map(image => image.decode()));
    return images.map(image => ({ src: image.getAttribute('src'), width: image.naturalWidth, alt: image.alt }));
  });
}

for (const locale of ['en', 'ar'] as const) test(`${locale}: quotation prints only selected catalog sheets and switches sheets with the saved revision`, async ({ page }, testInfo) => {
  test.setTimeout(60000);
  const { errors, unexpected } = await mountQuotation(page, locale, structuredClone(current));
  const term = (value: string) => translateTerm(locale, value);
  const sheets = page.locator('[data-catalog-specification]');
  await expect(sheets).toHaveCount(3);
  expect(await sheets.evaluateAll(elements => elements.map(element => element.getAttribute('data-catalog-specification')))).toEqual(['alu-16-pro', 'alu-4500', 'swisspearl']);
  for (const sheet of await sheets.all()) {
    await expect(sheet.locator('.document-header')).toHaveCount(1);
    await expect(sheet.locator('.document-footer')).toHaveCount(1);
    await expect(sheet.locator('.document-header')).toContainText('QT-PRJ-CATALOG-R2');
    await expect(sheet.locator('.document-footer')).toContainText('QT-PRJ-CATALOG-R2');
    expect(await sheet.locator('img').count()).toBeGreaterThanOrEqual(2);
  }
  if (locale === 'ar') {
    const slidingDetails = page.locator('[data-catalog-specification="alu-16-pro"] td');
    for (const value of ['1.6–2.0', '13.35 × 4.7']) {
      const numericRun = slidingDetails.getByText(value, { exact: true });
      await expect(numericRun).toHaveJSProperty('tagName', 'BDI');
      await expect(numericRun).toHaveAttribute('dir', 'ltr');
      expect(await numericRun.evaluate(element => getComputedStyle(element).direction)).toBe('ltr');
    }
  }
  const images = await waitForDocumentImages(page);
  expect(images.every(image => image.width > 0 && Boolean(image.alt))).toBe(true);
  expect(images.some(image => image.src?.includes('/catalog/'))).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await sheets.first().screenshot({ path: testInfo.outputPath(`${locale}-catalog-specification-screen.png`) });
  await page.getByRole('button', { name: term('Print quotation'), exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as Window & { catalogPrintCalls?: number }).catalogPrintCalls)).toBe(1);

  // Print media emulation retains the mobile screen's CSS width. The real PDF
  // uses A4 paper, so measure its layout at the corresponding paper viewport.
  const screenViewport = page.viewportSize();
  await page.setViewportSize({ width: 794, height: 1123 });
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByText('PRIVATE EMPLOYEE TOOL', { exact: true })).toBeHidden();
  await expect(page.getByRole('button', { name: term('Print quotation'), exact: true })).toBeHidden();
  for (const sheet of await sheets.all()) {
    expect(await sheet.evaluate(element => getComputedStyle(element).breakBefore)).toBe('page');
    const bounds = await sheet.evaluate(element => {
      const own = element.getBoundingClientRect(), footer = element.querySelector('.document-footer')!.getBoundingClientRect();
      return { height: own.height, scrollHeight: element.scrollHeight, footerBottom: footer.bottom - own.top };
    });
    expect(bounds.height).toBeLessThanOrEqual(269 * 96 / 25.4 + 2);
    expect(bounds.footerBottom).toBeLessThanOrEqual(bounds.height + 1);
  }
  const pdfPath = testInfo.outputPath(`${locale}-quotation-with-specifications.pdf`);
  await page.pdf({ path: pdfPath, format: 'A4', printBackground: true });
  const pdf = await PDFDocument.load(readFileSync(pdfPath));
  expect(pdf.getPageCount()).toBeGreaterThanOrEqual(4);
  for (const pdfPage of pdf.getPages()) {
    // Chromium rounds physical page sizes to device pixels before writing PDF
    // points; allow less than 0.6 mm around the nominal A4 dimensions.
    expect(Math.abs(pdfPage.getWidth() - 595.28)).toBeLessThan(1.5);
    expect(Math.abs(pdfPage.getHeight() - 841.89)).toBeLessThan(1.5);
  }
  if (process.platform === 'darwin') {
    const texts = JSON.parse(execFileSync('swift', ['-module-cache-path', resolve(output, 'swift-cache'), resolve(output, 'extract-pages.swift'), pdfPath], { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 })) as string[];
    writeFileSync(testInfo.outputPath(`${locale}-pdf-page-text.json`), JSON.stringify(texts, null, 2));
    const tail = texts.slice(-3);
    for (const text of tail) {
      const compact = text.normalize('NFKC').replace(/[\s\u200e\u200f\u202a-\u202e]/g, '');
      expect(compact.split('QT-PRJ-CATALOG-R2').length - 1).toBeGreaterThanOrEqual(2);
      expect(compact).not.toContain('PRIVATEEMPLOYEE');
    }
    // Saved quote labels stay in one LTR run even when PDFKit reorders the
    // catalog heading's mixed Arabic/Latin text during extraction.
    expect(tail[0].replace(/\s/g, '').toUpperCase()).toContain('ALUMEXA16PRO');
    expect(tail[1].replace(/\s/g, '').toUpperCase()).toContain('ALUMEX4500');
    expect(tail[2].replace(/\s/g, '').toUpperCase()).toContain('SWISSPEARL');
  }
  await sheets.first().screenshot({ path: testInfo.outputPath(`${locale}-catalog-specification-print.png`) });
  await page.emulateMedia({ media: 'screen' });
  if (screenViewport) await page.setViewportSize(screenViewport);
  await page.getByRole('combobox', { name: term('Quotation version'), exact: true }).selectOption('1');
  await expect(sheets).toHaveCount(1);
  await expect(sheets).toHaveAttribute('data-catalog-specification', 'skylight');
  await expect(sheets.locator('.document-header')).toContainText('QT-PRJ-CATALOG-R1');
  await waitForDocumentImages(page);
  await sheets.screenshot({ path: testInfo.outputPath(`${locale}-archived-skylight-specification.png`) });
  await page.getByRole('combobox', { name: term('Quotation version'), exact: true }).selectOption('current');
  await expect(sheets).toHaveCount(3);
  expect(errors).toEqual([]); expect(unexpected).toEqual([]);
});

test('pushout, arch and curve charges alone do not add catalog specification pages', async ({ page }) => {
  const excluded: QuoteSnapshot = { currency: 'IQD', createdAt: current.createdAt, preparedBy: actor.id, version: 1, lines: [], total: 300000,
    additionalItems: ['Curtain Wall Pushout', 'Curtain Wall Arch', 'Curve'].map((name, index) => ({ id: `excluded-${index}`, name, unit: 'item', quantity: 1, rate: 100000, total: 100000, projectAddon: true })),
  };
  const { errors, unexpected } = await mountQuotation(page, 'en', excluded, []);
  await expect(page.locator('[data-catalog-specification]')).toHaveCount(0);
  await expect(page.locator('.document-total')).toContainText('300,000');
  expect(errors).toEqual([]); expect(unexpected).toEqual([]);
});

test('Saint-Gobain adds one specification sheet only when selected as an optional glass upgrade', async ({ page }) => {
  const upgraded = structuredClone(current);
  for (const line of upgraded.lines) {
    const glass = { id: 'saint-gobain', name: 'Saint-Gobain Glass', unit: 'sqm', quantity: line.system.quantity, rate: 20000, total: Math.round(line.system.quantity * 20000) };
    line.glass = glass;
    line.total += glass.total;
    upgraded.total += glass.total;
  }
  const standard = { ...structuredClone(current), version: 1 };
  const revisions: QuotationRevision[] = [{ version: 1, quotation: standard, contract: null, previous_stage: 'quotation', superseded_at: upgraded.createdAt }];
  const { errors, unexpected } = await mountQuotation(page, 'en', upgraded, revisions);
  const glassSheet = page.locator('[data-catalog-specification="saint-gobain-glass"]');
  await expect(glassSheet).toHaveCount(1);
  await expect(page.locator('[data-catalog-specification]')).toHaveCount(4);
  await waitForDocumentImages(page);
  await expect(glassSheet.locator('.document-header')).toContainText('QT-PRJ-CATALOG-R2');
  await page.getByRole('combobox', { name: 'Quotation version', exact: true }).selectOption('1');
  await expect(glassSheet).toHaveCount(0);
  await expect(page.locator('[data-catalog-specification]')).toHaveCount(3);
  await page.getByRole('combobox', { name: 'Quotation version', exact: true }).selectOption('current');
  await expect(glassSheet).toHaveCount(1);
  expect(errors).toEqual([]); expect(unexpected).toEqual([]);
});

const allSheetProducts = [
  ['alu-16-pro', 'ALU 16 Pro'], ['alu-4500', 'ALU 4500'], ['alu-cw', 'ALU CW'],
  ['as-15', 'The Address AS 15'], ['as-18', 'The Address AS 18'],
  ['ah-650-660-688', 'The Address AH 650'], ['acw-1200-1500-2800', 'The Address ACW 1200'],
  ['reynaers-cw-50', 'Reynaers ConceptWall 50'], ['reynaers-cp-130', 'Reynaers CP 130'], ['reynaers-es-50', 'Reynaers ES 50'],
  ['skylight', 'Alumex Skylight'], ['shutters', 'Beck+Heun Shutters'], ['swisspearl', 'Swisspearl'],
  ['frontek', 'Frontek'], ['portuguese-stone', 'Portuguese Limestone'], ['porcelain', 'Porcelain Cladding'],
  ['saint-gobain-glass', 'Saint-Gobain Glass'], ['solar-gard', 'Solar Gard Window Films'],
  ['entry-doors', 'Alumex Security Entry Doors'], ['external-gates', 'Alumex External Gates'],
  ['stac-accessories', 'STAC Accessories'], ['domus-accessories', 'DOMUS Accessories'], ['lavaal-accessories', 'LAVAAL Accessories'],
] as const;

for (const locale of ['en', 'ar'] as const) test(`${locale}: all 23 catalog specification sheets fit one A4 page each`, async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Print pagination is independent of the screen viewport; mobile interaction is covered above.');
  test.setTimeout(90000);
  const quote: QuoteSnapshot = { currency: 'IQD', createdAt: current.createdAt, preparedBy: actor.id, lines: [], total: 2300000,
    additionalItems: allSheetProducts.map(([id, name]) => ({ id, name, unit: 'item', quantity: 1, rate: 100000, total: 100000, ...(id === 'saint-gobain-glass' ? { projectAddon: true as const } : {}) })),
  };
  const { errors, unexpected } = await mountQuotation(page, locale, quote, [], true);
  const sheets = page.locator('[data-catalog-specification]');
  await expect(sheets).toHaveCount(23);
  expect(await sheets.evaluateAll(elements => elements.map(element => element.getAttribute('data-catalog-specification')))).toEqual(allSheetProducts.map(([id]) => id));
  await waitForDocumentImages(page);
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByText('PRIVATE EMPLOYEE TOOL', { exact: true })).toBeHidden();
  const pdfPath = testInfo.outputPath(`${locale}-all-catalog-specifications-a4.pdf`);
  await page.pdf({ path: pdfPath, format: 'A4', printBackground: true });
  const pdf = await PDFDocument.load(readFileSync(pdfPath));
  expect(pdf.getPageCount(), 'Each technical sheet must occupy exactly one page, with no blank page or overflow page.').toBe(23);
  if (process.platform === 'darwin') {
    const texts = JSON.parse(execFileSync('swift', ['-module-cache-path', resolve(output, 'swift-cache'), resolve(output, 'extract-pages.swift'), pdfPath], { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 })) as string[];
    writeFileSync(testInfo.outputPath(`${locale}-all-catalog-page-text.json`), JSON.stringify(texts, null, 2));
    expect(texts).toHaveLength(23);
    for (const [index, text] of texts.entries()) {
      const compact = text.normalize('NFKC').replace(/[\s\u200e\u200f\u202a-\u202e]/g, '');
      expect(compact.split('QT-CATALOG-BOOK').length - 1, `Header/footer missing for ${allSheetProducts[index][0]}`).toBe(2);
      expect(compact).not.toContain('PRIVATEEMPLOYEE');
    }
  }
  for (const id of ['as-18', 'alu-4500', 'frontek']) await page.locator(`[data-catalog-specification="${id}"]`).screenshot({ path: testInfo.outputPath(`${locale}-${id}-a4-layout.png`) });
  expect(errors).toEqual([]); expect(unexpected).toEqual([]);
});
