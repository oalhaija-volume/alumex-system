import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { employeeChatArguments, employeeChatPlan, verifyEmployeeChatLedger, validateEmployeeChatTarget, reviewedEmployeeChatSha, employeeChatProtectedState, verifyEmployeeChatInstalled } from '../scripts/apply-employee-chat-migration.mjs';

test('chat migration planning is pinned, strips only the outer transaction and leaves the environment unchanged', () => {
  const environment = JSON.stringify(process.env), plan = employeeChatPlan();
  assert.equal(plan.version, '20261210010000'); assert.equal(plan.name, 'employee_chat');
  assert.equal(plan.sha256, reviewedEmployeeChatSha);
  assert.equal(createHash('sha256').update(plan.source).digest('hex'), reviewedEmployeeChatSha);
  assert.doesNotMatch(plan.body, /^\s*(begin|commit|rollback);/im);
  assert.match(plan.body, /create table public\.chat_messages/);
  assert.match(plan.body, /create function public\.chat_send/);
  assert.equal(JSON.stringify(process.env), environment);
});

test('only exact inspected and reviewed migration arguments permit application', () => {
  assert.deepEqual(employeeChatArguments([]), { apply: false, inspect: false });
  assert.deepEqual(employeeChatArguments(['--inspect']), { apply: false, inspect: true });
  assert.deepEqual(employeeChatArguments(['--apply', `--sha=${reviewedEmployeeChatSha}`]), { apply: true, inspect: false, sha: reviewedEmployeeChatSha });
  assert.throws(() => employeeChatArguments(['--apply']), /reviewed/);
  assert.throws(() => employeeChatArguments(['--apply', '--inspect', `--sha=${reviewedEmployeeChatSha}`]), /cannot apply/);
  assert.throws(() => employeeChatArguments(['--apply', '--apply']), /Duplicate/);
  assert.throws(() => employeeChatArguments(['--sha=invalid']), /Use/);
  assert.throws(() => employeeChatArguments(['--inspect', '--inspect']), /Duplicate/);
});

test('chat migration is idempotent only for the exact recorded source and name', () => {
  const plan = employeeChatPlan();
  assert.equal(verifyEmployeeChatLedger(undefined, plan), false);
  assert.equal(verifyEmployeeChatLedger({ name: plan.name, statements: [plan.body] }, plan), true);
  assert.throws(() => verifyEmployeeChatLedger({ name: 'other_feature', statements: [plan.body] }, plan), /differs/);
  assert.throws(() => verifyEmployeeChatLedger({ name: plan.name, statements: [plan.body, 'select 1;'] }, plan), /differs/);
  assert.throws(() => verifyEmployeeChatLedger({ name: plan.name, statements: [plan.body + '\nselect 1;'] }, plan), /differs/);
});

test('migration target validation accepts only the existing Alumex project and matching database connection', () => {
  const service = 'https://uxbwmufyllwabqtjpain.supabase.co';
  validateEmployeeChatTarget({ NEXT_PUBLIC_SUPABASE_URL: service, DATABASE_URL: 'postgres://postgres:fixture@db.uxbwmufyllwabqtjpain.supabase.co/postgres' });
  validateEmployeeChatTarget({ NEXT_PUBLIC_SUPABASE_URL: service, DATABASE_URL: 'postgres://postgres.uxbwmufyllwabqtjpain:fixture@aws-0-region.pooler.supabase.com/postgres' });
  assert.throws(() => validateEmployeeChatTarget({}), /incomplete/);
  assert.throws(() => validateEmployeeChatTarget({ NEXT_PUBLIC_SUPABASE_URL: service, DATABASE_URL: 'postgres://postgres:fixture@outside.invalid/postgres' }), /does not match/);
  assert.throws(() => validateEmployeeChatTarget({ NEXT_PUBLIC_SUPABASE_URL: 'https://other-project.supabase.co', DATABASE_URL: 'postgres://postgres:fixture@db.other-project.supabase.co/postgres' }), /does not match/);
});

test('migration execution uses a committed schema reload, persisted ledger, read-only inspect and rollback rehearsal safeguards', () => {
  const source = readFileSync(new URL('../scripts/apply-employee-chat-migration.mjs', import.meta.url), 'utf8');
  assert.match(source, /sql\.begin\('read only'/);
  assert.match(source, /pg_advisory_xact_lock/);
  assert.match(source, /if \(!state\.applied\) await tx\.unsafe\(plan\.body\)/);
  assert.match(source, /if \(!apply\) throw rollback/);
  assert.match(source, /insert into supabase_migrations\.schema_migrations/);
  assert.match(source, /if \(apply\) await tx`notify pgrst,'reload schema'`/);
  assert.match(source, /k\.conrelid.*chat|k\.conrelid[\s\S]*tables/);
  assert.doesNotMatch(source, /process\.env\.[A-Z_]+\s*=|set_config\(|auth\.admin|createUser\(/);
});

const pglitePath = resolve('artifacts/facade-db-validation/node_modules/@electric-sql/pglite/dist/index.js');
test('PostgreSQL preservation fingerprints permit only new chat identity sequences and foreign-key triggers', { skip: existsSync(pglitePath) ? false : 'Optional repository-local PGlite is unavailable.' }, async () => {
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
      insert into public.existing_business(description) values('Synthetic protected fixture');
      create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
      create table storage.objects(id uuid primary key,bucket_id text,name text);
      alter table storage.objects enable row level security;
      create table supabase_migrations.schema_migrations(version text primary key,name text,statements text[]);
      create publication supabase_realtime;
      insert into auth.users values('11111111-1111-4111-8111-111111111111');
      insert into public.profiles values('11111111-1111-4111-8111-111111111111','Synthetic administrator','fixture','Admin',true,'Active');
    `);
    const tx = async (strings, ...values) => (await db.query(strings.reduce((text, part, index) => text + part + (index < values.length ? '$' + (index + 1) : ''), ''), values)).rows;
    tx.unsafe = async query => (await db.query(query)).rows;
    const plan = employeeChatPlan(), before = await employeeChatProtectedState(tx, plan);
    await db.exec(plan.source);
    const after = await employeeChatProtectedState(tx, plan);
    assert.deepEqual(after, before, 'Only new chat objects may be excluded; existing rows/schema stay identical');
    const installed = await verifyEmployeeChatInstalled(tx, plan);
    assert.equal(installed.tables, 9); assert.equal(installed.realtimeTables, 3); assert.equal(installed.privateBucketVerified, true);
    await db.exec(`update public.existing_business set description='Unexpected change'`);
    assert.notEqual((await employeeChatProtectedState(tx, plan)).records, before.records, 'Real existing business changes must still be detected');
  } finally { await db.close(); }
});
