import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import { buildAgreement2027Snapshot, emptyAgreement2027Fields } from '../../src/lib/contracts/agreement2027';
import { agreement2027Terms } from '../../src/lib/contracts/agreement2027Content';
import type { AppRole } from '../../src/lib/auth/roles';
import type { FinancePaymentException, FinanceProjectData, FinanceProjectSummary, FinanceQueueData, FinanceReceipt } from '../../src/lib/finance/types';

// No Browser connector is available. The actual Finance shell/components use
// isolated local APIs; all non-GET business requests and external URLs are denied.
const base = 'http://localhost:3003';
const projectId = '11111111-1111-4111-8111-111111111191';
const actorId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const authorizerId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const date = '2026-12-05T09:00:00Z';
const contractNumber = 'CT-FROZEN-FINANCE-PRINT-0191';
const output = resolve(`.next/cache/qa-finance-contract-print-${process.pid}`);
const localHeadless = resolve('.next/cache/qa-client-name/chrome-headless-shell-mac-arm64/chrome-headless-shell');
test.use({ serviceWorkers: 'block', video: 'off', launchOptions: { executablePath: existsSync(localHeadless) ? localHeadless : undefined } });
let bundle = '', styles = '';

type SavedState = 'pending' | 'partial' | 'deferred' | 'historical';
type PrintProbe = { text: string; imagesReady: boolean; fontsReady: boolean; documents: number };
type ProbeWindow = Window & { __financePrintCalls: PrintProbe[]; __financeFontsReady: boolean; __releaseFinanceFonts?: () => void };

test.beforeAll(async ({ request }) => {
  test.setTimeout(60000);
  mkdirSync(output, { recursive: true });
  const entry = resolve(output, 'entry.tsx'), loader = resolve(output, 'typescript-loader.cjs');
  const cssLoader = resolve(output, 'css-loader.cjs'), navigation = resolve(output, 'navigation.tsx'), link = resolve(output, 'link.tsx');
  writeFileSync(entry, `import React from 'react';import{createRoot}from'react-dom/client';import{I18nProvider}from'@/components/i18n/I18nProvider';import{RegistrationShell}from'@/components/intake/RegistrationShell';import{FinanceWorkspace}from'@/components/workflow/FinanceWorkspace';import type{AppRole}from'@/lib/auth/roles';const role=document.documentElement.dataset.role as AppRole;createRoot(document.getElementById('root')!).render(<I18nProvider><RegistrationShell role={role} userName="PRIVATE FINANCE STAFF"><FinanceWorkspace/></RegistrationShell></I18nProvider>);`);
  writeFileSync(navigation, `export const usePathname=()=>location.pathname;export const useRouter=()=>({push:(path:string)=>location.assign(path),replace:(path:string)=>location.replace(path),refresh:()=>{}});export const useSearchParams=()=>new URLSearchParams(location.search);`);
  writeFileSync(link, `import React from'react';export default function Link({prefetch,href,...props}:{prefetch?:boolean;href:string;[key:string]:unknown}){return <a {...props} href={href}/>;}`);
  writeFileSync(loader, `const ts=require('typescript');module.exports=function(source){return ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;};`);
  writeFileSync(cssLoader, `const postcss=require('postcss');const{createHash}=require('node:crypto');const local=require('next/dist/compiled/postcss-modules-local-by-default');const scope=require('next/dist/compiled/postcss-modules-scope');module.exports=function(source){const done=this.async();const salt=createHash('sha256').update(this.resourcePath).digest('hex').slice(0,8);postcss([local(),scope({generateScopedName:name=>'qa_finance_print_'+salt+'_'+name})]).process(source,{from:this.resourcePath}).then(result=>{const names={};result.root.walkRules(':export',rule=>{rule.walkDecls(decl=>{names[decl.prop]=decl.value;});rule.remove();});done(null,'const style=document.createElement("style");style.textContent='+JSON.stringify(result.root.toString())+';document.head.appendChild(style);export default '+JSON.stringify(names)+';');},done);};`);
  writeFileSync(resolve(output, 'extract-pdf.swift'), 'import Foundation\nimport PDFKit\nlet document = PDFDocument(url: URL(fileURLWithPath: CommandLine.arguments[1]))!\nlet result: [String: Any] = ["pages": document.pageCount, "text": document.string ?? "", "pageTexts": (0..<document.pageCount).map { document.page(at: $0)?.string ?? "" }]\nlet data = try JSONSerialization.data(withJSONObject: result, options: [.sortedKeys])\nprint(String(data: data, encoding: .utf8)!)\n');
  const require = createRequire(resolve('package.json'));
  const { webpack } = require('next/dist/compiled/webpack/webpack');
  type Stats = { hasErrors(): boolean; toString(options: { all: boolean; errors: boolean }): string };
  await new Promise<void>((accept, reject) => webpack({ mode: 'production', target: 'web', context: process.cwd(), devtool: false,
    entry, output: { path: output, filename: 'finance-print.bundle.js' },
    resolve: { extensions: ['.tsx', '.ts', '.js', '.json'], alias: { '@': resolve('src'), 'next/navigation$': navigation, 'next/link$': link } },
    module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: [loader] }, { test: /\.module\.css$/, use: [cssLoader] }] },
    plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'production' }) }), new webpack.optimize.LimitChunkCountPlugin({ maxChunks: 1 })],
    optimization: { minimize: false }, performance: { hints: false },
  }, (error: Error | null, stats: Stats) => error ? reject(error) : stats.hasErrors() ? reject(new Error(stats.toString({ all: false, errors: true }))) : accept()));
  bundle = readFileSync(resolve(output, 'finance-print.bundle.js'), 'utf8');
  const response = await request.get('/login'); expect(response.status()).toBe(200);
  styles = [...(await response.text()).matchAll(/<link[^>]*rel="stylesheet"[^>]*>/g)].map(match => match[0]).join('');
});

async function mount(page: Page, context: BrowserContext, locale: 'en' | 'ar', options: {
  state?: SavedState; denyDetail?: boolean; delayedSignature?: boolean; failedSignature?: boolean; delayedFonts?: boolean; sourceLayout?: boolean;
} = {}) {
  if ((page.viewportSize()?.width ?? 0) < 600) await page.setViewportSize({ width: 375, height: 812 });
  const state = options.state ?? 'partial';
  const role: AppRole = state === 'pending' ? 'Accountant' : state === 'partial' ? 'Finance Manager' : state === 'deferred' ? 'CFO' : 'Finance / Accountant';
  const terms = JSON.parse(readFileSync(resolve(`messages/${locale}.json`), 'utf8')).terms as Record<string, string>;
  const term = (value: string) => terms[value] ?? value;
  const receipt: FinanceReceipt | null = state === 'partial' ? { projectId, amount: 250000.5, currency: 'IQD', confirmedAt: date,
    confirmedBy: actorId, confirmedByName: 'PRIVATE RECEIPT CONFIRMER', contractNumber, revision: 8 } : null;
  const exception: FinancePaymentException | null = state === 'partial' || state === 'deferred' ? { projectId,
    authorizedBy: authorizerId, authorizedByName: 'PRIVATE EXCEPTION AUTHORIZER', authorizedByRole: 'Sales Director',
    recordedBy: actorId, recordedByName: 'PRIVATE EXCEPTION RECORDER', recordedAt: date,
    note: 'PRIVATE FINANCE EXCEPTION NOTE', contractNumber, revision: 8 } : null;
  const project: FinanceProjectSummary = { id: projectId, project_number: 'PRIVATE-CURRENT-PROJECT', project_name: 'PRIVATE CURRENT PROJECT',
    branch: 'Rasafa', clientName: 'PRIVATE CURRENT CLIENT', contractNumber, contractTotal: 9000000, currency: 'IQD', revision: 9,
    signedAt: date, acceptedAt: state === 'pending' ? null : date,
    status: state === 'partial' ? 'received' : state === 'deferred' ? 'payment_deferred' : state === 'historical' ? 'already_in_operations' : 'awaiting_payment', receipt, exception };
  const actor = { id: actorId, role, name: 'PRIVATE FINANCE STAFF', branch: 'Rasafa' };
  const queue: FinanceQueueData = { actor, projects: [project], canConfirm: true };
  const data: FinanceProjectData = { actor, project, receipt, exception, approvers: [{ id: authorizerId, name: 'PRIVATE EXCEPTION AUTHORIZER', role: 'Sales Director' }],
    canConfirm: state === 'pending', signedCopyAvailable: !!receipt, canPrint: !!receipt,
    payments: receipt ? [{ ...receipt, id: actorId, note: null, firstPayment: true }] : [],
    signedEvidence: { method: 'digital', signer: 'FROZEN SAVED SIGNER', signature: '/qa/signature.svg' },
    contract: { number: contractNumber, createdAt: date, branch: 'Rasafa', template: 'residential',
      client: { name: 'FROZEN SIGNED CLIENT', mobile: '07700000191', client_type: 'individual' },
      project: { name: 'FROZEN SIGNED PROJECT', number: 'PRJ-FROZEN-0191', address: 'FROZEN SIGNED ADDRESS', branch: 'Rasafa' },
      quotation: { lines: [], total: 9000000, currency: 'IQD', createdAt: date, preparedBy: 'FROZEN SALES PREPARER' },
      terms: [{ title: 'payment terms', text: ['FROZEN SAVED CONTRACT TERMS', ...Array.from({ length: 75 }, (_, index) =>
        `بند محفوظ ${index + 1}: يلتزم الطرفان بشروط العقد المعتمدة والمواصفات الفنية والجدول الزمني المتفق عليه. Frozen clause ${index + 1}.`), 'SIGNED FINAL CLAUSE'].join('\n') }] },
  };
  if (options.sourceLayout) {
    const fields = emptyAgreement2027Fields();
    Object.assign(fields, { clientLegalName: 'FROZEN SIGNED CLIENT', ownerName: 'FROZEN SIGNED CLIENT', ownerPhone: '07700000191', directPhone: '07700000191',
      companyRepresentativeName: 'FROZEN COMPANY SIGNER', companyRepresentativeTitle: 'Authorized representative', companyRepresentativeDate: '2026-12-05',
      salesEngineerName: 'FROZEN SALES SIGNER', specialInstructions: 'FROZEN SOURCE INSTRUCTIONS' });
    fields.approvals.salesEngineer.name = 'FROZEN SALES SIGNER';
    data.contract.terms = agreement2027Terms('residential');
    data.contract.agreement2027 = { ...buildAgreement2027Snapshot(data.contract.quotation, 'residential', fields), compactLayout: undefined, selectedProductsOnly: undefined };
  }
  const errors: string[] = [], unexpected: string[] = [], businessWrites: string[] = [];
  let denyDetail = options.denyDetail ?? false, signatureRequested = false;
  let releaseSignature = () => {};
  const signatureGate = options.delayedSignature ? new Promise<void>(accept => { releaseSignature = accept; }) : Promise.resolve();
  await context.addInitScript(({ locale, delayedFonts }) => {
    localStorage.setItem('alumex_locale', locale);
    Reflect.deleteProperty(Navigator.prototype, 'serviceWorker');
    const target = window as unknown as ProbeWindow;
    target.__financePrintCalls = []; target.__financeFontsReady = !delayedFonts;
    if (delayedFonts) {
      const gate = new Promise<void>(accept => { target.__releaseFinanceFonts = () => { target.__financeFontsReady = true; accept(); }; });
      Object.defineProperty(document.fonts, 'ready', { configurable: true, get: () => gate });
    }
    window.print = () => {
      const portal = document.querySelector<HTMLElement>('[data-finance-contract-print]');
      target.__financePrintCalls.push({ text: portal?.textContent ?? '', imagesReady: !!portal && [...portal.querySelectorAll('img')].every(image => image.complete && image.naturalWidth > 0),
        fontsReady: target.__financeFontsReady, documents: portal?.querySelectorAll('.commercial-document').length ?? 0 });
    };
  }, { locale, delayedFonts: options.delayedFonts ?? false });
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error' && !/status of (403|404)/.test(message.text())) errors.push(message.text()); });
  await context.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== base) { unexpected.push(`${request.method()} ${url.hostname}`); return route.abort('blockedbyclient'); }
    if (request.method() !== 'GET' && request.method() !== 'HEAD') { businessWrites.push(`${request.method()} ${url.pathname}`); return route.fulfill({ status: 405, json: { error: 'Business writes are blocked by the print fixture.' } }); }
    if (url.pathname === '/finance' && request.resourceType() === 'document') return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}" data-role="${role}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${styles}<title>Finance print fixture</title></head><body><aside>PRIVATE ROOT STATUS</aside><div id="root"></div><footer>PRIVATE FOOTER WIDGET</footer><script src="/qa/finance-print.bundle.js"></script></body></html>` });
    if (url.pathname === '/qa/finance-print.bundle.js') return route.fulfill({ contentType: 'application/javascript', body: bundle });
    if (url.pathname === '/qa/signature.svg') {
      signatureRequested = true; await signatureGate;
      return route.fulfill({ contentType: 'image/svg+xml', body: options.failedSignature ? 'invalid image' : '<svg xmlns="http://www.w3.org/2000/svg" width="180" height="60"><path d="M10 42 Q35 4 60 36 T160 22" fill="none" stroke="#182e3b" stroke-width="3"/></svg>' });
    }
    if (url.pathname === '/api/auth/session') return route.fulfill({ json: { actor } });
    if (url.pathname === '/api/notifications') return route.fulfill({ json: { userId: actorId, role, notifications: [], unreadCount: 0 } });
    if (url.pathname === '/api/finance/exceptions' && request.method() === 'HEAD') return route.fulfill({ status: role === 'CFO' ? 204 : 403 });
    if (url.pathname === '/api/contract-sales' && request.method() === 'HEAD') return route.fulfill({ status: role === 'CFO' ? 204 : 403 });
    if (url.pathname === '/api/finance') {
      if (!url.search) return route.fulfill({ json: queue });
      expect(url.searchParams.get('projectId')).toBe(projectId);
      if (denyDetail) return route.fulfill({ status: 403, json: { error: 'You do not have permission to complete this action.' } });
      return route.fulfill({ json: data });
    }
    if (url.pathname.startsWith('/api/')) { unexpected.push(`${request.method()} ${url.pathname}`); return route.fulfill({ status: 404, json: {} }); }
    return route.continue();
  });
  await page.goto('/finance');
  await expect(page.getByRole('heading', { name: term('Finance'), exact: true })).toBeVisible();
  await page.getByRole('combobox', { name: term('Payment status'), exact: true }).selectOption('all');
  await page.getByRole('button', { name: term('Review contract & payment'), exact: true }).click();
  if (!denyDetail) {
    if (receipt) await expect(page.getByRole('button', { name: term('Print contract'), exact: true })).toBeVisible();
    else await expect(page.getByRole('button', { name: term('Print contract'), exact: true })).toHaveCount(0);
  }
  return { term, errors, unexpected, businessWrites, setDenied: () => { denyDetail = true; }, releaseSignature,
    signatureRequested: () => signatureRequested, calls: () => page.evaluate(() => (window as unknown as ProbeWindow).__financePrintCalls) };
}

async function assertIsolatedPrint(page: Page) {
  await page.emulateMedia({ media: 'print' });
  const portal = page.locator('[data-finance-contract-print]');
  await expect(portal).toBeVisible(); await expect(portal.locator('.commercial-document')).toHaveCount(1);
  await expect(portal).toContainText(contractNumber); await expect(portal).toContainText('FROZEN SIGNED CLIENT');
  await expect(portal).toContainText('FROZEN SAVED SIGNER'); await expect(portal).toContainText('SIGNED FINAL CLAUSE');
  const visiblePrivate = await page.getByText(/PRIVATE/).evaluateAll(elements => elements.filter(element => {
    const style = getComputedStyle(element), rect = element.getBoundingClientRect();
    return style.display !== 'none' && style.visibility !== 'hidden' && (rect.width > 0 || rect.height > 0);
  }).map(element => element.textContent));
  expect(visiblePrivate).toEqual([]);
  const fits = await portal.locator('.commercial-document').evaluate(element => element.scrollWidth <= element.clientWidth + 2);
  expect(fits).toBe(true);
}

async function finishPrint(page: Page) {
  await page.emulateMedia({ media: 'screen' });
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  await expect(page.locator('[data-finance-contract-print]')).toHaveCount(0);
}

for (const locale of ['en', 'ar'] as const) for (const state of ['pending', 'deferred', 'historical'] as const) test(`${locale}: ${state} unpaid Finance contract has no print action and remains blank in print media`, async ({ page, context }) => {
  const fixture = await mount(page, context, locale, { state });
  await expect(page.getByRole('button', { name: fixture.term('Print contract'), exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: fixture.term('Download signed copy'), exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: fixture.term('View signed contract'), exact: true }).click();
  await expect(page.locator('.commercial-document')).toBeVisible();
  await page.emulateMedia({ media: 'print' });
  expect(await page.locator('body').evaluate(element => getComputedStyle(element).display)).toBe('none');
  expect(await fixture.calls()).toEqual([]); expect(fixture.businessWrites).toEqual([]);
  expect(fixture.errors).toEqual([]); expect(fixture.unexpected).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: paid Finance review prints the frozen contract from a closed preview without business writes`, async ({ page, context }, testInfo) => {
  const state = 'partial';
  const fixture = await mount(page, context, locale, { state });
  await expect(page.locator('.commercial-document')).toHaveCount(0);
  await page.getByRole('button', { name: fixture.term('Print contract'), exact: true }).click();
  await expect.poll(async () => (await fixture.calls()).length).toBe(1);
  const [probe] = await fixture.calls(); expect(probe.imagesReady).toBe(true); expect(probe.fontsReady).toBe(true); expect(probe.documents).toBe(1);
  expect(probe.text).toContain('SIGNED FINAL CLAUSE'); expect(probe.text).not.toContain('PRIVATE');
  await assertIsolatedPrint(page);
  if (locale === 'en') {
    test.setTimeout(60000);
    const path = testInfo.outputPath(`${locale}-finance-contract.pdf`);
    await page.screenshot({ path: testInfo.outputPath(`${locale}-finance-print-media.png`), fullPage: true });
    await page.pdf({ path, format: 'A4', printBackground: true, preferCSSPageSize: true });
    const pdf = await PDFDocument.load(readFileSync(path)); expect(pdf.getPageCount()).toBeGreaterThan(1);
    if (process.platform === 'darwin') {
      const text = JSON.parse(execFileSync('swift', ['-module-cache-path', resolve(output, 'swift-cache'), resolve(output, 'extract-pdf.swift'), path], { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 })) as { pages: number; text: string };
      writeFileSync(testInfo.outputPath('pdf-text-proof.json'), JSON.stringify(text, null, 2));
      const compact = text.text.normalize('NFKC').replace(/[\s\u200e\u200f\u202a-\u202e]/g, '');
      // PDFKit may interleave the English client's prefix with an adjacent label.
      // The DOM check above verifies the full frozen name before PDF rendering.
      expect(compact).toContain(contractNumber); expect(compact).toContain('SIGNEDCLIENT');
      expect(compact).toContain('SIGNEDFINALCLAUSE'); expect(compact).toContain('FROZENSAVEDSIGNER'); expect(compact).not.toContain('PRIVATE');
    }
  }
  await finishPrint(page);
  await expect(page.getByRole('button', { name: fixture.term('Print contract'), exact: true })).toBeEnabled();
  expect(fixture.errors).toEqual([]); expect(fixture.unexpected).toEqual([]); expect(fixture.businessWrites).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: an open preview is excluded from the separate print portal and cancellation restores the Finance review`, async ({ page, context }) => {
  const fixture = await mount(page, context, locale, { state: 'partial' });
  await page.getByRole('button', { name: fixture.term('View signed contract'), exact: true }).click();
  await expect(page.locator('.commercial-document')).toHaveCount(1);
  await page.getByRole('button', { name: fixture.term('Print contract'), exact: true }).click();
  await expect.poll(async () => (await fixture.calls()).length).toBe(1);
  await expect(page.locator('.commercial-document')).toHaveCount(2);
  await assertIsolatedPrint(page);
  const outside = page.locator('.commercial-document').filter({ hasNot: page.locator('[data-finance-contract-print]') });
  expect(await outside.evaluateAll(elements => elements.filter(element => !element.closest('[data-finance-contract-print]')).every(element => !element.getBoundingClientRect().width))).toBe(true);
  await finishPrint(page);
  await expect(page.locator('.commercial-document')).toHaveCount(1);
  await expect(page.getByRole('heading', { name: fixture.term('First payment confirmed'), exact: true })).toBeVisible();
  await expect(page.getByText('PRIVATE FINANCE EXCEPTION NOTE', { exact: true })).toBeVisible();
  expect(fixture.businessWrites).toEqual([]); expect(fixture.errors).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: print waits for fonts and the saved signature image before opening the dialog`, async ({ page, context }) => {
  const fixture = await mount(page, context, locale, { delayedFonts: true, delayedSignature: true });
  await page.getByRole('button', { name: fixture.term('Print contract'), exact: true }).click();
  await expect.poll(fixture.signatureRequested).toBe(true);
  expect(await fixture.calls()).toEqual([]);
  await page.evaluate(() => (window as unknown as ProbeWindow).__releaseFinanceFonts?.());
  await page.waitForTimeout(100); expect(await fixture.calls()).toEqual([]);
  fixture.releaseSignature();
  await expect.poll(async () => (await fixture.calls()).length).toBe(1);
  expect((await fixture.calls())[0]).toMatchObject({ fontsReady: true, imagesReady: true, documents: 1 });
  await finishPrint(page); expect(fixture.businessWrites).toEqual([]); expect(fixture.errors).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: an unreadable saved signature reports a recoverable print error without printing or changing Finance`, async ({ page, context }) => {
  const fixture = await mount(page, context, locale, { failedSignature: true });
  await page.getByRole('button', { name: fixture.term('Print contract'), exact: true }).click();
  await expect(page.getByRole('alert')).toContainText(fixture.term('Unable to prepare this document for printing.'));
  expect(await fixture.calls()).toEqual([]); await expect(page.locator('[data-finance-contract-print]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: fixture.term('Print contract'), exact: true })).toBeEnabled();
  await expect(page.getByRole('heading', { name: fixture.term('First payment confirmed'), exact: true })).toBeVisible();
  expect(fixture.businessWrites).toEqual([]); expect(fixture.errors).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: a denied contract response cannot expose a print action or printable snapshot`, async ({ page, context }) => {
  const fixture = await mount(page, context, locale, { denyDetail: true });
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByRole('button', { name: fixture.term('Print contract'), exact: true })).toHaveCount(0);
  await expect(page.locator('.commercial-document,[data-finance-contract-print]')).toHaveCount(0);
  expect(await fixture.calls()).toEqual([]); expect(fixture.businessWrites).toEqual([]); expect(fixture.unexpected).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: source-pdf-2027 stationery prints without a blank leading page or duplicate preview`, async ({ page, context }, testInfo) => {
  test.setTimeout(60000);
  const fixture = await mount(page, context, locale, { sourceLayout: true });
  await page.getByRole('button', { name: fixture.term('View signed contract'), exact: true }).click();
  await expect(page.locator('[data-agreement-page]')).toHaveCount(7);
  await page.getByRole('button', { name: fixture.term('Print contract'), exact: true }).click();
  await expect.poll(async () => (await fixture.calls()).length).toBe(1);
  await page.emulateMedia({ media: 'print' });
  const portal = page.locator('[data-finance-contract-print]');
  await expect(portal).toBeVisible(); await expect(portal.locator('[data-agreement-page]')).toHaveCount(7);
  const legalPages = await portal.locator('[data-agreement-page]').count();
  await expect(portal.locator('[data-agreement-company-signature]')).toContainText('FROZEN COMPANY SIGNER');
  expect(await portal.locator('[data-agreement-page]').evaluateAll(pages => pages.every(element => element.scrollWidth <= element.clientWidth + 2))).toBe(true);
  const path = testInfo.outputPath(`${locale}-finance-source-contract.pdf`);
  await page.pdf({ path, printBackground: true, preferCSSPageSize: true });
  const pdf = await PDFDocument.load(readFileSync(path));
  expect(pdf.getPageCount()).toBeGreaterThanOrEqual(legalPages);
  expect(pdf.getPageCount()).toBeLessThanOrEqual(legalPages + 2);
  if (process.platform === 'darwin') {
    const extracted = JSON.parse(execFileSync('swift', ['-module-cache-path', resolve(output, 'swift-cache'), resolve(output, 'extract-pdf.swift'), path], { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 })) as { pages: number; text: string; pageTexts: string[] };
    writeFileSync(testInfo.outputPath('source-pdf-text-proof.json'), JSON.stringify(extracted, null, 2));
    const compact = (text: string) => text.normalize('NFKC').replace(/[\s\u200e\u200f\u202a-\u202e]/g, '');
    expect(compact(extracted.pageTexts[0])).toContain(contractNumber);
    expect(extracted.pageTexts.every(text => text.trim().length > 0)).toBe(true);
    expect(compact(extracted.text)).toContain('FROZENCOMPANYSIGNER'); expect(compact(extracted.text)).not.toContain('PRIVATE');
    // The source stationery includes the representative in name and signature fields.
    expect(compact(extracted.text).split('FROZENCOMPANYSIGNER')).toHaveLength(3);
    expect(compact(extracted.text).split('FROZENSAVEDSIGNER')).toHaveLength(2);
  }
  await finishPrint(page);
  expect(fixture.errors).toEqual([]); expect(fixture.unexpected).toEqual([]); expect(fixture.businessWrites).toEqual([]);
});
