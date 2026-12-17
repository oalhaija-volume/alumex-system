import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import type { FinanceContractValue, FinancePayment, FinanceProjectData, FinanceProjectSummary, FinanceQueueData } from '../../src/lib/finance/types';

// Render the real Finance workspace with local fixture APIs. All writes are
// intercepted; no credentials or production data are used by these tests.
const projectId = '11111111-1111-4111-8111-111111111173';
const actorId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const timestamp = '2026-12-17T09:00:00Z';
const output = resolve(`.next/cache/qa-finance-actual-value-${process.pid}`);
const localHeadless = resolve('.next/cache/qa-client-name/chrome-headless-shell-mac-arm64/chrome-headless-shell');
test.use({ serviceWorkers: 'block', video: 'off', launchOptions: { executablePath: existsSync(localHeadless) ? localHeadless : undefined } });
let bundle = '', styles = '';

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

async function mount(page: Page, context: BrowserContext, locale: 'en' | 'ar', rejectValueOnce = false) {
  const messages = JSON.parse(readFileSync(resolve(`messages/${locale}.json`), 'utf8'));
  const term = (text: string) => messages.terms[text] ?? text;
  const actor = { id: actorId, name: 'Fixture Finance employee', role: 'Finance Manager' };
  const project: FinanceProjectSummary = {
    id: projectId, project_number: 'PRJ-ACTUAL-0173', project_name: 'Additional openings fixture', branch: 'Karkh',
    clientName: 'Fixture client', contractNumber: 'CT-ACTUAL-0173', contractTotal: 1000000, currency: 'IQD', revision: 8,
    signedAt: timestamp, acceptedAt: null, status: 'awaiting_payment', receipt: null, exception: null, actualContractValue: null,
    balance: { originalTotal: 1000000, addedCost: 0, pendingAddedCost: 0, totalPaid: 0, remainingAmount: 1000000, installmentCount: 2, actualTotal: null },
  };
  const queue: FinanceQueueData = { actor, projects: [project], canConfirm: true };
  const values: FinanceContractValue[] = [], payments: FinancePayment[] = [];
  const writes: { path: string; body: Record<string, unknown> }[] = [];
  const errors: string[] = [], unexpected: string[] = [];
  function detail(): FinanceProjectData {
    return {
      actor, project, receipt: project.receipt, exception: null, approvers: [], canConfirm: !!project.actualContractValue && !project.receipt,
      canSetContractValue: true, contractValues: values, signedEvidence: null, signedCopyAvailable: false,
      canRecordPayment: !!project.actualContractValue && !!project.receipt, canPrint: payments.length > 0, payments,
      contract: { number: project.contractNumber, createdAt: timestamp, template: 'residential', branch: 'Karkh',
        client: { name: 'Saved signed client', mobile: '07700000173', client_type: 'individual' },
        project: { name: 'Saved signed project', number: project.project_number, address: 'Baghdad', branch: 'Karkh' },
        quotation: { lines: [], total: 1000000, currency: 'IQD', createdAt: timestamp, preparedBy: 'Saved sales employee' },
        terms: [{ title: 'payment terms', text: 'Saved signed terms.' }] },
    };
  }
  await context.addInitScript(value => { localStorage.setItem('alumex_locale', value); Reflect.deleteProperty(Navigator.prototype, 'serviceWorker'); }, locale);
  page.on('pageerror', error => errors.push(error.message));
  await context.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== 'http://localhost:3003') { unexpected.push(`${request.method()} ${url.hostname}`); return route.abort('blockedbyclient'); }
    if (url.pathname === '/finance') return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}" data-role="Finance Manager"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${styles}<title>Actual contract value fixture</title></head><body><div id="root"></div><script src="/qa/finance.bundle.js"></script></body></html>` });
    if (url.pathname === '/qa/finance.bundle.js') return route.fulfill({ contentType: 'application/javascript', body: bundle });
    if (url.pathname === '/api/auth/session') return route.fulfill({ json: { actor } });
    if (url.pathname === '/api/notifications') return route.fulfill({ json: { userId: actorId, role: actor.role, notifications: [], unreadCount: 0 } });
    if (['/api/finance/exceptions', '/api/contract-sales'].includes(url.pathname) && request.method() === 'HEAD') return route.fulfill({ status: 403 });
    if (url.pathname === '/api/finance' && request.method() === 'GET') return route.fulfill({ json: url.searchParams.has('projectId') ? detail() : queue });
    if (url.pathname === '/api/finance/contract-value' && request.method() === 'POST') {
      const body = request.postDataJSON() as Record<string, unknown>;
      writes.push({ path: url.pathname, body });
      assert.equal(body.projectId, projectId); assert.equal(body.confirmed, true); assert.equal(body.revision, project.revision);
      assert.match(String(body.valueId), /^[0-9a-f-]{36}$/i); assert.ok(Number(body.amount) > 0);
      if (rejectValueOnce) { rejectValueOnce = false; return route.fulfill({ status: 409, json: { error: 'The contract or payment receipt changed. Refresh Finance before continuing.' } }); }
      const value: FinanceContractValue = {
        id: String(body.valueId), projectId, amount: Number(body.amount), previousAmount: project.actualContractValue?.amount ?? null,
        currency: 'IQD', contractNumber: project.contractNumber, recordedBy: actorId, recordedByName: actor.name,
        recordedAt: timestamp, note: typeof body.note === 'string' ? body.note : null, revision: project.revision,
      };
      values.unshift(value); project.actualContractValue = value; project.revision++;
      project.balance!.actualTotal = value.amount;
      project.balance!.remainingAmount = value.amount - project.balance!.totalPaid;
      return route.fulfill({ json: { ok: true, value } });
    }
    if (['/api/finance', '/api/finance/payments'].includes(url.pathname) && request.method() === 'POST') {
      const body = request.postDataJSON() as Record<string, unknown>;
      writes.push({ path: url.pathname, body });
      assert.ok(project.actualContractValue, 'Payment entry requires a saved actual contract value.');
      assert.equal(body.projectId, projectId); assert.equal(body.revision, project.revision); assert.equal(body.confirmed, true);
      const firstPayment = !project.receipt;
      const payment: FinancePayment = { id: firstPayment ? 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' : String(body.paymentId),
        projectId, amount: Number(body.amount), currency: 'IQD', contractNumber: project.contractNumber, confirmedBy: actorId,
        confirmedByName: actor.name, confirmedAt: timestamp, revision: project.revision, note: null, firstPayment };
      payments.push(payment); project.balance!.totalPaid += payment.amount;
      project.balance!.remainingAmount = project.actualContractValue.amount - project.balance!.totalPaid;
      project.status = 'received'; project.acceptedAt = timestamp;
      if (firstPayment) { project.receipt = payment; project.revision++; }
      return route.fulfill({ json: firstPayment ? { ok: true, receipt: payment } : { ok: true, payment } });
    }
    if (url.pathname.startsWith('/api/') || request.method() !== 'GET') { unexpected.push(`${request.method()} ${url.pathname}`); return route.abort('blockedbyclient'); }
    return route.continue();
  });
  await page.goto('/finance');
  await page.getByRole('button', { name: term('Review contract & payment'), exact: true }).click();
  return { term, project, values, payments, writes, errors, unexpected };
}

for (const locale of ['en', 'ar'] as const) test(`${locale}: saves the full actual contract value before first and subsequent payments`, async ({ page, context }, testInfo) => {
  const state = await mount(page, context, locale);
  const review = page.getByRole('region', { name: state.term('Finance contract review'), exact: true });
  const valueSection = review.getByRole('region', { name: state.term('Actual contract value'), exact: true });
  const actualInput = () => valueSection.getByRole('textbox', { name: new RegExp(state.term('Total actual contract value')) });
  const saveButton = () => valueSection.getByRole('button', { name: state.term('Save actual contract value'), exact: true });
  const confirmValue = () => valueSection.getByRole('checkbox', { name: state.term('I confirm that this is the full actual contract value, including all additions.'), exact: true });
  await expect(actualInput()).toHaveValue('1000000');
  await expect(saveButton()).toBeDisabled();
  await expect(review.getByRole('textbox', { name: new RegExp(state.term('First payment amount')) })).toHaveCount(0);
  await actualInput().fill('1400000');
  await valueSection.getByRole('textbox', { name: new RegExp(state.term('Contract value note')) }).fill('Two added openings');
  await confirmValue().check(); await saveButton().click();
  const firstPayment = review.getByRole('textbox', { name: new RegExp(state.term('First payment amount')) });
  await expect(firstPayment).toBeVisible();
  expect(state.project.contractTotal).toBe(1000000);
  expect(state.project.balance?.remainingAmount).toBe(1400000);
  if (locale === 'en' && testInfo.project.name === 'desktop-chromium' || locale === 'ar' && testInfo.project.name === 'mobile-chromium') {
    const screenshots = resolve('artifacts/finance-actual-contract-value');
    mkdirSync(screenshots, { recursive: true });
    await review.screenshot({ path: resolve(screenshots, `saved-value-${locale}-${testInfo.project.name}.png`) });
  }
  await firstPayment.fill('700000');
  await review.getByRole('checkbox', { name: state.term('I confirm that the first payment entered above has actually been received.'), exact: true }).check();
  await review.getByRole('button', { name: state.term('Confirm payment & send to Operations'), exact: true }).click();
  await expect(review.getByRole('heading', { name: state.term('First payment confirmed'), exact: true })).toBeVisible();
  await valueSection.getByRole('button', { name: state.term('Update actual contract value'), exact: true }).click();
  await expect(review.getByRole('button', { name: state.term('Record payment'), exact: true })).toHaveCount(0);
  await actualInput().fill('1800000');
  await confirmValue().check(); await saveButton().click();
  const additional = review.getByRole('region', { name: state.term('Record another payment'), exact: true });
  await expect(additional).toBeVisible();
  expect(state.project.balance?.remainingAmount).toBe(1100000);
  await additional.getByRole('textbox', { name: new RegExp(state.term('Amount received')) }).fill('1100000');
  await additional.getByRole('checkbox').check();
  await additional.getByRole('button', { name: state.term('Record payment'), exact: true }).click();
  await expect(review.getByRole('region', { name: state.term('Payment history'), exact: true }).getByRole('listitem')).toHaveCount(2);
  expect(state.project.balance?.remainingAmount).toBe(0);
  expect(state.writes.map(write => write.path)).toEqual(['/api/finance/contract-value', '/api/finance', '/api/finance/contract-value', '/api/finance/payments']);
  expect(state.values[0].previousAmount).toBe(1400000);
  await valueSection.getByText(state.term('Contract value history'), { exact: true }).click();
  await expect(valueSection.getByRole('listitem')).toHaveCount(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});

test('invalid or rejected actual contract value keeps payment entry locked and preserves the draft', async ({ page, context }) => {
  const state = await mount(page, context, 'en', true);
  const valueSection = page.getByRole('region', { name: 'Actual contract value', exact: true });
  const input = valueSection.getByRole('textbox', { name: /Total actual contract value/ });
  const checkbox = valueSection.getByRole('checkbox');
  const submit = valueSection.getByRole('button', { name: 'Save actual contract value', exact: true });
  await input.fill('0'); await checkbox.check(); await submit.click();
  await expect(valueSection.getByRole('alert')).toHaveText('Enter an actual contract value greater than zero with no more than two decimal places.');
  expect(state.writes).toHaveLength(0);
  await input.fill('1200000.50'); await checkbox.check(); await submit.click();
  await expect(valueSection.getByRole('alert')).toHaveText('The contract or payment receipt changed. Refresh Finance before continuing.');
  await expect(input).toHaveValue('1200000.50');
  await expect(page.getByRole('textbox', { name: /First payment amount/ })).toHaveCount(0);
  await submit.click();
  await expect(page.getByRole('textbox', { name: /First payment amount/ })).toBeVisible();
  expect(state.writes[0].body.valueId).toBe(state.writes[1].body.valueId);
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});
