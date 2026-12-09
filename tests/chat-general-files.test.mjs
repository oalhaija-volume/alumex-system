import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';

const basePath = path.resolve('supabase/migrations/20261210010000_employee_chat.sql');
const supportPath = path.resolve('supabase/migrations/20261210020000_chat_admin_support.sql');
const migrationPath = path.resolve('supabase/migrations/20261210030000_chat_general_files.sql');
const fixturePath = path.resolve('tests/database/chat-general-files.sql');
const pglitePath = path.resolve('artifacts/facade-db-validation/node_modules/@electric-sql/pglite/dist/index.js');
const available = await fs.access(pglitePath).then(() => true, () => false);

test('general-file migration preserves both deployed migration sources and changes only upload settings and routines', async () => {
  const digest = source => createHash('sha256').update(source).digest('hex');
  assert.equal(digest(await fs.readFile(basePath)), 'e7080f49148ab1fcedfa09f4d6fffaac49f616f113b770d26fd970fb792b183d');
  assert.equal(digest(await fs.readFile(supportPath)), 'd5ebc71a55cdf4e801c85f72dad7d4949b8cd32d649ec92c754dc3e76fd6fb66');
  const source = await fs.readFile(migrationPath, 'utf8');
  assert.match(source, /file_size_limit=5242880,allowed_mime_types=null/);
  assert.match(source, /status='uploading'/);
  assert.doesNotMatch(source, /(?:drop table|delete from|update public\.profiles|update public\.chat_messages|create policy|chat_pair_allowed\([^)]*\) returns)/i);
});

test('PostgreSQL enforces private general-file uploads at 5 MiB, trusted completion, immutable retries and revoked access', { skip: available ? false : 'Optional repository-local PGlite is unavailable; run tests/database/chat-general-files.sql in a disposable database.' }, async () => {
  const { PGlite } = await import(pathToFileURL(pglitePath).href), db = new PGlite();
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
    await db.exec(await fs.readFile(supportPath, 'utf8'));
    const replaced = ['chat_reserve_attachment', 'chat_admin_limits', 'chat_abandon_attachment'];
    const metadata = async () => (await db.query(`select p.oid,p.proname,p.proacl::text grants,p.prosecdef,p.provolatile,p.proconfig from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname=any($1::text[]) order by p.proname`, [replaced])).rows;
    const before = await metadata();
    await db.exec(await fs.readFile(migrationPath, 'utf8'));
    assert.deepEqual(await metadata(), before, 'Existing function identity, private ACL and security properties must stay intact');
    await db.exec(await fs.readFile(fixturePath, 'utf8'));
    const counts = (await db.query('select (select count(*)::integer from public.chat_conversations) conversations,(select count(*)::integer from public.profiles) profiles')).rows[0];
    assert.deepEqual(counts, { conversations: 0, profiles: 0 }, 'All synthetic file fixtures roll back');
  } finally { await db.close(); }
});
