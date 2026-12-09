import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as pdfLib from 'pdf-lib';
import { typeScriptModules } from './helpers/load-typescript-module.mjs';

const actor = '11111111-1111-4111-8111-111111111111';
const conversation = '22222222-2222-4222-8222-222222222222';
const attachment = '33333333-3333-4333-8333-333333333333';
const context = id => ({ params: Promise.resolve({ id }) });
const headers = { 'Content-Type': 'application/json', Origin: 'http://localhost:3003' };
function setup({ signedIn = true, rpc, storage, service = true } = {}) {
  const calls = [];
  const client = { auth: { getUser: async () => ({ data: { user: signedIn ? { id: actor } : null }, error: null }) }, rpc: async (name, params) => {
    calls.push({ name, params }); return rpc ? rpc(name, params) : { data: {}, error: null };
  } };
  const load = typeScriptModules({
    'server-only': {}, 'pdf-lib': pdfLib,
    'next/server': { NextResponse: { json: (body, init) => new Response(JSON.stringify(body), { ...init, headers: { 'Content-Type': 'application/json', ...init?.headers } }) } },
    '@/lib/supabase/server': { createClient: async () => client },
    '@/lib/supabase/admin': { createAdminClient: () => ({ ...client, storage: { from: () => storage } }) },
    '@/lib/supabase/config': { hasSupabaseConfig: () => true, hasSupabaseServiceRoleKey: () => service,
      getSupabaseConfig: () => ({ supabaseUrl: 'https://uxbwmufyllwabqtjpain.supabase.co', supabaseKey: 'fixture' }) },
  });
  return { load, calls };
}

test('chat APIs require the existing authenticated identity before database access', async () => {
  const { load, calls } = setup({ signedIn: false });
  const response = await load('app/api/chat/route').GET();
  assert.equal(response.status, 401); assert.equal(calls.length, 0);
});

test('contact creation ignores client sender IDs and relies on authorized session RPC', async () => {
  const { load, calls } = setup({ rpc: async () => ({ data: { id: conversation }, error: null }) });
  const response = await load('app/api/chat/conversations/route').POST(new Request('http://localhost:3003/api/chat/conversations', { method: 'POST', headers, body: JSON.stringify({ contactId: actor, senderId: 'forged' }) }));
  assert.equal(response.status, 200); assert.deepEqual(calls, [{ name: 'chat_start', params: { p_contact: actor } }]);
});

test('owner/other-conversation denials, quotas and unknown database errors remain private', async () => {
  for (const [code, message, expected] of [['42501', 'secret conversation detail', 403], ['P0001', 'CHAT_RATE_LIMIT', 429], ['42883', 'missing private schema detail', 503]]) {
    const { load } = setup({ rpc: async () => ({ error: { code, message } }) });
    const response = await load('app/api/chat/conversations/[id]/messages/route').GET(new Request('http://localhost:3003/api/chat/messages'), context(conversation));
    assert.equal(response.status, expected); assert.doesNotMatch(await response.text(), /secret|schema detail/);
  }
});

test('cross-origin sends and invalid cursors, IDs or message data never reach database', async () => {
  const { load, calls } = setup();
  const route = load('app/api/chat/conversations/[id]/messages/route');
  const cross = await route.POST(new Request('http://localhost:3003/api/chat/messages', { method: 'POST', headers: { ...headers, Origin: 'https://outside.invalid' }, body: '{}' }), context(conversation));
  assert.equal(cross.status, 403);
  assert.equal((await route.GET(new Request('http://localhost:3003/api/chat/messages?before=bad'), context(conversation))).status, 400);
  assert.equal((await route.GET(new Request('http://localhost:3003/api/chat/messages'), context('bad'))).status, 400);
  assert.equal((await route.POST(new Request('http://localhost:3003/api/chat/messages', { method: 'POST', headers, body: JSON.stringify({ body: 'x'.repeat(4001), attachmentIds: [] }) }), context(conversation))).status, 400);
  assert.equal(calls.length, 0);
});

test('upload authorization and durable attempt budget run before multipart parsing', async () => {
  const { load, calls } = setup({ rpc: async () => ({ error: { code: '42501' } }) });
  const response = await load('app/api/chat/conversations/[id]/attachments/route').POST(new Request('http://localhost:3003/api/chat/upload', { method: 'POST', body: 'unparsed invalid bytes', headers: { Origin: 'http://localhost:3003' } }), context(conversation));
  assert.equal(response.status, 403); assert.deepEqual(calls.map(x => x.name), ['chat_begin_upload']);
});

test('JPEG upload validates bytes, reserves an owned object and finalizes only after private storage succeeds', async () => {
  const fixtures = JSON.parse(fs.readFileSync(new URL('./fixtures/employee-chat-media.json', import.meta.url), 'utf8'));
  let uploaded = false;
  const { load, calls } = setup({ rpc: async name => {
    if (name === 'chat_begin_upload') return { data: { limits: { fileBytes: 3145728, voiceBytes: 3145728, voiceSeconds: 120 } } };
    if (name === 'chat_reserve_attachment') return { data: { id: attachment, object_path: `${conversation}/${attachment}` } };
    if (name === 'chat_finalize_attachment') { assert.equal(uploaded, true); return { data: { id: attachment, mime: 'image/jpeg', kind: 'image' } }; }
    throw new Error('Unexpected RPC');
  }, storage: { upload: async (path, bytes, options) => { assert.equal(path, `${conversation}/${attachment}`); assert.ok(bytes.length > 0); assert.equal(options.upsert, false); uploaded = true; return { error: null }; } } });
  const data = new FormData(); data.append('file', new File([Buffer.from(fixtures.jpeg, 'base64')], '../../image.jpg', { type: 'image/jpeg' }));
  const response = await load('app/api/chat/conversations/[id]/attachments/route').POST(new Request('http://localhost:3003/api/chat/upload', { method: 'POST', body: data, headers: { Origin: 'http://localhost:3003' } }), context(conversation));
  assert.equal(response.status, 200); assert.equal(calls.find(x => x.name === 'chat_finalize_attachment').params.p_actor, actor);
});

test('private attachment playback receives a short signed redirect after audited authorization', async () => {
  const { load, calls } = setup({ rpc: async () => ({ data: { object_path: 'private-object', mime: 'audio/webm', kind: 'voice', name: 'voice.webm', bytes: 6 } }), storage: { createSignedUrl: async (path, seconds, options) => {
    assert.equal(path, 'private-object'); assert.equal(seconds, 60); assert.equal(options, undefined);
    return { data: { signedUrl: 'https://uxbwmufyllwabqtjpain.supabase.co/storage/v1/object/sign/employee-chat/private-object?token=fixture' } };
  } } });
  const response = await load('app/api/chat/attachments/[id]/route').GET(new Request(`http://localhost:3003/api/chat/attachments/${attachment}?monitor=1`, { headers: { Range: 'bytes=1-3' } }), context(attachment));
  assert.equal(response.status, 307); assert.equal(await response.text(), '');
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(new URL(response.headers.get('Location')).hostname, 'uxbwmufyllwabqtjpain.supabase.co');
  assert.equal(calls[0].params.p_monitor, true);
});

test('bounded request reads enforce actual chunked bytes and release stream locks', async () => {
  const { load } = setup(); const { boundedBody, ChatError } = load('lib/chat/server');
  const body = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(20)); controller.close(); } });
  await assert.rejects(boundedBody(new Request('http://localhost:3003/test', { method: 'POST', body, duplex: 'half' }), 10), error => error instanceof ChatError && error.status === 413);
});

test('failed private uploads claim their orphan before storage removal and never finalize a message file', async () => {
  const fixtures = JSON.parse(fs.readFileSync(new URL('./fixtures/employee-chat-media.json', import.meta.url), 'utf8'));
  const actions = [];
  const { load } = setup({ rpc: async name => {
    actions.push(name);
    if (name === 'chat_begin_upload') return { data: { limits: { fileBytes: 3145728, voiceBytes: 3145728, voiceSeconds: 120 } } };
    if (name === 'chat_reserve_attachment' || name === 'chat_abandon_attachment') return { data: { id: attachment, object_path: 'owned-orphan' } };
    if (name === 'chat_finish_cleanup') return { data: { ok: true } };
    throw new Error('Unexpected finalization');
  }, storage: {
    upload: async () => { actions.push('upload'); return { error: { message: 'storage failed' } }; },
    remove: async paths => { assert.deepEqual(paths, ['owned-orphan']); actions.push('remove'); return { error: null }; },
  } });
  const data = new FormData(); data.append('file', new File([Buffer.from(fixtures.jpeg, 'base64')], 'image.jpg', { type: 'image/jpeg' }));
  const response = await load('app/api/chat/conversations/[id]/attachments/route').POST(new Request('http://localhost:3003/api/chat/upload', { method: 'POST', body: data, headers: { Origin: 'http://localhost:3003' } }), context(conversation));
  assert.equal(response.status, 503);
  assert.deepEqual(actions, ['chat_begin_upload', 'chat_reserve_attachment', 'upload', 'chat_abandon_attachment', 'remove', 'chat_finish_cleanup']);
});
