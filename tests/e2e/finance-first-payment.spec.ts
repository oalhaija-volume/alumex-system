import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import type { AppRole } from '../../src/lib/auth/roles';
import type { FinanceProjectData, FinanceProjectSummary, FinanceQueueData, FinanceReceipt } from '../../src/lib/finance/types';

// No Browser connector is available. Render the real Finance page and shell in
// a local fixture; every write updates only the fixture and external requests
// are blocked. No production data, accounts or authentication are involved.
const projectId = '11111111-1111-4111-8111-111111111151';
const legacyId = '22222222-2222-4222-8222-222222222252';
const actorId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const timestamp = '2026-12-03T09:00:00Z';
const output = resolve(`.next/cache/qa-finance-first-payment-${process.pid}`);
const localHeadless = resolve('.next/cache/qa-client-name/chrome-headless-shell-mac-arm64/chrome-headless-shell');
test.use({ serviceWorkers: 'block', video: 'off', launchOptions: { executablePath: existsSync(localHeadless) ? localHeadless : undefined } });
let bundle = '', styles = '';

function project(overrides: Partial<FinanceProjectSummary> = {}): FinanceProjectSummary {
  return { id: projectId, project_number: 'PRJ-FINANCE-0151', project_name: 'Finance payment fixture', branch: 'Karkh',
    clientName: 'Finance client', contractNumber: 'CT-FINANCE-0151', contractTotal: 9_000_000, currency: 'IQD', revision: 8,
    signedAt: timestamp, acceptedAt: null, status: 'awaiting_payment', receipt: null, ...overrides };
}

function detail(summary: FinanceProjectSummary, role: AppRole): FinanceProjectData {
  return { actor: { id: actorId, role, name: 'Fixture Finance employee' }, project: summary, receipt: summary.receipt,
    signedEvidence: { method: 'hard_copy', signer: 'Saved client signer' }, signedCopyAvailable: false, canConfirm: summary.status === 'awaiting_payment',
    contract: { number: summary.contractNumber, createdAt: timestamp, branch: 'Karkh', template: 'residential',
      client: { name: 'Saved signed client', mobile: '07700000151', client_type: 'individual' },
      project: { name: 'Saved signed project', number: summary.project_number, address: 'Baghdad', branch: 'Karkh' },
      quotation: { lines: [], total: summary.contractTotal ?? 0, currency: 'IQD', createdAt: timestamp, preparedBy: 'Indoor fixture' },
      terms: [{ title: 'payment terms', text: 'Saved first-payment contract terms.' }] },
  };
}

test.beforeAll(async ({ request }) => {
  mkdirSync(output, { recursive: true });
  const entry = resolve(output, 'entry.tsx'), loader = resolve(output, 'typescript-loader.cjs'), cssLoader = resolve(output, 'css-loader.cjs');
  const navigation = resolve(output, 'navigation.tsx'), link = resolve(output, 'link.tsx');
  writeFileSync(entry, `import React from 'react';import{createRoot}from'react-dom/client';import{I18nProvider}from'@/components/i18n/I18nProvider';import{RegistrationShell}from'@/components/intake/RegistrationShell';import{FinanceWorkspace}from'@/components/workflow/FinanceWorkspace';import type{AppRole}from'@/lib/auth/roles';const role=document.documentElement.dataset.role as AppRole;createRoot(document.getElementById('root')!).render(<I18nProvider><RegistrationShell role={role} userName="Fixture Finance employee"><FinanceWorkspace/></RegistrationShell></I18nProvider>);`);
  writeFileSync(navigation, `export const usePathname=()=>window.location.pathname;export const useRouter=()=>({push:(path:string)=>window.location.assign(path),replace:(path:string)=>window.location.replace(path),refresh:()=>{}});export const useSearchParams=()=>new URLSearchParams(window.location.search);`);
  writeFileSync(link, `import React from'react';export default function Link({prefetch,href,...props}:{prefetch?:boolean;href:string;[key:string]:unknown}){return <a {...props} href={href}/>;}`);
  writeFileSync(loader, `const ts=require('typescript');module.exports=function(source){return ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;};`);
  writeFileSync(cssLoader, `const postcss=require('postcss');const local=require('next/dist/compiled/postcss-modules-local-by-default');const scope=require('next/dist/compiled/postcss-modules-scope');module.exports=function(source){const done=this.async();postcss([local(),scope({generateScopedName:name=>'qa_finance_'+name})]).process(source,{from:this.resourcePath}).then(result=>{const names={};result.root.walkRules(':export',rule=>{rule.walkDecls(decl=>{names[decl.prop]=decl.value;});rule.remove();});done(null,'const style=document.createElement("style");style.textContent='+JSON.stringify(result.root.toString())+';document.head.appendChild(style);export default '+JSON.stringify(names)+';');},done);};`);
  const require = createRequire(resolve('package.json'));
  const { webpack } = require('next/dist/compiled/webpack/webpack');
  type Stats = { hasErrors(): boolean; toString(options: { all: boolean; errors: boolean }): string };
  await new Promise<void>((accept, reject) => webpack({ mode: 'production', target: 'web', context: process.cwd(), devtool: false,
    entry, output: { path: output, filename: 'finance.bundle.js' },
    resolve: { extensions: ['.tsx', '.ts', '.js', '.json'], alias: { '@': resolve('src'), 'next/navigation$': navigation, 'next/link$': link } },
    module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: [loader] }, { test: /\.module\.css$/, use: [cssLoader] }] },
    plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'production' }) }), new webpack.optimize.LimitChunkCountPlugin({ maxChunks: 1 })],
    optimization: { minimize: false }, performance: { hints: false },
  }, (error: Error | null, stats: Stats) => error ? reject(error) : stats.hasErrors()
    ? reject(new Error(stats.toString({ all: false, errors: true }))) : accept()));
  bundle = readFileSync(resolve(output, 'finance.bundle.js'), 'utf8');
  const response = await request.get('/login');
  expect(response.status()).toBe(200);
  styles = [...(await response.text()).matchAll(/<link[^>]*rel="stylesheet"[^>]*>/g)].map(match => match[0]).join('');
});

async function mount(page: Page, context: BrowserContext, locale: 'en' | 'ar', options: { role?: AppRole; reject?: boolean; empty?: boolean; failRefresh?: boolean } = {}) {
  const role = options.role ?? 'Finance Manager';
  const messages = JSON.parse(readFileSync(resolve(`messages/${locale}.json`), 'utf8'));
  const term = (value: string) => messages.terms[value] ?? value;
  const pending = project(), legacy = project({ id: legacyId, project_number: 'PRJ-LEGACY-0252', project_name: 'Legacy Operations fixture',
    branch: 'Najaf', contractNumber: 'CT-LEGACY-0252', acceptedAt: timestamp, status: 'already_in_operations' });
  const queue: FinanceQueueData = { actor: { id: actorId, role, name: 'Fixture Finance employee' }, projects: options.empty ? [] : [pending, legacy], canConfirm: true };
  const errors: string[] = [], unexpected: string[] = [], actions: Record<string, unknown>[] = [];
  const reads: string[] = [];
  let reject = options.reject ?? false, rejectedRefresh = false;
  const html = `<!doctype html><html lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}" data-role="${role}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${styles}<title>Finance fixture</title></head><body><div id="root"></div><script src="/qa/finance.bundle.js"></script></body></html>`;
  await context.addInitScript(value => { localStorage.setItem('alumex_locale', value); Reflect.deleteProperty(Navigator.prototype, 'serviceWorker'); }, locale);
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error' && !/status of (409|403)/.test(message.text())) errors.push(message.text()); });
  await context.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== 'http://localhost:3003') { unexpected.push(`${request.method()} ${url.hostname}`); return route.abort('blockedbyclient'); }
    if (url.pathname === '/finance') return route.fulfill({ contentType: 'text/html', body: html });
    if (url.pathname === '/qa/finance.bundle.js') return route.fulfill({ contentType: 'application/javascript', body: bundle });
    if (url.pathname === '/api/finance') {
      if (request.method() === 'POST') {
        const body = request.postDataJSON() as Record<string, unknown>;
        actions.push(body);
        assert.equal(body.projectId, projectId); assert.equal(body.confirmed, true);
        assert.equal(body.revision, pending.revision); assert.equal(typeof body.amount, 'string');
        if (reject) { reject = false; return route.fulfill({ status: 409, json: { error: 'The project changed. Refresh the records before confirming payment.' } }); }
        assert.equal(pending.receipt, null, 'The UI must not submit a confirmed payment twice.');
        const receipt: FinanceReceipt = { projectId, amount: Number(body.amount), currency: 'IQD', confirmedAt: '2026-12-03T10:00:00Z',
          confirmedBy: actorId, confirmedByName: 'Fixture Finance employee', contractNumber: pending.contractNumber, revision: pending.revision + 1 };
        pending.status = 'received'; pending.receipt = receipt; pending.acceptedAt = receipt.confirmedAt; pending.revision = receipt.revision;
        return route.fulfill({ json: { ok: true, receipt } });
      }
      assert.equal(request.method(), 'GET');
      reads.push(url.search);
      if (options.failRefresh && !url.search && reads.filter(value => !value).length > 1) {
        rejectedRefresh = true; return route.fulfill({ status: 403, json: { error: 'You do not have permission to complete this action.' } });
      }
      const selected = url.searchParams.get('projectId');
      if (!selected) return route.fulfill({ json: queue });
      const record = queue.projects.find(row => row.id === selected);
      if (!record) return route.fulfill({ status: 404, json: { error: 'Contract not found.' } });
      return route.fulfill({ json: detail(record, role) });
    }
    if (url.pathname.startsWith('/api/') || request.method() !== 'GET') { unexpected.push(`${request.method()} ${url.pathname}`); return route.abort('blockedbyclient'); }
    return route.continue();
  });
  await page.goto('/finance');
  await expect(page.getByRole('heading', { name: term('Finance'), exact: true })).toBeVisible();
  return { term, queue, pending, legacy, errors, unexpected, actions, reads, rejectedRefresh: () => rejectedRefresh };
}

for (const locale of ['en', 'ar'] as const) for (const role of ['Finance Manager', 'Accountant', 'CFO', 'Finance / Accountant'] as const) test(`${locale}: ${role} sees only Finance and confirms one payment before Operations`, async ({ page, context }, testInfo) => {
  const state = await mount(page, context, locale, { role });
  if (testInfo.project.name === 'mobile-chromium') {
    await page.getByRole('button', { name: locale === 'ar' ? 'القائمة الرئيسية' : 'Main menu', exact: true }).click();
    const navigation = page.getByRole('dialog');
    await expect(navigation.getByRole('link')).toHaveCount(1);
    await expect(navigation.getByRole('link')).toHaveAttribute('href', '/finance');
    await navigation.getByRole('button', { name: locale === 'ar' ? 'إغلاق القائمة' : 'Close menu' }).click();
  } else {
    const navigation = page.getByRole('complementary');
    await expect(navigation.getByRole('link')).toHaveCount(1);
    await expect(navigation.getByRole('link')).toHaveAttribute('href', '/finance');
  }
  await expect(page.locator(`[data-finance-project="${projectId}"]`)).toBeVisible();
  await page.getByRole('button', { name: state.term('Review contract & payment'), exact: true }).click();
  await expect(page.getByRole('heading', { name: state.term('Contract & first payment'), exact: true })).toBeFocused();
  const confirm = page.getByRole('button', { name: state.term('Confirm payment & send to Operations'), exact: true });
  await expect(confirm).toBeDisabled();
  const amount = page.getByRole('textbox', { name: new RegExp(state.term('First payment amount')) });
  await amount.fill('2500000.50');
  await page.getByRole('checkbox', { name: state.term('I confirm that the first payment entered above has actually been received.'), exact: true }).check();
  await confirm.click();
  await expect(page.getByRole('heading', { name: state.term('First payment confirmed'), exact: true })).toBeVisible();
  await expect(page.getByText(state.term('The project has been sent to Operations.'), { exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: state.term('First payment receipt'), exact: true })).toContainText(/2[,٬]500[,٬]000[.٫]5/);
  await expect(page.getByRole('textbox', { name: new RegExp(state.term('First payment amount')) })).toHaveCount(0);
  expect(state.actions).toHaveLength(1);
  expect(state.actions[0]).toEqual({ projectId, revision: 8, amount: '2500000.50', confirmed: true });
  expect(state.pending.acceptedAt).not.toBeNull();
  await page.getByRole('button', { name: state.term('View signed contract'), exact: true }).click();
  await expect(page.locator('.commercial-document')).toContainText('Saved signed client');
  await expect(page.locator('.commercial-document')).toContainText('Saved first-payment contract terms.');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath(`${locale}-${role.replaceAll(' ', '-')}-payment-confirmed.png`), fullPage: true });
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: payment rejects zero, negative, over-total and excess decimals without a write`, async ({ page, context }) => {
  const state = await mount(page, context, locale);
  await page.getByRole('button', { name: state.term('Review contract & payment'), exact: true }).click();
  await page.getByRole('checkbox', { name: state.term('I confirm that the first payment entered above has actually been received.'), exact: true }).check();
  const input = page.getByRole('textbox', { name: new RegExp(state.term('First payment amount')) });
  for (const amount of ['0', '-10', '9.999', '9000001']) {
    await input.fill(amount);
    await page.getByRole('button', { name: state.term('Confirm payment & send to Operations'), exact: true }).click();
    await expect(input).toHaveAttribute('aria-invalid', 'true');
    await expect(input).toBeFocused(); await expect(page.getByRole('alert')).toBeVisible();
    expect(state.actions).toEqual([]);
  }
  expect(state.pending.status).toBe('awaiting_payment'); expect(state.pending.acceptedAt).toBeNull();
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: a failed confirmation preserves the draft and never moves the project to Operations`, async ({ page, context }) => {
  const state = await mount(page, context, locale, { reject: true });
  await page.getByRole('button', { name: state.term('Review contract & payment'), exact: true }).click();
  const input = page.getByRole('textbox', { name: new RegExp(state.term('First payment amount')) });
  await input.fill('1250000');
  await page.getByRole('checkbox', { name: state.term('I confirm that the first payment entered above has actually been received.'), exact: true }).check();
  await page.getByRole('button', { name: state.term('Confirm payment & send to Operations'), exact: true }).click();
  await expect(page.getByRole('alert')).toBeVisible(); await expect(input).toHaveValue('1250000');
  expect(state.pending.receipt).toBeNull(); expect(state.pending.acceptedAt).toBeNull();
  await expect(page.getByRole('heading', { name: state.term('First payment confirmed'), exact: true })).toHaveCount(0);
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: legacy Operations history has no invented receipt and search filters the queue`, async ({ page, context }) => {
  const state = await mount(page, context, locale);
  await page.getByRole('combobox', { name: state.term('Payment status'), exact: true }).selectOption('all');
  const search = page.getByRole('searchbox', { name: state.term('Search finance contracts'), exact: true });
  await search.fill('CT-LEGACY');
  await expect(page.locator('[data-finance-project]')).toHaveCount(1);
  await page.getByRole('button', { name: state.term('Review contract & payment'), exact: true }).click();
  await expect(page.getByText(state.term('This project entered Operations before first-payment confirmation was introduced. No first-payment receipt is recorded here.'), { exact: true })).toBeVisible();
  await expect(page.getByRole('textbox', { name: new RegExp(state.term('First payment amount')) })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: state.term('First payment confirmed'), exact: true })).toHaveCount(0);
  expect(state.actions).toEqual([]); expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: denied refresh removes stale finance data`, async ({ page, context }) => {
  const state = await mount(page, context, locale, { failRefresh: true });
  await expect(page.getByText('Finance payment fixture', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: state.term('Refresh records'), exact: true }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.locator('[data-finance-project]')).toHaveCount(0);
  expect(state.rejectedRefresh()).toBe(true);
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});
