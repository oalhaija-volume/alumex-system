import { expect, test, type Page } from '@playwright/test';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import ar from '../../messages/ar.json';

// No Browser plugin is available. Test the real opening forms locally while
// intercepting every business request so no live measurements are written.
const output = resolve('artifacts/qa-room-options-20261203/browser');
const executablePath = resolve('.next/cache/qa-client-name/chrome-headless-shell-mac-arm64/chrome-headless-shell');
test.use({ serviceWorkers: 'block', video: 'off', launchOptions: { executablePath: existsSync(executablePath) ? executablePath : undefined } });
const origin = 'http://localhost:3003';
const projectId = '11111111-1111-4111-8111-111111111111';
const actorId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const rooms = { 'Front facade': 'واجهة امامية', 'Side facade': 'واجهة جانبية', 'Facade kitchen': 'مطبخ واجهة' };
let bundle: string, styles: string;

test.beforeAll(async ({ request }) => {
  await mkdir(output, { recursive: true });
  const entry = resolve(output, 'entry.tsx'), loader = resolve(output, 'loader.cjs');
  const transport = resolve(output, 'transport.ts'), store = resolve(output, 'store.ts'), navigation = resolve(output, 'navigation.ts');
  await writeFile(transport, 'export const fieldFetch=(url:string,init?:RequestInit)=>fetch(url,init);export const isFieldOnline=()=>true;export const isDeviceWorkspace=()=>false;');
  await writeFile(store, `export const activeFieldUser=()=> '${actorId}';export const readFieldState=async()=>null;export const updateFieldState=async()=>{throw new Error('Unexpected device write');};`);
  await writeFile(navigation, "export const useRouter=()=>({push:()=>{throw new Error('Unexpected navigation');}});");
  await writeFile(entry, `import React,{useState}from'react';import{createRoot}from'react-dom/client';import{I18nProvider}from'@/components/i18n/I18nProvider';import{InitialMeasurements}from'@/components/measurements/InitialMeasurements';import{QuotationOpeningForm}from'@/components/workflow/QuotationOpeningForm';import type{RegistrationOpening}from'@/lib/measurements/registrationOpening';function App(){const[saved,setSaved]=useState<RegistrationOpening[]>([]);return new URLSearchParams(location.search).get('view')==='quotation'?<main className="mx-auto max-w-3xl p-5"><QuotationOpeningForm key={saved.length} onAdd={opening=>setSaved(current=>[...current,opening])} onCancel={()=>{}}/><pre hidden data-testid="added-openings">{JSON.stringify(saved)}</pre></main>:<InitialMeasurements projectId="${projectId}" role="Indoor Sales" actor={{id:'${actorId}',role:'Indoor Sales',name:'Room fixture',branch:'Karkh'}}/>;}createRoot(document.getElementById('root')!).render(<I18nProvider><App/></I18nProvider>);`);
  await writeFile(loader, "const ts=require('typescript');module.exports=function(source){return ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;};");
  const require = createRequire(resolve('package.json'));
  const { webpack } = require('next/dist/compiled/webpack/webpack');
  type Stats = { hasErrors(): boolean; toString(options: { all: boolean; errors: boolean }): string };
  await new Promise<void>((accept, reject) => webpack({
    mode: 'production', target: 'web', context: process.cwd(), entry,
    output: { path: output, filename: 'component.js' },
    resolve: { extensions: ['.tsx', '.ts', '.js', '.json'], alias: {
      '@/lib/offline/client': transport, '@/lib/offline/store': store, 'next/navigation': navigation, '@': resolve('src'),
    } },
    module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: [loader] }] },
    plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'production' }) })],
    optimization: { minimize: false }, performance: { hints: false },
  }, (error: Error | null, stats: Stats) => error ? reject(error) : stats.hasErrors() ? reject(new Error(stats.toString({ all: false, errors: true }))) : accept()));
  bundle = await readFile(resolve(output, 'component.js'), 'utf8');
  const login = await request.get('/login'); expect(login.status()).toBe(200);
  styles = [...(await login.text()).matchAll(/<link[^>]*rel="stylesheet"[^>]*>/g)].map(match => match[0]).join('');
});

async function prepare(page: Page, view: 'measurements' | 'quotation') {
  const posts: Array<Record<string, unknown>> = [], errors: string[] = [], unexpected: string[] = [];
  const project = { id: projectId, client_id: 'client-fixture', client_name: 'Room fixture', project_name: 'Room options fixture', project_number: 'PRJ-ROOMS', branch: 'Karkh', building_type: 'villa_house', sales_status: 'new_lead', structure_readiness: 'ready', created_by: actorId, assigned_outdoor_sales_id: actorId, registeredBy: 'Room fixture', created_at: '2026-12-03T08:00:00Z', updated_at: '2026-12-03T08:00:00Z', address: 'Fixture site', location_latitude: null, location_longitude: null };
  await page.addInitScript(() => localStorage.setItem('alumex_locale', 'ar'));
  await page.route('**/*', route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== origin) { unexpected.push(`${request.method()} ${url.origin}`); return route.abort('blockedbyclient'); }
    if (url.pathname === `/api/initial-measurements/${projectId}`) {
      if (request.method() === 'POST') { const body = request.postDataJSON(); posts.push(body); return route.fulfill({ status: 201, json: { id: body.id, ok: true, pending: false } }); }
      if (request.method() === 'GET') return route.fulfill({ json: { project, openings: posts, canDelayMeasurements: false, canCancelProject: false } });
    }
    if (!['GET', 'HEAD'].includes(request.method())) { unexpected.push(`${request.method()} ${url.pathname}`); return route.fulfill({ status: 405, json: { error: 'Unexpected write blocked' } }); }
    if (url.pathname === '/qa/opening-rooms' && request.resourceType() === 'document') return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${styles}</head><body><div id="root"></div><script src="/qa/opening-rooms.js"></script></body></html>` });
    if (url.pathname === '/qa/opening-rooms.js') return route.fulfill({ contentType: 'text/javascript', body: bundle });
    if (url.pathname === `/api/measurement-reports/${projectId}`) return route.fulfill({ json: { reports: [] } });
    if (url.pathname.startsWith('/api/')) { unexpected.push(`Unexpected read ${url.pathname}`); return route.fulfill({ json: {} }); }
    return route.continue();
  });
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.goto(`/qa/opening-rooms?view=${view}`);
  return { posts, errors, unexpected };
}

test('Arabic initial measurements selects and saves all three new room presets', async ({ page }, testInfo) => {
  const f = await prepare(page, 'measurements');
  const form = page.getByRole('form', { name: ar.terms['New opening measurements'], exact: true });
  await expect(form).toBeVisible();
  for (const [room, label] of Object.entries(rooms)) {
    await form.getByRole('combobox', { name: ar.initialStep.floor, exact: true }).selectOption('GF');
    const roomSelect = form.getByRole('combobox', { name: ar.initialStep.room, exact: true });
    await expect(roomSelect.locator(`option[value="${room}"]`)).toHaveText(label);
    await roomSelect.selectOption({ label });
    await form.getByRole('combobox', { name: ar.initialStep.structure, exact: true }).selectOption('Louver');
    await form.getByRole('spinbutton', { name: ar.initialStep.width, exact: true }).fill('120');
    await form.getByRole('spinbutton', { name: ar.initialStep.height, exact: true }).fill('150');
    await form.getByRole('button', { name: ar.initialStep.add, exact: true }).click();
    await expect(roomSelect).toHaveValue('');
    expect(f.posts.at(-1)).toMatchObject({ room, otherRoom: '', width: 120, height: 150, structuralType: 'Louver', openingType: 'Hinged' });
    await expect(page.getByRole('cell', { name: label, exact: true })).toBeVisible();
  }
  expect(f.posts).toHaveLength(3);
  await page.reload();
  for (const label of Object.values(rooms)) await expect(page.getByRole('cell', { name: label, exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('arabic-saved-room-options.png'), fullPage: true });
  expect(f.errors).toEqual([]); expect(f.unexpected).toEqual([]);
});

test('Arabic quotation opening form adds all three canonical room values to the draft', async ({ page }, testInfo) => {
  const f = await prepare(page, 'quotation');
  const form = page.getByRole('form', { name: ar.terms['New opening'], exact: true });
  for (const [room, label] of Object.entries(rooms)) {
    await form.locator('input[name="floor"]').fill('GF');
    const roomSelect = form.getByRole('combobox', { name: ar.terms.Room, exact: true });
    await expect(roomSelect.locator(`option[value="${room}"]`)).toHaveText(label);
    await roomSelect.selectOption({ label });
    await form.getByRole('combobox', { name: ar.terms['Structural type'], exact: true }).selectOption('Louver');
    await form.locator('input[name="width"]').fill('120');
    await form.locator('input[name="height"]').fill('150');
    await form.getByRole('button', { name: ar.terms['Add to quotation draft'], exact: true }).click();
    await expect(form.getByRole('combobox', { name: ar.terms.Room, exact: true })).toHaveValue('');
    const added = JSON.parse((await page.getByTestId('added-openings').textContent()) ?? '[]');
    expect(added.at(-1)).toMatchObject({ room, otherRoom: '', width: 120, height: 150, structuralType: 'Louver', openingType: 'Hinged' });
  }
  expect(f.posts).toHaveLength(0);
  await page.screenshot({ path: testInfo.outputPath('arabic-quotation-room-options.png'), fullPage: true });
  expect(f.errors).toEqual([]); expect(f.unexpected).toEqual([]);
});
