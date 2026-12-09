import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const migrationPath = path.resolve('supabase/migrations/20261210010000_employee_chat.sql');
const fixturePath = path.resolve('tests/database/employee-chat.sql');
// Reuse the existing repository-local test tool. No dependency installation,
// credentials, environment modifications, live rows or network are needed.
const pglitePath = path.resolve('artifacts/facade-db-validation/node_modules/@electric-sql/pglite/dist/index.js');
const available = await fs.access(pglitePath).then(() => true, () => false);

test('employee chat migration enforces permissions and durable state in PostgreSQL', {skip: available ? false : 'Optional repository-local PGlite test tool is unavailable; run tests/database/employee-chat.sql on a disposable Supabase database.'}, async () => {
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
    await db.exec(await fs.readFile(migrationPath,'utf8'));
    await db.exec(await fs.readFile(fixturePath,'utf8'));
    const result = await db.query('select count(*)::integer count from public.chat_conversations');
    assert.equal(result.rows[0].count,0,'Fixtures must roll back completely');
  } finally { await db.close(); }
});
