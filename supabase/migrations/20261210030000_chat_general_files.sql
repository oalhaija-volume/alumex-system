begin;

-- Direct, object-scoped signed uploads avoid the application's request-body
-- ceiling. Files stay private; only server-verified uploads can become ready.
alter table public.chat_settings drop constraint chat_settings_file_bytes_check;
alter table public.chat_settings drop constraint chat_settings_voice_bytes_check;
alter table public.chat_settings add constraint chat_settings_file_bytes_check check(file_bytes between 1024 and 5242880);
alter table public.chat_settings add constraint chat_settings_voice_bytes_check check(voice_bytes between 1024 and 5242880);
alter table public.chat_settings alter column file_bytes set default 5242880;
alter table public.chat_settings alter column voice_bytes set default 5242880;
update public.chat_settings set file_bytes=5242880,voice_bytes=5242880;

alter table public.chat_attachments drop constraint chat_attachments_bytes_check;
alter table public.chat_attachments add constraint chat_attachments_bytes_check check(bytes between 1 and 5242880);
alter table public.chat_attachments drop constraint chat_attachments_check;
alter table public.chat_attachments add constraint chat_attachments_check check(
  (kind='file' and length(mime) between 3 and 127 and mime ~ '^[a-z0-9][a-z0-9!#$&^_.+-]*/[a-z0-9][a-z0-9!#$&^_.+-]*$' and duration_ms is null)
  or (kind='image' and mime='image/jpeg' and duration_ms is null)
  or (kind='voice' and mime in('audio/webm','audio/ogg','audio/mp4') and duration_ms is not null and duration_ms>0)
);

update storage.buckets set public=false,file_size_limit=5242880,allowed_mime_types=null where id='employee-chat';

create or replace function public.chat_reserve_attachment(p_conversation uuid,p_name text,p_bytes integer,p_mime text,p_kind text,p_duration_ms integer default null) returns jsonb
language plpgsql security definer set search_path=public as $$
declare actor uuid:=public.chat_require_employee(); c public.chat_conversations; config public.chat_settings; attachment uuid:=gen_random_uuid(); object_name text;
begin
  if not public.chat_can_read(p_conversation) then raise exception using errcode='42501',message='Conversation is unavailable.'; end if;
  select * into c from public.chat_conversations where id=p_conversation;
  perform pg_advisory_xact_lock(hashtextextended('chat-pair:'||c.user_low::text||c.user_high::text,0));
  if not public.chat_pair_allowed(c.user_low,c.user_high) then raise exception using errcode='42501',message='Contact permission has been revoked.'; end if;
  select * into config from public.chat_settings;
  if p_bytes is null or p_bytes not between 1 and 5242880 or p_kind is null or p_name is null or length(p_name) not between 1 and 160 or p_name ~ '[[:cntrl:]/\\]'
    or not coalesce(((p_kind='file' and length(p_mime) between 3 and 127 and p_mime ~ '^[a-z0-9][a-z0-9!#$&^_.+-]*/[a-z0-9][a-z0-9!#$&^_.+-]*$'
        or p_kind='image' and p_mime='image/jpeg') and p_duration_ms is null and p_bytes<=config.file_bytes)
      or (p_kind='voice' and p_mime in('audio/webm','audio/ogg','audio/mp4') and p_duration_ms between 1 and config.voice_seconds*1000 and p_bytes<=config.voice_bytes),false) then
    raise exception using errcode='22023',message='Invalid attachment metadata, size or duration.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('chat-upload:'||actor::text,0));
  if (select count(*) from public.chat_attachments where owner_id=actor and created_at>clock_timestamp()-interval '1 minute')>=10
    or (select count(*) from public.chat_attachments where owner_id=actor and message_id is null)>=50
    or (select coalesce(sum(bytes),0) from public.chat_attachments where owner_id=actor and created_at>clock_timestamp()-interval '1 day')+p_bytes>262144000 then
    raise exception using errcode='P0001',message='CHAT_RATE_LIMIT';
  end if;
  object_name:=p_conversation::text||'/'||attachment::text;
  insert into public.chat_attachments(id,conversation_id,owner_id,object_path,name,bytes,mime,kind,duration_ms)
    values(attachment,p_conversation,actor,object_name,p_name,p_bytes,p_mime,p_kind,p_duration_ms);
  return jsonb_build_object('id',attachment,'object_path',object_name);
end;
$$;

create or replace function public.chat_admin_limits(p_file_bytes integer,p_voice_bytes integer,p_voice_seconds integer) returns jsonb
language plpgsql security definer set search_path=public as $$
begin
  if not public.chat_can_manage() then raise exception using errcode='42501',message='Chat administration requires Admin access.'; end if;
  if p_file_bytes is null or p_file_bytes not between 1024 and 5242880
    or p_voice_bytes is null or p_voice_bytes not between 1024 and 5242880
    or p_voice_seconds is null or p_voice_seconds not between 1 and 300 then
    raise exception using errcode='22023',message='File and voice limits must be 1 KiB to 5 MiB; voice duration must be 1 to 300 seconds.';
  end if;
  update public.chat_settings set file_bytes=p_file_bytes,voice_bytes=p_voice_bytes,voice_seconds=p_voice_seconds;
  insert into public.chat_monitor_audit(admin_id,action) values(auth.uid(),'limits');
  return public.chat_limits();
end;
$$;

-- Failed validation may abandon only an unfinished reservation. A concurrent
-- successful finalization must never have its ready object removed by cleanup.
create or replace function public.chat_abandon_attachment(p_attachment uuid,p_actor uuid) returns jsonb
language plpgsql security definer set search_path=public as $$
declare result jsonb;
begin
  if auth.role() is distinct from 'service_role' then raise exception using errcode='42501',message='Trusted upload cleanup is required.'; end if;
  update public.chat_attachments set status='deleting' where id=p_attachment and owner_id=p_actor and message_id is null and status='uploading'
    returning jsonb_build_object('id',id,'object_path',object_path) into result;
  return result;
end;
$$;

-- The uploader may resume/finalize its own pending object. A monitoring grant
-- does not grant access to another employee's unlinked uploads.
create function public.chat_upload_attachment(p_attachment uuid) returns jsonb
language plpgsql stable security definer set search_path=public as $$
declare actor uuid:=public.chat_require_employee(); a public.chat_attachments; c public.chat_conversations;
begin
  select * into a from public.chat_attachments where id=p_attachment and owner_id=actor and status in('uploading','ready')
    and (message_id is not null or created_at>clock_timestamp()-interval '24 hours');
  if a.id is null or not public.chat_can_read(a.conversation_id) then raise exception using errcode='42501',message='Attachment is unavailable.'; end if;
  select * into c from public.chat_conversations where id=a.conversation_id;
  if not public.chat_pair_allowed(c.user_low,c.user_high) then raise exception using errcode='42501',message='Contact permission has been revoked.'; end if;
  return jsonb_build_object('id',a.id,'conversation_id',a.conversation_id,'object_path',a.object_path,'name',a.name,'bytes',a.bytes,'status',a.status,'mime',a.mime,'kind',a.kind,'duration_ms',a.duration_ms);
end;
$$;

-- Only the authenticated application server supplies the verified byte count,
-- file classification and measured voice duration after reading the object.
create function public.chat_finalize_uploaded_attachment(p_attachment uuid,p_actor uuid,p_name text,p_bytes integer,p_mime text,p_kind text,p_duration_ms integer default null) returns jsonb
language plpgsql security definer set search_path=public as $$
declare a public.chat_attachments; c public.chat_conversations; config public.chat_settings;
begin
  if auth.role() is distinct from 'service_role' then raise exception using errcode='42501',message='Trusted upload finalization is required.'; end if;
  select * into a from public.chat_attachments where id=p_attachment;
  if a.id is null or p_actor is null or a.owner_id<>p_actor then raise exception using errcode='42501',message='Attachment is unavailable.'; end if;
  select * into c from public.chat_conversations where id=a.conversation_id;
  perform pg_advisory_xact_lock(hashtextextended('chat-pair:'||c.user_low::text||c.user_high::text,0));
  select * into a from public.chat_attachments where id=p_attachment for update;
  if a.id is null or a.owner_id<>p_actor or a.status not in('uploading','ready') or p_actor not in(c.user_low,c.user_high)
    or (a.message_id is null and a.created_at<=clock_timestamp()-interval '24 hours')
    or not public.chat_pair_allowed(c.user_low,c.user_high) then
    raise exception using errcode='42501',message='Attachment is unavailable.';
  end if;
  select * into config from public.chat_settings;
  if p_bytes is null or p_bytes<>a.bytes or p_bytes not between 1 and 5242880 or p_kind is null or (a.kind='voice')<>(p_kind='voice')
    or p_name is null or length(p_name) not between 1 and 160 or p_name ~ '[[:cntrl:]/\\]'
    or not coalesce(((p_kind='file' and length(p_mime) between 3 and 127 and p_mime ~ '^[a-z0-9][a-z0-9!#$&^_.+-]*/[a-z0-9][a-z0-9!#$&^_.+-]*$'
        or p_kind='image' and p_mime='image/jpeg') and p_duration_ms is null and p_bytes<=config.file_bytes)
      or (p_kind='voice' and p_mime in('audio/webm','audio/ogg','audio/mp4') and p_duration_ms between 1 and config.voice_seconds*1000 and p_bytes<=config.voice_bytes),false) then
    raise exception using errcode='22023',message='Verified attachment metadata, size or duration is invalid.';
  end if;
  if a.status='ready' then
    if a.name is distinct from p_name or a.mime is distinct from p_mime or a.kind is distinct from p_kind or a.duration_ms is distinct from p_duration_ms then
      raise exception using errcode='22023',message='Completed upload metadata cannot change.';
    end if;
  else
    update public.chat_attachments set name=p_name,mime=p_mime,kind=p_kind,duration_ms=p_duration_ms,status='ready' where id=a.id;
  end if;
  return jsonb_build_object('id',a.id,'name',p_name,'bytes',p_bytes,'mime',p_mime,'kind',p_kind,'duration_ms',p_duration_ms);
end;
$$;

revoke all on function public.chat_upload_attachment(uuid),public.chat_finalize_uploaded_attachment(uuid,uuid,text,integer,text,text,integer) from public,anon,authenticated,service_role;
grant execute on function public.chat_upload_attachment(uuid) to authenticated;
grant execute on function public.chat_finalize_uploaded_attachment(uuid,uuid,text,integer,text,text,integer) to service_role;

commit;
