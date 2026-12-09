import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';

const historical = [
  ['20261210010000_employee_chat.sql', 'e7080f49148ab1fcedfa09f4d6fffaac49f616f113b770d26fd970fb792b183d'],
  ['20261210020000_chat_admin_support.sql', 'd5ebc71a55cdf4e801c85f72dad7d4949b8cd32d649ec92c754dc3e76fd6fb66'],
  ['20261210030000_chat_general_files.sql', 'c0542335e7cc4c536237bc0b5cb04a84418c25e2f673863247b3445ad82537d1'],
];
const migrationPath = path.resolve('supabase/migrations/20261210040000_chat_two_mebibytes.sql');
const fixturePath = path.resolve('tests/database/chat-two-mebibytes.sql');
const pglitePath = path.resolve('artifacts/facade-db-validation/node_modules/@electric-sql/pglite/dist/index.js');
const available = await fs.access(pglitePath).then(() => true, () => false);

test('2 MiB migration preserves all deployed sources and the historical attachment size constraint', async () => {
  for (const [name, digest] of historical) {
    assert.equal(createHash('sha256').update(await fs.readFile(path.resolve('supabase/migrations', name))).digest('hex'), digest);
  }
  const source = await fs.readFile(migrationPath, 'utf8');
  assert.match(source, /file_size_limit=2097152/);
  assert.match(source, /file_bytes set default 2097152/);
  assert.match(source, /voice_bytes set default 2097152/);
  assert.doesNotMatch(source, /(?:alter table public\.chat_attachments|delete from|drop table|create policy|update public\.profiles)/i);
});

test('PostgreSQL enforces 2 MiB for new files, retains 5 MiB history, and exposes only incoming notification cursors', { skip: available ? false : 'Optional repository-local PGlite is unavailable; use a disposable PostgreSQL database.' }, async () => {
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
    for (const [name] of historical) await db.exec(await fs.readFile(path.resolve('supabase/migrations', name), 'utf8'));
    // Seed actual 5 MiB messages and unfinished uploads through the old RPCs
    // before applying the new migration, rather than manufacturing old rows later.
    await db.exec(`
      create temporary table chat_two_mib_state(key text primary key,value uuid);
      grant all on chat_two_mib_state to authenticated,service_role;
      do $$ declare label text; employee uuid; begin
        foreach label in array array['admin','alice','bob','outsider','owner'] loop
          employee:=gen_random_uuid();
          insert into auth.users values(employee,employee::text||'@example.invalid');
          insert into public.profiles values(employee,employee::text||'@example.invalid','Two MiB fixture '||label,'two_mib_'||label,
            (case when label='admin' then 'Admin' when label='owner' then 'Company Owner' else 'Indoor Sales' end)::public.app_role,true,'Active');
          insert into chat_two_mib_state values(label,employee);
        end loop;
      end $$;
      set role authenticated;
      select set_config('request.jwt.claim.role','authenticated',false);
      select set_config('request.jwt.claim.sub',(select value::text from chat_two_mib_state where key='admin'),false);
      select public.chat_admin_monitor(auth.uid(),true);
      select public.chat_admin_contact((select value from chat_two_mib_state where key='alice'),(select value from chat_two_mib_state where key='bob'),true);
      select set_config('request.jwt.claim.sub',(select value::text from chat_two_mib_state where key='alice'),false);
      do $$ declare conversation uuid; item jsonb; label text; begin
        conversation:=(public.chat_start((select value from chat_two_mib_state where key='admin'))->>'id')::uuid;
        insert into chat_two_mib_state values('conversation',conversation),('old_client',gen_random_uuid());
        foreach label in array array['old_file','stale_file','old_pending','old_voice','stale_voice'] loop
          item:=public.chat_reserve_attachment(conversation,label,5242880,
            case when label like '%voice' then 'audio/webm' else 'application/octet-stream' end,
            case when label like '%voice' then 'voice' else 'file' end,
            case when label like '%voice' then 1 else null end);
          insert into chat_two_mib_state values(label,(item->>'id')::uuid);
        end loop;
        item:=public.chat_reserve_attachment(conversation,'boundary_pending',2097153,'application/octet-stream','file');
        insert into chat_two_mib_state values('boundary_pending',(item->>'id')::uuid);
        insert into chat_two_mib_state values('revoked_conversation',(public.chat_start((select value from chat_two_mib_state where key='bob'))->>'id')::uuid);
      end $$;
      set role service_role;
      select set_config('request.jwt.claim.role','service_role',false);
      do $$ declare label text; begin
        foreach label in array array['old_file','stale_file','old_voice','stale_voice'] loop
          perform public.chat_finalize_uploaded_attachment((select value from chat_two_mib_state where key=label),(select value from chat_two_mib_state where key='alice'),label,5242880,
            case when label like '%voice' then 'audio/webm' else 'application/octet-stream' end,
            case when label like '%voice' then 'voice' else 'file' end,
            case when label like '%voice' then 1000 else null end);
        end loop;
      end $$;
      set role authenticated;
      select set_config('request.jwt.claim.role','authenticated',false);
      do $$ declare item jsonb; begin
        item:=public.chat_send((select value from chat_two_mib_state where key='conversation'),(select value from chat_two_mib_state where key='old_client'),'',
          array[(select value from chat_two_mib_state where key='old_file'),(select value from chat_two_mib_state where key='old_voice')]);
        insert into chat_two_mib_state values('old_message',(item->>'id')::uuid);
      end $$;
      reset role;
      do $$ declare conversation uuid; alice uuid:=(select value from chat_two_mib_state where key='alice'); owner uuid:=(select value from chat_two_mib_state where key='owner'); begin
        -- A formerly ordinary employee could later become Company Owner.
        insert into public.chat_conversations(user_low,user_high) values(least(alice,owner),greatest(alice,owner)) returning id into conversation;
        insert into public.chat_participants(conversation_id,user_id) values(conversation,alice),(conversation,owner);
      end $$;
      update public.chat_attachments set created_at=clock_timestamp()-interval '2 minutes';
      update public.chat_settings set voice_seconds=90;
    `);
    const replaced = ['chat_admin_limits', 'chat_send', 'chat_bootstrap'];
    const metadata = async () => (await db.query(`select p.oid,p.proname,p.proacl::text grants,p.prosecdef,p.provolatile,p.proconfig from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname=any($1::text[]) order by p.proname`, [replaced])).rows;
    const fingerprint = async () => (await db.query(`select (select jsonb_agg(to_jsonb(a) order by id) from public.chat_attachments a) attachments,(select jsonb_agg(to_jsonb(m) order by id) from public.chat_messages m) messages,(select jsonb_agg(to_jsonb(p) order by conversation_id,user_id) from public.chat_participants p) participants`)).rows;
    const beforeMetadata = await metadata(), beforeData = await fingerprint();
    await db.exec(await fs.readFile(migrationPath, 'utf8'));
    assert.deepEqual(await metadata(), beforeMetadata, 'Replaced functions preserve identity, ACL and security settings');
    assert.deepEqual(await fingerprint(), beforeData, 'Existing attachment rows, messages and read state stay unchanged');
    await db.exec(await fs.readFile(fixturePath, 'utf8'));
    assert.deepEqual(await fingerprint(), beforeData, 'Verification fixture rolls back its message, attachment and receipt changes');
  } finally { await db.close(); }
});
