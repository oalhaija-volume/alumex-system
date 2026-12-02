import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { priceQuotation, repriceQuotation, quotationPriceKey, type CatalogItem, type MeasuredOpening, type OpeningChoice, type QuoteSnapshot } from '../../src/lib/workflow/pricing';
import { priceQuotationWithSizeChanges } from '../../src/lib/workflow/openingSizeChanges';
import { quotationOpenings } from '../../src/lib/workflow/quotationOpenings';
import { reviseSharedQuotationPrices } from '../../src/lib/quotations/sharedPrices';
import type { QuotationRevision } from '../../src/lib/workflow/types';

// Browser connector tools are unavailable. Mount the actual quotation workspace
// with isolated fixture APIs so these checks cannot change business records.
const output = resolve(`.next/cache/qa-skylight-pricing-${Date.now()}-${process.pid}`);
const localHeadless = resolve('.next/cache/qa-client-name/chrome-headless-shell-mac-arm64/chrome-headless-shell');
test.use({ serviceWorkers: 'block', video: 'off', launchOptions: { executablePath: existsSync(localHeadless) ? localHeadless : undefined } });
const projectId = '11111111-1111-4111-8111-111111111111';
const actor = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', name: 'Indoor employee', role: 'Indoor Sales', branch: 'Karkh' };
const openings: MeasuredOpening[] = [
  { id: 'window', floor: 'GF', room: 'Office', width: 100, height: 100, quantity: 1, opening_type: 'Window', opening_direction: 'Hinged' },
  { id: 'skylight-a', floor: 'Roof', room: 'Other', width: 353, height: 262, quantity: 1, opening_type: 'Skylight', opening_direction: null },
  { id: 'skylight-b', floor: 'F3', room: 'Other', width: 73, height: 252, quantity: 1, opening_type: 'Skylight', opening_direction: null },
  { id: 'skylight-c', floor: 'Roof', room: 'Other', width: 205, height: 130, quantity: 2, opening_type: 'Skylight', opening_direction: null },
];
const catalog: CatalogItem[] = [{ id: 'system', name: 'Other System', category: 'aluminum_system', unit: 'sqm', unit_price: 250000, is_active: true }];
const choices: OpeningChoice[] = [
  { openingId: 'window', systemId: 'system', glassId: '', extras: [] },
  ...openings.slice(1).map((opening, i) => ({ openingId: opening.id, systemId: '', glassId: '', extras: [], skylightUnitPrice: [700000, 350000, 200000][i] })),
];

test.beforeAll(async () => {
  mkdirSync(output, { recursive: true });
  writeFileSync(resolve(output, 'entry.tsx'), `import React from 'react';import {createRoot} from 'react-dom/client';import {I18nProvider} from '@/components/i18n/I18nProvider';import {QuotationWorkspace} from '@/components/workflow/QuotationWorkspace';createRoot(document.getElementById('root')!).render(<I18nProvider><QuotationWorkspace projectId="${projectId}"/></I18nProvider>);`);
  writeFileSync(resolve(output, 'loader.cjs'), `const ts=require('typescript');module.exports=function(source){return ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;};`);
  const require = createRequire(resolve('package.json'));
  const { webpack } = require('next/dist/compiled/webpack/webpack');
  type Stats = { hasErrors(): boolean; toString(options: { all: boolean; errors: boolean }): string };
  await new Promise<void>((accept, reject) => webpack({ mode: 'production', target: 'web', context: process.cwd(), devtool: false, entry: resolve(output, 'entry.tsx'), output: { path: output, filename: 'workspace.js' }, resolve: { extensions: ['.tsx', '.ts', '.js', '.json'], alias: { '@': resolve('src') } }, module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: [resolve(output, 'loader.cjs')] }] }, plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'production' }) })], optimization: { minimize: false }, performance: { hints: false } }, (error: Error | null, stats: Stats) => error ? reject(error) : stats.hasErrors() ? reject(new Error(stats.toString({ all: false, errors: true }))) : accept()));
});

for (const locale of ['en', 'ar']) for (const access of ['full', 'prices']) test(`${locale}: Indoor Sales ${access} access saves each skylight price and its quantity in the quotation`, async ({ page, context, request }) => {
  const messages = JSON.parse(readFileSync(resolve(`messages/${locale}.json`), 'utf8'));
  const term = (key: string) => messages.terms[key] ?? key;
  const money = (n: number) => new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 }).format(n) + (locale === 'ar' ? ' د.ع' : ' IQD');
  const project = { id: projectId, project_name: 'Skylight quotation fixture', project_number: 'PRJ-SKYLIGHT', address: 'Baghdad', branch: 'Karkh', sales_status: 'quotation_in_progress' };
  let saved = { ...priceQuotation(access === 'full' ? openings.slice(0, 1) : openings, access === 'full' ? choices.slice(0, 1) : choices, catalog, actor.id), version: 1 };
  if (access === 'full') {
    saved.skylightsPricedSeparately = true;
    const legacyLine = priceQuotation([openings[1]], [choices[1]], catalog, actor.id).lines[0];
    // Older API records can contain zero or null without a pending marker.
    // Model that legacy JSON boundary even though the current Charge type is numeric.
    const legacyRate = (locale === 'en' ? 0 : null) as unknown as number;
    saved.lines.push({ ...legacyLine, system: { ...legacyLine.system, rate: legacyRate, total: 0 }, total: 0 });
  }
  let revision = 1;
  const history: QuotationRevision[] = [];
  const posts: Record<string, unknown>[] = [], errors: string[] = [], unexpected: string[] = [];
  const login = await request.get('/login'); expect(login.status()).toBe(200);
  const styles = [...(await login.text()).matchAll(/<link[^>]*rel="stylesheet"[^>]*>/g)].map(match => match[0]).join('');
  const html = `<!doctype html><html lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${styles}</head><body><div id="root"></div><script src="/qa/skylight-workspace.js"></script></body></html>`;
  await context.addInitScript(value => localStorage.setItem('alumex_locale', value), locale);
  await context.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== 'http://localhost:3003') { unexpected.push(req.method() + ' ' + url.origin); return route.abort('blockedbyclient'); }
    if (url.pathname === `/quotation/${projectId}` && req.resourceType() === 'document') return route.fulfill({ contentType: 'text/html', body: html });
    if (url.pathname === '/qa/skylight-workspace.js') return route.fulfill({ contentType: 'text/javascript', body: readFileSync(resolve(output, 'workspace.js')) });
    if (/^\/qa\/[0-9]+\.workspace\.js$/.test(url.pathname)) return route.fulfill({ contentType: 'text/javascript', body: readFileSync(resolve(output, url.pathname.slice('/qa/'.length))) });
    if (url.pathname === `/api/sales-flow/${projectId}` && req.method() === 'POST') {
      const body = req.postDataJSON(); assert.equal(body.revision, revision);
      if (body.action === 'preview-prices') {
        const next = repriceQuotation(saved, catalog, actor.id);
        return route.fulfill({ json: { quotation: next, priceKey: quotationPriceKey(next), revision } });
      }
      const next = body.action === 'save-shared-prices' ? reviseSharedQuotationPrices(saved, body, catalog, actor.id)
        : body.action === 'update-prices' ? repriceQuotation(saved, catalog, actor.id)
        : priceQuotationWithSizeChanges(openings, body.choices, catalog, actor.id, body.additionalItems, body.discountPercent, saved, []);
      history.unshift({ version: saved.version, quotation: structuredClone(saved), contract: null, previous_stage: 'quotation', superseded_at: '2026-12-01T13:00:00Z' });
      saved = { ...next, version: saved.version + 1 }; revision++; posts.push(body);
      return route.fulfill({ json: { flow: { quotation: saved, revision } } });
    }
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method())) { unexpected.push(req.method() + ' ' + url.pathname); return route.fulfill({ status: 405, json: { error: 'Unexpected business write blocked' } }); }
    if (url.pathname === `/api/sales-flow/${projectId}`) return route.fulfill({ json: { project, quotationAccess: access, client: { name: 'Fixture client', mobile: '07700000000' }, openings, catalog, history, flow: { project_id: projectId, revision, stage: 'quotation', signed_at: null, quotation: saved, contract: null, evidence: null } } });
    if (url.pathname.startsWith('/api/measurement-reports/')) return route.fulfill({ json: { reports: [] } });
    if (url.pathname.startsWith('/api/')) return route.fulfill({ json: { actor, projects: [project], queue: [], openings: [], indoorSales: [], outdoorSales: [], syncedAt: null } });
    return route.continue();
  });
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  const edit = () => page.getByRole('button', { name: term('Edit quotation'), exact: true });
  const save = () => page.getByRole('button', { name: term('Save revised quotation'), exact: true });
  const price = (id: string) => page.locator(`[${access === 'full' ? 'data-opening-id' : 'data-shared-opening-id'}="${id}"]`).getByRole('spinbutton', { name: term('Skylight unit price (IQD)'), exact: true });
  await page.goto(`/quotation/${projectId}`);
  if (access === 'full') {
    await edit().click();
    await expect(page.getByRole('spinbutton', { name: term('Skylight unit price (IQD)'), exact: true })).toHaveCount(3);
    await expect(price('skylight-a')).toHaveValue('');
    await expect(price('skylight-a')).toHaveAttribute('aria-invalid', 'false');
    await expect(save()).toBeEnabled();
    for (const choice of choices.slice(1)) await price(choice.openingId).fill(String(choice.skylightUnitPrice));
    await expect(page.getByLabel(term('Draft total'), { exact: true })).toHaveText(money(1700000));
    await expect(page.locator('[data-opening-id="skylight-b"]')).toContainText('1');
    await expect(page.locator('[data-opening-id="skylight-a"]').getByRole('combobox')).toHaveCount(0);
  }
  for (const invalid of ['1.5', '-1']) {
    await price('skylight-b').fill(invalid); await expect(save()).toBeDisabled();
  }
  await price('skylight-b').fill('0');
  await expect(price('skylight-b')).toHaveValue('');
  await expect(save()).toBeEnabled();
  await price('skylight-b').fill('350000');
  if (access === 'prices') await price('skylight-b').fill('500000');
  await expect(save()).toBeEnabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath(`${locale}-${access}-skylight-prices.png`), fullPage: true });
  await save().click();
  await expect.poll(() => posts.length).toBe(1);
  await expect(page.locator('.document-total')).toContainText(money(access === 'full' ? 1700000 : 1850000));
  expect(saved.lines.filter(line => line.opening.opening_type === 'Skylight').map(line => [line.system.rate, line.system.quantity, line.total])).toEqual([[700000, 1, 700000], [access === 'full' ? 350000 : 500000, 1, access === 'full' ? 350000 : 500000], [200000, 2, 400000]]);
  expect(saved.skylightsPricedSeparately).toBeUndefined();
  if (access === 'full') {
    await edit().click(); await expect(price('skylight-b')).toHaveValue('350000');
    await price('skylight-b').fill('500000'); await save().click();
    await expect.poll(() => posts.length).toBe(2);
    await expect(page.locator('.document-total')).toContainText(money(1850000));
    await page.getByRole('button', { name: term('Update prices'), exact: true }).click();
    await page.getByRole('button', { name: term('Save updated prices'), exact: true }).click();
    await expect.poll(() => posts.length).toBe(3);
    expect(saved.lines.find(line => line.opening.id === 'skylight-b')?.system.rate).toBe(500000);
  }
  await page.reload();
  await expect(page.locator('.document-total')).toContainText(money(1850000));
  await expect(page.locator('.document-group-subtotal[data-group-subtotal="skylight"]')).toContainText(money(1600000));
  if (access === 'full') await edit().click();
  await price('skylight-b').fill('');
  await expect(save()).toBeEnabled();
  let expectedPosts = posts.length + 1;
  await save().click();
  await expect.poll(() => posts.length).toBe(expectedPosts);
  expect(saved.lines.find(line => line.opening.id === 'skylight-b')?.system).toMatchObject({ pricePending: true, rate: 0, total: 0, quantity: 1 });
  if (access === 'prices') expect(posts.at(-1)?.systemRates).toEqual(expect.arrayContaining([{ openingId: 'skylight-b', rate: null }]));
  await expect(page.locator('.document-opening-group[data-price-pending="true"] .document-table-number bdi')).toHaveText(['TBD', 'TBD', 'TBD']);
  await expect(page.locator('.document-total strong')).toHaveText(`${money(1350000)} + TBD`);
  await expect(page.locator('.document-group-subtotal[data-group-subtotal="skylight"] strong')).toHaveText(`${money(1100000)} + TBD`);
  await expect(page.locator('.commercial-document')).toContainText(term('Skylight prices marked TBD are not included in the total.'));
  if (access === 'full') {
    await page.getByRole('button', { name: term('Update prices'), exact: true }).click();
    await expect(page.getByRole('button', { name: term('Save updated prices'), exact: true })).toBeEnabled();
    expectedPosts++;
    await page.getByRole('button', { name: term('Save updated prices'), exact: true }).click();
    await expect.poll(() => posts.length).toBe(expectedPosts);
    expect(saved.lines.find(line => line.opening.id === 'skylight-b')?.system.pricePending).toBe(true);
  }
  await page.reload();
  await expect(page.locator('.document-total strong')).toHaveText(`${money(1350000)} + TBD`);
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('.commercial-document')).toBeVisible();
  await expect(page.locator('.document-opening-group[data-price-pending="true"] .document-table-number bdi')).toHaveText(['TBD', 'TBD', 'TBD']);
  await page.screenshot({ path: test.info().outputPath(`${locale}-${access}-skylight-tbd-print.png`), fullPage: true });
  if (test.info().project.name === 'desktop-chromium') await page.pdf({ path: test.info().outputPath(`${locale}-${access}-skylight-tbd.pdf`), format: 'A4', printBackground: true });
  await page.emulateMedia({ media: 'screen' });
  if (access === 'full') await edit().click();
  await expect(price('skylight-b')).toHaveValue('');
  await price('skylight-b').fill('500000');
  await save().click();
  await expect.poll(() => posts.length).toBe(expectedPosts + 1);
  expect(saved.lines.find(line => line.opening.id === 'skylight-b')?.system.pricePending).toBeUndefined();
  await expect(page.locator('.document-total strong')).toHaveText(money(1850000));
  await expect(page.locator('.document-opening-group[data-price-pending="true"]')).toHaveCount(0);
  expect(errors).toEqual([]); expect(unexpected).toEqual([]);
});

for (const locale of ['en', 'ar']) for (const access of ['full', 'prices']) test(`${locale}: Indoor Sales ${access} access generates and reopens a skylight-only quotation with TBD`, async ({ page, context, request }) => {
  const messages = JSON.parse(readFileSync(resolve(`messages/${locale}.json`), 'utf8'));
  const term = (key: string) => messages.terms[key] ?? key;
  let quoteOpenings = access === 'full' ? [] : [openings[3]];
  const pendingChoices: OpeningChoice[] = [{ openingId: openings[3].id, systemId: '', extras: [] }];
  const project = { id: projectId, project_name: 'Skylight-only quotation fixture', project_number: 'PRJ-SKYLIGHT-TBD', address: 'Baghdad', branch: 'Karkh', sales_status: 'ready_for_quotation' };
  let saved: QuoteSnapshot | undefined = access === 'prices' ? { ...priceQuotation(quoteOpenings, pendingChoices, [], actor.id), version: 1 } : undefined;
  let revision = 1;
  const posts: Record<string, unknown>[] = [], errors: string[] = [], unexpected: string[] = [];
  const history: QuotationRevision[] = [];
  const login = await request.get('/login'); expect(login.status()).toBe(200);
  const styles = [...(await login.text()).matchAll(/<link[^>]*rel="stylesheet"[^>]*>/g)].map(match => match[0]).join('');
  const html = `<!doctype html><html lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${styles}</head><body><div id="root"></div><script src="/qa/skylight-workspace.js"></script></body></html>`;
  await context.addInitScript(value => localStorage.setItem('alumex_locale', value), locale);
  await context.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== 'http://localhost:3003') { unexpected.push(req.method() + ' ' + url.origin); return route.abort('blockedbyclient'); }
    if (url.pathname === `/quotation/${projectId}` && req.resourceType() === 'document') return route.fulfill({ contentType: 'text/html', body: html });
    if (url.pathname === '/qa/skylight-workspace.js') return route.fulfill({ contentType: 'text/javascript', body: readFileSync(resolve(output, 'workspace.js')) });
    if (/^\/qa\/[0-9]+\.workspace\.js$/.test(url.pathname)) return route.fulfill({ contentType: 'text/javascript', body: readFileSync(resolve(output, url.pathname.slice('/qa/'.length))) });
    if (url.pathname === `/api/sales-flow/${projectId}` && req.method() === 'POST') {
      const body = req.postDataJSON(); assert.equal(body.revision, saved ? revision : 0);
      if (body.action === 'save') quoteOpenings = quotationOpenings(quoteOpenings, body.newOpenings ?? []);
      const next = body.action === 'save-shared-prices' ? reviseSharedQuotationPrices(saved!, body, [], actor.id)
        : priceQuotationWithSizeChanges(quoteOpenings, body.choices, [], actor.id, body.additionalItems, body.discountPercent, saved, []);
      if (saved) history.unshift({ version: saved.version!, quotation: structuredClone(saved), contract: null, previous_stage: 'quotation', superseded_at: '2026-12-02T10:00:00Z' });
      saved = { ...next, version: (saved?.version ?? 0) + 1 }; revision++; posts.push(body);
      return route.fulfill({ json: { flow: { quotation: saved, revision } } });
    }
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method())) { unexpected.push(req.method() + ' ' + url.pathname); return route.fulfill({ status: 405, json: { error: 'Unexpected business write blocked' } }); }
    if (url.pathname === `/api/sales-flow/${projectId}`) return route.fulfill({ json: { project, quotationAccess: access, client: { name: 'Fixture client', mobile: '07700000000' }, openings: quoteOpenings, catalog: [], history, flow: saved ? { project_id: projectId, revision, stage: 'quotation', signed_at: null, quotation: saved, contract: null, evidence: null } : null } });
    if (url.pathname.startsWith('/api/measurement-reports/')) return route.fulfill({ json: { reports: [] } });
    if (url.pathname.startsWith('/api/')) return route.fulfill({ json: { actor, projects: [project], queue: [], openings: [], indoorSales: [], outdoorSales: [], syncedAt: null } });
    return route.continue();
  });
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  const price = () => page.getByRole('spinbutton', { name: term('Skylight unit price (IQD)'), exact: true });
  const edit = () => page.getByRole('button', { name: term('Edit quotation'), exact: true });
  const save = () => page.getByRole('button', { name: term('Save revised quotation'), exact: true });
  await page.goto(`/quotation/${projectId}`);
  if (access === 'full') {
    await page.getByRole('button', { name: term('+ Add opening'), exact: true }).click();
    const form = page.getByRole('form', { name: term('New opening'), exact: true });
    await form.getByLabel(term('Floor'), { exact: true }).fill('Roof');
    await form.getByRole('combobox', { name: term('Room'), exact: true }).selectOption('Other');
    await form.getByLabel(term('Room name'), { exact: true }).fill('Atrium');
    await form.getByRole('combobox', { name: term('Structural type'), exact: true }).selectOption('Skylight');
    await form.getByLabel(term('Width (cm)'), { exact: true }).fill('205');
    await form.getByLabel(term('Height (cm)'), { exact: true }).fill('130');
    await form.getByLabel(term('Number of identical openings'), { exact: true }).fill('2');
    await form.getByRole('button', { name: term('Add to quotation draft'), exact: true }).click();
    await expect(price()).toHaveValue('');
    await price().fill('0'); await expect(price()).toHaveValue('');
    const generate = page.getByRole('button', { name: term('Generate quotation'), exact: true });
    await expect(generate).toBeEnabled();
    await generate.click();
    await expect.poll(() => posts.length).toBe(1);
  }
  await expect(page.locator('.document-total strong')).toHaveText('TBD');
  await expect(page.locator('.document-group-subtotal[data-group-subtotal="skylight"] strong')).toHaveText('TBD');
  expect(saved?.total).toBe(0);
  expect(saved?.lines[0].system).toMatchObject({ pricePending: true, rate: 0, total: 0, quantity: 2 });
  await page.reload();
  await expect(page.locator('.document-total strong')).toHaveText('TBD');
  if (access === 'full') await edit().click();
  await expect(price()).toHaveValue('');
  for (const invalid of ['-1', '1.5']) {
    await price().fill(invalid);
    await expect(save()).toBeDisabled();
  }
  await price().fill('1250000');
  let expectedPosts = posts.length + 1;
  await expect(save()).toBeEnabled(); await save().click();
  await expect.poll(() => posts.length).toBe(expectedPosts);
  expect(saved?.total).toBe(2500000);
  await expect(page.locator('.document-opening-group[data-price-pending="true"]')).toHaveCount(0);
  if (access === 'full') await edit().click();
  await price().fill('0'); await expect(price()).toHaveValue(''); await expect(save()).toBeEnabled(); await save().click();
  expectedPosts++;
  await expect.poll(() => posts.length).toBe(expectedPosts);
  expect(saved?.total).toBe(0);
  await expect(page.locator('.document-total strong')).toHaveText('TBD');
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('.commercial-document')).toBeVisible();
  await expect(page.locator('.document-opening-group[data-price-pending="true"] .document-table-number bdi')).toHaveText(['TBD', 'TBD', 'TBD']);
  await page.screenshot({ path: test.info().outputPath(`${locale}-${access}-skylight-only-tbd-print.png`), fullPage: true });
  if (test.info().project.name === 'desktop-chromium') await page.pdf({ path: test.info().outputPath(`${locale}-${access}-skylight-only-tbd.pdf`), format: 'A4', printBackground: true });
  expect(errors).toEqual([]); expect(unexpected).toEqual([]);
});

for (const locale of ['en', 'ar']) for (const scenario of [
  { branch: 'Karkh', stage: 'quotation', signed: false },
  { branch: 'Rasafa', stage: 'approved', signed: false },
  { branch: 'Najaf', stage: 'contract', signed: false },
  { branch: 'Karkh', stage: 'contract', signed: true },
]) test(`${locale}: ${scenario.branch} Indoor Sales ${scenario.signed ? 'keeps a signed quotation locked' : `adds a Skylight to a ${scenario.stage} quotation with no Skylights`}`, async ({ page, context, request }) => {
  const messages = JSON.parse(readFileSync(resolve(`messages/${locale}.json`), 'utf8'));
  const term = (key: string) => messages.terms[key] ?? key;
  const money = (value: number) => new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 }).format(value) + (locale === 'ar' ? ' د.ع' : ' IQD');
  const project = { id: projectId, project_name: 'Existing quotation fixture', project_number: 'PRJ-ADD-SKYLIGHT', address: 'Baghdad', branch: scenario.branch, sales_status: scenario.signed ? 'contract_signed' : scenario.stage === 'contract' ? 'contract_generated' : scenario.stage === 'approved' ? 'quotation_approved' : 'quotation_in_progress' };
  let measured = [openings[0]];
  let saved = { ...priceQuotation(measured, [choices[0]], catalog, actor.id), version: 1 };
  const originalLine = structuredClone(saved.lines[0]);
  let revision = 1, stage = scenario.stage;
  const posts: Record<string, unknown>[] = [], errors: string[] = [], unexpected: string[] = [];
  const history: QuotationRevision[] = [];
  const login = await request.get('/login'); expect(login.status()).toBe(200);
  const styles = [...(await login.text()).matchAll(/<link[^>]*rel="stylesheet"[^>]*>/g)].map(match => match[0]).join('');
  const html = `<!doctype html><html lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${styles}</head><body><div id="root"></div><script src="/qa/skylight-workspace.js"></script></body></html>`;
  await context.addInitScript(value => localStorage.setItem('alumex_locale', value), locale);
  await context.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== 'http://localhost:3003') { unexpected.push(req.method() + ' ' + url.origin); return route.abort('blockedbyclient'); }
    if (url.pathname === `/quotation/${projectId}` && req.resourceType() === 'document') return route.fulfill({ contentType: 'text/html', body: html });
    if (url.pathname === '/qa/skylight-workspace.js') return route.fulfill({ contentType: 'text/javascript', body: readFileSync(resolve(output, 'workspace.js')) });
    if (/^\/qa\/[0-9]+\.workspace\.js$/.test(url.pathname)) return route.fulfill({ contentType: 'text/javascript', body: readFileSync(resolve(output, url.pathname.slice('/qa/'.length))) });
    if (url.pathname === `/api/sales-flow/${projectId}` && req.method() === 'POST') {
      const body = req.postDataJSON(); assert.equal(body.action, 'save'); assert.equal(body.revision, revision); assert.equal(scenario.signed, false);
      if (stage === 'contract') assert.equal(body.replaceUnsignedContract, true);
      measured = quotationOpenings(measured, body.newOpenings ?? []);
      const next = priceQuotationWithSizeChanges(measured, body.choices, catalog, actor.id, body.additionalItems, body.discountPercent, saved, []);
      history.unshift({ version: saved.version, quotation: structuredClone(saved), contract: null, previous_stage: stage, superseded_at: '2026-12-02T12:00:00Z' });
      saved = { ...next, version: saved.version + 1 }; revision++; stage = 'quotation'; project.sales_status = 'quotation_in_progress'; posts.push(body);
      return route.fulfill({ json: { ok: true } });
    }
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method())) { unexpected.push(req.method() + ' ' + url.pathname); return route.fulfill({ status: 405, json: { error: 'Unexpected write blocked' } }); }
    if (url.pathname === `/api/sales-flow/${projectId}`) return route.fulfill({ json: { project, quotationAccess: 'full', client: { name: 'Fixture client', mobile: '07700000000' }, openings: measured, catalog, history, flow: { project_id: projectId, revision, stage, signed_at: scenario.signed ? '2026-12-02T11:00:00Z' : null, quotation: saved, contract: stage === 'contract' ? { number: 'FIXTURE-CONTRACT', quotation: saved } : null, evidence: null } } });
    if (url.pathname.startsWith('/api/measurement-reports/')) return route.fulfill({ json: { reports: [] } });
    if (url.pathname.startsWith('/api/')) return route.fulfill({ json: { actor: { ...actor, branch: scenario.branch }, projects: [project], queue: [], openings: [], indoorSales: [], outdoorSales: [], syncedAt: null } });
    return route.continue();
  });
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  const edit = () => page.getByRole('button', { name: term('Edit quotation'), exact: true });
  const add = () => page.getByRole('button', { name: term('+ Add opening'), exact: true });
  const save = () => page.getByRole('button', { name: term('Save revised quotation'), exact: true });
  const price = () => page.getByRole('spinbutton', { name: term('Skylight unit price (IQD)'), exact: true });
  await page.goto(`/quotation/${projectId}`);
  await expect(page.locator('.document-total strong')).toHaveText(money(250000));
  if (scenario.signed) {
    await expect(edit()).toHaveCount(0); await expect(add()).toHaveCount(0); await expect(price()).toHaveCount(0);
    expect(posts).toEqual([]); expect(errors).toEqual([]); expect(unexpected).toEqual([]); return;
  }
  await edit().click(); await add().click();
  const form = page.getByRole('form', { name: term('New opening'), exact: true });
  await form.getByLabel(term('Floor'), { exact: true }).fill('Roof');
  await form.getByRole('combobox', { name: term('Room'), exact: true }).selectOption('Other');
  await form.getByLabel(term('Room name'), { exact: true }).fill('Atrium');
  await form.getByRole('combobox', { name: term('Structural type'), exact: true }).selectOption('Skylight');
  await form.getByLabel(term('Width (cm)'), { exact: true }).fill('205');
  await form.getByLabel(term('Height (cm)'), { exact: true }).fill('130');
  await form.getByLabel(term('Number of identical openings'), { exact: true }).fill('2');
  await form.getByRole('button', { name: term('Add to quotation draft'), exact: true }).click();
  await expect(price()).toHaveValue(''); await expect(price()).not.toHaveAttribute('required');
  await price().fill('0'); await expect(price()).toHaveValue('');
  if (scenario.stage === 'contract') {
    await expect(save()).toBeDisabled();
    await page.getByRole('checkbox', { name: term('Replace the unsigned contract. The previous document will be kept in history, and the revised quotation must be approved before a new contract can be generated.'), exact: true }).check();
  }
  await expect(save()).toBeEnabled(); await save().click(); await expect.poll(() => posts.length).toBe(1);
  await expect(page.locator('.document-total strong')).toHaveText(`${money(250000)} + TBD`);
  expect(saved.lines[0]).toEqual(originalLine); expect(saved.lines[1].system).toMatchObject({ pricePending: true, rate: 0, total: 0, quantity: 2 });
  expect((posts[0].newOpenings as { structuralType: string }[]).map(row => row.structuralType)).toEqual(['Skylight']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath(`${locale}-${scenario.branch}-${scenario.stage}-added-skylight.png`), fullPage: true });
  await page.reload(); await edit().click(); await expect(price()).toHaveValue('');
  await price().fill('750000'); await save().click(); await expect.poll(() => posts.length).toBe(2);
  await expect(page.locator('.document-total strong')).toHaveText(money(1750000));
  expect(saved.lines[1].system.pricePending).toBeUndefined(); expect(saved.lines[1].system.quantity).toBe(2);
  expect(errors).toEqual([]); expect(unexpected).toEqual([]);
});
