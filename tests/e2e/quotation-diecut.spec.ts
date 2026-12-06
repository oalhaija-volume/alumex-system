import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { messagesByLocale } from '../../src/lib/i18n';
import { localizedMoney, translateTerm } from '../../src/lib/i18nFormatting';
import { normalizeCatalogSpecificationSelections, type CatalogSpecificationSelection } from '../../src/lib/quotations/catalogSpecificationSelection';
import { priceQuotationWithSizeChanges } from '../../src/lib/workflow/openingSizeChanges';
import { priceQuotation, type AdditionalChoice, type CatalogItem, type MeasuredOpening, type OpeningChoice, type QuoteSnapshot } from '../../src/lib/workflow/pricing';
import type { QuotationRevision } from '../../src/lib/workflow/types';

// Browser connector tools are unavailable. Exercise the real quotation editor
// through local fixture APIs; no authentication or business record is changed.
const output = resolve(`.next/cache/quotation-diecut-${Date.now()}-${process.pid}`);
const localHeadless = resolve('.next/cache/qa-client-name/chrome-headless-shell-mac-arm64/chrome-headless-shell');
test.use({ serviceWorkers: 'block', video: 'off', launchOptions: { executablePath: existsSync(localHeadless) ? localHeadless : undefined } });

const projectId = '11111111-1111-4111-8111-111111111111';
const systemId = '22222222-2222-4222-8222-222222222222';
const openingId = '33333333-3333-4333-8333-333333333333';
const serviceId = '44444444-4444-4444-8444-444444444444';
const actor = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', name: 'Indoor fixture employee', role: 'Indoor Sales', branch: 'Karkh' };
const project = { id: projectId, project_name: 'Diecut quotation fixture', project_number: 'PRJ-DIECUT', address: 'Baghdad', branch: 'Karkh', sales_status: 'quotation_in_progress', structure_readiness: 'ready', created_by: actor.id, registeredBy: actor.name, created_at: '2026-12-06T08:00:00Z', updated_at: '2026-12-06T08:00:00Z' };
const catalog: CatalogItem[] = [
  { id: systemId, name: 'Alumex System', category: 'aluminum_system', unit: 'sqm', unit_price: 250000, is_active: true },
  { id: serviceId, name: 'Diecut', category: 'service', unit: 'item', unit_price: 150000, is_active: true },
];
const openings: MeasuredOpening[] = [{ id: openingId, floor: 'GF', room: 'Office', width: 100, height: 100, quantity: 1, opening_type: 'Window', opening_direction: 'Hinged' }];
const initialChoices: OpeningChoice[] = [{ openingId, systemId, systemModel: '4500', systemRate: 250000, glassId: '', extras: [] }];
const initial: QuoteSnapshot = { ...priceQuotation(openings, initialChoices, catalog, actor.id), version: 1, createdAt: '2026-12-06T08:00:00Z' };
type SaveBody = { action: string; revision: number; choices: OpeningChoice[]; additionalItems: AdditionalChoice[]; newOpenings: unknown[]; excludedOpeningIds: string[]; discountPercent: number; catalogSpecificationSelections: CatalogSpecificationSelection[] };
let bundle = '', stylesheet = '';

test.beforeAll(async ({ request }) => {
  test.setTimeout(60000);
  mkdirSync(output, { recursive: true });
  writeFileSync(resolve(output, 'entry.tsx'), `import React from 'react';import {createRoot} from 'react-dom/client';import {I18nProvider} from '@/components/i18n/I18nProvider';import {QuotationWorkspace} from '@/components/workflow/QuotationWorkspace';createRoot(document.getElementById('root')!).render(<I18nProvider><QuotationWorkspace projectId="${projectId}"/></I18nProvider>);`);
  writeFileSync(resolve(output, 'typescript-loader.cjs'), `const ts=require('typescript');module.exports=function(source){return ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;};`);
  writeFileSync(resolve(output, 'css-loader.cjs'), `const postcss=require('postcss'),crypto=require('node:crypto');const local=require('next/dist/compiled/postcss-modules-local-by-default');const scope=require('next/dist/compiled/postcss-modules-scope');module.exports=function(source){const done=this.async(),prefix='qa_diecut_'+crypto.createHash('sha256').update(this.resourcePath).digest('hex').slice(0,8)+'_';postcss([local(),scope({generateScopedName:name=>prefix+name})]).process(source,{from:this.resourcePath}).then(result=>{const names={};result.root.walkRules(':export',rule=>{rule.walkDecls(decl=>{names[decl.prop]=decl.value;});rule.remove();});done(null,'const style=document.createElement("style");style.textContent='+JSON.stringify(result.root.toString())+';document.head.appendChild(style);export default '+JSON.stringify(names)+';');},done);};`);
  const require = createRequire(resolve('package.json'));
  const { webpack } = require('next/dist/compiled/webpack/webpack');
  type Stats = { hasErrors(): boolean; toString(options: { all: boolean; errors: boolean }): string };
  await new Promise<void>((accept, reject) => webpack({
    mode: 'production', target: 'web', context: process.cwd(), devtool: false,
    entry: resolve(output, 'entry.tsx'), output: { path: output, filename: 'quotation-diecut.js' },
    resolve: { extensions: ['.tsx', '.ts', '.js', '.json'], alias: { '@': resolve('src') } },
    module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: [resolve(output, 'typescript-loader.cjs')] }, { test: /\.module\.css$/, use: [resolve(output, 'css-loader.cjs')] }] },
    plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'production' }) }), new webpack.optimize.LimitChunkCountPlugin({ maxChunks: 1 })],
    optimization: { minimize: false }, performance: { hints: false },
  }, (error: Error | null, stats: Stats) => error ? reject(error) : stats.hasErrors() ? reject(new Error(stats.toString({ all: false, errors: true }))) : accept()));
  bundle = readFileSync(resolve(output, 'quotation-diecut.js'), 'utf8');
  const login = await request.get('/login');
  expect(login.status()).toBe(200);
  const links = [...(await login.text()).matchAll(/<link\b[^>]*rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/g)].map(match => match[1].replaceAll('&amp;', '&'));
  expect(links.length).toBeGreaterThan(0);
  stylesheet = (await Promise.all(links.map(async link => { const response = await request.get(link); expect(response.status()).toBe(200); return response.text(); }))).join('\n');
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: Indoor Sales adds Diecut by whole quantity, saves its per-piece amount, and preserves earlier revisions`, async ({ page }, testInfo) => {
  test.setTimeout(60000);
  const term = (value: string, replacements?: Record<string, string | number>) => translateTerm(locale, value, replacements);
  const serviceName = locale === 'ar' ? 'طبعة' : 'Diecut';
  expect(term('Diecut')).toBe(serviceName);
  let saved = structuredClone(initial), revision = 1;
  const history: QuotationRevision[] = [], posts: SaveBody[] = [], errors: string[] = [], unexpected: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.addInitScript(value => localStorage.setItem('alumex_locale', value), locale);
  await page.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname;
    if (url.origin !== 'http://localhost:3003') { unexpected.push(`${request.method()} ${url.origin}`); return route.abort('blockedbyclient'); }
    if (path === `/quotation/${projectId}` && request.resourceType() === 'document') return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${messagesByLocale[locale].app.title}</title><style>${stylesheet}</style></head><body><div id="root"></div><script src="/qa/quotation-diecut.js"></script></body></html>` });
    if (path === '/qa/quotation-diecut.js') return route.fulfill({ contentType: 'text/javascript', body: bundle });
    if (path === `/api/sales-flow/${projectId}` && request.method() === 'POST') {
      try {
        const body = request.postDataJSON() as SaveBody;
        assert.equal(body.action, 'save'); assert.equal(body.revision, revision);
        assert.deepEqual(body.newOpenings, []); assert.deepEqual(body.excludedOpeningIds, []);
        assert.equal(body.additionalItems.length, 1); assert.equal(body.additionalItems[0].id, serviceId);
        assert.ok(Number.isSafeInteger(body.additionalItems[0].quantity) && body.additionalItems[0].quantity > 0);
        const next = priceQuotationWithSizeChanges(openings, body.choices, catalog, actor.id, body.additionalItems, body.discountPercent, saved);
        const selections = normalizeCatalogSpecificationSelections(next, body.catalogSpecificationSelections, { requireComplete: true });
        history.unshift({ version: saved.version!, quotation: structuredClone(saved), contract: null, previous_stage: 'quotation', superseded_at: next.createdAt });
        saved = { ...next, catalogSpecificationSelections: selections, version: saved.version! + 1 }; revision++; posts.push(structuredClone(body));
        return route.fulfill({ json: { ok: true, flow: { quotation: saved, revision } } });
      } catch (error) { errors.push((error as Error).message); return route.fulfill({ status: 400, json: { error: (error as Error).message } }); }
    }
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method())) { unexpected.push(`${request.method()} ${path}`); return route.fulfill({ status: 405, json: { error: 'Unexpected fixture write blocked' } }); }
    if (path === `/api/sales-flow/${projectId}`) return route.fulfill({ json: { project, client: { name: 'Diecut fixture client', mobile: '07000000000', client_type: 'individual' }, catalog, openings, history, sizeHistory: [], flow: { project_id: projectId, revision, stage: 'quotation', quotation: saved, contract: null, signed_at: null, evidence: null, accepted_at: null, accepted_by: null } } });
    if (path.startsWith('/api/measurement-reports/')) return route.fulfill({ json: { reports: [] } });
    if (path.startsWith('/api/')) return route.fulfill({ json: { actor, projects: [project], indoorSales: [actor], outdoorSales: [], queue: [], openings: [], syncedAt: null } });
    return route.continue();
  });

  const edit = () => page.getByRole('button', { name: term('Edit quotation'), exact: true });
  const save = () => page.getByRole('button', { name: term('Save revised quotation'), exact: true });
  const quantity = () => page.getByRole('spinbutton', { name: term('{name} project quantity', { name: serviceName }), exact: true });
  const serviceCard = () => page.getByRole('region', { name: serviceName, exact: true }).filter({ has: quantity() });
  const group = () => page.locator('.commercial-document [data-item-group="diecut"]');
  const total = () => page.getByLabel(term('Draft total'), { exact: true });
  const assertSavedService = (count: number) => {
    expect(saved.additionalItems).toHaveLength(1);
    expect(saved.additionalItems![0]).toMatchObject({ id: serviceId, name: 'Diecut', unit: 'item', quantity: count, rate: 150000, total: count * 150000 });
    expect(saved.lines).toEqual(initial.lines);
    expect(saved.total).toBe(initial.total + count * 150000);
  };
  const assertDocumentService = async (count: number) => {
    await expect(group().getByRole('heading', { name: serviceName, exact: true }).first()).toBeVisible();
    await expect(group().locator('table tbody tr').first().locator('td')).toHaveText([serviceName, `${count} ${term('item')}`, '150,000', new Intl.NumberFormat('en-GB').format(count * 150000)]);
    await expect(page.locator('.document-total strong')).toHaveText(localizedMoney(locale, initial.total + count * 150000));
  };

  await page.goto(`/quotation/${projectId}`);
  await expect(page).toHaveTitle(messagesByLocale[locale].app.title);
  await edit().click();
  await page.getByRole('combobox', { name: term('Add product or service'), exact: true }).selectOption(serviceId);
  await expect(serviceCard()).toBeVisible();
  await expect(serviceCard()).toContainText(localizedMoney(locale, 150000));
  await expect(quantity()).toHaveValue('');
  await expect(quantity()).toHaveAttribute('required', '');
  await expect(quantity()).toHaveAttribute('min', '1');
  await expect(quantity()).toHaveAttribute('step', '1');
  await expect(save()).toBeDisabled();
  expect(posts).toHaveLength(0);

  for (const invalid of ['', '0', '-1', '1.5']) {
    await quantity().fill(invalid);
    await expect(save()).toBeDisabled();
    expect(await quantity().evaluate(element => (element as HTMLInputElement).checkValidity())).toBe(false);
  }
  await quantity().fill('3');
  await expect(save()).toBeEnabled();
  await expect(total()).toHaveText(localizedMoney(locale, initial.total + 450000));
  await expect(serviceCard()).toContainText(term('Diecut total: {count} × {price} = {total}', { count: 3, price: localizedMoney(locale, 150000), total: localizedMoney(locale, 450000) }));
  await expect(page.locator('[data-catalog-sheet-selector] select')).toHaveCount(0);
  await serviceCard().screenshot({ path: testInfo.outputPath(`${locale}-diecut-three-pieces.png`) });
  await save().click();
  await expect(edit()).toBeVisible();
  expect(posts).toHaveLength(1);
  expect(posts[0].additionalItems[0].quantity).toBe(3);
  assertSavedService(3);
  expect(history[0].quotation).toEqual(initial);
  await assertDocumentService(3);

  await page.reload();
  await assertDocumentService(3);
  await page.emulateMedia({ media: 'print' });
  await expect(group()).toBeVisible();
  await expect(group().locator('table tbody tr').first().locator('td')).toHaveText([serviceName, `3 ${term('item')}`, '150,000', '450,000']);
  await page.emulateMedia({ media: 'screen' });
  await edit().click();
  await expect(quantity()).toHaveValue('3');
  await expect(serviceCard()).toContainText(localizedMoney(locale, 150000));
  await quantity().fill('2');
  await expect(total()).toHaveText(localizedMoney(locale, initial.total + 300000));
  await expect(save()).toBeEnabled();
  await save().click();
  await expect(edit()).toBeVisible();
  expect(posts).toHaveLength(2);
  assertSavedService(2);
  expect(history[0].quotation.additionalItems![0]).toMatchObject({ quantity: 3, rate: 150000, total: 450000 });
  expect(history[1].quotation).toEqual(initial);
  await assertDocumentService(2);
  await group().screenshot({ path: testInfo.outputPath(`${locale}-diecut-saved-two-pieces.png`) });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(errors).toEqual([]); expect(unexpected).toEqual([]);
});
