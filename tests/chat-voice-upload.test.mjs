import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { typeScriptModules } from './helpers/load-typescript-module.mjs';

const actor = '11111111-1111-4111-8111-111111111111', recipient = '22222222-2222-4222-8222-222222222222';
const origin = 'http://localhost:3003', storageOrigin = 'https://uxbwmufyllwabqtjpain.supabase.co';
const pglitePath = resolve('artifacts/facade-db-validation/node_modules/@electric-sql/pglite/dist/index.js');
const skip = existsSync(pglitePath) ? false : 'Optional repository-local PGlite is unavailable.';
const signatures = {
  chat_start: { p_contact: 'uuid' }, chat_bootstrap: {},
  chat_begin_upload: { p_conversation: 'uuid' },
  chat_reserve_attachment: { p_conversation: 'uuid', p_name: 'text', p_bytes: 'integer', p_mime: 'text', p_kind: 'text', p_duration_ms: 'integer' },
  chat_upload_attachment: { p_attachment: 'uuid' },
  chat_finalize_uploaded_attachment: { p_attachment: 'uuid', p_actor: 'uuid', p_name: 'text', p_bytes: 'integer', p_mime: 'text', p_kind: 'text', p_duration_ms: 'integer' },
  chat_abandon_attachment: { p_attachment: 'uuid', p_actor: 'uuid' },
  chat_send: { p_conversation: 'uuid', p_client_id: 'uuid', p_body: 'text', p_attachments: 'uuid[]' },
  chat_history: { p_conversation: 'uuid', p_before: 'bigint', p_limit: 'integer' },
  chat_attachment_access: { p_attachment: 'uuid', p_monitor: 'boolean' },
};

async function harness() {
  const { PGlite } = await import(pathToFileURL(pglitePath).href), db = new PGlite();
  await db.exec(`
    create role authenticated; create role anon; create role service_role bypassrls;
    create schema auth; create schema storage;
    grant usage on schema public,auth,storage to authenticated,anon,service_role;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    create function auth.role() returns text language sql stable as $$ select nullif(current_setting('request.jwt.claim.role',true),'') $$;
    create table auth.users(id uuid primary key,email text);
    create type public.app_role as enum('Admin','Company Owner','Indoor Sales');
    create table public.profiles(id uuid primary key references auth.users(id),email text not null,full_name text,username text,role public.app_role not null,is_active boolean,status text);
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid primary key,bucket_id text,name text);
    alter table storage.objects enable row level security;
    insert into auth.users values('${actor}','voice-sender@example.invalid'),('${recipient}','voice-support@example.invalid');
    insert into public.profiles values
      ('${actor}','voice-sender@example.invalid','Voice fixture employee','voice_employee','Indoor Sales',true,'Active'),
      ('${recipient}','voice-support@example.invalid','Voice fixture Admin','voice_admin','Admin',true,'Active');
  `);
  for (const name of ['20261210010000_employee_chat', '20261210020000_chat_admin_support', '20261210030000_chat_general_files', '20261210040000_chat_two_mebibytes']) {
    await db.exec(readFileSync(resolve(`supabase/migrations/${name}.sql`), 'utf8'));
  }
  let currentActor = actor;
  const calls = [], storageCalls = [], objects = new Map(), capabilities = new Map();
  const rpc = async (role, identity, name, args = {}) => {
    assert.ok(Object.hasOwn(signatures, name), name);
    const parameters = Object.entries(args);
    for (const [key] of parameters) assert.ok(Object.hasOwn(signatures[name], key), key);
    calls.push({ role, identity, name, args });
    await db.exec(`begin; set local role ${role};`);
    try {
      await db.query("select set_config('request.jwt.claim.role',$1,true),set_config('request.jwt.claim.sub',$2,true)", [role, identity]);
      const placeholders = parameters.map(([key], index) => `${key}=>$${index + 1}::${signatures[name][key]}`).join(',');
      const result = await db.query(`select public.${name}(${placeholders}) result`, parameters.map(([, value]) => value));
      await db.exec('commit');
      return { data: result.rows[0].result, error: null };
    } catch (error) {
      await db.exec('rollback');
      return { data: null, error: { code: error.code, message: error.message } };
    }
  };
  const started = await rpc('authenticated', actor, 'chat_start', { p_contact: recipient });
  assert.equal(started.error, null);
  const conversation = started.data.id;
  const signed = (path, method) => {
    const token = randomUUID(); capabilities.set(token, { path, method });
    return `${storageOrigin}/storage/v1/object/${method === 'PUT' ? 'upload/' : ''}sign/employee-chat/${path}?token=${token}`;
  };
  const storage = {
    createSignedUploadUrl: async (path, options) => {
      assert.deepEqual(options, { upsert: false }); storageCalls.push('prepare');
      return { data: { signedUrl: signed(path, 'PUT') }, error: null };
    },
    createSignedUrl: async (path, seconds, options) => {
      assert.equal(seconds, 60); assert.equal(options, undefined); storageCalls.push('private-read-url');
      return { data: { signedUrl: signed(path, 'GET') }, error: null };
    },
    update: async (path, bytes, options) => {
      assert.ok(objects.has(path)); storageCalls.push('verified-update');
      objects.set(path, { bytes: new Uint8Array(bytes), mime: options.contentType });
      return { error: null };
    },
    remove: async paths => { storageCalls.push('remove'); paths.forEach(path => objects.delete(path)); return { error: null }; },
  };
  const load = typeScriptModules({
    'server-only': {},
    'next/server': { NextResponse: { json: (value, init) => new Response(JSON.stringify(value), init) } },
    '@/lib/supabase/server': { createClient: async () => ({
      auth: { getUser: async () => ({ data: { user: { id: currentActor } }, error: null }) },
      rpc: (name, args) => rpc('authenticated', currentActor, name, args),
    }) },
    '@/lib/supabase/admin': { createAdminClient: identity => ({
      rpc: (name, args) => rpc('service_role', identity, name, args),
      storage: { from: bucket => { assert.equal(bucket, 'employee-chat'); return storage; } },
    }) },
    '@/lib/supabase/config': { hasSupabaseConfig: () => true, hasSupabaseServiceRoleKey: () => true, getSupabaseConfig: () => ({ supabaseUrl: storageOrigin, supabaseKey: 'isolated-fixture' }) },
  });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, options = {}) => {
    const url = new URL(input); assert.equal(url.origin, storageOrigin, 'The isolated test must never perform a network request');
    const capability = capabilities.get(url.searchParams.get('token'));
    assert.ok(capability, 'A private object needs its issued capability');
    assert.equal(options.method ?? 'GET', capability.method);
    if (capability.method === 'PUT') {
      assert.equal(options.headers['Content-Type'], 'application/octet-stream');
      assert.equal(options.headers['x-upsert'], 'false');
      assert.ok(!objects.has(capability.path), 'The signed upload is immutable');
      const bytes = new Uint8Array(options.body);
      assert.ok(bytes.length <= 2097152);
      objects.set(capability.path, { bytes, mime: 'application/octet-stream' });
      return new Response(null, { status: 200 });
    }
    const object = objects.get(capability.path); assert.ok(object);
    return new Response(object.bytes, { headers: { 'Content-Type': object.mime } });
  };
  const context = attachmentId => ({ params: Promise.resolve({ id: conversation, attachmentId }) });
  const request = (path, body) => new Request(`${origin}/api/chat${path}`, body === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body),
  });
  return {
    db, load, calls, storageCalls, objects, conversation, context, request,
    as: identity => { currentActor = identity; },
    prepare: async (bytes, mime) => {
      const response = await load('app/api/chat/conversations/[id]/attachments/route').POST(request(`/conversations/${conversation}/attachments`, {
        name: 'voice-note', bytes: bytes.length, mime, purpose: 'voice', senderId: recipient, durationMs: 999999,
      }), context());
      assert.equal(response.status, 200); const prepared = await response.json();
      const upload = await fetch(prepared.uploadUrl, { method: 'PUT', body: bytes, headers: { 'Content-Type': 'application/octet-stream', 'x-upsert': 'false' } });
      assert.equal(upload.status, 200); return prepared.attachmentId;
    },
    close: async () => { globalThis.fetch = originalFetch; await db.close(); },
  };
}

for (const mime of ['audio/webm', 'audio/mp4']) test(`native five-second ${mime} recording passes real API validation, PostgreSQL persistence and retry handling`, { skip }, async () => {
  const recordings = JSON.parse(readFileSync(new URL('./fixtures/employee-chat-recordings-5s.json', import.meta.url), 'utf8'));
  const fixture = recordings.recordings[mime === 'audio/webm' ? 'audio/webm;codecs=opus' : mime];
  assert.equal(recordings.timeslice_ms, 250); assert.equal(recordings.requested_duration_ms, 5000);
  const bytes = Buffer.from(fixture.base64, 'base64');
  assert.equal(bytes.length, fixture.bytes);
  assert.ok(fixture.chunks.length > 10);
  const h = await harness();
  try {
    const id = await h.prepare(bytes, mime === 'audio/webm' ? 'Audio/WebM;codecs=opus' : 'audio/mp4;codecs=mp4a.40.2');
    const pending = (await h.db.query('select owner_id,mime,kind,duration_ms,status,message_id,object_path from public.chat_attachments where id=$1', [id])).rows[0];
    assert.equal(pending.owner_id, actor); assert.equal(pending.mime, mime); assert.equal(pending.kind, 'voice');
    assert.equal(pending.duration_ms, 1); assert.equal(pending.status, 'uploading'); assert.equal(pending.message_id, null);
    const completeRoute = h.load('app/api/chat/conversations/[id]/attachments/[attachmentId]/complete/route');
    const complete = await completeRoute.POST(h.request('/complete', { senderId: recipient }), h.context(id));
    assert.equal(complete.status, 200, await complete.clone().text());
    const recording = await complete.json();
    assert.equal(recording.id, id); assert.equal(recording.kind, 'voice'); assert.equal(recording.mime, mime);
    assert.ok(recording.duration_ms >= 4500 && recording.duration_ms < 6000, `Measured ${recording.duration_ms}ms from real bytes`);
    assert.ok(Math.abs(recording.duration_ms - fixture.decoded_duration_ms) < 150, 'Persisted duration comes from encoded audio rather than the client claim');
    const saved = (await h.db.query('select status,duration_ms,message_id from public.chat_attachments where id=$1', [id])).rows[0];
    assert.deepEqual(saved, { status: 'ready', duration_ms: recording.duration_ms, message_id: null });
    assert.equal(h.objects.get(pending.object_path).mime, mime);
    assert.deepEqual(h.objects.get(pending.object_path).bytes, new Uint8Array(bytes));
    const storageBeforeRetry = h.storageCalls.length, callsBeforeRetry = h.calls.length;
    const retry = await completeRoute.POST(h.request('/complete', {}), h.context(id));
    assert.equal(retry.status, 200); assert.deepEqual(await retry.json(), recording);
    assert.equal(h.storageCalls.length, storageBeforeRetry);
    assert.deepEqual(h.calls.slice(callsBeforeRetry).map(call => call.name), ['chat_upload_attachment']);
    assert.equal(h.calls.find(call => call.name === 'chat_finalize_uploaded_attachment').args.p_actor, actor);
    const messages = h.load('app/api/chat/conversations/[id]/messages/route');
    const messageBody = { clientId: randomUUID(), body: '', attachmentIds: [id], senderId: recipient };
    const sent = await messages.POST(h.request('/messages', messageBody), h.context());
    assert.equal(sent.status, 200); const message = await sent.json();
    assert.equal(message.sender_id, actor); assert.equal(message.seq, 1); assert.equal(message.attachments[0].id, id);
    const resend = await messages.POST(h.request('/messages', messageBody), h.context());
    assert.equal(resend.status, 200); assert.equal((await resend.json()).id, message.id);
    assert.deepEqual((await h.db.query('select (select count(*)::integer from public.chat_messages) messages,(select count(*)::integer from public.chat_attachments) attachments')).rows[0], { messages: 1, attachments: 1 });
    assert.equal((await h.db.query('select message_id from public.chat_attachments where id=$1', [id])).rows[0].message_id, message.id);
    h.as(recipient);
    const history = await messages.GET(h.request(`/conversations/${h.conversation}/messages`), h.context());
    assert.equal(history.status, 200); const restored = await history.json();
    assert.equal(restored.messages.length, 1); assert.deepEqual(restored.messages[0].attachments, message.attachments);
    const snapshot = await h.load('app/api/chat/route').GET(); assert.equal(snapshot.status, 200);
    const state = await snapshot.json(); assert.equal(state.unreadCount, 1); assert.equal(state.conversations[0].last_incoming_id, message.id);
    const playback = await h.load('app/api/chat/attachments/[id]/route').GET(h.request(`/attachments/${id}`), { params: Promise.resolve({ id }) });
    assert.equal(playback.status, 307); assert.equal(playback.headers.get('Cache-Control'), 'private, no-store');
    const audio = await fetch(playback.headers.get('Location')); assert.equal(audio.headers.get('Content-Type'), mime);
    assert.deepEqual(new Uint8Array(await audio.arrayBuffer()), new Uint8Array(bytes));
    assert.equal(h.objects.size, 1);
  } finally { await h.close(); }
});

test('malformed voice bytes fail real completion and cannot become a message attachment', { skip }, async () => {
  const h = await harness();
  try {
    const id = await h.prepare(Buffer.from('arbitrary data claiming to be an audio recording'), 'audio/webm;codecs=opus');
    const response = await h.load('app/api/chat/conversations/[id]/attachments/[attachmentId]/complete/route').POST(h.request('/complete', {}), h.context(id));
    assert.equal(response.status, 400); assert.equal((await response.json()).code, 'invalid_file');
    assert.equal(h.calls.some(call => call.name === 'chat_finalize_uploaded_attachment'), false);
    assert.deepEqual((await h.db.query('select status,message_id from public.chat_attachments where id=$1', [id])).rows[0], { status: 'deleting', message_id: null });
    assert.equal(h.objects.size, 0, 'Only the invalid unlinked object is cleaned up');
    const sent = await h.load('app/api/chat/conversations/[id]/messages/route').POST(h.request('/messages', { clientId: randomUUID(), body: '', attachmentIds: [id] }), h.context());
    assert.equal(sent.status, 403); assert.equal((await h.db.query('select count(*)::integer count from public.chat_messages')).rows[0].count, 0);
    h.as(recipient);
    assert.equal((await (await h.load('app/api/chat/route').GET()).json()).unreadCount, 0);
  } finally { await h.close(); }
});
