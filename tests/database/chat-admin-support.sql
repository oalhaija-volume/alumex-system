-- Synthetic identities only, intended for an isolated database; all rows roll back.
begin;
create temporary table chat_support_state(key text primary key,value uuid);
grant all on chat_support_state to authenticated,service_role;
do $$ declare label text; employee uuid; begin
  foreach label in array array['admin','admin2','alice','bob','outsider','owner','inactive_admin','inactive_employee','suspended_admin'] loop
    employee:=gen_random_uuid();
    insert into auth.users(id,email) values(employee,employee::text||'@example.invalid');
    insert into public.profiles(id,email,full_name,username,role,is_active,status)
      values(employee,employee::text||'@example.invalid','Support fixture '||label,'support_'||label,
        (case when label in('admin','admin2','inactive_admin','suspended_admin') then 'Admin' when label='owner' then 'Company Owner' else 'Indoor Sales' end)::public.app_role,
        label not in('inactive_admin','inactive_employee'),case when label='suspended_admin' then 'Inactive' else 'Active' end);
    insert into chat_support_state values(label,employee);
  end loop;
  assert not exists(select 1 from public.chat_contacts_allowed),'Support must not need seeded allowlist rows';
  assert not exists(select 1 from public.chat_monitors),'Support must not imply monitoring grants';
end $$;

set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub',(select value::text from chat_support_state where key='alice'),true);
do $$ declare admin uuid:=(select value from chat_support_state where key='admin'); conversation uuid; item jsonb; client uuid:=gen_random_uuid(); begin
  assert jsonb_array_length(public.chat_contacts(''))=2,'Employees must automatically discover both active Admin accounts';
  assert public.chat_contacts('owner')='[]'::jsonb,'Owner must remain hidden';
  assert public.chat_contacts('inactive')='[]'::jsonb,'Inactive accounts must remain hidden';
  assert public.chat_contacts('suspended')='[]'::jsonb,'Inactive statuses must remain hidden';
  assert not public.chat_can_monitor(),'Automatic support must not grant monitoring access';
  conversation:=(public.chat_start(admin)->>'id')::uuid;
  insert into chat_support_state values('support_conversation',conversation);
  item:=public.chat_send(conversation,client,'System support request','{}');
  assert public.chat_send(conversation,client,'System support request','{}')=item,'Support retries must remain idempotent';
  assert jsonb_array_length(public.chat_history(conversation)->'messages')=1;
  assert public.chat_history(conversation)->>'can_send'='true';
  perform public.chat_begin_upload(conversation);
  item:=public.chat_reserve_attachment(conversation,'support.pdf',100,'application/pdf','file');
  insert into chat_support_state values('support_attachment',(item->>'id')::uuid);
  begin perform public.chat_start((select value from chat_support_state where key='bob')); raise exception using errcode='ZX001',message='Unapproved coworker conversation accepted'; exception when insufficient_privilege then null; end;
  begin perform public.chat_start((select value from chat_support_state where key='owner')); raise exception using errcode='ZX001',message='Owner conversation accepted'; exception when insufficient_privilege then null; end;
  begin perform public.chat_start((select value from chat_support_state where key='inactive_admin')); raise exception using errcode='ZX001',message='Inactive Admin conversation accepted'; exception when insufficient_privilege then null; end;
end $$;

set local role service_role;
select set_config('request.jwt.claim.role','service_role',true);
select public.chat_finalize_attachment((select value from chat_support_state where key='support_attachment'),(select value from chat_support_state where key='alice'));
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
do $$ declare conversation uuid:=(select value from chat_support_state where key='support_conversation'); attachment uuid:=(select value from chat_support_state where key='support_attachment'); begin
  perform public.chat_send(conversation,gen_random_uuid(),'',array[attachment]);
  assert public.chat_attachment_access(attachment)->>'name'='support.pdf';
end $$;

select set_config('request.jwt.claim.sub',(select value::text from chat_support_state where key='admin'),true);
do $$ declare conversation uuid:=(select value from chat_support_state where key='support_conversation'); label text; employee uuid; begin
  assert jsonb_array_length(public.chat_contacts(''))=4,'Admin must discover every other active non-owner employee';
  assert (public.chat_start((select value from chat_support_state where key='alice'))->>'id')::uuid=conversation,'Opposite initiator must reuse the support conversation';
  assert not public.chat_can_monitor(),'Admin role does not implicitly add monitoring grants';
  assert (public.chat_bootstrap()->>'unreadCount')::integer=2;
  perform public.chat_send(conversation,gen_random_uuid(),'Support response','{}');
  foreach label in array array['bob','outsider','admin2'] loop
    employee:=(select value from chat_support_state where key=label);
    perform public.chat_start(employee);
  end loop;
  assert public.chat_contacts('owner')='[]'::jsonb;
  begin perform public.chat_start((select value from chat_support_state where key='owner')); raise exception using errcode='ZX001',message='Admin owner bypass accepted'; exception when insufficient_privilege then null; end;
  begin perform public.chat_start((select value from chat_support_state where key='inactive_employee')); raise exception using errcode='ZX001',message='Admin inactive employee bypass accepted'; exception when insufficient_privilege then null; end;
  perform public.chat_admin_contact(auth.uid(),(select value from chat_support_state where key='alice'),false);
  assert public.chat_history(conversation)->>'can_send'='true','Manual contact removal cannot disable automatic Admin support';
  perform public.chat_admin_contact((select value from chat_support_state where key='alice'),(select value from chat_support_state where key='bob'),true);
end $$;

select set_config('request.jwt.claim.sub',(select value::text from chat_support_state where key='alice'),true);
do $$ declare conversation uuid; begin
  assert jsonb_array_length(public.chat_contacts(''))=3,'Explicit coworker grants must still work alongside automatic Admin contacts';
  conversation:=(public.chat_start((select value from chat_support_state where key='bob'))->>'id')::uuid;
  insert into chat_support_state values('coworker_conversation',conversation);
  perform public.chat_send(conversation,gen_random_uuid(),'Allowed coworker message','{}');
end $$;

select set_config('request.jwt.claim.sub',(select value::text from chat_support_state where key='outsider'),true);
do $$ declare conversation uuid:=(select value from chat_support_state where key='support_conversation'); attachment uuid:=(select value from chat_support_state where key='support_attachment'); begin
  assert not exists(select 1 from public.chat_messages where conversation_id=conversation),'An Admin contact does not expose other support conversations';
  assert not exists(select 1 from public.chat_attachments where id=attachment),'An Admin contact does not expose other support attachments';
  begin perform public.chat_history(conversation); raise exception using errcode='ZX001',message='Foreign support history accepted'; exception when insufficient_privilege then null; end;
  begin perform public.chat_send(conversation,gen_random_uuid(),'Foreign support injection','{}'); raise exception using errcode='ZX001',message='Foreign support send accepted'; exception when insufficient_privilege then null; end;
  begin perform public.chat_attachment_access(attachment); raise exception using errcode='ZX001',message='Foreign support file accepted'; exception when insufficient_privilege then null; end;
  begin perform public.chat_monitor_list(); raise exception using errcode='ZX001',message='Support contact inherited monitoring'; exception when insufficient_privilege then null; end;
end $$;

select set_config('request.jwt.claim.sub',(select value::text from chat_support_state where key='admin'),true);
do $$ begin
  perform public.chat_admin_contact((select value from chat_support_state where key='alice'),(select value from chat_support_state where key='bob'),false);
end $$;
reset role;
update public.profiles set role='Indoor Sales' where id=(select value from chat_support_state where key='admin');
set local role authenticated;
select set_config('request.jwt.claim.sub',(select value::text from chat_support_state where key='alice'),true);
do $$ declare support uuid:=(select value from chat_support_state where key='support_conversation'); coworker uuid:=(select value from chat_support_state where key='coworker_conversation'); begin
  assert jsonb_array_length(public.chat_contacts(''))=1,'Removing the Admin role must stop automatic support access';
  assert jsonb_array_length(public.chat_history(support)->'messages')=3,'Role changes must retain support history';
  assert public.chat_history(support)->>'can_send'='false';
  assert public.chat_history(coworker)->>'can_send'='false','Normal coworker revocation must remain effective';
  assert jsonb_array_length(public.chat_history(coworker)->'messages')=1;
  begin perform public.chat_send(support,gen_random_uuid(),'Blocked after demotion','{}'); raise exception using errcode='ZX001',message='Removed Admin role still permitted support send'; exception when insufficient_privilege then null; end;
  begin perform public.chat_begin_upload(support); raise exception using errcode='ZX001',message='Removed Admin role still permitted support upload'; exception when insufficient_privilege then null; end;
  begin perform public.chat_send(coworker,gen_random_uuid(),'Blocked coworker','{}'); raise exception using errcode='ZX001',message='Revoked coworker still permitted send'; exception when insufficient_privilege then null; end;
end $$;

reset role;
update public.profiles set role='Admin',is_active=false where id=(select value from chat_support_state where key='admin');
set local role authenticated;
select set_config('request.jwt.claim.sub',(select value::text from chat_support_state where key='admin'),true);
do $$ begin
  begin perform public.chat_contacts(''); raise exception using errcode='ZX001',message='Inactive Admin could search'; exception when insufficient_privilege then null; end;
  begin perform public.chat_send((select value from chat_support_state where key='support_conversation'),gen_random_uuid(),'Inactive','{}'); raise exception using errcode='ZX001',message='Inactive Admin could send'; exception when insufficient_privilege then null; end;
end $$;

reset role;
update public.profiles set role='Company Owner',is_active=true where id=(select value from chat_support_state where key='admin');
set local role authenticated;
select set_config('request.jwt.claim.sub',(select value::text from chat_support_state where key='alice'),true);
do $$ begin
  begin perform public.chat_history((select value from chat_support_state where key='support_conversation')); raise exception using errcode='ZX001',message='Owner promotion exposed historical identity'; exception when insufficient_privilege then null; end;
end $$;

rollback;
