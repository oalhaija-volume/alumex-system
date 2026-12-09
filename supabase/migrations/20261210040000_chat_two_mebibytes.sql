begin;

-- The current upload ceiling is 2 MiB for every file type and voice note.
-- Keep the attachment-row constraint at its historical 5 MiB ceiling: saved
-- files remain readable even when the permitted size of new uploads changes.
alter table public.chat_settings drop constraint chat_settings_file_bytes_check;
alter table public.chat_settings drop constraint chat_settings_voice_bytes_check;
alter table public.chat_settings alter column file_bytes set default 2097152;
alter table public.chat_settings alter column voice_bytes set default 2097152;
update public.chat_settings set file_bytes=2097152,voice_bytes=2097152;
alter table public.chat_settings add constraint chat_settings_file_bytes_check check(file_bytes between 1024 and 2097152);
alter table public.chat_settings add constraint chat_settings_voice_bytes_check check(voice_bytes between 1024 and 2097152);
update storage.buckets set file_size_limit=2097152 where id='employee-chat';

create or replace function public.chat_admin_limits(p_file_bytes integer,p_voice_bytes integer,p_voice_seconds integer) returns jsonb
language plpgsql security definer set search_path=public as $$
begin
  if not public.chat_can_manage() then raise exception using errcode='42501',message='Chat administration requires Admin access.'; end if;
  if p_file_bytes is null or p_file_bytes not between 1024 and 2097152
    or p_voice_bytes is null or p_voice_bytes not between 1024 and 2097152
    or p_voice_seconds is null or p_voice_seconds not between 1 and 300 then
    raise exception using errcode='22023',message='File and voice limits must be 1 KiB to 2 MiB; voice duration must be 1 to 300 seconds.';
  end if;
  update public.chat_settings set file_bytes=p_file_bytes,voice_bytes=p_voice_bytes,voice_seconds=p_voice_seconds;
  insert into public.chat_monitor_audit(admin_id,action) values(auth.uid(),'limits');
  return public.chat_limits();
end;
$$;

create or replace function public.chat_send(p_conversation uuid,p_client_id uuid,p_body text default '',p_attachments uuid[] default '{}') returns jsonb
language plpgsql security definer set search_path=public as $$
declare actor uuid:=public.chat_require_employee(); c public.chat_conversations; existing public.chat_messages; message uuid;
  attachment_count integer; normalized text:=btrim(coalesce(p_body,'')); config public.chat_settings;
begin
  if not public.chat_can_read(p_conversation) then raise exception using errcode='42501',message='Conversation is unavailable.'; end if;
  select * into c from public.chat_conversations where id=p_conversation;
  perform pg_advisory_xact_lock(hashtextextended('chat-pair:'||c.user_low::text||c.user_high::text,0));
  -- Permission is checked even on retries after revocation.
  if not public.chat_pair_allowed(c.user_low,c.user_high) then raise exception using errcode='42501',message='Contact permission has been revoked.'; end if;
  -- Serializes idempotency keys and account-wide abuse checks across conversations.
  perform pg_advisory_xact_lock(hashtextextended('chat-send:'||actor::text,0));
  select * into existing from public.chat_messages where sender_id=actor and client_id=p_client_id;
  if existing.id is not null then
    if existing.conversation_id<>p_conversation then raise exception using errcode='22023',message='Message retry belongs to another conversation.'; end if;
    return public.chat_message_json(existing.id);
  end if;
  if p_client_id is null or length(normalized)>4000 or cardinality(coalesce(p_attachments,'{}'))>4
    or (normalized='' and cardinality(coalesce(p_attachments,'{}'))=0) then
    raise exception using errcode='22023',message='Enter a message of up to 4000 characters or attach up to four files.';
  end if;
  if (select count(*) from public.chat_messages where sender_id=actor and created_at>clock_timestamp()-interval '1 minute')>=60 then
    raise exception using errcode='P0001',message='CHAT_RATE_LIMIT';
  end if;
  perform 1 from public.chat_attachments where id=any(coalesce(p_attachments,'{}')) order by id for update;
  select * into config from public.chat_settings;
  -- A ready upload from before a limit reduction cannot be attached to a new
  -- message. Already-sent message retries returned above retain their history.
  select count(*) into attachment_count from public.chat_attachments
    where id=any(coalesce(p_attachments,'{}')) and conversation_id=p_conversation and owner_id=actor
    and message_id is null and status='ready' and created_at>clock_timestamp()-interval '24 hours'
    and bytes<=case when kind='voice' then config.voice_bytes else config.file_bytes end;
  if attachment_count<>cardinality(coalesce(p_attachments,'{}')) then raise exception using errcode='42501',message='An attachment is unavailable.'; end if;
  update public.chat_conversations set last_seq=last_seq+1,last_message_at=clock_timestamp() where id=p_conversation returning * into c;
  insert into public.chat_messages(conversation_id,seq,sender_id,client_id,body)
    values(p_conversation,c.last_seq,actor,p_client_id,normalized) returning id into message;
  update public.chat_attachments set message_id=message where id=any(coalesce(p_attachments,'{}'));
  return public.chat_message_json(message);
end;
$$;

-- Incoming-message cursors let polling and realtime share one notification
-- identity without treating sent messages or receipt updates as new arrivals.
create or replace function public.chat_bootstrap() returns jsonb
language plpgsql stable security definer set search_path=public as $$
declare actor uuid:=public.chat_require_employee(); items jsonb; unread bigint;
begin
  select coalesce(jsonb_agg(to_jsonb(x) order by x.last_message_at desc nulls last,x.id),'[]'::jsonb),coalesce(sum(x.unread_count),0)
  into items,unread from (
    select c.id,jsonb_build_object('id',peer.id,'full_name',coalesce(nullif(peer.full_name,''),peer.username,'Employee'),'role',peer.role::text) peer,
      c.last_message_at,(select left(m.body,100) from public.chat_messages m where m.conversation_id=c.id order by m.seq desc limit 1) last_message_preview,
      (select count(*) from public.chat_messages m where m.conversation_id=c.id and m.seq>me.read_seq and m.sender_id<>actor) unread_count,
      public.chat_pair_allowed(c.user_low,c.user_high) can_send,theirs.read_seq peer_read_seq,
      incoming.id last_incoming_id,coalesce(incoming.seq,0) last_incoming_seq
    from public.chat_conversations c
    join public.chat_participants me on me.conversation_id=c.id and me.user_id=actor
    join public.profiles peer on peer.id=case when c.user_low=actor then c.user_high else c.user_low end
    join public.chat_participants theirs on theirs.conversation_id=c.id and theirs.user_id=peer.id
    left join lateral (select m.id,m.seq from public.chat_messages m where m.conversation_id=c.id and m.sender_id<>actor order by m.seq desc limit 1) incoming on true
    where public.chat_can_read(c.id)
  ) x;
  return jsonb_build_object('userId',actor,'canMonitor',public.chat_can_monitor(),'canManage',public.chat_can_manage(),
    'limits',public.chat_limits(),'conversations',items,'unreadCount',unread);
end;
$$;

commit;
