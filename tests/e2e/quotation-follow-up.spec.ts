import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import en from '../../messages/en.json';
import ar from '../../messages/ar.json';
import { priceQuotation, type CatalogItem, type MeasuredOpening, type OpeningChoice, type QuoteSnapshot } from '../../src/lib/workflow/pricing';
import type { CatalogSpecificationSelection } from '../../src/lib/quotations/catalogSpecificationSelection';
import type { FollowUpInput } from '../../src/lib/workflow/followUps';
import type { FieldProject } from '../../src/lib/offline/types';

// Exercise the actual quotation and follow-up form with local fixture APIs.
// External requests and every unplanned business write are blocked.
const localHeadless = [resolve('.next/cache/qa-client-name/chrome-headless-shell-mac-arm64/chrome-headless-shell'), resolve('artifacts/mini-crm-review-20261015/browser/chrome-headless-shell-mac-arm64/chrome-headless-shell')].find(path => existsSync(path));
test.use({ serviceWorkers: 'block', video: 'off', launchOptions: { executablePath: localHeadless } });
const projectId = '11111111-1111-4111-8111-111111111111';
const actor = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', role: 'Indoor Sales', name: 'Indoor employee', branch: 'Karkh' };
const opening: MeasuredOpening = { id: '22222222-2222-4222-8222-222222222222', floor: 'Ground', room: 'Office', width: 120, height: 150, quantity: 1, opening_type: 'Window', opening_direction: 'Hinged' };
const catalog: CatalogItem[] = [{ id: 'system', name: 'Other System', category: 'aluminum_system', unit: 'sqm', unit_price: 250000, is_active: true }];
const initialChoices: OpeningChoice[] = [{ openingId: opening.id, systemId: 'system', systemRate: 250000, glassId: '', extras: [] }];
let bundle: string, stylesheetLinks: string;
type Stats = { hasErrors(): boolean; toString(options: Record<string, unknown>): string };
type Webpack = ((configuration: Record<string, unknown>, callback: (error: Error | null, stats?: Stats) => void) => void) & { DefinePlugin: new (definitions: Record<string, string>) => unknown; optimize: { LimitChunkCountPlugin: new (options: { maxChunks: number }) => unknown } };

test.beforeAll(async ({ request }, info) => {
  const output = info.outputPath('quotation-follow-up-component');
  await mkdir(output, { recursive: true });
  const entry = resolve(output, 'entry.tsx'), loader = resolve(output, 'typescript-loader.cjs'), css = resolve(output, 'css-module-loader.cjs');
  await writeFile(entry, `import React from 'react';import {createRoot} from 'react-dom/client';import {I18nProvider} from '@/components/i18n/I18nProvider';import {QuotationWorkspace} from '@/components/workflow/QuotationWorkspace';createRoot(document.getElementById('root')!).render(<I18nProvider><QuotationWorkspace projectId="${projectId}"/></I18nProvider>);`);
  await writeFile(loader, "const ts=require('typescript');module.exports=function(source){return ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;};");
  await writeFile(css, `module.exports=function(source){const names=[...source.matchAll(/\\.([a-zA-Z_][\\w-]*)/g)].map(match=>match[1]);return 'export default '+JSON.stringify(Object.fromEntries(names.map(name=>[name,name])))+';';};`);
  const require = createRequire(resolve('package.json'));
  const { webpack } = require('next/dist/compiled/webpack/webpack') as { webpack: Webpack };
  await new Promise<void>((accept, reject) => webpack({ mode: 'production', target: 'web', context: process.cwd(), entry, output: { path: output, filename: 'component.js' }, resolve: { extensions: ['.tsx', '.ts', '.js', '.json'], alias: { '@': resolve('src') } }, module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: [loader] }, { test: /\.module\.css$/, use: [css] }] }, plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'production' }) }), new webpack.optimize.LimitChunkCountPlugin({ maxChunks: 1 })], optimization: { minimize: false }, performance: { hints: false } }, (error, stats) => error ? reject(error) : !stats || stats.hasErrors() ? reject(new Error(stats?.toString({ all: false, errors: true }) ?? 'Unable to bundle quotation.')) : accept()));
  bundle = await readFile(resolve(output, 'component.js'), 'utf8');
  const login = await request.get('/login');
  expect(login.status()).toBe(200);
  stylesheetLinks = [...(await login.text()).matchAll(/<link[^>]*rel="stylesheet"[^>]*>/g)].map(match => match[0]).join('');
});

async function fixture(page: Page, locale: 'en' | 'ar', options: { access?: 'prices'; role?: string } = {}) {
  let project: FieldProject = { id: projectId, project_number: 'PRJ-FOLLOW-UP', project_name: 'Quotation follow-up fixture', address: 'Baghdad', phone: '07000000000', branch: 'Karkh', structure_readiness: 'ready', sales_status: 'quotation_in_progress', created_by: actor.id, registeredBy: actor.name, created_at: '2026-12-12T08:00:00Z', updated_at: '2026-12-12T08:00:00Z', next_follow_up_at: null, project_notes: null };
  let quotation: QuoteSnapshot = { ...priceQuotation([opening], initialChoices, catalog, actor.id), version: 1 }, revision = 1, quoteReads = 0;
  const followUps: (FollowUpInput & { projectId: string; action: string })[] = [];
  const quotes: { choices: OpeningChoice[]; catalogSpecificationSelections: CatalogSpecificationSelection[] }[] = [];
  const errors: string[] = [], unexpected: string[] = [];
  await page.addInitScript(value => localStorage.setItem('alumex_locale', value), locale);
  await page.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== 'http://localhost:3003') { unexpected.push(`${request.method()} ${url.origin}`); return route.abort('blockedbyclient'); }
    if (url.pathname === '/api/workspace' && request.method() === 'PATCH') {
      const body = request.postDataJSON() as typeof followUps[number];
      assert.equal(body.projectId, projectId); assert.equal(body.action, 'follow-up');
      assert.equal(body.followUpOwnerId, actor.id); assert.equal(body.followUpType, 'call');
      assert.ok(Number.isFinite(Date.parse(body.nextFollowUp)));
      followUps.push(body);
      project = { ...project, next_follow_up_at: body.nextFollowUp, follow_up_type: body.followUpType, follow_up_owner_id: body.followUpOwnerId, project_notes: body.note, updated_at: '2026-12-12T09:00:00Z' };
      return route.fulfill({ json: { ok: true } });
    }
    if (url.pathname === `/api/sales-flow/${projectId}` && request.method() === 'POST') {
      const body = request.postDataJSON();
      assert.equal(body.action, 'save'); assert.equal(body.revision, revision);
      quotes.push(body);
      quotation = { ...priceQuotation([opening], body.choices, catalog, actor.id), version: 2, catalogSpecificationSelections: body.catalogSpecificationSelections };
      revision++;
      return route.fulfill({ json: { flow: { quotation, revision } } });
    }
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method())) { unexpected.push(`${request.method()} ${url.pathname}`); return route.fulfill({ status: 405, json: { error: 'Unplanned business write blocked.' } }); }
    if (url.pathname === `/quotation/${projectId}` && request.resourceType() === 'document') return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${stylesheetLinks}</head><body><div id="root"></div><script src="/qa/quotation-follow-up.js"></script></body></html>` });
    if (url.pathname === '/qa/quotation-follow-up.js') return route.fulfill({ contentType: 'text/javascript', body: bundle });
    if (url.pathname === `/api/sales-flow/${projectId}`) {
      quoteReads++;
      return route.fulfill({ json: { quotationAccess: options.access ?? 'full', project, client: { name: 'Fixture client', mobile: project.phone }, openings: [opening], catalog, history: [], sizeHistory: [], flow: { project_id: projectId, revision, stage: 'quotation', signed_at: null, contract: null, evidence: null, quotation } } });
    }
    if (url.pathname === '/api/workspace') return route.fulfill({ json: { actor: { ...actor, role: options.role ?? actor.role }, projects: [project], indoorSales: [{ id: actor.id, name: actor.name, role: 'Indoor Sales', branch: 'Karkh' }], outdoorSales: [] } });
    if (url.pathname.startsWith('/api/measurement-reports/')) return route.fulfill({ json: { reports: [] } });
    if (url.pathname === `/api/projects/${projectId}/files`) return route.fulfill({ json: { files: [], canUpload: false, maxBytes: 26214400 } });
    if (url.pathname.endsWith('/contract-revisions')) return route.fulfill({ json: { documentRevisions: [] } });
    if (url.pathname === '/favicon.ico') return route.fulfill({ status: 204, body: '' });
    if (url.pathname.startsWith('/api/')) return route.fulfill({ json: {} });
    return route.continue();
  });
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  return { followUps, quotes, errors, unexpected, reads: () => quoteReads };
}

for (const locale of ['en', 'ar'] as const) test(`${locale}: follow-up stays on the same project and preserves an unsaved quotation`, async ({ page }, info) => {
  const term = (key: string) => (locale === 'ar' ? ar : en).terms[key as keyof typeof en.terms] ?? key;
  const state = await fixture(page, locale);
  await page.goto(`/quotation/${projectId}`);
  const followUp = page.getByRole('button', { name: term('Follow up'), exact: true });
  const dialog = page.getByRole('dialog', { name: term('Record follow-up'), exact: true });
  await followUp.click();
  await expect(dialog).toContainText('PRJ-FOLLOW-UP');
  await dialog.getByRole('button', { name: term('Close follow-up panel'), exact: true }).click();
  await expect(dialog).toHaveCount(0); await expect(followUp).toBeFocused();
  await page.getByRole('button', { name: term('Edit quotation'), exact: true }).click();
  const rate = page.locator(`[data-opening-id="${opening.id}"]`).getByRole('spinbutton', { name: term('Quotation system rate (IQD / m²)'), exact: true });
  await rate.fill('270000');
  await followUp.click();
  await dialog.getByRole('combobox', { name: term('Follow-up type'), exact: true }).selectOption('call');
  await dialog.getByRole('combobox', { name: term('Responsible Indoor Sales'), exact: true }).selectOption(actor.id);
  await dialog.locator('input[name="nextFollowUp"]').fill('2026-12-22T10:00');
  await dialog.getByRole('textbox', { name: term('Follow-up note'), exact: true }).fill('Call after reviewing this quotation');
  const readsBefore = state.reads();
  await dialog.getByRole('button', { name: term('Save follow-up'), exact: true }).click();
  await expect(dialog).toHaveCount(0); await expect(page.getByText(term('Follow-up saved.'), { exact: true })).toBeVisible();
  await expect.poll(state.reads).toBeGreaterThan(readsBefore);
  await expect(rate).toHaveValue('270000');
  expect(state.followUps).toHaveLength(1); expect(state.quotes).toHaveLength(0);
  expect(state.followUps[0].note).toBe('Call after reviewing this quotation');
  expect(page.url()).toBe(`http://localhost:3003/quotation/${projectId}`);
  for (const select of await page.locator('[data-catalog-sheet-selector] select').all()) if (await select.inputValue() === '') await select.selectOption('none');
  await page.getByRole('button', { name: term('Save revised quotation'), exact: true }).click();
  await expect(page.getByRole('button', { name: term('Edit quotation'), exact: true })).toBeVisible();
  await expect(followUp).toBeVisible();
  expect(state.quotes).toHaveLength(1); expect(state.quotes[0].choices[0].systemRate).toBe(270000);
  await followUp.click();
  await expect(dialog.getByRole('textbox', { name: term('Follow-up note'), exact: true })).toHaveValue('Call after reviewing this quotation');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await dialog.screenshot({ path: info.outputPath(`${locale}-quotation-follow-up.png`) });
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});

for (const restriction of ['prices', 'Outdoor Sales'] as const) test(`${restriction}: quotation follow-up is unavailable without full CRM access`, async ({ page }) => {
  const state = await fixture(page, 'en', restriction === 'prices' ? { access: 'prices' } : { role: restriction });
  await page.goto(`/quotation/${projectId}`);
  await expect(page.getByRole('heading', { name: 'Quotation', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Follow up', exact: true })).toHaveCount(0);
  expect(state.followUps).toHaveLength(0); expect(state.quotes).toHaveLength(0);
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});
