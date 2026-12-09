import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import type { ChatAttachment, ChatMessage } from "../../src/components/chat/types";

// Browser connector tools are unavailable. Render the actual chat components
// with isolated API fixtures; no employee sessions or messages are changed.
const output = resolve(`.next/cache/qa-employee-chat-${process.pid}`);
const headless = resolve(".next/cache/qa-client-name/chrome-headless-shell-mac-arm64/chrome-headless-shell");
test.use({ serviceWorkers: "block", video: "off", launchOptions: { executablePath: existsSync(headless) ? headless : undefined } });
const actorId = "11111111-1111-4111-8111-111111111111";
const peerId = "22222222-2222-4222-8222-222222222222";
const conversationId = "33333333-3333-4333-8333-333333333333";
let bundle = "", styles = "";

test.beforeAll(async ({ request }) => {
  test.setTimeout(60_000);
  mkdirSync(output, { recursive: true });
  writeFileSync(resolve(output, "entry.tsx"), `import React from 'react';import{createRoot}from'react-dom/client';import{I18nProvider}from'@/components/i18n/I18nProvider';import{EmployeeChat}from'@/components/chat/EmployeeChat';function App(){const[n,setN]=React.useState(0);return <I18nProvider><main><button onClick={()=>setN(n+1)}>Workspace action {n}</button></main><EmployeeChat/></I18nProvider>}createRoot(document.getElementById('root')!).render(<App/>);`);
  writeFileSync(resolve(output, "typescript-loader.cjs"), `const ts=require('typescript');module.exports=function(source){return ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;};`);
  writeFileSync(resolve(output, "navigation.ts"), `export function usePathname(){return window.location.pathname}`);
  writeFileSync(resolve(output, "supabase-config.ts"), `export function hasSupabaseConfig(){return true}`);
  writeFileSync(resolve(output, "supabase-client.ts"), `export function createClient(){const channel={on(){return channel},subscribe(callback){window.__chatRealtime=()=>callback('SUBSCRIBED');callback('SUBSCRIBED');return channel}};return{auth:{onAuthStateChange(callback){window.__chatAuth=callback;return{data:{listener:null,subscription:{unsubscribe(){}}}}}},channel(){return channel},removeChannel(){return Promise.resolve()}}}`);
  const require = createRequire(resolve("package.json")), { webpack } = require("next/dist/compiled/webpack/webpack");
  type Stats = { hasErrors(): boolean; toString(options: { all: boolean; errors: boolean }): string };
  await new Promise<void>((accept, reject) => webpack({ mode: "production", target: "web", context: process.cwd(), devtool: false,
    entry: resolve(output, "entry.tsx"), output: { path: output, filename: "employee-chat.js" },
    resolve: { extensions: [".tsx", ".ts", ".js", ".json"], alias: {
      "next/navigation$": resolve(output, "navigation.ts"),
      "@/lib/supabase/client$": resolve(output, "supabase-client.ts"),
      "@/lib/supabase/config$": resolve(output, "supabase-config.ts"), "@": resolve("src"),
    } },
    module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: [resolve(output, "typescript-loader.cjs")] }] },
    plugins: [new webpack.DefinePlugin({ "process.env": JSON.stringify({ NODE_ENV: "production" }) }), new webpack.optimize.LimitChunkCountPlugin({ maxChunks: 1 })],
    optimization: { minimize: false }, performance: { hints: false },
  }, (error: Error | null, stats: Stats) => error ? reject(error) : stats.hasErrors() ? reject(new Error(stats.toString({ all: false, errors: true }))) : accept()));
  bundle = readFileSync(resolve(output, "employee-chat.js"), "utf8");
  const login = await request.get("/login"); expect(login.status()).toBe(200);
  styles = [...(await login.text()).matchAll(/<link[^>]*rel="stylesheet"[^>]*>/g)].map(match => match[0]).join("");
});

async function mount(page: Page, locale: "en" | "ar", failFirst = false) {
  const messages: ChatMessage[] = Array.from({ length: 45 }, (_, index) => ({
    id: `message-${index + 1}`, conversation_id: conversationId, seq: index + 1, sender_id: peerId,
    body: index === 44 ? 'Saved history <script>alert("unsafe")</script>' : `Older message ${index + 1}`,
    created_at: "2026-12-10T09:00:00Z", client_id: `fixture-${index + 1}`, attachments: [],
  }));
  const posts: { clientId: string; body: string; attachmentIds: string[] }[] = [], reads: number[] = [], errors: string[] = [];
  const uploads: string[] = [];
  const completions: string[] = [];
  const pending = new Map<string, { attachment: ChatAttachment; uploaded: boolean }>();
  let completionFailures = 0;
  let readSeq = 0, allowed = true, currentActor = actorId;
  const attached: Record<string, ChatAttachment> = {};
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(value => localStorage.setItem("alumex_locale", value), locale);
  await page.route("**/*", async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin === "https://private-chat-storage.example.invalid") {
      const headers = { 'Access-Control-Allow-Origin': 'http://localhost:3003', 'Access-Control-Allow-Methods': 'PUT, OPTIONS', 'Access-Control-Allow-Headers': 'content-type,x-upsert,cache-control' };
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      const item = pending.get(url.pathname.slice(1));
      expect(request.method()).toBe('PUT'); expect(item).toBeTruthy();
      expect(request.headers()['content-type']).toBe('application/octet-stream');
      expect(request.headers()['x-upsert']).toBe('false');
      expect(request.headers().authorization).toBeUndefined(); expect(request.headers().cookie).toBeUndefined();
      expect(request.postDataBuffer()?.length ?? 0).toBe(item!.attachment.bytes);
      item!.uploaded = true; uploads.push(item!.attachment.name);
      return route.fulfill({ headers, json: { Key: url.pathname.slice(1) } });
    }
    if (url.origin !== "http://localhost:3003") return route.abort("blockedbyclient");
    if (url.pathname === "/__qa_employee_chat") return route.fulfill({ contentType: "text/html", body: `<!doctype html><html lang="${locale}" dir="${locale === "ar" ? "rtl" : "ltr"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${styles}</head><body><div id="root"></div><script src="/__qa_employee_chat.js"></script></body></html>` });
    if (url.pathname === "/__qa_employee_chat.js") return route.fulfill({ contentType: "text/javascript", body: bundle });
    if (url.pathname === "/api/chat") return route.fulfill({ json: { userId: currentActor, canMonitor: false, canManage: false, limits: { fileBytes: 5242880, voiceBytes: 5242880, voiceSeconds: 120 }, conversations: [{ id: conversationId, peer: { id: peerId, full_name: "Colleague Beta", role: "Indoor Sales" }, last_message_at: messages.at(-1)!.created_at, last_message_preview: messages.at(-1)!.body, unread_count: messages.filter(message => message.sender_id !== actorId && message.seq > readSeq).length, can_send: allowed, peer_read_seq: 0 }], unreadCount: messages.filter(message => message.sender_id !== actorId && message.seq > readSeq).length } });
    if (url.pathname === "/api/chat/contacts") return route.fulfill({ json: [{ id: peerId, full_name: "Colleague Beta", role: "Indoor Sales" }] });
    if (url.pathname === "/api/chat/conversations") return route.fulfill({ json: { id: conversationId } });
    if (url.pathname === `/api/chat/conversations/${conversationId}/messages`) {
      if (request.method() === "POST") {
        const body = request.postDataJSON(); posts.push(body);
        if (!allowed) return route.fulfill({ status: 403, json: { error: "Permission revoked", code: "forbidden" } });
        if (failFirst && posts.length === 1) return route.fulfill({ status: 503, json: { error: "Network failure", code: "unavailable" } });
        const existing = messages.find(message => message.client_id === body.clientId);
        if (existing) return route.fulfill({ json: existing });
        const message = { id: `message-${messages.length + 1}`, seq: messages.length + 1, conversation_id: conversationId, sender_id: actorId, body: body.body, client_id: body.clientId, attachments: body.attachmentIds.map((id: string) => attached[id]), created_at: "2026-12-10T10:00:00Z" };
        messages.push(message); return route.fulfill({ json: message });
      }
      const before = Number(url.searchParams.get("before") || Infinity);
      const eligible = messages.filter(message => message.seq < before);
      return route.fulfill({ json: { messages: eligible.slice(-40), hasMore: eligible.length > 40, peer_read_seq: 0, can_send: allowed } });
    }
    if (url.pathname === `/api/chat/conversations/${conversationId}/read`) { readSeq = Math.max(readSeq, request.postDataJSON().seq); reads.push(readSeq); return route.fulfill({ json: { ok: true } }); }
    if (url.pathname === `/api/chat/conversations/${conversationId}/attachments`) {
      const body = request.postDataJSON() as { name: string; bytes: number; mime: string; purpose: string };
      expect(request.headers()['content-type']).toBe('application/json');
      if (!allowed) return route.fulfill({ status: 403, json: { error: 'Permission revoked', code: 'forbidden' } });
      if (body.bytes > 5242880) return route.fulfill({ status: 413, json: { error: 'File too large', code: 'too_large' } });
      const voice = body.purpose === 'voice', image = /\.jpe?g$/i.test(body.name), pdf = /\.pdf$/i.test(body.name);
      const attachment: ChatAttachment = { id: `attachment-${pending.size + 1}`, name: body.name, mime: voice ? "audio/webm" : image ? "image/jpeg" : pdf ? "application/pdf" : "application/octet-stream", bytes: body.bytes, kind: voice ? "voice" : image ? "image" : "file", duration_ms: voice ? 1000 : null };
      pending.set(attachment.id, { attachment, uploaded: false });
      return route.fulfill({ json: { attachmentId: attachment.id, uploadUrl: `https://private-chat-storage.example.invalid/${attachment.id}?token=fixture-private-capability` } });
    }
    const complete = url.pathname.match(new RegExp(`^/api/chat/conversations/${conversationId}/attachments/([^/]+)/complete$`));
    if (complete) {
      const item = pending.get(complete[1]); expect(item?.uploaded).toBe(true); completions.push(complete[1]);
      if (completionFailures-- > 0) return route.fulfill({ status: 503, json: { error: 'Retry completion', code: 'unavailable' } });
      attached[item!.attachment.id] = item!.attachment;
      return route.fulfill({ json: item!.attachment });
    }
    if (url.pathname.startsWith("/api/chat/attachments/")) return route.fulfill({ contentType: "image/jpeg", body: Buffer.from("/9j/2Q==", "base64") });
    if (url.pathname.startsWith("/api/") || request.method() !== "GET") { errors.push(`Unexpected request ${request.method()} ${url.pathname}`); return route.abort("blockedbyclient"); }
    return route.continue();
  });
  await page.goto("/__qa_employee_chat");
  await expect(page.getByRole("button", { name: /45.*(unread messages|رسائل غير مقروءة)/ })).toBeVisible();
  const text = locale === "ar" ? { title: "محادثات الموظفين", close: "إغلاق المحادثة", message: "الرسالة", send: "إرسال", older: "تحميل الرسائل الأقدم", record: "تسجيل رسالة صوتية", retry: "إعادة المحاولة", refresh: "تحديث المحادثات" } : { title: "Employee chat", close: "Close chat", message: "Message", send: "Send", older: "Load older messages", record: "Record voice note", retry: "Retry", refresh: "Refresh chat" };
  const open = async () => {
    await page.getByRole("button", { name: new RegExp(`^${text.title},`) }).click();
    if (await page.getByRole("button", { name: /Colleague Beta/ }).isVisible()) await page.getByRole("button", { name: /Colleague Beta/ }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
  };
  return { text, open, messages, posts, reads, errors, uploads, completions, failCompletionOnce: () => { completionFailures = 1; }, switchActor: () => { currentActor = peerId; readSeq = 0; }, revoke: () => { allowed = false; } };
}

for (const locale of ["en", "ar"] as const) {
  test(`employee history, progressive loading, receipts, files and reopening (${locale})`, async ({ page }, testInfo) => {
    const state = await mount(page, locale); await state.open();
    await expect(page.locator("[data-chat-scroll]").getByText('Saved history <script>alert("unsafe")</script>', { exact: true })).toBeVisible();
    await expect.poll(() => Math.max(...state.reads)).toBe(45);
    await page.getByRole("button", { name: state.text.older }).click();
    await expect(page.locator("[data-chat-scroll]").getByText("Older message 1", { exact: true })).toBeVisible();
    await page.getByLabel(state.text.message, { exact: true }).fill("Quotation follow-up saved");
    await page.getByRole("button", { name: state.text.send, exact: true }).click();
    await expect(page.locator("[data-chat-scroll]").getByText("Quotation follow-up saved", { exact: true })).toBeVisible();
    await page.locator('input[type="file"]').setInputFiles({ name: "quotation.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7 fixture") });
    await expect(page.getByText("quotation.pdf · 1 KB", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: state.text.send, exact: true }).click();
    await expect(page.locator('a[download][href*="attachment-1"]')).toBeVisible();
    expect(state.uploads).toHaveLength(1);
    await page.getByRole("button", { name: state.text.close, exact: true }).click();
    state.messages.push({ ...state.messages[0], id: "incoming-new", seq: 48, body: "Incoming while closed", client_id: "incoming-new" });
    await page.waitForTimeout(200);
    expect(Math.max(...state.reads)).toBeLessThanOrEqual(47);
    await state.open(); await expect(page.locator("[data-chat-scroll]").getByText("Incoming while closed", { exact: true })).toBeVisible();
    await expect.poll(() => Math.max(...state.reads)).toBe(48);
    if (testInfo.project.name === "desktop-chromium") {
      await page.getByRole("button", { name: "Workspace action 0" }).click();
      await expect(page.getByRole("button", { name: "Workspace action 1" })).toBeVisible();
    }
    await page.reload(); await state.open();
    await expect(page.locator("[data-chat-scroll]").getByText("Quotation follow-up saved", { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const panel = await page.getByRole("dialog").boundingBox();
    expect(panel!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    const rail = page.locator('[data-chat-conversations]'), thread = page.locator('[data-chat-thread]');
    if (page.viewportSize()!.width >= 768) {
      await expect(rail).toBeVisible(); await expect(thread).toBeVisible();
      const railBox = (await rail.boundingBox())!, threadBox = (await thread.boundingBox())!;
      expect(Math.abs(railBox.y - threadBox.y)).toBeLessThan(2);
      expect(railBox.x + railBox.width <= threadBox.x + 1 || threadBox.x + threadBox.width <= railBox.x + 1).toBe(true);
      expect(threadBox.width).toBeGreaterThan(railBox.width);
    } else {
      await expect(rail).toBeHidden();
      await page.getByRole('button', { name: locale === 'ar' ? 'المحادثات' : 'Conversations', exact: true }).click();
      await expect(rail).toBeVisible(); await expect(thread).toBeHidden();
      await page.getByRole('button', { name: /Colleague Beta/ }).click();
    }
    expect(state.errors).toEqual([]);
    await page.screenshot({ path: resolve(".next/cache/employee-chat-qa", `${testInfo.project.name}-${locale}.png`) });
  });

  test(`failed sends retry with the same id; revoked permission disables messaging (${locale})`, async ({ page }) => {
    const state = await mount(page, locale, true); await state.open();
    await page.getByLabel(state.text.message, { exact: true }).fill("Retry exactly once");
    await page.getByRole("button", { name: state.text.send, exact: true }).click();
    await page.getByRole("button", { name: state.text.retry, exact: true }).click();
    await expect(page.locator("[data-chat-scroll]").getByText("Retry exactly once", { exact: true })).toBeVisible();
    expect(state.posts).toHaveLength(2); expect(state.posts[0].clientId).toBe(state.posts[1].clientId);
    expect(state.messages.filter(message => message.body === "Retry exactly once")).toHaveLength(1);
    state.revoke(); await page.getByRole("button", { name: state.text.refresh }).click();
    await expect(page.getByLabel(state.text.message, { exact: true })).toBeDisabled();
    await expect(page.getByRole("button", { name: state.text.record, exact: true })).toBeDisabled();
    expect(state.errors).toEqual([]);
  });
}

test("microphone permission is requested on recording and denial leaves text available", async ({ page }) => {
  await page.addInitScript(() => {
    let requests = 0;
    Object.defineProperty(window, "__microphoneRequests", { get: () => requests });
    Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia: async () => { requests++; throw new DOMException("Denied", "NotAllowedError"); } } });
  });
  const state = await mount(page, "en"); await state.open();
  expect(await page.evaluate(() => (window as unknown as { __microphoneRequests: number }).__microphoneRequests)).toBe(0);
  await page.getByRole("button", { name: state.text.record, exact: true }).click();
  await expect(page.getByText("Microphone access was denied or unavailable.", { exact: false })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __microphoneRequests: number }).__microphoneRequests)).toBe(1);
  await expect(page.getByLabel("Message", { exact: true })).toBeEnabled();
  expect(state.errors).toEqual([]);
});

test("voice recording previews, sends, cancels, and releases microphone on panel close", async ({ page }) => {
  await page.addInitScript(() => {
    let requests = 0, stopped = 0;
    Object.defineProperty(window, "__voiceLifecycle", { get: () => ({ requests, stopped }) });
    Object.defineProperty(navigator, "mediaDevices", { value: {
      getUserMedia: async () => { requests++; return { getTracks: () => [{ stop: () => { stopped++; } }] }; },
    } });
    class Recorder {
      static isTypeSupported() { return true; }
      state = "inactive";
      ondataavailable: ((event: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      start() { this.state = "recording"; }
      stop() {
        this.state = "inactive";
        this.ondataavailable?.({ data: new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3])], { type: "audio/webm" }) });
        this.onstop?.();
      }
    }
    Object.defineProperty(window, "MediaRecorder", { value: Recorder });
  });
  const state = await mount(page, "en"); await state.open();
  const lifecycle = () => page.evaluate(() => (window as unknown as { __voiceLifecycle: { requests: number; stopped: number } }).__voiceLifecycle);
  expect(await lifecycle()).toEqual({ requests: 0, stopped: 0 });
  await page.getByRole("button", { name: "Record voice note", exact: true }).click();
  await page.getByRole("button", { name: "Stop recording", exact: true }).click();
  await expect(page.getByLabel("Voice note preview", { exact: true })).toBeVisible();
  expect(await lifecycle()).toEqual({ requests: 1, stopped: 1 });
  expect(state.uploads).toHaveLength(0);
  await page.locator("[data-chat-voice-recorder]").getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByLabel("Voice note", { exact: true })).toBeVisible();
  expect(state.uploads).toHaveLength(1);
  await page.getByRole("button", { name: "Record voice note", exact: true }).click();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(await lifecycle()).toEqual({ requests: 2, stopped: 2 });
  await page.getByRole("button", { name: "Record voice note", exact: true }).click();
  await page.getByRole("button", { name: "Close chat", exact: true }).click();
  expect(await lifecycle()).toEqual({ requests: 3, stopped: 3 });
  expect(state.errors).toEqual([]);
});

test("reconnection recovers every message when incoming burst exceeds one page", async ({ page }) => {
  const state = await mount(page, "en"); await state.open();
  await expect.poll(() => Math.max(...state.reads)).toBe(45);
  for (let seq = 46; seq <= 105; seq++) state.messages.push({ ...state.messages[0], id: `incoming-${seq}`, seq, body: `Incoming burst ${seq}`, client_id: `incoming-${seq}` });
  await page.evaluate(() => (window as unknown as { __chatRealtime: () => void }).__chatRealtime());
  await expect(page.locator("[data-chat-scroll]").getByText("Incoming burst 46", { exact: true })).toHaveCount(1);
  await expect(page.locator("[data-chat-scroll]").getByText("Incoming burst 105", { exact: true })).toBeVisible();
  await expect.poll(() => Math.max(...state.reads)).toBe(105);
  expect(state.errors).toEqual([]);
});

test("permitted colleague search reopens existing chat and JPEG displays privately", async ({ page }) => {
  const state = await mount(page, "en");
  await page.getByRole("button", { name: /^Employee chat,/ }).click();
  await page.getByRole("button", { name: "New conversation", exact: true }).click();
  await page.getByLabel("Search permitted colleagues", { exact: true }).fill("Beta");
  await page.getByRole("button", { name: /Colleague Beta/ }).click();
  await expect(page.locator("[data-chat-scroll]").getByText('Saved history <script>alert("unsafe")</script>', { exact: true })).toBeVisible();
  await page.locator('input[type="file"]').setInputFiles({ name: "site-photo.jpg", mimeType: "image/jpeg", buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]) });
  await expect(page.getByText("site-photo.jpg · 1 KB", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByRole("img", { name: "site-photo.jpg" })).toHaveAttribute("src", "/api/chat/attachments/attachment-1");
  expect(state.errors).toEqual([]);
});


test("switching accounts clears cached history and local read cursors", async ({ page }) => {
  const state = await mount(page, "en"); await state.open();
  await expect.poll(() => Math.max(...state.reads)).toBe(45);
  const previousReads = state.reads.length;
  state.switchActor();
  await page.evaluate(id => {
    const auth = (window as unknown as { __chatAuth: (event: string, session: unknown) => void }).__chatAuth;
    auth("SIGNED_OUT", null); auth("SIGNED_IN", { user: { id } });
  }, peerId);
  await state.open();
  await expect.poll(() => state.reads.length).toBeGreaterThan(previousReads);
  expect(state.errors).toEqual([]);
});

test("general files use private direct uploads and accept the full five MB boundary", async ({ page }) => {
  const state = await mount(page, "en"); await state.open();
  await expect(page.locator('input[type="file"]')).not.toHaveAttribute('accept', /.+/);
  for (const file of [
    { name: 'site-drawings.zip', mimeType: 'application/zip', buffer: Buffer.alloc(5 * 1024 * 1024, 80) },
    { name: 'pricing.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from('Synthetic spreadsheet fixture') },
    { name: 'notes.custom', mimeType: '', buffer: Buffer.from('Unknown file extension fixture') },
  ]) {
    await page.locator('input[type="file"]').setInputFiles(file);
    await expect(page.getByText(file.name === 'site-drawings.zip' ? 'site-drawings.zip · 5.0 MB' : `${file.name} · 1 KB`, { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.locator('[data-chat-scroll]').getByText(file.name, { exact: true })).toBeVisible();
  }
  expect(state.uploads).toEqual(['site-drawings.zip', 'pricing.xlsx', 'notes.custom']);
  expect(state.completions).toHaveLength(3); expect(state.errors).toEqual([]);
});

test("oversized files are rejected without uploading or losing a text draft", async ({ page }) => {
  const state = await mount(page, "en"); await state.open();
  await page.getByLabel('Message', { exact: true }).fill('Keep my text while I choose another file');
  await page.locator('input[type="file"]').setInputFiles({ name: 'too-large.zip', mimeType: 'application/zip', buffer: Buffer.alloc(5 * 1024 * 1024 + 1) });
  await expect(page.getByRole('alert')).toContainText('size limit');
  await expect(page.getByLabel('Message', { exact: true })).toHaveValue('Keep my text while I choose another file');
  expect(state.uploads).toHaveLength(0); expect(state.completions).toHaveLength(0);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.locator('[data-chat-scroll]').getByText('Keep my text while I choose another file', { exact: true })).toBeVisible();
  expect(state.errors).toEqual([]);
});

test("completion retries the same upload and unsafe formats stay downloadable file cards", async ({ page }) => {
  const state = await mount(page, "en"); await state.open(); state.failCompletionOnce();
  await page.locator('input[type="file"]').setInputFiles({ name: '<img src=x onerror=alert(1)>.html', mimeType: 'text/html', buffer: Buffer.from('<script>alert(1)</script>') });
  await expect(page.getByText('<img src=x onerror=alert(1)>.html · 1 KB', { exact: true })).toBeVisible();
  expect(state.uploads).toHaveLength(1); expect(state.completions).toEqual(['attachment-1', 'attachment-1']);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const history = page.locator('[data-chat-scroll]');
  await expect(history.getByText('<img src=x onerror=alert(1)>.html', { exact: true })).toBeVisible();
  await expect(history.locator('img,iframe,object,embed,script')).toHaveCount(0);
  await expect(history.locator('a[download]')).toHaveAttribute('href', '/api/chat/attachments/attachment-1?download=1');
  expect(state.messages.at(-1)?.attachments).toHaveLength(1); expect(state.errors).toEqual([]);
});
