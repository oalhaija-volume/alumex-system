import test from 'node:test';
import assert from 'node:assert/strict';
import { typeScriptModules } from './helpers/load-typescript-module.mjs';

const actor = '11111111-1111-4111-8111-111111111111', conversation = '22222222-2222-4222-8222-222222222222', attachment = '33333333-3333-4333-8333-333333333333';
const maximum = 2097152, limits = { fileBytes: maximum, voiceBytes: maximum, voiceSeconds: 120 };
const storageUrl = 'https://uxbwmufyllwabqtjpain.supabase.co';
const pending = { id: attachment, conversation_id: conversation, object_path: `${conversation}/${attachment}`, name: 'workbook.xlsx', bytes: maximum, status: 'uploading', kind: 'file', mime: 'application/octet-stream', duration_ms: null };
const context = { params: Promise.resolve({ id: conversation, attachmentId: attachment }) };
const request = body => new Request(`http://localhost:3003/api/chat/conversations/${conversation}/attachments`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3003' }, body: JSON.stringify(body) });

function harness({ record = pending, rpc, storage = {} } = {}) {
  const calls = [];
  const client = { auth: { getUser: async () => ({ data: { user: { id: actor } } }) }, rpc: async (name, args) => {
    calls.push({ name, args });
    if (rpc) return rpc(name, args);
    if (name === 'chat_begin_upload') return { data: { limits } };
    if (name === 'chat_upload_attachment') return { data: record };
    if (name === 'chat_reserve_attachment') return { data: { id: attachment, object_path: pending.object_path } };
    if (name === 'chat_finalize_uploaded_attachment') return { data: { id: attachment, name: args.p_name, bytes: args.p_bytes, kind: args.p_kind, mime: args.p_mime, duration_ms: args.p_duration_ms } };
    if (name === 'chat_abandon_attachment') return { data: { id: attachment, object_path: pending.object_path } };
    throw new Error('Unexpected RPC');
  } };
  const load = typeScriptModules({
    'server-only': {}, 'next/server': { NextResponse: { json: (value, init) => new Response(JSON.stringify(value), init) } },
    '@/lib/supabase/server': { createClient: async () => client },
    '@/lib/supabase/admin': { createAdminClient: () => ({ ...client, storage: { from: bucket => { assert.equal(bucket, 'employee-chat'); return storage; } } }) },
    '@/lib/supabase/config': { hasSupabaseConfig: () => true, hasSupabaseServiceRoleKey: () => true, getSupabaseConfig: () => ({ supabaseUrl: storageUrl, supabaseKey: 'fixture' }) },
  });
  return { load, calls };
}

test('2 MiB arbitrary files prepare an immutable private upload without passing file bytes through the function', async () => {
  const { load, calls } = harness({ storage: { createSignedUploadUrl: async (path, options) => {
    assert.equal(path, pending.object_path); assert.deepEqual(options, { upsert: false });
    return { data: { signedUrl: `${storageUrl}/storage/v1/object/upload/sign/employee-chat/${path}?token=fixture` } };
  } } });
  const response = await load('app/api/chat/conversations/[id]/attachments/route').POST(request({ name: '../../workbook.xlsx', bytes: maximum, mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', purpose: 'file', senderId: 'forged' }), context);
  assert.equal(response.status, 200); const json = await response.json(); assert.equal(json.attachmentId, attachment); assert.equal(json.expiresIn, 7200);
  const reserve = calls.find(call => call.name === 'chat_reserve_attachment');
  assert.equal(reserve.args.p_name, 'workbook.xlsx'); assert.equal(reserve.args.p_bytes, maximum);
  assert.equal(reserve.args.p_mime, 'application/octet-stream'); assert.equal(reserve.args.p_kind, 'file'); assert.equal(reserve.args.p_duration_ms, null);
  assert.equal(JSON.stringify(calls).includes('forged'), false);
});

test('oversized file metadata is rejected before issuing a storage capability', async () => {
  const { load, calls } = harness();
  const response = await load('app/api/chat/conversations/[id]/attachments/route').POST(request({ name: 'large.zip', bytes: maximum + 1, purpose: 'file' }), context);
  assert.equal(response.status, 413); assert.deepEqual(calls.map(call => call.name), ['chat_begin_upload']);
});

test('the application 2 MiB ceiling rejects stale larger settings before granting an upload capability', async () => {
  const { load, calls } = harness({ rpc: async name => {
    assert.equal(name, 'chat_begin_upload');
    return { data: { limits: { ...limits, fileBytes: 5242880, voiceBytes: 5242880 } } };
  } });
  const response = await load('app/api/chat/conversations/[id]/attachments/route').POST(request({ name: 'old-limit.zip', bytes: maximum + 1, purpose: 'file' }), context);
  assert.equal(response.status, 413); assert.deepEqual(calls.map(call => call.name), ['chat_begin_upload']);
});

test('completion verifies actual 2 MiB bytes and overwrites untrusted storage MIME before trusted finalization', async () => {
  const events = [];
  const { load, calls } = harness({ storage: {
    createSignedUrl: async () => ({ data: { signedUrl: `${storageUrl}/storage/v1/object/sign/employee-chat/object?token=fixture` } }),
    update: async (path, bytes, options) => { events.push('verified-storage'); assert.equal(path, pending.object_path); assert.equal(bytes.length, maximum); assert.equal(options.contentType, 'application/octet-stream'); return { error: null }; },
  } });
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async (url, options) => { assert.equal(new URL(url).origin, storageUrl); assert.equal(options.redirect, 'error'); assert.equal(options.headers['Accept-Encoding'], 'identity'); events.push('read-private'); return new Response(new Uint8Array(maximum)); };
    const response = await load('app/api/chat/conversations/[id]/attachments/[attachmentId]/complete/route').POST(request({ senderId: 'forged' }), context);
    assert.equal(response.status, 200); assert.deepEqual(events, ['read-private', 'verified-storage']);
    const finalize = calls.find(call => call.name === 'chat_finalize_uploaded_attachment');
    assert.equal(finalize.args.p_actor, actor); assert.equal(finalize.args.p_bytes, maximum); assert.equal(finalize.args.p_kind, 'file');
  } finally { globalThis.fetch = original; }
});

test('invalid actual size is rejected and its deletion tombstone survives until signed upload capabilities expire', async () => {
  let removed = 0;
  const { load, calls } = harness({ storage: {
    createSignedUrl: async () => ({ data: { signedUrl: `${storageUrl}/storage/v1/object/sign/employee-chat/object?token=fixture` } }),
    remove: async paths => { assert.deepEqual(paths, [pending.object_path]); removed++; return { error: null }; },
  } });
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response(new Uint8Array(10));
    const response = await load('app/api/chat/conversations/[id]/attachments/[attachmentId]/complete/route').POST(request({}), context);
    assert.equal(response.status, 400); assert.equal(removed, 1);
    assert.equal(calls.some(call => call.name === 'chat_finalize_uploaded_attachment' || call.name === 'chat_finish_cleanup'), false);
    assert.equal(calls.at(-1).name, 'chat_abandon_attachment');
  } finally { globalThis.fetch = original; }
});

test('actual stored bytes over 2 MiB cannot bypass the declared size or reach trusted completion', async () => {
  let removed = 0;
  const { load, calls } = harness({ storage: {
    createSignedUrl: async () => ({ data: { signedUrl: `${storageUrl}/storage/v1/object/sign/employee-chat/object?token=fixture` } }),
    remove: async paths => { assert.deepEqual(paths, [pending.object_path]); removed++; return { error: null }; },
  } });
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response(new Uint8Array(maximum + 1));
    const response = await load('app/api/chat/conversations/[id]/attachments/[attachmentId]/complete/route').POST(request({}), context);
    assert.equal(response.status, 413); assert.equal(removed, 1);
    assert.equal(calls.some(call => call.name === 'chat_finalize_uploaded_attachment' || call.name === 'chat_finish_cleanup'), false);
    assert.equal(calls.at(-1).name, 'chat_abandon_attachment');
  } finally { globalThis.fetch = original; }
});

test('completed upload retries return the same metadata without new download, mutation or rate-budget charges', async () => {
  const { load, calls } = harness({ record: { ...pending, status: 'ready' } });
  const response = await load('app/api/chat/conversations/[id]/attachments/[attachmentId]/complete/route').POST(request({}), context);
  assert.equal(response.status, 200); assert.equal((await response.json()).id, attachment);
  assert.deepEqual(calls.map(call => call.name), ['chat_upload_attachment']);
});

test('unauthorized or mismatched upload IDs cannot reach private object bytes', async () => {
  const denied = harness({ rpc: async () => ({ error: { code: '42501' } }) });
  assert.equal((await denied.load('app/api/chat/conversations/[id]/attachments/[attachmentId]/complete/route').POST(request({}), context)).status, 403);
  const other = harness({ record: { ...pending, conversation_id: actor } });
  assert.equal((await other.load('app/api/chat/conversations/[id]/attachments/[attachmentId]/complete/route').POST(request({}), context)).status, 403);
  assert.deepEqual(other.calls.map(call => call.name), ['chat_upload_attachment']);
});

test('general files always request attachment disposition on short private downloads', async () => {
  const { load } = harness({ rpc: async () => ({ data: { ...pending, object_path: pending.object_path, name: 'example.html', kind: 'file', mime: 'text/html' } }), storage: {
    createSignedUrl: async (_path, seconds, options) => { assert.equal(seconds, 60); assert.deepEqual(options, { download: 'example.html' }); return { data: { signedUrl: `${storageUrl}/storage/v1/object/sign/employee-chat/object?token=fixture` } }; },
  } });
  const response = await load('app/api/chat/attachments/[id]/route').GET(new Request('http://localhost:3003/api/chat/attachment'), { params: Promise.resolve({ id: attachment }) });
  assert.equal(response.status, 307); assert.equal(response.headers.get('Cache-Control'), 'private, no-store'); assert.equal(await response.text(), '');
});
