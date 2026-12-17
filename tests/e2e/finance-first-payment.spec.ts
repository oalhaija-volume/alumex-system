import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import type { AppRole } from '../../src/lib/auth/roles';
import type { FinanceExceptionApprover, FinancePaymentException, FinancePayment, FinanceProjectData, FinanceProjectSummary, FinanceQueueData, FinanceReceipt, FinanceFinalPaymentConfirmation } from '../../src/lib/finance/types';

// No Browser connector is available. Render the real Finance page and shell in
// a local fixture; every write updates only the fixture and external requests
// are blocked. No production data, accounts or authentication are involved.
const projectId = '11111111-1111-4111-8111-111111111151';
const legacyId = '22222222-2222-4222-8222-222222222252';
const actorId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const timestamp = '2026-12-03T09:00:00Z';
const exceptionApprovers: FinanceExceptionApprover[] = [
  { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', name: 'Fixture Sales Director', role: 'Sales Director' },
  { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2', name: 'Fixture CFO', role: 'CFO' },
  { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3', name: 'Fixture Company Owner', role: 'Company Owner' },
];
const output = resolve(`.next/cache/qa-finance-first-payment-${process.pid}`);
const localHeadless = resolve('.next/cache/qa-client-name/chrome-headless-shell-mac-arm64/chrome-headless-shell');
test.use({ serviceWorkers: 'block', video: 'off', launchOptions: { executablePath: existsSync(localHeadless) ? localHeadless : undefined } });
let bundle = '', styles = '';

function project(overrides: Partial<FinanceProjectSummary> = {}): FinanceProjectSummary {
  const summary: FinanceProjectSummary = { id: projectId, project_number: 'PRJ-FINANCE-0151', project_name: 'Finance payment fixture', branch: 'Karkh',
    clientName: 'Finance client', contractNumber: 'CT-FINANCE-0151', contractTotal: 9_000_000, currency: 'IQD', revision: 8,
    signedAt: timestamp, acceptedAt: null, status: 'awaiting_payment', receipt: null, exception: null,
    balance: { originalTotal: 9000000, addedCost: 0, pendingAddedCost: 0, totalPaid: 0, remainingAmount: 9000000, installmentCount: 2 }, ...overrides };
  summary.actualContractValue = { id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', projectId: summary.id,
    amount: summary.contractTotal!, previousAmount: null, currency: summary.currency!, contractNumber: summary.contractNumber,
    recordedBy: actorId, recordedByName: 'Fixture Finance employee', recordedAt: timestamp, note: null, revision: summary.revision - 1 };
  return summary;
}

function detail(summary: FinanceProjectSummary, role: AppRole, approvers: FinanceExceptionApprover[], payments: FinancePayment[] = []): FinanceProjectData {
  return { actor: { id: actorId, role, name: 'Fixture Finance employee' }, project: summary, receipt: summary.receipt,
    exception: summary.exception, exceptionRequest: summary.exceptionRequest ?? null, finalReview: summary.finalReview ?? null, finalConfirmation: summary.finalConfirmation ?? null,
    canConfirmFinalPayment: !!summary.finalReview && !summary.finalConfirmation && summary.status === 'awaiting_final_payment' && (summary.balance?.remainingAmount ?? Infinity) <= 0 && summary.balance?.pendingAddedCost === 0, approvers,
    signedEvidence: { method: 'digital', signer: 'Saved client signer' }, signedCopyAvailable: false, canConfirm: summary.status === 'awaiting_payment',
    payments, canPrint: payments.length > 0, canRecordPayment: ['received', 'payment_deferred', 'awaiting_final_payment', 'final_payment_confirmed'].includes(summary.status),
    canEditPayments: payments.length > 0 && ['received', 'payment_deferred', 'awaiting_final_payment', 'final_payment_confirmed'].includes(summary.status),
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

async function mount(page: Page, context: BrowserContext, locale: 'en' | 'ar', options: { role?: AppRole; reject?: boolean; rejectEdit?: boolean; empty?: boolean; failRefresh?: boolean; approvers?: FinanceExceptionApprover[]; returned?: 'partial' | 'fully_paid' | 'overpaid' | 'deferred' | 'pending_cost'; contractTotal?: number; rejectFinal?: boolean; mixFirst?: boolean } = {}) {
  const role = options.role ?? 'Finance Manager';
  const messages = JSON.parse(readFileSync(resolve(`messages/${locale}.json`), 'utf8'));
  const term = (value: string) => messages.terms[value] ?? value;
  const approvers = options.approvers ?? exceptionApprovers;
  const pending = project(options.contractTotal === undefined ? {} : { contractTotal: options.contractTotal, balance: { originalTotal: options.contractTotal, addedCost: 0, pendingAddedCost: 0, totalPaid: 0, remainingAmount: options.contractTotal, installmentCount: 2 } }), legacy = project({ id: legacyId, project_number: 'PRJ-LEGACY-0252', project_name: 'Legacy Operations fixture',
    branch: 'Najaf', contractNumber: 'CT-LEGACY-0252', acceptedAt: timestamp, status: 'already_in_operations' });
  const queue: FinanceQueueData = { actor: { id: actorId, role, name: 'Fixture Finance employee' }, projects: options.empty ? [] : [pending, legacy], canConfirm: true };
  const errors: string[] = [], unexpected: string[] = [], actions: Record<string, unknown>[] = [];
  const reads: string[] = [];
  const payments: FinancePayment[] = [];
  const finalConfirmations: FinanceFinalPaymentConfirmation[] = [];
  if (options.returned) {
    const paid = options.returned === 'deferred' ? 0 : options.returned === 'partial' ? 2500000 : options.returned === 'overpaid' ? 12000000 : 9000000;
    pending.revision = 10; pending.status = 'awaiting_final_payment'; pending.acceptedAt = '2026-12-03T10:00:00Z';
    pending.finalReview = { projectId, contractNumber: pending.contractNumber, completedBy: exceptionApprovers[0].id,
      completedByName: 'Fixture Operations Manager', completedAt: '2026-12-16T10:00:00Z', revision: 9 };
    pending.finalConfirmation = null;
    pending.balance!.totalPaid = paid; pending.balance!.remainingAmount = 9000000 - paid;
    pending.balance!.pendingAddedCost = options.returned === 'pending_cost' ? 1000000 : 0;
    if (paid > 0) {
      pending.receipt = { projectId, amount: paid, currency: 'IQD', confirmedAt: '2026-12-03T10:00:00Z', confirmedBy: actorId,
        confirmedByName: 'Fixture Finance employee', contractNumber: pending.contractNumber, revision: 8 };
      payments.push({ ...pending.receipt, id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', note: null, firstPayment: true });
    } else pending.exception = { projectId, contractNumber: pending.contractNumber, authorizedBy: exceptionApprovers[1].id,
      authorizedByName: 'Fixture CFO', authorizedByRole: 'CFO', recordedBy: actorId, recordedByName: 'Fixture Finance employee',
      recordedAt: pending.acceptedAt, revision: 8, note: 'Authorized deferred first payment.' };
    if (options.mixFirst) queue.projects.push(project({ id: '44444444-4444-4444-8444-444444444454', project_name: 'Another first payment fixture',
      project_number: 'PRJ-FIRST-0454', contractNumber: 'CT-FIRST-0454' }));
  }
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
    if (url.pathname === '/api/auth/session' && request.method() === 'GET') return route.fulfill({ json: { actor: queue.actor } });
    if (url.pathname === '/api/finance/exceptions' && request.method() === 'HEAD') return route.fulfill({ status: role === 'CFO' ? 204 : 403 });
    if (url.pathname === '/api/notifications') return route.fulfill({ json: { userId: actorId, role, notifications: [], unreadCount: 0 } });
    if (url.pathname === '/api/contract-sales' && request.method() === 'HEAD') return route.fulfill({ status: role === 'CFO' ? 204 : 403 });
    if (url.pathname === '/api/finance/final-payment' && request.method() === 'POST') {
      const body = request.postDataJSON() as Record<string, unknown>; actions.push(body);
      assert.deepEqual(Object.keys(body).sort(), ['confirmed', 'projectId', 'revision']);
      assert.equal(body.projectId, projectId); assert.equal(body.revision, pending.revision); assert.equal(body.confirmed, true);
      assert.ok(pending.finalReview && !pending.finalConfirmation); assert.ok(pending.balance!.remainingAmount! <= 0); assert.equal(pending.balance!.pendingAddedCost, 0);
      if (options.rejectFinal) return route.fulfill({ status: 409, json: { error: 'The project changed. Refresh Finance before confirming final payment.' } });
      const confirmation: FinanceFinalPaymentConfirmation = { projectId, contractNumber: pending.contractNumber, confirmedBy: actorId,
        confirmedByName: 'Fixture Finance employee', confirmedAt: '2026-12-16T11:00:00Z', revision: pending.revision,
        contractTotal: pending.contractTotal!, totalPaid: pending.balance!.totalPaid, currency: pending.currency! };
      pending.finalConfirmation = confirmation; pending.status = 'final_payment_confirmed'; pending.revision += 1;
      finalConfirmations.push(confirmation);
      return route.fulfill({ json: { ok: true, finalConfirmation: confirmation } });
    }
    if (url.pathname === '/api/finance/payments' && request.method() === 'PATCH') {
      const body = request.postDataJSON() as Record<string, unknown>; actions.push(body);
      assert.deepEqual(Object.keys(body).sort(), ['amount', 'confirmed', 'editId', 'editRevision', 'note', 'paymentId', 'projectId', 'revision']);
      assert.equal(body.projectId, projectId); assert.equal(body.confirmed, true); assert.equal(body.revision, pending.revision);
      assert.match(String(body.editId), /^[0-9a-f-]{36}$/i);
      const payment = payments.find(row => row.id === body.paymentId);
      assert.ok(payment); assert.equal(body.editRevision, payment.editRevision ?? 0);
      assert.ok(Number(body.amount) > 0);
      if (options.rejectEdit) return route.fulfill({ status: 409, json: { error: 'The payment changed. Refresh Finance before editing it.' } });
      const previousAmount = payment.amount, previousNote = payment.note;
      const previousRevision = pending.revision;
      payment.amount = Number(body.amount); payment.note = body.note === null ? null : String(body.note);
      payment.editRevision = (payment.editRevision ?? 0) + 1;
      payment.editedAt = '2026-12-17T10:00:00Z'; payment.editedByName = 'Fixture Finance employee';
      pending.balance!.totalPaid = Math.round(payments.reduce((sum, row) => sum + row.amount, 0) * 100) / 100;
      pending.balance!.remainingAmount = Math.round((pending.contractTotal! - pending.balance!.totalPaid) * 100) / 100;
      const reopened = !!pending.finalConfirmation && pending.balance!.remainingAmount! > 0;
      if (reopened) { pending.finalConfirmation = null; pending.status = 'awaiting_final_payment'; }
      payment.edits ??= [];
      payment.edits.push({ id: String(body.editId), previousAmount, amount: payment.amount, previousNote, note: payment.note,
        editedByName: payment.editedByName, editedAt: payment.editedAt, finalPaymentReopened: reopened });
      if (payment.firstPayment && pending.receipt) pending.receipt.amount = payment.amount;
      pending.revision = previousRevision + 1;
      return route.fulfill({ json: { ok: true, payment } });
    }
    if (url.pathname === '/api/finance/payments' && request.method() === 'POST') {
      const body = request.postDataJSON() as Record<string, unknown>; actions.push(body);
      assert.equal(body.projectId, projectId); assert.equal(body.confirmed, true); assert.equal(body.revision, pending.revision);
      assert.ok(Number(body.amount) > 0);
      const payment: FinancePayment = { projectId, id: String(body.paymentId), amount: Number(body.amount), currency: 'IQD', confirmedAt: timestamp,
        confirmedBy: actorId, confirmedByName: 'Fixture Finance employee', contractNumber: pending.contractNumber, revision: pending.revision, note: typeof body.note === 'string' ? body.note : null, firstPayment: false };
      payments.push(payment); pending.balance!.totalPaid += payment.amount; pending.balance!.remainingAmount! -= payment.amount;
      return route.fulfill({ json: { ok: true, payment } });
    }
    if (url.pathname === '/api/finance') {
      if (request.method() === 'POST') {
        const body = request.postDataJSON() as Record<string, unknown>;
        actions.push(body);
        assert.equal(body.projectId, projectId); assert.equal(body.confirmed, true);
        assert.equal(body.revision, pending.revision);
        if (reject) { reject = false; return route.fulfill({ status: 409, json: { error: 'The project changed. Refresh the records before confirming payment.' } }); }
        assert.equal(pending.receipt, null, 'The UI must not submit a confirmed payment twice.');
        assert.equal(pending.exception, null, 'The UI must not submit a payment exception twice.');
        if (body.exception === true) {
          const authorizer = approvers.find(approver => approver.id === body.authorizedBy);
          assert.ok(authorizer, 'Only the named eligible approvers can authorize an exception.');
          const exception: FinancePaymentException = { projectId,
            authorizedBy: authorizer.id, authorizedByName: authorizer.name, authorizedByRole: authorizer.role, recordedBy: actorId,
            recordedByName: 'Fixture Finance employee', recordedAt: '2026-12-05T10:00:00Z', revision: pending.revision,
            note: body.note === null ? null : String(body.note), contractNumber: pending.contractNumber };
          const amount = Number(body.amount ?? 0);
          assert.ok(amount >= 0);
          assert.equal(pending.acceptedAt, null); assert.equal(pending.exceptionRequest?.status === 'pending', false);
          const receipt: FinanceReceipt | null = amount > 0 ? { projectId, amount, currency: 'IQD', confirmedAt: exception.recordedAt,
            confirmedBy: actorId, confirmedByName: 'Fixture Finance employee', contractNumber: pending.contractNumber, revision: pending.revision } : null;
          pending.status = receipt ? 'received' : 'payment_deferred'; pending.exception = exception; pending.receipt = receipt;
          pending.acceptedAt = exception.recordedAt; pending.revision += 1;
          if (receipt) payments.push({ ...receipt, id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', note: exception.note, firstPayment: true });
          pending.balance!.totalPaid = amount; pending.balance!.remainingAmount = Math.round((pending.contractTotal! - amount) * 100) / 100;
          return route.fulfill({ json: { ok: true, exception, receipt } });
        }
        assert.equal(typeof body.amount, 'string');
        const receipt: FinanceReceipt = { projectId, amount: Number(body.amount), currency: 'IQD', confirmedAt: '2026-12-03T10:00:00Z',
          confirmedBy: actorId, confirmedByName: 'Fixture Finance employee', contractNumber: pending.contractNumber, revision: pending.revision };
        pending.status = 'received'; pending.receipt = receipt; pending.acceptedAt = receipt.confirmedAt; pending.revision += 1;
        payments.push({ ...receipt, id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', note: null, firstPayment: true });
        pending.balance!.totalPaid = receipt.amount; pending.balance!.remainingAmount = Math.round((pending.contractTotal! - receipt.amount) * 100) / 100;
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
      return route.fulfill({ json: detail(record, role, approvers, record.id === projectId ? payments : []) });
    }
    if (url.pathname.startsWith('/api/') || request.method() !== 'GET') { unexpected.push(`${request.method()} ${url.pathname}`); return route.abort('blockedbyclient'); }
    return route.continue();
  });
  await page.goto('/finance');
  await expect(page.getByRole('heading', { name: term('Finance'), exact: true })).toBeVisible();
  return { term, queue, pending, legacy, payments, finalConfirmations, errors, unexpected, actions, reads, rejectedRefresh: () => rejectedRefresh };
}

for (const locale of ['en', 'ar'] as const) test(`${locale}: finance records multiple actual payments and updates the remaining balance`, async ({ page, context }, testInfo) => {
  const state = await mount(page, context, locale);
  await page.getByRole('button', { name: state.term('Review contract & payment'), exact: true }).click();
  await expect(page.getByRole('button', { name: state.term('Print contract'), exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: state.term('View signed contract'), exact: true }).click();
  await page.emulateMedia({ media: 'print' });
  expect(await page.locator('body').evaluate(element => getComputedStyle(element).display)).toBe('none');
  await page.emulateMedia({ media: 'screen' });
  await page.getByRole('textbox', { name: new RegExp(state.term('First payment amount')) }).fill('2500000');
  await page.getByRole('checkbox', { name: state.term('I confirm that the first payment entered above has actually been received.'), exact: true }).check();
  await page.getByRole('button', { name: state.term('Confirm payment & send to Operations'), exact: true }).click();
  await expect(page.getByRole('heading', { name: state.term('First payment confirmed'), exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: state.term('Print contract'), exact: true })).toBeVisible();
  const form = page.getByRole('region', { name: state.term('Record another payment'), exact: true });
  await form.getByRole('textbox', { name: new RegExp(state.term('Amount received')) }).fill('300000');
  await form.getByRole('textbox', { name: new RegExp(state.term('Payment note')) }).fill('Second partial installment');
  await form.getByRole('checkbox', { name: state.term('I confirm that this payment has actually been received.'), exact: true }).check();
  await form.getByRole('button', { name: state.term('Record payment'), exact: true }).click();
  await expect(page.getByRole('region', { name: state.term('Payment history'), exact: true }).getByRole('listitem')).toHaveCount(2);
  expect(state.pending.balance!.totalPaid).toBe(2800000); expect(state.pending.balance!.remainingAmount).toBe(6200000);
  expect(state.actions).toHaveLength(2); expect(state.actions[1].note).toBe('Second partial installment');
  await expect(page.locator('#finance-project-detail')).toContainText(/2[,٬]800[,٬]000/);
  await expect(page.locator('#finance-project-detail')).toContainText(/6[,٬]200[,٬]000/);
  await expect(page.locator('[data-contract-payment-value="received-amount"]')).toContainText(/2,800,000/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath(`${locale}-multiple-payments-balance.png`), fullPage: true });
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) for (const role of ['Finance Manager', 'Accountant', 'CFO', 'Finance / Accountant'] as const) test(`${locale}: ${role} sees ${role === 'CFO' ? 'Finance and Contract sales' : 'only Finance'} and confirms one payment before Operations`, async ({ page, context }, testInfo) => {
  const state = await mount(page, context, locale, { role });
  const expectedLinks = role === 'CFO' ? ['/contract-sales', '/finance', '/exceptions'] : ['/finance'];
  if (await page.getByRole('button', { name: locale === 'ar' ? 'القائمة الرئيسية' : 'Main menu', exact: true }).isVisible()) {
    await page.getByRole('button', { name: locale === 'ar' ? 'القائمة الرئيسية' : 'Main menu', exact: true }).click();
    const navigation = page.getByRole('dialog');
    await expect(navigation.getByRole('link')).toHaveCount(expectedLinks.length);
    expect(await navigation.getByRole('link').evaluateAll(links => links.map(link => link.getAttribute('href')))).toEqual(expectedLinks);
    await navigation.getByRole('button', { name: locale === 'ar' ? 'إغلاق القائمة' : 'Close menu' }).click();
  } else {
    const navigation = page.getByRole('complementary');
    await expect(navigation.getByRole('link')).toHaveCount(expectedLinks.length);
    expect(await navigation.getByRole('link').evaluateAll(links => links.map(link => link.getAttribute('href')))).toEqual(expectedLinks);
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

for (const locale of ['en', 'ar'] as const) test(`${locale}: payment rejects zero, negative and excess decimals without a write`, async ({ page, context }) => {
  const state = await mount(page, context, locale);
  await page.getByRole('button', { name: state.term('Review contract & payment'), exact: true }).click();
  await page.getByRole('checkbox', { name: state.term('I confirm that the first payment entered above has actually been received.'), exact: true }).check();
  const input = page.getByRole('textbox', { name: new RegExp(state.term('First payment amount')) });
  for (const amount of ['0', '-10', '9.999']) {
    await input.fill(amount);
    await page.getByRole('checkbox', { name: state.term('I confirm that the first payment entered above has actually been received.'), exact: true }).check();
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

for (const locale of ['en', 'ar'] as const) for (const enteredAmount of ['4500000.01', '6000000', '9000000', '12000000']) test(`${locale}: Finance saves a first payment above 50% (${enteredAmount}) and releases the project`, async ({ page, context }) => {
  const state = await mount(page, context, locale, { role: 'Accountant' });
  await page.getByRole('button', { name: state.term('Review contract & payment'), exact: true }).click();
  await page.getByRole('textbox', { name: new RegExp(state.term('First payment amount')) }).fill(enteredAmount);
  await page.getByRole('checkbox', { name: state.term('I confirm that the first payment entered above has actually been received.'), exact: true }).check();
  await page.getByRole('button', { name: state.term('Confirm payment & send to Operations'), exact: true }).click();
  const receipt = page.getByRole('region', { name: state.term('First payment receipt'), exact: true });
  await expect(receipt).toBeVisible();
  expect(state.actions).toEqual([{ projectId, revision: 8, amount: enteredAmount, confirmed: true }]);
  expect(state.pending.receipt?.amount).toBe(Number(enteredAmount)); expect(state.pending.acceptedAt).not.toBeNull();
  expect(state.pending.status).toBe('received'); expect(state.pending.balance!.totalPaid).toBe(Number(enteredAmount));
  expect(state.pending.balance!.remainingAmount).toBe(Math.round((9000000 - Number(enteredAmount)) * 100) / 100);
  await page.reload(); await expect(receipt).toBeVisible();
  await expect(page.getByRole('region', { name: state.term('Record another payment'), exact: true })).toHaveCount(1);
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: an Exception records its authorizer and note and immediately moves an unpaid project to Operations`, async ({ page, context }, testInfo) => {
  if (testInfo.project.name === 'mobile-chromium') await page.setViewportSize({ width: 375, height: 950 });
  const state = await mount(page, context, locale, { role: 'Accountant' });
  await page.getByRole('button', { name: state.term('Review contract & payment'), exact: true }).click();
  const amount = page.getByRole('textbox', { name: new RegExp(state.term('First payment amount')) });
  await amount.fill('1250000');
  const receivedConsent = page.getByRole('checkbox', { name: state.term('I confirm that the first payment entered above has actually been received.'), exact: true });
  await receivedConsent.check();
  const exceptionCheckbox = page.getByRole('checkbox', { name: state.term('Exception'), exact: true });
  await exceptionCheckbox.check();
  await expect(amount).toBeVisible(); await expect(amount).not.toHaveAttribute('required');
  const consent = page.getByRole('checkbox', { name: state.term('I confirm that the amount entered is what was actually received and that the selected person authorized this payment exception.'), exact: true });
  const save = page.getByRole('button', { name: state.term('Save exception & send to Operations'), exact: true });
  await expect(consent).not.toBeChecked(); await expect(save).toBeDisabled();
  const authorizer = page.locator('select[name="authorizedBy"]');
  await expect(authorizer).toHaveAttribute('required', ''); await expect(authorizer).toHaveValue('');
  for (const approver of exceptionApprovers) await expect(authorizer.getByRole('option', { name: `${approver.name} · ${state.term(approver.role)}`, exact: true })).toHaveCount(1);
  await consent.check(); await save.click();
  await expect(authorizer).toHaveAttribute('aria-invalid', 'true'); await expect(authorizer).toBeFocused();
  expect(state.actions).toEqual([]);
  await authorizer.selectOption(exceptionApprovers[1].id);
  await expect(consent).not.toBeChecked(); await expect(save).toBeDisabled();
  const note = page.getByRole('textbox', { name: new RegExp(state.term('Exception note')) });
  await expect(note).toHaveAttribute('maxlength', '2000');
  await note.fill('  Approved for urgent installation.\nFirst payment follows next week.  ');
  await consent.check(); await authorizer.selectOption(exceptionApprovers[2].id);
  await expect(consent).not.toBeChecked(); await expect(save).toBeDisabled();
  await authorizer.selectOption(exceptionApprovers[1].id);
  await exceptionCheckbox.uncheck();
  await expect(amount).toHaveValue('1250000'); await expect(receivedConsent).not.toBeChecked();
  await exceptionCheckbox.check(); await expect(consent).not.toBeChecked();
  await amount.fill(''); await consent.check();
  await page.getByRole('region', { name: state.term('Confirm first payment'), exact: true }).screenshot({ path: testInfo.outputPath(`${locale}-payment-exception-form.png`) });
  await save.click();
  const record = page.getByRole('region', { name: state.term('Payment exception record'), exact: true });
  await expect(record).toBeVisible();
  await expect(record).toContainText('Fixture CFO'); await expect(record).toContainText(state.term('CFO'));
  await expect(record).toContainText('Fixture Finance employee');
  await expect(record).toContainText(state.term('Authorized by')); await expect(record).toContainText(state.term('Recorded by')); await expect(record).toContainText(state.term('Recorded on'));
  await expect(record.locator('time')).toHaveAttribute('datetime', '2026-12-05T10:00:00Z');
  await expect(record).toContainText('Approved for urgent installation.'); await expect(record).toContainText('First payment follows next week.');
  await expect(record).toContainText(state.term('The project has been sent to Operations with its first payment deferred. No payment is recorded as received.'));
  await expect(page.getByRole('region', { name: state.term('First payment receipt'), exact: true })).toHaveCount(0);
  await expect(page.getByRole('region', { name: state.term('Exception awaiting approval'), exact: true })).toHaveCount(0);
  expect(state.pending.receipt).toBeNull(); expect(state.pending.exception?.authorizedBy).toBe(exceptionApprovers[1].id);
  expect(state.pending.acceptedAt).toBe('2026-12-05T10:00:00Z'); expect(state.pending.status).toBe('payment_deferred');
  expect(state.pending.balance!.totalPaid).toBe(0); expect(state.pending.balance!.remainingAmount).toBe(9000000);
  expect(state.actions).toEqual([{ projectId, revision: 8, exception: true, authorizedBy: exceptionApprovers[1].id,
    note: 'Approved for urgent installation.\nFirst payment follows next week.', confirmed: true }]);
  const summary = page.getByRole('region', { name: state.term('Finance queue summary'), exact: true });
  const deferredSummary = summary.getByRole('button', { name: new RegExp(state.term('Payment deferred by exception')) });
  await expect(deferredSummary).toHaveText(`${state.term('Payment deferred by exception')}1`);
  await expect(summary.getByRole('button', { name: new RegExp(state.term('First payment received')) })).toHaveText(`${state.term('First payment received')}0`);
  await expect(summary.getByRole('button', { name: new RegExp(state.term('Exception awaiting approval')) })).toHaveText(`${state.term('Exception awaiting approval')}0`);
  await deferredSummary.click();
  await expect(page.getByRole('combobox', { name: state.term('Payment status'), exact: true })).toHaveValue('payment_deferred');
  await expect(page.locator('[data-finance-project]')).toHaveCount(1);
  await expect(page.locator(`[data-finance-project="${projectId}"]`)).toContainText(state.term('Payment deferred · Sent to Operations'));
  await page.reload(); await expect(record).toBeVisible();
  await expect(record).toContainText('Fixture CFO'); await expect(record).toContainText('First payment follows next week.');
  await expect(page.getByRole('checkbox', { name: state.term('Exception'), exact: true })).toHaveCount(0);
  await expect(page.getByRole('region', { name: state.term('Record another payment'), exact: true })).toBeVisible();
  expect(state.actions).toHaveLength(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath(`${locale}-payment-deferred.png`), fullPage: true });
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: Exception authorizer is required and unavailable authorizers cannot release a project`, async ({ page, context }) => {
  const state = await mount(page, context, locale, { approvers: [] });
  await page.getByRole('button', { name: state.term('Review contract & payment'), exact: true }).click();
  await page.getByRole('checkbox', { name: state.term('Exception'), exact: true }).check();
  await expect(page.getByRole('textbox', { name: new RegExp(state.term('First payment amount')) })).toBeVisible();
  await expect(page.getByText(state.term('No eligible authorizer is available. Ask Admin to review the leadership accounts.'), { exact: true })).toBeVisible();
  await page.getByRole('checkbox', { name: state.term('I confirm that the amount entered is what was actually received and that the selected person authorized this payment exception.'), exact: true }).check();
  await expect(page.getByRole('button', { name: state.term('Save exception & send to Operations'), exact: true })).toBeDisabled();
  expect(state.actions).toEqual([]); expect(state.pending.status).toBe('awaiting_payment');
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) for (const enteredAmount of ['', '0', '0.00']) test(`${locale}: Exception saves unpaid amount ${JSON.stringify(enteredAmount)} without inventing a receipt`, async ({ page, context }) => {
  const state = await mount(page, context, locale);
  await page.getByRole('button', { name: state.term('Review contract & payment'), exact: true }).click();
  await page.getByRole('checkbox', { name: state.term('Exception'), exact: true }).check();
  await page.getByRole('textbox', { name: new RegExp(state.term('First payment amount')) }).fill(enteredAmount);
  await page.locator('select[name="authorizedBy"]').selectOption(exceptionApprovers[0].id);
  await expect(page.getByRole('textbox', { name: new RegExp(state.term('Exception note')) })).toHaveValue('');
  await page.getByRole('checkbox', { name: state.term('I confirm that the amount entered is what was actually received and that the selected person authorized this payment exception.'), exact: true }).check();
  await page.getByRole('button', { name: state.term('Save exception & send to Operations'), exact: true }).click();
  await expect(page.getByRole('region', { name: state.term('Payment exception record'), exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: state.term('Exception awaiting approval'), exact: true })).toHaveCount(0);
  await expect(page.getByRole('region', { name: state.term('First payment receipt'), exact: true })).toHaveCount(0);
  expect(state.actions).toEqual([{ projectId, revision: 8, exception: true, authorizedBy: exceptionApprovers[0].id, note: null, confirmed: true }]);
  expect(state.pending.receipt).toBeNull(); expect(state.pending.exception?.authorizedBy).toBe(exceptionApprovers[0].id);
  expect(state.pending.exception?.note).toBeNull(); expect(state.pending.exceptionRequest).toBeUndefined();
  expect(state.pending.acceptedAt).not.toBeNull(); expect(state.pending.status).toBe('payment_deferred');
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: a failed Exception save preserves the authorizer and note without releasing the project`, async ({ page, context }) => {
  const state = await mount(page, context, locale, { reject: true });
  await page.getByRole('button', { name: state.term('Review contract & payment'), exact: true }).click();
  await page.getByRole('checkbox', { name: state.term('Exception'), exact: true }).check();
  await page.getByRole('textbox', { name: new RegExp(state.term('First payment amount')) }).fill('100000');
  const authorizer = page.locator('select[name="authorizedBy"]');
  await authorizer.selectOption(exceptionApprovers[2].id);
  const note = page.getByRole('textbox', { name: new RegExp(state.term('Exception note')) });
  await note.fill('Owner approved deferred first payment.');
  await page.getByRole('checkbox', { name: state.term('I confirm that the amount entered is what was actually received and that the selected person authorized this payment exception.'), exact: true }).check();
  await page.getByRole('button', { name: state.term('Save exception & send to Operations'), exact: true }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(authorizer).toHaveValue(exceptionApprovers[2].id); await expect(note).toHaveValue('Owner approved deferred first payment.');
  await expect(page.getByRole('region', { name: state.term('Payment exception record'), exact: true })).toHaveCount(0);
  expect(state.pending.status).toBe('awaiting_payment'); expect(state.pending.acceptedAt).toBeNull();
  expect(state.pending.exception).toBeNull(); expect(state.pending.receipt).toBeNull(); expect(state.actions).toHaveLength(1);
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: Exception records an actual partial payment alongside its authorizer and note`, async ({ page, context }, testInfo) => {
  if (testInfo.project.name === 'mobile-chromium') await page.setViewportSize({ width: 375, height: 950 });
  const state = await mount(page, context, locale, { role: 'Accountant' });
  await page.getByRole('button', { name: state.term('Review contract & payment'), exact: true }).click();
  await page.getByRole('checkbox', { name: state.term('Exception'), exact: true }).check();
  const amount = page.getByRole('textbox', { name: new RegExp(state.term('First payment amount')) });
  await expect(amount).toBeVisible(); await expect(amount).not.toHaveAttribute('required');
  await amount.fill('1250000'); await page.locator('select[name="authorizedBy"]').selectOption(exceptionApprovers[1].id);
  const note = 'CFO approved the reduced first payment.\nBalance remains due.';
  await page.getByRole('textbox', { name: new RegExp(state.term('Exception note')) }).fill(`  ${note}  `);
  const consent = page.getByRole('checkbox', { name: state.term('I confirm that the amount entered is what was actually received and that the selected person authorized this payment exception.'), exact: true });
  const save = page.getByRole('button', { name: state.term('Save exception & send to Operations'), exact: true });
  await consent.check(); await amount.fill('1250000.50');
  await expect(consent).not.toBeChecked(); await expect(save).toBeDisabled(); await consent.check();
  await page.getByRole('region', { name: state.term('Confirm first payment'), exact: true }).screenshot({ path: testInfo.outputPath(`${locale}-exception-with-amount-form.png`) });
  await save.click();
  const receipt = page.getByRole('region', { name: state.term('First payment receipt'), exact: true });
  const exception = page.getByRole('region', { name: state.term('Payment exception record'), exact: true });
  await expect(receipt).toBeVisible(); await expect(receipt).toContainText(/1[,٬]250[,٬]000[.٫]5/); await expect(exception).toBeVisible();
  await expect(exception).toContainText('Fixture CFO'); await expect(exception).toContainText('Fixture Finance employee');
  await expect(exception).toContainText(note);
  await expect(exception).toContainText(state.term('The actual first payment is recorded above. This project was sent to Operations with the authorized payment exception below.'));
  await expect(page.getByRole('region', { name: state.term('Exception awaiting approval'), exact: true })).toHaveCount(0);
  expect(state.actions).toEqual([{ projectId, revision: 8, exception: true, authorizedBy: exceptionApprovers[1].id, note, amount: '1250000.50', confirmed: true }]);
  expect(state.pending.receipt?.amount).toBe(1250000.50); expect(state.pending.exception?.authorizedBy).toBe(exceptionApprovers[1].id);
  expect(state.pending.status).toBe('received'); expect(state.pending.acceptedAt).not.toBeNull();
  expect(state.pending.balance!.remainingAmount).toBe(7749999.5);
  const summary = page.getByRole('region', { name: state.term('Finance queue summary'), exact: true });
  const receivedSummary = summary.getByRole('button', { name: new RegExp(state.term('First payment received')) });
  await expect(receivedSummary).toHaveText(`${state.term('First payment received')}1`);
  await expect(summary.getByRole('button', { name: new RegExp(state.term('Exception awaiting approval')) })).toHaveText(`${state.term('Exception awaiting approval')}0`);
  await expect(summary.getByRole('button', { name: new RegExp(state.term('Payment deferred by exception')) })).toHaveText(`${state.term('Payment deferred by exception')}0`);
  await receivedSummary.click();
  await expect(page.locator(`[data-finance-project="${projectId}"]`)).toContainText(state.term('Payment received · Sent to Operations'));
  await page.reload(); await expect(receipt).toBeVisible(); await expect(exception).toBeVisible();
  await expect(exception).toContainText('CFO approved the reduced first payment.');
  await expect(page.getByRole('checkbox', { name: state.term('Exception'), exact: true })).toHaveCount(0);
  expect(state.actions).toHaveLength(1); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath(`${locale}-exception-with-receipt.png`), fullPage: true });
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: Exception blocks invalid, negative and excessive-decimal amounts`, async ({ page, context }) => {
  const state = await mount(page, context, locale);
  await page.getByRole('button', { name: state.term('Review contract & payment'), exact: true }).click();
  await page.getByRole('checkbox', { name: state.term('Exception'), exact: true }).check();
  await page.locator('select[name="authorizedBy"]').selectOption(exceptionApprovers[0].id);
  const amount = page.getByRole('textbox', { name: new RegExp(state.term('First payment amount')) });
  const consent = page.getByRole('checkbox', { name: state.term('I confirm that the amount entered is what was actually received and that the selected person authorized this payment exception.'), exact: true });
  for (const value of ['-10', '1.234', 'abc', '0.000', '1e3']) {
    await amount.fill(value); await consent.check();
    await page.getByRole('button', { name: state.term('Save exception & send to Operations'), exact: true }).click();
    await expect(amount).toHaveAttribute('aria-invalid', 'true'); await expect(amount).toBeFocused();
    await expect(page.getByRole('alert')).toBeVisible(); expect(state.actions).toEqual([]);
  }
  expect(state.pending.receipt).toBeNull(); expect(state.pending.exception).toBeNull(); expect(state.pending.status).toBe('awaiting_payment');
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: completed Operations work returns to Finance, accepts partial payments, and waits for explicit final confirmation`, async ({ page, context }, testInfo) => {
  const state = await mount(page, context, locale, { role: 'Accountant', returned: 'partial', mixFirst: true });
  const cards = page.locator('[data-finance-project]');
  await expect(cards).toHaveCount(2);
  await expect(cards.first()).toHaveAttribute('data-finance-project', projectId);
  await expect(cards.first()).toContainText(state.term('Awaiting final payment'));
  await expect(page.locator('[data-finance-project="44444444-4444-4444-8444-444444444454"]')).toContainText('Another first payment fixture');
  await cards.first().getByRole('button', { name: state.term('Review contract & payment'), exact: true }).click();
  const review = page.getByRole('region', { name: state.term('Final payment review'), exact: true });
  await expect(review).toBeVisible(); await expect(review).toContainText('Fixture Operations Manager');
  const finish = review.getByRole('button', { name: state.term('Confirm final payment'), exact: true });
  await expect(finish).toBeDisabled();
  await expect(review).toContainText(state.term('Record the remaining balance before confirming the final payment.'));
  const originalReceipt = structuredClone(state.pending.receipt);
  const paymentForm = page.getByRole('region', { name: state.term('Record another payment'), exact: true });
  for (const amount of ['2000000', '4500000']) {
    await paymentForm.getByRole('textbox', { name: new RegExp(state.term('Amount received')) }).fill(amount);
    await paymentForm.getByRole('checkbox', { name: state.term('I confirm that this payment has actually been received.'), exact: true }).check();
    await paymentForm.getByRole('button', { name: state.term('Record payment'), exact: true }).click();
    await expect(page.getByRole('region', { name: state.term('Payment history'), exact: true }).getByRole('listitem')).toHaveCount(amount === '2000000' ? 2 : 3);
    expect(state.pending.status).toBe('awaiting_final_payment'); expect(state.pending.finalConfirmation).toBeNull();
  }
  expect(state.pending.balance!.remainingAmount).toBe(0); expect(state.pending.balance!.totalPaid).toBe(9000000);
  await expect(finish).toBeDisabled();
  const receiptsBeforeFinal = structuredClone(state.payments);
  await review.getByRole('checkbox', { name: state.term('I confirm that all payments due for this project have been received.'), exact: true }).check();
  await expect(finish).toBeEnabled(); await finish.click();
  await expect(page.getByRole('heading', { name: state.term('Final payment confirmed'), exact: true })).toBeVisible();
  expect(state.pending.status).toBe('final_payment_confirmed'); expect(state.pending.finalConfirmation?.totalPaid).toBe(9000000);
  expect(state.actions).toHaveLength(3); expect(state.actions[2]).toEqual({ projectId, revision: 10, confirmed: true });
  expect(state.payments).toEqual(receiptsBeforeFinal); expect(state.pending.receipt).toEqual(originalReceipt);
  await page.reload();
  await expect(page.getByRole('heading', { name: state.term('Final payment confirmed'), exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: state.term('Payment history'), exact: true }).getByRole('listitem')).toHaveCount(3);
  expect(state.actions).toHaveLength(3); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath(`${locale}-completed-operations-final-payment.png`), fullPage: true });
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: a project paid in full before Operations completion still requires final Finance review without recording another receipt`, async ({ page, context }) => {
  const state = await mount(page, context, locale, { returned: 'fully_paid' });
  await page.locator(`[data-finance-project="${projectId}"]`).getByRole('button', { name: state.term('Review contract & payment'), exact: true }).click();
  const review = page.getByRole('region', { name: state.term('Final payment review'), exact: true });
  await expect(review).toBeVisible(); expect(state.pending.status).toBe('awaiting_final_payment');
  await expect(page.getByRole('region', { name: state.term('Record another payment'), exact: true })).toHaveCount(1);
  await expect(page.getByRole('textbox', { name: new RegExp(state.term('First payment amount')) })).toHaveCount(0);
  const before = structuredClone(state.payments);
  const confirm = review.getByRole('button', { name: state.term('Confirm final payment'), exact: true });
  await expect(confirm).toBeDisabled();
  await review.getByRole('checkbox', { name: state.term('I confirm that all payments due for this project have been received.'), exact: true }).check();
  await confirm.click();
  await expect(page.getByRole('heading', { name: state.term('Final payment confirmed'), exact: true })).toBeVisible();
  expect(state.actions).toEqual([{ projectId, revision: 10, confirmed: true }]); expect(state.payments).toEqual(before);
  expect(state.pending.balance!.totalPaid).toBe(9000000); expect(state.pending.balance!.remainingAmount).toBe(0);
  expect(state.pending.finalConfirmation?.confirmedBy).toBe(actorId);
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: a completed deferred exception records only actual money before final Finance confirmation`, async ({ page, context }) => {
  const state = await mount(page, context, locale, { returned: 'deferred' });
  await page.locator(`[data-finance-project="${projectId}"]`).getByRole('button', { name: state.term('Review contract & payment'), exact: true }).click();
  const review = page.getByRole('region', { name: state.term('Final payment review'), exact: true });
  await expect(review).toBeVisible();
  await expect(page.getByRole('region', { name: state.term('First payment receipt'), exact: true })).toHaveCount(0);
  expect(state.payments).toEqual([]); expect(state.pending.balance!.totalPaid).toBe(0);
  await expect(review.getByRole('button', { name: state.term('Confirm final payment'), exact: true })).toBeDisabled();
  const payment = page.getByRole('region', { name: state.term('Record another payment'), exact: true });
  await payment.getByRole('textbox', { name: new RegExp(state.term('Amount received')) }).fill('9000000');
  await payment.getByRole('checkbox', { name: state.term('I confirm that this payment has actually been received.'), exact: true }).check();
  await payment.getByRole('button', { name: state.term('Record payment'), exact: true }).click();
  await expect(page.getByRole('region', { name: state.term('Payment history'), exact: true }).getByRole('listitem')).toHaveCount(1);
  expect(state.pending.status).toBe('awaiting_final_payment'); expect(state.pending.receipt).toBeNull();
  await review.getByRole('checkbox', { name: state.term('I confirm that all payments due for this project have been received.'), exact: true }).check();
  await review.getByRole('button', { name: state.term('Confirm final payment'), exact: true }).click();
  await expect(page.getByRole('heading', { name: state.term('Final payment confirmed'), exact: true })).toBeVisible();
  expect(state.payments).toHaveLength(1); expect(state.payments[0].amount).toBe(9000000);
  expect(state.pending.exception?.authorizedByName).toBe('Fixture CFO'); expect(state.pending.receipt).toBeNull();
  expect(state.actions).toHaveLength(2); expect(state.actions[1]).toEqual({ projectId, revision: 10, confirmed: true });
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: pending unsigned charges prevent final confirmation of a completed and currently paid project`, async ({ page, context }) => {
  const state = await mount(page, context, locale, { returned: 'pending_cost' });
  await page.locator(`[data-finance-project="${projectId}"]`).getByRole('button', { name: state.term('Review contract & payment'), exact: true }).click();
  const review = page.getByRole('region', { name: state.term('Final payment review'), exact: true });
  await expect(review).toBeVisible();
  await expect(review.getByRole('button', { name: state.term('Confirm final payment'), exact: true })).toBeDisabled();
  expect(state.pending.balance!.remainingAmount).toBe(0); expect(state.pending.balance!.pendingAddedCost).toBe(1000000);
  expect(state.actions).toEqual([]); expect(state.pending.finalConfirmation).toBeNull();
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: a failed final Finance confirmation preserves the completed review and actual payment history`, async ({ page, context }) => {
  const state = await mount(page, context, locale, { returned: 'fully_paid', rejectFinal: true });
  await page.locator(`[data-finance-project="${projectId}"]`).getByRole('button', { name: state.term('Review contract & payment'), exact: true }).click();
  const before = structuredClone(state.payments);
  const review = page.getByRole('region', { name: state.term('Final payment review'), exact: true });
  await review.getByRole('checkbox', { name: state.term('I confirm that all payments due for this project have been received.'), exact: true }).check();
  await review.getByRole('button', { name: state.term('Confirm final payment'), exact: true }).click();
  await expect(review.getByRole('alert')).toBeVisible();
  expect(state.pending.status).toBe('awaiting_final_payment'); expect(state.pending.finalConfirmation).toBeNull();
  expect(state.payments).toEqual(before); expect(state.actions).toEqual([{ projectId, revision: 10, confirmed: true }]);
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});


for (const locale of ['en', 'ar'] as const) test(`${locale}: Accountant records the reported payment above the full contract value and sees the overpayment`, async ({ page, context }) => {
  const state = await mount(page, context, locale, { role: 'Accountant', contractTotal: 17250576 });
  await page.getByRole('button', { name: state.term('Review contract & payment'), exact: true }).click();
  await page.getByRole('textbox', { name: new RegExp(state.term('First payment amount')) }).fill('23403000');
  await page.getByRole('checkbox', { name: state.term('I confirm that the first payment entered above has actually been received.'), exact: true }).check();
  await page.getByRole('button', { name: state.term('Confirm payment & send to Operations'), exact: true }).click();
  await expect(page.getByRole('region', { name: state.term('First payment receipt'), exact: true })).toBeVisible();
  expect(state.pending.balance!.totalPaid).toBe(23403000); expect(state.pending.balance!.remainingAmount).toBe(-6152424);
  await expect(page.getByText(state.term('Overpayment'), { exact: true }).first()).toBeVisible();
  await expect(page.locator('#finance-project-detail')).toContainText(/6[,٬]152[,٬]424/);
  await expect(page.getByRole('region', { name: state.term('Record another payment'), exact: true })).toBeVisible();
  expect(state.actions).toEqual([{ projectId, revision: 8, amount: '23403000', confirmed: true }]);
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: an exception accepts actual payment above the full contract value`, async ({ page, context }) => {
  const state = await mount(page, context, locale, { role: 'Accountant' });
  await page.getByRole('button', { name: state.term('Review contract & payment'), exact: true }).click();
  await page.getByRole('checkbox', { name: state.term('Exception'), exact: true }).check();
  await page.locator('select[name="authorizedBy"]').selectOption(exceptionApprovers[0].id);
  await page.getByRole('textbox', { name: new RegExp(state.term('First payment amount')) }).fill('12000000');
  await page.getByRole('checkbox', { name: state.term('I confirm that the amount entered is what was actually received and that the selected person authorized this payment exception.'), exact: true }).check();
  await page.getByRole('button', { name: state.term('Save exception & send to Operations'), exact: true }).click();
  await expect(page.getByRole('region', { name: state.term('Payment exception record'), exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: state.term('First payment receipt'), exact: true })).toBeVisible();
  expect(state.pending.balance!.remainingAmount).toBe(-3000000); expect(state.pending.status).toBe('received');
  expect(state.pending.receipt!.amount).toBe(12000000); expect(state.actions).toHaveLength(1);
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: a later payment exceeds the remaining balance without losing the extra money`, async ({ page, context }) => {
  const state = await mount(page, context, locale, { role: 'Accountant', returned: 'partial' });
  await page.getByRole('button', { name: state.term('Review contract & payment'), exact: true }).click();
  const payment = page.getByRole('region', { name: state.term('Record another payment'), exact: true });
  await payment.getByRole('textbox', { name: new RegExp(state.term('Amount received')) }).fill('8000000');
  await payment.getByRole('checkbox', { name: state.term('I confirm that this payment has actually been received.'), exact: true }).check();
  await payment.getByRole('button', { name: state.term('Record payment'), exact: true }).click();
  await expect(page.getByRole('region', { name: state.term('Payment history'), exact: true }).getByRole('listitem')).toHaveCount(2);
  expect(state.pending.balance!.totalPaid).toBe(10500000); expect(state.pending.balance!.remainingAmount).toBe(-1500000);
  await expect(page.getByText(state.term('Overpayment'), { exact: true }).first()).toBeVisible();
  const review = page.getByRole('region', { name: state.term('Final payment review'), exact: true });
  await review.getByRole('checkbox', { name: state.term('I confirm that all payments due for this project have been received.'), exact: true }).check();
  await expect(review.getByRole('button', { name: state.term('Confirm final payment'), exact: true })).toBeEnabled();
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: an overpaid project completes final Finance review and still records later actual payments`, async ({ page, context }) => {
  const state = await mount(page, context, locale, { role: 'Accountant', returned: 'overpaid' });
  await page.getByRole('button', { name: state.term('Review contract & payment'), exact: true }).click();
  const review = page.getByRole('region', { name: state.term('Final payment review'), exact: true });
  await review.getByRole('checkbox', { name: state.term('I confirm that all payments due for this project have been received.'), exact: true }).check();
  await review.getByRole('button', { name: state.term('Confirm final payment'), exact: true }).click();
  await expect(page.getByRole('heading', { name: state.term('Final payment confirmed'), exact: true })).toBeVisible();
  expect(state.pending.finalConfirmation!.totalPaid).toBe(12000000);
  const payment = page.getByRole('region', { name: state.term('Record another payment'), exact: true });
  await payment.getByRole('textbox', { name: new RegExp(state.term('Amount received')) }).fill('500000');
  await payment.getByRole('checkbox', { name: state.term('I confirm that this payment has actually been received.'), exact: true }).check();
  await payment.getByRole('button', { name: state.term('Record payment'), exact: true }).click();
  await expect(page.getByRole('region', { name: state.term('Payment history'), exact: true }).getByRole('listitem')).toHaveCount(2);
  expect(state.pending.balance!.totalPaid).toBe(12500000); expect(state.pending.balance!.remainingAmount).toBe(-3500000);
  expect(state.pending.finalConfirmation!.totalPaid).toBe(12000000); expect(state.pending.status).toBe('final_payment_confirmed');
  await page.reload();
  await expect(page.getByRole('heading', { name: state.term('Final payment confirmed'), exact: true })).toBeVisible();
  expect(state.pending.finalConfirmation!.totalPaid).toBe(12000000);
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: Accountant edits a first payment above the contract value and retains correction history`, async ({ page, context }) => {
  const state = await mount(page, context, locale, { role: 'Accountant', returned: 'partial' });
  await page.getByRole('button', { name: state.term('Review contract & payment'), exact: true }).click();
  const history = page.getByRole('region', { name: state.term('Payment history'), exact: true });
  const original = structuredClone(state.payments[0]);
  await history.getByRole('button', { name: state.term('Edit payment'), exact: true }).click();
  const form = page.getByRole('form', { name: state.term('Edit payment'), exact: true });
  const amount = form.getByRole('textbox', { name: new RegExp(state.term('Amount received')) });
  await expect(amount).toBeFocused(); await expect(amount).toHaveValue('2500000');
  await amount.fill('23403000.50');
  await form.getByRole('textbox', { name: new RegExp(state.term('Payment note')) }).fill('Corrected actual first receipt.');
  const save = form.getByRole('button', { name: state.term('Save payment changes'), exact: true });
  await expect(save).toBeDisabled();
  await form.getByRole('checkbox', { name: state.term('I confirm that this corrected amount is the payment actually received.'), exact: true }).check();
  await save.evaluate(node => { (node as HTMLButtonElement).click(); (node as HTMLButtonElement).click(); });
  await expect(form).toHaveCount(0);
  await expect(history.getByText('Corrected actual first receipt.', { exact: true })).toBeVisible();
  expect(state.actions).toHaveLength(1);
  expect(state.actions[0]).toMatchObject({ projectId, paymentId: original.id, revision: 10, editRevision: 0,
    amount: '23403000.50', note: 'Corrected actual first receipt.', confirmed: true });
  expect(state.payments[0].amount).toBe(23403000.5); expect(state.pending.receipt?.amount).toBe(23403000.5);
  expect(state.payments[0].confirmedBy).toBe(original.confirmedBy); expect(state.payments[0].confirmedAt).toBe(original.confirmedAt);
  expect(state.pending.balance!.totalPaid).toBe(23403000.5); expect(state.pending.balance!.remainingAmount).toBe(-14403000.5);
  await expect(page.getByText(state.term('Overpayment'), { exact: true }).first()).toBeVisible();
  await history.getByText(state.term('Payment correction history'), { exact: true }).click();
  const corrections = history.locator('details');
  await expect(corrections).toContainText(state.term('Previous amount'));
  await expect(corrections).toContainText(/2[,٬]500[,٬]000/);
  await expect(corrections).toContainText(/23[,٬]403[,٬]000[.٫]5/);
  await expect(corrections).toContainText('Fixture Finance employee');
  await page.reload();
  await expect(history.getByText('Corrected actual first receipt.', { exact: true })).toBeVisible();
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: a stale payment edit keeps the draft and original recorded amount`, async ({ page, context }) => {
  const state = await mount(page, context, locale, { returned: 'partial', rejectEdit: true });
  await page.getByRole('button', { name: state.term('Review contract & payment'), exact: true }).click();
  await page.getByRole('region', { name: state.term('Payment history'), exact: true }).getByRole('button', { name: state.term('Edit payment'), exact: true }).click();
  const form = page.getByRole('form', { name: state.term('Edit payment'), exact: true });
  const amount = form.getByRole('textbox', { name: new RegExp(state.term('Amount received')) });
  const note = form.getByRole('textbox', { name: new RegExp(state.term('Payment note')) });
  await amount.fill('12500000'); await note.fill('Correction draft retained.');
  await form.getByRole('checkbox', { name: state.term('I confirm that this corrected amount is the payment actually received.'), exact: true }).check();
  await form.getByRole('button', { name: state.term('Save payment changes'), exact: true }).click();
  await expect(form.getByRole('alert')).toBeVisible(); await expect(amount).toHaveValue('12500000');
  await expect(note).toHaveValue('Correction draft retained.');
  expect(state.payments[0].amount).toBe(2500000); expect(state.pending.balance!.totalPaid).toBe(2500000);
  expect(state.payments[0].edits).toBeUndefined(); expect(state.actions).toHaveLength(1);
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: invalid payment edits stay local and Cancel restores the recorded values`, async ({ page, context }) => {
  const state = await mount(page, context, locale, { returned: 'partial' });
  await page.getByRole('button', { name: state.term('Review contract & payment'), exact: true }).click();
  const history = page.getByRole('region', { name: state.term('Payment history'), exact: true });
  const edit = history.getByRole('button', { name: state.term('Edit payment'), exact: true });
  await edit.click();
  const form = page.getByRole('form', { name: state.term('Edit payment'), exact: true });
  const amount = form.getByRole('textbox', { name: new RegExp(state.term('Amount received')) });
  await amount.fill('0');
  await form.getByRole('checkbox', { name: state.term('I confirm that this corrected amount is the payment actually received.'), exact: true }).check();
  await form.getByRole('button', { name: state.term('Save payment changes'), exact: true }).click();
  await expect(form.getByRole('alert')).toBeVisible(); await expect(amount).toBeFocused();
  expect(state.actions).toEqual([]);
  await form.getByRole('button', { name: state.term('Cancel'), exact: true }).click();
  await expect(form).toHaveCount(0); await expect(edit).toBeFocused();
  await edit.click(); await expect(amount).toHaveValue('2500000');
  expect(state.payments[0].amount).toBe(2500000); expect(state.actions).toEqual([]);
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: correcting a finalized payment below the contract total reopens final Finance review`, async ({ page, context }) => {
  const state = await mount(page, context, locale, { returned: 'fully_paid' });
  await page.getByRole('button', { name: state.term('Review contract & payment'), exact: true }).click();
  const review = page.getByRole('region', { name: state.term('Final payment review'), exact: true });
  await review.getByRole('checkbox', { name: state.term('I confirm that all payments due for this project have been received.'), exact: true }).check();
  await review.getByRole('button', { name: state.term('Confirm final payment'), exact: true }).click();
  await expect(page.getByRole('heading', { name: state.term('Final payment confirmed'), exact: true })).toBeVisible();
  const original = structuredClone(state.finalConfirmations[0]);
  await page.getByRole('region', { name: state.term('Payment history'), exact: true }).getByRole('button', { name: state.term('Edit payment'), exact: true }).click();
  const form = page.getByRole('form', { name: state.term('Edit payment'), exact: true });
  await form.getByRole('textbox', { name: new RegExp(state.term('Amount received')) }).fill('4000000');
  await form.getByRole('checkbox', { name: state.term('I confirm that this corrected amount is the payment actually received.'), exact: true }).check();
  await form.getByRole('button', { name: state.term('Save payment changes'), exact: true }).click();
  await expect(form).toHaveCount(0);
  await expect(page.getByRole('heading', { name: state.term('Final payment review'), exact: true })).toBeVisible();
  await expect(review.getByRole('button', { name: state.term('Confirm final payment'), exact: true })).toBeDisabled();
  expect(state.pending.status).toBe('awaiting_final_payment'); expect(state.pending.finalConfirmation).toBeNull();
  expect(state.pending.balance!.remainingAmount).toBe(5000000); expect(state.finalConfirmations[0]).toEqual(original);
  expect(state.payments[0].edits?.[0].finalPaymentReopened).toBe(true);
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});
