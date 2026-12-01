import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { deflateSync } from 'node:zlib';
import { expect, test, type Page } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import { buildAgreement2027Snapshot, emptyAgreement2027Fields } from '../../src/lib/contracts/agreement2027';
import { agreement2027Terms } from '../../src/lib/contracts/agreement2027Content';
import { selectedAgreement2027Products } from '../../src/lib/contracts/agreement2027Products';
import { priceQuotation, type CatalogItem, type OpeningChoice } from '../../src/lib/workflow/pricing';
import type { ContractSnapshot } from '../../src/lib/workflow/types';

// Browser connector unavailable. Render actual saved-document components using
// sanitized in-memory contracts, local artwork/styles and no business APIs.
const evidence = resolve('artifacts/contract-typography-review-20261201');
const beforeSource = resolve(evidence, 'before-source');
const output = resolve(`.next/cache/qa-contract-typography-${Date.now()}-${process.pid}`);
const browserPath = resolve('.next/cache/qa-client-name/chrome-headless-shell-mac-arm64/chrome-headless-shell');
const canExtractPdfFonts = process.platform === 'darwin' && spawnSync('swift', ['--version'], { stdio: 'ignore' }).status === 0;
test.use({ serviceWorkers: 'block', video: 'off', viewport: { width: 1200, height: 1000 }, launchOptions: { executablePath: existsSync(browserPath) ? browserPath : undefined } });
type Layout = 'unified' | 'historical' | 'selected-compact' | 'selected-full' | 'full-reference';
const layouts: Layout[] = ['unified', 'historical', 'selected-compact', 'selected-full', 'full-reference'];
const actor = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
function fixtureSignature() {
  const chunk = (name: string, bytes: Buffer) => {
    const payload = Buffer.concat([Buffer.from(name), bytes]); let crc = 0xffffffff;
    for (const byte of payload) { crc ^= byte; for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? 0xedb88320 ^ crc >>> 1 : crc >>> 1; }
    const length = Buffer.alloc(4), checksum = Buffer.alloc(4); length.writeUInt32BE(bytes.length); checksum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
    return Buffer.concat([length, payload, checksum]);
  };
  const width = 160, height = 40, raw = Buffer.alloc((width * 4 + 1) * height, 255);
  for (let y = 0; y < height; y++) { raw[y * (width * 4 + 1)] = 0; for (let x = 10; x < width - 10; x++) if (Math.abs(y - (20 + Math.sin(x / 9) * 9)) < 2) { const offset = y * (width * 4 + 1) + 1 + x * 4; raw.fill(20, offset, offset + 3); } }
  const header = Buffer.alloc(13); header.writeUInt32BE(width); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6;
  return 'data:image/png;base64,' + Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]).toString('base64');
}
const signature = fixtureSignature();
const signatureEvidence = { method: 'digital' as const, signer: 'توقيع تجريبي لا يمثل أي عميل', signature };
const catalog: CatalogItem[] = [
  { id: 'system', name: 'Other System', category: 'aluminum_system', unit: 'sqm', unit_price: 250000, is_active: true },
  { id: 'curtain', name: 'Curtain Wall', category: 'facade_service', unit: 'sqm', unit_price: 250000, is_active: true },
  { id: 'glass', name: 'Low-E Glass', category: 'glass_option', unit: 'sqm', unit_price: 20000, is_active: true },
];
function contractFixture(layout: Layout, stress = false): ContractSnapshot {
  const openings = [
    { id: 'window', floor: 'Ground', room: 'Office', width: 240, height: 210, quantity: 1, opening_type: 'Window', opening_direction: 'Sliding' },
    { id: 'curtain', floor: 'First', room: 'Office', width: 300, height: 230, quantity: 1, opening_type: 'Curtain Wall', opening_direction: null },
  ];
  const choices: OpeningChoice[] = [
    { openingId: 'window', systemId: 'system', glassId: 'glass', hasSubframe: true, extras: [] },
    { openingId: 'curtain', systemId: 'curtain', curtainWallGlassType: 'double', extras: [] },
  ];
  const quote = { ...priceQuotation(openings, choices, catalog, actor), version: 2, createdAt: '2026-12-01T09:00:00Z' };
  if (stress) {
    const products = Array.from({ length: 8 }, (_, index) => ({ id: `extra-${index}`, name: `منتج إضافي تجريبي ${index + 1} حسب المخطط المعتمد والمواصفات الفنية التفصيلية`, unit: 'item', quantity: 1, rate: 100000 + index, total: 100000 + index }));
    quote.additionalItems = [...(quote.additionalItems ?? []), ...products]; quote.total += products.reduce((sum, product) => sum + product.total, 0);
  }
  const fields = { ...emptyAgreement2027Fields(), clientLegalName: 'عميل تجربة تنسيق العقد', ownerName: 'صاحب المشروع التجريبي', companyName: 'شركة العميل التجريبية', executingEntity: 'شركة التنفيذ التجريبية', directPhone: '07700000000', ownerPhone: '07700000000', salesEngineerName: 'موظف المبيعات', consultantName: 'المهندس الاستشاري', consultantPhone: '07700000001', contractorName: 'المقاول التجريبي', contractorPhone: '07700000002', stateAtSigning: 'ready', clientClassification: 'individual', specialInstructions: 'اعتماد اللون حسب العينات والمخططات المرفقة.', agreedCommitments: 'مدة تنفيذ المشروع ثلاثة أيام عمل وفق شروط العقد.', followUpNotes: 'تأكيد جاهزية الموقع قبل بدء العمل.', companyRepresentativeName: 'ممثل الشركة التجريبي', companyRepresentativeTitle: 'القسم التجاري', companyRepresentativeDate: '2026-12-01', companyRepresentativeSignature: signature };
  const kind = layout === 'unified' ? 'unified' : 'residential';
  const agreement = buildAgreement2027Snapshot(quote, kind, fields, openings.map(opening => ({ openingId: opening.id, aluminumColor: 'أسود', glassColor: 'شفاف', bottomFrame: 'حسب المخطط', notes: 'المواصفات المعتمدة حسب عرض السعر.' })));
  if (stress) {
    agreement.openingSpecifications[0].technicalDescription = 'المقطع والمقاسات واللون وفق المخطط المعتمد من العميل. '.repeat(25) + 'REFERENCE-' + 'X'.repeat(140);
    agreement.openingSpecifications[0].notes = 'تنفذ التفاصيل الفنية وفق العينات والمخططات الموقعة. '.repeat(20);
    agreement.readiness.measurement.push('يجب التأكد من جاهزية جميع الفتحات قبل أخذ القياسات التفصيلية في الموقع. '.repeat(20));
    agreement.readiness.installation.push('يجب توفير موقع آمن للتركيب وحماية المنتجات بعد استلامها في الموقع. '.repeat(20));
    agreement.readiness.notes.push('تنفذ المراحل المتفق عليها حسب المواعيد والالتزامات المدونة في الملحق. '.repeat(20));
    agreement.fields.phases[0].notes = 'تأكيد جاهزية المرحلة وتوثيق موافقة العميل قبل البدء بأعمال التركيب. '.repeat(20);
  }
  if (layout === 'historical') delete agreement.documentLayout;
  if (layout === 'selected-full' || layout === 'full-reference') delete agreement.compactLayout;
  if (layout === 'full-reference') delete agreement.selectedProductsOnly;
  const terms = agreement2027Terms(kind).map(section => ({ ...section, text: section.text.replace('(60) ستون يوم عمل', '(3) ثلاثة أيام عمل') }));
  return { number: 'CT-TYPOGRAPHY-FIXTURE', createdAt: '2026-12-01T09:00:00Z', template: kind, createdBy: actor,
    client: { name: fields.clientLegalName, mobile: fields.directPhone, client_type: 'individual' },
    project: { name: 'مشروع تجربة تنسيق العقد', number: 'PRJ-TYPOGRAPHY', address: 'بغداد — عنوان المشروع التجريبي', branch: 'Karkh' },
    quotation: quote, terms, agreement2027: agreement };
}
let stylesheetLinks = '';
test.beforeAll(async ({ request }) => {
  mkdirSync(output, { recursive: true }); mkdirSync(evidence, { recursive: true });
  const require = createRequire(resolve('package.json'));
  const { webpack } = require('next/dist/compiled/webpack/webpack');
  for (const mode of ['before', 'after']) {
    if (mode === 'before' && !existsSync(beforeSource)) continue;
    const directory = resolve(output, mode); mkdirSync(directory, { recursive: true });
    writeFileSync(resolve(directory, 'entry.tsx'), `import React from 'react';import{createRoot}from'react-dom/client';import{I18nProvider}from'@/components/i18n/I18nProvider';import{SavedContractDocument}from'@/components/contracts/SavedContractDocument';import type{ContractSnapshot,SignedEvidence}from'@/lib/workflow/types';const fixture=window as Window&{typographyContract:ContractSnapshot;typographyEvidence:SignedEvidence};createRoot(document.getElementById('root')!).render(<I18nProvider><SavedContractDocument contract={fixture.typographyContract} signedAt="2026-12-01T09:00:00Z" evidence={fixture.typographyEvidence}/></I18nProvider>);`);
    const frozen = mode === 'before' ? `const frozen=${JSON.stringify(beforeSource)}+'/'+this.resourcePath.slice(${JSON.stringify(resolve('.') + '/')}.length);if(fs.existsSync(frozen))source=fs.readFileSync(frozen,'utf8');` : '';
    writeFileSync(resolve(directory, 'typescript-loader.cjs'), `const fs=require('node:fs'),ts=require('typescript');module.exports=function(source){${frozen}return ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;};`);
    writeFileSync(resolve(directory, 'css-loader.cjs'), `const fs=require('node:fs'),postcss=require('postcss'),crypto=require('node:crypto');module.exports=function(source){${frozen}const prefix='qa_'+crypto.createHash('sha256').update(this.resourcePath).digest('hex').slice(0,8)+'_',names=new Map(),ast=postcss.parse(source);ast.walkRules(rule=>{const globals=[];let selector=rule.selector.replace(/:global[(]([^)]*)[)]/g,(_,value)=>{globals.push(value);return 'QA_GLOBAL_'+(globals.length-1)+'_TOKEN';});selector=selector.replace(/[.]([a-zA-Z_][A-Za-z0-9_-]*)/g,(_,name)=>{names.set(name,prefix+name);return '.'+prefix+name;});rule.selector=selector.replace(/QA_GLOBAL_([0-9]+)_TOKEN/g,(_,index)=>globals[Number(index)]);});return 'const sheet=document.createElement("style");sheet.textContent='+JSON.stringify(ast.toString())+';document.head.appendChild(sheet);export default '+JSON.stringify(Object.fromEntries(names))+';';};`);
    type Stats = { hasErrors(): boolean; toString(options: Record<string, unknown>): string };
    await new Promise<void>((accept, reject) => webpack({ mode: 'production', target: 'web', context: process.cwd(), devtool: false, entry: resolve(directory, 'entry.tsx'), output: { path: directory, filename: 'document.js' }, resolve: { extensions: ['.tsx', '.ts', '.js', '.json'], alias: { '@': resolve('src') } }, module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: [resolve(directory, 'typescript-loader.cjs')] }, { test: /\.module\.css$/, use: [resolve(directory, 'css-loader.cjs')] }] }, plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'production' }) }), new webpack.optimize.LimitChunkCountPlugin({ maxChunks: 1 })], optimization: { minimize: false }, performance: { hints: false } }, (error: Error | null, stats: Stats) => error ? reject(error) : stats.hasErrors() ? reject(new Error(stats.toString({ all: false, errors: true }))) : accept()));
  }
  const login = await request.get('/login'); expect(login.status()).toBe(200);
  stylesheetLinks = [...(await login.text()).matchAll(/<link[^>]*rel="stylesheet"[^>]*>/g)].map(match => match[0]).join('');
  writeFileSync(resolve(output, 'pdf-fonts.swift'), `import Foundation\nimport AppKit\nimport PDFKit\nguard let pdf=PDFDocument(url:URL(fileURLWithPath:CommandLine.arguments[1]))else{fatalError("Cannot open PDF")}\nvar pages:[[String:Any]]=[]\nfor i in 0..<pdf.pageCount{let page=pdf.page(at:i)!;let bounds=page.bounds(for:.mediaBox);let selection=page.selection(for:CGRect(x:24,y:40,width:bounds.width-48,height:bounds.height-155));let text=selection?.attributedString ?? page.attributedString;var sizes:[String:Int]=[:];text?.enumerateAttribute(.font,in:NSRange(location:0,length:text?.length ?? 0)){value,range,_ in if let font=value as? NSFont{let key=String(format:"%.2f",font.pointSize);sizes[key,default:0]+=range.length}};pages.append(["page":i+1,"width":bounds.width,"height":bounds.height,"bodyFontCharacters":sizes])}\nlet data=try JSONSerialization.data(withJSONObject:["pages":pages],options:[.sortedKeys]);print(String(data:data,encoding:.utf8)!)\n`);
});

async function mount(page: Page, layout: Layout, mode: 'before' | 'after', stress = false) {
  const snapshot = contractFixture(layout, stress), before = structuredClone(snapshot), errors: string[] = [], unexpected: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => localStorage.setItem('alumex_locale', 'ar'));
  await page.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== 'http://localhost:3003' || !['GET', 'HEAD'].includes(req.method())) { unexpected.push(req.method() + ' ' + url.href); return route.abort('blockedbyclient'); }
    if (url.pathname.startsWith('/api/')) { unexpected.push(req.method() + ' ' + url.pathname); return route.fulfill({ status: 405, json: { error: 'Business APIs are blocked in this fixture.' } }); }
    if (url.pathname === '/qa/contract-typography' && req.resourceType() === 'document') {
      const styles = mode === 'before' ? '<style>' + readFileSync(resolve(evidence, 'before-global.css'), 'utf8') + '</style>' : stylesheetLinks;
      return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${styles}</head><body><div id="root"></div><script>window.typographyContract=${JSON.stringify(snapshot).replaceAll('<', '\\u003c')};window.typographyEvidence=${JSON.stringify(signatureEvidence)}</script><script src="/qa/contract-typography.js"></script></body></html>` });
    }
    if (url.pathname === '/qa/contract-typography.js') return route.fulfill({ contentType: 'text/javascript', body: readFileSync(resolve(output, mode, 'document.js')) });
    return route.continue();
  });
  await page.goto('/qa/contract-typography');
  await expect(page.locator('.commercial-document')).toBeVisible();
  await page.evaluate(async () => { await document.fonts.ready; await Promise.all([...document.querySelectorAll<HTMLImageElement>('.commercial-document img')].map(image => image.decode())); });
  return { snapshot, before, errors, unexpected };
}

async function typography(page: Page) {
  return page.locator('.commercial-document').evaluate(root => {
    const sourcePages = [...root.querySelectorAll<HTMLElement>('[data-agreement-page]')];
    const probes = { handover: '[data-agreement-section="handover"] dd', parties: '[data-agreement-section="parties"] p', clauses: '[data-agreement-clause] > p', payments: '[data-agreement-section="payments"] td', specificationNotes: '[data-agreement-section="specifications"] li', selectedProductDetails: '[data-agreement-product] p', annex: '[data-agreement-section="annex"] li', openingSchedule: '.document-opening-table td' };
    return { rootWidth: root.getBoundingClientRect().width, probes: Object.fromEntries(Object.entries(probes).map(([key, selector]) => [key, [...root.querySelectorAll<HTMLElement>(selector)].filter(element => getComputedStyle(element).display !== 'none' && element.getBoundingClientRect().height > 1 && !element.closest('.transcript')).slice(0, 30).map(element => { const style = getComputedStyle(element), source = element.closest<HTMLElement>('[data-agreement-page]'); return { fontPx: parseFloat(style.fontSize), pointSize: source ? parseFloat(style.fontSize) * 595.32 / source.getBoundingClientRect().width : parseFloat(style.fontSize) * 0.75, lineHeight: style.lineHeight, text: element.textContent?.slice(0, 80) }; })])),
      sourcePages: sourcePages.map(element => ({ page: element.dataset.agreementPage, kind: element.dataset.agreementPageKind, width: element.getBoundingClientRect().width, height: element.getBoundingClientRect().height })),
      visibleFields: [...root.querySelectorAll<HTMLElement>('[data-agreement-field]')].filter(element => element.getBoundingClientRect().height > 1).slice(0, 70).map(element => ({ key: element.dataset.agreementField, fontPx: parseFloat(getComputedStyle(element).fontSize), pointSize: parseFloat(getComputedStyle(element).fontSize) * 595.32 / (element.closest('[data-agreement-page]')?.getBoundingClientRect().width ?? 793.7) })) };
  });
}

const normalized = (value: string) => value.normalize('NFKC').replace(/[\s\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '');

for (const layout of ['unified', 'historical', 'selected-compact'] as const) test(`${layout}: contract body typography stays consistent across A4 pages without losing saved content`, async ({ page }, info) => {
  const f = await mount(page, layout, 'after');
  await page.screenshot({ path: resolve(evidence, `after-${layout}-${info.project.name}-screen.png`), fullPage: false });
  await page.emulateMedia({ media: 'print' });
  const metrics = await typography(page);
  const paper = page.locator('.commercial-document');
  const visible = normalized(await paper.innerText());
  for (const [index, section] of f.before.terms.entries()) {
    if (layout === 'selected-compact') {
      await expect(paper.locator(`[data-agreement-clause="${index + 1}"]`)).toHaveCount(1);
      const chunks = normalized((await paper.locator(`[data-agreement-clause-text="${index + 1}"]`).allTextContents()).join(' '));
      expect(chunks, section.title).toBe(normalized(section.text));
    } else for (const paragraph of section.text.split('\n').filter(Boolean)) expect(visible, section.title).toContain(normalized(paragraph));
    expect(visible, section.title).toContain(normalized(section.title));
  }
  expect(visible).toContain(normalized('(3) ثلاثة أيام عمل'));
  if (layout === 'selected-compact') {
    await expect(paper.locator('[data-agreement-pagination="compact"]')).toBeVisible();
    const roles = await paper.locator('[data-agreement-page] [data-contract-type-role]').evaluateAll(elements => elements.filter(element => element.getBoundingClientRect().height > 0).map(element => {
      const page = element.closest('[data-agreement-page]')!, style = getComputedStyle(element);
      return { role: element.getAttribute('data-contract-type-role'), pointSize: parseFloat(style.fontSize) * 595.32 / page.getBoundingClientRect().width, family: style.fontFamily, page: page.getAttribute('data-agreement-page') };
    }));
    const targets: Record<string, number> = { body: 10.5, heading: 12.5, table: 9.5, metadata: 8 };
    expect(roles.filter(role => role.role === 'body').length).toBeGreaterThan(15);
    for (const role of roles) {
      expect(targets[role.role!], `Unknown typography role ${role.role}`).toBeDefined();
      expect(Math.abs(role.pointSize - targets[role.role!]), `${role.role} on page ${role.page}`).toBeLessThan(0.08);
      expect(role.family).toMatch(/Arial/i);
    }
    const pagination = await paper.locator('[data-agreement-page]').evaluateAll(elements => elements.map(element => {
      const page = element.getBoundingClientRect();
      return { number: Number(element.getAttribute('data-agreement-page')), kind: element.getAttribute('data-agreement-page-kind'), used: Number(element.getAttribute('data-agreement-page-used')), capacity: Number(element.getAttribute('data-agreement-page-capacity')),
        blocks: [...element.querySelectorAll<HTMLElement>('[data-agreement-band]')].map(block => { const rect = block.getBoundingClientRect(); return { id: block.dataset.agreementBand, top: (rect.top - page.top) / page.height * 841.92, bottom: (rect.bottom - page.top) / page.height * 841.92, horizontalOverflow: rect.left < page.left - 1 || rect.right > page.right + 1, clipped: block.scrollHeight > block.clientHeight + 2 }; }) };
    }));
    expect(pagination.map(sheet => sheet.number)).toEqual(pagination.map((_, index) => index + 1));
    expect(pagination[0].kind).toBe('handover');
    for (const sheet of pagination.filter(sheet => sheet.blocks.length)) {
      expect(sheet.used).toBeLessThanOrEqual(sheet.capacity + 1);
      for (const [index, block] of sheet.blocks.entries()) {
        expect(block.horizontalOverflow, block.id).toBe(false);
        expect(block.clipped, block.id).toBe(false);
        expect(block.top, block.id).toBeGreaterThanOrEqual(110);
        expect(block.bottom, block.id).toBeLessThanOrEqual(770);
        if (index) expect(block.top, block.id).toBeGreaterThanOrEqual(sheet.blocks[index - 1].bottom - 1);
      }
    }
    writeFileSync(resolve(evidence, `after-${layout}-${info.project.name}-roles.json`), JSON.stringify({ roles, pagination }, null, 2));
    await paper.locator('[data-agreement-page]').nth(1).screenshot({ path: resolve(evidence, `after-${layout}-${info.project.name}-body-page.png`) });
    await expect(paper.locator('[data-agreement-field="projectDuration"]')).toContainText('3');
  } else {
    for (const group of ['handover', 'parties', 'clauses', 'specificationNotes', 'annex'] as const) {
      const probes = metrics.probes[group];
      expect(probes.length, group).toBeGreaterThan(0);
      for (const probe of probes) expect(Math.abs(probe.pointSize - 10.5), `${layout} ${group}`).toBeLessThan(0.05);
    }
    for (const probe of metrics.probes.payments) expect(Math.abs(probe.pointSize - 9.5)).toBeLessThan(0.05);
    const closing = paper.locator(':scope > section').last();
    const closingBody = await closing.locator('p').evaluateAll(elements => elements.map(element => ({ pointSize: parseFloat(getComputedStyle(element).fontSize) * 0.75, family: getComputedStyle(element).fontFamily })));
    expect(closingBody.length).toBeGreaterThan(2);
    for (const row of closingBody) { expect(Math.abs(row.pointSize - 10.5)).toBeLessThan(0.05); expect(row.family).toMatch(/Arial/i); }
  }
  expect(await paper.locator('img').evaluateAll((images, png) => images.filter(image => image.getAttribute('src') === png).length, signature)).toBeGreaterThanOrEqual(2);
  for (const probe of metrics.probes.openingSchedule) expect(Math.abs(probe.pointSize - 9.5)).toBeLessThan(0.05);
  const pdfPath = resolve(evidence, `after-${layout}-${info.project.name}.pdf`);
  const bytes = await page.pdf({ path: pdfPath, format: 'A4', preferCSSPageSize: true, printBackground: true });
  expect(bytes.byteLength).toBeLessThanOrEqual(3 * 1024 * 1024);
  const pdf = await PDFDocument.load(bytes);
  expect(pdf.getPageCount()).toBeGreaterThan(1);
  for (const sheet of pdf.getPages()) { expect(sheet.getWidth()).toBeCloseTo(595.28, 0); expect(sheet.getHeight()).toBeCloseTo(841.89, 0); }
  writeFileSync(resolve(evidence, `after-${layout}-${info.project.name}-dom-fonts.json`), JSON.stringify(metrics, null, 2));
  if (canExtractPdfFonts) {
    const fonts = JSON.parse(execFileSync('swift', ['-module-cache-path', resolve(output, 'swift-cache'), resolve(output, 'pdf-fonts.swift'), pdfPath], { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }));
    writeFileSync(resolve(evidence, `after-${layout}-${info.project.name}-pdf-fonts.json`), JSON.stringify(fonts, null, 2));
  }
  const preserved = await page.evaluate(() => (window as unknown as { typographyContract: ContractSnapshot }).typographyContract);
  expect(preserved).toEqual(f.before); expect(f.errors).toEqual([]); expect(f.unexpected).toEqual([]);
});

test('compact long specifications, annex notes and products paginate without shrinking or dropping saved text', async ({ page }, info) => {
  const f = await mount(page, 'selected-compact', 'after', true), agreement = f.before.agreement2027!;
  const paper = page.locator('.commercial-document');
  await page.emulateMedia({ media: 'print' });
  const productRows = await paper.locator('[data-agreement-product-text]').allTextContents();
  const renderedRows = normalized(productRows.join(' '));
  const renderedTitles = normalized((await paper.locator('[data-agreement-product]').allTextContents()).join(' '));
  for (const product of selectedAgreement2027Products(f.before.quotation, agreement.openingSpecifications)) {
    expect(renderedTitles).toContain(normalized(product.name));
    for (const description of [...product.technicalDescriptions, ...product.details]) expect(renderedRows).toContain(normalized(description));
  }
  for (const [index, note] of agreement.specificationNotes.entries()) expect(normalized((await paper.locator(`[data-agreement-specification-note="${index + 1}"]`).allTextContents()).join(' '))).toBe(normalized(note));
  for (const group of ['measurement', 'installation', 'notes'] as const) expect(normalized((await paper.locator(`[data-agreement-readiness="${group}"]`).allTextContents()).join(' '))).toBe(normalized(agreement.readiness[group].join(' ')));
  expect(normalized((await paper.locator('[data-agreement-phase-notes="1"]').allTextContents()).join(' '))).toBe(normalized(agreement.fields.phases[0].notes));
  const probes = await paper.locator('[data-agreement-page] [data-contract-type-role="body"]').evaluateAll(elements => elements.map(element => ({ size: parseFloat(getComputedStyle(element).fontSize) * 595.32 / element.closest('[data-agreement-page]')!.getBoundingClientRect().width, family: getComputedStyle(element).fontFamily })));
  for (const probe of probes) { expect(Math.abs(probe.size - 10.5)).toBeLessThan(0.08); expect(probe.family).toMatch(/Arial/i); }
  const blocks = await paper.locator('[data-agreement-page] [data-agreement-band]').evaluateAll(elements => elements.map(element => {
    const page = element.closest('[data-agreement-page]')!.getBoundingClientRect(), rect = element.getBoundingClientRect();
    return { id: element.getAttribute('data-agreement-band'), top: (rect.top - page.top) / page.height * 841.92, bottom: (rect.bottom - page.top) / page.height * 841.92, clipped: element.scrollHeight > element.clientHeight + 2, outside: rect.left < page.left - 1 || rect.right > page.right + 1 };
  }));
  for (const block of blocks) { expect(block.top, block.id!).toBeGreaterThanOrEqual(110); expect(block.bottom, block.id!).toBeLessThanOrEqual(770); expect(block.clipped, block.id!).toBe(false); expect(block.outside, block.id!).toBe(false); }
  const bytes = await page.pdf({ path: resolve(evidence, `after-compact-long-${info.project.name}.pdf`), format: 'A4', preferCSSPageSize: true, printBackground: true });
  expect(bytes.byteLength).toBeLessThanOrEqual(3 * 1024 * 1024);
  const pdf = await PDFDocument.load(bytes); expect(pdf.getPageCount()).toBeGreaterThan(10);
  for (const sheet of pdf.getPages()) { expect(sheet.getWidth()).toBeCloseTo(595.28, 0); expect(sheet.getHeight()).toBeCloseTo(841.89, 0); }
  writeFileSync(resolve(evidence, `after-compact-long-${info.project.name}-geometry.json`), JSON.stringify({ blocks, bodyPointSizes: [...new Set(probes.map(probe => probe.size))], pages: pdf.getPageCount(), bytes: bytes.byteLength }, null, 2));
  const preserved = await page.evaluate(() => (window as unknown as { typographyContract: ContractSnapshot }).typographyContract);
  expect(preserved).toEqual(f.before); expect(f.errors).toEqual([]); expect(f.unexpected).toEqual([]);
});

test('fixed source layouts retain their original pages while the appended schedule uses the shared table type scale', async ({ page }, info) => {
  for (const layout of ['selected-full', 'full-reference'] as const) {
    const f = await mount(page, layout, 'after');
    await page.emulateMedia({ media: 'print' });
    const metrics = await typography(page);
    expect(metrics.sourcePages).toHaveLength(7);
    await expect(page.locator('[data-agreement-pagination="compact"]')).toHaveCount(0);
    for (const probe of metrics.probes.openingSchedule) expect(Math.abs(probe.pointSize - 9.5)).toBeLessThan(0.05);
    const preserved = await page.evaluate(() => (window as unknown as { typographyContract: ContractSnapshot }).typographyContract);
    expect(preserved).toEqual(f.before); expect(f.errors).toEqual([]); expect(f.unexpected).toEqual([]);
    writeFileSync(resolve(evidence, `after-${layout}-${info.project.name}-dom-fonts.json`), JSON.stringify(metrics, null, 2));
  }
});

for (const layout of layouts) test(`baseline ${layout}: audit physical A4 typography and printed page sizes`, async ({ page }, info) => {
  test.skip(!existsSync(beforeSource), 'Local baseline requires captured review sources.');
  const f = await mount(page, layout, 'before');
  await page.screenshot({ path: resolve(evidence, `before-${layout}-screen.png`), fullPage: false });
  await page.emulateMedia({ media: 'print' });
  const metrics = await typography(page);
  writeFileSync(resolve(evidence, `before-${layout}-dom-fonts.json`), JSON.stringify(metrics, null, 2));
  const pdfPath = resolve(evidence, `before-${layout}.pdf`);
  const bytes = await page.pdf({ path: pdfPath, format: 'A4', preferCSSPageSize: true, printBackground: true });
  const pdf = await PDFDocument.load(bytes);
  expect(pdf.getPageCount()).toBeGreaterThan(1);
  if (canExtractPdfFonts) {
    const fonts = JSON.parse(execFileSync('swift', ['-module-cache-path', resolve(output, 'swift-cache'), resolve(output, 'pdf-fonts.swift'), pdfPath], { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }));
    writeFileSync(resolve(evidence, `before-${layout}-pdf-fonts.json`), JSON.stringify(fonts, null, 2));
  }
  for (const sheet of pdf.getPages()) { expect(sheet.getWidth()).toBeCloseTo(595.28, 0); expect(sheet.getHeight()).toBeCloseTo(841.89, 0); }
  const preserved = await page.evaluate(() => (window as unknown as { typographyContract: ContractSnapshot }).typographyContract);
  expect(preserved).toEqual(f.before); expect(f.errors).toEqual([]); expect(f.unexpected).toEqual([]);
  assert.ok(info.project.name);
});
