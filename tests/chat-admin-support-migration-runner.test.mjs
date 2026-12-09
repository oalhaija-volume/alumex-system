import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { adminSupportPlan, reviewedAdminSupportSha, supportProtectedState, verifySupportPolicy } from '../scripts/apply-chat-admin-support-migration.mjs';
import { employeeChatPlan, employeeChatArguments } from '../scripts/apply-employee-chat-migration.mjs';

test('support migration is SHA pinned and modifies only the contact helper without changing environment state', () => {
  const environment = JSON.stringify(process.env), plan = adminSupportPlan();
  assert.equal(plan.version, '20261210020000'); assert.equal(plan.name, 'chat_admin_support');
  assert.equal(createHash('sha256').update(plan.source).digest('hex'), reviewedAdminSupportSha);
  assert.match(plan.helperBody, /role::text='Admin'/);
  assert.match(plan.helperBody, /role::text<>'Company Owner'/);
  assert.doesNotMatch(plan.body.replace(/--[^\n]*/g, ''), /\b(?:update public|delete from|insert into|alter table|grant|revoke|drop)\b/i);
  assert.equal(JSON.stringify(process.env), environment);
  assert.throws(() => employeeChatArguments(['--apply']), /reviewed/);
});

const pglitePath = resolve('artifacts/facade-db-validation/node_modules/@electric-sql/pglite/dist/index.js');
test('support runner fingerprints include all employee conversations and preserve other routines and storage', { skip: existsSync(pglitePath) ? false : 'Optional repository-local PGlite is unavailable.' }, async () => {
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
    await db.exec(employeeChatPlan().source);
    await db.exec(`
      insert into public.chat_conversations(id,user_low,user_high) values('33333333-3333-4333-8333-333333333333','11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222');
      insert into public.chat_messages(conversation_id,seq,sender_id,client_id,body) values('33333333-3333-4333-8333-333333333333',1,'11111111-1111-4111-8111-111111111111','44444444-4444-4444-8444-444444444444','Synthetic preserved message');
    `);
    const tx = async (strings, ...values) => (await db.query(strings.reduce((text, part, i) => text + part + (i < values.length ? '$' + (i + 1) : ''), ''), values)).rows;
    tx.unsafe = async query => (await db.query(query)).rows;
    const plan = adminSupportPlan(), before = await supportProtectedState(tx, plan);
    await db.exec(plan.source);
    assert.deepEqual(await supportProtectedState(tx, plan), before);
    const check = await verifySupportPolicy(tx, plan);
    assert.equal(check.automaticMutualSupportVerified, true); assert.equal(check.ownerHidden, true);
    await db.exec(`update public.chat_messages set body='Unexpected synthetic change'`);
    assert.notEqual((await supportProtectedState(tx, plan)).records, before.records, 'Existing chat messages must be protected alongside business rows');
  } finally { await db.close(); }
});

test('support deployment keeps source and schema reload gates before committing and never creates employee conversations', () => {
  const source = readFileSync(new URL('../scripts/apply-chat-admin-support-migration.mjs', import.meta.url), 'utf8');
  assert.match(source, /pg_advisory_xact_lock/); assert.match(source, /if \(!apply\) throw rollback/);
  assert.match(source, /if \(apply\) await tx`notify pgrst,'reload schema'`/);
  assert.match(source, /Existing messages, files, business records/);
  assert.doesNotMatch(source, /process\.env\.[A-Z_]+\s*=|auth\.admin|createUser\(|insert into public\.chat_/);
});
