import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { messagesByLocale } from '../../src/lib/i18n';
import { translateTerm, localizedMoney } from '../../src/lib/i18nFormatting';
import { applyQuotationDiscount, priceQuotation, type AdditionalChoice, type CatalogItem, type MeasuredOpening, type OpeningChoice, type QuoteSnapshot } from '../../src/lib/workflow/pricing';
import { priceQuotationWithSizeChanges } from '../../src/lib/workflow/openingSizeChanges';
import { reviseSharedQuotationPrices } from '../../src/lib/quotations/sharedPrices';
import type { QuotationRevision } from '../../src/lib/workflow/types';

// Browser plugin not available. Real editor components use isolated local APIs;
// local save responses are calculated with the application's pricing helpers.
const output = resolve(`.next/cache/flexible-prices-20261205-${process.pid}`);
const localHeadless = resolve('.next/cache/qa-client-name/chrome-headless-shell-mac-arm64/chrome-headless-shell');
test.use({ serviceWorkers: 'block', video: 'off', launchOptions: { executablePath: existsSync(localHeadless) ? localHeadless : undefined } });
const projectId = '11111111-1111-4111-8111-111111111111';
const actor = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', name: 'Flexible pricing employee', role: 'Indoor Sales', branch: 'Karkh' };
const project = { id: projectId, project_name: 'Flexible pricing fixture', project_number: 'PRJ-FLEXIBLE', address: 'Baghdad', branch: 'Karkh', sales_status: 'quotation_in_progress', structure_readiness: 'ready', created_by: actor.id, registeredBy: actor.name, created_at: '2026-12-05T08:00:00Z', updated_at: '2026-12-05T08:00:00Z' };
const catalog: CatalogItem[] = [
  { id: 'other-system', name: 'Other Brand Sliding System', category: 'aluminum_system', unit: 'sqm', unit_price: 300000, is_active: true },
  { id: 'alumex', name: 'Alumex Hinged Door', category: 'aluminum_system', unit: 'sqm', unit_price: 305000, is_active: true },
  { id: 'glass', name: 'Saint Gobain Glass', category: 'glass_option', unit: 'sqm', unit_price: 30000, is_active: true },
  { id: 'handle', name: 'Handle', category: 'addon', unit: 'item', unit_price: 5000, is_active: true },
  { id: 'film', name: 'Glass film shades', category: 'addon', unit: 'sqm', unit_price: 10000, is_active: true },
  { id: 'shutter', name: 'Roller Shutter - Foam', category: 'addon', unit: 'sqm', unit_price: 30000, is_active: true },
  { id: 'curtain', name: 'Curtain Wall', category: 'facade_service', unit: 'sqm', unit_price: 250000, is_active: true },
  { id: 'cladding', name: 'Cladding', category: 'facade_service', unit: 'sqm', unit_price: 100000, is_active: true },
  { id: 'photocell', name: 'Photocell Door', category: 'standalone_product', unit: 'item', unit_price: 1000000, is_active: true },
];
const openings: MeasuredOpening[] = [
  { id: 'sliding', floor: 'GF', room: 'Office', width: 120, height: 150, quantity: 2, opening_type: 'Window', opening_direction: 'Sliding', has_roller_shutter: true },
  { id: 'hinged', floor: 'F1', room: 'Hall', width: 100, height: 200, quantity: 1, opening_type: 'Door', opening_direction: 'Hinged' },
];
const initialChoices: OpeningChoice[] = [
  { openingId: 'sliding', systemId: 'other-system', glassId: 'glass', hasSubframe: true, extras: [{ id: 'handle', quantity: 2 }, { id: 'film', quantity: 1 }, { id: 'shutter', quantity: 1, motorPrice: 120000 }] },
  { openingId: 'hinged', systemId: 'alumex', systemModel: '4500', glassId: '', extras: [] },
];
const initialAdditional: AdditionalChoice[] = [
  { id: 'curtain', quantity: 1, measurements: [{ label: 'North', width: 2, height: 3, quantity: 1 }], extras: [{ id: 'film', quantity: 1 }] },
  { id: 'cladding', quantity: 1, measurements: [{ label: 'South', width: 1, height: 2, quantity: 1 }], extras: [] },
  { id: 'photocell', quantity: 2, extras: [] },
];
const initialQuote = { ...priceQuotation(openings, initialChoices, catalog, actor.id, initialAdditional), version: 1, createdAt: '2026-12-05T09:00:00Z' };
type SaveBody = { action: string; revision: number; choices?: OpeningChoice[]; additionalItems?: AdditionalChoice[]; newOpenings?: unknown[]; discountPercent?: number; systemRates?: unknown; additionalRates?: unknown; chargeRates?: unknown };
let bundle = '', stylesheet = '';

test.beforeAll(async ({ request }) => {
  test.setTimeout(60000);
  mkdirSync(output, { recursive: true });
  writeFileSync(resolve(output, 'entry.tsx'), `import React from 'react';import {createRoot} from 'react-dom/client';import {I18nProvider} from '@/components/i18n/I18nProvider';import {QuotationWorkspace} from '@/components/workflow/QuotationWorkspace';createRoot(document.getElementById('root')!).render(<I18nProvider><QuotationWorkspace projectId="${projectId}"/></I18nProvider>);`);
  writeFileSync(resolve(output, 'typescript-loader.cjs'), "const ts=require('typescript');module.exports=function(source){return ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;};");
  writeFileSync(resolve(output, 'css-module-loader.cjs'), "module.exports=function(source){const names=[...source.matchAll(/\\.([a-zA-Z_][\\w-]*)/g)].map(match=>match[1]);const css=source.replace(/:global\\(([^)]+)\\)/g,'$1');return 'const sheet=document.createElement(\"style\");sheet.textContent='+JSON.stringify(css)+';document.head.appendChild(sheet);export default '+JSON.stringify(Object.fromEntries(names.map(name=>[name,name])))+';';};");
  const require = createRequire(resolve('package.json'));
  const { webpack } = require('next/dist/compiled/webpack/webpack');
  type Stats = { hasErrors(): boolean; toString(options: { all: boolean; errors: boolean }): string };
  await new Promise<void>((accept, reject) => webpack({ mode: 'production', target: 'web', context: process.cwd(), devtool: false,
    entry: resolve(output, 'entry.tsx'), output: { path: output, filename: 'flexible-prices.js' },
    resolve: { extensions: ['.tsx', '.ts', '.js', '.json'], alias: { '@': resolve('src') } },
    module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: [resolve(output, 'typescript-loader.cjs')] }, { test: /\.module\.css$/, use: [resolve(output, 'css-module-loader.cjs')] }] },
    plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'production' }) })], optimization: { minimize: false }, performance: { hints: false },
  }, (error: Error | null, stats: Stats) => error ? reject(error) : stats.hasErrors() ? reject(new Error(stats.toString({ all: false, errors: true }))) : accept()));
  bundle = readFileSync(resolve(output, 'flexible-prices.js'), 'utf8');
  const login = await request.get('/login'); expect(login.status()).toBe(200);
  const links = [...(await login.text()).matchAll(/<link\b[^>]*rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/g)].map(match => match[1].replaceAll('&amp;', '&'));
  expect(links.length).toBeGreaterThan(0);
  stylesheet = (await Promise.all(links.map(async link => { const response = await request.get(link); expect(response.status()).toBe(200); return response.text(); }))).join('\n');
});

async function mountQuotation(page: Page, locale: 'en' | 'ar', shared: boolean, original: QuoteSnapshot = initialQuote) {
  let saved: QuoteSnapshot = structuredClone(original), revision = 1;
  const history: QuotationRevision[] = [], posts: SaveBody[] = [], errors: string[] = [], unexpected: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.addInitScript(value => localStorage.setItem('alumex_locale', value), locale);
  await page.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== 'http://localhost:3003') { unexpected.push(`${req.method()} ${url.origin}`); return route.abort('blockedbyclient'); }
    if (url.pathname === `/quotation/${projectId}` && req.resourceType() === 'document') return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${messagesByLocale[locale].app.title}</title><style>${stylesheet}</style></head><body><div id="root"></div><script src="/qa/flexible-prices.js"></script></body></html>` });
    if (url.pathname === '/qa/flexible-prices.js') return route.fulfill({ contentType: 'text/javascript', body: bundle });
    if (/^\/qa\/[0-9]+\.flexible-prices\.js$/.test(url.pathname)) return route.fulfill({ contentType: 'text/javascript', body: readFileSync(resolve(output, url.pathname.slice('/qa/'.length))) });
    if (url.pathname === `/api/sales-flow/${projectId}` && req.method() === 'POST') {
      try {
        const body = req.postDataJSON() as SaveBody;
        assert.equal(body.revision, revision);
        assert.equal(body.action, shared ? 'save-shared-prices' : 'save');
        const next = shared ? reviseSharedQuotationPrices(saved, { systemRates: body.systemRates, additionalRates: body.additionalRates, chargeRates: body.chargeRates }, catalog, actor.id)
          : priceQuotationWithSizeChanges(openings, body.choices!, catalog, actor.id, body.additionalItems, body.discountPercent ?? 0, saved);
        history.unshift({ version: saved.version ?? 1, quotation: structuredClone(saved), contract: null, previous_stage: 'quotation', superseded_at: next.createdAt });
        saved = { ...next, version: (saved.version ?? 1) + 1 }; revision++; posts.push(body);
        return route.fulfill({ json: { ok: true, flow: { quotation: saved, revision } } });
      } catch (error) { errors.push(String(error)); return route.fulfill({ status: 400, json: { error: String(error) } }); }
    }
    if (req.method() !== 'GET') { unexpected.push(`${req.method()} ${url.pathname}`); return route.fulfill({ status: 405, json: { error: 'Unexpected business write blocked' } }); }
    if (url.pathname === `/api/sales-flow/${projectId}`) return route.fulfill({ json: { ...(shared ? { quotationAccess: 'prices' } : {}), project, client: { name: 'Flexible pricing fixture client', mobile: '07700000000', client_type: 'individual' }, openings, catalog, history, sizeHistory: [], flow: { project_id: projectId, revision, stage: 'quotation', quotation: saved, contract: null, signed_at: null, evidence: null, accepted_at: null, accepted_by: null } } });
    if (url.pathname === '/api/workspace') return route.fulfill({ json: { actor, projects: [project], indoorSales: [actor], outdoorSales: [] } });
    if (url.pathname.startsWith('/api/measurement-reports/')) return route.fulfill({ json: { reports: [] } });
    if (url.pathname.startsWith('/api/')) return route.fulfill({ json: { actor, projects: [project], queue: [], openings: [], indoorSales: [], outdoorSales: [], syncedAt: null } });
    return route.continue();
  });
  await page.goto(`/quotation/${projectId}`);
  await expect(page).toHaveTitle(messagesByLocale[locale].app.title);
  await expect(page.locator('.commercial-document')).toBeVisible();
  await expect(page.locator('nextjs-portal')).toHaveCount(0);
  return { saved: () => saved, posts, history, errors, unexpected };
}

function everyCharge(quote: QuoteSnapshot) {
  return [...quote.lines.flatMap(line => [line.system, ...(line.glass ? [line.glass] : []), ...line.extras]), ...(quote.additionalItems ?? []).flatMap(item => [item, ...(item.extras ?? [])])];
}

for (const locale of ['en', 'ar'] as const) for (const shared of [false, true]) test(`${locale}: ${shared ? 'shared' : 'full'} Indoor Sales editor saves every selected product at one IQD and preserves rates on reload`, async ({ page }, testInfo) => {
  test.setTimeout(60000);
  const state = await mountQuotation(page, locale, shared);
  const term = (value: string, replacements?: Record<string, string | number>) => translateTerm(locale, value, replacements);
  if (!shared) await page.getByRole('button', { name: term('Edit quotation'), exact: true }).click();
  const save = page.getByRole('button', { name: term('Save revised quotation'), exact: true });
  const systemPrice = shared ? page.locator('[data-shared-opening-id="sliding"]').getByRole('spinbutton').first()
    : page.locator('[data-opening-id="sliding"]').getByRole('spinbutton', { name: term('Quotation system rate (IQD / m²)'), exact: true });
  for (const invalid of ['0', '-1', '1.5']) {
    await systemPrice.fill(invalid);
    await expect(systemPrice).toHaveAttribute('aria-invalid', 'true');
    await expect(save).toBeDisabled();
  }
  await systemPrice.fill('1');
  if (shared) {
    const fields = page.getByRole('form', { name: term('Shared quotation prices'), exact: true }).getByRole('spinbutton');
    await expect(fields).toHaveCount(everyCharge(initialQuote).length);
    for (const field of await fields.all()) { await expect(field).toHaveAttribute('min', '1'); await field.fill('1'); }
  } else {
    const labels = [
      term('Quotation system rate (IQD / m²)'), term('Glass unit price'), term('Subframe unit price'), term('Motor price (IQD per motor)'),
      term('Curtain Wall service rate (IQD / m²)'),
      ...['Handle', 'Glass film shades', 'Roller Shutter - Foam', 'Cladding', 'Photocell Door'].map(name => term('Unit price for {name}', { name: term(name) })),
    ];
    for (const label of labels) {
      const fields = page.getByRole('spinbutton', { name: label, exact: true });
      expect(await fields.count(), `Missing editable product price: ${label}`).toBeGreaterThan(0);
      for (const field of await fields.all()) { await expect(field).toHaveAttribute('min', '1'); await field.fill('1'); }
    }
  }
  await expect(save).toBeEnabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath(`${locale}-${shared ? 'shared' : 'full'}-one-iqd-editor.png`), fullPage: true });
  await save.click();
  await expect.poll(() => state.posts.length).toBe(1);
  await expect(page.locator('.document-total')).toContainText(localizedMoney(locale, 51));
  expect(state.saved().total).toBe(51);
  expect(everyCharge(state.saved()).map(charge => charge.rate)).toEqual(everyCharge(initialQuote).map(() => 1));
  expect(everyCharge(state.saved()).map(charge => [charge.id, charge.name, charge.unit, charge.quantity, charge.motorFor])).toEqual(everyCharge(initialQuote).map(charge => [charge.id, charge.name, charge.unit, charge.quantity, charge.motorFor]));
  expect(state.saved().lines.map(line => line.opening)).toEqual(initialQuote.lines.map(line => line.opening));
  expect(state.history[0].quotation).toEqual(initialQuote);
  if (shared) expect(state.posts[0].chargeRates).toHaveLength(7);
  else {
    const sliding = state.posts[0].choices!.find(choice => choice.openingId === 'sliding')!;
    expect(sliding.systemRate).toBe(1); expect(sliding.glassRate).toBe(1); expect(sliding.subframeRate).toBe(1);
    expect(sliding.extras.every(extra => extra.unitRate === 1)).toBe(true);
    expect(sliding.extras.find(extra => extra.id === 'shutter')!.motorPrice).toBe(1);
    expect(state.posts[0].additionalItems!.every(item => item.unitRate === 1)).toBe(true);
    expect(state.posts[0].additionalItems!.find(item => item.id === 'curtain')!.extras![0].unitRate).toBe(1);
  }
  await page.reload();
  await expect(page.locator('.document-total')).toContainText(localizedMoney(locale, 51));
  if (!shared) await page.getByRole('button', { name: term('Edit quotation'), exact: true }).click();
  const reloadedPrice = shared ? page.locator('[data-shared-opening-id="sliding"]').getByRole('spinbutton').first()
    : page.locator('[data-opening-id="sliding"]').getByRole('spinbutton', { name: term('Quotation system rate (IQD / m²)'), exact: true });
  await expect(reloadedPrice).toHaveValue('1');
  if (!shared) {
    await expect(page.getByRole('spinbutton', { name: term('Glass unit price'), exact: true })).toHaveValue('1');
    await expect(page.getByRole('spinbutton', { name: term('Subframe unit price'), exact: true })).toHaveValue('1');
  }
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: shared editing preserves unchanged decimal system, glass and facade prices while saving a nested one-IQD price`, async ({ page }, testInfo) => {
  const legacy = structuredClone(initialQuote);
  for (const charge of [legacy.lines[0].system, legacy.lines[0].glass!, legacy.lines[0].extras[0]]) { charge.rate += 0.5; charge.total = Math.round(charge.quantity * charge.rate); }
  legacy.additionalItems![0].rate = 70000.5;
  legacy.additionalItems![0].total = Math.round(legacy.additionalItems![0].quantity * legacy.additionalItems![0].rate);
  legacy.lines[0].total = legacy.lines[0].system.total + legacy.lines[0].glass!.total + legacy.lines[0].extras.reduce((sum, charge) => sum + charge.total, 0);
  const saved = applyQuotationDiscount(legacy);
  const before = structuredClone(saved);
  const state = await mountQuotation(page, locale, true, saved);
  const term = (value: string, replacements?: Record<string, string | number>) => translateTerm(locale, value, replacements);
  const form = page.getByRole('form', { name: term('Shared quotation prices'), exact: true });
  const facade = page.locator('[data-shared-item-id="curtain"]');
  const parentPrice = facade.getByRole('spinbutton', { name: term('Unit price for {name}', { name: term('Curtain Wall') }), exact: true });
  const nestedPrice = facade.getByRole('spinbutton', { name: term('Unit price for {name}', { name: term('Glass film shades') }), exact: true });
  await expect(parentPrice).toHaveValue('70000.5');
  await nestedPrice.fill('1');
  for (const input of await form.getByRole('spinbutton').all()) {
    expect(await input.evaluate(element => (element as HTMLInputElement).checkValidity()), 'Unchanged legacy prices must not fail native number-input validation.').toBe(true);
    expect(await input.getAttribute('aria-invalid')).not.toBe('true');
  }
  const save = form.getByRole('button', { name: term('Save revised quotation'), exact: true });
  await expect(save).toBeEnabled();
  await facade.screenshot({ path: testInfo.outputPath(`${locale}-legacy-fractional-parent-with-nested-one-iqd.png`) });
  await save.click();
  await expect.poll(() => state.posts.length).toBe(1);
  expect(state.saved().lines).toEqual(before.lines);
  expect(state.saved().additionalItems![0].rate).toBe(70000.5);
  expect(state.saved().additionalItems![0].extras![0].rate).toBe(1);
  expect(state.saved().total).toBe(before.total - before.additionalItems![0].extras![0].total + before.additionalItems![0].extras![0].quantity);
  await page.reload();
  await expect(parentPrice).toHaveValue('70000.5');
  await expect(nestedPrice).toHaveValue('1');
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});
