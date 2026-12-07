import { expect, test } from '@playwright/test';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import en from '../../messages/en.json';
import ar from '../../messages/ar.json';

// Exercise real employee components with fixture APIs. Every write stays inside
// this browser fixture, including the existing-account branch assignments.
const browser = [
 resolve('.next/cache/qa-client-name/chrome-headless-shell-mac-arm64/chrome-headless-shell'),
 resolve('artifacts/mini-crm-review-20261015/browser/chrome-headless-shell-mac-arm64/chrome-headless-shell'),
].find(path => existsSync(path));
test.use({ serviceWorkers: 'block', video: 'off', launchOptions: { executablePath: browser } });
const base = 'http://localhost:3003';
const messages = { en, ar };
let bundle: string, styles: string;

test.beforeAll(async ({ request }, testInfo) => {
 const directory = testInfo.outputPath('component');
 await mkdir(directory, { recursive: true });
 const entry = resolve(directory, 'entry.tsx'), loader = resolve(directory, 'typescript-loader.cjs'), currentRole = resolve(directory, 'current-role.ts');
 await writeFile(currentRole, "export function useCurrentRole(){return {role:'Admin',userId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',isAdmin:true};}");
 await writeFile(entry, "import React from 'react';import {createRoot} from 'react-dom/client';import {I18nProvider} from '@/components/i18n/I18nProvider';import {EmployeeWorkspace} from '@/components/workflow/EmployeeWorkspace';createRoot(document.getElementById('root')!).render(<I18nProvider><EmployeeWorkspace/></I18nProvider>);");
 await writeFile(loader, "const ts=require('typescript');module.exports=function(source){return ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;};");
 const require = createRequire(resolve('package.json'));
 const { webpack } = require('next/dist/compiled/webpack/webpack');
 type Stats = { hasErrors(): boolean; toString(options: { all: boolean; errors: boolean }): string };
 await new Promise<void>((accept, reject) => webpack({
  mode: 'production', target: 'web', context: process.cwd(), entry,
  output: { path: directory, filename: 'component.js' },
  resolve: { extensions: ['.tsx', '.ts', '.js', '.json'], alias: { '@/components/auth/useCurrentRole': currentRole, '@': resolve('src') } },
  module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: [loader] }] },
  plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'production' }) })],
  optimization: { minimize: false }, performance: { hints: false },
 }, (error: Error | null, stats: Stats) => error ? reject(error) : stats.hasErrors() ? reject(new Error(stats.toString({ all: false, errors: true }))) : accept()));
 bundle = await readFile(resolve(directory, 'component.js'), 'utf8');
 const login = await request.get('/login'); expect(login.status()).toBe(200);
 styles = [...(await login.text()).matchAll(/<link[^>]*rel="stylesheet"[^>]*>/g)].map(match => match[0]).join('');
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: assign existing accountants to Rasafa and add a Karkh accountant later`, async ({ page }, testInfo) => {
 if (testInfo.project.name === 'mobile-chromium') await page.setViewportSize({ width: 375, height: 950 });
 const term = (key: string) => (messages[locale].terms as Record<string, string>)[key] ?? key;
 const existing = ['Zainab', 'Farah'].map((name, index) => ({
  id: `11111111-1111-4111-8111-${String(index + 1).padStart(12, '0')}`, full_name: name,
  username: name.toLowerCase(), email: `${name.toLowerCase()}@example.invalid`, role: 'Accountant', branch: null as string | null,
  status: 'Active', is_active: true, updated_at: '2026-12-05T10:00:00Z',
 }));
 let employees = structuredClone(existing);
 const mutations: Record<string, unknown>[] = [], unexpected: string[] = [], errors: string[] = [];
 await page.addInitScript(value => localStorage.setItem('alumex_locale', value), locale);
 await page.route('**/*', async route => {
  const request = route.request(), url = new URL(request.url());
  if (url.origin !== base) { unexpected.push(request.method() + ' ' + url.origin); return route.abort('blockedbyclient'); }
  if (url.pathname === '/api/admin/users') {
   if (request.method() === 'GET') return route.fulfill({ json: { users: employees } });
   const body = request.postDataJSON() as Record<string, unknown>;
   mutations.push(body); expect(body.role).toBe('Accountant');
   if (request.method() === 'PATCH') {
    expect(body).toMatchObject({ action: 'update-profile', branch: 'Rasafa', updatedAt: existing[0].updated_at });
    employees = employees.map(employee => employee.id === body.id ? { ...employee, branch: String(body.branch) } : employee);
    return route.fulfill({ json: { user: employees.find(employee => employee.id === body.id) } });
   }
   expect(request.method()).toBe('POST'); expect(body).toMatchObject({ fullName: 'Karkh accountant', username: 'karkh.accountant', branch: 'Karkh' });
   const employee = { ...existing[0], id: '22222222-2222-4222-8222-222222222222', full_name: String(body.fullName), username: String(body.username), branch: 'Karkh' };
   employees = [...employees, employee];
   return route.fulfill({ status: 201, json: { user: employee } });
  }
  if (!['GET', 'HEAD'].includes(request.method())) { unexpected.push(request.method() + ' ' + url.pathname); return route.fulfill({ status: 405, json: { error: 'Unexpected write blocked' } }); }
  if (url.pathname === '/qa/accountant-employee-branches' && request.resourceType() === 'document') return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${styles}</head><body><div id="root"></div><script src="/qa/accountant-branches.js"></script></body></html>` });
  if (url.pathname === '/qa/accountant-branches.js') return route.fulfill({ contentType: 'text/javascript', body: bundle });
  if (url.pathname.startsWith('/api/')) { unexpected.push(request.method() + ' ' + url.pathname); return route.fulfill({ status: 404, json: {} }); }
  return route.continue();
 });
 page.on('pageerror', error => errors.push(error.message));
 page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
 await page.goto('/qa/accountant-employee-branches');
 for (const [index, employee] of existing.entries()) {
  const card = page.getByRole('article').filter({ has: page.getByRole('heading', { name: employee.full_name, exact: true }) });
  await expect(card.getByText(locale === 'ar' ? 'يجب تحديد الفرع لتمكين المحاسب من الاطلاع على العقود.' : 'Assign a branch to give this accountant access to contracts.', { exact: true })).toBeVisible();
  await card.getByRole('button', { name: term('Edit {name}').replace('{name}', employee.full_name), exact: true }).click();
  const editor = card.getByRole('form', { name: term('Edit employee'), exact: true });
  const branch = editor.getByRole('combobox', { name: term('Branch'), exact: true });
  await expect(branch).toHaveValue(''); await expect(branch).toHaveAttribute('required', '');
  await editor.getByRole('button', { name: term('Save changes'), exact: true }).click();
  expect(await branch.evaluate(element => (element as HTMLSelectElement).validity.valueMissing)).toBe(true);
  expect(mutations).toHaveLength(index);
  await branch.selectOption('Rasafa');
  await editor.getByRole('button', { name: term('Save changes'), exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect(card.getByText(`${term('Branch')}: ${term('Rasafa')}`, { exact: true })).toBeVisible();
 }
 const form = page.getByRole('form', { name: term('Add employee'), exact: true });
 const role = form.getByRole('combobox', { name: term('Role'), exact: true });
 await role.selectOption('CFO'); await expect(form.getByRole('combobox', { name: term('Branch'), exact: true })).toHaveCount(0);
 await role.selectOption('Accountant');
 const branch = form.getByRole('combobox', { name: term('Branch'), exact: true });
 await expect(branch).toHaveValue(''); await expect(branch).toHaveAttribute('required', '');
 await expect(form.getByText(locale === 'ar' ? 'الفرع مطلوب. يمكن للمحاسب الاطلاع على عقود فرعه فقط.' : 'Required. Accountants can see contracts from their assigned branch only.', { exact: true })).toBeVisible();
 await form.getByRole('textbox', { name: term('Employee name'), exact: true }).fill('Karkh accountant');
 await form.getByRole('textbox', { name: term('Username'), exact: true }).fill('karkh.accountant');
 await form.getByLabel(term('Password'), { exact: true }).fill('fixture-password');
 await branch.selectOption('Karkh');
 await form.getByRole('button', { name: term('Add employee'), exact: true }).click();
 await expect(page.getByRole('heading', { name: 'Karkh accountant', exact: true })).toBeVisible();
 await page.reload();
 for (const employee of existing) {
  const card = page.getByRole('article').filter({ has: page.getByRole('heading', { name: employee.full_name, exact: true }) });
  await expect(card.getByText(`${term('Branch')}: ${term('Rasafa')}`, { exact: true })).toBeVisible();
 }
 expect(mutations.map(mutation => mutation.branch)).toEqual(['Rasafa', 'Rasafa', 'Karkh']);
 expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
 await page.screenshot({ path: testInfo.outputPath(`${locale}-accountant-branches.png`), fullPage: true });
 expect(unexpected).toEqual([]); expect(errors).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: Admin sees the accountant readiness error and retries without losing the employee details`, async ({ page }, testInfo) => {
 const term = (key: string) => (messages[locale].terms as Record<string, string>)[key] ?? key;
 const readinessError = 'Apply the accountant branch access database migration before adding accountants.';
 const employee = { id: '33333333-3333-4333-8333-333333333333', full_name: 'Accountant retry fixture', username: 'accountant.retry',
  email: 'accountant.retry@example.invalid', role: 'Accountant', branch: 'Karkh', status: 'Active', is_active: true, updated_at: '2026-12-07T10:00:00Z' };
 const mutations: Record<string, unknown>[] = [], unexpected: string[] = [], errors: string[] = [];
 let created = false;
 await page.addInitScript(value => localStorage.setItem('alumex_locale', value), locale);
 await page.route('**/*', async route => {
  const request = route.request(), url = new URL(request.url());
  if (url.origin !== base) { unexpected.push(request.method() + ' ' + url.origin); return route.abort('blockedbyclient'); }
  if (url.pathname === '/api/admin/users') {
   if (request.method() === 'GET') return route.fulfill({ json: { users: created ? [employee] : [] } });
   expect(request.method()).toBe('POST');
   const body = request.postDataJSON() as Record<string, unknown>; mutations.push(body);
   expect(body).toEqual({ fullName: employee.full_name, role: 'Accountant', branch: 'Karkh', username: employee.username, password: 'fixture-password' });
   if (mutations.length === 1) return route.fulfill({ status: 503, json: { error: readinessError } });
   created = true; return route.fulfill({ status: 201, json: { user: employee } });
  }
  if (!['GET', 'HEAD'].includes(request.method())) { unexpected.push(request.method() + ' ' + url.pathname); return route.fulfill({ status: 405, json: { error: 'Unexpected write blocked' } }); }
  if (url.pathname === '/qa/accountant-create-retry' && request.resourceType() === 'document') return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${styles}</head><body><div id="root"></div><script src="/qa/accountant-branches.js"></script></body></html>` });
  if (url.pathname === '/qa/accountant-branches.js') return route.fulfill({ contentType: 'text/javascript', body: bundle });
  if (url.pathname.startsWith('/api/')) { unexpected.push(request.method() + ' ' + url.pathname); return route.fulfill({ status: 404, json: {} }); }
  return route.continue();
 });
 page.on('pageerror', error => errors.push(error.message));
 page.on('console', message => {
  if (message.type() !== 'error') return;
  const expectedReadinessResponse = message.location().url === `${base}/api/admin/users`
   && message.text() === 'Failed to load resource: the server responded with a status of 503 (Service Unavailable)';
  if (!expectedReadinessResponse) errors.push(message.text());
 });
 await page.goto('/qa/accountant-create-retry');
 const form = page.getByRole('form', { name: term('Add employee'), exact: true });
 const name = form.getByRole('textbox', { name: term('Employee name'), exact: true });
 const username = form.getByRole('textbox', { name: term('Username'), exact: true });
 const password = form.getByLabel(term('Password'), { exact: true });
 await name.fill(employee.full_name); await username.fill(employee.username); await password.fill('fixture-password');
 await form.getByRole('combobox', { name: term('Role'), exact: true }).selectOption('Accountant');
 const branch = form.getByRole('combobox', { name: term('Branch'), exact: true });
 await branch.selectOption('Karkh');
 const submit = form.getByRole('button', { name: term('Add employee'), exact: true });
 await submit.click();
 await expect(page.getByRole('alert')).toHaveText(term(readinessError));
 await expect(page.getByRole('alert')).not.toHaveText(term('Unable to complete this action. Please try again or contact the administrator.'));
 await expect(name).toHaveValue(employee.full_name); await expect(username).toHaveValue(employee.username); await expect(branch).toHaveValue('Karkh');
 await expect(password).toHaveValue('fixture-password'); await expect(password).toHaveAttribute('type', 'password'); await expect(submit).toBeEnabled();
 expect(mutations).toHaveLength(1);
 await page.screenshot({ path: testInfo.outputPath(`${locale}-accountant-retry-error.png`), fullPage: true });
 await submit.click();
 await expect(page.getByRole('heading', { name: employee.full_name, exact: true })).toBeVisible();
 await expect(page.getByRole('alert')).toHaveCount(0);
 await expect(page.getByRole('status')).toHaveText(term('Employee added. They can sign in with the username and password you set.'));
 await expect(name).toHaveValue(''); await expect(username).toHaveValue(''); await expect(password).toHaveValue('');
 expect(mutations).toHaveLength(2); expect(mutations[1]).toEqual(mutations[0]);
 expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
 await page.screenshot({ path: testInfo.outputPath(`${locale}-accountant-retry-success.png`), fullPage: true });
 expect(unexpected).toEqual([]); expect(errors).toEqual([]);
});
