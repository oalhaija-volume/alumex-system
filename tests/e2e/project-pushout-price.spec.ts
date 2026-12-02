import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { priceQuotationWithSizeChanges } from '../../src/lib/workflow/openingSizeChanges';
import { quotationPriceKey, repriceQuotation, type CatalogItem, type MeasuredOpening, type QuoteSnapshot } from '../../src/lib/workflow/pricing';
import { projectQuotationCatalog } from '../../src/lib/workflow/projectPricing';

// Browser connector tools are unavailable. Render the actual workspace with
// isolated fixture APIs; every business write and external request is blocked.
const output = resolve(`.next/cache/qa-project-pushout-${Date.now()}-${process.pid}`);
const localHeadless = resolve('.next/cache/qa-client-name/chrome-headless-shell-mac-arm64/chrome-headless-shell');
test.use({ serviceWorkers: 'block', video: 'off', launchOptions: { executablePath: existsSync(localHeadless) ? localHeadless : undefined } });
const projectId = '8fa923dd-9156-4b3d-8a91-e0b56100b197';
const pushoutId = 'd513bde1-3afb-44f7-80a9-6e2462e77043';
const project = { id: projectId, project_number: 'PRJ-202612-0038', project_name: 'Project Pushout fixture',
  address: 'Baghdad', branch: 'Karkh', sales_status: 'ready_for_quotation' };
const actor = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', name: 'Indoor fixture employee', role: 'Indoor Sales', branch: 'Karkh' };
const openings: MeasuredOpening[] = [{ id: 'curtain-opening', floor: 'GF', room: 'Office', width: 100, height: 100,
  quantity: 1, opening_type: 'Curtain Wall', opening_direction: null }];
const catalog: CatalogItem[] = [
  { id: 'curtain', name: 'Curtain Wall', category: 'facade_service', unit: 'sqm', unit_price: 240000, is_active: true },
  { id: pushoutId, name: 'Curtain Wall Pushout', category: 'addon', unit: 'item', unit_price: 800000, is_active: true },
];

test.beforeAll(async () => {
  mkdirSync(output, { recursive: true });
  writeFileSync(resolve(output, 'entry.tsx'), `import React from 'react';import {createRoot} from 'react-dom/client';import {I18nProvider} from '@/components/i18n/I18nProvider';import {QuotationWorkspace} from '@/components/workflow/QuotationWorkspace';createRoot(document.getElementById('root')!).render(<I18nProvider><QuotationWorkspace projectId="${projectId}"/></I18nProvider>);`);
  writeFileSync(resolve(output, 'loader.cjs'), `const ts=require('typescript');module.exports=function(source){return ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;};`);
  const require = createRequire(resolve('package.json'));
  const { webpack } = require('next/dist/compiled/webpack/webpack');
  type Stats = { hasErrors(): boolean; toString(options: { all: boolean; errors: boolean }): string };
  await new Promise<void>((accept, reject) => webpack({ mode: 'production', target: 'web', context: process.cwd(), devtool: false,
    entry: resolve(output, 'entry.tsx'), output: { path: output, filename: 'workspace.js' },
    resolve: { extensions: ['.tsx', '.ts', '.js', '.json'], alias: { '@': resolve('src') } },
    module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: [resolve(output, 'loader.cjs')] }] },
    plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'production' }) })],
    optimization: { minimize: false }, performance: { hints: false } }, (error: Error | null, stats: Stats) => error ? reject(error)
    : stats.hasErrors() ? reject(new Error(stats.toString({ all: false, errors: true }))) : accept()));
});

for (const locale of ['en', 'ar']) test(`${locale}: project Pushouts use 750000 IQD in selection, saved quotation and refreshed prices`, async ({ page, context, request }) => {
  const messages = JSON.parse(readFileSync(resolve(`messages/${locale}.json`), 'utf8'));
  const term = (key: string) => messages.terms[key] ?? key;
  const money = (value: number) => new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 }).format(value) + (locale === 'ar' ? ' د.ع' : ' IQD');
  let saved: QuoteSnapshot | null = null;
  let revision = 0;
  const posts: Record<string, unknown>[] = [], errors: string[] = [], unexpected: string[] = [];
  const login = await request.get('/login'); expect(login.status()).toBe(200);
  const styles = [...(await login.text()).matchAll(/<link[^>]*rel="stylesheet"[^>]*>/g)].map(match => match[0]).join('');
  const html = `<!doctype html><html lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${styles}</head><body><div id="root"></div><script src="/qa/project-pushout-workspace.js"></script></body></html>`;
  await context.addInitScript(value => localStorage.setItem('alumex_locale', value), locale);
  await context.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== 'http://localhost:3003') { unexpected.push(req.method() + ' ' + url.origin); return route.abort('blockedbyclient'); }
    if (url.pathname === `/quotation/${projectId}` && req.resourceType() === 'document') return route.fulfill({ contentType: 'text/html', body: html });
    if (url.pathname === '/qa/project-pushout-workspace.js') return route.fulfill({ contentType: 'text/javascript', body: readFileSync(resolve(output, 'workspace.js')) });
    if (/^\/qa\/[0-9]+\.workspace\.js$/.test(url.pathname)) return route.fulfill({ contentType: 'text/javascript', body: readFileSync(resolve(output, url.pathname.slice('/qa/'.length))) });
    if (url.pathname === `/api/sales-flow/${projectId}` && req.method() === 'POST') {
      const body = req.postDataJSON(); assert.equal(body.revision, revision);
      const scopedCatalog = projectQuotationCatalog(project, catalog);
      if (body.action === 'preview-prices') {
        assert(saved);
        const next = repriceQuotation(saved, scopedCatalog, actor.id);
        return route.fulfill({ json: { quotation: next, priceKey: quotationPriceKey(next), revision } });
      }
      const next = body.action === 'update-prices' ? repriceQuotation(saved!, scopedCatalog, actor.id)
        : priceQuotationWithSizeChanges(openings, body.choices, scopedCatalog, actor.id, body.additionalItems, body.discountPercent, saved ?? undefined);
      saved = { ...next, version: (saved?.version ?? 0) + 1 }; revision++; posts.push(body);
      return route.fulfill({ json: { flow: { quotation: saved, revision } } });
    }
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method())) { unexpected.push(req.method() + ' ' + url.pathname); return route.fulfill({ status: 405, json: { error: 'Unexpected business write blocked' } }); }
    // Intentionally return the raw shared 800000 catalog to exercise the
    // client-side project projection independently of the API projection.
    if (url.pathname === `/api/sales-flow/${projectId}`) return route.fulfill({ json: { project, quotationAccess: 'full',
      client: { name: 'Fixture client', mobile: '07700000000' }, openings, catalog, history: [],
      flow: saved ? { project_id: projectId, revision, stage: 'quotation', signed_at: null, quotation: saved, contract: null, evidence: null } : null } });
    if (url.pathname.startsWith('/api/measurement-reports/')) return route.fulfill({ json: { reports: [] } });
    if (url.pathname.startsWith('/api/')) return route.fulfill({ json: { actor, projects: [project], queue: [], openings: [], indoorSales: [], outdoorSales: [], syncedAt: null } });
    return route.continue();
  });
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.goto(`/quotation/${projectId}`);
  const picker = page.getByRole('combobox', { name: term('Add product or service'), exact: true });
  await expect(picker.locator(`option[value="${pushoutId}"]`)).toContainText(money(750000));
  await expect(picker.locator(`option[value="${pushoutId}"]`)).not.toContainText(money(800000));
  await picker.selectOption(pushoutId);
  const pushout = page.getByRole('region', { name: term('Curtain Wall Pushout'), exact: true });
  await pushout.getByRole('spinbutton').fill('2');
  await expect(pushout).toContainText(money(1500000));
  await expect(page.getByLabel(term('Draft total'), { exact: true })).toHaveText(money(1740000));
  await expect(page.getByRole('spinbutton', { name: term('Skylight unit price (IQD)'), exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath(`${locale}-project-pushout-draft.png`), fullPage: true });
  await page.getByRole('button', { name: term('Generate quotation'), exact: true }).click();
  await expect.poll(() => posts.length).toBe(1);
  await expect(page.locator('.document-total strong')).toHaveText(money(1740000));
  expect(saved!.additionalItems?.[0]).toMatchObject({ id: pushoutId, rate: 750000, quantity: 2, total: 1500000 });
  await page.reload();
  await expect(page.locator('.document-total strong')).toHaveText(money(1740000));
  await page.getByRole('button', { name: term('Edit quotation'), exact: true }).click();
  await expect(pushout).toContainText(money(750000));
  await expect(pushout.getByRole('spinbutton')).toHaveValue('2');
  await page.getByRole('button', { name: term('Cancel changes'), exact: true }).click();
  await page.getByRole('button', { name: term('Update prices'), exact: true }).click();
  await page.getByRole('button', { name: term('Save updated prices'), exact: true }).click();
  await expect.poll(() => posts.length).toBe(2);
  expect(saved!.additionalItems?.[0].rate).toBe(750000);
  await expect(page.locator('.document-total strong')).toHaveText(money(1740000));
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('.commercial-document')).toContainText('750,000');
  await expect(page.locator('.commercial-document')).toContainText('1,500,000');
  await page.screenshot({ path: test.info().outputPath(`${locale}-project-pushout-print.png`), fullPage: true });
  if (test.info().project.name === 'desktop-chromium') await page.pdf({ path: test.info().outputPath(`${locale}-project-pushout.pdf`), format: 'A4', printBackground: true });
  expect(catalog[1].unit_price).toBe(800000);
  expect(errors).toEqual([]); expect(unexpected).toEqual([]);
});
