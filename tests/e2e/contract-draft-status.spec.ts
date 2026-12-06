import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { priceQuotation, type CatalogItem } from '../../src/lib/workflow/pricing';
import type { ContractSnapshot, SalesFlow } from '../../src/lib/workflow/types';

// Exercise the real contract workspace with fixture APIs. No account or business
// record is changed, and document-only print CSS remains active.
const output = resolve('.next/cache/qa-contract-draft-status');
const repository = dirname(realpathSync(resolve('node_modules')));
const localHeadless = resolve(repository, '.next/cache/qa-client-name/chrome-headless-shell-mac-arm64/chrome-headless-shell');
test.use({ serviceWorkers: 'block', video: 'off', launchOptions: { executablePath: existsSync(localHeadless) ? localHeadless : undefined } });
const projectId = '11111111-1111-4111-8111-111111111111';
const actor = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', role: 'Indoor Sales', name: 'Indoor fixture', branch: 'Karkh' };
const project = { id: projectId, project_name: 'Draft contract fixture', project_number: 'PRJ-DRAFT', address: 'Baghdad', branch: 'Karkh', structure_readiness: 'ready', created_by: actor.id, registeredBy: actor.name, created_at: '2026-12-06T08:00:00Z', updated_at: '2026-12-06T08:00:00Z' };
const catalog: CatalogItem[] = [{ id: 'system', name: 'Alumex System', category: 'aluminum_system', unit: 'sqm', unit_price: 280000, is_active: true }];
const quotation = priceQuotation([{ id: 'opening', floor: 'GF', room: 'Office', width: 100, height: 100, quantity: 1, opening_type: 'Window', opening_direction: 'Sliding' }], [{ openingId: 'opening', systemId: 'system', glassId: '', extras: [] }], catalog, actor.id);
const contract: ContractSnapshot = {
  number: 'CT-DRAFT', createdAt: '2026-12-06T08:00:00Z', createdBy: actor.id, template: 'residential', branch: 'Karkh',
  client: { name: 'Fixture client', mobile: '07000000000', client_type: 'individual' },
  project: { name: project.project_name, number: project.project_number, address: project.address, branch: 'Karkh' }, quotation, terms: [],
};
let bundle = '', stylesheet = '';

test.beforeAll(async ({ request }) => {
  mkdirSync(output, { recursive: true });
  writeFileSync(resolve(output, 'entry.tsx'), `import React from 'react';import {createRoot} from 'react-dom/client';import {I18nProvider} from '@/components/i18n/I18nProvider';import {ContractWorkspace} from '@/components/workflow/ContractWorkspace';createRoot(document.getElementById('root')!).render(<I18nProvider><ContractWorkspace projectId="${projectId}"/></I18nProvider>);`);
  writeFileSync(resolve(output, 'typescript-loader.cjs'), "const ts=require('typescript');module.exports=function(source){return ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;};");
  writeFileSync(resolve(output, 'css-loader.cjs'), `const postcss=require('postcss');const local=require('next/dist/compiled/postcss-modules-local-by-default');const scope=require('next/dist/compiled/postcss-modules-scope');module.exports=function(source){const done=this.async();postcss([local(),scope({generateScopedName:name=>'qa_contract_draft_'+name})]).process(source,{from:this.resourcePath}).then(result=>{const names={};result.root.walkRules(':export',rule=>{rule.walkDecls(decl=>{names[decl.prop]=decl.value;});rule.remove();});done(null,'const style=document.createElement("style");style.textContent='+JSON.stringify(result.root.toString())+';document.head.appendChild(style);export default '+JSON.stringify(names)+';');},done);};`);
  const require = createRequire(resolve('package.json'));
  const { webpack } = require('next/dist/compiled/webpack/webpack');
  type Stats = { hasErrors(): boolean; toString(options: Record<string, unknown>): string };
  await new Promise<void>((accept, reject) => webpack({
    mode: 'production', target: 'web', context: process.cwd(), devtool: false,
    entry: resolve(output, 'entry.tsx'), output: { path: output, filename: 'contract-draft.js' },
    resolve: { extensions: ['.tsx', '.ts', '.js', '.json'], alias: { '@': resolve('src') } },
    module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: [resolve(output, 'typescript-loader.cjs')] }, { test: /\.module\.css$/, use: [resolve(output, 'css-loader.cjs')] }] },
    plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'production' }) }), new webpack.optimize.LimitChunkCountPlugin({ maxChunks: 1 })],
    optimization: { minimize: false }, performance: { hints: false },
  }, (error: Error | null, stats?: Stats) => error ? reject(error) : !stats || stats.hasErrors() ? reject(new Error(stats?.toString({ all: false, errors: true }) ?? 'Unable to bundle contract workspace.')) : accept()));
  bundle = readFileSync(resolve(output, 'contract-draft.js'), 'utf8');
  const login = await request.get('/login');
  expect(login.status()).toBe(200);
  const links = [...(await login.text()).matchAll(/<link\b[^>]*rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/g)].map(match => match[1].replaceAll('&amp;', '&'));
  expect(links.length).toBeGreaterThan(0);
  stylesheet = (await Promise.all(links.map(async path => { const response = await request.get(path); expect(response.status()).toBe(200); return response.text(); }))).join('\n');
});

for (const locale of ['en', 'ar'] as const) test(`${locale}: revised draft status stays visible in print and signing requires the contract stage`, async ({ page }) => {
  const messages = JSON.parse(readFileSync(resolve(`messages/${locale}.json`), 'utf8'));
  const term = (value: string): string => messages.terms[value] ?? value;
  const errors: string[] = [], unexpected: string[] = [];
  let stage: 'quotation' | 'approved' | 'contract' | 'signed' = 'quotation';
  await page.addInitScript(value => localStorage.setItem('alumex_locale', value), locale);
  await page.route('**/*', route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== 'http://localhost:3003') { unexpected.push(`${request.method()} ${url.origin}`); return route.abort('blockedbyclient'); }
    if (request.method() !== 'GET') { unexpected.push(`${request.method()} ${url.pathname}`); return route.fulfill({ status: 405, json: { error: 'Unexpected write blocked' } }); }
    if (url.pathname === `/contract/${projectId}` && request.resourceType() === 'document') return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${stylesheet}</style></head><body><div id="root"></div><script src="/qa/contract-draft.js"></script></body></html>` });
    if (url.pathname === '/qa/contract-draft.js') return route.fulfill({ contentType: 'text/javascript', body: bundle });
    if (url.pathname === `/api/sales-flow/${projectId}`) {
      const flow: SalesFlow = { project_id: projectId, revision: 3, stage, quotation, contract, signed_at: stage === 'signed' ? '2026-12-06T09:00:00Z' : null, evidence: stage === 'signed' ? { method: 'hard_copy', signer: 'Fixture signer' } : null, accepted_at: null, accepted_by: null };
      return route.fulfill({ json: { project: { ...project, sales_status: stage === 'contract' ? 'contract_generated' : stage === 'signed' ? 'contract_signed' : stage === 'approved' ? 'quotation_approved' : 'quotation_in_progress' }, flow } });
    }
    if (url.pathname.endsWith('/contract-revisions')) return route.fulfill({ json: { documentRevisions: [] } });
    if (url.pathname.startsWith('/api/')) return route.fulfill({ json: { actor, projects: [project], reports: [], queue: [], syncedAt: null } });
    return route.continue();
  });
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  const banner = page.locator('[data-contract-draft]');
  const signing = page.getByRole('heading', { name: term('Complete signing'), exact: true });
  await page.goto(`/contract/${projectId}`);
  for (const draftStage of ['quotation', 'approved'] as const) {
    stage = draftStage;
    if (draftStage === 'approved') await page.reload();
    await expect(banner).toHaveText(term('Revised copy · Awaiting approval and new signature'));
    await expect(banner).toBeVisible();
    await expect(signing).toHaveCount(0);
    await page.emulateMedia({ media: 'print' });
    await expect(banner).toBeVisible();
    await expect(page.locator('.commercial-document')).toBeVisible();
    await page.emulateMedia({ media: 'screen' });
  }
  stage = 'contract'; await page.reload();
  await expect(signing).toBeVisible();
  await expect(banner).toHaveCount(0);
  stage = 'signed'; await page.reload();
  await expect(page.locator('.commercial-document')).toBeVisible();
  await expect(banner).toHaveCount(0); await expect(signing).toHaveCount(0);
  expect(errors).toEqual([]); expect(unexpected).toEqual([]);
});
