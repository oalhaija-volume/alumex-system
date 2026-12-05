import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import type { FinanceExceptionRequest, FinanceProjectData, FinanceProjectSummary, FinanceReceipt } from '../../src/lib/finance/types';

// No Browser connector is available. Render the real Finance, Exceptions and
// navigation components with isolated API fixtures; no live customer writes.
const projectId = '11111111-1111-4111-8111-111111111171';
const requestId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const accountantId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const approverId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const timestamp = '2026-12-05T09:00:00Z';
const output = resolve(`.next/cache/qa-finance-exception-approvals-${process.pid}`);
const localHeadless = resolve('.next/cache/qa-client-name/chrome-headless-shell-mac-arm64/chrome-headless-shell');
test.use({ serviceWorkers: 'block', video: 'off', launchOptions: { executablePath: existsSync(localHeadless) ? localHeadless : undefined } });
let bundle = '', styles = '';

test.beforeAll(async ({ request }) => {
  mkdirSync(output, { recursive: true });
  const entry = resolve(output, 'entry.tsx'), loader = resolve(output, 'typescript-loader.cjs');
  const cssLoader = resolve(output, 'css-loader.cjs'), navigation = resolve(output, 'navigation.tsx'), link = resolve(output, 'link.tsx');
  writeFileSync(entry, `import React from'react';import{createRoot}from'react-dom/client';import{I18nProvider}from'@/components/i18n/I18nProvider';import{RegistrationShell}from'@/components/intake/RegistrationShell';import{FinanceWorkspace}from'@/components/workflow/FinanceWorkspace';import{ExceptionsWorkspace}from'@/components/workflow/ExceptionsWorkspace';const exception=window.location.pathname==='/exceptions';createRoot(document.getElementById('root')!).render(<I18nProvider><RegistrationShell role={exception?'CFO':'Accountant'} userName={exception?'Selected CFO':'Branch Accountant'}>{exception?<ExceptionsWorkspace/>:<FinanceWorkspace/>}</RegistrationShell></I18nProvider>);`);
  writeFileSync(navigation, `export const usePathname=()=>window.location.pathname;export const useRouter=()=>({push:(path:string)=>window.location.assign(path),replace:(path:string)=>window.location.replace(path),refresh:()=>{}});export const useSearchParams=()=>new URLSearchParams(window.location.search);`);
  writeFileSync(link, `import React from'react';export default function Link({prefetch,href,...props}:{prefetch?:boolean;href:string;[key:string]:unknown}){return <a {...props} href={href}/>;}`);
  writeFileSync(loader, `const ts=require('typescript');module.exports=function(source){return ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;};`);
  writeFileSync(cssLoader, `const postcss=require('postcss');const local=require('next/dist/compiled/postcss-modules-local-by-default');const scope=require('next/dist/compiled/postcss-modules-scope');module.exports=function(source){const done=this.async();postcss([local(),scope({generateScopedName:name=>'qa_exception_'+name})]).process(source,{from:this.resourcePath}).then(result=>{const names={};result.root.walkRules(':export',rule=>{rule.walkDecls(decl=>{names[decl.prop]=decl.value;});rule.remove();});done(null,'const style=document.createElement("style");style.textContent='+JSON.stringify(result.root.toString())+';document.head.appendChild(style);export default '+JSON.stringify(names)+';');},done);};`);
  const require = createRequire(resolve('package.json')), { webpack } = require('next/dist/compiled/webpack/webpack');
  type Stats = { hasErrors(): boolean; toString(options: { all: boolean; errors: boolean }): string };
  await new Promise<void>((accept, reject) => webpack({ mode: 'production', target: 'web', context: process.cwd(), devtool: false,
    entry, output: { path: output, filename: 'exceptions.bundle.js' },
    resolve: { extensions: ['.tsx', '.ts', '.js', '.json'], alias: { '@': resolve('src'), 'next/navigation$': navigation, 'next/link$': link } },
    module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: [loader] }, { test: /\.module\.css$/, use: [cssLoader] }] },
    plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'production' }) }), new webpack.optimize.LimitChunkCountPlugin({ maxChunks: 1 })],
    optimization: { minimize: false }, performance: { hints: false },
  }, (error: Error | null, stats: Stats) => error ? reject(error) : stats.hasErrors() ? reject(new Error(stats.toString({ all: false, errors: true }))) : accept()));
  bundle = readFileSync(resolve(output, 'exceptions.bundle.js'), 'utf8');
  const login = await request.get('/login'); expect(login.status()).toBe(200);
  styles = [...(await login.text()).matchAll(/<link[^>]*rel="stylesheet"[^>]*>/g)].map(match => match[0]).join('');
});

function initialProject(): FinanceProjectSummary {
  return { id: projectId, project_number: 'PRJ-APPROVAL-0171', project_name: 'Payment approval fixture', branch: 'Rasafa',
    clientName: 'Approval client', contractNumber: 'CT-APPROVAL-0171', contractTotal: 9000000, currency: 'IQD', revision: 8,
    signedAt: timestamp, acceptedAt: null, status: 'awaiting_payment', receipt: null, exception: null, exceptionRequest: null };
}

async function mount(page: Page, context: BrowserContext, locale: 'en' | 'ar', options: { rejectFirstDecision?: boolean; foreignRecipient?: boolean; initialPending?: boolean } = {}) {
  const messages = JSON.parse(readFileSync(resolve(`messages/${locale}.json`), 'utf8'));
  const term = (value: string) => messages.terms[value] ?? value;
  const project = initialProject(), errors: string[] = [], unexpected: string[] = [], submissions: Record<string, unknown>[] = [], decisions: Record<string, unknown>[] = [];
  let request: FinanceExceptionRequest | null = null, operations = false, rejectFirst = !!options.rejectFirstDecision;
  function pending(amount = 100000.5, note: string | null = 'Payment due next week.'): FinanceExceptionRequest {
    return { id: requestId, projectId, projectNumber: project.project_number, projectName: project.project_name,
      clientName: project.clientName, branch: project.branch, contractNumber: project.contractNumber,
      contractTotal: project.contractTotal!, amount, currency: 'IQD', authorizedBy: options.foreignRecipient ? 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' : approverId,
      authorizedByName: 'Selected CFO', authorizedByRole: 'CFO', recordedBy: accountantId, recordedByName: 'Branch Accountant',
      recordedAt: timestamp, note, revision: 8, status: 'pending', decidedBy: null, decidedAt: null, decisionNote: null };
  }
  if (options.initialPending) { request = pending(); project.exceptionRequest = request; project.status = 'exception_pending'; }
  function actor(path = page.url()) { return new URL(path).pathname === '/exceptions' ? { id: approverId, role: 'CFO', name: 'Selected CFO' } : { id: accountantId, role: 'Accountant', name: 'Branch Accountant', branch: 'Rasafa' }; }
  function detail(): FinanceProjectData {
    return { actor: { id: accountantId, role: 'Accountant', name: 'Branch Accountant', branch: 'Rasafa' }, project,
      receipt: project.receipt, exception: project.exception, exceptionRequest: request,
      approvers: request?.status === 'pending' ? [] : [{ id: approverId, name: 'Selected CFO', role: 'CFO' }],
      signedEvidence: { method: 'hard_copy', signer: 'Client' }, signedCopyAvailable: false,
      canConfirm: !operations && request?.status !== 'pending', contract: { number: project.contractNumber, createdAt: timestamp,
        branch: 'Rasafa', template: 'residential', client: { name: 'Approval client', mobile: '07700000171', client_type: 'individual' },
        project: { name: project.project_name, number: project.project_number, address: 'Baghdad', branch: 'Rasafa' },
        quotation: { lines: [], total: project.contractTotal!, currency: 'IQD', createdAt: timestamp, preparedBy: 'Indoor fixture' }, terms: [] } };
  }
  await context.addInitScript(value => { localStorage.setItem('alumex_locale', value); Reflect.deleteProperty(Navigator.prototype, 'serviceWorker'); }, locale);
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error' && !/status of (409|403)/.test(message.text())) errors.push(message.text()); });
  await context.route('**/*', async route => {
    const incoming = route.request(), url = new URL(incoming.url());
    if (url.origin !== 'http://localhost:3003') { unexpected.push(`${incoming.method()} ${url.hostname}`); return route.abort('blockedbyclient'); }
    if (['/finance', '/exceptions'].includes(url.pathname)) {
      const role = url.pathname === '/exceptions' ? 'CFO' : 'Accountant';
      return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${styles}<title>${role} fixture</title></head><body><div id="root"></div><script src="/qa/exceptions.bundle.js"></script></body></html>` });
    }
    if (url.pathname === '/qa/exceptions.bundle.js') return route.fulfill({ contentType: 'application/javascript', body: bundle });
    if (url.pathname === '/api/auth/session') return route.fulfill({ json: { actor: actor() } });
    if (url.pathname === '/api/notifications') return route.fulfill({ json: { userId: actor().id, role: actor().role, notifications: [], unreadCount: 0 } });
    if (url.pathname === '/api/contract-sales' && incoming.method() === 'HEAD') return route.fulfill({ status: actor().role === 'CFO' ? 204 : 403 });
    if (url.pathname === '/api/finance/exceptions') {
      if (incoming.method() === 'HEAD') return route.fulfill({ status: actor().role === 'CFO' ? 204 : 403 });
      if (incoming.method() === 'GET') return route.fulfill({ json: { actor: actor(), requests: request ? [request] : [] } });
      assert.equal(incoming.method(), 'POST'); const body = incoming.postDataJSON() as Record<string, unknown>; decisions.push(body);
      assert.equal(body.requestId, requestId); assert.equal(actor().id, approverId); assert.equal(request?.status, 'pending');
      if (rejectFirst) { rejectFirst = false; return route.fulfill({ status: 409, json: { error: 'The exception changed. Refresh Exceptions before deciding.' } }); }
      request = { ...request!, status: body.action === 'approve' ? 'approved' : 'rejected', decidedBy: approverId,
        decidedAt: '2026-12-05T10:00:00Z', decisionNote: body.note === null ? null : String(body.note) };
      project.exceptionRequest = request;
      if (body.action === 'approve') {
        operations = true; project.revision++; project.acceptedAt = request.decidedAt;
        const receipt: FinanceReceipt | null = request.amount > 0 ? { projectId, amount: request.amount, currency: request.currency,
          confirmedAt: request.decidedAt!, confirmedBy: accountantId, confirmedByName: 'Branch Accountant', contractNumber: request.contractNumber, revision: request.revision } : null;
        project.receipt = receipt; project.status = receipt ? 'received' : 'payment_deferred';
        project.exception = { projectId, authorizedBy: request.authorizedBy, authorizedByName: request.authorizedByName,
          authorizedByRole: request.authorizedByRole, recordedBy: accountantId, recordedByName: 'Branch Accountant', recordedAt: request.decidedAt!,
          note: request.note, contractNumber: request.contractNumber, revision: request.revision };
      } else project.status = 'awaiting_payment';
      return route.fulfill({ json: { ok: true, request } });
    }
    if (url.pathname === '/api/finance') {
      if (incoming.method() === 'GET') return route.fulfill({ json: url.searchParams.has('projectId') ? detail() : { actor: actor(), projects: [project], canConfirm: true } });
      assert.equal(incoming.method(), 'POST'); const body = incoming.postDataJSON() as Record<string, unknown>; submissions.push(body);
      assert.equal(body.projectId, projectId); assert.equal(body.revision, 8); assert.equal(body.exception, true);
      assert.equal(body.authorizedBy, approverId); assert.equal(body.confirmed, true); assert.notEqual(request?.status, 'pending');
      request = pending(Number(body.amount ?? 0), body.note === null ? null : String(body.note));
      project.exceptionRequest = request; project.status = 'exception_pending';
      assert.equal(project.acceptedAt, null); assert.equal(operations, false); assert.equal(project.receipt, null);
      return route.fulfill({ json: { ok: true, request } });
    }
    if (url.pathname.startsWith('/api/') || incoming.method() !== 'GET') { unexpected.push(`${incoming.method()} ${url.pathname}`); return route.abort('blockedbyclient'); }
    return route.continue();
  });
  return { term, project, errors, unexpected, submissions, decisions, request: () => request, operations: () => operations };
}

for (const locale of ['en', 'ar'] as const) test(`${locale}: an accountant submits a pending exception and only the selected approver sends it to Operations`, async ({ page, context }, testInfo) => {
  const state = await mount(page, context, locale);
  await page.goto('/finance');
  await page.getByRole('button', { name: state.term('Review contract & payment'), exact: true }).click();
  await page.getByRole('checkbox', { name: state.term('Exception'), exact: true }).check();
  await page.getByRole('textbox', { name: new RegExp(state.term('First payment amount')) }).fill('100000.50');
  await page.getByRole('combobox', { name: new RegExp(state.term('Exception from')) }).selectOption(approverId);
  await page.getByRole('textbox', { name: new RegExp(state.term('Exception note')) }).fill('Payment due next week.');
  await page.getByRole('checkbox', { name: state.term('I confirm the amount actually received and want to request approval from the selected person.'), exact: true }).check();
  await page.getByRole('button', { name: state.term('Submit exception for approval'), exact: true }).click();
  const hold = page.getByRole('region', { name: state.term('Exception awaiting approval'), exact: true });
  await expect(hold).toBeVisible(); await expect(hold).toContainText('Selected CFO');
  await expect(hold).toContainText(state.term('This project stays in Finance until the selected person approves the exception.'));
  await expect(page.getByRole('button', { name: state.term('Confirm payment & send to Operations'), exact: true })).toHaveCount(0);
  expect(state.project.acceptedAt).toBeNull(); expect(state.project.receipt).toBeNull(); expect(state.operations()).toBe(false); expect(state.project.revision).toBe(8);
  await page.reload();
  await page.getByRole('combobox', { name: state.term('Payment status'), exact: true }).selectOption('exception_pending');
  await page.getByRole('button', { name: state.term('Review contract & payment'), exact: true }).click();
  await expect(hold).toBeVisible(); expect(state.submissions).toHaveLength(1);
  await page.screenshot({ path: testInfo.outputPath(`${locale}-pending-finance.png`), fullPage: true });

  await page.goto('/exceptions');
  await expect(page.getByRole('heading', { name: state.term('Exceptions'), exact: true })).toBeVisible();
  await page.getByRole('button', { name: state.term('Review exception'), exact: true }).click();
  const review = page.getByRole('region', { name: state.term('Exception review'), exact: true });
  await expect(review).toContainText('Payment due next week.'); await expect(review).toContainText('Branch Accountant');
  await review.getByRole('button', { name: state.term('Approve exception'), exact: true }).click();
  const approve = review.getByRole('button', { name: state.term('Approve & send to Operations'), exact: true });
  await expect(approve).toBeDisabled(); expect(state.operations()).toBe(false);
  await review.getByRole('textbox', { name: new RegExp(state.term('Decision note')) }).fill('Approved after review.');
  await review.getByRole('checkbox', { name: state.term('I have reviewed this exception and confirm my decision.'), exact: true }).check();
  await approve.click();
  await expect(review.getByRole('heading', { name: state.term('Exception approved'), exact: true })).toBeVisible();
  await expect(review.getByRole('button', { name: state.term('Approve exception'), exact: true })).toHaveCount(0);
  expect(state.decisions).toEqual([{ requestId, action: 'approve', note: 'Approved after review.' }]);
  expect(state.operations()).toBe(true); expect(state.project.receipt?.amount).toBe(100000.5); expect(state.project.acceptedAt).not.toBeNull();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath(`${locale}-exception-approved.png`), fullPage: true });
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: a failed decision preserves the pending request and rejection keeps the project in Finance`, async ({ page, context }) => {
  const state = await mount(page, context, locale, { initialPending: true, rejectFirstDecision: true });
  await page.goto('/exceptions'); await page.getByRole('button', { name: state.term('Review exception'), exact: true }).click();
  const review = page.getByRole('region', { name: state.term('Exception review'), exact: true });
  await review.getByRole('button', { name: state.term('Reject exception'), exact: true }).click();
  const note = review.getByRole('textbox', { name: new RegExp(state.term('Decision note')) }); await note.fill('Collect the agreed first payment.');
  await review.getByRole('checkbox', { name: state.term('I have reviewed this exception and confirm my decision.'), exact: true }).check();
  await review.getByRole('button', { name: state.term('Confirm rejection'), exact: true }).click();
  await expect(review.getByRole('alert')).toBeVisible(); await expect(note).toHaveValue('Collect the agreed first payment.');
  expect(state.request()?.status).toBe('pending'); expect(state.operations()).toBe(false); expect(state.project.acceptedAt).toBeNull();
  await review.getByRole('button', { name: state.term('Confirm rejection'), exact: true }).click();
  await expect(review.getByRole('heading', { name: state.term('Exception rejected'), exact: true })).toBeVisible();
  expect(state.request()?.status).toBe('rejected'); expect(state.operations()).toBe(false); expect(state.project.receipt).toBeNull();
  await page.goto('/finance'); await page.getByRole('button', { name: state.term('Review contract & payment'), exact: true }).click();
  await expect(page.getByRole('region', { name: state.term('Rejected payment exception'), exact: true })).toContainText('Collect the agreed first payment.');
  await expect(page.getByRole('checkbox', { name: state.term('Exception'), exact: true })).toBeVisible();
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: the Exceptions UI does not offer decisions for a request assigned to another person`, async ({ page, context }) => {
  const state = await mount(page, context, locale, { initialPending: true, foreignRecipient: true });
  await page.goto('/exceptions'); await page.getByRole('button', { name: state.term('Review exception'), exact: true }).click();
  const review = page.getByRole('region', { name: state.term('Exception review'), exact: true });
  await expect(review).toBeVisible(); await expect(review.getByRole('button', { name: state.term('Approve exception'), exact: true })).toHaveCount(0);
  await expect(review.getByRole('button', { name: state.term('Reject exception'), exact: true })).toHaveCount(0);
  expect(state.decisions).toEqual([]); expect(state.operations()).toBe(false); expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});
