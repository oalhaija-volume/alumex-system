import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import en from '../../messages/en.json';
import ar from '../../messages/ar.json';
import { buildAgreement2027Snapshot, emptyAgreement2027Fields } from '../../src/lib/contracts/agreement2027';
import { agreement2027Terms } from '../../src/lib/contracts/agreement2027Content';
import { hyberedPaymentSchedules } from '../../src/lib/contracts/hybered';
import { priceQuotation, type CatalogItem, type MeasuredOpening } from '../../src/lib/workflow/pricing';
import type { ContractSnapshot, SalesFlow } from '../../src/lib/workflow/types';

// Every browser request is fulfilled from synthetic fixtures or repository files.
// No development server, authentication service or database is contacted.
const output = resolve(`.next/cache/qa-hybered-contract-${process.pid}`);
const localHeadless = resolve('.next/cache/qa-client-name/chrome-headless-shell-mac-arm64/chrome-headless-shell');
test.use({ serviceWorkers: 'block', video: 'off', launchOptions: { executablePath: existsSync(localHeadless) ? localHeadless : undefined } });
const projectId = '11111111-1111-4111-8111-111111111111';
const actor = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', name: 'Indoor employee', role: 'Indoor Sales', branch: 'Karkh' };
const endpoint = `/api/sales-flow/${projectId}`;

test.beforeAll(async () => {
 mkdirSync(output, { recursive: true });
 writeFileSync(resolve(output, 'entry.tsx'), `import React from 'react';import {createRoot} from 'react-dom/client';import {I18nProvider} from '@/components/i18n/I18nProvider';import {QuotationWorkspace} from '@/components/workflow/QuotationWorkspace';import {ContractWorkspace} from '@/components/workflow/ContractWorkspace';createRoot(document.getElementById('root')!).render(<I18nProvider>{location.pathname.startsWith('/contract/')?<ContractWorkspace projectId="${projectId}" allowPrinting/>:<QuotationWorkspace projectId="${projectId}"/>}</I18nProvider>);`);
 writeFileSync(resolve(output, 'typescript-loader.cjs'), `const ts=require('typescript');module.exports=function(source){return ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;};`);
 writeFileSync(resolve(output, 'css-loader.cjs'), `const postcss=require('postcss'),crypto=require('node:crypto');const local=require('next/dist/compiled/postcss-modules-local-by-default');const scope=require('next/dist/compiled/postcss-modules-scope');module.exports=function(source){const done=this.async(),prefix='qa_hybered_'+crypto.createHash('sha256').update(this.resourcePath).digest('hex').slice(0,8)+'_';postcss([local(),scope({generateScopedName:name=>prefix+name})]).process(source,{from:this.resourcePath}).then(result=>{const names={};result.root.walkRules(':export',rule=>{rule.walkDecls(decl=>{names[decl.prop]=decl.value;});rule.remove();});done(null,'const style=document.createElement("style");style.textContent='+JSON.stringify(result.root.toString())+';document.head.appendChild(style);export default '+JSON.stringify(names)+';');},done);};`);
 const require = createRequire(resolve('package.json'));
 const { webpack } = require('next/dist/compiled/webpack/webpack');
 type Stats = { hasErrors(): boolean; toString(options: { all: boolean; errors: boolean }): string };
 await new Promise<void>((accept, reject) => webpack({
  mode: 'production', target: 'web', context: process.cwd(), devtool: false,
  entry: resolve(output, 'entry.tsx'), output: { path: output, filename: 'component.js' },
  resolve: { extensions: ['.tsx', '.ts', '.js', '.json'], alias: { '@': resolve('src') } },
  module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: [resolve(output, 'typescript-loader.cjs')] }, { test: /\.module\.css$/, use: [resolve(output, 'css-loader.cjs')] }] },
  plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'production' }) }), new webpack.optimize.LimitChunkCountPlugin({ maxChunks: 1 })],
  optimization: { minimize: false }, performance: { hints: false },
 }, (error: Error | null, stats: Stats) => error ? reject(error) : stats.hasErrors() ? reject(new Error(stats.toString({ all: false, errors: true }))) : accept()));
});

for (const locale of ['en', 'ar'] as const) {
 test(`${locale}: generate a Hybered contract from mixed approved work and print its six scoped payments`, async ({ page, context }) => {
  const messages = locale === 'en' ? en : ar;
  const term = (key: string) => (messages.terms as Record<string, string>)[key] ?? key;
  const number = (amount: number) => new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 }).format(amount);
  const money = (amount: number) => number(amount) + (locale === 'ar' ? ' د.ع' : ' IQD');
  const openings: MeasuredOpening[] = [
   { id: 'approved-window', floor: 'GF', room: 'Office', width: 100, height: 100, quantity: 1, opening_type: 'Window', opening_direction: 'Sliding' },
   { id: 'approved-curtain', floor: 'GF', room: 'Facade', width: 100, height: 100, quantity: 1, opening_type: 'Curtain Wall', opening_direction: null },
  ];
  const catalog: CatalogItem[] = [
   { id: 'sliding', name: 'Alumex System', category: 'aluminum_system', unit: 'sqm', unit_price: 2_000_000, is_active: true },
   { id: 'curtain', name: 'Curtain Wall', category: 'facade_service', unit: 'sqm', unit_price: 1_000_000, is_active: true },
  ];
  const quotation = { ...priceQuotation(openings, openings.map((opening, index) => ({ openingId: opening.id, systemId: catalog[index].id, glassId: '', extras: [] })), catalog, actor.id), version: 2, createdAt: '2026-12-14T09:00:00Z' };
  assert.equal(quotation.total, 3_000_000);
  const schedules = hyberedPaymentSchedules(quotation);
  const client = { name: 'Approved Hybered client', mobile: '07700000000', client_type: 'company' };
  const project = { id: projectId, project_name: 'Hybered browser fixture', project_number: 'PRJ-HYBERED-BROWSER', address: 'Saved project address', branch: 'Karkh' as const, sales_status: 'quotation_approved', structure_readiness: 'ready', created_by: actor.id, registeredBy: actor.name, created_at: '2026-12-13T09:00:00Z', updated_at: '2026-12-14T09:00:00Z' };
  let flow: SalesFlow = { project_id: projectId, revision: 3, stage: 'approved', quotation: structuredClone(quotation), contract: null, signed_at: null, evidence: null };
  const posts: { action: string; revision: number; template: 'hybered'; deliveryDays: number }[] = [];
  const errors: string[] = [], unexpected: string[] = [];
  const cssFiles = readdirSync(resolve('.next/static/chunks')).filter(file => file.endsWith('.css'));
  assert.ok(cssFiles.length, 'Local compiled application styles are required.');
  const styles = cssFiles.map(file => `<link rel="stylesheet" href="/_next/static/chunks/${file}">`).join('');
  const html = `<!doctype html><html lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${styles}</head><body><div id="root"></div><script src="/qa/hybered-contract.js"></script></body></html>`;
  await context.addInitScript(value => {
   localStorage.setItem('alumex_locale', value);
   Object.assign(window, { hyberedPrintCalls: 0 });
   window.print = () => { const state = window as unknown as Window & { hyberedPrintCalls: number }; state.hyberedPrintCalls++; };
  }, locale);
  await context.route('**/*', async route => {
   const req = route.request(), url = new URL(req.url());
   if (url.origin !== 'http://localhost:3003') { unexpected.push(req.method() + ' ' + url.href); return route.abort('blockedbyclient'); }
   if ([`/quotation/${projectId}`, `/contract/${projectId}`].includes(url.pathname) && req.resourceType() === 'document') return route.fulfill({ contentType: 'text/html', body: html });
   if (url.pathname === '/qa/hybered-contract.js') return route.fulfill({ contentType: 'text/javascript', body: readFileSync(resolve(output, 'component.js')) });
   if (url.pathname === endpoint && req.method() === 'POST') {
    const body = req.postDataJSON() as { action: string; revision: number; template: 'hybered'; deliveryDays: number };
    assert.deepEqual(body, { action: 'contract', revision: 3, template: 'hybered', deliveryDays: 45 });
    assert.equal(flow.stage, 'approved');
    const fields = emptyAgreement2027Fields();
    fields.clientLegalName = client.name; fields.directPhone = client.mobile; fields.clientClassification = 'شركة';
    const contract: ContractSnapshot = { number: 'CT-HYBERED-BROWSER', createdAt: '2026-12-14T10:00:00Z', createdBy: actor.id, template: 'hybered', branch: 'Karkh', client: structuredClone(client), project: { name: project.project_name, number: project.project_number, address: project.address, branch: project.branch }, quotation: structuredClone(flow.quotation), terms: agreement2027Terms('hybered', 45), agreement2027: buildAgreement2027Snapshot(flow.quotation, 'hybered', fields) };
    flow = { ...flow, revision: 4, stage: 'contract', contract }; project.sales_status = 'contract_generated'; posts.push(body);
    return route.fulfill({ json: { flow } });
   }
   if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method())) { unexpected.push(req.method() + ' ' + url.pathname); return route.fulfill({ status: 405, json: { error: 'Unexpected business write blocked' } }); }
   if (url.pathname === endpoint) return route.fulfill({ json: { project, client, flow, history: [], openings, catalog } });
   if (url.pathname === `/api/projects/${projectId}/contract-revisions`) return route.fulfill({ json: { documentRevisions: [] } });
   if (url.pathname === `/api/projects/${projectId}/files`) return route.fulfill({ json: { files: [] } });
   if (url.pathname.startsWith('/api/measurement-reports/')) return route.fulfill({ json: { reports: [] } });
   if (url.pathname === '/api/workspace') return route.fulfill({ json: { actor, projects: [project], queue: [], openings: [], indoorSales: [], outdoorSales: [], syncedAt: null } });
   if (url.pathname.startsWith('/_next/static/')) {
    const path = resolve('.next/static', url.pathname.slice('/_next/static/'.length));
    if (path.startsWith(resolve('.next/static') + '/') && existsSync(path)) return route.fulfill({ path });
   }
   if (url.pathname.startsWith('/contracts/agreement-2027/')) {
    const path = resolve('public', url.pathname.slice(1));
    if (path.startsWith(resolve('public/contracts/agreement-2027') + '/') && existsSync(path)) return route.fulfill({ path });
   }
   if (url.pathname === '/logos/AlumexLogo.svg') return route.fulfill({ path: resolve('public/logos/AlumexLogo.svg') });
   unexpected.push(req.method() + ' ' + url.pathname);
   return route.fulfill({ status: 404, body: 'Unmocked request blocked' });
  });
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.goto(`/quotation/${projectId}`);
  const generation = page.getByRole('region', { name: term('Contract generation'), exact: true });
  const select = generation.getByRole('combobox', { name: term('Contract type'), exact: true });
  const generate = generation.getByRole('button', { name: term('Generate contract'), exact: true });
  const preview = generation.getByRole('region', { name: term('Payment schedule preview'), exact: true });
  await expect(select).toHaveValue(''); await expect(generate).toBeDisabled();
  await expect(select.locator('option')).toHaveText([term('Choose contract type'), term('Residential contract'), term('Commercial contract'), term('Hybered contract')]);
  await select.selectOption('commercial');
  await expect(preview.locator('[data-contract-payment-stage]')).toHaveCount(4);
  await expect(preview.locator('[data-payment-schedule]')).toHaveCount(0);
  await select.selectOption('hybered');
  await expect(preview).toContainText(money(3_000_000));
  await expect(preview).toContainText(term('Each payment schedule applies to its own subtotal.'));
  for (const schedule of schedules) {
   const scope = preview.locator(`[data-payment-schedule="${schedule.id}"]`);
   await expect(scope).toHaveAttribute('data-schedule-subtotal', String(schedule.subtotal));
   await expect(scope).toContainText(money(schedule.subtotal!));
   await expect(scope.locator('[data-contract-payment-stage]')).toHaveCount(schedule.stages.length);
   for (const stage of schedule.stages) {
    const row = scope.locator(`[data-contract-payment-stage="${stage.id}"]`);
    await expect(row).toHaveAttribute('data-percent', String(stage.percent));
    await expect(row).toHaveAttribute('data-amount', String(stage.amount));
    await expect(row).toContainText(money(stage.amount));
   }
  }
  expect(await preview.locator('[data-contract-payment-stage="signing"]').evaluateAll(rows => rows.reduce((sum, row) => sum + Number(row.getAttribute('data-amount')), 0))).toBe(1_300_000);
  await generation.getByRole('textbox', { name: term('Delivery days'), exact: true }).fill(locale === 'ar' ? '٤٥' : '45');
  await expect(generate).toBeEnabled();
  await generation.screenshot({ path: test.info().outputPath('hybered-preview.png') });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await generate.click();
  await expect(page.getByRole('link', { name: term('Open contract →'), exact: true })).toBeVisible();
  expect(posts).toEqual([{ action: 'contract', revision: 3, template: 'hybered', deliveryDays: 45 }]);
  expect(flow.quotation).toEqual(quotation); expect(flow.contract!.quotation).toEqual(quotation);
  expect(flow.contract!.agreement2027!.paymentSchedule).toEqual([]);
  expect(flow.contract!.agreement2027!.paymentSchedules).toEqual(schedules);
  await page.goto(`/contract/${projectId}`);
  await expect(page.locator('[data-agreement-contract-type="hybered"]')).toContainText('Hybered');
  await expect(page.locator('[data-payment-stage]')).toHaveCount(6);
  for (const schedule of schedules) {
   await expect(page.locator(`[data-payment-scope-subtotal="${schedule.id}"]`)).toHaveAttribute('data-subtotal', String(schedule.subtotal));
   await expect(page.locator(`[data-payment-schedule="${schedule.id}"]`)).toContainText(schedule.label);
  }
  await expect(page.locator('[data-contract-payment-value="combined-signing-amount"]')).toContainText('1,300,000');
  await expect(page.locator('[data-agreement-clause-text="15"]').first()).toContainText('(45)');
  await page.screenshot({ path: test.info().outputPath('hybered-saved-contract.png'), fullPage: true });
  await page.getByRole('button', { name: term('Print contract'), exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as Window & { hyberedPrintCalls: number }).hyberedPrintCalls)).toBe(1);
  const print = page.locator('[data-finance-contract-print]');
  await expect(print.locator('[data-payment-stage]')).toHaveCount(6);
  await expect(print.locator('[data-agreement-layout="source-pdf-2027"]')).toHaveAttribute('data-agreement-pagination', 'compact');
  await expect(print.locator('[data-agreement-contract-type="hybered"]')).toContainText('Hybered');
  await page.emulateMedia({ media: 'print' });
  await expect(print).toBeVisible();
  for (const schedule of schedules) await expect(print.locator(`[data-payment-scope-subtotal="${schedule.id}"]`)).toHaveAttribute('data-subtotal', String(schedule.subtotal));
  const pages = await print.locator('[data-agreement-page-used]').evaluateAll(rows => rows.map(row => ({ used: Number(row.getAttribute('data-agreement-page-used')), capacity: Number(row.getAttribute('data-agreement-page-capacity')) })));
  expect(pages.length).toBeGreaterThan(0); expect(pages.every(row => row.used <= row.capacity)).toBe(true);
  await page.pdf({ path: test.info().outputPath('hybered-print.pdf'), format: 'A4', printBackground: true });
  await page.screenshot({ path: test.info().outputPath('hybered-print.png'), fullPage: true });
  await test.info().attach('mocked-network', { body: JSON.stringify({ posts, errors, unexpected }, null, 2), contentType: 'application/json' });
  expect(posts).toHaveLength(1); expect(unexpected).toEqual([]); expect(errors).toEqual([]);
 });
}
