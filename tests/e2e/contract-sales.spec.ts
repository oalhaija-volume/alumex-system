import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { expect, test, type APIRequestContext, type BrowserContext, type Page } from '@playwright/test';
import { appRoles, type AppRole } from '../../src/lib/auth/roles';
import { buildContractSalesData, canViewContractSalesRole, parseContractSalesQuery, type ContractSalesRecord, type ContractSalesRow } from '../../src/lib/reports/contractSales';

// Browser plugin unavailable. These fixtures render the actual report and
// navigation with local production styles. Every API is read-only and mocked;
// backend authorization and signed-snapshot derivation have separate tests.
const output = resolve(`.next/cache/qa-contract-sales-${Date.now()}-${process.pid}`);
const localHeadless = resolve('.next/cache/qa-client-name/chrome-headless-shell-mac-arm64/chrome-headless-shell');
test.use({ serviceWorkers: 'block', video: 'off', launchOptions: { executablePath: existsSync(localHeadless) ? localHeadless : undefined } });

type FixtureOptions = { role?: AppRole; empty?: boolean; failFirst?: boolean; extras?: number; shellOnly?: boolean; forbidden?: boolean };
const firstId = '11111111-1111-4111-8111-111111111111';
const operationsId = '22222222-2222-4222-8222-222222222222';

function signedRecords(extras = 0): ContractSalesRecord[] {
  // Amount and branch are the server's frozen signed-contract values. A later
  // working quotation or project is deliberately unavailable to this report.
  const records: ContractSalesRecord[] = [
    { projectId: firstId, projectNumber: 'PRJ-SIGNED-RASAFA', projectName: 'Signed Rasafa project', clientName: 'Approved Rasafa client', contractNumber: 'RS-SIGNED-001', signedAt: '2026-11-30T20:59:59.999Z', branch: 'Rasafa', total: 1500000, currency: 'IQD' },
    { projectId: operationsId, projectNumber: 'PRJ-IN-OPERATIONS', projectName: 'Signed and transferred to Operations', clientName: 'Approved Karkh client', contractNumber: 'KH-SIGNED-002', signedAt: '2026-11-30T21:00:00.000Z', branch: 'Karkh', total: 2500000, currency: 'IQD' },
    { projectId: '33333333-3333-4333-8333-333333333333', projectNumber: 'PRJ-DAY-START', projectName: 'Signed at Baghdad day start', clientName: 'Third approved client', contractNumber: 'RS-SIGNED-003', signedAt: '2026-11-29T21:00:00.000Z', branch: 'Rasafa', total: 3000000, currency: 'IQD' },
  ];
  for (let index = 1; index <= extras; index++) records.push({ ...records[1], projectId: `44444444-4444-4444-8444-${String(index).padStart(12, '0')}`, projectNumber: `PRJ-PAGE-${String(index).padStart(2, '0')}`, projectName: `Signed page project ${index}`, contractNumber: `KH-PAGE-${String(index).padStart(2, '0')}`, total: 1000000 });
  return records;
}

test.beforeAll(async () => {
  test.setTimeout(60000);
  mkdirSync(output, { recursive: true });
  writeFileSync(resolve(output, 'entry.tsx'), `import React from 'react';import{createRoot}from'react-dom/client';import{I18nProvider}from'@/components/i18n/I18nProvider';import{RegistrationShell}from'@/components/intake/RegistrationShell';import{ContractSalesWorkspace}from'@/components/workflow/ContractSalesWorkspace';createRoot(document.getElementById('root')!).render(<I18nProvider><RegistrationShell role={window.__qaContractSalesRole} userName="Contract sales QA fixture">{window.__qaContractSalesShellOnly?<h1 className="p-8 text-2xl">Navigation fixture</h1>:<ContractSalesWorkspace/>}</RegistrationShell></I18nProvider>);`);
  writeFileSync(resolve(output, 'navigation.ts'), 'export function usePathname(){return window.location.pathname;}export function useRouter(){return{push(path){window.location.assign(path);},refresh(){}};}');
  writeFileSync(resolve(output, 'loader.cjs'), "const ts=require('typescript');module.exports=function(source){return ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;};");
  const require = createRequire(resolve('package.json'));
  const { webpack } = require('next/dist/compiled/webpack/webpack');
  type Stats = { hasErrors(): boolean; toString(options: { all: boolean; errors: boolean }): string };
  await new Promise<void>((accept, reject) => webpack({ mode: 'production', target: 'web', context: process.cwd(), devtool: false,
    entry: resolve(output, 'entry.tsx'), output: { path: output, filename: 'component.js' },
    resolve: { extensions: ['.tsx', '.ts', '.js', '.json'], alias: { '@': resolve('src'), 'next/navigation$': resolve(output, 'navigation.ts') } },
    module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: [resolve(output, 'loader.cjs')] }] },
    plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'production' }) })], optimization: { minimize: false }, performance: { hints: false },
  }, (error: Error | null, stats: Stats) => error ? reject(error) : stats.hasErrors() ? reject(new Error(stats.toString({ all: false, errors: true }))) : accept()));
});

async function mount(page: Page, context: BrowserContext, request: APIRequestContext, locale: 'en' | 'ar', options: FixtureOptions = {}) {
  const role = options.role ?? 'Admin';
  const reportAllowed = canViewContractSalesRole(role) && !options.forbidden;
  const actor = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', name: 'Contract sales QA fixture', role, branch: 'Karkh' };
  const messages = JSON.parse(readFileSync(resolve(`messages/${locale}.json`), 'utf8'));
  const term = (key: string) => messages.terms[key] ?? key;
  const records = options.empty ? [] : signedRecords(options.extras);
  const signedRows: ContractSalesRow[] = records.map(record => ({
    project_id: record.projectId, signed_at: record.signedAt, contract_number: record.contractNumber,
    contract_branch: record.branch, project_branch: 'Najaf', project_number: record.projectNumber,
    project_name: record.projectName, client_name: record.clientName, contract_total: record.total, contract_currency: record.currency,
  }));
  // The actual report helper must keep unsigned drafts/quotations and other
  // branches out, before the real report component receives its read response.
  if (!options.empty) for (const [index, name, signedAt, branch] of [
    ['5', 'UNSIGNED DRAFT MUST NOT APPEAR', null, 'Rasafa'],
    ['6', 'QUOTATION MUST NOT APPEAR', null, 'Karkh'],
    ['7', 'NAJAF MUST NOT APPEAR', '2026-11-30T21:00:00Z', 'Najaf'],
  ] as const) signedRows.push({ ...signedRows[0], project_id: index.repeat(8) + '-5555-4555-8555-' + index.repeat(12), signed_at: signedAt, project_name: name, contract_branch: branch, contract_total: 99000000 });
  const errors: string[] = [], unexpected: string[] = [], queries: URLSearchParams[] = [];
  let loads = 0, headChecks = 0;
  const login = await request.get('/login'); expect(login.status()).toBe(200);
  const styles = [...(await login.text()).matchAll(/<link[^>]*rel="stylesheet"[^>]*>/g)].map(match => match[0]).join('');
  expect(styles).not.toBe('');
  const html = `<!doctype html><html lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${styles}</head><body><div id="root"></div><script>window.__qaContractSalesRole=${JSON.stringify(role)};window.__qaContractSalesShellOnly=${Boolean(options.shellOnly)};</script><script src="/qa/contract-sales.js"></script></body></html>`;
  await context.addInitScript(value => {
    localStorage.clear(); localStorage.setItem('alumex_locale', value);
    // Keep unrelated shell setup quiet without installing a service worker or
    // downloading an offline shell. Business APIs remain explicitly mocked.
    const registration = { active: { postMessage: () => {} } };
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: {
      controller: null, ready: Promise.resolve(registration),
      register: async () => registration, getRegistration: async () => undefined,
      getRegistrations: async () => [], addEventListener: () => {}, removeEventListener: () => {},
    } });
  }, locale);
  page.on('pageerror', error => errors.push(error.message));
  await context.route('**/*', route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== 'http://localhost:3003') { unexpected.push(req.method() + ' ' + url.origin); return route.abort('blockedbyclient'); }
    if (['/contract-sales', '/dashboard'].includes(url.pathname) && req.resourceType() === 'document') return route.fulfill({ contentType: 'text/html', body: html });
    if (url.pathname === '/qa/contract-sales.js') return route.fulfill({ contentType: 'text/javascript', body: readFileSync(resolve(output, 'component.js')) });
    if (req.method() !== 'GET' && req.method() !== 'HEAD') { unexpected.push(req.method() + ' ' + url.pathname); return route.fulfill({ status: 405, json: { error: 'Business writes blocked' } }); }
    if (url.pathname === '/api/contract-sales') {
      if (req.method() === 'HEAD') {
        headChecks++;
        return route.fulfill({ status: reportAllowed ? 204 : 403 });
      }
      loads++; queries.push(url.searchParams);
      if (!reportAllowed) return route.fulfill({ status: 403, json: { error: 'You do not have permission to view contract sales.' } });
      if (options.failFirst && loads === 1) return route.fulfill({ status: 500, json: { error: 'Unable to load contract sales.' } });
      try { return route.fulfill({ json: buildContractSalesData(signedRows, parseContractSalesQuery(url.searchParams)) }); }
      catch (error) { return route.fulfill({ status: 400, json: { error: error instanceof Error ? error.message : 'Invalid report query.' } }); }
    }
    if (url.pathname === '/api/offline') return route.fulfill({ json: url.searchParams.has('session') ? { actor } : { actor, projects: [], openings: [], indoorSales: [], outdoorSales: [], queue: [], syncedAt: '2026-12-01T10:00:00Z' } });
    if (url.pathname === '/api/offline/quotations') return route.fulfill({ json: { actor, downloadedAt: '2026-12-01T10:00:00Z', complete: true, nextCursor: null, catalog: [], quotations: [] } });
    if (url.pathname === '/api/workspace') return route.fulfill({ json: { actor, projects: [], indoorSales: [], outdoorSales: [] } });
    if (url.pathname === '/api/notifications') return route.fulfill({ json: { userId: actor.id, role, notifications: [], unreadCount: 0 } });
    if (url.pathname === '/api/catalog/access') return route.fulfill({ json: { canEdit: false } });
    if (url.pathname.startsWith('/api/')) { unexpected.push(req.method() + ' ' + url.pathname); return route.fulfill({ status: 404, json: { error: 'Unexpected API blocked' } }); }
    return route.continue();
  });
  await page.goto(options.shellOnly ? '/dashboard' : '/contract-sales');
  await expect(page.getByRole('heading', { name: options.shellOnly ? 'Navigation fixture' : term('Contract sales'), exact: true })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr');
  return { term, records, errors, unexpected, queries, loads: () => loads, headChecks: () => headChecks };
}

for (const locale of ['en', 'ar'] as const) for (const role of ['Admin', 'Company Owner', 'Sales Director'] as const) test(`${locale}: ${role} sees signed contract sales and both issuing branches`, async ({ page, context, request }, testInfo) => {
  const f = await mount(page, context, request, locale, { role });
  const combined = page.locator('[data-contract-sales-combined]');
  const rasafa = page.locator('[data-contract-sales-branch="Rasafa"]');
  const karkh = page.locator('[data-contract-sales-branch="Karkh"]');
  await expect(combined).toContainText('7,000,000');
  await expect(rasafa).toContainText('4,500,000');
  await expect(rasafa).toContainText('2,250,000');
  await expect(karkh).toContainText('2,500,000');
  await expect(page.locator('[data-contract-sales-row]')).toHaveCount(3);
  const signed = page.locator(`[data-contract-sales-row][data-project-id="${firstId}"]`);
  const operations = page.locator(`[data-contract-sales-row][data-project-id="${operationsId}"]`);
  await expect(signed).toContainText('1,500,000');
  await expect(signed).toContainText(f.term('Rasafa'));
  await expect(operations).toContainText('2,500,000');
  await expect(operations).toContainText(f.term('Karkh'));
  await expect(signed.locator('time')).toContainText('30/11/2026');
  await expect(operations.locator('time')).toContainText('01/12/2026');
  await expect(operations.locator(`a[href="/contract/${operationsId}"]`)).toBeVisible();
  for (const excluded of ['UNSIGNED DRAFT MUST NOT APPEAR', 'QUOTATION MUST NOT APPEAR', 'NAJAF MUST NOT APPEAR']) await expect(page.getByText(excluded, { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: f.term('Edit client name'), exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: f.term('Generate contract'), exact: true })).toHaveCount(0);
  const branch = page.getByRole('combobox', { name: f.term('Contract list branch'), exact: true });
  expect(await branch.locator('option').evaluateAll(nodes => nodes.map(node => (node as HTMLOptionElement).value))).toEqual(['all', 'Rasafa', 'Karkh']);
  if (testInfo.project.name === 'mobile-chromium') await page.getByRole('button', { name: locale === 'ar' ? 'القائمة الرئيسية' : 'Main menu', exact: true }).click();
  const navigationLink = page.locator('a[href="/contract-sales"]:visible');
  await expect(navigationLink).toHaveText(f.term('Contract sales'));
  await expect(navigationLink).toHaveAttribute('aria-current', 'page');
  if (testInfo.project.name === 'mobile-chromium') {
    await page.screenshot({ path: testInfo.outputPath(`${locale}-${role.replaceAll(' ', '-')}-sales-navigation.png`), fullPage: false });
    await page.getByRole('button', { name: locale === 'ar' ? 'إغلاق القائمة' : 'Close menu', exact: true }).click();
    const table = page.getByRole('region', { name: f.term('Signed contract sales table'), exact: true });
    const value = operations.locator('td').last();
    await value.scrollIntoViewIfNeeded(); await expect(value).toBeInViewport();
    await table.screenshot({ path: testInfo.outputPath(`${locale}-${role.replaceAll(' ', '-')}-sales-mobile-values.png`) });
    await table.evaluate(element => { element.scrollLeft = 0; });
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath(`${locale}-${role.replaceAll(' ', '-')}-contract-sales.png`), fullPage: true });
  expect(f.loads()).toBeGreaterThanOrEqual(1);
  expect(f.queries.every(query => query.get('branch') === 'all' && Number(query.get('page') ?? 1) === 1 && !query.has('from') && !query.has('to'))).toBe(true);
  expect(f.headChecks()).toBeGreaterThanOrEqual(1); expect(f.errors).toEqual([]); expect(f.unexpected).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: unrelated roles have no contract sales navigation`, async ({ page, context, request }) => {
  test.setTimeout(60000);
  for (const role of appRoles.filter(role => !canViewContractSalesRole(role))) {
    await context.unrouteAll({ behavior: 'wait' });
    const f = await mount(page, context, request, locale, { role, shellOnly: true });
    await expect(page.locator('a[href="/contract-sales"]')).toHaveCount(0);
    assert.equal(f.loads(), 0); assert.equal(f.headChecks(), 0); expect(f.errors).toEqual([]); expect(f.unexpected).toEqual([]);
  }
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: a saved report URL cannot disclose sales to a denied role`, async ({ page, context, request }) => {
  const f = await mount(page, context, request, locale, { role: 'CEO' });
  await expect(page.locator('section.sales-document').getByRole('alert')).toContainText(f.term('You do not have permission to view contract sales.'));
  await expect(page.locator('a[href="/contract-sales"]')).toHaveCount(0);
  await expect(page.locator('[data-contract-sales-row]')).toHaveCount(0);
  await expect(page.locator('[data-contract-sales-combined]')).toHaveCount(0);
  expect(f.headChecks()).toBe(0);
  expect(f.errors).toEqual([]); expect(f.unexpected).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: Baghdad signing dates include both midnight boundaries and list branch preserves both summaries`, async ({ page, context, request }, testInfo) => {
  const f = await mount(page, context, request, locale);
  const from = page.getByLabel(f.term('From date'), { exact: true });
  const to = page.getByLabel(f.term('To date'), { exact: true });
  const apply = page.getByRole('button', { name: f.term('Apply dates'), exact: true });
  const combined = page.locator('[data-contract-sales-combined]');
  const branch = page.getByRole('combobox', { name: f.term('Contract list branch'), exact: true });
  await expect(page.locator('[data-contract-sales-row]')).toHaveCount(3);
  await from.fill('2026-11-30'); await to.fill('2026-11-30'); await apply.click();
  await expect(page.locator('[data-contract-sales-row]')).toHaveCount(2);
  await expect(combined).toContainText('4,500,000');
  await expect(page.locator(`[data-contract-sales-row][data-project-id="${firstId}"]`)).toBeVisible();
  await expect(page.locator(`[data-contract-sales-row][data-project-id="${operationsId}"]`)).toHaveCount(0);
  expect(f.queries.some(query => query.get('from') === '2026-11-30' && query.get('to') === '2026-11-30' && Number(query.get('page') ?? 1) === 1)).toBe(true);
  await from.fill('2026-12-01'); await to.fill('2026-12-01'); await apply.click();
  await expect(page.locator('[data-contract-sales-row]')).toHaveCount(1);
  await expect(page.locator(`[data-contract-sales-row][data-project-id="${operationsId}"]`)).toBeVisible();
  await expect(combined).toContainText('2,500,000');
  await page.getByRole('button', { name: f.term('All time'), exact: true }).click();
  await expect(from).toHaveValue(''); await expect(to).toHaveValue('');
  await expect(combined).toContainText('7,000,000');
  await branch.selectOption('Karkh');
  await expect(page.locator('[data-contract-sales-row]')).toHaveCount(1);
  await expect(combined).toContainText('7,000,000');
  await expect(page.locator('[data-contract-sales-branch="Rasafa"]')).toContainText('4,500,000');
  await expect(page.locator('[data-contract-sales-branch="Karkh"]')).toContainText('2,500,000');
  await branch.selectOption('Rasafa');
  await expect(page.locator('[data-contract-sales-row]')).toHaveCount(2);
  await expect(combined).toContainText('7,000,000');
  const beforeInvalid = f.loads();
  await from.fill('2026-12-02'); await to.fill('2026-12-01'); await apply.click();
  await expect(page.getByRole('alert')).toContainText(f.term('The start date must be on or before the end date.'));
  expect(f.loads()).toBe(beforeInvalid);
  await expect(combined).toContainText('7,000,000');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath(`${locale}-contract-sales-filtered.png`), fullPage: true });
  expect(f.errors).toEqual([]); expect(f.unexpected).toEqual([]);
});

test('pagination retrieves every signed contract and a branch change resets the current page', async ({ page, context, request }) => {
  const f = await mount(page, context, request, 'en', { extras: 55 });
  const pagination = page.getByRole('navigation', { name: 'Contract sales pages', exact: true });
  await expect(page.locator('[data-contract-sales-row]')).toHaveCount(50);
  const firstPage = await page.locator('[data-contract-sales-row]').evaluateAll(rows => rows.map(row => row.getAttribute('data-project-id')));
  await expect(pagination.getByRole('button', { name: 'Previous', exact: true })).toBeDisabled();
  await pagination.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.locator('[data-contract-sales-row]')).toHaveCount(8);
  const secondPage = await page.locator('[data-contract-sales-row]').evaluateAll(rows => rows.map(row => row.getAttribute('data-project-id')));
  expect([...new Set([...firstPage, ...secondPage])].sort()).toEqual(f.records.map(record => record.projectId).sort());
  await expect(pagination.getByRole('button', { name: 'Next', exact: true })).toBeDisabled();
  expect(f.queries.some(query => query.get('page') === '2')).toBe(true);
  await page.getByRole('combobox', { name: 'Contract list branch', exact: true }).selectOption('Rasafa');
  await expect(page.locator('[data-contract-sales-row]')).toHaveCount(2);
  await expect(pagination).toHaveCount(0);
  expect(Number(f.queries.at(-1)?.get('page') ?? 1)).toBe(1);
  await expect(page.locator('[data-contract-sales-combined]')).toContainText('62,000,000');
  expect(f.errors).toEqual([]); expect(f.unexpected).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: empty signed sales and a failed load have clear recoverable states`, async ({ page, context, request }) => {
  const empty = await mount(page, context, request, locale, { empty: true });
  await expect(page.locator('[data-contract-sales-combined]')).toContainText('0');
  await expect(page.locator('[data-contract-sales-row]')).toHaveCount(0);
  await expect(page.getByText(empty.term('No signed contracts match this date range and branch.'), { exact: true })).toBeVisible();
  await expect(page.locator('a[href^="/contract/"]')).toHaveCount(0);
  expect(empty.errors).toEqual([]); expect(empty.unexpected).toEqual([]);
  await context.unrouteAll({ behavior: 'wait' });
  const failed = await mount(page, context, request, locale, { failFirst: true });
  await expect(page.getByRole('alert')).toContainText(failed.term('Unable to load contract sales.'));
  await expect(page.locator('[data-contract-sales-row]')).toHaveCount(0);
  await page.getByRole('button', { name: failed.term('Retry'), exact: true }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.locator('[data-contract-sales-row]')).toHaveCount(3);
  await expect(page.locator('[data-contract-sales-combined]')).toContainText('7,000,000');
  expect(failed.loads()).toBe(2); expect(failed.errors).toEqual([]); expect(failed.unexpected).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: a normalized leadership role still needs raw-profile authorization`, async ({ page, context, request }) => {
  const f = await mount(page, context, request, locale, { role: 'Company Owner', forbidden: true });
  await expect(page.locator('section.sales-document').getByRole('alert')).toContainText(f.term('You do not have permission to view contract sales.'));
  await expect(page.locator('a[href="/contract-sales"]')).toHaveCount(0);
  await expect(page.locator('[data-contract-sales-row]')).toHaveCount(0);
  await expect(page.locator('[data-contract-sales-combined]')).toHaveCount(0);
  await expect.poll(f.headChecks).toBeGreaterThanOrEqual(1); expect(f.errors).toEqual([]); expect(f.unexpected).toEqual([]);
});
