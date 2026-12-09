import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { employeeChatPlan, employeeChatArguments } from '../scripts/apply-employee-chat-migration.mjs';
import { adminSupportPlan } from '../scripts/apply-chat-admin-support-migration.mjs';
import { generalFilesPlan } from '../scripts/apply-chat-general-files-migration.mjs';
import { twoMiBPlan, reviewedTwoMiBSha, twoMiBProtectedState, twoMiBReplacementMetadata, verifyTwoMiBInstalled, inspectTwoMiB } from '../scripts/apply-chat-two-mebibytes-migration.mjs';

test('two-mebibyte planning pins the complete migration chain and leaves the environment unchanged', () => {
  const environment = JSON.stringify(process.env), plan = twoMiBPlan();
  assert.equal(plan.version, '20261210040000'); assert.equal(plan.name, 'chat_two_mebibytes');
  assert.match(reviewedTwoMiBSha, /^[a-f0-9]{64}$/);
  assert.equal(createHash('sha256').update(plan.source).digest('hex'), reviewedTwoMiBSha);
  assert.equal(employeeChatPlan().sha256, 'e7080f49148ab1fcedfa09f4d6fffaac49f616f113b770d26fd970fb792b183d');
  assert.equal(adminSupportPlan().sha256, 'd5ebc71a55cdf4e801c85f72dad7d4949b8cd32d649ec92c754dc3e76fd6fb66');
  assert.equal(generalFilesPlan().sha256, 'c0542335e7cc4c536237bc0b5cb04a84418c25e2f673863247b3445ad82537d1');
  assert.deepEqual(plan.routines.map(item => item.name).sort(), ['chat_admin_limits', 'chat_bootstrap', 'chat_send']);
  assert.doesNotMatch(plan.body, /^\s*(begin|commit|rollback);/im);
  assert.equal(JSON.stringify(process.env), environment);
  assert.throws(() => employeeChatArguments(['--apply']), /reviewed/);
  assert.deepEqual(employeeChatArguments(['--apply', `--sha=${reviewedTwoMiBSha}`]), { apply: true, inspect: false, sha: reviewedTwoMiBSha });
});

test('two-mebibyte rollout rehearses under a lock and reloads the API schema only on commit', () => {
  const source = readFileSync(new URL('../scripts/apply-chat-two-mebibytes-migration.mjs', import.meta.url), 'utf8');
  assert.match(source, /isolation level repeatable read/);
  assert.match(source, /pg_advisory_xact_lock/);
  assert.match(source, /if \(!apply\) throw rollback/);
  assert.match(source, /if \(apply\) await tx`notify pgrst,'reload schema'`/);
  assert.match(source, /const rehearsal = await execute\(false\), applied = options\.apply \? await execute\(true\)/);
  assert.match(source, /Existing messages, files, business records/);
  assert.match(source, /helperSecurityUnchanged: true/);
  assert.doesNotMatch(source, /process\.env\.[A-Z_]+\s*=|auth\.admin|createUser\(|insert into public\.chat_/);
});

const pglitePath = resolve('artifacts/facade-db-validation/node_modules/@electric-sql/pglite/dist/index.js');
test('PostgreSQL two-mebibyte rollout preserves 72 tables, historical large files, all four ledgers and private RPC grants', { skip: existsSync(pglitePath) ? false : 'Optional repository-local PGlite is unavailable.' }, async () => {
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
      do $$ begin for i in 1..61 loop
        execute format('create table public.protected_business_%s(id integer primary key,description text)',lpad(i::text,2,'0'));
        execute format('insert into public.protected_business_%s values(1,%L)',lpad(i::text,2,'0'),'Synthetic protected business record');
      end loop; end $$;
      create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
      create table storage.objects(id uuid primary key,bucket_id text,name text,metadata jsonb);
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
    const prior = [employeeChatPlan(), adminSupportPlan(), generalFilesPlan()], plan = twoMiBPlan();
    const record = async migration => db.query('insert into supabase_migrations.schema_migrations(version,name,statements) values($1,$2,$3::text[])', [migration.version, migration.name, [migration.body]]);
    for (const previous of prior) { await db.exec(previous.source); await record(previous); }
    await db.exec(`
      insert into public.chat_conversations(id,user_low,user_high,last_seq,last_message_at) values('33333333-3333-4333-8333-333333333333','11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222',1,'2026-12-10T09:00:00Z');
      insert into public.chat_participants(conversation_id,user_id,read_seq,read_at) values
        ('33333333-3333-4333-8333-333333333333','11111111-1111-4111-8111-111111111111',1,'2026-12-10T09:01:00Z'),
        ('33333333-3333-4333-8333-333333333333','22222222-2222-4222-8222-222222222222',0,null);
      insert into public.chat_messages(id,conversation_id,seq,sender_id,client_id,body) values('44444444-4444-4444-8444-444444444444','33333333-3333-4333-8333-333333333333',1,'11111111-1111-4111-8111-111111111111','55555555-5555-4555-8555-555555555555','Synthetic saved message');
      insert into public.chat_attachments(id,conversation_id,owner_id,message_id,object_path,name,bytes,mime,kind,status) values('77777777-7777-4777-8777-777777777777','33333333-3333-4333-8333-333333333333','11111111-1111-4111-8111-111111111111','44444444-4444-4444-8444-444444444444','synthetic/legacy-large','legacy-archive.zip',5242880,'application/octet-stream','file','ready');
      insert into storage.objects values('66666666-6666-4666-8666-666666666666','employee-chat','synthetic/legacy-large','{"size":5242880,"mimetype":"application/octet-stream"}');
      insert into storage.buckets values('synthetic-business','synthetic-business',false,7340032,array['application/pdf']);
      insert into storage.objects values('88888888-8888-4888-8888-888888888888','synthetic-business','unrelated/existing','{"size":42}');
      update public.chat_settings set voice_seconds=90;
    `);
    assert.equal((await inspectTwoMiB(tx, plan)).applied, false);
    const before = await twoMiBProtectedState(tx, plan), metadata = await twoMiBReplacementMetadata(tx);
    assert.equal(before.tables, 72);
    assert.deepEqual(metadata.map(item => item.proname), ['chat_admin_limits', 'chat_bootstrap', 'chat_send']);
    await db.exec(plan.source);
    assert.deepEqual(await twoMiBProtectedState(tx, plan), before, 'Only two settings fields, their constraints/defaults and the private bucket size may change');
    assert.deepEqual(await twoMiBReplacementMetadata(tx), metadata, 'Existing RPC identities, grants, volatility and security metadata remain unchanged');
    const installed = await verifyTwoMiBInstalled(tx, plan, true);
    assert.equal(installed.functions, 29); assert.equal(installed.replacedFunctions, 3);
    assert.equal(installed.maximumFileBytes, 2097152); assert.equal(installed.savedLargerAttachmentsPreserved, true);
    assert.equal((await db.query('select voice_seconds from public.chat_settings')).rows[0].voice_seconds, 90);
    await record(plan);
    assert.equal((await inspectTwoMiB(tx, plan)).applied, true);
    const ledgers = await db.query('select version,name,statements from supabase_migrations.schema_migrations order by version');
    assert.deepEqual(ledgers.rows, [...prior, plan].map(item => ({ version: item.version, name: item.name, statements: [item.body] })));

    // Reapplying the exact migration is harmless, including historical files
    // whose bytes exceed the new limit for uploads and unsent attachments.
    await db.exec(plan.source);
    await verifyTwoMiBInstalled(tx, plan, true);
    assert.equal((await inspectTwoMiB(tx, plan)).applied, true);
    assert.deepEqual(await twoMiBProtectedState(tx, plan), before);
    assert.deepEqual(await twoMiBReplacementMetadata(tx), metadata);
    await db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role','authenticated',false)", ['22222222-2222-4222-8222-222222222222']);
    const [saved] = await tx`select public.chat_attachment_access('77777777-7777-4777-8777-777777777777'::uuid,false) attachment`;
    assert.equal(saved.attachment.bytes, 5242880); assert.equal(saved.attachment.object_path, 'synthetic/legacy-large');
    assert.deepEqual(await twoMiBProtectedState(tx, plan), before, 'Reading a historical attachment must not alter messages, read receipts or storage');

    const changed = async (sql, check) => {
      await db.exec('begin');
      try { await db.exec(sql); await check(); } finally { await db.exec('rollback'); }
    };
    for (const migration of [...prior, plan]) {
      await changed(`update supabase_migrations.schema_migrations set statements=array['Synthetic wrong source'] where version='${migration.version}'`, async () => {
        await assert.rejects(inspectTwoMiB(tx, plan), /pinned source/);
      });
    }
    await changed("update public.chat_messages set body='Unexpected synthetic mutation'", async () => {
      assert.notEqual((await twoMiBProtectedState(tx, plan)).records, before.records, 'Saved message contents are protected');
    });
    await changed('update public.chat_participants set read_seq=1 where read_seq=0', async () => {
      assert.notEqual((await twoMiBProtectedState(tx, plan)).records, before.records, 'Employee read state is protected');
    });
    await changed('update public.chat_settings set voice_seconds=91', async () => {
      assert.notEqual((await twoMiBProtectedState(tx, plan)).records, before.records, 'Voice duration is not an authorized settings change');
    });
    await changed("update public.protected_business_61 set description='Unexpected synthetic business change'", async () => {
      assert.notEqual((await twoMiBProtectedState(tx, plan)).records, before.records, 'The last unrelated business table is included');
    });
    for (const assignment of ['public=true', "allowed_mime_types=array['application/pdf']"]) {
      await changed(`update storage.buckets set ${assignment} where id='employee-chat'`, async () => {
        assert.notEqual((await twoMiBProtectedState(tx, plan)).storage, before.storage, 'Only the chat bucket size is masked');
        await assert.rejects(inspectTwoMiB(tx, plan), /private general-file bucket/);
        await assert.rejects(verifyTwoMiBInstalled(tx, plan), /storage configuration/);
      });
    }
    await changed("update storage.objects set metadata='{}' where bucket_id='employee-chat'", async () => {
      assert.notEqual((await twoMiBProtectedState(tx, plan)).storage, before.storage, 'Stored object metadata is preserved');
    });
    await changed("update storage.buckets set file_size_limit=1 where id='synthetic-business'", async () => {
      assert.notEqual((await twoMiBProtectedState(tx, plan)).storage, before.storage, 'Other bucket sizes are never masked');
    });
    for (const signature of ['chat_send(uuid,uuid,text,uuid[])', 'chat_admin_limits(integer,integer,integer)', 'chat_bootstrap()', 'chat_contacts(text)']) {
      await changed(`revoke execute on function public.${signature} from authenticated`, async () => {
        await assert.rejects(inspectTwoMiB(tx, plan), /function body, grants or security/);
      });
    }
    await changed('grant execute on function public.chat_finalize_uploaded_attachment(uuid,uuid,text,integer,text,text,integer) to authenticated', async () => {
      await assert.rejects(inspectTwoMiB(tx, plan), /function body, grants or security/);
    });
    await changed('create or replace function public.chat_active(p_user uuid) returns boolean language sql stable security definer set search_path=public as $$ select false $$', async () => {
      assert.notEqual((await twoMiBProtectedState(tx, plan)).functions, before.functions, 'Unchanged helper functions retain their complete fingerprint');
      await assert.rejects(inspectTwoMiB(tx, plan), /function body, grants or security/);
    });
    assert.deepEqual(await twoMiBProtectedState(tx, plan), before);
    assert.deepEqual(await twoMiBReplacementMetadata(tx), metadata);
    await verifyTwoMiBInstalled(tx, plan, true);
  } finally { await db.close(); }
});
