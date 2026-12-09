import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { employeeChatPlan, employeeChatArguments } from '../scripts/apply-employee-chat-migration.mjs';
import { adminSupportPlan } from '../scripts/apply-chat-admin-support-migration.mjs';
import { generalFilesPlan, reviewedGeneralFilesSha, generalFilesProtectedState, generalFilesReplacementMetadata, verifyGeneralFilesInstalled, inspectGeneralFiles } from '../scripts/apply-chat-general-files-migration.mjs';

test('general-file migration planning is SHA pinned, preserves deployed sources and does not mutate the environment', () => {
  const environment = JSON.stringify(process.env), plan = generalFilesPlan();
  assert.equal(plan.version, '20261210030000'); assert.equal(plan.name, 'chat_general_files');
  assert.equal(createHash('sha256').update(plan.source).digest('hex'), reviewedGeneralFilesSha);
  assert.equal(employeeChatPlan().sha256, 'e7080f49148ab1fcedfa09f4d6fffaac49f616f113b770d26fd970fb792b183d');
  assert.equal(adminSupportPlan().sha256, 'd5ebc71a55cdf4e801c85f72dad7d4949b8cd32d649ec92c754dc3e76fd6fb66');
  assert.deepEqual(plan.routines.map(item => item.name).sort(), ['chat_reserve_attachment', 'chat_admin_limits', 'chat_abandon_attachment', 'chat_upload_attachment', 'chat_finalize_uploaded_attachment'].sort());
  assert.doesNotMatch(plan.body, /^\s*(begin|commit|rollback);/im);
  assert.equal(JSON.stringify(process.env), environment);
  assert.throws(() => employeeChatArguments(['--apply']), /reviewed/);
});

test('general-file rollout uses rollback, pinned ledger and committed schema-reload safeguards without business writes', () => {
  const source = readFileSync(new URL('../scripts/apply-chat-general-files-migration.mjs', import.meta.url), 'utf8');
  assert.match(source, /pg_advisory_xact_lock/);
  assert.match(source, /if \(!apply\) throw rollback/);
  assert.match(source, /if \(apply\) await tx`notify pgrst,'reload schema'`/);
  assert.match(source, /Original|Existing messages, files, business records/);
  assert.match(source, /helperSecurityUnchanged: true/);
  assert.doesNotMatch(source, /process\.env\.[A-Z_]+\s*=|auth\.admin|createUser\(|insert into public\.chat_/);
});

const pglitePath = resolve('artifacts/facade-db-validation/node_modules/@electric-sql/pglite/dist/index.js');
test('PostgreSQL rollout preserves all chats and policies while permitting exactly the reviewed settings, bucket and constraint changes', { skip: existsSync(pglitePath) ? false : 'Optional repository-local PGlite is unavailable.' }, async () => {
  const { PGlite } = await import(pathToFileURL(pglitePath).href), db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth; create schema storage; create schema supabase_migrations;
      grant usage on schema public,auth,storage to anon,authenticated,service_role;
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      create function auth.role() returns text language sql stable as $$ select nullif(current_setting('request.jwt.claim.role',true),'') $$;
      create table auth.users(id uuid primary key);
      create type public.app_role as enum('Admin','Company Owner','Indoor Sales');
      create table public.profiles(id uuid primary key references auth.users(id),full_name text,username text,role public.app_role,is_active boolean,status text);
      create table public.existing_business(id bigint generated always as identity primary key,description text);
      insert into public.existing_business(description) values('Synthetic business record');
      create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
      create table storage.objects(id uuid primary key,bucket_id text,name text);
      alter table storage.objects enable row level security;
      create table supabase_migrations.schema_migrations(version text primary key,name text,statements text[]);
      create publication supabase_realtime;
      insert into auth.users values('11111111-1111-4111-8111-111111111111'),('22222222-2222-4222-8222-222222222222');
      insert into public.profiles values
        ('11111111-1111-4111-8111-111111111111','Synthetic Admin','admin','Admin',true,'Active'),
        ('22222222-2222-4222-8222-222222222222','Synthetic Employee','employee','Indoor Sales',true,'Active');
    `);
    const tx = async (strings, ...values) => (await db.query(strings.reduce((text, part, index) => text + part + (index < values.length ? '$' + (index + 1) : ''), ''), values)).rows;
    tx.unsafe = async query => (await db.query(query)).rows;
    const base = employeeChatPlan(), support = adminSupportPlan(), plan = generalFilesPlan();
    for (const previous of [base, support]) {
      await db.exec(previous.source);
      await db.query('insert into supabase_migrations.schema_migrations(version,name,statements) values($1,$2,$3::text[])', [previous.version, previous.name, [previous.body]]);
    }
    await db.exec(`
      insert into public.chat_conversations(id,user_low,user_high) values('33333333-3333-4333-8333-333333333333','11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222');
      insert into public.chat_participants(conversation_id,user_id,read_seq) values('33333333-3333-4333-8333-333333333333','11111111-1111-4111-8111-111111111111',1);
      insert into public.chat_messages(id,conversation_id,seq,sender_id,client_id,body) values('44444444-4444-4444-8444-444444444444','33333333-3333-4333-8333-333333333333',1,'11111111-1111-4111-8111-111111111111','55555555-5555-4555-8555-555555555555','Synthetic saved message');
      insert into public.chat_attachments(conversation_id,owner_id,message_id,object_path,name,bytes,mime,kind,status) values('33333333-3333-4333-8333-333333333333','11111111-1111-4111-8111-111111111111','44444444-4444-4444-8444-444444444444','synthetic/existing','existing.pdf',100,'application/pdf','file','ready');
      insert into storage.objects values('66666666-6666-4666-8666-666666666666','employee-chat','synthetic/existing');
      update public.chat_settings set voice_seconds=90;
    `);
    assert.equal((await inspectGeneralFiles(tx, plan)).applied, false);
    const before = await generalFilesProtectedState(tx, plan), metadata = await generalFilesReplacementMetadata(tx);
    await db.exec(plan.source);
    assert.deepEqual(await generalFilesProtectedState(tx, plan), before, 'Only the two settings fields, private bucket cap/MIMEs, four CHECK constraints and two defaults may differ');
    assert.deepEqual(await generalFilesReplacementMetadata(tx), metadata, 'Existing RPC OIDs, grants and security metadata remain unchanged');
    const installed = await verifyGeneralFilesInstalled(tx, plan, true);
    assert.equal(installed.generalFilesEnabled, true); assert.equal(installed.maximumFileBytes, 5242880); assert.equal(installed.trustedCompletionOnly, true);
    assert.equal((await db.query('select voice_seconds from public.chat_settings')).rows[0].voice_seconds, 90);
    await db.query('insert into supabase_migrations.schema_migrations(version,name,statements) values($1,$2,$3::text[])', [plan.version, plan.name, [plan.body]]);
    assert.equal((await inspectGeneralFiles(tx, plan)).applied, true);
    await db.exec('update public.chat_settings set file_bytes=2097152');
    await verifyGeneralFilesInstalled(tx, plan, false);
    await assert.rejects(verifyGeneralFilesInstalled(tx, plan, true), /Configured file limits/);
    await db.exec('update public.chat_settings set voice_seconds=91');
    assert.notEqual((await generalFilesProtectedState(tx, plan)).records, before.records, 'Voice duration is not an authorized settings change');
    await db.exec('update public.chat_settings set voice_seconds=90');
    await db.exec(`update public.chat_messages set body='Unexpected synthetic mutation'`);
    assert.notEqual((await generalFilesProtectedState(tx, plan)).records, before.records, 'Saved message bodies must remain protected');
    await db.exec(`update public.chat_messages set body='Synthetic saved message'; update storage.buckets set public=true where id='employee-chat'`);
    assert.notEqual((await generalFilesProtectedState(tx, plan)).storage, before.storage, 'The private bucket flag must not be masked');
    await assert.rejects(verifyGeneralFilesInstalled(tx, plan), /Private general-file bucket/);
  } finally { await db.close(); }
});
