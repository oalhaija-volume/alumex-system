import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import en from '../../messages/en.json';
import ar from '../../messages/ar.json';
import { buildAgreement2027Snapshot, emptyAgreement2027Fields } from '../../src/lib/contracts/agreement2027';
import { agreement2027Terms } from '../../src/lib/contracts/agreement2027Content';
import { priceQuotation, type CatalogItem, type MeasuredOpening } from '../../src/lib/workflow/pricing';
import type { ContractSnapshot, SalesFlow } from '../../src/lib/workflow/types';

// Render the actual components while every business request is intercepted.
// Browser connector tools are unavailable in this session.
const output = resolve('.next/cache/qa-contract-tbd-skylight');
const localHeadless = resolve('.next/cache/qa-client-name/chrome-headless-shell-mac-arm64/chrome-headless-shell');
test.use({ serviceWorkers: 'block', video: 'off', launchOptions: { executablePath: existsSync(localHeadless) ? localHeadless : undefined } });
const projectId = '11111111-1111-4111-8111-111111111111';
const endpoint = `/api/sales-flow/${projectId}`;
const generationMessage = 'You can generate a contract with TBD skylight prices. The total remains provisional until the engineer completes the calculation.';

test.beforeAll(async () => {
  mkdirSync(output, { recursive: true });
  writeFileSync(resolve(output, 'entry.tsx'), `import React from 'react';import {createRoot} from 'react-dom/client';import {I18nProvider} from '@/components/i18n/I18nProvider';import {QuotationWorkspace} from '@/components/workflow/QuotationWorkspace';import {ContractWorkspace} from '@/components/workflow/ContractWorkspace';const Content=location.pathname.startsWith('/contract/')?ContractWorkspace:QuotationWorkspace;createRoot(document.getElementById('root')!).render(<I18nProvider><Content projectId="${projectId}"/></I18nProvider>);`);
  writeFileSync(resolve(output, 'typescript-loader.cjs'), `const ts=require('typescript');module.exports=function(source){return ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;};`);
  writeFileSync(resolve(output, 'css-module-loader.cjs'), `const crypto=require('node:crypto');module.exports=function(source){const prefix='qa'+crypto.createHash('sha256').update(this.resourcePath).digest('hex').slice(0,8)+'_';const names={},globals=[];const protectedCss=source.replace(/:global\\(([^)]+)\\)/g,(_,selector)=>'___QAGLOBAL'+(globals.push(selector)-1)+'___');const css=protectedCss.replace(/\\.([a-zA-Z_][\\w-]*)/g,(_,name)=>'.'+(names[name]??=(prefix+name))).replace(/___QAGLOBAL([0-9]+)___/g,(_,index)=>globals[Number(index)]);return 'const style=document.createElement("style");style.textContent='+JSON.stringify(css)+';document.head.append(style);export default '+JSON.stringify(names)+';';};`);
  const require = createRequire(resolve('package.json'));
  const { webpack } = require('next/dist/compiled/webpack/webpack');
  type Stats = { hasErrors(): boolean; toString(options: { all: boolean; errors: boolean }): string };
  await new Promise<void>((accept, reject) => webpack({
    mode: 'production', target: 'web', context: process.cwd(), devtool: false,
    entry: resolve(output, 'entry.tsx'), output: { path: output, filename: 'component.js' },
    resolve: { extensions: ['.tsx', '.ts', '.js', '.json'], alias: { '@': resolve('src') } },
    module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: [resolve(output, 'typescript-loader.cjs')] }, { test: /\.module\.css$/, use: [resolve(output, 'css-module-loader.cjs')] }] },
    plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'production' }) }), new webpack.optimize.LimitChunkCountPlugin({ maxChunks: 1 })],
    optimization: { minimize: false }, performance: { hints: false },
  }, (error: Error | null, stats: Stats) => error ? reject(error) : stats.hasErrors() ? reject(new Error(stats.toString({ all: false, errors: true }))) : accept()));
});

for (const locale of ['en', 'ar'] as const) for (const allTbd of [false, true]) {
  test(`${locale}: ${allTbd ? 'Sales Manager all-TBD' : 'Indoor Sales mixed'} creates a provisional contract`, async ({ page, context, request }) => {
    const actor = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', name: 'Sales employee', role: allTbd ? 'Sales Manager' : 'Indoor Sales', branch: 'Karkh' };
    const messages = locale === 'en' ? en : ar;
    const term = (key: string) => (messages.terms as Record<string, string>)[key] ?? key;
    const skylight: MeasuredOpening = { id: 'pending-skylight', floor: 'RF', room: 'Skylight', width: 200, height: 300, quantity: 1, opening_type: 'Skylight', opening_direction: null };
    const window: MeasuredOpening = { id: 'priced-window', floor: 'GF', room: 'Office', width: 100, height: 100, quantity: 1, opening_type: 'Window', opening_direction: 'Sliding' };
    const catalog: CatalogItem[] = [{ id: 'system', name: 'Alumex System', category: 'aluminum_system', unit: 'sqm', unit_price: 500000, is_active: true }];
    const openings = allTbd ? [skylight] : [window, skylight];
    const choices = openings.map(opening => ({ openingId: opening.id, systemId: opening.opening_type === 'Skylight' ? '' : 'system', glassId: '', extras: [] }));
    const quotation = { ...priceQuotation(openings, choices, catalog, actor.id), version: 2, createdAt: '2026-12-07T09:00:00Z' };
    const savedQuotation = structuredClone(quotation);
    const client = { name: 'Pending skylight client', mobile: '07700000000', client_type: 'individual' };
    const project = { id: projectId, project_name: 'TBD contract fixture', project_number: 'PRJ-TBD-CONTRACT', address: 'Saved project address', branch: 'Karkh' as const, sales_status: 'quotation_approved', structure_readiness: 'ready', created_by: actor.id, registeredBy: actor.name, created_at: '2026-12-07T08:00:00Z', updated_at: '2026-12-07T09:00:00Z' };
    let flow: SalesFlow = { project_id: projectId, revision: 3, stage: 'approved', quotation: structuredClone(quotation), contract: null, signed_at: null, evidence: null };
    const posts: unknown[] = [], unexpected: string[] = [], errors: string[] = [];
    const login = await request.get('/login'); expect(login.status()).toBe(200);
    const styles = [...(await login.text()).matchAll(/<link[^>]*rel="stylesheet"[^>]*>/g)].map(match => match[0]).join('');
    const html = `<!doctype html><html lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${styles}</head><body><div id="root"></div><script src="/qa/contract-tbd-skylight.js"></script></body></html>`;
    await context.addInitScript(value => localStorage.setItem('alumex_locale', value), locale);
    await context.route('**/*', async route => {
      const req = route.request(), url = new URL(req.url());
      if (url.origin !== 'http://localhost:3003') { unexpected.push(req.method() + ' ' + url.origin); return route.abort('blockedbyclient'); }
      if ([`/quotation/${projectId}`, `/contract/${projectId}`].includes(url.pathname) && req.resourceType() === 'document') return route.fulfill({ contentType: 'text/html', body: html });
      if (url.pathname === '/qa/contract-tbd-skylight.js') return route.fulfill({ contentType: 'text/javascript', body: readFileSync(resolve(output, 'component.js')) });
      if (url.pathname === endpoint && req.method() === 'POST') {
        const body = req.postDataJSON(); assert.deepEqual(body, { action: 'contract', revision: 3, template: 'commercial' });
        const fields = emptyAgreement2027Fields(); fields.clientLegalName = client.name;
        const contract: ContractSnapshot = { number: 'KAR-PRJ-TBD-CONTRACT-1', createdAt: '2026-12-07T10:00:00Z', createdBy: actor.id, template: 'commercial', branch: 'Karkh', client: structuredClone(client), project: { name: project.project_name, number: project.project_number, address: project.address, branch: project.branch }, quotation: structuredClone(flow.quotation), terms: agreement2027Terms('commercial'), agreement2027: buildAgreement2027Snapshot(flow.quotation, 'commercial', fields) };
        flow = { ...flow, revision: 4, stage: 'contract', contract }; project.sales_status = 'contract_generated'; posts.push(body);
        return route.fulfill({ json: { flow } });
      }
      if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method())) { unexpected.push(req.method() + ' ' + url.pathname); return route.fulfill({ status: 405, json: { error: 'Unexpected business write blocked' } }); }
      if (url.pathname === endpoint) return route.fulfill({ json: { project, client, flow, history: [], openings, catalog } });
      if (url.pathname.endsWith('/contract-revisions')) return route.fulfill({ json: { documentRevisions: [] } });
      if (url.pathname.startsWith('/api/measurement-reports/')) return route.fulfill({ json: { reports: [] } });
      if (url.pathname.startsWith('/api/')) return route.fulfill({ json: { actor, projects: [project], queue: [], openings: [], indoorSales: [], outdoorSales: [], syncedAt: null } });
      return route.continue();
    });
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    await page.goto(`/quotation/${projectId}`);
    const generation = page.getByRole('region', { name: term('Contract generation'), exact: true });
    const generate = generation.getByRole('button', { name: term('Generate contract'), exact: true });
    await expect(generate).toBeDisabled();
    await expect(generation).toContainText(term(generationMessage));
    await generation.getByRole('combobox', { name: term('Contract type'), exact: true }).selectOption('commercial');
    await expect(generate).toBeEnabled();
    await expect(generation.getByRole('region', { name: term('Payment schedule preview'), exact: true })).toHaveCount(0);
    await generate.click();
    await expect(page.getByRole('link', { name: term('Open contract →'), exact: true })).toBeVisible();
    expect(posts).toHaveLength(1); expect(flow.contract?.quotation).toEqual(savedQuotation);
    await page.goto(`/contract/${projectId}`);
    await expect(page.locator('[data-contract-pending-prices]')).toBeVisible();
    await expect(page.getByRole('heading', { name: term('Complete signing'), exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: term('Save signed contract & send to Finance'), exact: true })).toHaveCount(0);
    await expect(page.locator('[data-agreement-field="contractValue"]')).toContainText(allTbd ? 'TBD' : '500,000 + TBD');
    await expect(page.locator('[data-payment-pending]')).toContainText('TBD');
    await expect(page.locator('[data-payment-stage]')).toHaveCount(0);
    await expect(page.locator('[data-agreement-product-text]').filter({ hasText: 'TBD' })).toHaveCount(1);
    await expect(page.locator('[data-price-pending="true"]')).toContainText('TBD');
    await expect(page.locator('.document-total')).toContainText(allTbd ? 'TBD' : '500,000');
    expect(await page.locator('.commercial-document').textContent()).not.toContain('فقط صفر دينار عراقي لا غير');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: test.info().outputPath('provisional-tbd-contract.png'), fullPage: true });
    if (test.info().project.name === 'desktop-chromium' && locale === 'en' && allTbd) {
      await page.emulateMedia({ media: 'print' });
      await expect(page.locator('[data-contract-pending-prices]')).toBeHidden();
      await expect(page.locator('[data-agreement-field="contractValue"]')).toBeVisible();
      await page.pdf({ path: test.info().outputPath('provisional-tbd-contract.pdf'), format: 'A4', printBackground: true, preferCSSPageSize: true });
      await page.emulateMedia({ media: 'screen' });
    }
    await page.reload(); await expect(page.locator('[data-contract-pending-prices]')).toBeVisible();
    expect(flow.quotation).toEqual(savedQuotation); expect(posts).toHaveLength(1);
    expect(errors).toEqual([]); expect(unexpected).toEqual([]);
  });
}
