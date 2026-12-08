import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { SkylightDashboardData, SkylightDashboardItem } from '../../src/lib/skylight-workflow/types';
import type { SkylightEngineerAssignmentData } from '../../src/lib/skylight-workflow/assignment';

// Browser tools are unavailable. Mount the real dashboard in a browser fixture;
// all API traffic is intercepted and no project/account records are changed.
const output = resolve(`.next/cache/qa-project-engineer-dashboard-${process.pid}`);
const localHeadless = resolve('.next/cache/qa-client-name/chrome-headless-shell-mac-arm64/chrome-headless-shell');
test.use({ serviceWorkers: 'block', video: 'off', launchOptions: { executablePath: existsSync(localHeadless) ? localHeadless : undefined } });
const projectId = '11111111-1111-4111-8111-111111111111';
const secondProjectId = '22222222-2222-4222-8222-222222222222';
const engineerId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const branchEngineerId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const timestamp = '2026-12-07T09:00:00.000Z';
let bundle = '', styles = '';

function item(id: string, openingId: string, status: SkylightDashboardItem['status'], overrides: Partial<SkylightDashboardItem> = {}): SkylightDashboardItem {
  return {
    id, project_id: projectId, opening_id: openingId, opening_snapshot: {}, status, revision: 1,
    request_cycle: 1, source_workflow_revision: 2, assigned_to: engineerId, requested_by: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    requested_at: timestamp, selling_price_iqd: status === 'completed' ? 4_344_063 : null, engine_version: status === 'completed' ? '53' : null,
    completed_by: status === 'completed' ? engineerId : null, completed_at: status === 'completed' ? timestamp : null, updated_at: timestamp,
    projectLabel: 'Atrium skylight project', projectNumber: 'PRJ-0100', branch: 'Karkh', openingLabel: 'Roof · Atrium', ...overrides,
  };
}

const sample: SkylightDashboardData = {
  calculations: [
    item('10000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', 'pending'),
    item('10000000-0000-4000-8000-000000000002', '30000000-0000-4000-8000-000000000002', 'draft', { openingLabel: 'Roof · Staircase' }),
    item('10000000-0000-4000-8000-000000000003', '30000000-0000-4000-8000-000000000003', 'pending', { project_id: secondProjectId, projectLabel: 'Showroom skylight project', projectNumber: 'PRJ-0200', branch: 'Najaf', openingLabel: 'F1 · Reception' }),
    item('10000000-0000-4000-8000-000000000004', '30000000-0000-4000-8000-000000000004', 'completed', { openingLabel: 'Roof · Completed bay' }),
  ], summary: { pending: 2, draft: 1, completed: 1, projects: 2 }, canAssign: false,
};
const assignmentData: SkylightEngineerAssignmentData = {
  engineers: [
    { id: engineerId, fullName: 'Central Engineer', username: 'central.engineer', branch: null },
    { id: branchEngineerId, fullName: 'Karkh Engineer', username: 'karkh.engineer', branch: 'Karkh' },
  ],
  routes: [{ scope: 'all', engineerId: branchEngineerId, updatedAt: timestamp }], scopes: ['all', 'Karkh', 'Rasafa', 'Najaf'],
};

test.beforeAll(async ({ request }) => {
  mkdirSync(output, { recursive: true });
  const entry = resolve(output, 'entry.tsx'), loader = resolve(output, 'loader.cjs'), link = resolve(output, 'link.tsx');
  writeFileSync(entry, "import React from 'react';import{createRoot}from'react-dom/client';import{I18nProvider}from'@/components/i18n/I18nProvider';import{ProjectEngineerDashboard}from'@/components/skylight/ProjectEngineerDashboard';createRoot(document.getElementById('root')!).render(<I18nProvider><ProjectEngineerDashboard/></I18nProvider>);");
  writeFileSync(loader, "const ts=require('typescript');module.exports=function(source){return ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;};");
  writeFileSync(link, "import React from'react';export default function Link({prefetch,href,...props}:{prefetch?:boolean;href:string;[key:string]:unknown}){return <a {...props} href={href}/>;}");
  const require = createRequire(resolve('package.json'));
  const { webpack } = require('next/dist/compiled/webpack/webpack');
  type Stats = { hasErrors(): boolean; toString(options: { all: boolean; errors: boolean }): string };
  await new Promise<void>((accept, reject) => webpack({
    mode: 'production', target: 'web', context: process.cwd(), devtool: false,
    entry, output: { path: output, filename: 'engineering.bundle.js' },
    resolve: { extensions: ['.tsx', '.ts', '.js', '.json'], alias: { '@': resolve('src'), 'next/link$': link } },
    module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: [loader] }] },
    plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'production' }) })],
    optimization: { minimize: false }, performance: { hints: false },
  }, (error: Error | null, stats: Stats) => error ? reject(error) : stats.hasErrors() ? reject(new Error(stats.toString({ all: false, errors: true }))) : accept()));
  bundle = readFileSync(resolve(output, 'engineering.bundle.js'), 'utf8');
  const response = await request.get('/login');
  expect(response.status()).toBe(200);
  styles = [...(await response.text()).matchAll(/<link[^>]*rel="stylesheet"[^>]*>/g)].map(match => match[0]).join('');
});

async function mount(page: Page, options: { locale?: 'en' | 'ar'; manager?: boolean; rejectFirst?: boolean; conflict?: boolean; empty?: boolean; noEngineers?: boolean } = {}) {
  const locale = options.locale ?? 'en';
  const messages = JSON.parse(readFileSync(resolve(`messages/${locale}.json`), 'utf8'));
  const term = (value: string) => messages.terms[value] ?? value;
  const data = structuredClone(sample); data.canAssign = options.manager ?? false;
  if (options.empty) { data.calculations = []; data.summary = { pending: 0, draft: 0, completed: 0, projects: 0 }; }
  const assignments = structuredClone(assignmentData);
  if (options.noEngineers) assignments.engineers = [];
  const posts: Record<string, unknown>[] = [], errors: string[] = [], unexpected: string[] = [];
  let dashboardReads = 0, assignmentReads = 0, denied = options.rejectFirst ?? false;
  const html = `<!doctype html><html lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${styles}</head><body><div id="root"></div><script src="/qa/engineering.bundle.js"></script></body></html>`;
  await page.addInitScript(value => localStorage.setItem('alumex_locale', value), locale);
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== 'http://localhost:3003') { unexpected.push(`${request.method()} ${url.hostname}`); return route.abort('blockedbyclient'); }
    if (url.pathname === '/qa/project-engineer-dashboard') return route.fulfill({ contentType: 'text/html', body: html });
    if (url.pathname === '/qa/engineering.bundle.js') return route.fulfill({ contentType: 'text/javascript', body: bundle });
    if (url.pathname === '/api/skylight-calculations' && request.method() === 'GET') {
      dashboardReads++;
      expect(url.searchParams.get('view')).toBe('dashboard');
      if (denied) return route.fulfill({ status: 503, json: { error: 'Engineering fixture temporarily unavailable.' } });
      return route.fulfill({ json: data });
    }
    if (url.pathname === '/api/skylight-calculations/assignments') {
      expect(data.canAssign).toBe(true);
      if (request.method() === 'GET') { assignmentReads++; return route.fulfill({ json: assignments }); }
      if (request.method() === 'POST') {
        const body = request.postDataJSON() as Record<string, unknown>; posts.push(body);
        if (options.conflict) return route.fulfill({ status: 409, json: { error: 'Routing fixture changed. Refresh engineer list.' } });
        assignments.routes = [{ scope: body.scope as 'all', engineerId: String(body.engineerId), updatedAt: '2026-12-07T10:00:00.000Z' }];
        return route.fulfill({ json: { routing: { scope_key: body.scope, engineer_id: body.engineerId, updated_at: '2026-12-07T10:00:00.000Z' }, assignedProjects: 2 } });
      }
    }
    if (url.pathname.startsWith('/api/')) { unexpected.push(`${request.method()} ${url.pathname}`); return route.fulfill({ status: 403, json: { error: 'Unexpected business request blocked.' } }); }
    return route.continue();
  });
  const open = () => page.goto('/qa/project-engineer-dashboard');
  return { open, term, posts, errors, unexpected, data, assignments, allow: () => { denied = false; }, reads: () => ({ dashboardReads, assignmentReads }) };
}

async function fitsViewport(page: Page) {
  const bounds = await page.getByTestId('project-engineer-dashboard').evaluate(element => {
    const rect = element.getBoundingClientRect();
    return { left: rect.left, right: rect.right, width: window.innerWidth, scroll: document.documentElement.scrollWidth };
  });
  expect(bounds.left).toBeGreaterThanOrEqual(-1); expect(bounds.right).toBeLessThanOrEqual(bounds.width + 1); expect(bounds.scroll).toBeLessThanOrEqual(bounds.width);
}

for (const locale of ['en', 'ar'] as const) test(`${locale}: engineer dashboard groups requests, filters work and opens one skylight at a time`, async ({ page }) => {
  const fixture = await mount(page, { locale }); await fixture.open();
  await expect(page.getByRole('heading', { name: fixture.term('Project Engineer dashboard'), exact: true })).toBeVisible();
  await expect(page.getByTestId('engineering-pending-count')).toHaveText('2');
  await expect(page.getByTestId('engineering-draft-count')).toHaveText('1');
  await expect(page.getByTestId('engineering-completed-count')).toHaveText('1');
  await expect(page.getByTestId('engineering-project-count')).toHaveText('2');
  await expect(page.getByTestId('engineering-project')).toHaveCount(2);
  for (const id of [projectId, secondProjectId]) await expect(page.locator(`[data-project-id="${id}"]`).getByRole('link', { name: fixture.term('View skylight quotation'), exact: true }))
    .toHaveAttribute('href', `/skylight?projectId=${id}&view=quotation`);
  await expect(page.getByTestId('engineering-calculation')).toHaveCount(3);
  await expect(page.getByTestId('skylight-routing')).toHaveCount(0);
  const first = page.getByTestId('engineering-calculation').first().getByRole('link');
  await expect(first).toHaveAttribute('href', `/skylight?projectId=${projectId}&openingId=30000000-0000-4000-8000-000000000001`);
  await page.getByLabel(fixture.term('Search skylight projects'), { exact: true }).fill('PRJ-0200');
  await expect(page.getByTestId('engineering-project')).toHaveCount(1);
  await expect(page.getByText('Showroom skylight project', { exact: true })).toBeVisible();
  await page.getByLabel(fixture.term('Search skylight projects'), { exact: true }).fill('not-present');
  await expect(page.getByRole('heading', { name: fixture.term('No skylight calculations match this view.'), exact: true })).toBeVisible();
  await page.getByRole('button', { name: fixture.term('Clear calculation filters'), exact: true }).click();
  await page.getByRole('combobox', { name: fixture.term('Calculation status'), exact: true }).selectOption('completed');
  await expect(page.getByTestId('engineering-calculation')).toHaveCount(1);
  await expect(page.getByTestId('engineering-calculation').getByRole('link')).toHaveText(fixture.term('View calculation'));
  await expect(page.getByText('4,344,063', { exact: false })).toHaveCount(0);
  await fitsViewport(page);
  await page.screenshot({ path: test.info().outputPath(`engineering-${locale}.png`), fullPage: true });
  expect(fixture.posts).toEqual([]); expect(fixture.errors).toEqual([]); expect(fixture.unexpected).toEqual([]);
});

test('manager explicitly assigns a central engineer and branch engineers cannot select another scope', async ({ page }) => {
  const fixture = await mount(page, { manager: true }); await fixture.open();
  const panel = page.getByTestId('skylight-routing'); await expect(panel).toBeVisible();
  const save = panel.getByRole('button', { name: fixture.term('Save engineer assignment'), exact: true });
  await expect(save).toBeDisabled(); expect(fixture.posts).toHaveLength(0);
  const engineer = panel.getByRole('combobox', { name: fixture.term('Project Engineer'), exact: true });
  const scope = panel.getByRole('combobox', { name: fixture.term('Assignment scope'), exact: true });
  await engineer.selectOption(branchEngineerId);
  await expect(scope).toHaveValue('Karkh'); await expect(scope.locator('option[value="all"]')).toHaveJSProperty('disabled', true); await expect(scope.locator('option[value="Najaf"]')).toHaveJSProperty('disabled', true);
  await engineer.selectOption(engineerId); await scope.selectOption('all'); await save.click();
  await expect.poll(() => fixture.posts.length).toBe(1);
  expect(fixture.posts[0]).toEqual({ engineerId, scope: 'all', expectedUpdatedAt: timestamp });
  await expect(panel.getByRole('status')).toContainText('2');
  await expect.poll(() => fixture.reads().dashboardReads).toBeGreaterThan(1);
  await expect.poll(() => fixture.reads().assignmentReads).toBeGreaterThan(1);
  await expect(panel.getByText('Central Engineer', { exact: true }).last()).toBeVisible();
  await fitsViewport(page); expect(fixture.errors).toEqual([]); expect(fixture.unexpected).toEqual([]);
});

test('routing conflicts retain selection and require a fresh settings read before retry', async ({ page }) => {
  const fixture = await mount(page, { manager: true, conflict: true }); await fixture.open();
  const panel = page.getByTestId('skylight-routing');
  await panel.getByRole('combobox', { name: fixture.term('Project Engineer'), exact: true }).selectOption(engineerId);
  const save = panel.getByRole('button', { name: fixture.term('Save engineer assignment'), exact: true }); await save.click();
  await expect(panel.getByRole('alert')).toHaveText('Routing fixture changed. Refresh engineer list.');
  await expect(save).toBeDisabled(); await expect(panel.getByRole('combobox', { name: fixture.term('Project Engineer'), exact: true })).toHaveValue(engineerId);
  await panel.getByRole('button', { name: fixture.term('Refresh engineer list'), exact: true }).click();
  await expect(save).toBeEnabled(); expect(fixture.posts).toHaveLength(1);
  expect(fixture.errors).toEqual([]); expect(fixture.unexpected).toEqual([]);
});

test('dashboard retries failed reads and distinguishes an empty assigned workload', async ({ page }) => {
  const fixture = await mount(page, { rejectFirst: true, empty: true }); await fixture.open();
  await expect(page.getByRole('alert')).toHaveText('Engineering fixture temporarily unavailable.');
  fixture.allow(); await page.getByRole('button', { name: fixture.term('Refresh calculations'), exact: true }).click();
  await expect(page.getByRole('heading', { name: fixture.term('No skylight requests assigned yet.'), exact: true })).toBeVisible();
  await expect(page.getByTestId('engineering-project-count')).toHaveText('0');
  await fitsViewport(page); expect(fixture.posts).toEqual([]); expect(fixture.errors).toEqual([]); expect(fixture.unexpected).toEqual([]);
});
