begin;
create temporary table chat_file_state(key text primary key,value uuid);
grant all on chat_file_state to authenticated,service_role;
do $$ declare label text; employee uuid; begin
  foreach label in array array['admin','alice','bob','outsider','owner'] loop
    employee:=gen_random_uuid();
    insert into auth.users(id,email) values(employee,employee::text||'@example.invalid');
    insert into public.profiles(id,email,full_name,username,role,is_active,status)
      values(employee,employee::text||'@example.invalid','File fixture '||label,'file_'||label,
        (case when label='admin' then 'Admin' when label='owner' then 'Company Owner' else 'Indoor Sales' end)::public.app_role,true,'Active');
    insert into chat_file_state values(label,employee);
  end loop;
  assert (select file_bytes=5242880 and voice_bytes=5242880 and voice_seconds=120 from public.chat_settings),'Default limits must be 5 MiB with unchanged voice duration';
  assert (select not public and file_size_limit=5242880 and allowed_mime_types is null from storage.buckets where id='employee-chat'),'All formats must stay private under the exact bucket cap';
end $$;

set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub',(select value::text from chat_file_state where key='alice'),true);
do $$ declare conversation uuid; item jsonb; begin
  conversation:=(public.chat_start((select value from chat_file_state where key='admin'))->>'id')::uuid;
  insert into chat_file_state values('conversation',conversation);
  item:=public.chat_reserve_attachment(conversation,'unknown.blob',5242880,'application/octet-stream','file');
  insert into chat_file_state values('large',(item->>'id')::uuid);
  item:=public.chat_reserve_attachment(conversation,'worksheet.docx',4096,'application/octet-stream','file');
  insert into chat_file_state values('docx',(item->>'id')::uuid);
  item:=public.chat_reserve_attachment(conversation,'archive.zip',1024,'application/zip','file');
  insert into chat_file_state values('zip',(item->>'id')::uuid);
  item:=public.chat_reserve_attachment(conversation,'page.html',128,'text/html','file');
  insert into chat_file_state values('html',(item->>'id')::uuid);
  item:=public.chat_reserve_attachment(conversation,'drawing.svg',128,'image/svg+xml','file');
  insert into chat_file_state values('svg',(item->>'id')::uuid);
  item:=public.chat_reserve_attachment(conversation,'photo.jpg',256,'application/octet-stream','file');
  insert into chat_file_state values('image',(item->>'id')::uuid);
  item:=public.chat_reserve_attachment(conversation,'cancelled.bin',256,'application/octet-stream','file');
  insert into chat_file_state values('cancelled',(item->>'id')::uuid);
  assert public.chat_upload_attachment((select value from chat_file_state where key='large'))->>'status'='uploading';
  assert (public.chat_upload_attachment((select value from chat_file_state where key='large'))->>'bytes')::integer=5242880;
  begin perform public.chat_reserve_attachment(conversation,'too-large.bin',5242881,'application/octet-stream','file'); raise exception using errcode='ZX001',message='Oversized upload accepted'; exception when invalid_parameter_value then null; end;
  begin perform public.chat_reserve_attachment(conversation,'header.bin',128,E'text/plain\r\nX-Bad:value','file'); raise exception using errcode='ZX001',message='Unsafe MIME accepted'; exception when invalid_parameter_value then null; end;
  begin perform public.chat_reserve_attachment(conversation,'../path.bin',128,'application/octet-stream','file'); raise exception using errcode='ZX001',message='Unsafe filename accepted'; exception when invalid_parameter_value then null; end;
  begin perform public.chat_reserve_attachment(conversation,'empty.bin',0,'application/octet-stream','file'); raise exception using errcode='ZX001',message='Empty upload accepted'; exception when invalid_parameter_value then null; end;
  begin perform public.chat_finalize_uploaded_attachment((select value from chat_file_state where key='large'),auth.uid(),'unknown.blob',5242880,'application/octet-stream','file'); raise exception using errcode='ZX001',message='Browser finalized an upload'; exception when insufficient_privilege then null; end;
  begin perform public.chat_attachment_access((select value from chat_file_state where key='large')); raise exception using errcode='ZX001',message='Unlinked upload exposed'; exception when insufficient_privilege then null; end;
end $$;

select set_config('request.jwt.claim.sub',(select value::text from chat_file_state where key='admin'),true);
do $$ begin
  perform public.chat_admin_monitor(auth.uid(),true);
  begin perform public.chat_upload_attachment((select value from chat_file_state where key='large')); raise exception using errcode='ZX001',message='Participant monitor resumed another uploader object'; exception when insufficient_privilege then null; end;
  begin perform public.chat_attachment_access((select value from chat_file_state where key='large'),true); raise exception using errcode='ZX001',message='Monitor exposed an unlinked upload'; exception when insufficient_privilege then null; end;
  begin perform public.chat_start((select value from chat_file_state where key='owner')); raise exception using errcode='ZX001',message='General uploads bypassed hidden owner'; exception when insufficient_privilege then null; end;
  perform public.chat_admin_limits(1024,5242880,120);
  begin perform public.chat_admin_limits(5242881,5242880,120); raise exception using errcode='ZX001',message='File limit above 5 MiB accepted'; exception when invalid_parameter_value then null; end;
  begin perform public.chat_admin_limits(5242880,5242881,120); raise exception using errcode='ZX001',message='Voice limit above 5 MiB accepted'; exception when invalid_parameter_value then null; end;
end $$;

select set_config('request.jwt.claim.sub',(select value::text from chat_file_state where key='alice'),true);
do $$ declare item jsonb; begin
  -- A pending voice note uses its separate voice limit, with a placeholder
  -- duration that cannot become public without trusted byte verification.
  item:=public.chat_reserve_attachment((select value from chat_file_state where key='conversation'),'voice.webm',2048,'audio/webm','voice',1);
  insert into chat_file_state values('voice',(item->>'id')::uuid);
end $$;
select set_config('request.jwt.claim.sub',(select value::text from chat_file_state where key='admin'),true);
select public.chat_admin_limits(5242880,5242880,120);

set local role service_role;
select set_config('request.jwt.claim.role','service_role',true);
do $$ declare attachment uuid:=(select value from chat_file_state where key='large'); actor uuid:=(select value from chat_file_state where key='alice'); item jsonb; begin
  begin perform public.chat_finalize_uploaded_attachment(attachment,(select value from chat_file_state where key='admin'),'unknown.blob',5242880,'application/octet-stream','file'); raise exception using errcode='ZX001',message='Actor spoofing accepted'; exception when insufficient_privilege then null; end;
  begin perform public.chat_finalize_uploaded_attachment(attachment,actor,'unknown.blob',5242879,'application/octet-stream','file'); raise exception using errcode='ZX001',message='Actual size mismatch accepted'; exception when invalid_parameter_value then null; end;
  begin perform public.chat_finalize_uploaded_attachment(attachment,actor,'unknown.blob',5242880,'audio/webm','voice',1000); raise exception using errcode='ZX001',message='File purpose changed into voice'; exception when invalid_parameter_value then null; end;
  item:=public.chat_finalize_uploaded_attachment(attachment,actor,'unknown.blob',5242880,'application/octet-stream','file');
  assert public.chat_finalize_uploaded_attachment(attachment,actor,'unknown.blob',5242880,'application/octet-stream','file')=item,'Completed upload retry must be idempotent';
  assert public.chat_abandon_attachment(attachment,actor) is null,'Failure cleanup must not abandon a concurrently completed upload';
  begin perform public.chat_finalize_uploaded_attachment(attachment,actor,'changed-name.blob',5242880,'application/octet-stream','file'); raise exception using errcode='ZX001',message='Ready metadata changed'; exception when invalid_parameter_value then null; end;
  perform public.chat_finalize_uploaded_attachment((select value from chat_file_state where key='docx'),actor,'worksheet.docx',4096,'application/vnd.openxmlformats-officedocument.wordprocessingml.document','file');
  perform public.chat_finalize_uploaded_attachment((select value from chat_file_state where key='zip'),actor,'archive.zip',1024,'application/zip','file');
  perform public.chat_finalize_uploaded_attachment((select value from chat_file_state where key='html'),actor,'page.html',128,'text/html','file');
  perform public.chat_finalize_uploaded_attachment((select value from chat_file_state where key='svg'),actor,'drawing.svg',128,'image/svg+xml','file');
  perform public.chat_finalize_uploaded_attachment((select value from chat_file_state where key='image'),actor,'photo.jpg',256,'image/jpeg','image');
  begin perform public.chat_finalize_uploaded_attachment((select value from chat_file_state where key='voice'),actor,'voice.webm',2048,'application/octet-stream','file'); raise exception using errcode='ZX001',message='Voice purpose changed into file'; exception when invalid_parameter_value then null; end;
  begin perform public.chat_finalize_uploaded_attachment((select value from chat_file_state where key='voice'),actor,'voice.webm',2048,'audio/webm','voice',120001); raise exception using errcode='ZX001',message='Measured voice duration above limit accepted'; exception when invalid_parameter_value then null; end;
  perform public.chat_finalize_uploaded_attachment((select value from chat_file_state where key='voice'),actor,'voice.webm',2048,'audio/webm','voice',5000);
  assert public.chat_abandon_attachment((select value from chat_file_state where key='cancelled'),actor)->>'id' is not null;
  assert public.chat_abandon_attachment((select value from chat_file_state where key='cancelled'),actor) is null,'Repeated abandonment must not reclaim a deleting object';
  begin perform public.chat_finalize_uploaded_attachment((select value from chat_file_state where key='cancelled'),actor,'cancelled.bin',256,'application/octet-stream','file'); raise exception using errcode='ZX001',message='Deleting upload became ready'; exception when insufficient_privilege then null; end;
end $$;

set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub',(select value::text from chat_file_state where key='alice'),true);
do $$ declare conversation uuid:=(select value from chat_file_state where key='conversation'); begin
  assert public.chat_upload_attachment((select value from chat_file_state where key='large'))->>'status'='ready';
  assert public.chat_upload_attachment((select value from chat_file_state where key='large'))->>'kind'='file';
  begin perform public.chat_upload_attachment((select value from chat_file_state where key='cancelled')); raise exception using errcode='ZX001',message='Deleting upload was exposed'; exception when insufficient_privilege then null; end;
  perform public.chat_send(conversation,gen_random_uuid(),'',array[(select value from chat_file_state where key='large'),(select value from chat_file_state where key='docx'),(select value from chat_file_state where key='zip'),(select value from chat_file_state where key='html')]);
  perform public.chat_send(conversation,gen_random_uuid(),'',array[(select value from chat_file_state where key='svg'),(select value from chat_file_state where key='voice'),(select value from chat_file_state where key='image')]);
  assert public.chat_attachment_access((select value from chat_file_state where key='large'))->>'kind'='file';
  assert public.chat_attachment_access((select value from chat_file_state where key='voice'))->>'duration_ms'='5000';
end $$;

select set_config('request.jwt.claim.sub',(select value::text from chat_file_state where key='outsider'),true);
do $$ declare attachment uuid:=(select value from chat_file_state where key='large'); begin
  assert not exists(select 1 from public.chat_attachments where id=attachment),'General files must retain attachment RLS';
  begin perform public.chat_upload_attachment(attachment); raise exception using errcode='ZX001',message='Foreign upload ID exposed'; exception when insufficient_privilege then null; end;
  begin perform public.chat_attachment_access(attachment); raise exception using errcode='ZX001',message='Foreign file download accepted'; exception when insufficient_privilege then null; end;
  begin perform public.chat_attachment_access(attachment,true); raise exception using errcode='ZX001',message='Employee used monitoring download'; exception when insufficient_privilege then null; end;
end $$;

select set_config('request.jwt.claim.sub',(select value::text from chat_file_state where key='admin'),true);
do $$ begin
  assert public.chat_attachment_access((select value from chat_file_state where key='html'),true)->>'name'='page.html';
  perform public.chat_admin_contact((select value from chat_file_state where key='alice'),(select value from chat_file_state where key='bob'),true);
end $$;
select set_config('request.jwt.claim.sub',(select value::text from chat_file_state where key='alice'),true);
do $$ declare conversation uuid; item jsonb; begin
  conversation:=(public.chat_start((select value from chat_file_state where key='bob'))->>'id')::uuid;
  insert into chat_file_state values('revoked_conversation',conversation);
  perform public.chat_send(conversation,gen_random_uuid(),'Saved history remains readable','{}');
  item:=public.chat_reserve_attachment(conversation,'revoked.dat',256,'application/octet-stream','file');
  insert into chat_file_state values('revoked',(item->>'id')::uuid);
end $$;
select set_config('request.jwt.claim.sub',(select value::text from chat_file_state where key='admin'),true);
select public.chat_admin_contact((select value from chat_file_state where key='alice'),(select value from chat_file_state where key='bob'),false);
select set_config('request.jwt.claim.sub',(select value::text from chat_file_state where key='alice'),true);
do $$ begin
  begin perform public.chat_upload_attachment((select value from chat_file_state where key='revoked')); raise exception using errcode='ZX001',message='Revoked uploader resumed a pending file'; exception when insufficient_privilege then null; end;
  assert jsonb_array_length(public.chat_history((select value from chat_file_state where key='revoked_conversation'))->'messages')=1;
end $$;
set local role service_role;
select set_config('request.jwt.claim.role','service_role',true);
do $$ begin
  begin perform public.chat_finalize_uploaded_attachment((select value from chat_file_state where key='revoked'),(select value from chat_file_state where key='alice'),'revoked.dat',256,'application/octet-stream','file'); raise exception using errcode='ZX001',message='Revoked permission finalized an upload'; exception when insufficient_privilege then null; end;
end $$;

reset role;
do $$ begin
  assert not has_function_privilege('anon','public.chat_upload_attachment(uuid)','execute');
  assert has_function_privilege('authenticated','public.chat_upload_attachment(uuid)','execute');
  assert not has_function_privilege('service_role','public.chat_upload_attachment(uuid)','execute');
  assert not has_function_privilege('authenticated','public.chat_finalize_uploaded_attachment(uuid,uuid,text,integer,text,text,integer)','execute');
  assert has_function_privilege('service_role','public.chat_finalize_uploaded_attachment(uuid,uuid,text,integer,text,text,integer)','execute');
  assert (select count(*) from public.chat_monitor_audit where action='attachment')=1,'Monitoring access must remain audited';
  assert (select status='ready' from public.chat_attachments where id=(select value from chat_file_state where key='large')),'Ready upload survived concurrent-failure cleanup';
  assert (select count(*) from pg_policy where polrelid='storage.objects'::regclass and polname='employee_chat_private_guard' and not polpermissive)=1;
end $$;
rollback;
