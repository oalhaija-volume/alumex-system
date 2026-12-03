import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';

const output = resolve('artifacts/qa-client-phone-20261203');
const projectId = '11111111-1111-4111-8111-111111111111';
const originalPhone = '07700000000';
const conflict = 'This client phone number changed on another device. Reload the projects and try again.';
const validation = 'Enter a valid phone number of 7 to 15 digits.';
const localHeadless = resolve('.next/cache/qa-client-name/chrome-headless-shell-mac-arm64/chrome-headless-shell');
test.use({ video: 'off', launchOptions: { executablePath: existsSync(localHeadless) ? localHeadless : undefined } });

test.beforeAll(async () => {
  mkdirSync(output, { recursive: true });
  writeFileSync(resolve(output, 'browser-entry.tsx'), `
    import React,{useState} from 'react';
    import {createRoot} from 'react-dom/client';
    import {I18nProvider} from '@/components/i18n/I18nProvider';
    import {ClientPhoneEditor} from '@/components/workflow/ClientPhoneEditor';
    import {applyClientPhoneUpdate} from '@/lib/clients/phone';
    function Harness(){
      const query=new URLSearchParams(location.search);
      const [project,setProject]=useState({id:'${projectId}',client_id:'client-fixture',client_name:'Original client',project_name:'Separate project title',phone:query.has('empty')?null:'${originalPhone}',branch:query.get('projectBranch')||'Karkh',project_log_only:query.has('log'),updated_at:'2026-12-03T08:00:00Z'});
      return <main className="mx-auto max-w-3xl p-5"><h1 className="text-xl font-semibold">{project.project_name}</h1><a data-testid="current-phone" dir="ltr" href={'tel:'+project.phone}>{project.phone}</a><ClientPhoneEditor project={project} actor={{id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',role:query.get('role')||'Indoor Sales',name:'Indoor employee',branch:query.get('actorBranch')||'Karkh'}} onSaved={async update=>setProject(current=>applyClientPhoneUpdate(current,update))}/></main>;
    }
    createRoot(document.getElementById('root')!).render(<I18nProvider><Harness/></I18nProvider>);
  `);
  writeFileSync(resolve(output, 'workspace-entry.tsx'), `import React from 'react';import {createRoot} from 'react-dom/client';import {I18nProvider} from '@/components/i18n/I18nProvider';import {ProjectWorkspace} from '@/components/workflow/ProjectWorkspace';createRoot(document.getElementById('root')!).render(<I18nProvider><ProjectWorkspace/></I18nProvider>);`);
  writeFileSync(resolve(output, 'integration-entry.tsx'), `import React from 'react';import {createRoot} from 'react-dom/client';import {I18nProvider} from '@/components/i18n/I18nProvider';import {SalesDashboard} from '@/components/workflow/SalesDashboard';import {ProjectOverview} from '@/components/workflow/ProjectOverview';createRoot(document.getElementById('root')!).render(<I18nProvider>{location.pathname==='/dashboard'?<SalesDashboard/>:<ProjectOverview projectId="${projectId}" role="Sales Director"/>}</I18nProvider>);`);
  writeFileSync(resolve(output, 'typescript-loader.cjs'), `const ts=require('typescript');module.exports=function(source){return ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true,removeComments:true}}).outputText;};`);
  writeFileSync(resolve(output, 'font.ts'), `export const Noto_Sans_Arabic=()=>({variable:'qa-phone-arabic'});`);
  writeFileSync(resolve(output, 'css-loader.cjs'), `const postcss=require('postcss');const local=require('next/dist/compiled/postcss-modules-local-by-default');const scope=require('next/dist/compiled/postcss-modules-scope');module.exports=function(source){const done=this.async();postcss([local(),scope({generateScopedName:name=>'qa_phone_'+name})]).process(source,{from:this.resourcePath}).then(result=>{const names={};result.root.walkRules(':export',rule=>{rule.walkDecls(decl=>{names[decl.prop]=decl.value;});rule.remove();});done(null,'const style=document.createElement("style");style.textContent='+JSON.stringify(result.root.toString())+';document.head.appendChild(style);export default '+JSON.stringify(names)+';');},done);};`);
  const require = createRequire(resolve('package.json'));
  const { webpack } = require('next/dist/compiled/webpack/webpack');
  type Stats = { hasErrors(): boolean; toString(options: { all: boolean; errors: boolean }): string };
  await new Promise<void>((accept, reject) => webpack({
    mode: 'production', target: 'web', context: process.cwd(), devtool: false,
    entry: { 'client-phone': resolve(output, 'browser-entry.tsx'), 'client-phone-workspace': resolve(output, 'workspace-entry.tsx'), 'client-phone-integration': resolve(output, 'integration-entry.tsx') },
    output: { path: output, filename: '[name].bundle.js' },
    resolve: { extensions: ['.tsx', '.ts', '.js', '.json'], alias: { 'next/font/google': resolve(output, 'font.ts'), '@': resolve('src') } },
    module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: [resolve(output, 'typescript-loader.cjs')] }, { test: /\.module\.css$/, use: [resolve(output, 'css-loader.cjs')] }] },
    plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'production' }) })],
    optimization: { minimize: false }, performance: { hints: false },
  }, (error: Error | null, stats: Stats) => error ? reject(error) : stats.hasErrors() ? reject(new Error(stats.toString({ all: false, errors: true }))) : accept()));
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: Indoor Sales edits phone with validation, cancellation and conflict protection`, async ({ page, context, request }) => {
  const messages = JSON.parse(readFileSync(resolve(`messages/${locale}.json`), 'utf8'));
  const term = (value: string) => messages.terms[value] ?? value;
  const login = await request.get('/login');
  expect(login.status()).toBe(200);
  const styles = [...(await login.text()).matchAll(/<link[^>]*rel="stylesheet"[^>]*>/g)].map(match => match[0]).join('');
  const html = `<!doctype html><html lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${styles}<title>Alumex Quotation System</title></head><body><div id="root"></div><script src="/qa/client-phone.bundle.js"></script></body></html>`;
  let currentPhone = originalPhone;
  let rejectNextSave = false;
  const attempts: Array<{ mobile: string; expectedMobile: string | null }> = [];
  const errors: string[] = [], unexpected: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error' && !message.text().includes('status of 409')) errors.push(message.text()); });
  await context.addInitScript(value => localStorage.setItem('alumex_locale', value), locale);
  await context.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.hostname !== 'localhost') { unexpected.push(req.method() + ' ' + url.hostname); return route.abort('blockedbyclient'); }
    if (url.pathname === '/qa/client-phone' && req.resourceType() === 'document') return route.fulfill({ contentType: 'text/html', body: html });
    if (url.pathname === '/qa/client-phone.bundle.js') return route.fulfill({ contentType: 'text/javascript', body: readFileSync(resolve(output, 'client-phone.bundle.js')) });
    if (url.pathname === `/api/projects/${projectId}/client-phone` && req.method() === 'PATCH') {
      const body = req.postDataJSON();
      assert.deepEqual(Object.keys(body).sort(), ['expectedMobile', 'mobile']);
      attempts.push(body);
      if (rejectNextSave) { rejectNextSave = false; return route.fulfill({ status: 409, json: { error: conflict } }); }
      assert.equal(body.expectedMobile, currentPhone);
      currentPhone = body.mobile;
      return route.fulfill({ json: { ok: true, client: { id: 'client-fixture', mobile: currentPhone } } });
    }
    if (url.pathname.startsWith('/api/') || !['GET', 'HEAD', 'OPTIONS'].includes(req.method())) { unexpected.push(req.method() + ' ' + url.pathname); return route.fulfill({ status: 405, json: { error: 'Unexpected API request' } }); }
    return route.continue();
  });
  await page.goto('/qa/client-phone');
  await expect(page).toHaveTitle(messages.app.title);
  const edit = () => page.getByRole('button', { name: term('Edit client phone number'), exact: true });
  const form = () => page.getByRole('form', { name: term('Edit client phone number'), exact: true });
  const input = () => form().getByRole('textbox', { name: term('Client phone number'), exact: true });
  const save = () => form().getByRole('button', { name: messages.common.saveChanges, exact: true });
  const cancel = () => form().getByRole('button', { name: messages.common.cancel, exact: true });
  await expect(edit()).toBeVisible();
  expect((await edit().boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await edit().click();
  await expect(input()).toHaveValue(originalPhone);
  await expect(input()).toHaveAttribute('type', 'tel');
  await expect(input()).toHaveAttribute('dir', 'ltr');
  await input().fill('07900000000'); await cancel().click();
  expect(attempts).toHaveLength(0);
  await expect(page.getByTestId('current-phone')).toHaveText(originalPhone);
  await edit().click(); await input().fill(''); await save().click();
  expect(await input().evaluate(node => (node as HTMLInputElement).validity.valueMissing)).toBe(true);
  expect(attempts).toHaveLength(0);
  await input().fill('123'); await save().click();
  await expect(page.getByRole('alert')).toHaveText(term(validation));
  expect(attempts).toHaveLength(0);
  const proposed = '07812345678';
  await input().fill(proposed);
  rejectNextSave = true; await save().click();
  await expect(page.getByRole('alert')).toHaveText(term(conflict));
  await expect(input()).toHaveValue(proposed);
  await expect(page.getByRole('status')).toHaveCount(0);
  await expect(page.getByTestId('current-phone')).toHaveText(originalPhone);
  await page.screenshot({ path: test.info().outputPath(`${locale}-client-phone-conflict.png`), fullPage: true });
  await save().click();
  await expect(form()).toHaveCount(0);
  await expect(page.getByRole('status')).toHaveText(term('Client phone number updated.'));
  await expect(page.getByTestId('current-phone')).toHaveText(proposed);
  await expect(page.getByTestId('current-phone')).toHaveAttribute('href', `tel:${proposed}`);
  expect(attempts).toEqual([{ mobile: proposed, expectedMobile: originalPhone }, { mobile: proposed, expectedMobile: originalPhone }]);
  await expect(page.getByRole('heading', { name: 'Separate project title', exact: true })).toBeVisible();
  await edit().click(); await expect(input()).toHaveValue(proposed);
  await input().fill('+9647801234567'); await save().click();
  await expect(form()).toHaveCount(0);
  expect(attempts[2]).toEqual({ mobile: '+9647801234567', expectedMobile: proposed });
  await edit().click(); await input().fill('07911111111');
  await page.evaluate(() => Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false }));
  await save().click();
  await expect(page.getByRole('alert')).toHaveText(term('Connect to the internet before changing the client phone number.'));
  expect(attempts).toHaveLength(3);
  await cancel().click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath(`${locale}-client-phone-updated.png`), fullPage: true });
  expect(errors).toEqual([]); expect(unexpected).toEqual([]);
});

test('Phone editor respects role, branch and project-log restrictions', async ({ page, context }) => {
  await context.addInitScript(() => localStorage.setItem('alumex_locale', 'en'));
  await context.route('**/qa/client-phone**', route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('.bundle.js')) return route.fulfill({ contentType: 'text/javascript', body: readFileSync(resolve(output, 'client-phone.bundle.js')) });
    return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html lang="en"><body><div id="root"></div><script src="/qa/client-phone.bundle.js"></script></body></html>' });
  });
  const edit = page.getByRole('button', { name: 'Edit client phone number', exact: true });
  for (const query of ['role=Outdoor%20Sales', 'role=CEO', 'role=Measurement%20Technician', 'actorBranch=Rasafa', 'projectBranch=Najaf', 'log=1']) {
    await page.goto(`/qa/client-phone?${query}`);
    await expect(page.getByRole('heading', { name: 'Separate project title', exact: true })).toBeVisible();
    await expect(edit).toHaveCount(0);
  }
  for (const role of ['Indoor Sales', 'Admin', 'Sales Manager']) {
    await page.goto(`/qa/client-phone?role=${encodeURIComponent(role)}`);
    await expect(edit).toBeVisible();
  }
  await page.goto('/qa/client-phone?empty=1');
  await edit.click();
  await expect(page.getByRole('textbox', { name: 'Client phone number', exact: true })).toHaveValue('');
});

test('Sales Manager phone editor is hidden in the offline workspace and available online', async ({ page, context }) => {
  const errors: string[] = [], unexpected: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await context.addInitScript(() => localStorage.setItem('alumex_locale', 'en'));
  await context.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== 'http://localhost:3003') { unexpected.push(req.method() + ' ' + url.hostname); return route.abort('blockedbyclient'); }
    if (req.resourceType() === 'document' && (url.pathname === '/offline' || url.pathname === '/qa/client-phone')) return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html lang="en"><body><div id="root"></div><script src="/qa/client-phone.bundle.js"></script></body></html>' });
    if (url.pathname === '/qa/client-phone.bundle.js') return route.fulfill({ contentType: 'text/javascript', body: readFileSync(resolve(output, 'client-phone.bundle.js')) });
    if (url.pathname.startsWith('/api/') || !['GET', 'HEAD', 'OPTIONS'].includes(req.method())) { unexpected.push(req.method() + ' ' + url.pathname); return route.fulfill({ status: 405, json: { error: 'Unexpected offline phone request' } }); }
    return route.continue();
  });
  await page.goto('/offline?role=Sales%20Manager');
  await expect(page.getByRole('heading', { name: 'Separate project title', exact: true })).toBeVisible();
  await expect(page.getByTestId('current-phone')).toHaveText(originalPhone);
  await expect(page.getByRole('button', { name: 'Edit client phone number', exact: true })).toHaveCount(0);
  await expect(page.getByRole('form', { name: 'Edit client phone number', exact: true })).toHaveCount(0);
  await page.goto('/qa/client-phone?role=Sales%20Manager');
  await page.getByRole('button', { name: 'Edit client phone number', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Client phone number', exact: true })).toHaveValue(originalPhone);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(errors).toEqual([]); expect(unexpected).toEqual([]);
});

test('Projects updates phone links for all visible projects of the client and preserves titles', async ({ page, context, request }) => {
  const secondProjectId = '22222222-2222-4222-8222-222222222222';
  const unrelatedProjectId = '33333333-3333-4333-8333-333333333333';
  const actor = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', role: 'Indoor Sales', name: 'Indoor employee', branch: 'Karkh' };
  const base = {
    client_id: 'client-fixture', client_name: 'Original client', branch: 'Karkh',
    project_number: 'PRJ-PHONE-FIRST', created_by: 'outdoor-employee', registeredBy: 'Outdoor employee',
    original_creator_role: 'Outdoor Sales', structure_readiness: 'ready', sales_status: 'quotation_in_progress',
    address: 'Baghdad, Mansour', phone: originalPhone, next_follow_up_at: null, project_notes: null,
    created_at: '2026-12-03T08:00:00Z', updated_at: '2026-12-03T08:00:00Z', assigned_outdoor_sales_id: null,
  };
  const projects = [
    { ...base, id: projectId, project_name: 'First project title' },
    { ...base, id: secondProjectId, project_number: 'PRJ-PHONE-SECOND', project_name: 'Second project title' },
    { ...base, id: unrelatedProjectId, client_id: 'unrelated-client', project_number: 'PRJ-UNRELATED', project_name: 'Unrelated project title' },
  ];
  const login = await request.get('/login');
  expect(login.status()).toBe(200);
  const styles = [...(await login.text()).matchAll(/<link[^>]*rel="stylesheet"[^>]*>/g)].map(match => match[0]).join('');
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${styles}<title>Alumex Quotation System</title></head><body><div id="root"></div><script src="/qa/client-phone-workspace.bundle.js"></script></body></html>`;
  const errors: string[] = [], unexpected: string[] = [], attempts: unknown[] = [];
  let workspaceReads = 0;
  let allowRefresh = false;
  const releases: Array<() => void> = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await context.addInitScript(() => { localStorage.setItem('alumex_locale', 'en'); Reflect.deleteProperty(Navigator.prototype, 'serviceWorker'); });
  await context.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.hostname !== 'localhost') { unexpected.push(req.method() + ' ' + url.hostname); return route.abort('blockedbyclient'); }
    if (url.pathname === '/projects' && req.resourceType() === 'document') return route.fulfill({ contentType: 'text/html', body: html });
    if (/^\/qa\/(?:client-phone-workspace|\d+)\.bundle\.js$/.test(url.pathname)) return route.fulfill({ contentType: 'text/javascript', body: readFileSync(resolve(output, url.pathname.slice('/qa/'.length))) });
    if (url.pathname === '/api/workspace' && req.method() === 'GET') {
      if (workspaceReads++ > 0 && !allowRefresh) await new Promise<void>(accept => releases.push(accept));
      return route.fulfill({ json: { actor, projects, indoorSales: [actor], outdoorSales: [] } });
    }
    if (url.pathname === '/api/offline' && req.method() === 'GET') return route.fulfill({ json: { actor, projects, indoorSales: [actor], outdoorSales: [], openings: [], queue: [], syncedAt: null } });
    if (url.pathname === '/api/shared-quotations' && req.method() === 'GET') return route.fulfill({ json: { projects: [] } });
    if (url.pathname === `/api/projects/${projectId}/client-phone` && req.method() === 'PATCH') {
      const body = req.postDataJSON();
      assert.deepEqual(body, { mobile: '07812345678', expectedMobile: originalPhone });
      attempts.push(body);
      for (const project of projects) if (project.client_id === 'client-fixture') project.phone = body.mobile;
      return route.fulfill({ json: { ok: true, client: { id: 'client-fixture', mobile: body.mobile } } });
    }
    if (/^\/api\/projects\/.+\/follow-ups$/.test(url.pathname)) return route.fulfill({ json: { project: projects.find(project => url.pathname.includes(project.id)), entries: [] } });
    if (url.pathname === '/api/notifications') return route.fulfill({ json: { notifications: [], userId: actor.id } });
    if (url.pathname.startsWith('/api/') || !['GET', 'HEAD', 'OPTIONS'].includes(req.method())) { unexpected.push(req.method() + ' ' + url.pathname); return route.fulfill({ status: 405, json: { error: 'Unexpected API request' } }); }
    return route.continue();
  });
  try {
    await page.goto('/projects');
    const first = page.locator(`#project-${projectId}`), second = page.locator(`#project-${secondProjectId}`), unrelated = page.locator(`#project-${unrelatedProjectId}`);
    await first.getByRole('button', { name: 'Edit client phone number', exact: true }).click();
    await first.getByRole('textbox', { name: 'Client phone number', exact: true }).fill('07812345678');
    await first.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(first.getByRole('status')).toHaveText('Client phone number updated.');
    await expect(first.locator('a[href="tel:07812345678"]').first()).toBeVisible();
    await expect(second.locator('a[href="tel:07812345678"]').first()).toBeVisible();
    await expect(unrelated.locator(`a[href="tel:${originalPhone}"]`).first()).toBeVisible();
    await expect(first.getByRole('heading', { name: 'First project title', exact: true })).toBeVisible();
    await expect(second.getByRole('heading', { name: 'Second project title', exact: true })).toBeVisible();
    expect(attempts).toHaveLength(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: test.info().outputPath('linked-project-client-phones.png'), fullPage: true });
    expect(errors).toEqual([]); expect(unexpected).toEqual([]);
  } finally {
    allowRefresh = true;
    releases.forEach(release => release());
  }
});

for (const locale of ['en', 'ar'] as const) for (const view of ['overview', 'dashboard'] as const) test(`${locale}: ${view} saves the client phone and preserves the current project view`, async ({ page, context, request }) => {
  const messages = JSON.parse(readFileSync(resolve(`messages/${locale}.json`), 'utf8'));
  const term = (value: string) => messages.terms[value] ?? value;
  const actor = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', role: 'Indoor Sales', name: 'Indoor employee', branch: 'Karkh' };
  const base = {
    id: projectId, client_id: 'client-fixture', client_name: 'Original client', project_name: 'First project title', branch: 'Karkh',
    project_number: 'PRJ-PHONE-FIRST', created_by: actor.id, registeredBy: 'Indoor employee',
    original_creator_role: 'Indoor Sales', structure_readiness: 'ready', sales_status: 'quotation_in_progress',
    address: 'Baghdad, Mansour', phone: originalPhone, next_follow_up_at: null, project_notes: 'Preserved project note',
    created_at: '2026-12-03T08:00:00Z', updated_at: '2026-12-03T08:00:00Z', assigned_outdoor_sales_id: null,
  };
  const secondId = '22222222-2222-4222-8222-222222222222';
  const projects = [base, { ...base, id: secondId, project_number: 'PRJ-PHONE-SECOND', project_name: 'Second project title' }];
  const overview = {
    section: 'overview', actor, project: base,
    client: { id: 'client-fixture', name: 'Original client', mobile: originalPhone, alternate_mobile: '07900000000',
      client_type: 'individual', company_name: null, address: 'Baghdad client address', preferred_language: locale,
      province: null, city: null, notes: 'Preserved client note', whatsapp: null, email: null },
    contacts: [], openings: [], flow: null, history: [], followUps: { project: base, entries: [] },
    measurementReports: [], sizeHistory: [], warnings: [], signedCopyAvailable: false, documentRevisions: [],
  };
  const login = await request.get('/login');
  expect(login.status()).toBe(200);
  const styles = [...(await login.text()).matchAll(/<link[^>]*rel="stylesheet"[^>]*>/g)].map(match => match[0]).join('');
  const html = `<!doctype html><html lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${styles}<title>Alumex Quotation System</title></head><body><div id="root"></div><script src="/qa/client-phone-integration.bundle.js"></script></body></html>`;
  const errors: string[] = [], unexpected: string[] = [], writes: unknown[] = [];
  let saved = false, allowRefresh = false;
  const releases: Array<() => void> = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await context.addInitScript(value => { localStorage.setItem('alumex_locale', value); Reflect.deleteProperty(Navigator.prototype, 'serviceWorker'); }, locale);
  await context.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== 'http://localhost:3003') { unexpected.push(req.method() + ' ' + url.hostname); return route.abort('blockedbyclient'); }
    if (req.resourceType() === 'document' && (url.pathname === '/dashboard' || url.pathname === `/projects/${projectId}`)) return route.fulfill({ contentType: 'text/html', body: html });
    if (/^\/qa\/(?:client-phone-integration|\d+)\.bundle\.js$/.test(url.pathname)) return route.fulfill({ contentType: 'text/javascript', body: readFileSync(resolve(output, url.pathname.slice('/qa/'.length))) });
    if (url.pathname === `/api/projects/${projectId}/client-phone` && req.method() === 'PATCH') {
      assert.deepEqual(req.postDataJSON(), { mobile: '07812345678', expectedMobile: originalPhone });
      writes.push(req.postDataJSON()); saved = true;
      for (const project of projects) project.phone = '07812345678';
      overview.client.mobile = '07812345678';
      return route.fulfill({ json: { ok: true, client: { id: 'client-fixture', mobile: '07812345678' } } });
    }
    if ((url.pathname === `/api/projects/${projectId}` || url.pathname === '/api/workspace') && req.method() === 'GET') {
      if (saved && !allowRefresh) await new Promise<void>(accept => releases.push(accept));
      return route.fulfill({ json: url.pathname === '/api/workspace' ? { actor, projects, indoorSales: [actor], outdoorSales: [] } : overview });
    }
    if (url.pathname === '/api/shared-quotations' && req.method() === 'GET') return route.fulfill({ json: { projects: [] } });
    if (url.pathname.endsWith('/follow-ups') && req.method() === 'GET') return route.fulfill({ json: { project: base, entries: [] } });
    if (url.pathname.startsWith('/api/') || !['GET', 'HEAD', 'OPTIONS'].includes(req.method())) { unexpected.push(req.method() + ' ' + url.pathname); return route.fulfill({ status: 405, json: { error: 'Unexpected integration request' } }); }
    return route.continue();
  });
  try {
    await page.goto(view === 'dashboard' ? '/dashboard' : `/projects/${projectId}`);
    const first = page.locator(`article[aria-labelledby="project-name-${projectId}"]`);
    const panel = view === 'overview' ? page.getByRole('region', { name: term('Client details'), exact: true }) : first;
    if (view === 'dashboard') {
      const filters = page.getByRole('region', { name: term('Project filters'), exact: true });
      await filters.locator('summary').click();
      await filters.getByRole('searchbox').fill('PRJ-PHONE-FIRST');
      await filters.locator('summary').click();
      await first.getByRole('button', { name: term('Project details'), exact: true }).click();
      await expect(first.getByText('Preserved project note', { exact: true })).toBeVisible();
      await expect(first.locator(`a[href="tel:${originalPhone}"]`)).toBeVisible();
    } else {
      await expect(panel.getByText(originalPhone, { exact: true })).toBeVisible();
      await expect(page.getByRole('tab', { name: term('Project overview'), exact: true })).toHaveAttribute('aria-selected', 'true');
    }
    await panel.getByRole('button', { name: term('Edit client phone number'), exact: true }).click();
    const form = panel.getByRole('form', { name: term('Edit client phone number'), exact: true });
    await form.getByRole('textbox', { name: term('Client phone number'), exact: true }).fill('07812345678');
    await form.getByRole('button', { name: messages.common.saveChanges, exact: true }).click();
    await expect(panel.getByRole('status')).toHaveText(term('Client phone number updated.'));
    await expect(form).toHaveCount(0);
    if (view === 'overview') {
      await expect(panel.getByText('07812345678', { exact: true })).toBeVisible();
      await expect(panel.getByText('07900000000', { exact: true })).toBeVisible();
      await expect(panel.getByText('Preserved client note', { exact: true })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'First project title', exact: true })).toBeVisible();
      await expect(page.getByRole('tab', { name: term('Project overview'), exact: true })).toHaveAttribute('aria-selected', 'true');
      await panel.getByRole('button', { name: term('Edit client phone number'), exact: true }).click();
      await expect(panel.getByRole('textbox', { name: term('Client phone number'), exact: true })).toHaveValue('07812345678');
      await panel.getByRole('button', { name: messages.common.cancel, exact: true }).click();
    } else {
      const filters = page.getByRole('region', { name: term('Project filters'), exact: true });
      await expect(filters.locator('details')).not.toHaveAttribute('open');
      await expect(filters.getByRole('searchbox', { includeHidden: true })).toHaveValue('PRJ-PHONE-FIRST');
      await expect(first.getByRole('button', { name: term('Project details'), exact: true })).toHaveAttribute('aria-expanded', 'true');
      await expect(first.locator('a[href="tel:07812345678"]')).toBeVisible();
      await expect(first.getByRole('heading')).toHaveText('First project title');
      await expect(first.getByText('Original client', { exact: true }).first()).toBeVisible();
      await filters.locator('summary').click();
      await filters.getByRole('searchbox').fill('');
      await filters.locator('summary').click();
      const second = page.locator(`article[aria-labelledby="project-name-${secondId}"]`);
      await second.getByRole('button', { name: term('Project details'), exact: true }).click();
      await expect(second.locator('a[href="tel:07812345678"]')).toBeVisible();
      await expect(second.getByRole('heading')).toHaveText('Second project title');
    }
    expect(writes).toEqual([{ mobile: '07812345678', expectedMobile: originalPhone }]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: test.info().outputPath(`${locale}-${view}-client-phone-saved.png`), fullPage: true });
    expect(errors).toEqual([]); expect(unexpected).toEqual([]);
  } finally {
    allowRefresh = true;
    releases.forEach(release => release());
  }
});
