import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';

const basePath = path.resolve('supabase/migrations/20261210010000_employee_chat.sql');
const migrationPath = path.resolve('supabase/migrations/20261210020000_chat_admin_support.sql');
const fixturePath = path.resolve('tests/database/chat-admin-support.sql');
const pglitePath = path.resolve('artifacts/facade-db-validation/node_modules/@electric-sql/pglite/dist/index.js');
const available = await fs.access(pglitePath).then(() => true, () => false);

test('the deployed initial chat migration is unchanged and support adds only one function replacement', async () => {
  const base = await fs.readFile(basePath), source = await fs.readFile(migrationPath, 'utf8');
  assert.equal(createHash('sha256').update(base).digest('hex'), 'e7080f49148ab1fcedfa09f4d6fffaac49f616f113b770d26fd970fb792b183d');
  assert.equal([...source.matchAll(/create or replace function/g)].length, 1);
  assert.match(source, /public\.chat_pair_allowed\(p_first uuid,p_second uuid\)/);
  assert.doesNotMatch(source, /\b(?:insert into|update public|delete from|drop |alter table|grant |revoke )/i);
});

test('automatic Admin support preserves employee isolation, owner hiding and private write gates in PostgreSQL', { skip: available ? false : 'Optional repository-local PGlite is unavailable; run tests/database/chat-admin-support.sql in a disposable database.' }, async () => {
  const { PGlite } = await import(pathToFileURL(pglitePath).href);
  const db = new PGlite();
  try {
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
    `);
    await db.exec(await fs.readFile(basePath, 'utf8'));
    const metadata = async () => (await db.query(`select p.oid, p.proacl::text grants, p.prosecdef, p.provolatile, p.proconfig from pg_proc p where p.oid='public.chat_pair_allowed(uuid,uuid)'::regprocedure`)).rows[0];
    const before = await metadata();
    await db.exec(await fs.readFile(migrationPath, 'utf8'));
    assert.deepEqual(await metadata(), before, 'Replacement must preserve function identity, private ACL, stability and security configuration');
    await db.exec(await fs.readFile(fixturePath, 'utf8'));
    const counts = (await db.query('select (select count(*)::integer from public.chat_conversations) conversations,(select count(*)::integer from public.profiles) profiles')).rows[0];
    assert.deepEqual(counts, { conversations: 0, profiles: 0 }, 'All support fixtures must roll back');
  } finally { await db.close(); }
});
