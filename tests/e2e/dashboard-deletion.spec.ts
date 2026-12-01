import { expect, test, type Page } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import type { FieldState } from '../../src/lib/offline/types';
import en from '../../messages/en.json';
import ar from '../../messages/ar.json';

const localHeadless = resolve('.next/cache/qa-client-name/chrome-headless-shell-mac-arm64/chrome-headless-shell');
test.use({ serviceWorkers: 'block', video: 'off', launchOptions: { executablePath: existsSync(localHeadless) ? localHeadless : undefined } });
const projectId = '11111111-1111-4111-8111-111111111111';
let bundle = '', styles = '';

// Render the actual components with deterministic APIs, independently of login.
test.beforeAll(async ({ request }, testInfo) => {
  const directory = testInfo.outputPath('component');
  mkdirSync(directory, { recursive: true });
  const entry = resolve(directory, 'entry.tsx'), loader = resolve(directory, 'typescript-loader.cjs');
  const cssLoader = resolve(directory, 'css-loader.cjs'), fontMock = resolve(directory, 'font.ts');
  writeFileSync(entry, `import React from 'react';import {createRoot} from 'react-dom/client';import {I18nProvider} from '@/components/i18n/I18nProvider';import {SalesDashboard} from '@/components/workflow/SalesDashboard';import {AdminActivityLog} from '@/components/workflow/AdminActivityLog';createRoot(document.getElementById('root')!).render(<I18nProvider>{location.pathname==='/qa/activity-log'?<AdminActivityLog/>:<SalesDashboard/>}</I18nProvider>);`);
  writeFileSync(loader, `const ts=require('typescript');module.exports=function(source){return ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;};`);
  writeFileSync(fontMock, `export const Noto_Sans_Arabic=()=>({variable:'qa-dashboard-arabic'});`);
  writeFileSync(cssLoader, `const postcss=require('postcss');const local=require('next/dist/compiled/postcss-modules-local-by-default');const scope=require('next/dist/compiled/postcss-modules-scope');module.exports=function(source){const done=this.async();postcss([local(),scope({generateScopedName:name=>'qa_name_'+name})]).process(source,{from:this.resourcePath}).then(result=>{const names={};result.root.walkRules(':export',rule=>{rule.walkDecls(decl=>{names[decl.prop]=decl.value;});rule.remove();});done(null,'const style=document.createElement("style");style.textContent='+JSON.stringify(result.root.toString())+';document.head.appendChild(style);export default '+JSON.stringify(names)+';');},done);};`);
  const require = createRequire(resolve('package.json'));
  const { webpack } = require('next/dist/compiled/webpack/webpack');
  type Stats = { hasErrors(): boolean; toString(options: { all: boolean; errors: boolean }): string };
  await new Promise<void>((accept, reject) => webpack({ mode: 'production', target: 'web', context: process.cwd(), devtool: false,
    entry, output: { path: directory, filename: 'archive.js' },
    resolve: { extensions: ['.tsx', '.ts', '.js', '.json'], alias: { 'next/font/google': fontMock, '@': resolve('src') } },
    module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: [loader] }, { test: /\.module\.css$/, use: [cssLoader] }] },
    plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'production' }) }), new webpack.optimize.LimitChunkCountPlugin({ maxChunks: 1 })],
    optimization: { minimize: false }, performance: { hints: false },
  }, (error: Error | null, stats: Stats) => error ? reject(error) : stats.hasErrors()
    ? reject(new Error(stats.toString({ all: false, errors: true }))) : accept()));
  bundle = readFileSync(resolve(directory, 'archive.js'), 'utf8');
  const login = await request.get('/login');
  expect(login.status()).toBe(200);
  styles = [...(await login.text()).matchAll(/<link[^>]*rel="stylesheet"[^>]*>/g)].map(match => match[0]).join('');
});

async function component(page: Page, locale: 'en' | 'ar' = 'en') {
  await page.addInitScript(locale => localStorage.setItem('alumex_locale', locale), locale);
  await page.route('**/*', route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== 'http://localhost:3003') return route.abort('blockedbyclient');
    if ((url.pathname === '/offline' || url.pathname === '/qa/activity-log') && request.resourceType() === 'document') return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${styles}</head><body><div id="root"></div><script src="/qa/archive.js"></script></body></html>` });
    if (url.pathname === '/qa/archive.js') return route.fulfill({ contentType: 'text/javascript', body: bundle });
    return route.continue();
  });
}

async function dashboard(page: Page, { role = 'Admin', pending = false, failure = false } = {}) {
  await component(page);
  const actor = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', name: 'Employee', role, ...(role === 'Indoor Sales' ? { branch: 'Karkh' as const } : {}) };
  const state: FieldState = { actor, projects: [{
    id: projectId, project_name: 'Mansour residence', project_number: 'PRJ-DELETE-TEST', branch: 'Karkh',
    structure_readiness: 'ready', sales_status: 'new_lead', address: 'Baghdad', phone: '07700000000',
    created_by: actor.id, registeredBy: actor.name, created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    next_follow_up_at: null, project_notes: null, pending,
  }], indoorSales: [], outdoorSales: [], queue: [], openings: [], syncedAt: null };
  const writes: unknown[] = [];
  await page.route('**/api/outdoor-sales-coverage', route => route.fulfill({ json: { asOf: '2026-10-22T09:00:00Z', staff: [] } }));
  await page.route('**/api/offline*', route => route.fulfill({ json: state }));
  await page.route('**/api/shared-quotations', route => route.fulfill({ json: { projects: [] } }));
  await page.route('**/api/workspace*', route => {
    if (route.request().method() !== 'DELETE') return route.fulfill({ json: state });
    writes.push(route.request().postDataJSON());
    if (failure) return route.fulfill({ status: 409, json: { error: 'Unable to delete this project. Refresh and try again.' } });
    state.projects = [];
    return route.fulfill({ json: { ok: true, archived: true } });
  });
  await page.goto('/offline?path=/dashboard');
  await page.evaluate(async state => {
    localStorage.setItem('alumex-field-active', state.actor.id);
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('alumex-field-v1', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('accounts');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result, tx = db.transaction('accounts', 'readwrite');
        tx.objectStore('accounts').put(state, state.actor.id);
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => reject(tx.error);
      };
    });
    window.dispatchEvent(new Event('field-change'));
  }, state);
  await expect(page.getByRole('heading', { name: 'Mansour residence', exact: true })).toBeVisible();
  return writes;
}

test('Admin cancels, then deletes a project from the dashboard and counts update', async ({ page }) => {
  const writes = await dashboard(page);
  const remove = page.getByRole('button', { name: 'Delete project', exact: true });
  page.once('dialog', dialog => { expect(dialog.message()).toContain('PRJ-DELETE-TEST'); void dialog.dismiss(); });
  await remove.click();
  expect(writes).toEqual([]);
  await expect(page.locator('article')).toHaveCount(1);
  page.once('dialog', dialog => { expect(dialog.message()).toContain('only an Admin can restore it.'); void dialog.accept(); });
  await remove.click();
  await expect(page.getByRole('status').filter({ hasText: 'Project deleted.' })).toBeVisible();
  await expect(page.locator('article')).toHaveCount(0);
  expect(writes).toEqual([{ projectId, confirmed: true }]);
  await expect(page.getByRole('region', { name: 'Project overview', exact: true }).getByRole('button', { name: /Total projects/ })).toContainText('0');
});

test('failed deletion retains the project and reports the error', async ({ page }) => {
  await dashboard(page, { failure: true });
  page.once('dialog', dialog => void dialog.accept());
  await page.getByRole('button', { name: 'Delete project', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Unable to delete this project.' })).toBeVisible();
  await expect(page.locator('article')).toHaveCount(1);
});

test('projects pending synchronization cannot be deleted', async ({ page }) => {
  const writes = await dashboard(page, { pending: true });
  await expect(page.getByRole('button', { name: 'Delete project', exact: true })).toBeDisabled();
  await expect(page.getByText('Sync saved changes before deleting.', { exact: true })).toBeVisible();
  expect(writes).toEqual([]);
});

test('Indoor Sales can delete a project and receives recoverable deletion feedback', async ({ page }) => {
  const writes = await dashboard(page, { role: 'Indoor Sales' });
  page.once('dialog', dialog => { expect(dialog.message()).toContain('data and files will be archived'); void dialog.accept(); });
  await page.getByRole('button', { name: 'Delete project', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'An Admin can restore it from the activity log.' })).toBeVisible();
  await expect(page.locator('article')).toHaveCount(0);
  expect(writes).toEqual([{ projectId, confirmed: true }]);
});

for (const role of ['Sales Manager', 'Sales Director', 'CEO', 'Company Owner']) test(`${role} has no project delete action`, async ({ page }) => {
  await dashboard(page, { role });
  await expect(page.getByRole('button', { name: 'Delete project', exact: true })).toHaveCount(0);
});

for (const locale of ['en', 'ar'] as const) test(`Admin activity log filters and restores archived projects in ${locale}`, async ({ page }) => {
  await component(page, locale);
  const text = (locale === 'ar' ? ar : en).activityLog;
  let archived = true, fails = true;
  const reads: URLSearchParams[] = [], writes: unknown[] = [];
  const event = { id: '1', actor_id: 'employee-id', actor_role: 'Indoor Sales', actor_name: 'Rana رنا', action: 'project_deleted', entity_type: 'project', entity_id: projectId, project_id: projectId, project_label: 'PRJ-DELETE-TEST · Mansour المنصور', changed_fields: [], created_at: '2026-12-01T09:00:00Z' };
  await page.route('**/api/admin/activity-log*', route => {
    if (route.request().method() === 'POST') {
      writes.push(route.request().postDataJSON());
      if (fails) { fails = false; return route.fulfill({ status: 409, json: { error: 'Unable to restore this project. Refresh and try again.' } }); }
      archived = false;
      return route.fulfill({ json: { ok: true } });
    }
    const params = new URL(route.request().url()).searchParams;
    reads.push(params);
    return route.fulfill({ json: { events: params.get('archived') === 'true' && !archived ? [] : [{ ...event, project_archived_at: archived ? event.created_at : null }], hasMore: false } });
  });
  await page.goto('/qa/activity-log');
  await expect(page.getByRole('heading', { name: text.title })).toBeVisible();
  await expect(page.getByText('Rana رنا', { exact: true })).toBeVisible();
  const restore = page.getByRole('button', { name: text.restoreProject.replace('{project}', event.project_label) });
  await expect(restore).toBeVisible();
  page.once('dialog', dialog => void dialog.dismiss());
  await restore.click();
  expect(writes).toEqual([]);
  page.once('dialog', dialog => void dialog.accept());
  await restore.click();
  await expect(page.getByRole('alert').first()).toBeVisible();
  await expect(restore).toBeVisible();
  await page.getByRole('searchbox', { name: text.search }).fill('Rana');
  await expect.poll(() => reads.some(params => params.get('q') === 'Rana')).toBe(true);
  await page.getByRole('combobox', { name: text.action, exact: true }).selectOption('project_deleted');
  await expect.poll(() => reads.some(params => params.get('action') === 'project_deleted')).toBe(true);
  await page.getByRole('checkbox', { name: text.deletedOnly }).check();
  await expect.poll(() => reads.some(params => params.get('archived') === 'true')).toBe(true);
  page.once('dialog', dialog => { expect(dialog.message()).toContain(event.project_label); void dialog.accept(); });
  await restore.click();
  await expect(page.getByRole('status').filter({ hasText: text.restored.replace('{project}', event.project_label) })).toBeVisible();
  await expect(restore).toHaveCount(0);
  await expect(page.getByText(text.empty, { exact: true })).toBeVisible();
  expect(writes).toEqual([{ projectId, confirmed: true }, { projectId, confirmed: true }]);
  await page.getByRole('checkbox', { name: text.deletedOnly }).uncheck();
  await expect(page.getByRole('link', { name: event.project_label })).toHaveAttribute('href', `/projects/${projectId}`);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
