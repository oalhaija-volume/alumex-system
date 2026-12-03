import { expect, test, type Page } from '@playwright/test';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import en from '../../messages/en.json';
import ar from '../../messages/ar.json';

// No Browser plugin is available. Exercise the real intake component locally
// with Playwright, intercepting every business request before it leaves the page.
const output = resolve('artifacts/qa-old-project-20261203/browser');
const executablePath = resolve('.next/cache/qa-client-name/chrome-headless-shell-mac-arm64/chrome-headless-shell');
test.use({ serviceWorkers: 'block', video: 'off', launchOptions: { executablePath: existsSync(executablePath) ? executablePath : undefined } });
const origin = 'http://localhost:3003';
const actorId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const projectId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const dictionaries = { en, ar };
const today = '2026-12-03';
const chosenDate = '2024-02-29';
let bundle: string, styles: string;

test.beforeAll(async ({ request }) => {
  await mkdir(output, { recursive: true });
  const entry = resolve(output, 'entry.tsx'), loader = resolve(output, 'loader.cjs');
  const transport = resolve(output, 'transport.ts'), store = resolve(output, 'store.ts'), map = resolve(output, 'map.tsx');
  await writeFile(transport, "export const fieldFetch=(url:string,init?:RequestInit)=>fetch(url,init);export const isFieldOnline=()=>navigator.onLine;export const isDeviceWorkspace=()=>location.pathname==='/offline';export const prepareOffline=async()=>null;");
  await writeFile(store, 'export const readFieldState=async()=>null;');
  await writeFile(map, "import React from 'react';export function ProjectLocationPicker({onChange,onSearchSelect}:{onChange:(value:{latitude:number;longitude:number})=>void;onSearchSelect:(address:string)=>void}){return <button type='button' onClick={()=>{onChange({latitude:33.3,longitude:44.4});onSearchSelect('Historical fixture location');}}>Set fixture location</button>;}");
  await writeFile(entry, `import React from 'react';import{createRoot}from'react-dom/client';import{I18nProvider}from'@/components/i18n/I18nProvider';import{OutdoorIntake}from'@/components/intake/OutdoorIntake';const role=new URLSearchParams(location.search).get('role')??'Indoor Sales';const state={actor:{id:'${actorId}',name:'Indoor employee',role,branch:'Karkh' as const},outdoorSales:[{id:'cccccccc-cccc-4ccc-8ccc-cccccccccccc',name:'Outdoor employee',branch:'Karkh'}]};createRoot(document.getElementById('root')!).render(<I18nProvider><OutdoorIntake initialEmployeeState={state}/></I18nProvider>);`);
  await writeFile(loader, "const ts=require('typescript');module.exports=function(source){return ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;};");
  const require = createRequire(resolve('package.json'));
  const { webpack } = require('next/dist/compiled/webpack/webpack');
  type Stats = { hasErrors(): boolean; toString(options: { all: boolean; errors: boolean }): string };
  await new Promise<void>((accept, reject) => webpack({
    mode: 'production', target: 'web', context: process.cwd(), entry,
    output: { path: output, filename: 'component.js' },
    resolve: { extensions: ['.tsx', '.ts', '.js', '.json'], alias: {
      '@/lib/offline/client': transport, '@/lib/offline/store': store,
      '@/components/projects/ProjectLocationPicker': map, '@': resolve('src'),
    } },
    module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: [loader] }] },
    plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'production' }) })],
    optimization: { minimize: false }, performance: { hints: false },
  }, (error: Error | null, stats: Stats) => error ? reject(error) : stats.hasErrors() ? reject(new Error(stats.toString({ all: false, errors: true }))) : accept()));
  bundle = await readFile(resolve(output, 'component.js'), 'utf8');
  const login = await request.get('/login'); expect(login.status()).toBe(200);
  styles = [...(await login.text()).matchAll(/<link[^>]*rel="stylesheet"[^>]*>/g)].map(match => match[0]).join('');
});

async function prepare(page: Page, locale: 'en' | 'ar', role = 'Indoor Sales', path = '/qa/old-project') {
  const dictionary = dictionaries[locale];
  const term = (key: string) => (dictionary.terms as Record<string, string>)[key] ?? key;
  const posts: { project: Record<string, unknown>; registrationActorId?: string }[] = [];
  const errors: string[] = [], unexpected: string[] = [];
  // Baghdad has crossed midnight while UTC is still on the previous day.
  await page.clock.setFixedTime(new Date('2026-12-02T21:30:00Z'));
  await page.addInitScript(value => localStorage.setItem('alumex_locale', value), locale);
  await page.route('**/*', route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== origin) { unexpected.push(`${request.method()} ${url.origin}`); return route.abort('blockedbyclient'); }
    if (url.pathname === '/api/sales-intake' && request.method() === 'POST') {
      posts.push(request.postDataJSON());
      return route.fulfill({ status: 201, json: { projectId, pending: false } });
    }
    if (!['GET', 'HEAD'].includes(request.method())) { unexpected.push(`${request.method()} ${url.pathname}`); return route.fulfill({ status: 405, json: { error: 'Unexpected write blocked' } }); }
    if ((url.pathname === '/qa/old-project' || url.pathname === '/offline') && request.resourceType() === 'document') return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${styles}</head><body><div id="root"></div><script src="/qa/old-project.js"></script></body></html>` });
    if (url.pathname === '/qa/old-project.js') return route.fulfill({ contentType: 'text/javascript', body: bundle });
    if (url.pathname.startsWith('/api/')) { unexpected.push(`Unexpected read ${url.pathname}`); return route.fulfill({ json: {} }); }
    return route.continue();
  });
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.goto(`${path}?role=${encodeURIComponent(role)}`);
  await expect(page.getByRole('heading', { name: dictionary.registration.title, exact: true })).toBeVisible();
  return { dictionary, term, posts, errors, unexpected };
}

async function fillRequired(page: Page, locale: 'en' | 'ar') {
  const dictionary = dictionaries[locale];
  await page.locator('input[name="projectBranch"][value="Karkh"]').check();
  await page.getByRole('textbox', { name: dictionary.mobileIntake.name, exact: true }).fill('Historical project client');
  await page.getByRole('textbox', { name: dictionary.mobileIntake.phone, exact: true }).fill('07701234567');
  await page.getByRole('button', { name: 'Set fixture location', exact: true }).click();
  await page.locator('input[name="readiness"][value="ready"]').check();
}

for (const locale of ['en', 'ar'] as const) {
  test(`${locale}: Indoor Sales selects Old project, validates its date and resets after saving`, async ({ page }, testInfo) => {
    const f = await prepare(page, locale);
    const old = page.getByRole('checkbox', { name: f.term('Old project'), exact: true });
    const date = page.locator('#original-project-date');
    await expect(old).not.toBeChecked(); await expect(date).toHaveCount(0);
    const controlHeight = await page.locator('label[for="old-project"]').evaluate(node => node.getBoundingClientRect().height);
    expect(controlHeight).toBeGreaterThanOrEqual(44);
    await old.check(); await expect(date).toBeVisible();
    await expect(date).toHaveAttribute('required', '');
    await expect(date).toHaveAttribute('max', today);
    await fillRequired(page, locale);
    const save = page.getByRole('button', { name: f.dictionary.registration.save, exact: true });
    await save.click();
    await expect(date).toBeFocused(); await expect(date).toHaveAttribute('aria-invalid', 'true');
    await expect(page.locator('#old-project-date-error')).toHaveText(f.term('Choose a valid original project date.'));
    expect(f.posts).toHaveLength(0);
    await date.fill('2026-12-04'); await save.click();
    await expect(page.locator('#old-project-date-error')).toHaveText(f.term('The original project date cannot be in the future.'));
    expect(f.posts).toHaveLength(0);
    await date.fill(chosenDate); await date.focus(); await date.press('ArrowLeft'); await date.press('Backspace');
    expect(await date.evaluate(node => (node as HTMLInputElement).validity.badInput)).toBe(true);
    await save.click();
    await expect(page.locator('#old-project-date-error')).toHaveText(f.term('Choose a valid original project date.'));
    expect(f.posts).toHaveLength(0);
    await date.fill(chosenDate); await expect(date).toHaveAttribute('aria-invalid', 'false');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`${locale}-old-project-date.png`), fullPage: true });
    await save.click();
    await expect(page.getByRole('heading', { name: f.dictionary.registration.saved, exact: true })).toBeVisible();
    expect(f.posts).toHaveLength(1);
    expect(f.posts[0].project).toMatchObject({ isOldProject: true, projectDate: chosenDate });
    expect(f.posts[0].project).not.toHaveProperty('legacyOutdoorSalesId');
    expect(f.posts[0].project).not.toHaveProperty('created_at');
    expect(f.posts[0].registrationActorId).toBe(actorId);
    await expect(page.locator('time[datetime="2024-02-29"]')).toHaveText('29/02/2024');
    await page.getByRole('button', { name: f.dictionary.registration.another, exact: true }).click();
    await expect(old).not.toBeChecked(); await expect(date).toHaveCount(0);
    await old.check(); await expect(date).toHaveValue('');
    expect(f.errors).toEqual([]); expect(f.unexpected).toEqual([]);
  });

  test(`${locale}: clearing Old project drops its date and normal projects use the existing payload`, async ({ page }) => {
    const f = await prepare(page, locale);
    const old = page.getByRole('checkbox', { name: f.term('Old project'), exact: true });
    await old.check(); await page.locator('#original-project-date').fill(chosenDate); await old.uncheck();
    await expect(page.locator('#original-project-date')).toHaveCount(0);
    await fillRequired(page, locale);
    await page.getByRole('button', { name: f.dictionary.registration.save, exact: true }).click();
    await expect(page.getByRole('heading', { name: f.dictionary.registration.saved, exact: true })).toBeVisible();
    expect(f.posts).toHaveLength(1);
    expect(f.posts[0].project).not.toHaveProperty('isOldProject');
    expect(f.posts[0].project).not.toHaveProperty('projectDate');
    expect(f.errors).toEqual([]); expect(f.unexpected).toEqual([]);
  });
}

test('old date entry follows registration role access and stays out of the device workspace', async ({ page }) => {
  const f = await prepare(page, 'en');
  for (const role of ['Admin', 'Sales Manager']) {
    await page.goto(`/qa/old-project?role=${encodeURIComponent(role)}`);
    await expect(page.getByRole('checkbox', { name: 'Old project', exact: true })).toBeVisible();
  }
  for (const role of ['Outdoor Sales', 'CEO', 'Sales Director', 'Company Owner']) {
    await page.goto(`/qa/old-project?role=${encodeURIComponent(role)}`);
    await expect(page.getByRole('heading', { name: f.dictionary.registration.title, exact: true })).toBeVisible();
    await expect(page.getByRole('checkbox', { name: 'Old project', exact: true })).toHaveCount(0);
  }
  await page.goto('/offline?role=Sales%20Manager');
  await expect(page.getByRole('heading', { name: f.dictionary.registration.title, exact: true })).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Old project', exact: true })).toHaveCount(0);
  expect(f.posts).toHaveLength(0); expect(f.errors).toEqual([]); expect(f.unexpected).toEqual([]);
});
