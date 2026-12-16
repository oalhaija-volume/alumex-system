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
const output = resolve(`.next/cache/qa-contract-tbd-skylight-${process.pid}`);
const localHeadless = resolve('.next/cache/qa-client-name/chrome-headless-shell-mac-arm64/chrome-headless-shell');
test.use({ serviceWorkers: 'block', video: 'off', launchOptions: { executablePath: existsSync(localHeadless) ? localHeadless : undefined } });
const projectId = '11111111-1111-4111-8111-111111111111';
const endpoint = `/api/sales-flow/${projectId}`;
const generationMessage = 'The engineer prepares a separate skylight quotation. Skylight prices stay TBD in this quotation.';
const signingMessage = 'The main contract can be signed with the skylight marked TBD. Add the client-signed skylight quotation later through a contract revision.';

test.beforeAll(async () => {
  mkdirSync(output, { recursive: true });
  writeFileSync(resolve(output, 'entry.tsx'), `import React from 'react';import {createRoot} from 'react-dom/client';import {I18nProvider} from '@/components/i18n/I18nProvider';import {QuotationWorkspace} from '@/components/workflow/QuotationWorkspace';import {ContractWorkspace} from '@/components/workflow/ContractWorkspace';import {canUseTemporaryPaperContract} from '@/lib/contracts/paperWorkflow';const contract=location.pathname.startsWith('/contract/');createRoot(document.getElementById('root')!).render(<I18nProvider>{contract?<ContractWorkspace projectId="${projectId}" allowPaperSigning={canUseTemporaryPaperContract(document.documentElement.dataset.role)}/>:<QuotationWorkspace projectId="${projectId}"/>}</I18nProvider>);`);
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

for (const locale of ['en', 'ar'] as const) for (const allTbd of [false, true]) for (const quantityTbd of [false, true]) {
  test(`${locale}: ${allTbd ? 'Sales Manager digitally' : 'Indoor Sales on paper'} signs the original contract with price TBD${quantityTbd ? ' and quantity TBD' : ''}`, async ({ page, context, request }) => {
    const actor = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', name: 'Sales employee', role: allTbd ? 'Sales Manager' : 'Indoor Sales', branch: 'Karkh' };
    const paperSigning = actor.role === 'Indoor Sales';
    const signer = 'TBD contract client signer';
    const messages = locale === 'en' ? en : ar;
    const term = (key: string) => (messages.terms as Record<string, string>)[key] ?? key;
    const skylight: MeasuredOpening = { id: 'pending-skylight', floor: 'RF', room: 'Skylight', width: 200, height: 300, quantity: 1, opening_type: 'Skylight', opening_direction: null };
    const window: MeasuredOpening = { id: 'priced-window', floor: 'GF', room: 'Office', width: 100, height: 100, quantity: 1, opening_type: 'Window', opening_direction: 'Sliding' };
    const catalog: CatalogItem[] = [{ id: 'system', name: 'Alumex System', category: 'aluminum_system', unit: 'sqm', unit_price: 500000, is_active: true }];
    const openings = allTbd ? [skylight] : [window, skylight];
    const choices = openings.map(opening => ({ openingId: opening.id, systemId: opening.opening_type === 'Skylight' ? '' : 'system', glassId: '', extras: [] }));
    const quotation = { ...priceQuotation(openings, choices, catalog, actor.id), version: 2, createdAt: '2026-12-07T09:00:00Z',
      ...(quantityTbd ? { pendingQuantityItems: [{ id: '3b0deb11-c9fe-4c2b-874f-e6af96408508', name: 'اعمال هيكل وتركيب',
        unit: 'sqm' as const, rate: 70000, quantity: null, total: null, quantityPending: true as const }] } : {}) };
    const savedQuotation = structuredClone(quotation);
    const client = { name: 'Pending skylight client', mobile: '07700000000', client_type: 'individual' };
    const project = { id: projectId, project_name: 'TBD contract fixture', project_number: 'PRJ-TBD-CONTRACT', address: 'Saved project address', branch: 'Karkh' as const, sales_status: 'quotation_approved', structure_readiness: 'ready', created_by: actor.id, registeredBy: actor.name, created_at: '2026-12-07T08:00:00Z', updated_at: '2026-12-07T09:00:00Z' };
    let flow: SalesFlow = { project_id: projectId, revision: 3, stage: 'approved', quotation: structuredClone(quotation), contract: null, signed_at: null, evidence: null };
    const posts: unknown[] = [], unexpected: string[] = [], errors: string[] = [];
    const login = await request.get('/login'); expect(login.status()).toBe(200);
    const styles = [...(await login.text()).matchAll(/<link[^>]*rel="stylesheet"[^>]*>/g)].map(match => match[0]).join('');
    const html = `<!doctype html><html lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}" data-role="${actor.role}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${styles}</head><body><div id="root"></div><script src="/qa/contract-tbd-skylight.js"></script></body></html>`;
    await context.addInitScript(value => localStorage.setItem('alumex_locale', value), locale);
    await context.route('**/*', async route => {
      const req = route.request(), url = new URL(req.url());
      if (url.origin !== 'http://localhost:3003') { unexpected.push(req.method() + ' ' + url.origin); return route.abort('blockedbyclient'); }
      if ([`/quotation/${projectId}`, `/contract/${projectId}`].includes(url.pathname) && req.resourceType() === 'document') return route.fulfill({ contentType: 'text/html', body: html });
      if (url.pathname === '/qa/contract-tbd-skylight.js') return route.fulfill({ contentType: 'text/javascript', body: readFileSync(resolve(output, 'component.js')) });
      if (url.pathname === endpoint && req.method() === 'POST') {
        const body = req.postDataJSON();
        if (body.action === 'contract') {
          assert.deepEqual(body, { action: 'contract', revision: 3, template: 'commercial', deliveryDays: 60 });
          const fields = emptyAgreement2027Fields(); fields.clientLegalName = client.name;
          const contract: ContractSnapshot = { number: 'KAR-PRJ-TBD-CONTRACT-1', createdAt: '2026-12-07T10:00:00Z', createdBy: actor.id, template: 'commercial', branch: 'Karkh', client: structuredClone(client), project: { name: project.project_name, number: project.project_number, address: project.address, branch: project.branch }, quotation: structuredClone(flow.quotation), terms: agreement2027Terms('commercial'), agreement2027: buildAgreement2027Snapshot(flow.quotation, 'commercial', fields) };
          flow = { ...flow, revision: 4, stage: 'contract', contract }; project.sales_status = 'contract_generated'; posts.push(body);
          return route.fulfill({ json: { flow } });
        }
        assert.equal(body.action, 'sign'); assert.equal(body.revision, 4);
        assert.equal(body.consent, true); assert.equal(body.signer, signer);
        assert.equal(body.method, paperSigning ? 'hard_copy' : 'digital');
        if (paperSigning) assert.equal(Object.hasOwn(body, 'signature'), false);
        else assert.match(body.signature, /^data:image\/png;base64,iVBOR/);
        const contractBeforeSigning = structuredClone(flow.contract);
        flow = { ...flow, revision: 5, stage: 'signed', signed_at: '2026-12-08T09:00:00Z',
          evidence: { method: body.method, signer: body.signer, ...(paperSigning ? {} : { signature: body.signature }) } };
        project.sales_status = 'contract_signed'; posts.push(body);
        assert.deepEqual(flow.contract, contractBeforeSigning);
        assert.deepEqual(flow.quotation, savedQuotation);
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
    const paymentPreview = generation.getByRole('region', { name: term('Payment schedule preview'), exact: true });
    await expect(paymentPreview).toBeVisible();
    await expect(paymentPreview).toContainText('TBD');
    await expect(paymentPreview).toContainText(term('The contract can be created with TBD quantities or prices. The total and payment amounts remain provisional until they are finalized.'));
    await expect(paymentPreview.locator('[data-contract-payment-stage],[data-payment-schedule]')).toHaveCount(0);
    await generate.click();
    await expect(page.getByRole('link', { name: term('Open contract →'), exact: true })).toBeVisible();
    expect(posts).toHaveLength(1); expect(flow.contract?.quotation).toEqual(savedQuotation);
    await page.goto(`/contract/${projectId}`);
    await expect(page.locator('[data-contract-pending-prices]')).toBeVisible();
    await expect(page.locator('[data-contract-pending-prices]')).toContainText(term(signingMessage));
    const signing = page.getByRole('heading', { name: term('Complete signing'), exact: true }).locator('..');
    await expect(signing).toBeVisible();
    const saveSignature = signing.getByRole('button', { name: term(paperSigning ? 'Record hard-copy signature & send to Finance' : 'Save signed contract & send to Finance'), exact: true });
    await expect(saveSignature).toBeDisabled();
    await expect(page.locator('[data-agreement-field="contractValue"]')).toContainText(allTbd ? 'TBD' : '500,000 + TBD');
    await expect(page.locator('[data-payment-pending]')).toContainText('TBD');
    await expect(page.locator('[data-payment-stage]')).toHaveCount(0);
    const pendingProductCount = await page.locator('[data-agreement-product-text]').filter({ hasText: 'TBD' })
      .evaluateAll(nodes => new Set(nodes.map(node => node.getAttribute('data-agreement-product-text'))).size);
    expect(pendingProductCount).toBe(quantityTbd ? 2 : 1);
    if (quantityTbd) {
      const service = page.locator('[data-agreement-product]').filter({ hasText: 'اعمال هيكل وتركيب' });
      await expect(service).toHaveCount(1);
      const productId = await service.getAttribute('data-agreement-product');
      const serviceText = await page.locator('[data-agreement-product-text]').evaluateAll((nodes, id) =>
        nodes.filter(node => node.getAttribute('data-agreement-product-text') === id).map(node => node.textContent).join(' '), productId);
      expect(serviceText).toContain('الكمية: TBD'); expect(serviceText).toContain('المبلغ: TBD'); expect(serviceText).toContain('70,000');
      expect(flow.contract?.quotation.pendingQuantityItems?.[0]).toMatchObject({ quantity: null, total: null, rate: 70000 });
    }
    await expect(page.locator('[data-price-pending="true"]')).toContainText('TBD');
    await expect(page.locator('.document-total')).toContainText(allTbd ? 'TBD' : '500,000');
    expect(await page.locator('.commercial-document').textContent()).not.toContain('فقط صفر دينار عراقي لا غير');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: test.info().outputPath('unsigned-tbd-contract.png'), fullPage: true });
    await page.reload(); await expect(page.locator('[data-contract-pending-prices]')).toBeVisible();
    expect(flow.quotation).toEqual(savedQuotation); expect(posts).toHaveLength(1);

    if (paperSigning) {
      await page.getByRole('button', { name: term('Client signed hard copy'), exact: true }).click();
      await expect(page.getByRole('button', { name: term('Print contract'), exact: true })).toBeVisible();
    } else {
      await expect(page.getByRole('button', { name: term('Client signed hard copy'), exact: true })).toHaveCount(0);
      await expect(page.getByRole('button', { name: term('Print contract'), exact: true })).toHaveCount(0);
    }
    await signing.getByRole('textbox', { name: term('Client signer’s full name') }).fill(signer);
    await expect(saveSignature).toBeDisabled();
    await signing.getByRole('checkbox', { name: term(paperSigning ? 'I confirm the client has signed the complete printed contract shown above.' : 'I confirm that I have read and agree to the contract, including all openings, prices, and terms.'), exact: true }).check();
    if (!paperSigning) {
      await expect(saveSignature).toBeDisabled();
      const canvas = signing.locator('canvas');
      await canvas.scrollIntoViewIfNeeded();
      const bounds = await canvas.boundingBox();
      if (!bounds) throw new Error('The digital signature pad must be visible.');
      await page.mouse.move(bounds.x + 20, bounds.y + 35); await page.mouse.down();
      await page.mouse.move(bounds.x + 55, bounds.y + 55, { steps: 5 });
      await page.mouse.move(bounds.x + 95, bounds.y + 25, { steps: 5 }); await page.mouse.up();
    }
    await expect(saveSignature).toBeEnabled();
    const originalContract = structuredClone(flow.contract);
    await saveSignature.click();
    await expect(page.getByRole('heading', { name: term('Complete signing'), exact: true })).toHaveCount(0);
    await expect(page.getByText(term('Signed contract saved. Finance must confirm a payment or record an authorized exception before this project moves to Operations.'), { exact: true })).toBeVisible();
    expect(posts).toHaveLength(2); expect(flow.stage).toBe('signed'); expect(flow.revision).toBe(5);
    expect(flow.signed_at).toBe('2026-12-08T09:00:00Z');
    expect(flow.evidence?.method).toBe(paperSigning ? 'hard_copy' : 'digital'); expect(flow.evidence?.signer).toBe(signer);
    expect(flow.contract).toEqual(originalContract); expect(flow.quotation).toEqual(savedQuotation);
    await expect(page.locator('[data-agreement-field="contractValue"]')).toContainText(allTbd ? 'TBD' : '500,000 + TBD');
    await expect(page.locator('[data-price-pending="true"]')).toContainText('TBD');
    await expect(page.getByRole('button', { name: term('Change contract type'), exact: true })).toHaveCount(0);
    await expect(page.getByRole('link', { name: term('Revise quotation'), exact: true })).toHaveCount(0);
    await page.screenshot({ path: test.info().outputPath('signed-tbd-contract.png'), fullPage: true });
    await page.reload();
    await expect(page.getByRole('heading', { name: term('Complete signing'), exact: true })).toHaveCount(0);
    expect(flow.contract).toEqual(originalContract); expect(flow.quotation).toEqual(savedQuotation); expect(posts).toHaveLength(2);
    expect(errors).toEqual([]); expect(unexpected).toEqual([]);
  });
}
