import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import type { ChatAttachment, ChatLimits, ChatMessage } from '../../src/components/chat/types';

// Browser connector tools are unavailable. Exercise the actual VoiceRecorder,
// native MediaRecorder and content validator with isolated chat/storage fixtures.
// Only getUserMedia's stream source is replaced, using a real Web Audio track.
const output = resolve(`.next/cache/qa-chat-native-voice-${process.pid}`);
const captures = resolve('artifacts/chat-voice-recorder-qa-20261210');
const headless = resolve('.next/cache/qa-client-name/chrome-headless-shell-mac-arm64/chrome-headless-shell');
test.use({ serviceWorkers: 'block', video: 'off', launchOptions: { executablePath: existsSync(headless) ? headless : undefined } });
const actorId = '11111111-1111-4111-8111-111111111111', peerId = '22222222-2222-4222-8222-222222222222';
const conversationId = '33333333-3333-4333-8333-333333333333';
const limits: ChatLimits = { fileBytes: 2097152, voiceBytes: 2097152, voiceSeconds: 120 };
type Verified = Omit<ChatAttachment, 'id' | 'bytes'>;
type Validator = (bytes: Uint8Array, name: string, mime: string, limits: ChatLimits, purpose: 'voice') => Promise<Verified>;
type NativeStats = { requests: number; stopped: number; chunks: number; timeslice: number };
let bundle = '', styles = '', validateChatFile: Validator;

test.beforeAll(async ({ request }) => {
  test.setTimeout(60_000); mkdirSync(output, { recursive: true }); mkdirSync(captures, { recursive: true });
  const helper: { typeScriptModules(): (name: string) => { validateChatFile: Validator } } = await import(pathToFileURL(resolve('tests/helpers/load-typescript-module.mjs')).href);
  validateChatFile = helper.typeScriptModules()('lib/chat/files').validateChatFile;
  writeFileSync(resolve(output, 'entry.tsx'), `import React from'react';import{createRoot}from'react-dom/client';import{I18nProvider}from'@/components/i18n/I18nProvider';import{EmployeeChat}from'@/components/chat/EmployeeChat';createRoot(document.getElementById('root')!).render(<I18nProvider><EmployeeChat/></I18nProvider>);`);
  writeFileSync(resolve(output, 'typescript-loader.cjs'), `const ts=require('typescript');module.exports=function(source){return ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;};`);
  writeFileSync(resolve(output, 'navigation.ts'), `export function usePathname(){return window.location.pathname}`);
  writeFileSync(resolve(output, 'supabase-config.ts'), `export function hasSupabaseConfig(){return true}`);
  writeFileSync(resolve(output, 'supabase-client.ts'), `export function createClient(){const channel={on(){return channel},subscribe(callback){callback('SUBSCRIBED');return channel}};return{auth:{onAuthStateChange(){return{data:{subscription:{unsubscribe(){}}}}}},channel(){return channel},removeChannel(){return Promise.resolve()}}}`);
  const require = createRequire(resolve('package.json')), { webpack } = require('next/dist/compiled/webpack/webpack');
  type Stats = { hasErrors(): boolean; toString(options: { all: boolean; errors: boolean }): string };
  await new Promise<void>((accept, reject) => webpack({ mode: 'production', target: 'web', context: process.cwd(), devtool: false,
    entry: resolve(output, 'entry.tsx'), output: { path: output, filename: 'chat-native-voice.js' },
    resolve: { extensions: ['.tsx', '.ts', '.js', '.json'], alias: { 'next/navigation$': resolve(output, 'navigation.ts'), '@/lib/supabase/client$': resolve(output, 'supabase-client.ts'), '@/lib/supabase/config$': resolve(output, 'supabase-config.ts'), '@': resolve('src') } },
    module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: [resolve(output, 'typescript-loader.cjs')] }] },
    plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'production' }) }), new webpack.optimize.LimitChunkCountPlugin({ maxChunks: 1 })],
    optimization: { minimize: false }, performance: { hints: false },
  }, (error: Error | null, stats: Stats) => error ? reject(error) : stats.hasErrors() ? reject(new Error(stats.toString({ all: false, errors: true }))) : accept()));
  bundle = readFileSync(resolve(output, 'chat-native-voice.js'), 'utf8');
  const login = await request.get('/login'); expect(login.status()).toBe(200);
  styles = [...(await login.text()).matchAll(/<link[^>]*rel="stylesheet"[^>]*>/g)].map(match => match[0]).join('');
});

async function mount(page: Page, locale: 'en' | 'ar', invalidFirst = false) {
  const uploads: { id: string; name: string; mime: string; bytes: number; body?: Buffer; attachment?: ChatAttachment }[] = [];
  const messages: ChatMessage[] = [{ id: 'saved-message', conversation_id: conversationId, seq: 1, sender_id: peerId, body: 'Saved thread', created_at: '2026-12-10T09:00:00Z', client_id: 'saved', attachments: [] }];
  const errors: string[] = [], phases: string[] = [];
  let rejected = false;
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(locale => {
    localStorage.setItem('alumex_locale', locale);
    const stats: NativeStats = { requests: 0, stopped: 0, chunks: 0, timeslice: 0 };
    Object.defineProperty(window, '__chatNativeVoice', { get: () => stats });
    const start = MediaRecorder.prototype.start;
    MediaRecorder.prototype.start = function(timeslice) {
      stats.timeslice = timeslice ?? 0; this.addEventListener('dataavailable', event => { if (event.data.size) stats.chunks++; });
      start.call(this, timeslice);
    };
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { configurable: true, value: async () => {
      stats.requests++;
      const audio = new AudioContext(), source = audio.createOscillator(), target = audio.createMediaStreamDestination();
      source.frequency.value = 440; source.connect(target); await audio.resume(); source.start();
      for (const track of target.stream.getTracks()) {
        const stop = track.stop.bind(track); let stopped = false;
        track.stop = () => { if (stopped) return; stopped = true; stats.stopped++; stop(); source.stop(); void audio.close(); };
      }
      return target.stream;
    } });
  }, locale);
  await page.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin === 'https://private-chat-storage.example.invalid') {
      const headers = { 'Access-Control-Allow-Origin': 'http://localhost:3003', 'Access-Control-Allow-Methods': 'PUT, OPTIONS', 'Access-Control-Allow-Headers': 'content-type,x-upsert' };
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      const item = uploads.find(item => `/${item.id}` === url.pathname)!;
      expect(request.method()).toBe('PUT'); expect(request.headers()['content-type']).toBe('application/octet-stream');
      expect(request.headers().authorization).toBeUndefined(); expect(request.headers().cookie).toBeUndefined();
      item.body = request.postDataBuffer()!; expect(item.body.length).toBe(item.bytes); phases.push(`put:${item.id}`);
      return route.fulfill({ headers, json: { Key: item.id } });
    }
    if (url.origin !== 'http://localhost:3003') return route.abort('blockedbyclient');
    if (url.pathname === '/__qa_chat_native_voice') return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${styles}</head><body><div id="root"></div><script src="/__qa_chat_native_voice.js"></script></body></html>` });
    if (url.pathname === '/__qa_chat_native_voice.js') return route.fulfill({ contentType: 'text/javascript', body: bundle });
    if (url.pathname === '/api/chat') return route.fulfill({ json: { userId: actorId, canMonitor: false, canManage: false, limits, conversations: [{ id: conversationId, peer: { id: peerId, full_name: 'Colleague Beta', role: 'Indoor Sales' }, last_message_at: messages.at(-1)!.created_at, last_message_preview: '', unread_count: 1, can_send: true, peer_read_seq: 0, last_incoming_id: 'saved-message', last_incoming_seq: 1 }], unreadCount: 1 } });
    if (url.pathname === `/api/chat/conversations/${conversationId}/messages`) {
      if (request.method() === 'POST') {
        const body = request.postDataJSON(); phases.push('send');
        const message: ChatMessage = { id: `message-${messages.length + 1}`, conversation_id: conversationId, seq: messages.length + 1, sender_id: actorId, body: body.body, client_id: body.clientId, created_at: '2026-12-10T10:00:00Z', attachments: body.attachmentIds.map((id: string) => uploads.find(item => item.id === id)!.attachment) };
        messages.push(message); return route.fulfill({ json: message });
      }
      return route.fulfill({ json: { messages, hasMore: false, peer_read_seq: 0, can_send: true } });
    }
    if (url.pathname === `/api/chat/conversations/${conversationId}/read`) return route.fulfill({ json: { ok: true } });
    if (url.pathname === `/api/chat/conversations/${conversationId}/attachments`) {
      const body = request.postDataJSON(); expect(body.purpose).toBe('voice'); expect(body.bytes).toBeLessThanOrEqual(2097152);
      const item = { id: `voice-${uploads.length + 1}`, name: body.name, mime: body.mime, bytes: body.bytes };
      uploads.push(item); phases.push(`prepare:${item.id}`);
      return route.fulfill({ json: { attachmentId: item.id, uploadUrl: `https://private-chat-storage.example.invalid/${item.id}?token=isolated-private-capability` } });
    }
    const complete = url.pathname.match(new RegExp(`^/api/chat/conversations/${conversationId}/attachments/([^/]+)/complete$`));
    if (complete) {
      const item = uploads.find(item => item.id === complete[1])!; expect(item.body).toBeDefined(); phases.push(`complete:${item.id}`);
      try {
        const verified = await validateChatFile(item.body!, item.name, item.mime, limits, 'voice');
        if (invalidFirst && !rejected) { rejected = true; throw new Error('Isolated verification rejection'); }
        item.attachment = { id: item.id, bytes: item.bytes, ...verified };
        return route.fulfill({ json: item.attachment });
      } catch { return route.fulfill({ status: 400, json: { code: 'invalid_file', error: 'The recording is invalid.' } }); }
    }
    const attachment = url.pathname.match(/^\/api\/chat\/attachments\/([^/]+)$/);
    if (attachment) {
      const item = uploads.find(item => item.id === attachment[1])!;
      return route.fulfill({ contentType: item.attachment!.mime, body: item.body! });
    }
    if (url.pathname.startsWith('/api/')) { errors.push(`Unexpected ${request.method()} ${url.pathname}`); return route.abort('blockedbyclient'); }
    return route.continue();
  });
  await page.goto('/__qa_chat_native_voice');
  await page.getByRole('button', { name: locale === 'ar' ? /^محادثات الموظفين,/ : /^Employee chat,/ }).click();
  await page.getByRole('button', { name: /Colleague Beta/ }).click();
  const recorder = page.locator('[data-chat-voice-recorder]');
  const stats = () => page.evaluate(() => (window as unknown as { __chatNativeVoice: NativeStats }).__chatNativeVoice);
  const record = async (seconds: number) => {
    await page.getByRole('button', { name: locale === 'ar' ? 'تسجيل رسالة صوتية' : 'Record voice note', exact: true }).click();
    await expect(recorder.getByRole('status')).toContainText(`0:${String(seconds).padStart(2, '0')}`, { timeout: (seconds + 4) * 1000 });
    await recorder.getByRole('button', { name: locale === 'ar' ? 'إيقاف التسجيل' : 'Stop recording', exact: true }).click();
    await expect(recorder.getByLabel(locale === 'ar' ? 'معاينة الرسالة الصوتية' : 'Voice note preview', { exact: true })).toBeVisible();
  };
  const send = () => recorder.getByRole('button', { name: locale === 'ar' ? 'إرسال' : 'Send', exact: true }).click();
  return { uploads, messages, errors, phases, stats, record, send, recorder };
}

for (const locale of ['en', 'ar'] as const) {
  test(`native five-second voice note validates, uploads privately, sends and plays (${locale})`, async ({ page }, testInfo) => {
    const state = await mount(page, locale); await state.record(5);
    const stats = await state.stats(); expect(stats.requests).toBe(1); expect(stats.stopped).toBe(1); expect(stats.timeslice).toBe(250); expect(stats.chunks).toBeGreaterThan(10);
    await state.send();
    const audio = page.getByLabel(locale === 'ar' ? 'رسالة صوتية' : 'Voice note', { exact: true });
    await expect(audio).toBeVisible();
    expect(state.phases).toEqual(['prepare:voice-1', 'put:voice-1', 'complete:voice-1', 'send']);
    expect(state.uploads[0].attachment!.duration_ms).toBeGreaterThanOrEqual(4500);
    expect(state.uploads[0].attachment!.duration_ms).toBeLessThan(6500);
    writeFileSync(resolve(captures, `${testInfo.project.name}-${locale}-five-second.webm`), state.uploads[0].body!);
    await audio.evaluate(async element => { await (element as HTMLAudioElement).play(); });
    await expect.poll(() => audio.evaluate(element => (element as HTMLAudioElement).currentTime)).toBeGreaterThan(0);
    await expect(state.recorder.getByRole('alert')).toHaveCount(0); expect(state.errors).toEqual([]);
  });

  test(`verification failure keeps the native preview and successful retry clears its specific error (${locale})`, async ({ page }) => {
    const state = await mount(page, locale, true); await state.record(1); await state.send();
    const error = locale === 'ar' ? 'تعذر التحقق من التسجيل. تم الاحتفاظ بالمعاينة. حاول الإرسال مجدداً أو سجّل رسالة جديدة.' : 'This recording could not be verified. Your preview is saved. Try sending again or record a new note.';
    await expect(state.recorder.getByRole('alert')).toHaveText(error);
    await expect(state.recorder.getByLabel(locale === 'ar' ? 'معاينة الرسالة الصوتية' : 'Voice note preview', { exact: true })).toBeVisible();
    expect(state.messages).toHaveLength(1); expect((await state.stats()).requests).toBe(1);
    await state.send();
    await expect(page.getByLabel(locale === 'ar' ? 'رسالة صوتية' : 'Voice note', { exact: true })).toBeVisible();
    expect(state.uploads).toHaveLength(2); expect(state.uploads[0].body!.equals(state.uploads[1].body!)).toBe(true);
    expect(state.messages).toHaveLength(2); expect((await state.stats()).requests).toBe(1);
    await expect(state.recorder.getByRole('alert')).toHaveCount(0); expect(state.errors).toEqual([]);
  });
}
