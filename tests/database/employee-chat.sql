-- Synthetic fixtures only. Never run against production; all rows roll back.
begin;
create temporary table chat_test_state(key text primary key,value uuid);
grant all on chat_test_state to authenticated,service_role;
grant select on storage.objects to authenticated;
-- A legacy permissive policy cannot override the new restrictive bucket guard.
create policy chat_fixture_broad_storage on storage.objects for select to authenticated using(true);
insert into storage.objects(id,bucket_id,name) values(gen_random_uuid(),'employee-chat','chat-fixture-private.pdf');
do $$ declare employee uuid; label text; begin
  foreach label in array array['admin','alice','bob','outsider','owner'] loop
    employee:=gen_random_uuid();
    insert into auth.users(id,email) values(employee,employee::text||'@example.invalid');
    insert into public.profiles(id,email,full_name,username,role,is_active,status)
      values(employee,employee::text||'@example.invalid','Chat fixture '||label,'chat_'||label,
        (case when label='admin' then 'Admin' when label='owner' then 'Company Owner' else 'Indoor Sales' end)::public.app_role,true,'Active')
      on conflict(id) do update set full_name=excluded.full_name,username=excluded.username,role=excluded.role,is_active=true,status='Active';
    insert into chat_test_state values(label,employee);
  end loop;
end $$;

set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub',(select value::text from chat_test_state where key='admin'),true);
do $$ declare a uuid:=(select value from chat_test_state where key='alice'); b uuid:=(select value from chat_test_state where key='bob'); owner uuid:=(select value from chat_test_state where key='owner'); begin
  assert public.chat_can_manage();
  -- Admin profile alone is not an implicit monitoring bypass.
  assert not public.chat_can_monitor();
  perform public.chat_admin_monitor(auth.uid(),true);
  perform public.chat_admin_contact(a,b,true);
  begin
    perform public.chat_admin_contact(a,owner,true);
    raise exception using errcode='ZX001',message='Owner contact grant was accepted';
  exception when insufficient_privilege then null; end;
end $$;

select set_config('request.jwt.claim.sub',(select value::text from chat_test_state where key='alice'),true);
do $$ declare b uuid:=(select value from chat_test_state where key='bob'); conversation uuid; payload jsonb; retry jsonb; client uuid:=gen_random_uuid(); begin
  assert jsonb_array_length(public.chat_contacts(''))=1;
  assert public.chat_contacts('owner')='[]'::jsonb;
  assert public.chat_contacts('outsider')='[]'::jsonb;
  assert not exists(select 1 from storage.objects where bucket_id='employee-chat'),'Legacy storage policy exposed private attachments';
  conversation:=(public.chat_start(b)->>'id')::uuid;
  insert into chat_test_state values('conversation',conversation);
  assert (public.chat_start(b)->>'id')::uuid=conversation, 'Repeated creation must reuse pair';
  payload:=public.chat_send(conversation,client,'hello <script>alert(1)</script>','{}');
  retry:=public.chat_send(conversation,client,'hello <script>alert(1)</script>','{}');
  assert payload=retry,'Retry must return the same message';
  assert payload->>'sender_id'=auth.uid()::text;
  assert (payload->>'seq')::bigint=1;
  assert jsonb_array_length(public.chat_history(conversation)->'messages')=1;
  begin
    perform public.chat_start((select value from chat_test_state where key='owner'));
    raise exception using errcode='ZX001',message='Direct owner conversation accepted';
  exception when insufficient_privilege then null; end;
  begin
    perform public.chat_start((select value from chat_test_state where key='outsider'));
    raise exception using errcode='ZX001',message='Unapproved conversation accepted';
  exception when insufficient_privilege then null; end;
  begin
    perform public.chat_monitor_list();
    raise exception using errcode='ZX001',message='Employee monitoring accepted';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.chat_messages(conversation_id,seq,sender_id,client_id,body) values(conversation,10,auth.uid(),gen_random_uuid(),'forged');
    raise exception using errcode='ZX001',message='Direct message write accepted';
  exception when insufficient_privilege then null; end;
end $$;

select set_config('request.jwt.claim.sub',(select value::text from chat_test_state where key='bob'),true);
do $$ declare conversation uuid:=(select value from chat_test_state where key='conversation'); a uuid:=(select value from chat_test_state where key='alice'); item jsonb; begin
  assert (public.chat_start(a)->>'id')::uuid=conversation,'Opposite initiator must reuse pair';
  assert (public.chat_bootstrap()->>'unreadCount')::bigint=1;
  assert (public.chat_history(conversation)->>'peer_read_seq')::bigint=0;
  -- Reopening and refreshing do not mark read until the explicit view action.
  perform public.chat_history(conversation);
  assert (public.chat_bootstrap()->>'unreadCount')::bigint=1;
  perform public.chat_read(conversation,1);
  assert (public.chat_bootstrap()->>'unreadCount')::bigint=0;
  item:=public.chat_send(conversation,gen_random_uuid(),'reply','{}');
  assert (item->>'seq')::bigint=2;
  assert (public.chat_history(conversation,null,1)->>'hasMore')::boolean;
  assert (public.chat_history(conversation,2,1)->'messages'->0->>'seq')::bigint=1;
  item:=public.chat_reserve_attachment(conversation,'drawing.pdf',100,'application/pdf','file');
  insert into chat_test_state values('attachment',(item->>'id')::uuid);
  assert item->>'object_path'=conversation::text||'/'||(item->>'id');
  begin
    perform public.chat_finalize_attachment((item->>'id')::uuid,auth.uid());
    raise exception using errcode='ZX001',message='Client upload finalization accepted';
  exception when insufficient_privilege then null; end;
  begin
    perform public.chat_reserve_attachment(conversation,'large.pdf',3670017,'application/pdf','file');
    raise exception using errcode='ZX001',message='Oversize attachment accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.chat_reserve_attachment(conversation,'bad.exe',100,'application/x-msdownload','file');
    raise exception using errcode='ZX001',message='Unsupported attachment accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.chat_reserve_attachment(conversation,'voice.webm',100,'audio/webm','voice',120001);
    raise exception using errcode='ZX001',message='Long voice accepted';
  exception when invalid_parameter_value then null; end;
end $$;

set local role service_role;
select set_config('request.jwt.claim.role','service_role',true);
select public.chat_finalize_attachment((select value from chat_test_state where key='attachment'),(select value from chat_test_state where key='bob'));
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
do $$ declare conversation uuid:=(select value from chat_test_state where key='conversation'); attachment uuid:=(select value from chat_test_state where key='attachment'); begin
  perform public.chat_send(conversation,gen_random_uuid(),'',array[attachment]);
  assert public.chat_attachment_access(attachment)->>'name'='drawing.pdf';
end $$;

select set_config('request.jwt.claim.sub',(select value::text from chat_test_state where key='outsider'),true);
do $$ declare conversation uuid:=(select value from chat_test_state where key='conversation'); attachment uuid:=(select value from chat_test_state where key='attachment'); begin
  assert public.chat_contacts('')='[]'::jsonb;
  assert public.chat_bootstrap()->'conversations'='[]'::jsonb;
  assert not exists(select 1 from public.chat_conversations where id=conversation),'Conversation RLS leaked rows';
  assert not exists(select 1 from public.chat_messages where conversation_id=conversation),'Message RLS leaked rows';
  assert not exists(select 1 from public.chat_attachments where id=attachment),'Attachment RLS leaked rows';
  begin perform public.chat_history(conversation); raise exception using errcode='ZX001',message='Unauthorized history accepted'; exception when insufficient_privilege then null; end;
  begin perform public.chat_send(conversation,gen_random_uuid(),'intrusion','{}'); raise exception using errcode='ZX001',message='Unauthorized send accepted'; exception when insufficient_privilege then null; end;
  begin perform public.chat_attachment_access(attachment); raise exception using errcode='ZX001',message='Unauthorized attachment accepted'; exception when insufficient_privilege then null; end;
  begin perform public.chat_attachment_access(attachment,true); raise exception using errcode='ZX001',message='Unauthorized monitored attachment accepted'; exception when insufficient_privilege then null; end;
  begin perform public.chat_admin_settings(); raise exception using errcode='ZX001',message='Unauthorized settings accepted'; exception when insufficient_privilege then null; end;
end $$;

select set_config('request.jwt.claim.sub',(select value::text from chat_test_state where key='admin'),true);
do $$ declare conversation uuid:=(select value from chat_test_state where key='conversation'); attachment uuid:=(select value from chat_test_state where key='attachment'); begin
  assert public.chat_can_monitor();
  assert not exists(select 1 from public.chat_messages where conversation_id=conversation),'Monitor direct read bypassed audit';
  assert jsonb_array_length(public.chat_monitor_list('Chat fixture alice')->'conversations')=1;
  assert jsonb_array_length(public.chat_monitor_history(conversation)->'messages')=3;
  assert public.chat_attachment_access(attachment,true)->>'name'='drawing.pdf';
  perform public.chat_admin_contact((select value from chat_test_state where key='alice'),(select value from chat_test_state where key='bob'),false);
end $$;

select set_config('request.jwt.claim.sub',(select value::text from chat_test_state where key='alice'),true);
do $$ declare conversation uuid:=(select value from chat_test_state where key='conversation'); attachment uuid:=(select value from chat_test_state where key='attachment'); begin
  assert (public.chat_bootstrap()->>'unreadCount')::bigint=2,'Monitoring must not change unread state';
  assert (public.chat_history(conversation)->>'peer_read_seq')::bigint=1,'Monitoring must not change participant receipt';
  assert public.chat_history(conversation)->>'can_send'='false';
  assert jsonb_array_length(public.chat_history(conversation)->'messages')=3,'Revocation must preserve history';
  assert public.chat_attachment_access(attachment)->>'name'='drawing.pdf','Revocation must preserve existing files';
  assert public.chat_contacts('')='[]'::jsonb;
  begin perform public.chat_send(conversation,gen_random_uuid(),'blocked','{}'); raise exception using errcode='ZX001',message='Revoked send accepted'; exception when insufficient_privilege then null; end;
  begin perform public.chat_reserve_attachment(conversation,'blocked.jpg',100,'image/jpeg','image'); raise exception using errcode='ZX001',message='Revoked upload accepted'; exception when insufficient_privilege then null; end;
end $$;

select set_config('request.jwt.claim.sub',(select value::text from chat_test_state where key='admin'),true);
do $$ begin
  perform public.chat_admin_contact((select value from chat_test_state where key='alice'),(select value from chat_test_state where key='bob'),true);
  begin perform public.chat_admin_limits(3670017,3145728,120); raise exception using errcode='ZX001',message='Unsafe Vercel size accepted'; exception when invalid_parameter_value then null; end;
  begin perform public.chat_admin_limits(3145728,3145728,301); raise exception using errcode='ZX001',message='Unsafe duration accepted'; exception when invalid_parameter_value then null; end;
  perform public.chat_admin_monitor(auth.uid(),false);
  begin perform public.chat_monitor_history((select value from chat_test_state where key='conversation')); raise exception using errcode='ZX001',message='Revoked monitor accepted'; exception when insufficient_privilege then null; end;
end $$;

select set_config('request.jwt.claim.sub',(select value::text from chat_test_state where key='alice'),true);
do $$ declare conversation uuid:=(select value from chat_test_state where key='conversation'); item jsonb; mime text; begin
  item:=public.chat_reserve_attachment(conversation,'photo.jpg',100,'image/jpeg','image');
  insert into chat_test_state values('jpeg',(item->>'id')::uuid);
  foreach mime in array array['audio/webm','audio/ogg','audio/mp4'] loop
    item:=public.chat_reserve_attachment(conversation,'voice-note',100,mime,'voice',2000);
    insert into chat_test_state values(mime,(item->>'id')::uuid);
  end loop;
  begin perform public.chat_reserve_attachment(conversation,'voice-note',100,'audio/webm','voice',null); raise exception using errcode='ZX001',message='Unknown voice duration accepted'; exception when invalid_parameter_value then null; end;
  item:=public.chat_reserve_attachment(conversation,'orphan.pdf',100,'application/pdf','file');
  insert into chat_test_state values('orphan',(item->>'id')::uuid);
  for i in 1..10 loop
    assert public.chat_begin_upload(conversation)->'limits'->>'fileBytes'='3145728';
  end loop;
  begin perform public.chat_begin_upload(conversation); raise exception using errcode='ZX001',message='Invalid upload attempts were not throttled'; exception when sqlstate 'P0001' then assert sqlerrm='CHAT_RATE_LIMIT'; end;
end $$;

set local role service_role;
select set_config('request.jwt.claim.role','service_role',true);
do $$ declare row record; begin
  for row in select value from chat_test_state where key in('jpeg','audio/webm','audio/ogg','audio/mp4') loop
    perform public.chat_finalize_attachment(row.value,(select value from chat_test_state where key='alice'));
  end loop;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
do $$ declare conversation uuid:=(select value from chat_test_state where key='conversation'); files uuid[]; item jsonb; retry_id uuid:=gen_random_uuid(); begin
  select array_agg(value) into files from chat_test_state where key in('jpeg','audio/webm','audio/ogg','audio/mp4');
  item:=public.chat_send(conversation,retry_id,'files',files);
  assert jsonb_array_length(item->'attachments')=4,'All permitted media kinds must attach';
  assert public.chat_send(conversation,retry_id,'files',files)=item,'Attachment message retries must be idempotent';
  for i in 1..58 loop perform public.chat_send(conversation,gen_random_uuid(),'rate fixture '||i,'{}'); end loop;
  begin perform public.chat_send(conversation,gen_random_uuid(),'throttle','{}'); raise exception using errcode='ZX001',message='Message rate was not throttled'; exception when sqlstate 'P0001' then assert sqlerrm='CHAT_RATE_LIMIT'; end;
  assert public.chat_send(conversation,retry_id,'files',files)=item,'Retry after throttling must remain idempotent';
end $$;

reset role;
update public.chat_attachments set created_at=clock_timestamp()-interval '25 hours' where id=(select value from chat_test_state where key='orphan');
set local role service_role;
select set_config('request.jwt.claim.role','service_role',true);
do $$ declare items jsonb; orphan uuid:=(select value from chat_test_state where key='orphan'); begin
  items:=public.chat_orphan_candidates();
  assert jsonb_array_length(items)=1 and items->0->>'id'=orphan::text,'Cleanup must claim only expired unattached uploads';
  perform public.chat_finish_cleanup(orphan);
end $$;
reset role;
do $$ declare conversation uuid:=(select value from chat_test_state where key='conversation'); admin uuid:=(select value from chat_test_state where key='admin'); begin
  assert (select count(*) from public.chat_conversations where id=conversation)=1;
  assert (select count(*) from public.chat_participants where conversation_id=conversation)=2,'Monitor must never join';
  assert exists(select 1 from public.chat_monitor_audit where admin_id=admin and conversation_id=conversation and action='history');
  assert exists(select 1 from public.chat_monitor_audit where admin_id=admin and conversation_id=conversation and action='attachment');
  assert not has_function_privilege('authenticated','public.chat_message_json(uuid)','execute'),'Private projection RPC exposed';
  assert not has_function_privilege('authenticated','public.chat_finalize_attachment(uuid,uuid)','execute'),'Privileged finalize exposed';
  assert not has_table_privilege('authenticated','public.chat_monitor_audit','select'),'Audit log exposed';
  assert exists(select 1 from storage.buckets where id='employee-chat' and public=false),'Bucket must be private';
  assert not exists(select 1 from public.chat_attachments where id=(select value from chat_test_state where key='orphan')),'Expired orphan must be removed';
  assert exists(select 1 from public.chat_attachments where id=(select value from chat_test_state where key='attachment')),'Cleanup must retain attached files';
  begin
    insert into public.chat_conversations(user_low,user_high)
      select user_low,user_high from public.chat_conversations where id=conversation;
    raise exception using errcode='ZX001',message='Unique pair constraint missing';
  exception when unique_violation then null; end;
  raise notice 'PASS: employee chat permissions, owner hiding, idempotency, pagination, unread/read receipts, attachment security, monitoring/audit and revocation';
end $$;
rollback;
