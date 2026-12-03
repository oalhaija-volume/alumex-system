import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { expect, test, type APIRequestContext, type BrowserContext, type Page, type Route } from '@playwright/test';
import type { AppRole } from '../../src/lib/auth/roles';
import type { FieldState } from '../../src/lib/offline/types';
import type { OfflineQuotationData } from '../../src/lib/offline/quotationTypes';

// Browser connector unavailable. Render the actual shell, connection gate and
// transports with local fixtures; external requests and business writes are blocked.
const source = process.cwd();
const output = resolve(`.next/cache/qa-online-only-${Date.now()}-${process.pid}`);
const localHeadless = resolve('.next/cache/qa-client-name/chrome-headless-shell-mac-arm64/chrome-headless-shell');
test.use({ serviceWorkers: 'block', video: 'off', launchOptions: { executablePath: existsSync(localHeadless) ? localHeadless : undefined } });
const employee = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const privateProject = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const privateTitle = 'Confidential legacy quotation project';
const privateNote = 'Confidential legacy quotation conflict';
const privateTotal = 987654321;
const roles: AppRole[] = ['Outdoor Sales', 'Indoor Sales', 'Admin', 'Branch Manager', 'Operations Manager', 'HR', 'Finance Manager'];
const rolePath = (role: AppRole) => role === 'Finance Manager' ? '/finance' : role === 'Operations Manager' ? '/operations' : role === 'HR' ? '/hr' : '/dashboard';

test.beforeAll(async () => {
  test.setTimeout(60000); mkdirSync(output, { recursive: true });
  writeFileSync(resolve(output, 'entry.tsx'), `import React,{useState}from'react';import{createRoot}from'react-dom/client';import{I18nProvider}from'@/components/i18n/I18nProvider';import{RegistrationShell}from'@/components/intake/RegistrationShell';import{OfflineWorkspace}from'@/components/offline/OfflineWorkspace';import{fieldFetch}from'@/lib/offline/client';import{OutdoorIntake}from'@/components/intake/OutdoorIntake';const role=new URLSearchParams(location.search).get('role')??'Outdoor Sales';function Content(){const[status,setStatus]=useState('');return <section><h1>Connected workspace fixture</h1><label>Fixture project name<input name="projectName"/></label><button onClick={async()=>{const response=await fieldFetch('/api/sales-intake',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({registrationActorId:'${employee}',client:{clientName:'Server confirmed project'},project:{structureReadiness:'not_ready'}})});const data=await response.json();setStatus(response.ok?'Server confirmed: '+data.projectId:data.error);}}>Save project fixture</button><p data-testid="save-result">{status}</p></section>;}createRoot(document.getElementById('root')!).render(<I18nProvider>{location.pathname==='/offline'?<OfflineWorkspace/>:<RegistrationShell role={role} mobileOutdoor={role==='Outdoor Sales'&&/Android|iPhone/.test(navigator.userAgent)} userName="Online employee">{new URLSearchParams(location.search).get('mode')==='intake'?<OutdoorIntake initialEmployeeState={{actor:{id:'${employee}',name:'Online employee',role,branch:'Rasafa',outdoorRotationStartBranch:'Rasafa'},outdoorSales:[]}}/>:<Content/>}</RegistrationShell>}</I18nProvider>);`);
  writeFileSync(resolve(output, 'navigation.ts'), 'export function usePathname(){return window.location.pathname;}export function useRouter(){return{push(path){window.location.assign(path);},refresh(){}};}');
  writeFileSync(resolve(output, 'location.tsx'), "export function ProjectLocationPicker({onChange,onSearchSelect}){return <button type=\"button\" onClick={()=>{onChange({latitude:33.3152,longitude:44.3661});onSearchSelect('QA Baghdad address');}}>Choose fixture site</button>;}");
  writeFileSync(resolve(output, 'loader.cjs'), "const ts=require('typescript');module.exports=function(source){return ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;};");
  const require = createRequire(resolve('package.json'));
  const { webpack } = require('next/dist/compiled/webpack/webpack');
  type Stats = { hasErrors(): boolean; toString(options: { all: boolean; errors: boolean }): string };
  await new Promise<void>((accept, reject) => webpack({ mode: 'production', target: 'web', context: source, devtool: false,
    entry: resolve(output, 'entry.tsx'), output: { path: output, filename: 'workspace.js' },
    resolve: { extensions: ['.tsx', '.ts', '.js', '.json'], alias: { '@/components/projects/ProjectLocationPicker$': resolve(output, 'location.tsx'), '@': resolve(source, 'src'), 'next/navigation$': resolve(output, 'navigation.ts') } },
    module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: [resolve(output, 'loader.cjs')] }] },
    plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'production' }) })], optimization: { minimize: false }, performance: { hints: false },
  }, (error: Error | null, stats: Stats) => error ? reject(error) : stats.hasErrors() ? reject(new Error(stats.toString({ all: false, errors: true }))) : accept()));
});

type RetainedMode = 'denied' | 'allowed' | 'prices' | 'mismatched-actor' | 'deferred-access';
async function fixture(page: Page, context: BrowserContext, request: APIRequestContext, role: AppRole, locale: 'en' | 'ar', initialOffline = false, retained?: RetainedMode) {
  const messages = JSON.parse(readFileSync(resolve(source, `messages/${locale}.json`), 'utf8'));
  const term = (key: string) => messages.terms[key] ?? key;
  const text = (key: string) => {
    let value: unknown = messages;
    for (const part of key.split('.')) value = value && typeof value === 'object' ? Reflect.get(value, part) : undefined;
    return typeof value === 'string' ? value : key;
  };
  const actor = { id: employee, name: 'Online employee', role, branch: 'Rasafa', outdoorRotationStartBranch: role === 'Outdoor Sales' ? 'Rasafa' : null, outdoorTeamMemberIds: [employee] };
  const retainedBranch = ['Outdoor Sales', 'Branch Manager', 'Finance Manager'].includes(role) ? 'Karkh' as const : 'Rasafa' as const;
  const quotation: OfflineQuotationData = { project: { id: privateProject, project_name: privateTitle, project_number: 'PRJ-CONFIDENTIAL', address: null,
    branch: retainedBranch, created_by: employee, sales_status: 'quotation_in_progress' }, client: { name: 'Confidential legacy client', mobile: null }, openings: [], catalog: [], history: [],
    flow: { project_id: privateProject, revision: 1, stage: 'quotation', quotation: { lines: [], total: privateTotal, currency: 'IQD', createdAt: '2026-12-01T08:00:00Z', preparedBy: 'Legacy employee' }, contract: null, evidence: null, signed_at: null } };
  const operation = { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', userId: employee, projectId: privateProject, recordedAt: '2026-12-01T08:00:00Z',
    body: { action: 'save' }, base: quotation, draft: quotation, status: 409, conflict: true, error: privateNote };
  const seed: FieldState | null = retained ? { actor: { id: employee, name: 'Legacy employee', role: 'Sales Manager', branch: retainedBranch }, projects: [{ id: privateProject,
    project_number: 'PRJ-CONFIDENTIAL', project_name: privateTitle, client_name: 'Confidential legacy client', branch: retainedBranch,
    address: null, phone: null, structure_readiness: 'ready', sales_status: 'quotation_in_progress', next_follow_up_at: null, project_notes: null,
    created_at: '2026-12-01T08:00:00Z', created_by: employee, registeredBy: 'Legacy employee', updated_at: '2026-12-01T08:00:00Z' }], openings: [], queue: [], syncedAt: null,
    quotations: { entries: [{ projectId: privateProject, data: quotation, available: true, downloadedAt: '2026-12-01T08:00:00Z' }], queue: [operation],
      archived: [{ operation: { ...operation, id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee' }, archivedAt: '2026-12-01T09:00:00Z', reason: 'Legacy retained draft' }], downloadedAt: '2026-12-01T08:00:00Z' } } : null;
  const errors: string[] = [], unexpected: string[] = [], calls: string[] = [];
  let sessionAvailable = true, rejectSave = false, writes = 0;
  let holdSave = false, heldSave: Route | null = null;
  const saveBodies: unknown[] = [];
  let permissionsRevoked = false, revokedPermissionReads = 0;
  const heldPermissions: Route[] = [];
  const login = await request.get('/login'); expect(login.status()).toBe(200);
  const styles = [...(await login.text()).matchAll(/<link[^>]*rel="stylesheet"[^>]*>/g)].map(match => match[0]).join(''); expect(styles).not.toBe('');
  const html = `<!doctype html><html lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${styles}</head><body><div id="root"></div><script src="/qa/online-only.js"></script></body></html>`;
  await context.addInitScript(({ locale, initialOffline, seed }) => {
    localStorage.clear(); localStorage.setItem('alumex_locale', locale);
    if (seed) {
      localStorage.setItem('alumex-field-active', seed.actor.id);
      Object.defineProperty(window, '__qaLegacyResponses', { value: 0, writable: true });
      const originalFetch = window.fetch.bind(window);
      window.fetch = async (...args: Parameters<typeof fetch>) => {
        const response = await originalFetch(...args);
        if (response.headers.get('X-QA-Legacy-Permission') === 'old') {
          await response.clone().text();
          Reflect.set(window, '__qaLegacyResponses', Number(Reflect.get(window, '__qaLegacyResponses')) + 1);
        }
        return response;
      };
      const ready = new Promise<void>((resolve, reject) => {
        const opening = indexedDB.open('alumex-field-v1', 1);
        opening.onupgradeneeded = () => opening.result.createObjectStore('accounts');
        opening.onerror = () => reject(opening.error);
        opening.onsuccess = () => {
          const db = opening.result, transaction = db.transaction('accounts', 'readwrite');
          transaction.objectStore('accounts').put(seed, seed.actor.id);
          transaction.oncomplete = () => { db.close(); resolve(); };
          transaction.onerror = () => { db.close(); reject(transaction.error); };
        };
      });
      Object.defineProperty(window, '__qaSeedReady', { value: ready });
    }
    const registrations: string[] = [];
    Object.defineProperty(window, '__qaWorkerRegistrations', { value: registrations });
    const registration = { active: { postMessage() {} }, update: async () => undefined };
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { controller: null, ready: Promise.resolve(registration),
      register: async (path: string) => { registrations.push(path); return registration; }, getRegistration: async () => registration,
      getRegistrations: async () => [registration], addEventListener() {}, removeEventListener() {} } });
    if (initialOffline) Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
  }, { locale, initialOffline, seed });
  page.on('pageerror', error => errors.push(error.message));
  await context.route('**/*', route => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname;
    if (url.origin !== 'http://localhost:3003') { unexpected.push(req.method() + ' ' + url.origin); return route.abort('blockedbyclient'); }
    if (req.resourceType() === 'document' && ['/dashboard', '/finance', '/operations', '/hr', '/offline', '/projects', '/intake'].includes(path)) return route.fulfill({ contentType: 'text/html', body: html });
    if (path === '/qa/online-only.js') return route.fulfill({ contentType: 'text/javascript', body: readFileSync(resolve(output, 'workspace.js')) });
    if (/^\/qa\/\d+\.workspace\.js$/.test(path)) return route.fulfill({ contentType: 'text/javascript', body: readFileSync(resolve(output, path.slice('/qa/'.length))) });
    if (path.startsWith('/api/')) calls.push(req.method() + ' ' + path + url.search);
    if (path === '/api/auth/session') {
      if (seed) return page.evaluate(() => Reflect.get(window, '__qaSeedReady')).then(() => sessionAvailable ? route.fulfill({ json: { actor } }) : route.fulfill({ status: 503, json: { error: 'Unable to verify permissions.' } }));
      return sessionAvailable ? route.fulfill({ json: { actor } }) : route.fulfill({ status: 503, json: { error: 'Unable to verify permissions.' } });
    }
    if (retained && path === '/api/offline' && url.searchParams.has('session')) return route.fulfill({ json: { actor } });
    if (retained && path === `/api/sales-flow/${privateProject}` && req.method() === 'GET') {
      if (retained === 'deferred-access') {
        if (!permissionsRevoked) { heldPermissions.push(route); return; }
        revokedPermissionReads++; return route.fulfill({ status: 403, json: { error: 'Quotation access changed.' } });
      }
      return retained === 'denied'
        ? route.fulfill({ status: 403, json: { error: 'Quotation access changed.' } })
        : route.fulfill({ json: { quotationAccess: retained === 'prices' ? 'prices' : 'full' }, headers: { 'X-Alumex-Actor': retained === 'mismatched-actor' ? 'another-employee' : employee } });
    }
    if (path === '/api/workspace' && req.method() === 'GET') return route.fulfill({ json: { actor, projects: [], indoorSales: [], outdoorSales: [] } });
    if (path === '/api/contract-sales' && req.method() === 'HEAD') return route.fulfill({ status: role === 'Admin' ? 200 : 403 });
    if (path === '/api/notifications' && req.method() === 'GET') return route.fulfill({ json: { userId: employee, role, notifications: [], unreadCount: 0 } });
    if (path === '/api/sales-intake' && req.method() === 'POST') {
      writes++;
      saveBodies.push(req.postDataJSON());
      if (holdSave) { heldSave = route; return; }
      if (rejectSave) return route.abort('failed');
      return route.fulfill({ status: 201, json: { projectId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd' } });
    }
    if (path.startsWith('/api/') || !['GET', 'HEAD'].includes(req.method())) { unexpected.push(req.method() + ' ' + path); return route.fulfill({ status: 405, json: { error: 'Unexpected request blocked' } }); }
    return route.continue();
  });
  return { term, text, errors, unexpected, calls, writes: () => writes, rejectSession: () => { sessionAvailable = false; }, restoreSession: () => { sessionAvailable = true; }, rejectSave: () => { rejectSave = true; },
    saveBodies, holdSave: () => { holdSave = true; }, releaseSave: async () => { if (!heldSave) throw new Error('No held registration request'); await heldSave.fulfill({ status: 201, json: { projectId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd' } }); heldSave = null; },
    heldPermissions: () => heldPermissions.length, revokedPermissionReads: () => revokedPermissionReads,
    changeBranchAndRevoke: () => { actor.branch = 'Karkh'; permissionsRevoked = true; },
    releasePermissions: async () => {
      const routes = heldPermissions.splice(0);
      await Promise.all(routes.map(route => route.fulfill({ json: { quotationAccess: 'full' }, headers: { 'X-Alumex-Actor': employee, 'X-QA-Legacy-Permission': 'old' } })));
      return routes.length;
    } };
}

async function noOfflineControls(page: Page) {
  await expect(page.locator('a[href^="/offline"]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^(Refresh projects|Refresh|تحديث المشاريع|تحديث)$/, includeHidden: true })).toHaveCount(0);
  await expect(page.getByText(/Offline saving ready|Device workspace|Saved data ready|Online only|Preparing offline storage|الحفظ دون اتصال|مساحة عمل الجهاز/i)).toHaveCount(0);
}

for (const locale of ['en', 'ar'] as const) for (const role of roles) test(`${locale}: ${role} requires live connection on every workspace`, async ({ page, context, request }, info) => {
  const f = await fixture(page, context, request, role, locale);
  await page.goto(`${rolePath(role)}?role=${encodeURIComponent(role)}`);
  await expect(page.getByRole('heading', { name: 'Connected workspace fixture', exact: true })).toBeVisible();
  await noOfflineControls(page);
  if (locale === 'ar' && role === 'Admin' && info.project.name === 'mobile-chromium') await page.screenshot({ path: info.outputPath('ar-Admin-connected-no-refresh-toolbar.png'), fullPage: false });
  expect(f.calls.some(call => call === 'GET /api/auth/session')).toBe(true);
  expect(await page.evaluate(() => Reflect.get(window, '__qaWorkerRegistrations'))).toContain('/sw.js');
  if (role === 'Finance Manager') {
    await expect(page.locator('a[href="/mini-crm"]')).toHaveCount(0);
    await expect(page.locator('a[href="/contract-sales"]')).toHaveCount(0);
    expect(f.calls.some(call => call.includes('/api/workspace'))).toBe(false);
  }
  if (role === 'Outdoor Sales') await expect(page.getByRole('navigation', { name: f.term('Outdoor Sales workspace') })).toBeVisible();
  await context.setOffline(true);
  await expect(page.getByRole('heading', { name: f.term('Internet connection required.'), exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Connected workspace fixture', exact: true })).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Fixture project name', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Save project fixture', exact: true })).toHaveCount(0);
  await noOfflineControls(page); expect(f.writes()).toBe(0);
  if (role === 'Outdoor Sales' || role === 'Finance Manager') await page.screenshot({ path: info.outputPath(`${locale}-${role.replaceAll(' ', '-')}-connection-required.png`), fullPage: false });
  await context.setOffline(false);
  await expect(page.getByRole('heading', { name: 'Connected workspace fixture', exact: true })).toBeVisible();
  await noOfflineControls(page);
  expect(f.calls.some(call => call.startsWith('GET /api/offline'))).toBe(false);
  expect(f.errors).toEqual([]); expect(f.unexpected).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: failed session verification blocks work until retry succeeds`, async ({ page, context, request }) => {
  const f = await fixture(page, context, request, 'Outdoor Sales', locale);
  f.rejectSession();
  await page.goto('/dashboard?role=Outdoor%20Sales');
  await expect(page.getByRole('heading', { name: f.term('Internet connection required.'), exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Connected workspace fixture', exact: true })).toHaveCount(0);
  f.restoreSession();
  await page.getByRole('button', { name: f.term('Try again'), exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Connected workspace fixture', exact: true })).toBeVisible();
  await noOfflineControls(page); expect(f.errors).toEqual([]); expect(f.unexpected).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: a lost registration request cannot report an offline save`, async ({ page, context, request }) => {
  const f = await fixture(page, context, request, 'Outdoor Sales', locale);
  await page.goto('/dashboard?role=Outdoor%20Sales');
  await expect(page.getByRole('heading', { name: 'Connected workspace fixture', exact: true })).toBeVisible();
  f.rejectSave();
  await page.getByRole('button', { name: 'Save project fixture', exact: true }).click();
  await expect(page.getByText(/Server confirmed:/)).toHaveCount(0);
  await expect.poll(f.writes).toBe(1);
  const queued = await page.evaluate(async () => {
    const databases = await indexedDB.databases();
    if (!databases.some(database => database.name === 'alumex-field-v1')) return 0;
    return new Promise<number>((resolve, reject) => {
      const open = indexedDB.open('alumex-field-v1', 1);
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const request = db.transaction('accounts', 'readonly').objectStore('accounts').get('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
        request.onsuccess = () => { resolve(request.result?.queue?.length ?? 0); db.close(); };
        request.onerror = () => { reject(request.error); db.close(); };
      };
    });
  });
  expect(queued).toBe(0); expect(f.errors).toEqual([]); expect(f.unexpected).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: the retired device workspace exposes no offline forms`, async ({ page, context, request }) => {
  const f = await fixture(page, context, request, 'Outdoor Sales', locale, true);
  await page.goto('/offline?path=%2Fintake&role=Outdoor%20Sales');
  await expect(page.getByRole('heading', { name: f.term('Internet connection required.'), exact: true })).toBeVisible();
  await expect(page.getByRole('textbox')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Save project fixture', exact: true })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Connected workspace fixture', exact: true })).toHaveCount(0);
  await noOfflineControls(page); expect(f.writes()).toBe(0);
  expect(f.errors).toEqual([]); expect(f.unexpected).toEqual([]);
});

async function retainedQuotation(page: Page) {
  return page.evaluate(() => new Promise<{ queueCount: number; archiveCount: number; projectName: string; total: number }>((resolve, reject) => {
    const open = indexedDB.open('alumex-field-v1', 1);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result, request = db.transaction('accounts', 'readonly').objectStore('accounts').get('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
      request.onerror = () => { reject(request.error); db.close(); };
      request.onsuccess = () => {
        const saved = request.result;
        resolve({ queueCount: saved.quotations.queue.length, archiveCount: saved.quotations.archived.length,
          projectName: saved.quotations.queue[0].draft.project.project_name, total: saved.quotations.queue[0].draft.flow.quotation.total });
        db.close();
      };
    };
  }));
}

const deniedLegacy: Array<{ role: AppRole; mode: RetainedMode }> = [
  { role: 'Outdoor Sales', mode: 'denied' }, { role: 'Branch Manager', mode: 'denied' }, { role: 'Finance Manager', mode: 'denied' },
  { role: 'Sales Manager', mode: 'denied' }, { role: 'Sales Manager', mode: 'mismatched-actor' }, { role: 'Indoor Sales', mode: 'prices' },
];
for (const locale of ['en', 'ar'] as const) for (const { role, mode } of deniedLegacy) test(`${locale}: legacy recovery privacy ${role} ${mode} hides cached quotations`, async ({ page, context, request }) => {
  const f = await fixture(page, context, request, role, locale, false, mode);
  await page.goto(`${rolePath(role)}?role=${encodeURIComponent(role)}`);
  await expect(page.getByRole('heading', { name: 'Connected workspace fixture', exact: true })).toBeVisible();
  if (['Outdoor Sales', 'Sales Manager', 'Indoor Sales'].includes(role)) await expect(page.getByText(f.term('1 saved change from this account needs syncing or review.'), { exact: true })).toBeVisible();
  if (['Sales Manager', 'Indoor Sales'].includes(role)) await expect.poll(() => f.calls.filter(call => call === `GET /api/sales-flow/${privateProject}`).length).toBeGreaterThanOrEqual(1);
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await expect(page.locator('body')).not.toContainText(privateTitle);
  await expect(page.locator('body')).not.toContainText('Confidential legacy client');
  await expect(page.locator('body')).not.toContainText(privateNote);
  await expect(page.locator('body')).not.toContainText(String(privateTotal));
  await expect(page.getByRole('button', { name: f.term('Download saved quotation draft'), exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: f.term('Review latest quotation'), exact: true })).toHaveCount(0);
  expect(await retainedQuotation(page)).toEqual({ queueCount: 1, archiveCount: 1, projectName: privateTitle, total: privateTotal });
  expect(f.calls.some(call => call === `POST /api/sales-flow/${privateProject}`)).toBe(false);
  expect(f.errors).toEqual([]); expect(f.unexpected).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: legacy recovery privacy permits only a freshly authorized quotation`, async ({ page, context, request }) => {
  const f = await fixture(page, context, request, 'Sales Manager', locale, false, 'allowed');
  await page.goto('/dashboard?role=Sales%20Manager');
  await expect(page.getByRole('heading', { name: 'Connected workspace fixture', exact: true })).toBeVisible();
  await expect(page.getByText(f.term('1 saved change from this account needs syncing or review.'), { exact: true })).toBeVisible();
  await expect(page.locator('body')).toContainText(privateTitle);
  await expect(page.getByRole('button', { name: f.term('Review latest quotation'), exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: f.term('Download saved quotation draft'), exact: true })).toBeVisible();
  expect(f.calls.some(call => call === `GET /api/sales-flow/${privateProject}`)).toBe(true);
  expect(await retainedQuotation(page)).toEqual({ queueCount: 1, archiveCount: 1, projectName: privateTitle, total: privateTotal });
  expect(f.errors).toEqual([]); expect(f.unexpected).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: a restored page closes its workspace when the offline event was missed`, async ({ page, context, request }) => {
  const f = await fixture(page, context, request, 'Outdoor Sales', locale);
  await page.goto('/dashboard?role=Outdoor%20Sales');
  await expect(page.getByRole('heading', { name: 'Connected workspace fixture', exact: true })).toBeVisible();
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  });
  await expect(page.getByRole('heading', { name: f.term('Internet connection required.'), exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Connected workspace fixture', exact: true })).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Fixture project name', exact: true })).toHaveCount(0);
  expect(f.writes()).toBe(0);
  await page.evaluate(() => { Reflect.deleteProperty(navigator, 'onLine'); window.dispatchEvent(new Event('online')); });
  await expect(page.getByRole('heading', { name: 'Connected workspace fixture', exact: true })).toBeVisible();
  expect(f.errors).toEqual([]); expect(f.unexpected).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: an old permission response cannot restore quotation data after the verified branch changes`, async ({ page, context, request }) => {
  const f = await fixture(page, context, request, 'Sales Manager', locale, false, 'deferred-access');
  await page.goto('/dashboard?role=Sales%20Manager');
  await expect(page.getByRole('heading', { name: 'Connected workspace fixture', exact: true })).toBeVisible();
  await expect.poll(f.heldPermissions).toBeGreaterThanOrEqual(1);
  await expect(page.locator('body')).not.toContainText(privateTitle);
  f.changeBranchAndRevoke();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect.poll(f.revokedPermissionReads).toBeGreaterThanOrEqual(1);
  const released = await f.releasePermissions();
  await expect.poll(() => page.evaluate(() => Number(Reflect.get(window, '__qaLegacyResponses')))).toBe(released);
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await expect(page.locator('body')).not.toContainText(privateTitle);
  await expect(page.locator('body')).not.toContainText(privateNote);
  await expect(page.getByRole('button', { name: f.term('Download saved quotation draft'), exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: f.term('Review latest quotation'), exact: true })).toHaveCount(0);
  expect(await retainedQuotation(page)).toEqual({ queueCount: 1, archiveCount: 1, projectName: privateTitle, total: privateTotal });
  expect(f.errors).toEqual([]); expect(f.unexpected).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: actual Outdoor registration confirms only the live server save`, async ({ page, context, request }) => {
  const f = await fixture(page, context, request, 'Outdoor Sales', locale);
  await page.goto('/intake?role=Outdoor%20Sales&mode=intake');
  await expect(page.getByRole('heading', { name: f.text('registration.title'), exact: true })).toBeVisible();
  await noOfflineControls(page);
  await expect(page.locator('input[type="number"]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /offline|دون اتصال/i })).toHaveCount(0);
  const branch = page.locator('input[name="projectBranch"]').first();
  await branch.check();
  const chosenBranch = await branch.inputValue();
  await page.locator('input[name="buildingType"][value="villa_house"]').check();
  await page.getByRole('textbox', { name: f.text('mobileIntake.name'), exact: true }).fill('Outdoor live acknowledgement fixture');
  await page.getByRole('textbox', { name: f.text('mobileIntake.phone'), exact: true }).fill('07701234567');
  await page.getByRole('button', { name: 'Choose fixture site', exact: true }).click();
  await page.locator('input[name="readiness"][value="not_ready"]').check();
  await page.locator('#readiness-note').fill('Brickwork must finish before measurements.');
  f.holdSave();
  await page.getByRole('button', { name: f.text('registration.save'), exact: true }).click();
  await expect.poll(f.writes).toBe(1);
  await expect(page.getByRole('heading', { name: f.text('registration.saved'), exact: true })).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: f.text('mobileIntake.name'), exact: true })).toBeDisabled();
  expect(f.saveBodies).toHaveLength(1);
  expect(f.saveBodies[0]).toMatchObject({ registrationActorId: employee, registrationMode: 'simple',
    client: { clientName: 'Outdoor live acknowledgement fixture', mobile: '07701234567' },
    project: { branch: chosenBranch, projectName: 'Outdoor live acknowledgement fixture', buildingType: 'villa_house', assignedOutdoorSalesId: null,
      address: 'QA Baghdad address', locationLatitude: 33.3152, locationLongitude: 44.3661, structureReadiness: 'not_ready', readinessNote: 'Brickwork must finish before measurements.' } });
  await f.releaseSave();
  await expect(page.getByRole('heading', { name: f.text('registration.saved'), exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: f.term('My projects'), exact: true })).toHaveAttribute('href', '/projects');
  await expect(page.locator('body')).not.toContainText(f.term('Saved on device · Pending sync'));
  const queued = await page.evaluate(async () => {
    const databases = await indexedDB.databases();
    if (!databases.some(database => database.name === 'alumex-field-v1')) return 0;
    return new Promise<number>((resolve, reject) => {
      const open = indexedDB.open('alumex-field-v1', 1);
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result, request = db.transaction('accounts', 'readonly').objectStore('accounts').get('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
        request.onsuccess = () => { resolve(request.result?.queue?.length ?? 0); db.close(); };
        request.onerror = () => { reject(request.error); db.close(); };
      };
    });
  });
  expect(queued).toBe(0); expect(f.calls.some(call => call.startsWith('GET /api/offline'))).toBe(false);
  await noOfflineControls(page); expect(f.errors).toEqual([]); expect(f.unexpected).toEqual([]);
});
