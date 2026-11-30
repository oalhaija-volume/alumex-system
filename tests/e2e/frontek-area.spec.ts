import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { expect, test, type APIRequestContext, type BrowserContext, type Page } from '@playwright/test';
import { priceQuotation, type AdditionalChoice, type CatalogItem, type OpeningChoice, type QuoteSnapshot } from '../../src/lib/workflow/pricing';
import { buildAgreement2027Snapshot, emptyAgreement2027Fields } from '../../src/lib/contracts/agreement2027';
import { agreement2027Terms } from '../../src/lib/contracts/agreement2027Content';
import type { ContractSnapshot, QuotationRevision } from '../../src/lib/workflow/types';

// Browser plugin not available. These real-component fixtures intercept every
// business API write and never sign in or alter an employee/project record.
const output = resolve(`.next/cache/qa-frontek-area-${Date.now()}-${process.pid}`);
const localHeadless = resolve('.next/cache/qa-client-name/chrome-headless-shell-mac-arm64/chrome-headless-shell');
test.use({ serviceWorkers: 'block', video: 'off', launchOptions: { executablePath: existsSync(localHeadless) ? localHeadless : undefined } });
const projectId = '11111111-1111-4111-8111-111111111111';
const actor = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', name: 'Indoor employee', role: 'Indoor Sales', branch: 'Karkh' };
const project = { id: projectId, project_name: 'Frontek area fixture', project_number: 'PRJ-FRONTEK', address: 'Baghdad', branch: 'Karkh', structure_readiness: 'ready', created_by: actor.id, registeredBy: actor.name, created_at: '2026-11-30T08:00:00Z', updated_at: '2026-11-30T08:00:00Z' };
const catalog: CatalogItem[] = [
  { id: 'frontek', name: 'Frontek', category: 'facade_service', unit: 'sqm', unit_price: 99999, is_active: true },
  { id: 'cladding', name: 'Cladding', category: 'facade_service', unit: 'sqm', unit_price: 70000, is_active: true },
];
const legacyMeasurements = [{ label: 'Original front elevation', width: 2, height: 3, quantity: 1 }];

test.beforeAll(async () => {
  mkdirSync(output, { recursive: true });
  writeFileSync(resolve(output, 'entry.tsx'), `import React from 'react';import {createRoot} from 'react-dom/client';import {I18nProvider} from '@/components/i18n/I18nProvider';import {QuotationWorkspace} from '@/components/workflow/QuotationWorkspace';import {ContractWorkspace} from '@/components/workflow/ContractWorkspace';createRoot(document.getElementById('root')!).render(<I18nProvider>{location.pathname.startsWith('/contract/')?<ContractWorkspace projectId="${projectId}"/>:<QuotationWorkspace projectId="${projectId}"/>}</I18nProvider>);`);
  writeFileSync(resolve(output, 'typescript-loader.cjs'), `const ts=require('typescript');module.exports=function(source){return ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;};`);
  writeFileSync(resolve(output, 'css-module-loader.cjs'), "module.exports=function(source){const names=[...source.matchAll(/\\.([a-zA-Z_][\\w-]*)/g)].map(match=>match[1]);const css=source.replace(/:global\\(([^)]+)\\)/g,'$1');return 'const sheet=document.createElement(\"style\");sheet.textContent='+JSON.stringify(css)+';document.head.appendChild(sheet);export default '+JSON.stringify(Object.fromEntries(names.map(name=>[name,name])))+';';};");
  const require = createRequire(resolve('package.json'));
  const { webpack } = require('next/dist/compiled/webpack/webpack');
  type Stats = { hasErrors(): boolean; toString(options: { all: boolean; errors: boolean }): string };
  await new Promise<void>((accept, reject) => webpack({ mode: 'production', target: 'web', context: process.cwd(), devtool: false, entry: resolve(output, 'entry.tsx'), output: { path: output, filename: 'component.js' }, resolve: { extensions: ['.tsx', '.ts', '.js', '.json'], alias: { '@': resolve('src') } }, module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: [resolve(output, 'typescript-loader.cjs')] }, { test: /\.module\.css$/, use: [resolve(output, 'css-module-loader.cjs')] }] }, plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'production' }) })], optimization: { minimize: false }, performance: { hints: false } }, (error: Error | null, stats: Stats) => error ? reject(error) : stats.hasErrors() ? reject(new Error(stats.toString({ all: false, errors: true }))) : accept()));
});

type Post = { action: string; revision: number; choices?: OpeningChoice[]; additionalItems?: AdditionalChoice[]; discountPercent?: unknown; confirmed?: boolean; template?: 'residential' | 'commercial' };

async function fixture(page: Page, context: BrowserContext, request: APIRequestContext, locale: 'en' | 'ar', initial: QuoteSnapshot | null = null) {
  const messages = JSON.parse(readFileSync(resolve(`messages/${locale}.json`), 'utf8'));
  const term = (value: string) => messages.terms[value] ?? value;
  const money = (amount: number) => new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 }).format(amount) + (locale === 'ar' ? ' د.ع' : ' IQD');
  const state = { quote: initial ? structuredClone(initial) : null, contract: null as ContractSnapshot | null, revision: initial ? 1 : 0, stage: 'quotation', posts: [] as Post[], history: [] as QuotationRevision[], errors: [] as string[], unexpected: [] as string[] };
  const login = await request.get('/login'); expect(login.status()).toBe(200);
  const styles = [...(await login.text()).matchAll(/<link[^>]*rel="stylesheet"[^>]*>/g)].map(match => match[0]).join('');
  const html = `<!doctype html><html lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${styles}<title>Alumex Frontek area test</title></head><body><div id="root"></div><script src="/qa/frontek-area.js"></script></body></html>`;
  const contractFor = (quote: QuoteSnapshot, agreement = true): ContractSnapshot => {
    const fields = emptyAgreement2027Fields(); fields.clientLegalName = 'Fixture client'; fields.directPhone = '07700000000'; fields.clientClassification = 'فرد';
    return { number: 'KH-PRJ-FRONTEK-1', template: 'residential', createdAt: '2026-11-30T09:00:00Z', quotation: structuredClone(quote), client: { name: 'Fixture client', mobile: '07700000000', client_type: 'individual' }, project: { name: project.project_name, number: project.project_number, address: project.address, branch: 'Karkh' }, terms: agreement2027Terms('residential'), ...(agreement ? { agreement2027: buildAgreement2027Snapshot(quote, 'residential', fields) } : {}) };
  };
  await context.addInitScript(value => localStorage.setItem('alumex_locale', value), locale);
  await context.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname;
    if (url.origin !== 'http://localhost:3003') { state.unexpected.push(req.method() + ' ' + url.origin); return route.abort('blockedbyclient'); }
    if ((path === `/quotation/${projectId}` || path === `/contract/${projectId}`) && req.resourceType() === 'document') return route.fulfill({ contentType: 'text/html', body: html });
    if (path === '/qa/frontek-area.js') return route.fulfill({ contentType: 'text/javascript', body: readFileSync(resolve(output, 'component.js')) });
    if (/^\/qa\/[0-9]+\.component\.js$/.test(path)) return route.fulfill({ contentType: 'text/javascript', body: readFileSync(resolve(output, path.slice('/qa/'.length))) });
    if (path === `/api/sales-flow/${projectId}` && req.method() === 'POST') {
      try {
        const body = req.postDataJSON() as Post; assert.equal(body.revision, state.revision); state.posts.push(body);
        if (body.action === 'save') {
          assert.deepEqual(body.choices, []);
          const next = priceQuotation([], [], catalog, actor.id, body.additionalItems, body.discountPercent);
          if (state.quote) state.history.unshift({ version: state.quote.version!, quotation: structuredClone(state.quote), contract: state.contract, previous_stage: state.stage, superseded_at: '2026-11-30T09:00:00Z' });
          state.quote = { ...next, version: (state.quote?.version ?? 0) + 1 }; state.contract = null; state.stage = 'quotation';
        } else if (body.action === 'approve') { assert.equal(body.confirmed, true); state.stage = 'approved'; }
        else if (body.action === 'contract') { assert.equal(state.stage, 'approved'); assert.equal(body.template, 'residential'); state.contract = contractFor(state.quote!); state.stage = 'contract'; }
        else throw new Error(`Unexpected action: ${body.action}`);
        state.revision++;
        return route.fulfill({ json: { flow: { quotation: state.quote, contract: state.contract, revision: state.revision } } });
      } catch (error) { state.errors.push((error as Error).message); return route.fulfill({ status: 400, json: { error: (error as Error).message } }); }
    }
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method())) { state.unexpected.push(req.method() + ' ' + path); return route.fulfill({ status: 405, json: { error: 'Unexpected business write blocked' } }); }
    if (path === `/api/sales-flow/${projectId}`) return route.fulfill({ json: {
      project: { ...project, sales_status: state.stage === 'signed' ? 'contract_signed' : state.stage === 'contract' ? 'contract_generated' : state.stage === 'approved' ? 'quotation_approved' : 'quotation_in_progress' },
      client: { name: 'Fixture client', mobile: '07700000000', client_type: 'individual' }, openings: [], catalog, history: state.history,
      flow: state.quote ? { project_id: projectId, revision: state.revision, stage: state.stage, quotation: state.quote, contract: state.contract, signed_at: state.stage === 'signed' ? '2026-11-30T09:00:00Z' : null, evidence: state.stage === 'signed' ? { method: 'hard_copy', signer: 'Fixture client', confirmed: true } : null } : null,
    } });
    if (path === `/api/projects/${projectId}/contract-revisions`) return route.fulfill({ json: { documentRevisions: [] } });
    if (path.startsWith('/api/measurement-reports/')) return route.fulfill({ json: { reports: [] } });
    if (path.startsWith('/api/')) return route.fulfill({ json: { actor, projects: [{ ...project, sales_status: 'quotation_in_progress' }], queue: [], openings: [], indoorSales: [], outdoorSales: [], syncedAt: null } });
    return route.continue();
  });
  page.on('pageerror', error => state.errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') state.errors.push(message.text()); });
  const service = (name: string) => page.getByRole('region', { name: term(name), exact: true });
  const area = () => service('Frontek').getByRole('spinbutton', { name: term('Total area (m²)'), exact: true });
  const edit = () => page.getByRole('button', { name: term('Edit quotation'), exact: true });
  const save = () => page.getByRole('button', { name: term('Save revised quotation'), exact: true });
  const documentItem = (name: string) => page.locator('.document-opening').filter({ has: page.getByRole('heading', { name: term(name), exact: true }) });
  return { state, term, money, service, area, edit, save, documentItem, showSignedOriginal() { assert.ok(initial); state.quote = structuredClone(initial); state.contract = contractFor(initial, false); state.stage = 'signed'; } };
}

for (const locale of ['en', 'ar'] as const) test(`${locale}: Frontek uses direct decimal area through quotation and contract while other facades keep dimensions`, async ({ page, context, request }) => {
  const f = await fixture(page, context, request, locale);
  await page.goto(`/quotation/${projectId}`);
  const add = page.getByRole('combobox', { name: f.term('Add product or service'), exact: true });
  const generate = page.getByRole('button', { name: f.term('Generate quotation'), exact: true });
  await add.selectOption('frontek');
  await expect(f.area()).toBeVisible();
  for (const label of ['Width (m)', 'Height (m)']) await expect(f.service('Frontek').getByRole('spinbutton', { name: f.term(label), exact: true })).toHaveCount(0);
  await expect(f.service('Frontek').getByRole('button', { name: f.term('+ Add measured area'), exact: true })).toHaveCount(0);
  await expect(generate).toBeDisabled();
  for (const invalid of ['0', '-1']) { await f.area().fill(invalid); await expect(generate).toBeDisabled(); expect(f.state.posts).toHaveLength(0); }
  await f.area().fill('12.345');
  await add.selectOption('cladding');
  await f.service('Cladding').getByRole('textbox', { name: f.term('Area / elevation name'), exact: true }).fill('West elevation');
  await f.service('Cladding').getByRole('spinbutton', { name: f.term('Width (m)'), exact: true }).fill('2');
  await f.service('Cladding').getByRole('spinbutton', { name: f.term('Height (m)'), exact: true }).fill('3');
  await expect(f.service('Cladding').getByRole('spinbutton', { name: f.term('Total area (m²)'), exact: true })).toHaveCount(0);
  await expect(page.getByLabel(f.term('Draft total'), { exact: true })).toHaveText(f.money(1654488));
  await f.service('Frontek').screenshot({ path: test.info().outputPath(`${locale}-frontek-direct-area.png`) });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await generate.click(); await expect(f.edit()).toBeVisible();
  const saved = f.state.quote!;
  expect(saved.additionalItems!.find(item => item.id === 'frontek')).toMatchObject({ quantity: 12.345, areaInput: 'total', rate: 99999, total: 1234488 });
  expect(Object.hasOwn(saved.additionalItems!.find(item => item.id === 'frontek')!, 'measurements')).toBe(false);
  expect(saved.additionalItems!.find(item => item.id === 'cladding')!.measurements).toEqual([{ label: 'West elevation', width: 2, height: 3, quantity: 1 }]);
  await expect(f.documentItem('Frontek')).toContainText('12.345'); await expect(f.documentItem('Frontek')).toContainText('1,234,488');
  await expect(f.documentItem('Frontek').getByRole('table', { name: f.term('Measured facade areas'), exact: true })).toHaveCount(0);
  await page.reload(); await f.edit().click(); await expect(f.area()).toHaveValue('12.345');
  await page.getByRole('button', { name: f.term('Cancel changes'), exact: true }).click();
  await page.getByRole('checkbox', { name: f.term('The client approved this saved quotation.'), exact: true }).check();
  await page.getByRole('button', { name: f.term('Record client approval'), exact: true }).click();
  await page.getByRole('combobox', { name: f.term('Contract type'), exact: true }).selectOption('residential');
  await page.getByRole('button', { name: f.term('Generate contract'), exact: true }).click();
  await expect(page.getByRole('link', { name: f.term('Open contract →'), exact: true })).toBeVisible();
  expect(f.state.contract!.quotation).toEqual(saved); expect(f.state.contract!.agreement2027!.total).toBe(1654488);
  await page.goto(`/contract/${projectId}`); await expect(page.getByRole('heading', { name: f.term('Client contract'), exact: true })).toBeVisible();
  await expect(page.locator('.commercial-document')).toContainText('Frontek'); await expect(page.locator('.commercial-document')).toContainText('99,999');
  const contractProduct = page.locator('[data-agreement-product]').filter({ has: page.getByRole('heading', { name: 'Frontek', exact: true }) });
  await expect(contractProduct).not.toContainText('×');
  await contractProduct.locator('xpath=ancestor::*[@data-agreement-page][1]').screenshot({ path: test.info().outputPath(`${locale}-frontek-contract.png`) });
  expect(f.state.posts.map(post => post.action)).toEqual(['save', 'approve', 'contract']); expect(f.state.errors).toEqual([]); expect(f.state.unexpected).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: old Frontek measurements remain intact until the area is edited and signed history remains read-only`, async ({ page, context, request }) => {
  const initial = { ...priceQuotation([], [], catalog, actor.id, [{ id: 'frontek', quantity: 6, measurements: legacyMeasurements, extras: [] }]), version: 1 };
  const original = structuredClone(initial), f = await fixture(page, context, request, locale, initial);
  await page.goto(`/quotation/${projectId}`); await expect(f.edit()).toBeVisible();
  await expect(f.documentItem('Frontek')).toContainText('Original front elevation');
  await f.edit().click(); await expect(f.area()).toHaveValue('6');
  await expect(f.service('Frontek').getByRole('spinbutton', { name: f.term('Width (m)'), exact: true })).toHaveCount(0);
  await f.save().click(); await expect(f.edit()).toBeVisible();
  expect(f.state.posts[0].additionalItems![0].measurements).toEqual(legacyMeasurements);
  expect(f.state.quote!.additionalItems![0].measurements).toEqual(legacyMeasurements); expect(f.state.quote!.additionalItems![0].areaInput).toBeUndefined();
  await page.reload(); await f.edit().click(); await f.area().fill('9.125');
  await f.save().click(); await expect(f.edit()).toBeVisible();
  expect(f.state.posts[1].additionalItems![0]).toMatchObject({ quantity: 9.125, areaInput: 'total' });
  expect(Object.hasOwn(f.state.posts[1].additionalItems![0], 'measurements')).toBe(false);
  expect(f.state.quote!.additionalItems![0]).toMatchObject({ quantity: 9.125, areaInput: 'total', total: 912491 });
  expect(f.state.history.find(row => row.version === 1)!.quotation).toEqual(original);
  await expect(f.documentItem('Frontek').getByRole('table', { name: f.term('Measured facade areas'), exact: true })).toHaveCount(0);
  f.showSignedOriginal(); await page.goto(`/quotation/${projectId}`); await expect(f.edit()).toHaveCount(0);
  await expect(f.documentItem('Frontek')).toContainText('Original front elevation'); await expect(f.documentItem('Frontek')).toContainText('599,994');
  await page.goto(`/contract/${projectId}`); await expect(page.getByRole('heading', { name: f.term('Client contract'), exact: true })).toBeVisible();
  await expect(f.documentItem('Frontek')).toContainText('Original front elevation'); await expect(f.documentItem('Frontek')).toContainText('599,994');
  expect(f.state.posts).toHaveLength(2); expect(f.state.contract!.quotation).toEqual(original); expect(initial).toEqual(original); expect(f.state.errors).toEqual([]); expect(f.state.unexpected).toEqual([]);
});
