import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { expect, test, type Page } from '@playwright/test';
import { localizedDateTime, localizedNumber, translateTerm } from '../../src/lib/i18nFormatting';
import { MAX_PROJECT_PDF_BYTES, type ProjectPdfFile } from '../../src/lib/project-files/types';
import { defaultSkylightSnapshot } from '../../src/lib/skylight-engine/snapshot';
import type { SkylightCalculationContext } from '../../src/lib/skylight-workflow/types';
import type { FieldProject } from '../../src/lib/offline/types';
import type { Json } from '../../src/lib/supabase/database.types';

// Render the real shared project record and linked engineer workspace. All file
// traffic uses local fixtures; external requests and unplanned writes are blocked.
const origin = 'http://localhost:3003';
const localHeadless = [resolve('.next/cache/qa-client-name/chrome-headless-shell-mac-arm64/chrome-headless-shell'), resolve('artifacts/mini-crm-review-20261015/browser/chrome-headless-shell-mac-arm64/chrome-headless-shell')].find(path => existsSync(path));
test.use({ serviceWorkers: 'block', video: 'off', launchOptions: { executablePath: localHeadless } });
const projectId = '11111111-1111-4111-8111-111111111111';
const openingId = '22222222-2222-4222-8222-222222222222';
const actorId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const engineerId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const fileId = '33333333-3333-4333-8333-333333333333';
const previousFileId = '44444444-4444-4444-8444-444444444444';
const timestamp = '2026-12-12T10:00:00.000Z';
const filesPath = `/api/projects/${projectId}/files`;
const recordPath = `/quotation/${projectId}`;
const engineerPath = `/skylight?projectId=${projectId}&openingId=${openingId}`;
const project: FieldProject = { id: projectId, project_number: 'PRJ-PDF-FIXTURE', project_name: 'Shared project PDF fixture', address: 'Baghdad', phone: null, branch: 'Karkh', structure_readiness: 'ready', sales_status: 'quotation_in_progress', created_by: actorId, registeredBy: 'Indoor employee', created_at: timestamp, updated_at: timestamp, next_follow_up_at: null, project_notes: null };
let bundle: string, stylesheetLinks: string, pdfBytes: Buffer;
type Stats = { hasErrors(): boolean; toString(options: Record<string, unknown>): string };
type Webpack = ((configuration: Record<string, unknown>, callback: (error: Error | null, stats?: Stats) => void) => void) & { DefinePlugin: new (definitions: Record<string, string>) => unknown; optimize: { LimitChunkCountPlugin: new (options: { maxChunks: number }) => unknown } };

test.beforeAll(async ({ request }, info) => {
  const document = await PDFDocument.create();
  document.addPage([595, 842]).drawText('Project PDF browser fixture', { x: 50, y: 780, size: 18 });
  pdfBytes = Buffer.from(await document.save());
  const output = info.outputPath('project-pdf-component');
  await mkdir(output, { recursive: true });
  const entry = resolve(output, 'entry.tsx'), loader = resolve(output, 'typescript-loader.cjs'), css = resolve(output, 'css-loader.cjs');
  await writeFile(entry, `import React from 'react';import{createRoot}from'react-dom/client';import{I18nProvider}from'@/components/i18n/I18nProvider';import{ProjectRecord}from'@/components/workflow/ProjectRecord';import{SkylightProjectWorkspace}from'@/components/skylight/SkylightProjectWorkspace';const project=${JSON.stringify(project)};createRoot(document.getElementById('root')!).render(<I18nProvider>{location.pathname==='/skylight'?<SkylightProjectWorkspace projectId="${projectId}" openingId="${openingId}"/>:<main className="mx-auto max-w-4xl px-4 py-6"><ProjectRecord projectId="${projectId}" project={project}/></main>}</I18nProvider>);`);
  await writeFile(loader, "const ts=require('typescript');module.exports=function(source){return ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;};");
  await writeFile(css, `module.exports=function(source){if(this.resourcePath.endsWith('.module.css')){const names=[...source.matchAll(/\\.([a-zA-Z_][\\w-]*)/g)].map(match=>match[1]);return 'export default '+JSON.stringify(Object.fromEntries(names.map(name=>[name,name])))+';';}return 'const sheet=document.createElement("style");sheet.textContent='+JSON.stringify(source)+';document.head.appendChild(sheet);export default {};';};`);
  const require = createRequire(resolve('package.json'));
  const { webpack } = require('next/dist/compiled/webpack/webpack') as { webpack: Webpack };
  await new Promise<void>((accept, reject) => webpack({ mode: 'production', target: 'web', context: process.cwd(), entry, output: { path: output, filename: 'component.js' }, resolve: { extensions: ['.tsx', '.ts', '.js', '.json'], alias: { '@': resolve('src') } }, module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: [loader] }, { test: /\.css$/, use: [css] }] }, plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'production' }) }), new webpack.optimize.LimitChunkCountPlugin({ maxChunks: 1 })], optimization: { minimize: false }, performance: { hints: false } }, (error, stats) => error ? reject(error) : !stats || stats.hasErrors() ? reject(new Error(stats?.toString({ all: false, errors: true }) ?? 'Unable to bundle project PDF UI.')) : accept()));
  bundle = await readFile(resolve(output, 'component.js'), 'utf8');
  const login = await request.get('/login');
  expect(login.status()).toBe(200);
  stylesheetLinks = [...(await login.text()).matchAll(/<link[^>]*rel="stylesheet"[^>]*>/g)].map(match => match[0]).join('');
});

function completedEngineerContext(): SkylightCalculationContext {
  const snapshot = defaultSkylightSnapshot();
  snapshot.project = { ...snapshot.project, length: 3, width: 2, screwCount: 0 };
  snapshot.currency.iqdPerUsd = '1540';
  return {
    projectLabel: project.project_name, quotationRevision: 7, canCalculate: true, canViewQuotation: false, readOnly: true,
    opening: { id: openingId, floor: 'Roof', room: 'Atrium', width: 300, height: 200, quantity: 1, opening_type: 'Skylight', opening_direction: null },
    calculation: { id: '55555555-5555-4555-8555-555555555555', project_id: projectId, opening_id: openingId, opening_snapshot: { id: openingId, width: 300, height: 200, quantity: 1, opening_type: 'Skylight' }, status: 'completed', revision: 2, request_cycle: 1, source_workflow_revision: 7, assigned_to: engineerId, requested_by: actorId, requested_at: timestamp, snapshot: snapshot as unknown as Json, selling_price_iqd: 2500000, engine_version: snapshot.engineVersion, completed_by: engineerId, completed_at: timestamp, updated_at: timestamp },
  };
}

async function isolate(page: Page, locale: 'en' | 'ar', options: { canUpload?: boolean; forbidden?: boolean; retryCompletion?: boolean; engineer?: boolean } = {}) {
  const previous: ProjectPdfFile = { id: previousFileId, name: 'previous-site-drawing.pdf', bytes: pdfBytes.length, mime: 'application/pdf', createdAt: timestamp, uploadedBy: actorId, uploadedByName: 'Indoor employee' };
  let files: ProjectPdfFile[] = [previous], reserved: ProjectPdfFile | null = null, lists = 0, puts = 0, completions = 0;
  const reservations: { name: string; bytes: number; mime: string }[] = [];
  const downloads: string[] = [], unexpected: string[] = [], errors: string[] = [];
  await page.addInitScript(value => localStorage.setItem('alumex_locale', value), locale);
  await page.context().route('**/*', async route => {
    const request = route.request(), url = new URL(request.url()), method = request.method();
    if (url.origin !== origin) { unexpected.push(`${method} ${url.origin}`); return route.abort('blockedbyclient'); }
    if (url.pathname === filesPath && method === 'GET') {
      lists++;
      if (options.forbidden) return route.fulfill({ status: 403, json: { error: 'Project access denied.' } });
      return route.fulfill({ json: { files, canUpload: options.canUpload !== false, maxBytes: MAX_PROJECT_PDF_BYTES } });
    }
    if (url.pathname === filesPath && method === 'POST' && options.canUpload !== false && !options.forbidden) {
      const body = request.postDataJSON() as typeof reservations[number];
      assert.equal(body.mime, 'application/pdf'); assert.equal(body.bytes, pdfBytes.length); assert.match(body.name, /\.pdf$/i);
      reservations.push(body);
      reserved = { id: fileId, name: body.name, bytes: body.bytes, mime: 'application/pdf', createdAt: timestamp, uploadedBy: options.engineer ? engineerId : actorId, uploadedByName: options.engineer ? 'Project engineer' : 'Indoor employee' };
      return route.fulfill({ json: { file: reserved, uploadUrl: `${origin}/qa/project-pdf-storage/${fileId}` } });
    }
    if (url.pathname === `/qa/project-pdf-storage/${fileId}` && method === 'PUT' && reserved) {
      puts++;
      assert.equal(request.headers()['content-type'], 'application/pdf'); assert.equal(request.headers()['x-upsert'], 'false');
      assert.deepEqual(request.postDataBuffer(), pdfBytes);
      return route.fulfill({ status: 200, json: { Key: `fixture/${fileId}.pdf` } });
    }
    if (url.pathname === `${filesPath}/${fileId}/complete` && method === 'POST' && reserved) {
      completions++;
      assert.deepEqual(request.postDataJSON(), {}); assert.equal(puts, 1);
      if (options.retryCompletion && completions === 1) return route.fulfill({ status: 503, json: { error: 'Unable to complete request.', code: 'storage_unavailable' } });
      files = [reserved, ...files.filter(file => file.id !== fileId)];
      return route.fulfill({ json: { file: reserved } });
    }
    if (method === 'GET' && files.some(file => url.pathname === `${filesPath}/${file.id}`)) {
      const file = files.find(file => url.pathname === `${filesPath}/${file.id}`)!;
      downloads.push(url.pathname);
      return route.fulfill({ contentType: 'application/pdf', headers: { 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}` }, body: pdfBytes });
    }
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) { unexpected.push(`${method} ${url.pathname}`); return route.fulfill({ status: 405, json: { error: 'Unplanned business write blocked.' } }); }
    if ((url.pathname === recordPath || url.pathname === '/skylight') && request.resourceType() === 'document') return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${stylesheetLinks}</head><body><div id="root"></div><script src="/qa/project-pdf-ui.js"></script></body></html>` });
    if (url.pathname === '/qa/project-pdf-ui.js') return route.fulfill({ contentType: 'text/javascript', body: bundle });
    if (url.pathname === '/api/skylight-calculations' && options.engineer) {
      assert.equal(url.searchParams.get('projectId'), projectId); assert.equal(url.searchParams.get('openingId'), openingId);
      return route.fulfill({ json: completedEngineerContext() });
    }
    if (url.pathname === '/api/notifications') return route.fulfill({ json: { userId: options.engineer ? engineerId : actorId, role: options.engineer ? 'Project Engineer' : 'Indoor Sales', notifications: [], unreadCount: 0 } });
    if (url.pathname === '/favicon.ico') return route.fulfill({ status: 204, body: '' });
    if (url.pathname.startsWith('/api/')) { unexpected.push(`${method} ${url.pathname}`); return route.fulfill({ status: 404, json: { error: 'Unplanned business read blocked.' } }); }
    return route.continue();
  });
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() !== 'error') return;
    const text = message.text();
    if (options.forbidden && /Failed to load resource.*403/.test(text) || options.retryCompletion && /Failed to load resource.*503/.test(text)) return;
    errors.push(text);
  });
  return { previous, reservations, downloads, unexpected, errors, counts: () => ({ lists, puts, completions }), files: () => files };
}

for (const locale of ['en', 'ar'] as const) {
  const term = (key: string, values?: Record<string, string | number>) => translateTerm(locale, key, values);

  test(`${locale}: Indoor Sales uploads a project PDF beside the project record and downloads it`, async ({ page }, info) => {
    const state = await isolate(page, locale);
    await page.goto(recordPath);
    await expect(page.getByRole('region', { name: term('Project record'), exact: true })).toBeVisible();
    const panel = page.locator('[data-project-pdf-files]');
    await expect(panel).toBeVisible();
    await expect(panel).toContainText(state.previous.name);
    const name = locale === 'ar' ? 'مخطط قياسات واجهة المشروع.pdf' : 'project-site-measurements.pdf';
    await panel.getByLabel(term('PDF file'), { exact: true }).setInputFiles({ name, mimeType: 'application/pdf', buffer: pdfBytes });
    await panel.getByRole('button', { name: term('Upload PDF'), exact: true }).click();
    await expect(panel.getByText(term('PDF uploaded.'), { exact: true })).toBeVisible();
    const file = state.files().find(item => item.id === fileId)!;
    const row = panel.getByRole('listitem').filter({ hasText: name });
    await expect(row).toContainText(`${localizedNumber(locale, Math.max(1, Math.ceil(file.bytes / 1024)))} ${term('KB')}`);
    await expect(row).toContainText('Indoor employee'); await expect(row).toContainText(localizedDateTime(locale, timestamp));
    const link = row.getByRole('link', { name: term('Download {name}', { name }), exact: true });
    await expect(link).toHaveAttribute('href', `${filesPath}/${fileId}`); await expect(link).toHaveAttribute('target', '_blank'); await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    const [download] = await Promise.all([page.waitForEvent('download'), link.click()]);
    expect(download.suggestedFilename()).toBe(name);
    expect(state.downloads).toEqual([`${filesPath}/${fileId}`]);
    await panel.getByRole('button', { name: term('Refresh files'), exact: true }).click();
    await expect(panel.getByRole('listitem')).toHaveCount(2);
    expect(state.reservations).toHaveLength(1); expect(state.counts()).toMatchObject({ puts: 1, completions: 1 });
    await expect(panel.getByRole('button', { name: /delete|حذف/i })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await panel.screenshot({ path: info.outputPath(`${locale}-project-pdf-files.png`) });
    expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
  });

  test(`${locale}: invalid extension and oversized PDF are rejected before reserving or uploading`, async ({ page }) => {
    const state = await isolate(page, locale);
    await page.goto(recordPath);
    const panel = page.locator('[data-project-pdf-files]'), input = panel.getByLabel(term('PDF file'), { exact: true });
    await input.setInputFiles({ name: 'site-notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Not a PDF') });
    await panel.getByRole('button', { name: term('Upload PDF'), exact: true }).click();
    await expect(panel.getByRole('alert')).toHaveText(term('Choose a PDF file.'));
    const oversized = Buffer.alloc(MAX_PROJECT_PDF_BYTES + 1, 0x20); pdfBytes.copy(oversized);
    await input.setInputFiles({ name: 'oversized.pdf', mimeType: 'application/pdf', buffer: oversized });
    await panel.getByRole('button', { name: term('Upload PDF'), exact: true }).click();
    await expect(panel.getByRole('alert')).toHaveText(term('Choose a PDF file no larger than {size} MB.', { size: localizedNumber(locale, 25) }));
    expect(state.reservations).toHaveLength(0); expect(state.counts()).toMatchObject({ puts: 0, completions: 0 });
    expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
  });

  test(`${locale}: verification retry reuses the existing PDF reservation and completed storage upload`, async ({ page }) => {
    const state = await isolate(page, locale, { retryCompletion: true });
    await page.goto(recordPath);
    const panel = page.locator('[data-project-pdf-files]');
    await panel.getByLabel(term('PDF file'), { exact: true }).setInputFiles({ name: 'retry-verification.pdf', mimeType: 'application/pdf', buffer: pdfBytes });
    await panel.getByRole('button', { name: term('Upload PDF'), exact: true }).click();
    await expect(panel.getByRole('alert')).toBeVisible();
    expect(state.reservations).toHaveLength(1); expect(state.counts()).toMatchObject({ puts: 1, completions: 1 });
    await panel.getByRole('button', { name: term('Retry verification'), exact: true }).click();
    await expect(panel.getByText(term('PDF uploaded.'), { exact: true })).toBeVisible();
    await expect(panel.getByRole('listitem')).toHaveCount(2);
    expect(state.reservations).toHaveLength(1); expect(state.counts()).toMatchObject({ puts: 1, completions: 2 });
    expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
  });

  test(`${locale}: read-only file access retains downloads and hides upload controls`, async ({ page }) => {
    const state = await isolate(page, locale, { canUpload: false });
    await page.goto(recordPath);
    const panel = page.locator('[data-project-pdf-files]');
    await expect(panel).toContainText(state.previous.name);
    await expect(panel.getByRole('form', { name: term('Upload project PDF'), exact: true })).toHaveCount(0);
    await expect(panel.locator('input[type="file"]')).toHaveCount(0);
    await expect(panel.getByRole('link', { name: term('Download {name}', { name: state.previous.name }), exact: true })).toBeVisible();
    expect(state.reservations).toHaveLength(0); expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
  });

  test(`${locale}: inaccessible file metadata hides the panel`, async ({ page }) => {
    const state = await isolate(page, locale, { forbidden: true });
    await page.goto(recordPath);
    await expect(page.getByRole('region', { name: term('Project record'), exact: true })).toBeVisible();
    await expect.poll(() => state.counts().lists).toBe(1);
    await expect(page.locator('[data-project-pdf-files]')).toHaveCount(0);
    expect(state.reservations).toHaveLength(0); expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
  });

  test(`${locale}: assigned engineer can upload a PDF while a completed calculation stays read-only`, async ({ page }, info) => {
    const state = await isolate(page, locale, { engineer: true });
    await page.goto(engineerPath);
    const studio = page.getByTestId('skylight-studio');
    await expect(studio).toBeVisible(); await expect(studio.getByTestId('skylight-length')).toBeDisabled();
    const panel = page.locator('[data-project-pdf-files]'), input = panel.getByLabel(term('PDF file'), { exact: true });
    await expect(input).toBeEnabled();
    await input.setInputFiles({ name: 'engineer-completed-calculation.pdf', mimeType: 'application/pdf', buffer: pdfBytes });
    await panel.getByRole('button', { name: term('Upload PDF'), exact: true }).click();
    await expect(panel.getByText(term('PDF uploaded.'), { exact: true })).toBeVisible();
    await expect(panel.getByRole('listitem').filter({ hasText: 'engineer-completed-calculation.pdf' })).toContainText('Project engineer');
    await expect(studio.getByTestId('skylight-length')).toBeDisabled();
    await expect(page.getByRole('button', { name: term('Complete skylight quotation'), exact: true })).toHaveCount(0);
    expect(state.reservations).toHaveLength(1); expect(state.counts()).toMatchObject({ puts: 1, completions: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await panel.screenshot({ path: info.outputPath(`${locale}-engineer-pdf-readonly-calculation.png`) });
    expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
  });
}
