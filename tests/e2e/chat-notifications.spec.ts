import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { ChatMessage } from '../../src/components/chat/types';

// Browser connector tools are unavailable. Render the real employee chat with
// isolated API/realtime/audio fixtures; no employee accounts or data are used.
const output = resolve(`.next/cache/qa-chat-notifications-${process.pid}`);
const headless = resolve('.next/cache/qa-client-name/chrome-headless-shell-mac-arm64/chrome-headless-shell');
test.use({ serviceWorkers: 'block', video: 'off', launchOptions: { executablePath: existsSync(headless) ? headless : undefined } });
const actorId = '11111111-1111-4111-8111-111111111111', peerId = '22222222-2222-4222-8222-222222222222';
const conversationId = '33333333-3333-4333-8333-333333333333';
let bundle = '', styles = '';
type BrowserFixture = {
  __chatAudioStats: { contexts: number; chimes: number; closed: number };
  __chatEvent: (event: unknown, table?: string) => void;
  __chatReconnect: (state: string) => void;
  __chatOldEvent: (event: unknown) => void;
  __chatOldReconnect: (state: string) => void;
  __chatAuth: (event: string, session: unknown) => void;
};

test.beforeAll(async ({ request }) => {
  test.setTimeout(60_000); mkdirSync(output, { recursive: true });
  writeFileSync(resolve(output, 'entry.tsx'), `import React from'react';import{createRoot}from'react-dom/client';import{I18nProvider}from'@/components/i18n/I18nProvider';import{EmployeeChat}from'@/components/chat/EmployeeChat';createRoot(document.getElementById('root')!).render(<I18nProvider><main><button>Workspace action</button></main><EmployeeChat/></I18nProvider>);`);
  writeFileSync(resolve(output, 'typescript-loader.cjs'), `const ts=require('typescript');module.exports=function(source){return ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;};`);
  writeFileSync(resolve(output, 'navigation.ts'), `export function usePathname(){return window.location.pathname}`);
  writeFileSync(resolve(output, 'supabase-config.ts'), `export function hasSupabaseConfig(){return true}`);
  writeFileSync(resolve(output, 'supabase-client.ts'), `export function createClient(){return{auth:{onAuthStateChange(callback){window.__chatAuth=callback;return{data:{subscription:{unsubscribe(){}}}}}},channel(){const handlers=[];const channel={on(type,filter,callback){handlers.push({table:filter.table,callback});return channel},subscribe(callback){const emit=(event,table='chat_messages')=>handlers.filter(h=>h.table===table).forEach(h=>h.callback(event));window.__chatOldEvent=window.__chatEvent;window.__chatOldReconnect=window.__chatReconnect;window.__chatEvent=emit;window.__chatReconnect=callback;callback('SUBSCRIBED');return channel}};return channel},removeChannel(){return Promise.resolve()}}}`);
  const require = createRequire(resolve('package.json')), { webpack } = require('next/dist/compiled/webpack/webpack');
  type Stats = { hasErrors(): boolean; toString(options: { all: boolean; errors: boolean }): string };
  await new Promise<void>((accept, reject) => webpack({ mode: 'production', target: 'web', context: process.cwd(), devtool: false,
    entry: resolve(output, 'entry.tsx'), output: { path: output, filename: 'chat-notifications.js' },
    resolve: { extensions: ['.tsx', '.ts', '.js', '.json'], alias: { 'next/navigation$': resolve(output, 'navigation.ts'), '@/lib/supabase/client$': resolve(output, 'supabase-client.ts'), '@/lib/supabase/config$': resolve(output, 'supabase-config.ts'), '@': resolve('src') } },
    module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: [resolve(output, 'typescript-loader.cjs')] }] },
    plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'production' }) }), new webpack.optimize.LimitChunkCountPlugin({ maxChunks: 1 })],
    optimization: { minimize: false }, performance: { hints: false },
  }, (error: Error | null, stats: Stats) => error ? reject(error) : stats.hasErrors() ? reject(new Error(stats.toString({ all: false, errors: true }))) : accept()));
  bundle = readFileSync(resolve(output, 'chat-notifications.js'), 'utf8');
  const login = await request.get('/login'); expect(login.status()).toBe(200);
  styles = [...(await login.text()).matchAll(/<link[^>]*rel="stylesheet"[^>]*>/g)].map(match => match[0]).join('');
});

async function mount(page: Page, options: { locale?: 'en' | 'ar'; unread?: number; audio?: 'normal' | 'denied' | 'unsupported' } = {}) {
  const locale = options.locale ?? 'en', errors: string[] = [];
  let currentActor = actorId, unread = options.unread ?? 1, readSeq = 0, bootstraps = 0;
  let held = false, hold = false, release: (() => void) | undefined;
  const messages: ChatMessage[] = [{ id: 'message-1', conversation_id: conversationId, seq: 1, sender_id: peerId, body: 'Existing saved history', created_at: '2026-12-10T09:00:00Z', client_id: 'fixture-1', attachments: [] }];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(({ locale, audio }) => {
    localStorage.setItem('alumex_locale', locale);
    const stats = { contexts: 0, chimes: 0, closed: 0 };
    Object.defineProperty(window, '__chatAudioStats', { get: () => stats });
    class Audio {
      state = 'suspended'; currentTime = 0; destination = {};
      constructor() { stats.contexts++; }
      resume() { if (audio === 'denied') return Promise.reject(new DOMException('Blocked', 'NotAllowedError')); this.state = 'running'; return Promise.resolve(); }
      close() { this.state = 'closed'; stats.closed++; return Promise.resolve(); }
      createOscillator() { const oscillator = { frequency: { value: 0 }, type: '', onended: null as null | (() => void), connect() {}, disconnect() {}, start() { if (oscillator.frequency.value === 880) stats.chimes++; }, stop() { oscillator.onended?.(); } }; return oscillator; }
      createGain() { return { gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {}, disconnect() {} }; }
    }
    Object.defineProperty(window, 'AudioContext', { configurable: true, value: audio === 'unsupported' ? undefined : Audio });
    Object.defineProperty(window, 'webkitAudioContext', { configurable: true, value: undefined });
  }, { locale, audio: options.audio ?? 'normal' });
  await page.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== 'http://localhost:3003') return route.abort('blockedbyclient');
    if (url.pathname === '/__qa_chat_notifications') return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${styles}</head><body><div id="root"></div><script src="/__qa_chat_notifications.js"></script></body></html>` });
    if (url.pathname === '/__qa_chat_notifications.js') return route.fulfill({ contentType: 'text/javascript', body: bundle });
    if (url.pathname === '/api/chat') {
      bootstraps++;
      const incoming = messages.filter(message => message.sender_id !== currentActor).at(-1);
      const result = { userId: currentActor, canMonitor: false, canManage: false, limits: { fileBytes: 2097152, voiceBytes: 2097152, voiceSeconds: 120 }, conversations: [{ id: conversationId, peer: { id: currentActor === actorId ? peerId : actorId, full_name: 'Colleague Beta', role: 'Indoor Sales' }, last_message_at: messages.at(-1)!.created_at, last_message_preview: messages.at(-1)!.body, unread_count: unread, can_send: true, peer_read_seq: 0, last_incoming_id: incoming?.id ?? null, last_incoming_seq: incoming?.seq ?? 0 }], unreadCount: unread };
      if (hold) { hold = false; held = true; await new Promise<void>(resolve => { release = resolve; }); held = false; }
      return route.fulfill({ json: result });
    }
    if (url.pathname === `/api/chat/conversations/${conversationId}/messages`) return route.fulfill({ json: { messages, hasMore: false, peer_read_seq: 0, can_send: true } });
    if (url.pathname === `/api/chat/conversations/${conversationId}/read`) { readSeq = request.postDataJSON().seq; unread = 0; return route.fulfill({ json: { ok: true } }); }
    if (url.pathname.startsWith('/api/')) { errors.push(`Unexpected ${request.method()} ${url.pathname}`); return route.abort('blockedbyclient'); }
    return route.continue();
  });
  await page.goto('/__qa_chat_notifications');
  await expect(page.locator('[data-chat-unread-count]')).toBeVisible();
  await expect.poll(() => bootstraps).toBeGreaterThan(1);
  const add = (own = false) => {
    const seq = messages.length + 1, sender = own ? currentActor : currentActor === actorId ? peerId : actorId;
    const message = { ...messages[0], id: `message-${seq}`, client_id: `fixture-${seq}`, seq, sender_id: sender, body: `Incoming ${seq}` };
    messages.push(message); if (!own) unread++; return message;
  };
  const emit = (message: ChatMessage, eventType = 'INSERT') => page.evaluate(payload => (window as unknown as BrowserFixture).__chatEvent(payload), { eventType, new: message });
  const stats = () => page.evaluate(() => (window as unknown as BrowserFixture).__chatAudioStats);
  const focus = () => page.evaluate(() => window.dispatchEvent(new Event('focus')));
  return { errors, messages, add, emit, stats, focus, readSeq: () => readSeq, bootstraps: () => bootstraps,
    markRead: () => { unread = 0; }, holdNext: () => { hold = true; }, held: () => held, release: () => release?.(),
    switchActor: () => { currentActor = peerId; unread = 1; },
  };
}

for (const locale of ['en', 'ar'] as const) test(`red unread badge is above the launcher with a localized live count (${locale})`, async ({ page }) => {
  const state = await mount(page, { locale, unread: 123 });
  const badge = page.locator('[data-chat-unread-count]'); await expect(badge).toHaveText('99+');
  await expect(page.locator('[data-chat-unread-status]')).toContainText('123');
  const appearance = await badge.evaluate(element => {
    const style = getComputedStyle(element), box = element.getBoundingClientRect(), parent = element.parentElement!.getBoundingClientRect();
    const canvas = document.createElement('canvas'), context = canvas.getContext('2d')!;
    context.fillStyle = style.backgroundColor; context.fillRect(0, 0, 1, 1);
    return { background: [...context.getImageData(0, 0, 1, 1).data], color: style.color, radius: style.borderRadius, width: box.width, height: box.height, above: box.top < parent.top };
  });
  expect(appearance.background[0]).toBeGreaterThan(180); expect(appearance.background[1]).toBeLessThan(80); expect(appearance.background[2]).toBeLessThan(80);
  expect(appearance.color).toBe('rgb(255, 255, 255)');
  expect(appearance.width).toBeGreaterThanOrEqual(appearance.height); expect(appearance.above).toBe(true);
  expect(await state.stats()).toEqual({ contexts: 0, chimes: 0, closed: 0 });
  await page.getByRole('button', { name: 'Workspace action' }).click();
  expect(await state.stats()).toEqual({ contexts: 1, chimes: 0, closed: 0 });
  await expect(page.getByRole('dialog')).toHaveCount(0); expect(state.errors).toEqual([]);
});

test('incoming realtime and polling ring once; own messages, history and read updates stay silent', async ({ page }) => {
  const state = await mount(page); await page.getByRole('button', { name: 'Workspace action' }).click();
  await state.emit(state.messages[0]);
  const received = state.add(); await state.emit(received); await state.emit(received);
  await expect.poll(async () => (await state.stats()).chimes).toBe(1);
  await expect(page.locator('[data-chat-unread-count]')).toHaveText('2');
  await state.emit(state.add(true)); state.markRead();
  await page.evaluate(() => (window as unknown as BrowserFixture).__chatEvent({ eventType: 'UPDATE', new: {} }, 'chat_participants'));
  await expect(page.locator('[data-chat-unread-count]')).toHaveCount(0);
  expect((await state.stats()).chimes).toBe(1);
  state.add(); await state.focus();
  await expect.poll(async () => (await state.stats()).chimes).toBe(2);
  await state.focus(); await page.evaluate(() => (window as unknown as BrowserFixture).__chatReconnect('SUBSCRIBED'));
  await expect.poll(() => state.bootstraps()).toBeGreaterThan(5);
  expect((await state.stats()).chimes).toBe(2);
  expect(state.readSeq()).toBe(0); expect(state.errors).toEqual([]);
});

test('an inflight stale snapshot queues a refresh and hidden-tab incoming still rings without marking read', async ({ page }) => {
  const state = await mount(page); await page.getByRole('button', { name: 'Workspace action' }).click();
  state.holdNext(); await state.focus(); await expect.poll(state.held).toBe(true);
  const message = state.add(); await state.emit(message);
  await expect.poll(async () => (await state.stats()).chimes).toBe(1);
  state.release(); await expect(page.locator('[data-chat-unread-count]')).toHaveText('2');
  await page.evaluate(() => Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }));
  await state.emit(state.add());
  await expect(page.locator('[data-chat-unread-count]')).toHaveText('3');
  await expect.poll(async () => (await state.stats()).chimes).toBe(2);
  await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' }); document.dispatchEvent(new Event('visibilitychange')); });
  expect(state.readSeq()).toBe(0); expect(state.errors).toEqual([]);
});

test('account changes release audio and ignore late callbacks from the previous account', async ({ page }) => {
  const state = await mount(page); await page.getByRole('button', { name: 'Workspace action' }).click();
  await state.emit(state.add()); await expect.poll(async () => (await state.stats()).chimes).toBe(1);
  state.switchActor();
  await page.evaluate(id => { const fixture = window as unknown as BrowserFixture; fixture.__chatAuth('SIGNED_OUT', null); fixture.__chatAuth('SIGNED_IN', { user: { id } }); }, peerId);
  await expect.poll(async () => (await state.stats()).closed).toBe(1);
  await expect(page.locator('[data-chat-unread-count]')).toHaveText('1');
  await page.getByRole('button', { name: 'Workspace action' }).click();
  const current = state.add();
  await page.evaluate(message => { const fixture = window as unknown as BrowserFixture; fixture.__chatOldEvent?.({ eventType: 'INSERT', new: message }); fixture.__chatOldReconnect?.('CLOSED'); fixture.__chatOldReconnect?.('SUBSCRIBED'); }, current);
  expect((await state.stats()).chimes).toBe(1);
  await state.emit(current); await expect.poll(async () => (await state.stats()).chimes).toBe(2);
  expect((await state.stats()).contexts).toBe(2); expect(state.errors).toEqual([]);
});

test('messages received before a gesture update the badge without replaying tones after unlock or refresh', async ({ page }) => {
  const state = await mount(page); await state.emit(state.add());
  await expect(page.locator('[data-chat-unread-count]')).toHaveText('2');
  expect((await state.stats()).contexts).toBe(0);
  await page.getByRole('button', { name: 'Workspace action' }).click();
  await state.focus(); expect((await state.stats()).chimes).toBe(0);
  await page.reload(); await expect(page.locator('[data-chat-unread-count]')).toHaveText('2');
  await page.getByRole('button', { name: 'Workspace action' }).click();
  expect((await state.stats()).chimes).toBe(0);
  await state.emit(state.add()); await expect.poll(async () => (await state.stats()).chimes).toBe(1);
  expect(state.errors).toEqual([]);
});

test('two open tabs claim one tone for the same incoming message', async ({ page, context }) => {
  const first = await mount(page), otherPage = await context.newPage(), second = await mount(otherPage);
  await page.getByRole('button', { name: 'Workspace action' }).click();
  await otherPage.getByRole('button', { name: 'Workspace action' }).click();
  await Promise.all([first.emit(first.add()), second.emit(second.add())]);
  await expect.poll(async () => (await first.stats()).chimes + (await second.stats()).chimes).toBe(1);
  await expect(page.locator('[data-chat-unread-count]')).toHaveText('2');
  await expect(otherPage.locator('[data-chat-unread-count]')).toHaveText('2');
  expect(first.errors).toEqual([]); expect(second.errors).toEqual([]);
  await otherPage.close();
});

for (const audio of ['denied', 'unsupported'] as const) test(`unavailable audio (${audio}) preserves unread state and usable text chat`, async ({ page }) => {
  const state = await mount(page, { audio }); await page.getByRole('button', { name: 'Workspace action' }).click();
  await state.emit(state.add()); await expect(page.locator('[data-chat-unread-count]')).toHaveText('2');
  expect((await state.stats()).chimes).toBe(0);
  await page.getByRole('button', { name: /^Employee chat,/ }).click();
  await page.getByRole('button', { name: /Colleague Beta/ }).click();
  await expect(page.getByLabel('Message', { exact: true })).toBeEnabled();
  await expect(page.getByText('Existing saved history', { exact: true })).toBeVisible();
  expect(state.errors).toEqual([]);
});
