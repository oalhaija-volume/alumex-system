import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { expect, test, type APIRequestContext, type BrowserContext, type Page } from '@playwright/test';

// No Browser plugin is available. Exercise the real component with Playwright
// and isolated local API fixtures; commercial documents are never edited.
const output = resolve('.next/cache/qa-operations-documents');
const localHeadless = resolve('.next/cache/qa-client-name/chrome-headless-shell-mac-arm64/chrome-headless-shell');
test.use({ video: 'off', launchOptions: { executablePath: existsSync(localHeadless) ? localHeadless : undefined } });

test.beforeAll(async () => {
  mkdirSync(output, { recursive: true });
  writeFileSync(resolve(output, 'entry.tsx'), `
    import React from 'react';
    import {createRoot} from 'react-dom/client';
    import {I18nProvider} from '@/components/i18n/I18nProvider';
    import {OperationsWorkspace} from '@/components/workflow/OperationsWorkspace';
    import {OperationsContractWorkspace} from '@/components/workflow/OperationsContractWorkspace';
    const canViewDocuments=new URLSearchParams(location.search).get('documents')==='1';
    createRoot(document.getElementById('root')!).render(<I18nProvider>{location.pathname.startsWith('/operations/')?<OperationsContractWorkspace projectId={location.pathname.split('/')[2]}/>:<OperationsWorkspace canViewDocuments={canViewDocuments}/>}</I18nProvider>);
  `);
  writeFileSync(resolve(output, 'typescript-loader.cjs'), `const ts=require('typescript');module.exports=function(source){return ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true,removeComments:true}}).outputText;};`);
  const require = createRequire(resolve('package.json'));
  const { webpack } = require('next/dist/compiled/webpack/webpack');
  type Stats = { hasErrors(): boolean; toString(options: { all: boolean; errors: boolean }): string };
  await new Promise<void>((accept, reject) => webpack({
    mode: 'production', target: 'web', context: process.cwd(), devtool: false,
    entry: resolve(output, 'entry.tsx'), output: { path: output, filename: 'operations-documents.bundle.js' },
    resolve: { extensions: ['.tsx', '.ts', '.js', '.json'], alias: { '@': resolve('src') } },
    module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: [resolve(output, 'typescript-loader.cjs')] }] },
    plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'production' }) })],
    optimization: { minimize: false }, performance: { hints: false },
  }, (error: Error | null, stats: Stats) => error ? reject(error) : stats.hasErrors()
    ? reject(new Error(stats.toString({ all: false, errors: true }))) : accept()));
});

const projectId = '11111111-1111-4111-8111-111111111111';
const project: {id:string;project_number:string;project_name:string;address:string;client:{name:string;mobile:string};handoff:{stage:string;revision:number;signed_at:string;specifications:{openingId:string;system:string;glass:string;extras:never[]}[]};openings:{id:string;floor:string;room:string;width:number;height:number;quantity:number;opening_type:string;opening_direction:string}[];contract?:unknown} = {
  id: projectId, project_number: 'PRJ-OPERATIONS-DOCUMENTS', project_name: 'Signed operations project',
  address: 'Baghdad', client: { name: 'Fixture client', mobile: '07700000000' },
  handoff: { stage: 'signed', revision: 1, signed_at: '2026-11-20T08:00:00Z', specifications: [
    { openingId: 'opening-one', system: 'Alumex System', glass: 'Low-E Glass', extras: [] },
  ] },
  openings: [{ id: 'opening-one', floor: 'Ground', room: 'Office', width: 100, height: 150,
    quantity: 2, opening_type: 'Window', opening_direction: 'Hinged' }],
};

project.contract = {
  number:'CT-OPERATIONS-SAFE',createdAt:'2026-12-01T08:00:00Z',signedAt:'2026-12-02T08:00:00Z',documentRevision:1,template:'residential',
  client:{name:'Fixture client',mobile:'07700000000'},project:{name:project.project_name,number:project.project_number,address:project.address},
  openings:project.openings,specifications:project.handoff.specifications,additionalItems:[{name:'Added door',quantity:1,unit:'item'}],openingSpecifications:[],
};

async function mount(page: Page, context: BrowserContext, request: APIRequestContext, locale: 'en' | 'ar', canViewDocuments = true, options: { canComplete?: boolean; completionError?: boolean } = {}) {
  const terms: Record<string, string> = JSON.parse(readFileSync(resolve(`messages/${locale}.json`), 'utf8')).terms;
  const term = (value: string) => terms[value] ?? value;
  const login = await request.get('/login');
  expect(login.status()).toBe(200);
  const styles = [...(await login.text()).matchAll(/<link[^>]*rel="stylesheet"[^>]*>/g)].map(match => match[0]).join('');
  const html = `<!doctype html><html lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${styles}<title>Operations documents QA</title></head><body><div id="root"></div><script src="/qa/operations-documents.bundle.js"></script></body></html>`;
  const errors: string[] = [], unexpected: string[] = [];
  const currentProject = structuredClone(project);
  if (options.canComplete !== undefined) currentProject.handoff.stage = 'operations';
  const completions: Record<string, unknown>[] = [];
  let completed = false;
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await context.addInitScript(value => {
    localStorage.setItem('alumex_locale', value);
    Reflect.deleteProperty(Navigator.prototype, 'serviceWorker');
  }, locale);
  await context.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.hostname !== 'localhost') { unexpected.push(`${req.method()} ${url.hostname}`); return route.abort('blockedbyclient'); }
    if ((url.pathname === '/operations' || url.pathname === `/operations/${projectId}`) && req.resourceType() === 'document') return route.fulfill({ contentType: 'text/html', body: html });
    if (url.pathname === '/qa/operations-documents.bundle.js') return route.fulfill({ contentType: 'text/javascript', body: readFileSync(resolve(output, 'operations-documents.bundle.js')) });
    if (url.pathname === '/api/operations' && req.method() === 'GET') return route.fulfill({ json: { projects: completed ? [] : [currentProject], canAccept: true, canComplete: options.canComplete ?? false } });
    if (url.pathname === '/api/operations' && req.method() === 'PATCH') {
      const body = req.postDataJSON() as Record<string, unknown>;
      expect(options.canComplete).toBe(true);
      expect(body).toEqual({ action: 'complete', projectId, revision: 1, confirmed: true });
      completions.push(body);
      if (options.completionError) return route.fulfill({ status: 500, json: { error: 'Project completion could not be verified. Refresh Operations before trying again.' } });
      expect(completed).toBe(false); completed = true;
      return route.fulfill({ json: { ok: true, completion: { projectId, completedBy: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', completedAt: '2026-12-16T14:00:00Z', revision: 2 } } });
    }
    if ([`/operations/${projectId}`, `/quotation/${projectId}`].includes(url.pathname) && req.resourceType() === 'document') return route.fulfill({ contentType: 'text/html', body: `<h1>Document destination ${url.pathname}</h1>` });
    if (url.pathname.startsWith('/api/') || !['GET', 'HEAD', 'OPTIONS'].includes(req.method())) {
      unexpected.push(`${req.method()} ${url.pathname}`);
      return route.fulfill({ status: 405, json: { error: 'Unexpected request' } });
    }
    return route.continue();
  });
  const path = `/operations?documents=${canViewDocuments ? '1' : '0'}`;
  await page.goto(path);
  await expect(page.getByRole('heading', { name: project.project_name, exact: true })).toBeVisible();
  return { term, errors, unexpected, path, completions };
}

for (const locale of ['en', 'ar'] as const) test(`${locale}: operations opens the technical contract with no quotation link`, async ({ page, context, request }) => {
  const fixture = await mount(page, context, request, locale);
  const contract = page.getByRole('link', { name: fixture.term('View signed contract →'), exact: true });
  const quotation = page.getByRole('link', { name: fixture.term('Open quotation →'), exact: true });
  await expect(contract).toHaveAttribute('href', `/operations/${projectId}`);
  await expect(quotation).toHaveCount(0);
  await expect(page.getByRole('heading', { name: project.project_name }).getByRole('link')).toHaveAttribute('href', `/operations/${projectId}`);
  await expect(page.getByRole('button', { name: fixture.term('Start project work'), exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  for (const link of [contract]) {
    const bounds = await link.boundingBox();
    expect(bounds?.height).toBeGreaterThanOrEqual(44);
    await link.focus();
    await expect(link).toBeFocused();
  }
  await page.screenshot({ path: test.info().outputPath(`${locale}-operations-documents.png`), fullPage: true });
  await contract.click();
  await expect(page).toHaveURL(`http://localhost:3003/operations/${projectId}`);
  await expect(page.getByRole('heading',{name:fixture.term('Operations contract'),exact:true})).toBeVisible();
  await expect(page.getByText('CT-OPERATIONS-SAFE',{exact:true})).toBeVisible();
  await expect(page.getByText('Added door',{exact:false})).toBeVisible();
  await expect(page.locator('a[href^="/quotation/"]')).toHaveCount(0);
  await expect(page.getByRole('button',{name:/Print|PDF|Download/i})).toHaveCount(0);
  await page.emulateMedia({media:'print'});
  await expect(page.locator('body')).toBeHidden();
  await page.emulateMedia({media:'screen'});

  expect(fixture.errors).toEqual([]);
  expect(fixture.unexpected).toEqual([]);
});

test('operations managers retain work details without commercial links', async ({ page, context, request }) => {
  const fixture = await mount(page, context, request, 'en', false);
  await expect(page.locator('a[href^="/contract/"]')).toHaveCount(0);
  await expect(page.locator('a[href^="/quotation/"]')).toHaveCount(0);
  await page.locator('summary').click();
  await expect(page.getByText('100 × 150 cm', { exact: false })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start project work', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(fixture.errors).toEqual([]);
  expect(fixture.unexpected).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: Completed sends work directly from the Operations card to Finance`, async ({ page, context, request }) => {
  const fixture = await mount(page, context, request, locale, true, { canComplete: true });
  const complete = page.getByRole('button', { name: fixture.term('Completed'), exact: true });
  await expect(complete).toBeDisabled();
  await page.getByRole('checkbox', { name: fixture.term('I confirm that all project work is completed and ready for Finance to confirm the final payment.'), exact: true }).check();
  await expect(complete).toBeEnabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await complete.evaluate(node => { (node as HTMLButtonElement).click(); (node as HTMLButtonElement).click(); });
  await expect(page.getByRole('status')).toHaveText(fixture.term('Project completed and sent to Finance for final payment confirmation.'));
  await expect(page.getByText(fixture.term('No active Operations projects.'), { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: project.project_name, exact: true })).toHaveCount(0);
  expect(fixture.completions).toHaveLength(1);
  expect(fixture.errors).toEqual([]); expect(fixture.unexpected).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: Completed sends finished work to Finance after deliberate confirmation`, async ({ page, context, request }) => {
  const fixture = await mount(page, context, request, locale, true, { canComplete: true });
  await page.getByRole('link', { name: fixture.term('View signed contract →'), exact: true }).click();
  const complete = page.getByRole('button', { name: fixture.term('Completed'), exact: true });
  await expect(complete).toBeDisabled();
  await expect(page.getByText(fixture.term('Mark this project as completed and send it to Finance for final payment confirmation.'), { exact: true })).toBeVisible();
  await page.getByRole('checkbox', { name: fixture.term('I confirm that all project work is completed and ready for Finance to confirm the final payment.'), exact: true }).check();
  await expect(complete).toBeEnabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath(`${locale}-operations-completion-ready.png`), fullPage: true });
  await complete.evaluate(node => { (node as HTMLButtonElement).click(); (node as HTMLButtonElement).click(); });
  await expect(page.getByRole('status')).toHaveText(fixture.term('Project completed and sent to Finance for final payment confirmation.'));
  await expect(complete).toHaveCount(0);
  expect(fixture.completions).toHaveLength(1);
  await expect(page.locator('input[inputmode="decimal"]')).toHaveCount(0);
  await page.getByRole('link', { name: fixture.term('Back to operations'), exact: true }).click();
  await expect(page.getByText(fixture.term('No active Operations projects.'), { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: project.project_name, exact: true })).toHaveCount(0);
  expect(fixture.errors).toEqual([]); expect(fixture.unexpected).toEqual([]);
});

test('a view-only Operations project does not offer completion', async ({ page, context, request }) => {
  const fixture = await mount(page, context, request, 'en', true, { canComplete: false });
  await expect(page.getByRole('button', { name: fixture.term('Completed'), exact: true })).toHaveCount(0);
  await expect(page.getByRole('checkbox')).toHaveCount(0);
  await page.getByRole('link', { name: fixture.term('View signed contract →'), exact: true }).click();
  await expect(page.getByText('CT-OPERATIONS-SAFE', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: fixture.term('Completed'), exact: true })).toHaveCount(0);
  await expect(page.getByRole('checkbox')).toHaveCount(0);
  expect(fixture.completions).toEqual([]); expect(fixture.errors).toEqual([]); expect(fixture.unexpected).toEqual([]);
});

test('a failed completion from the Operations card retains the project and clears confirmation', async ({ page, context, request }) => {
  const fixture = await mount(page, context, request, 'en', true, { canComplete: true, completionError: true });
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: fixture.term('Completed'), exact: true }).click();
  await expect(page.getByRole('alert')).toContainText(fixture.term('Project completion could not be verified. Refresh Operations before trying again.'));
  await expect(page.getByRole('button', { name: fixture.term('Completed'), exact: true })).toBeDisabled();
  await expect(page.getByRole('checkbox')).not.toBeChecked();
  await expect(page.getByRole('heading', { name: project.project_name, exact: true })).toBeVisible();
  await expect(page.getByRole('status')).toHaveCount(0);
  expect(fixture.completions).toHaveLength(1); expect(fixture.unexpected).toEqual([]);
});

test('an unverified completion keeps the project visible and requires checking saved state', async ({ page, context, request }) => {
  const fixture = await mount(page, context, request, 'en', true, { canComplete: true, completionError: true });
  await page.getByRole('link', { name: fixture.term('View signed contract →'), exact: true }).click();
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: fixture.term('Completed'), exact: true }).click();
  await expect(page.getByRole('alert')).toContainText(fixture.term('Project completion could not be verified. Refresh Operations before trying again.'));
  await expect(page.getByRole('button', { name: fixture.term('Completed'), exact: true })).toBeDisabled();
  await expect(page.getByText('CT-OPERATIONS-SAFE', { exact: true })).toBeVisible();
  await expect(page.getByRole('status')).toHaveCount(0);
  expect(fixture.completions).toHaveLength(1); expect(fixture.unexpected).toEqual([]);
});
