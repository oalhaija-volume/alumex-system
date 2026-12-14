import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import en from '../../messages/en.json';
import ar from '../../messages/ar.json';
import { calculateSnapshotSellingPrice, defaultSkylightSnapshot, SkylightIncompletePricingError, type SkylightDesignSnapshot } from '../../src/lib/skylight-engine/snapshot';
import type { Json } from '../../src/lib/supabase/database.types';
import type { SkylightCalculation, SkylightCalculationContext } from '../../src/lib/skylight-workflow/types';

// Render actual calculator and quotation components with every request intercepted.
// No development server, authenticated session, or business record is used.
const origin = 'http://localhost:3003';
const output = resolve(`.next/cache/qa-skylight-tbd-action-${process.pid}`);
const projectId = '11111111-1111-4111-8111-111111111111';
const openingId = '22222222-2222-4222-8222-222222222222';
const engineerId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const calculatorPath = `/skylight?projectId=${projectId}&openingId=${openingId}`;
const quotationPath = `/skylight?projectId=${projectId}&view=quotation`;
const actionKey = 'Create quotation (TBD)';
const explanationKey = 'Create a quotation now with unfinished prices marked TBD. You can complete the missing values later.';
const unfinishedBasePrices = ['curbConcrete', 'curbCapping', 'curbFlashing'];
const localHeadless = resolve('.next/cache/qa-client-name/chrome-headless-shell-mac-arm64/chrome-headless-shell');
test.use({ serviceWorkers: 'block', video: 'off', launchOptions: { executablePath: existsSync(localHeadless) ? localHeadless : undefined } });

test.beforeAll(async () => {
  mkdirSync(output, { recursive: true });
  writeFileSync(resolve(output, 'entry.tsx'), `import React from 'react';import{createRoot}from'react-dom/client';import{I18nProvider}from'@/components/i18n/I18nProvider';import{SkylightProjectWorkspace}from'@/components/skylight/SkylightProjectWorkspace';import{SkylightQuotationWorkspace}from'@/components/skylight/SkylightQuotationWorkspace';const q=new URLSearchParams(location.search);createRoot(document.getElementById('root')!).render(<I18nProvider>{q.get('view')==='quotation'?<SkylightQuotationWorkspace projectId="${projectId}"/>:<SkylightProjectWorkspace projectId="${projectId}" openingId="${openingId}"/>}</I18nProvider>);`);
  writeFileSync(resolve(output, 'link.tsx'), "import React from 'react';export default function Link({href,children,className}:{href:string;children:React.ReactNode;className?:string}){return <a href={href} className={className}>{children}</a>;}");
  writeFileSync(resolve(output, 'navigation.ts'), 'export const useRouter=()=>({push:(href:string)=>window.location.assign(href)});');
  writeFileSync(resolve(output, 'typescript-loader.cjs'), "const ts=require('typescript');module.exports=function(source){return ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;};");
  writeFileSync(resolve(output, 'css-loader.cjs'), 'module.exports=function(source){return\'const s=document.createElement("style");s.textContent=\'+JSON.stringify(source)+\';document.head.appendChild(s);\';};');
  const require = createRequire(resolve('package.json'));
  const { webpack } = require('next/dist/compiled/webpack/webpack');
  type Stats = { hasErrors(): boolean; toString(options: { all: boolean; errors: boolean }): string };
  await new Promise<void>((accept, reject) => webpack({ mode: 'production', target: 'web', context: process.cwd(),
    entry: resolve(output, 'entry.tsx'), output: { path: output, filename: 'component.js' },
    resolve: { extensions: ['.tsx', '.ts', '.js', '.json'], alias: {
      '@': resolve('src'), 'next/link$': resolve(output, 'link.tsx'), 'next/navigation$': resolve(output, 'navigation.ts'),
    } },
    module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: [resolve(output, 'typescript-loader.cjs')] }, { test: /\.css$/, use: [resolve(output, 'css-loader.cjs')] }] },
    plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'production' }) }), new webpack.optimize.LimitChunkCountPlugin({ maxChunks: 1 })],
    optimization: { minimize: false }, performance: { hints: false },
  }, (error: Error | null, stats: Stats) => error ? reject(error) : stats.hasErrors() ? reject(new Error(stats.toString({ all: false, errors: true }))) : accept()));
});

type Submitted = { action: 'save' | 'complete'; projectId: string; openingId: string; calculationRevision: number; quotationRevision: number; snapshot: SkylightDesignSnapshot };
async function mount(page: Page, locale: 'en' | 'ar', failure: 0 | 500 | 409 = 0, readyToComplete = false) {
  const terms = (locale === 'en' ? en : ar).terms as Record<string, string>;
  const term = (key: string) => terms[key] ?? key;
  const snapshot = defaultSkylightSnapshot();
  snapshot.project = { ...snapshot.project, length: 4, width: 3 };
  if (readyToComplete) {
    snapshot.project.screwCount = 0;
    snapshot.currency.iqdPerUsd = '1540';
    for (const id of unfinishedBasePrices) snapshot.prices[id] = '';
  }
  let job: SkylightCalculation = { id: '33333333-3333-4333-8333-333333333333', project_id: projectId, opening_id: openingId,
    opening_snapshot: { id: openingId, width: 400, height: 300, quantity: 1, floor: 'Roof', room: 'Atrium', opening_type: 'Skylight' },
    status: 'draft', revision: 2, request_cycle: 1, source_workflow_revision: 7, assigned_to: engineerId, requested_by: engineerId,
    requested_at: '2026-12-14T09:00:00Z', snapshot: snapshot as unknown as Json, selling_price_iqd: null, engine_version: '78',
    completed_by: null, completed_at: null, updated_at: '2026-12-14T09:00:00Z' };
  const posts: Submitted[] = [], errors: string[] = [], unexpected: string[] = [];
  const cssFiles = readdirSync(resolve('.next/static/chunks')).filter(file => file.endsWith('.css'));
  assert(cssFiles.length, 'Existing compiled application CSS is required.');
  const styles = cssFiles.map(file => `<link rel="stylesheet" href="/_next/static/chunks/${file}">`).join('');
  const html = `<!doctype html><html lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${styles}</head><body><div id="root"></div><script src="/qa/skylight-tbd-action.js"></script></body></html>`;
  await page.addInitScript(value => {
    localStorage.setItem('alumex_locale', value);
    Object.assign(window, { skylightTbdPrintCalls: 0 });
    window.print = () => { const state = window as unknown as { skylightTbdPrintCalls: number }; state.skylightTbdPrintCalls++; };
  }, locale);
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== origin) { unexpected.push(request.method() + ' ' + url.origin); return route.abort('blockedbyclient'); }
    if (url.pathname === '/skylight' && request.resourceType() === 'document') return route.fulfill({ contentType: 'text/html', body: html });
    if (url.pathname === '/qa/skylight-tbd-action.js') return route.fulfill({ contentType: 'text/javascript', body: readFileSync(resolve(output, 'component.js')) });
    if (url.pathname === '/api/notifications' && request.method() === 'GET') return route.fulfill({ json: { userId: engineerId, role: 'Project Engineer', notifications: [], unreadCount: 0, remindersAvailable: true } });
    if (url.pathname === `/api/projects/${projectId}/files` && request.method() === 'GET') return route.fulfill({ json: { files: [], canUpload: false, maxBytes: 26_214_400 } });
    if (url.pathname === '/api/skylight-calculations') {
      if (request.method() === 'POST') {
        const body = request.postDataJSON() as Submitted; posts.push(body);
        expect(body.projectId).toBe(projectId); expect(body.openingId).toBe(openingId);
        expect(body.calculationRevision).toBe(job.revision); expect(body.quotationRevision).toBe(7);
        if (failure) return route.fulfill({ status: failure, json: { error: failure === 409 ? 'The project or calculation changed. Reload before continuing.' : 'Unable to save skylight calculation.' } });
        if (body.action === 'complete') {
          let trusted: ReturnType<typeof calculateSnapshotSellingPrice>;
          try { trusted = calculateSnapshotSellingPrice(body.snapshot); }
          catch (error) {
            const missingInputs = error instanceof SkylightIncompletePricingError ? error.missingInputs : undefined;
            return route.fulfill({ status: 400, json: { error: (error as Error).message, missingInputs } });
          }
          job = { ...job, status: 'completed', revision: job.revision + 1, snapshot: body.snapshot as unknown as Json,
            selling_price_iqd: trusted.sellingPriceIqd, engine_version: trusted.engineVersion,
            completed_by: engineerId, completed_at: '2026-12-14T09:00:00Z' };
          return route.fulfill({ json: { calculation: job, quotationRevision: 7, sellingPriceIqd: trusted.sellingPriceIqd } });
        }
        expect(body.action).toBe('save');
        expect(body.snapshot.currency.iqdPerUsd).toBe('');
        expect(body.snapshot.project.screwCount).toBeUndefined();
        for (const id of unfinishedBasePrices) expect(body.snapshot.prices[id]).toBeUndefined();
        job = { ...job, revision: job.revision + 1, snapshot: body.snapshot as unknown as Json };
        return route.fulfill({ json: { calculation: job, quotationRevision: 7 } });
      }
      if (url.searchParams.get('view') === 'quotation') return route.fulfill({ json: {
        reference: 'SQ-PRJ-202612-0001', issuedAt: '2026-12-14T09:00:00Z', workflowRevision: 7,
        project: { id: projectId, name: 'Synthetic unfinished skylight', number: 'PRJ-202612-0001', address: 'Synthetic site', branch: 'Karkh' },
        client: { name: 'Synthetic customer', mobile: '07000000000' }, items: [{ calculationId: job.id, calculationRevision: job.revision,
          requestCycle: 1, opening: { id: openingId, width: 400, height: 300, quantity: 1, floor: 'Roof', room: 'Atrium', opening_type: 'Skylight' },
          status: job.status, unitPriceIqd: job.selling_price_iqd, totalIqd: job.selling_price_iqd, completedAt: job.completed_at }],
        pricedTotalIqd: job.selling_price_iqd ?? 0, hasPendingPrices: job.status !== 'completed',
      } });
      const context: SkylightCalculationContext = { calculation: job, projectLabel: 'Synthetic unfinished skylight', quotationRevision: 7,
        canCalculate: true, canViewQuotation: false, readOnly: job.status === 'completed',
        opening: { id: openingId, width: 400, height: 300, quantity: 1, floor: 'Roof', room: 'Atrium', opening_type: 'Skylight', opening_direction: null } };
      return route.fulfill({ json: context });
    }
    if (!['GET', 'HEAD'].includes(request.method())) { unexpected.push(request.method() + ' ' + url.pathname); return route.fulfill({ status: 405 }); }
    if (url.pathname.startsWith('/_next/static/')) {
      const path = resolve('.next/static', url.pathname.slice('/_next/static/'.length));
      if (path.startsWith(resolve('.next/static') + '/') && existsSync(path)) return route.fulfill({ path });
    }
    const path = resolve('public', url.pathname.slice(1));
    if (path.startsWith(resolve('public') + '/') && existsSync(path)) return route.fulfill({ path });
    if (url.pathname === '/favicon.ico') return route.fulfill({ status: 204 });
    unexpected.push(request.method() + ' ' + url.pathname); return route.fulfill({ status: 404 });
  });
  await page.goto(calculatorPath);
  await expect(page.getByRole('button', { name: term(actionKey), exact: true })).toBeEnabled();
  return { term, posts, errors, unexpected, job: () => job };
}

for (const locale of ['en', 'ar'] as const) {
  test(`${locale}: blank rates, screw count and FX create a printable TBD quotation and stay editable`, async ({ page }, info) => {
    const f = await mount(page, locale);
    await expect(page.getByText(f.term(explanationKey), { exact: true })).toBeVisible();
    const completion = page.locator('.ss-completion');
    const createQuotation = completion.getByRole('button', { name: f.term(actionKey), exact: true });
    await expect(completion.getByRole('button').first()).toHaveText(f.term(actionKey));
    await expect(page.getByTestId('skylight-exchange-rate')).toHaveValue('');
    await expect(page.getByTestId('skylight-screws')).toHaveValue('');
    for (const id of unfinishedBasePrices) await expect(page.getByTestId(`price-${id}`)).toHaveValue('');
    await page.locator('.ss-completion').screenshot({ path: info.outputPath('tbd-creation-actions.png') });
    await createQuotation.click();
    await expect(page).toHaveURL(origin + quotationPath);
    const quotation = page.getByTestId('skylight-quotation'); await expect(quotation).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
    const item = quotation.locator(`[data-skylight-opening="${openingId}"]`);
    await expect(item).toContainText('TBD'); expect(await item.locator('td').allTextContents()).toContain('TBD');
    await expect(quotation).toContainText(f.term('Skylight prices marked TBD are not included in the total.'));
    expect(f.posts).toHaveLength(1); expect(f.posts[0].action).toBe('save');
    expect(f.job().status).toBe('draft'); expect(f.job().selling_price_iqd).toBeNull();
    await page.getByRole('button', { name: f.term('Print skylight quotation'), exact: true }).click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { skylightTbdPrintCalls: number }).skylightTbdPrintCalls)).toBe(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath('tbd-quotation.png'), fullPage: true });
    await page.pdf({ path: info.outputPath('tbd-quotation.pdf'), format: 'A4', printBackground: true });
    await page.goto(calculatorPath);
    for (const id of unfinishedBasePrices) {
      await expect(page.getByTestId(`price-${id}`)).toBeEditable();
      await expect(page.getByTestId(`price-${id}`)).toHaveValue('');
    }
    await expect(page.getByTestId('skylight-screws')).toHaveValue('');
    await expect(page.getByTestId('skylight-exchange-rate')).toHaveValue('');
    expect(f.errors).toEqual([]); expect(f.unexpected).toEqual([]);
  });

  test(`${locale}: failed save and stale revisions preserve blank values without navigating`, async ({ page }) => {
    for (const failure of [500, 409] as const) {
      await page.unrouteAll({ behavior: 'wait' });
      const f = await mount(page, locale, failure);
      await page.getByRole('button', { name: f.term(actionKey), exact: true }).click();
      await expect(page.getByRole('alert').first()).toBeVisible();
      await expect(page).toHaveURL(origin + calculatorPath);
      await expect(page.getByTestId('skylight-exchange-rate')).toHaveValue('');
      await expect(page.getByTestId('price-curbConcrete')).toHaveValue('');
      expect(f.posts).toHaveLength(1); expect(f.job().revision).toBe(2);
      if (failure === 409) await expect(page.getByRole('button', { name: f.term(actionKey), exact: true })).toBeDisabled();
      expect(f.errors).toEqual([]); expect(f.unexpected).toEqual([]);
    }
  });

  test(`${locale}: final completion still requires the screw count before the separate TBD action`, async ({ page }) => {
    const f = await mount(page, locale);
    await page.getByRole('button', { name: f.term('Complete skylight quotation'), exact: true }).click();
    await expect(page.locator('#skylight-issue-quantity-screws')).toBeVisible();
    for (const id of unfinishedBasePrices) await expect(page.locator(`#skylight-issue-price-${id}`)).toHaveCount(0);
    await expect(page).toHaveURL(origin + calculatorPath);
    expect(f.posts[0].action).toBe('complete'); expect(f.job().selling_price_iqd).toBeNull();
    await page.getByRole('button', { name: f.term(actionKey), exact: true }).click();
    await expect(page).toHaveURL(origin + quotationPath);
    expect(f.posts.map(post => post.action)).toEqual(['complete', 'save']);
    expect(f.errors).toEqual([]); expect(f.unexpected).toEqual([]);
  });

  test(`${locale}: an engineer completes and prints a priced quotation with all three base prices blank`, async ({ page }, info) => {
    const f = await mount(page, locale, 0, true);
    for (const id of unfinishedBasePrices) await expect(page.getByTestId(`price-${id}`)).toHaveValue('');
    await expect(page.getByTestId('skylight-selling-iqd')).toHaveText('IQD 4,575,063');
    await page.getByRole('button', { name: f.term('Complete skylight quotation'), exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: f.term('Skylight quotation saved. The sales quotation remains unchanged.') })).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(f.posts).toHaveLength(1);
    expect(f.posts[0].action).toBe('complete');
    expect(f.job().status).toBe('completed');
    expect(f.job().selling_price_iqd).toBe(4_575_063);
    for (const id of unfinishedBasePrices) expect(f.posts[0].snapshot.prices[id]).toBe('');
    await page.getByRole('link', { name: f.term('View skylight quotation'), exact: true }).click();
    await expect(page).toHaveURL(origin + quotationPath);
    const quotation = page.getByTestId('skylight-quotation');
    await expect(quotation).toBeVisible();
    await expect(quotation.locator(`[data-skylight-opening="${openingId}"]`)).not.toContainText('TBD');
    await page.getByRole('button', { name: f.term('Print skylight quotation'), exact: true }).click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { skylightTbdPrintCalls: number }).skylightTbdPrintCalls)).toBe(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath('optional-base-prices-quotation.png'), fullPage: true });
    expect(f.errors).toEqual([]); expect(f.unexpected).toEqual([]);
  });
}
