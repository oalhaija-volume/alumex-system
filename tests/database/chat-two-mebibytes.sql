-- Run after the isolated pre-migration fixtures in chat-two-mebibytes.test.mjs.
begin;
do $$ begin
  assert (select file_bytes=2097152 and voice_bytes=2097152 and voice_seconds=90 from public.chat_settings),'Migration must cap new files without changing configured voice duration';
  assert (select not public and file_size_limit=2097152 and allowed_mime_types is null from storage.buckets where id='employee-chat'),'All file types must remain private under the 2 MiB upload cap';
  assert (select count(*) from public.chat_attachments where bytes=5242880)=5,'Pre-existing 5 MiB rows must survive the migration';
  assert (select column_default='2097152' from information_schema.columns where table_schema='public' and table_name='chat_settings' and column_name='file_bytes');
  assert (select column_default='2097152' from information_schema.columns where table_schema='public' and table_name='chat_settings' and column_name='voice_bytes');
  begin update public.chat_settings set file_bytes=2097153; raise exception using errcode='ZX001',message='Database accepted oversized file setting'; exception when check_violation then null; end;
  begin update public.chat_settings set voice_bytes=2097153; raise exception using errcode='ZX001',message='Database accepted oversized voice setting'; exception when check_violation then null; end;
end $$;

set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub',(select value::text from chat_two_mib_state where key='alice'),true);
do $$ declare conversation uuid:=(select value from chat_two_mib_state where key='conversation'); item jsonb; state jsonb; label text; mime text; kind text; duration integer; bytes integer; begin
  item:=public.chat_send(conversation,(select value from chat_two_mib_state where key='old_client'),'',array[(select value from chat_two_mib_state where key='old_file'),(select value from chat_two_mib_state where key='old_voice')]);
  assert item->>'id'=(select value::text from chat_two_mib_state where key='old_message'),'Retry of a previously sent 5 MiB message must remain idempotent';
  assert (item->'attachments'->0->>'bytes')::integer=5242880;
  assert (public.chat_attachment_access((select value from chat_two_mib_state where key='old_file'))->>'bytes')::integer=5242880,'Saved 5 MiB files remain downloadable';
  assert public.chat_attachment_access((select value from chat_two_mib_state where key='old_voice'))->>'kind'='voice','Saved 5 MiB voice notes remain playable';
  assert jsonb_array_length(public.chat_history(conversation)->'messages')=1;
  foreach label in array array['stale_file','stale_voice'] loop
    begin perform public.chat_send(conversation,gen_random_uuid(),'',array[(select value from chat_two_mib_state where key=label)]); raise exception using errcode='ZX001',message='Previously ready oversized attachment linked to a new message'; exception when insufficient_privilege then null; end;
  end loop;
  begin perform public.chat_reserve_attachment(conversation,'too-large.bin',2097153,'application/octet-stream','file'); raise exception using errcode='ZX001',message='2 MiB plus one byte accepted'; exception when invalid_parameter_value then null; end;
  begin perform public.chat_reserve_attachment(conversation,'too-large.webm',2097153,'audio/webm','voice',1); raise exception using errcode='ZX001',message='Oversized voice accepted'; exception when invalid_parameter_value then null; end;
  for label,mime,kind,duration,bytes in values
    ('exact_file','application/octet-stream','file',null::integer,2097152),
    ('exact_voice','audio/webm','voice',1000,2097152),
    ('pdf','application/pdf','file',null::integer,64),
    ('jpeg','image/jpeg','image',null::integer,64),
    ('zip','application/zip','file',null::integer,64),
    ('docx','application/vnd.openxmlformats-officedocument.wordprocessingml.document','file',null::integer,64),
    ('html','text/html','file',null::integer,64),
    ('svg','image/svg+xml','file',null::integer,64),
    ('ogg','audio/ogg','voice',1000,64),
    ('m4a','audio/mp4','voice',1000,64)
  loop
    item:=public.chat_reserve_attachment(conversation,label,bytes,mime,kind,duration);
    insert into chat_two_mib_state values(label,(item->>'id')::uuid);
  end loop;
  state:=public.chat_bootstrap()->'conversations'->0;
  assert state->'last_incoming_id'='null'::jsonb and (state->>'last_incoming_seq')::bigint=0,'Own historical message must not become an incoming notification';
  assert (state->>'unread_count')::integer=0;
  begin perform public.chat_start((select value from chat_two_mib_state where key='owner')); raise exception using errcode='ZX001',message='Hidden owner became a contact'; exception when insufficient_privilege then null; end;
  assert not exists(select 1 from jsonb_array_elements(public.chat_contacts('')) p where p->>'id'=(select value::text from chat_two_mib_state where key='owner'));
  assert not exists(select 1 from jsonb_array_elements(public.chat_bootstrap()->'conversations') c where c->'peer'->>'id'=(select value::text from chat_two_mib_state where key='owner')),'Previously saved owner pair must not expose incoming cursors';
end $$;

set local role service_role;
select set_config('request.jwt.claim.role','service_role',true);
do $$ declare label text; mime text; kind text; duration integer; bytes integer; begin
  begin perform public.chat_finalize_uploaded_attachment((select value from chat_two_mib_state where key='old_pending'),(select value from chat_two_mib_state where key='alice'),'old_pending',5242880,'application/octet-stream','file'); raise exception using errcode='ZX001',message='Pre-migration oversized pending upload finalized'; exception when invalid_parameter_value then null; end;
  begin perform public.chat_finalize_uploaded_attachment((select value from chat_two_mib_state where key='boundary_pending'),(select value from chat_two_mib_state where key='alice'),'boundary_pending',2097153,'application/octet-stream','file'); raise exception using errcode='ZX001',message='2 MiB plus one byte finalized'; exception when invalid_parameter_value then null; end;
  for label,mime,kind,duration,bytes in values
    ('exact_file','application/octet-stream','file',null::integer,2097152),
    ('exact_voice','audio/webm','voice',1000,2097152),
    ('pdf','application/pdf','file',null::integer,64),
    ('jpeg','image/jpeg','image',null::integer,64),
    ('zip','application/zip','file',null::integer,64),
    ('docx','application/vnd.openxmlformats-officedocument.wordprocessingml.document','file',null::integer,64),
    ('html','text/html','file',null::integer,64),
    ('svg','image/svg+xml','file',null::integer,64),
    ('ogg','audio/ogg','voice',1000,64),
    ('m4a','audio/mp4','voice',1000,64)
  loop
    perform public.chat_finalize_uploaded_attachment((select value from chat_two_mib_state where key=label),(select value from chat_two_mib_state where key='alice'),label,bytes,mime,kind,duration);
  end loop;
end $$;

set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub',(select value::text from chat_two_mib_state where key='alice'),true);
do $$ declare item jsonb; conversation uuid:=(select value from chat_two_mib_state where key='conversation'); begin
  item:=public.chat_send(conversation,gen_random_uuid(),'',array[(select value from chat_two_mib_state where key='exact_file'),(select value from chat_two_mib_state where key='exact_voice')]);
  assert jsonb_array_length(item->'attachments')=2,'Exact 2 MiB file and voice uploads must send successfully';
  assert (public.chat_attachment_access((select value from chat_two_mib_state where key='exact_file'))->>'bytes')::integer=2097152;
  perform public.chat_send(conversation,gen_random_uuid(),'',array[(select value from chat_two_mib_state where key='pdf'),(select value from chat_two_mib_state where key='jpeg'),(select value from chat_two_mib_state where key='zip'),(select value from chat_two_mib_state where key='docx')]);
  perform public.chat_send(conversation,gen_random_uuid(),'',array[(select value from chat_two_mib_state where key='html'),(select value from chat_two_mib_state where key='svg'),(select value from chat_two_mib_state where key='ogg'),(select value from chat_two_mib_state where key='m4a')]);
  assert (public.chat_bootstrap()->'conversations'->0->>'last_incoming_seq')::bigint=0,'Own sends must not advance the incoming cursor';
end $$;

select set_config('request.jwt.claim.sub',(select value::text from chat_two_mib_state where key='admin'),true);
do $$ declare item jsonb; conversation uuid:=(select value from chat_two_mib_state where key='conversation'); begin
  assert public.chat_admin_limits(2097152,2097152,90)->>'fileBytes'='2097152';
  begin perform public.chat_admin_limits(2097153,2097152,90); raise exception using errcode='ZX001',message='Admin raised file limit beyond 2 MiB'; exception when invalid_parameter_value then null; end;
  begin perform public.chat_admin_limits(2097152,2097153,90); raise exception using errcode='ZX001',message='Admin raised voice limit beyond 2 MiB'; exception when invalid_parameter_value then null; end;
  assert jsonb_array_length(public.chat_monitor_history(conversation)->'messages')=4;
  assert (public.chat_attachment_access((select value from chat_two_mib_state where key='old_file'),true)->>'bytes')::integer=5242880,'Monitoring must preserve access to historical oversized files';
  assert (public.chat_bootstrap()->'conversations'->0->>'unread_count')::integer=4,'Monitoring must not alter the participant read receipt';
  perform public.chat_read(conversation,4);
  item:=public.chat_send(conversation,gen_random_uuid(),'Support reply');
  insert into chat_two_mib_state values('incoming',(item->>'id')::uuid);
end $$;

select set_config('request.jwt.claim.sub',(select value::text from chat_two_mib_state where key='alice'),true);
do $$ declare state jsonb; conversation uuid:=(select value from chat_two_mib_state where key='conversation'); begin
  state:=public.chat_bootstrap()->'conversations'->0;
  assert state->>'last_incoming_id'=(select value::text from chat_two_mib_state where key='incoming') and (state->>'last_incoming_seq')::bigint=5,'Peer send must advance the incoming cursor';
  assert (state->>'unread_count')::integer=1 and (state->>'peer_read_seq')::integer=4;
  perform public.chat_read(conversation,5);
  state:=public.chat_bootstrap()->'conversations'->0;
  assert state->>'last_incoming_id'=(select value::text from chat_two_mib_state where key='incoming') and (state->>'last_incoming_seq')::bigint=5 and (state->>'unread_count')::integer=0,'Viewing the message changes only read state';
  perform public.chat_send(conversation,gen_random_uuid(),'Own reply');
  assert (public.chat_bootstrap()->'conversations'->0->>'last_incoming_seq')::bigint=5,'Replying must not create another incoming notification';
end $$;

select set_config('request.jwt.claim.sub',(select value::text from chat_two_mib_state where key='admin'),true);
select public.chat_read((select value from chat_two_mib_state where key='conversation'),6);
select public.chat_admin_contact((select value from chat_two_mib_state where key='alice'),(select value from chat_two_mib_state where key='bob'),false);
select set_config('request.jwt.claim.sub',(select value::text from chat_two_mib_state where key='alice'),true);
do $$ begin
  assert (public.chat_bootstrap()->'conversations'->0->>'last_incoming_seq')::bigint=5,'Peer read receipt must not advance the incoming cursor';
  begin perform public.chat_send((select value from chat_two_mib_state where key='revoked_conversation'),gen_random_uuid(),'Blocked'); raise exception using errcode='ZX001',message='Revoked contact sent a message'; exception when insufficient_privilege then null; end;
  begin perform public.chat_reserve_attachment((select value from chat_two_mib_state where key='revoked_conversation'),'blocked.dat',1,'application/octet-stream','file'); raise exception using errcode='ZX001',message='Revoked contact reserved an upload'; exception when insufficient_privilege then null; end;
end $$;

select set_config('request.jwt.claim.sub',(select value::text from chat_two_mib_state where key='admin'),true);
do $$ declare item jsonb; begin
  item:=public.chat_send((select value from chat_two_mib_state where key='conversation'),gen_random_uuid(),'Second incoming reply');
  update chat_two_mib_state set value=(item->>'id')::uuid where key='incoming';
end $$;
select set_config('request.jwt.claim.sub',(select value::text from chat_two_mib_state where key='alice'),true);
do $$ declare state jsonb:=public.chat_bootstrap()->'conversations'->0; begin
  assert state->>'last_incoming_id'=(select value::text from chat_two_mib_state where key='incoming') and (state->>'last_incoming_seq')::bigint=7,'A subsequent peer message must advance both incoming cursor fields';
  assert (state->>'unread_count')::integer=1;
end $$;

select set_config('request.jwt.claim.sub',(select value::text from chat_two_mib_state where key='outsider'),true);
do $$ begin
  assert jsonb_array_length(public.chat_bootstrap()->'conversations')=0,'Incoming cursors must not expose foreign conversations';
  begin perform public.chat_attachment_access((select value from chat_two_mib_state where key='old_file')); raise exception using errcode='ZX001',message='Outsider accessed historical file'; exception when insufficient_privilege then null; end;
  begin perform public.chat_monitor_history((select value from chat_two_mib_state where key='conversation')); raise exception using errcode='ZX001',message='Employee used monitoring endpoint'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub',(select value::text from chat_two_mib_state where key='owner'),true);
do $$ begin
  assert jsonb_array_length(public.chat_bootstrap()->'conversations')=0,'Hidden owner must not gain employee conversations or incoming cursors';
  assert jsonb_array_length(public.chat_contacts(''))=0,'Hidden owner must not gain employee contacts';
end $$;
rollback;
