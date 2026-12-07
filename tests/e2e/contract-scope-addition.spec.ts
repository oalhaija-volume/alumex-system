import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { buildScopeAdditionContract } from '../../src/lib/contracts/scopeAddition';
import { priceQuotation, type CatalogItem, type MeasuredOpening } from '../../src/lib/workflow/pricing';
import { quotationOpenings } from '../../src/lib/workflow/quotationOpenings';
import type { ContractDocumentRevision } from '../../src/lib/contracts/documentRevisions';
import type { SalesFlow } from '../../src/lib/workflow/types';

// Browser plugin unavailable. Actual components and deterministic local API
// fixtures exercise the workflow without employee sessions or business writes.
const output = resolve(`.next/cache/contract-scope-addition-${Date.now()}-${process.pid}`);
const headless = resolve('.next/cache/qa-client-name/chrome-headless-shell-mac-arm64/chrome-headless-shell');
test.use({ serviceWorkers: 'block', video: 'off', launchOptions: { executablePath: existsSync(headless) ? headless : undefined } });
const projectId = '11111111-1111-4111-8111-111111111111', actor = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', time = '2026-12-07T09:00:00Z';
const catalog: CatalogItem[] = [{ id: 'system', name: 'Alumex System', category: 'aluminum_system', unit: 'sqm', unit_price: 250000, is_active: true }, { id: 'diecut', name: 'Diecut', category: 'service', unit: 'item', unit_price: 150000, is_active: true }];
const measured: MeasuredOpening[] = [{ id: '22222222-2222-4222-8222-222222222222', floor: 'GF', room: 'Office', width: 200, height: 100, quantity: 1, opening_type: 'Window', opening_direction: 'Hinged' }];
const quotation = { ...priceQuotation(measured, [{ openingId: measured[0].id, systemId: 'system', extras: [] }], catalog, actor), version: 3 };
const flow: SalesFlow = { project_id: projectId, revision: 17, stage: 'operations', quotation, contract: { number: 'CT-ORIGINAL', createdAt: time, createdBy: actor, quotation, client: { name: 'Original client', mobile: null, client_type: 'individual' }, project: { number: 'PRJ-SCOPE', name: 'Original project', address: 'Baghdad' }, terms: [{ title: 'Delivery', text: 'Retain agreed terms' }] }, signed_at: time, evidence: { method: 'digital', signer: 'Original client' }, accepted_at: time, accepted_by: actor };
let bundle = '', stylesheet = '';

test.beforeAll(async ({ request }) => {
 test.setTimeout(60000); mkdirSync(output, { recursive: true });
 writeFileSync(resolve(output, 'entry.tsx'), `import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import {I18nProvider} from '@/components/i18n/I18nProvider';import {ContractScopeAddition} from '@/components/workflow/ContractScopeAddition';import {ContractRevisionActions} from '@/components/contracts/ContractRevisionActions';function App(){const[rows,setRows]=useState([]);const update=row=>setRows(old=>[row,...old.filter(saved=>saved.id!==row.id)]);return <I18nProvider><main className="mx-auto max-w-5xl p-5"><h1>Operations project additions</h1><ContractScopeAddition projectId="${projectId}" flow={${JSON.stringify(flow)}} measured={${JSON.stringify(measured)}} catalog={${JSON.stringify(catalog)}} revisions={rows} closed={false} onCreated={update}/>{rows[0]&&<ContractRevisionActions key={rows[0].id+':'+rows[0].revision} documentRevision={rows[0]} canManage onUpdated={update}/>}</main></I18nProvider>}createRoot(document.getElementById('root')).render(<App/>);`);
 writeFileSync(resolve(output, 'typescript-loader.cjs'), `const ts=require('typescript');module.exports=function(source){return ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;};`);
 const require = createRequire(resolve('package.json')), { webpack } = require('next/dist/compiled/webpack/webpack');
 type Stats = { hasErrors(): boolean; toString(options: { all: boolean; errors: boolean }): string };
 await new Promise<void>((accept, reject) => webpack({ mode: 'production', target: 'web', context: process.cwd(), devtool: false, entry: resolve(output, 'entry.tsx'), output: { path: output, filename: 'scope-addition.js' }, resolve: { extensions: ['.tsx', '.ts', '.js', '.json'], alias: { '@': resolve('src') } }, module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: [resolve(output, 'typescript-loader.cjs')] }] }, plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'production' }) }), new webpack.optimize.LimitChunkCountPlugin({ maxChunks: 1 })], optimization: { minimize: false }, performance: { hints: false } }, (error: Error | null, stats: Stats) => error ? reject(error) : stats.hasErrors() ? reject(new Error(stats.toString({ all: false, errors: true }))) : accept()));
 bundle = readFileSync(resolve(output, 'scope-addition.js'), 'utf8');
 const login = await request.get('/login'); expect(login.status()).toBe(200);
 const links = [...(await login.text()).matchAll(/<link\b[^>]*rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/g)].map(match => match[1].replaceAll('&amp;', '&'));
 stylesheet = (await Promise.all(links.map(async path => { const response = await request.get(path); expect(response.ok()).toBe(true); return response.text(); }))).join('\n');
});

test('Indoor Sales adds an opening and more products after Operations handover, then obtains new digital approval', async ({ page }, testInfo) => {
 const original = structuredClone(flow), posts: Record<string, unknown>[] = [], errors: string[] = [];
 let saved: ContractDocumentRevision | undefined;
 page.on('pageerror', error => errors.push(error.message));
 page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
 await page.addInitScript(() => localStorage.setItem('alumex_locale', 'en'));
 await page.route('**/*', async route => {
  const request = route.request(), url = new URL(request.url());
  if (url.origin !== 'http://localhost:3003') return route.abort('blockedbyclient');
  if (request.resourceType() === 'document') return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Contract scope fixture</title><style>${stylesheet}</style></head><body><div id="root"></div><script src="/qa/scope-addition.js"></script></body></html>` });
  if (url.pathname === '/qa/scope-addition.js') return route.fulfill({ contentType: 'text/javascript', body: bundle });
  if (url.pathname === `/api/projects/${projectId}/contract-revisions` && request.method() === 'POST') {
   const body = request.postDataJSON(); posts.push(body);
   if (body.action === 'add-scope') {
    assert.equal(body.sourceRevision, 17); assert.equal(body.sourceDocumentId, null); assert.equal(body.newOpenings.length, 1);
    const newMeasured = quotationOpenings(measured, body.newOpenings).slice(measured.length);
    const additions = priceQuotation(newMeasured, body.choices, catalog, actor, body.additionalItems);
    const contract = buildScopeAdditionContract(flow.contract!, additions, actor, time, 'CT-ORIGINAL-R1');
    saved = { id: '44444444-4444-4444-8444-444444444444', project_id: projectId, document_revision: 1, source_workflow_revision: 17, source_signed_at: time, format_version: 'billable-opening-schedule-v1', revision_reason: 'scope_addition', superseded_at: null, status: 'pending_approval', revision: 1, contract, created_by: actor, created_at: time, approved_by: null, approved_at: null, signed_at: null, evidence: null };
   } else {
    assert.ok(saved); assert.equal(body.id, saved.id); assert.equal(body.revision, saved.revision);
    if (body.action === 'approve') { assert.equal(body.confirmed, true); saved.status = 'approved'; saved.approved_by = actor; saved.approved_at = time; }
    else { assert.equal(body.action, 'sign'); assert.equal(body.evidence.method, 'digital'); assert.ok(body.evidence.signature.startsWith('data:image/png;base64,')); saved.status = 'signed'; saved.signed_at = time; saved.evidence = body.evidence; }
    saved.revision++;
   }
   return route.fulfill({ json: { documentRevision: saved } });
  }
  if (url.pathname.startsWith('/api/')) return route.fulfill({ json: {} });
  return route.continue();
 });
 await page.goto('/qa/contract-scope-addition');
 await expect(page).toHaveTitle('Alumex Quotation System');
 const panel = page.getByRole('region', { name: 'Add work to signed contract', exact: true });
 await panel.getByRole('button', { name: 'Add openings or products', exact: true }).click();
 await panel.getByRole('button', { name: 'Add an opening', exact: true }).click();
 const form = panel.getByRole('form', { name: 'New opening', exact: true });
 await form.getByRole('textbox', { name: 'Floor', exact: true }).fill('First');
 await form.getByRole('combobox', { name: 'Room', exact: true }).selectOption('Office');
 await form.getByRole('combobox', { name: 'Structural type', exact: true }).selectOption('Window');
 await form.getByRole('combobox', { name: 'Opening type', exact: true }).selectOption('Hinged');
 await form.getByRole('combobox', { name: 'Opening arch', exact: true }).selectOption('false');
 await form.getByRole('spinbutton', { name: 'Width (cm)', exact: true }).fill('100');
 await form.getByRole('spinbutton', { name: 'Height (cm)', exact: true }).fill('100');
 await form.getByRole('button', { name: 'Add to quotation draft', exact: true }).click();
 await panel.getByRole('combobox', { name: 'Add product or service', exact: true }).selectOption('diecut');
 await panel.getByRole('spinbutton', { name: 'Diecut project quantity', exact: true }).fill('2');
 await expect(panel.getByText('Additional charges', { exact: true })).toBeVisible();
 await expect(panel).toContainText('1,050,000');
 await panel.screenshot({ path: testInfo.outputPath('scope-addition-review.png') });
 await panel.getByRole('button', { name: 'Create contract addition revision', exact: true }).click();
 const actions = page.getByRole('region', { name: 'Contract revision review', exact: true });
 await expect(actions).toContainText('Awaiting approval');
 await actions.getByRole('checkbox').check(); await actions.getByRole('button', { name: 'Approve revised contract', exact: true }).click();
 await expect(actions).toContainText('Approved · Awaiting signature');
 await expect(actions.getByRole('button', { name: 'Client signed hard copy', exact: true })).toHaveCount(0);
 await actions.getByPlaceholder('Full name', { exact: true }).fill('Client signs additions');
 const canvas = actions.locator('canvas'); await canvas.scrollIntoViewIfNeeded(); const box = await canvas.boundingBox(); assert.ok(box);
 await page.mouse.move(box.x + 20, box.y + 30); await page.mouse.down(); await page.mouse.move(box.x + box.width * .7, box.y + 90, { steps: 12 }); await page.mouse.up();
 await actions.getByRole('checkbox').check(); await actions.getByRole('button', { name: 'Save revised contract signature', exact: true }).click();
 await expect(actions).toContainText('Signed on');
 await actions.screenshot({ path: testInfo.outputPath('scope-addition-signed.png') });
 expect(saved?.contract.quotation.total).toBe(1050000); expect(saved?.contract.quotation.lines).toHaveLength(2);
 expect(saved?.contract.quotation.additionalItems?.[0].total).toBe(300000); expect(saved?.contract.quotation.lines[0]).toEqual(original.quotation.lines[0]);
 expect(posts.map(body => body.action)).toEqual(['add-scope', 'approve', 'sign']); expect(flow).toEqual(original);
 expect(errors).toEqual([]); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
