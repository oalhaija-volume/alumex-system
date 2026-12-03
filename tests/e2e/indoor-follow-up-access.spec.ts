import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { expect, test, type APIRequestContext, type BrowserContext, type Page } from '@playwright/test';

// Browser connector unavailable: render the actual shell and workspace
// against local read-only fixtures. No account or business record is changed.
const production = process.cwd();
const output = resolve(`.next/cache/qa-indoor-follow-ups-${Date.now()}-${process.pid}`);
const localHeadless = resolve('.next/cache/qa-client-name/chrome-headless-shell-mac-arm64/chrome-headless-shell');
test.use({ serviceWorkers: 'block', video: 'off', launchOptions: { executablePath: existsSync(localHeadless) ? localHeadless : undefined } });
const actor = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', name: 'Indoor Sales access fixture', role: 'Indoor Sales', branch: 'Karkh' };
const project = {
  id: '11111111-1111-4111-8111-111111111111', project_name: 'Indoor follow-up access project', project_number: 'PRJ-202612-0100',
  address: 'Baghdad · Al Mansour', phone: '07701234567', branch: 'Karkh', created_by: actor.id, registeredBy: actor.name,
  original_creator_role: actor.role, structure_readiness: 'ready', sales_status: 'quotation_in_progress', status: 'Quotation',
  created_at: '2026-12-01T09:00:00.000Z', updated_at: '2026-12-02T09:00:00.000Z', next_follow_up_at: '2026-12-02T09:00:00.000Z',
  follow_up_owner_id: actor.id, followUpOwner: actor.name, follow_up_type: 'call', project_notes: 'Client asked to review the colour samples.',
};

test.beforeAll(async () => {
  test.setTimeout(60000);
  mkdirSync(output, { recursive: true });
  writeFileSync(resolve(output, 'entry.tsx'), `import React from 'react';import{createRoot}from'react-dom/client';import{I18nProvider}from'@/components/i18n/I18nProvider';import{RegistrationShell}from'@/components/intake/RegistrationShell';import{ProjectWorkspace}from'@/components/workflow/ProjectWorkspace';createRoot(document.getElementById('root')!).render(<I18nProvider><RegistrationShell role="Indoor Sales" userName="Indoor Sales access fixture">{window.location.pathname==='/mini-crm'?<ProjectWorkspace followUps/>:<h1>Indoor dashboard access fixture</h1>}</RegistrationShell></I18nProvider>);`);
  writeFileSync(resolve(output, 'navigation.ts'), 'export function usePathname(){return window.location.pathname;}export function useRouter(){return{push(path){window.location.assign(path);},refresh(){}};}');
  writeFileSync(resolve(output, 'loader.cjs'), "const ts=require('typescript');module.exports=function(source){return ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;};");
  const require = createRequire(resolve('package.json'));
  const { webpack } = require('next/dist/compiled/webpack/webpack');
  type Stats = { hasErrors(): boolean; toString(options: { all: boolean; errors: boolean }): string };
  await new Promise<void>((accept, reject) => webpack({ mode: 'production', target: 'web', context: production, devtool: false,
    entry: resolve(output, 'entry.tsx'), output: { path: output, filename: 'component.js' },
    resolve: { extensions: ['.tsx', '.ts', '.js', '.json'], alias: { '@': resolve(production, 'src'), 'next/navigation$': resolve(output, 'navigation.ts') } },
    module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: [resolve(output, 'loader.cjs')] }] },
    plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'production' }) })], optimization: { minimize: false }, performance: { hints: false },
  }, (error: Error | null, stats: Stats) => error ? reject(error) : stats.hasErrors() ? reject(new Error(stats.toString({ all: false, errors: true }))) : accept()));
});

async function mount(page: Page, context: BrowserContext, request: APIRequestContext, locale: 'en' | 'ar', failWorkspace = false) {
  const messages = JSON.parse(readFileSync(resolve(production, `messages/${locale}.json`), 'utf8'));
  const term = (key: string) => messages.terms[key] ?? key;
  const errors: string[] = [], unexpected: string[] = [];
  let sessionReads = 0, workspaceReads = 0, historyReads = 0;
  let workspaceUnavailable = failWorkspace;
  const snapshot = () => ({ actor, projects: [project], indoorSales: [actor], outdoorSales: [] });
  const login = await request.get('/login'); expect(login.status()).toBe(200);
  const styles = [...(await login.text()).matchAll(/<link[^>]*rel="stylesheet"[^>]*>/g)].map(match => match[0]).join('');
  expect(styles).not.toBe('');
  const html = `<!doctype html><html lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${styles}</head><body><div id="root"></div><script src="/qa/indoor-follow-ups.js"></script></body></html>`;
  await context.addInitScript(value => {
    localStorage.clear(); localStorage.setItem('alumex_locale', value);
    const registration = { active: { postMessage: () => {} } };
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: {
      controller: null, ready: Promise.resolve(registration), register: async () => registration,
      getRegistration: async () => undefined, getRegistrations: async () => [], addEventListener: () => {}, removeEventListener: () => {},
    } });
  }, locale);
  page.on('pageerror', error => errors.push(error.message));
  await context.route('**/*', route => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname;
    if (url.origin !== 'http://localhost:3003') { unexpected.push(req.method() + ' ' + url.origin); return route.abort('blockedbyclient'); }
    if (['/dashboard', '/mini-crm'].includes(path) && req.resourceType() === 'document') return route.fulfill({ contentType: 'text/html', body: html });
    if (path === '/qa/indoor-follow-ups.js') return route.fulfill({ contentType: 'text/javascript', body: readFileSync(resolve(output, 'component.js')) });
    if (/^\/qa\/\d+\.component\.js$/.test(path)) return route.fulfill({ contentType: 'text/javascript', body: readFileSync(resolve(output, path.slice('/qa/'.length))) });
    if (!['GET', 'HEAD'].includes(req.method())) { unexpected.push(req.method() + ' ' + path); return route.fulfill({ status: 405, json: { error: 'Business writes blocked' } }); }
    if (path === '/api/offline') {
      if (url.searchParams.has('session')) { sessionReads++; return route.fulfill({ json: { actor } }); }
      return route.fulfill({ json: { ...snapshot(), openings: [], queue: [], syncedAt: '2026-12-03T10:00:00Z' } });
    }
    if (path === '/api/offline/quotations') return route.fulfill({ json: { actor, downloadedAt: '2026-12-03T10:00:00Z', complete: true, nextCursor: null, catalog: [], quotations: [] } });
    if (path === '/api/workspace') {
      workspaceReads++;
      return workspaceUnavailable ? route.fulfill({ status: 500, json: { error: 'Unable to load projects.' } }) : route.fulfill({ json: snapshot() });
    }
    if (path === `/api/projects/${project.id}/follow-ups`) {
      historyReads++;
      return route.fulfill({ json: { project, entries: [{ id: 'history-entry', action: 'follow-up', note: 'Previous call confirmed the client wants blue aluminium.', recordedAt: '2026-12-02T09:00:00Z', recordedBy: actor.name, nextFollowUp: project.next_follow_up_at, followUpType: 'call', followUpOwner: actor.name }] } });
    }
    if (path === '/api/notifications') return route.fulfill({ json: { userId: actor.id, role: actor.role, notifications: [], unreadCount: 0 } });
    if (path.startsWith('/api/')) { unexpected.push(req.method() + ' ' + path); return route.fulfill({ status: 404, json: { error: 'Unexpected API blocked' } }); }
    return route.continue();
  });
  await page.goto('/dashboard');
  await expect(page.getByRole('heading', { name: 'Indoor dashboard access fixture', exact: true })).toBeVisible();
  return { term, errors, unexpected, recover: () => { workspaceUnavailable = false; }, sessionReads: () => sessionReads, workspaceReads: () => workspaceReads, historyReads: () => historyReads };
}

for (const locale of ['en', 'ar'] as const) test(`${locale}: Indoor Sales opens Follow-ups from navigation and views project history`, async ({ page, context, request }, info) => {
  const f = await mount(page, context, request, locale);
  const mobile = info.project.name === 'mobile-chromium';
  if (mobile) await page.getByRole('button', { name: locale === 'ar' ? 'القائمة الرئيسية' : 'Main menu', exact: true }).click();
  const followUps = page.locator('a[href="/mini-crm"]:visible');
  await expect(followUps).toHaveText(f.term('Follow-ups'));
  await expect(page.locator('a[href="/contract-sales"]')).toHaveCount(0);
  await expect(page.locator('a[href="/finance"]')).toHaveCount(0);
  await followUps.click();
  await expect(page).toHaveURL(/\/mini-crm$/);
  await expect(page.getByRole('heading', { name: f.term('Follow-ups'), exact: true })).toBeVisible();
  const row = page.locator(`#project-${project.id}`);
  await expect(row).toContainText(project.project_name);
  await row.getByRole('button', { name: f.term('Follow up'), exact: true }).click();
  const panel = page.getByRole('dialog', { name: project.project_name, exact: true });
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('textbox', { name: f.term('Follow-up note'), exact: true })).toBeVisible();
  await panel.getByRole('tab', { name: f.term('History'), exact: true }).click();
  await expect(panel).toContainText('Previous call confirmed the client wants blue aluminium.');
  expect(f.sessionReads()).toBeGreaterThanOrEqual(2);
  expect(f.workspaceReads()).toBeGreaterThanOrEqual(1);
  expect(f.historyReads()).toBeGreaterThanOrEqual(1);
  await page.screenshot({ path: info.outputPath(`${locale}-indoor-follow-up-access.png`), fullPage: false });
  expect(f.errors).toEqual([]); expect(f.unexpected).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: a project load failure does not deny Indoor Sales access and refresh recovers`, async ({ page, context, request }, info) => {
  const f = await mount(page, context, request, locale, true);
  if (info.project.name === 'mobile-chromium') await page.getByRole('button', { name: locale === 'ar' ? 'القائمة الرئيسية' : 'Main menu', exact: true }).click();
  await page.locator('a[href="/mini-crm"]:visible').click();
  await expect(page).toHaveURL(/\/mini-crm$/);
  await expect(page.getByRole('heading', { name: f.term('Follow-ups'), exact: true })).toBeVisible();
  await expect(page.getByRole('alert')).toContainText(f.term('Unable to load projects.'));
  await expect(page.getByText(f.term('Follow-ups could not be loaded. Refresh the page to try again.'), { exact: true })).toBeVisible();
  await expect(page.getByText(f.term('CRM access is limited to Indoor Sales and company leadership.'), { exact: true })).toHaveCount(0);
  await expect(page.locator('a[href="/contract-sales"]')).toHaveCount(0);
  await expect(page.locator('a[href="/finance"]')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath(`${locale}-indoor-follow-up-load-error.png`), fullPage: false });
  f.recover();
  await page.getByRole('button', { name: f.term('Refresh projects'), exact: true }).click();
  await expect(page.locator(`#project-${project.id}`)).toContainText(project.project_name);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: f.term('Follow-ups'), exact: true })).toBeVisible();
  expect(f.workspaceReads()).toBeGreaterThanOrEqual(2);
  expect(f.errors).toEqual([]); expect(f.unexpected).toEqual([]);
});
