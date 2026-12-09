import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';

// No Browser connector is available. The actual monitoring components are
// rendered with isolated API fixtures. No employee accounts or messages change.
const output = resolve(`.next/cache/qa-employee-chat-monitor-${process.pid}`);
const employeeOne = '11111111-1111-4111-8111-111111111111';
const employeeTwo = '22222222-2222-4222-8222-222222222222';
const monitorId = '33333333-3333-4333-8333-333333333333';
const conversationId = '44444444-4444-4444-8444-444444444444';
const attachmentId = '55555555-5555-4555-8555-555555555555';
const timestamp = '2026-12-10T09:00:00Z';
const employees = [
  { id: employeeOne, full_name: 'Employee Alpha', role: 'Indoor Sales' },
  { id: employeeTwo, full_name: 'Employee Beta', role: 'Outdoor Sales' },
  { id: monitorId, full_name: 'Selected Administrator', role: 'Admin' },
];
const conversation = { id: conversationId, participants: employees.slice(0, 2), last_message_at: timestamp };
let bundle = '', styles = '';

const localBrowser = resolve('.next/cache/qa-client-name/chrome-headless-shell-mac-arm64/chrome-headless-shell');
test.use({ serviceWorkers: 'block', video: 'off', launchOptions: {
  executablePath: existsSync(localBrowser) ? localBrowser : undefined,
} });

test.beforeAll(async ({ request }) => {
  mkdirSync(output, { recursive: true });
  const entry = resolve(output, 'entry.tsx'), loader = resolve(output, 'typescript-loader.cjs');
  writeFileSync(entry, `import React from 'react';import{createRoot}from'react-dom/client';import{I18nProvider}from'@/components/i18n/I18nProvider';import{ChatAdministration}from'@/components/chat/ChatAdministration';createRoot(document.getElementById('root')!).render(<I18nProvider><ChatAdministration canMonitor={true} canManage={true}/></I18nProvider>);`);
  writeFileSync(loader, `const ts=require('typescript');module.exports=function(source){return ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;};`);
  const require = createRequire(resolve('package.json')), { webpack } = require('next/dist/compiled/webpack/webpack');
  type Stats = { hasErrors(): boolean; toString(options: { all: boolean; errors: boolean }): string };
  await new Promise<void>((accept, reject) => webpack({ mode: 'production', target: 'web', context: process.cwd(), devtool: false,
    entry, output: { path: output, filename: 'monitor.bundle.js' },
    resolve: { extensions: ['.tsx', '.ts', '.js', '.json'], alias: { '@': resolve('src') } },
    module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: [loader] }] },
    plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'production' }) }), new webpack.optimize.LimitChunkCountPlugin({ maxChunks: 1 })],
    optimization: { minimize: false }, performance: { hints: false },
  }, (error: Error | null, stats: Stats) => error ? reject(error) : stats.hasErrors() ? reject(new Error(stats.toString({ all: false, errors: true }))) : accept()));
  bundle = readFileSync(resolve(output, 'monitor.bundle.js'), 'utf8');
  const login = await request.get('/login'); expect(login.status()).toBe(200);
  styles = [...(await login.text()).matchAll(/<link[^>]*rel="stylesheet"[^>]*>/g)].map(match => match[0]).join('');
});

async function mount(page: Page, context: BrowserContext, locale: 'en' | 'ar') {
  const errors: string[] = [], unexpected: string[] = [], monitoring: URL[] = [], mutations: Record<string, unknown>[] = [];
  const state = {
    employees,
    contacts: [{ user_low: employeeOne, user_high: monitorId }] as { user_low: string; user_high: string }[],
    monitors: [{ user_id: monitorId }],
    limits: { fileBytes: 3145728, voiceBytes: 3145728, voiceSeconds: 120 },
  };
  page.on('pageerror', error => errors.push(error.message));
  await context.addInitScript(value => localStorage.setItem('alumex_locale', value), locale);
  await page.route('http://localhost:3003/**', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.pathname === '/__qa_chat_monitor') return route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><html lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${styles}</head><body><div id="root"></div><script src="/__qa_chat_monitor.js"></script></body></html>` });
    if (url.pathname === '/__qa_chat_monitor.js') return route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: bundle });
    if (url.pathname === '/api/chat/admin') {
      if (request.method() === 'GET') return route.fulfill({ json: state });
      const body = request.postDataJSON() as Record<string, unknown>; mutations.push(body);
      if (body.action === 'contact') state.contacts = body.allowed ? [{ user_low: String(body.firstId), user_high: String(body.secondId) }] : [];
      if (body.action === 'monitor') state.monitors = body.allowed ? [...state.monitors, { user_id: String(body.userId) }] : state.monitors.filter(item => item.user_id !== body.userId);
      if (body.action === 'limits') state.limits = { fileBytes: Number(body.fileBytes), voiceBytes: Number(body.voiceBytes), voiceSeconds: Number(body.voiceSeconds) };
      return route.fulfill({ json: { ok: true } });
    }
    if (url.pathname === '/api/chat/monitor') {
      assert.equal(request.method(), 'GET'); monitoring.push(url);
      return route.fulfill({ json: { conversations: [conversation], hasMore: false } });
    }
    if (url.pathname === `/api/chat/monitor/${conversationId}`) {
      assert.equal(request.method(), 'GET'); monitoring.push(url);
      return route.fulfill({ json: {
        messages: [{ id: 'message-1', conversation_id: conversationId, seq: 1, sender_id: employeeOne,
          client_id: 'fixture-send-1', body: 'Saved employee conversation. <script>alert("unsafe")</script>', created_at: timestamp,
          attachments: [{ id: attachmentId, name: 'private-quotation.pdf', bytes: 2048, mime: 'application/pdf', kind: 'file', duration_ms: null }] }],
        hasMore: false,
      } });
    }
    if (url.pathname.startsWith('/api/') || request.method() !== 'GET') {
      unexpected.push(`${request.method()} ${url.pathname}`); return route.abort('blockedbyclient');
    }
    return route.continue();
  });
  await page.goto('/__qa_chat_monitor');
  return { errors, unexpected, monitoring, mutations, state };
}

for (const locale of ['en', 'ar'] as const) {
  test(`chat monitoring is read only, filtered, private, and responsive (${locale})`, async ({ page, context }) => {
    const fixture = await mount(page, context, locale);
    const ar = locale === 'ar';
    await expect(page.getByRole('heading', { name: ar ? 'إدارة محادثات الموظفين' : 'Employee chat administration', exact: true })).toBeVisible();
    await page.getByRole('button', { name: /Employee Alpha · Employee Beta/ }).click();
    await expect(page.getByText('Saved employee conversation.', { exact: false })).toBeVisible();
    await expect(page.locator('a[href*="monitor=1"]').first()).toHaveAttribute('href', `/api/chat/attachments/${attachmentId}?monitor=1`);
    await expect(page.getByRole('searchbox')).toHaveCount(1); // Search only; no composer.
    await expect(page.locator('textarea')).toHaveCount(0);
    await expect(page.locator('script').filter({ hasText: 'unsafe' })).toHaveCount(0);
    await page.getByLabel(ar ? 'اسم الموظف' : 'Employee name', { exact: true }).fill('Alpha');
    await page.getByLabel(ar ? 'من تاريخ' : 'From date', { exact: true }).fill('2026-12-01');
    await page.getByLabel(ar ? 'حتى تاريخ' : 'Through date', { exact: true }).fill('2026-12-10');
    await page.getByRole('button', { name: ar ? 'بحث' : 'Search', exact: true }).click();
    await expect.poll(() => fixture.monitoring.some(url => url.searchParams.get('q') === 'Alpha')).toBe(true);
    const filtered = fixture.monitoring.find(url => url.searchParams.get('q') === 'Alpha')!;
    const expectedDates = await page.evaluate(() => [new Date('2026-12-01T00:00:00').toISOString(), new Date('2026-12-11T00:00:00').toISOString()]);
    assert.equal(filtered.searchParams.get('from'), expectedDates[0]);
    assert.equal(filtered.searchParams.get('to'), expectedDates[1]);
    await expect(page.locator('html')).toHaveAttribute('dir', ar ? 'rtl' : 'ltr');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    assert.deepEqual(fixture.mutations, []); assert.deepEqual(fixture.unexpected, []); assert.deepEqual(fixture.errors, []);
  });

  test(`chat settings manage mutual contacts and explicit monitoring (${locale})`, async ({ page, context }) => {
    const fixture = await mount(page, context, locale), ar = locale === 'ar';
    await page.getByRole('button', { name: ar ? 'صلاحيات التواصل والإعدادات' : 'Contact permissions & settings', exact: true }).click();
    await expect(page.getByText(ar ? 'محادثة الدعم مع مسؤول النظام متاحة تلقائياً في الاتجاهين.' : 'Admin support chat is automatic in both directions.', { exact: false })).toBeVisible();
    for (const name of [ar ? 'الموظف الأول' : 'First employee', ar ? 'الموظف الثاني' : 'Second employee']) {
      await expect(page.getByRole('combobox', { name, exact: true }).getByRole('option', { name: /Selected Administrator/ })).toHaveCount(0);
    }
    await expect(page.getByRole('checkbox', { name: /Selected Administrator/ })).toBeChecked();
    await expect(page.getByRole('button', { name: ar ? 'إلغاء التواصل' : 'Revoke contact', exact: true })).toHaveCount(0);
    await page.getByRole('combobox', { name: ar ? 'الموظف الأول' : 'First employee', exact: true }).selectOption(employeeOne);
    await page.getByRole('combobox', { name: ar ? 'الموظف الثاني' : 'Second employee', exact: true }).selectOption(employeeTwo);
    await expect(page.getByRole('option', { name: /Company Owner/ })).toHaveCount(0);
    await page.getByRole('button', { name: ar ? 'السماح بالتواصل' : 'Allow contact', exact: true }).click();
    await expect(page.getByRole('button', { name: ar ? 'إلغاء التواصل' : 'Revoke contact', exact: true })).toBeVisible();
    assert.deepEqual(fixture.mutations[0], { action: 'contact', firstId: employeeOne, secondId: employeeTwo, allowed: true });
    await page.getByRole('button', { name: ar ? 'إلغاء التواصل' : 'Revoke contact', exact: true }).click();
    await expect.poll(() => fixture.state.contacts.length).toBe(0);
    const monitor = page.getByRole('checkbox', { name: /Employee Alpha/ });
    await monitor.check(); await expect(monitor).toBeChecked();
    assert.ok(fixture.mutations.some(body => body.action === 'monitor' && body.userId === employeeOne && body.allowed === true));
    const fileLimit = page.getByLabel(ar ? 'حد PDF / JPEG (KiB)' : 'PDF / JPEG limit (KiB)', { exact: true });
    await fileLimit.fill('2048');
    await page.getByRole('button', { name: ar ? 'حفظ الحدود' : 'Save limits', exact: true }).click();
    await expect.poll(() => fixture.state.limits.fileBytes).toBe(2097152);
    await expect(fileLimit).toHaveAttribute('max', '3584');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    assert.deepEqual(fixture.unexpected, []); assert.deepEqual(fixture.errors, []);
  });
}
