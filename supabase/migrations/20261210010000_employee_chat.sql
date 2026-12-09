begin;

-- Chat contacts are MUTUAL and deny-by-default. Company Owner is never a
-- contact. Revocation stops all new writes; participants retain old history.
create table public.chat_settings (
  singleton boolean primary key default true check (singleton),
  -- Keep multipart requests below the existing Vercel request-body ceiling.
  file_bytes integer not null default 3145728 check (file_bytes between 1024 and 3670016),
  voice_bytes integer not null default 3145728 check (voice_bytes between 1024 and 3670016),
  voice_seconds integer not null default 120 check (voice_seconds between 1 and 300)
);
insert into public.chat_settings(singleton) values(true);
create table public.chat_contacts_allowed (
  user_low uuid not null references public.profiles(id),
  user_high uuid not null references public.profiles(id),
  granted_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  primary key(user_low,user_high), check(user_low<user_high)
);
create table public.chat_monitors (
  user_id uuid primary key references public.profiles(id),
  granted_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);
-- This is an explicit grant snapshot, not an implicit role bypass. New Admin
-- accounts must be granted chat monitoring from the chat permissions screen.
insert into public.chat_monitors(user_id)
select id from public.profiles where role::text='Admin' and is_active and status='Active';
create table public.chat_conversations (
  id uuid primary key default gen_random_uuid(),
  user_low uuid not null references public.profiles(id),
  user_high uuid not null references public.profiles(id),
  last_seq bigint not null default 0 check(last_seq>=0),
  last_message_at timestamptz,
  created_at timestamptz not null default now(),
  unique(user_low,user_high), check(user_low<user_high)
);
create table public.chat_participants (
  conversation_id uuid not null references public.chat_conversations(id),
  user_id uuid not null references public.profiles(id),
  read_seq bigint not null default 0 check(read_seq>=0),
  read_at timestamptz,
  primary key(conversation_id,user_id)
);
create index chat_participants_user on public.chat_participants(user_id,conversation_id);
create index chat_conversations_recent on public.chat_conversations(last_message_at desc nulls last,id);
create index chat_conversations_high on public.chat_conversations(user_high);
create table public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.chat_conversations(id),
  seq bigint not null check(seq>0),
  sender_id uuid not null references public.profiles(id),
  client_id uuid not null,
  body text not null default '' check(length(body)<=4000),
  created_at timestamptz not null default clock_timestamp(),
  unique(conversation_id,seq), unique(sender_id,client_id)
);
create index chat_messages_rate on public.chat_messages(sender_id,created_at desc);
create index chat_messages_date on public.chat_messages(conversation_id,created_at,seq);
create table public.chat_attachments (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.chat_conversations(id),
  owner_id uuid not null references public.profiles(id),
  message_id uuid references public.chat_messages(id),
  object_path text not null unique,
  name text not null check(length(name) between 1 and 160 and name !~ '[[:cntrl:]/\\]'),
  bytes integer not null check(bytes>0),
  mime text not null,
  kind text not null check(kind in ('file','image','voice')),
  duration_ms integer,
  status text not null default 'uploading' check(status in ('uploading','ready','deleting')),
  created_at timestamptz not null default clock_timestamp(),
  check(((kind='file' and mime='application/pdf' or kind='image' and mime='image/jpeg') and duration_ms is null)
    or (kind='voice' and mime in ('audio/webm','audio/ogg','audio/mp4') and duration_ms is not null and duration_ms>0))
);
create index chat_attachments_message on public.chat_attachments(message_id);
create index chat_attachments_orphans on public.chat_attachments(created_at) where message_id is null;
create index chat_attachments_rate on public.chat_attachments(owner_id,created_at desc);
create table public.chat_upload_budgets (
  user_id uuid primary key references public.profiles(id),
  window_start timestamptz not null default clock_timestamp(),
  attempts integer not null default 0 check(attempts between 0 and 10)
);
create table public.chat_monitor_audit (
  id bigint generated always as identity primary key,
  admin_id uuid not null references public.profiles(id),
  conversation_id uuid references public.chat_conversations(id),
  attachment_id uuid references public.chat_attachments(id),
  action text not null check(action in ('list','history','attachment','contact_grant','contact_revoke','monitor_grant','monitor_revoke','limits')),
  created_at timestamptz not null default clock_timestamp()
);
create index chat_monitor_audit_recent on public.chat_monitor_audit(admin_id,created_at desc);

create function public.chat_active(p_user uuid) returns boolean
language sql stable security definer set search_path=public as $$
  select exists(select 1 from public.profiles where id=p_user and is_active and status='Active');
$$;
create function public.chat_can_manage() returns boolean
language sql stable security definer set search_path=public as $$
  select exists(select 1 from public.profiles where id=auth.uid() and role::text='Admin' and is_active and status='Active');
$$;
create function public.chat_can_monitor() returns boolean
language sql stable security definer set search_path=public as $$
  select public.chat_active(auth.uid()) and exists(select 1 from public.chat_monitors where user_id=auth.uid());
$$;
create function public.chat_pair_allowed(p_first uuid,p_second uuid) returns boolean
language sql stable security definer set search_path=public as $$
  select p_first<>p_second
    and exists(select 1 from public.profiles where id=p_first and is_active and status='Active' and role::text<>'Company Owner')
    and exists(select 1 from public.profiles where id=p_second and is_active and status='Active' and role::text<>'Company Owner')
    and exists(select 1 from public.chat_contacts_allowed where user_low=least(p_first,p_second) and user_high=greatest(p_first,p_second));
$$;
create function public.chat_can_read(p_conversation uuid) returns boolean
language sql stable security definer set search_path=public as $$
  select public.chat_active(auth.uid()) and exists(
    select 1 from public.chat_conversations c
    where c.id=p_conversation and auth.uid() in (c.user_low,c.user_high)
    and not exists(select 1 from public.profiles p where p.id in (c.user_low,c.user_high) and p.role::text='Company Owner')
  );
$$;
create function public.chat_limits() returns jsonb
language sql stable security definer set search_path=public as $$
  select jsonb_build_object('fileBytes',file_bytes,'voiceBytes',voice_bytes,'voiceSeconds',voice_seconds) from public.chat_settings;
$$;
create function public.chat_message_json(p_message uuid) returns jsonb
language sql stable security definer set search_path=public as $$
  select jsonb_build_object('id',m.id,'conversation_id',m.conversation_id,'seq',m.seq,'sender_id',m.sender_id,
    'body',m.body,'created_at',m.created_at,'client_id',m.client_id,'attachments',coalesce((
      select jsonb_agg(jsonb_build_object('id',a.id,'name',a.name,'bytes',a.bytes,'mime',a.mime,'kind',a.kind,'duration_ms',a.duration_ms) order by a.created_at,a.id)
      from public.chat_attachments a where a.message_id=m.id and a.status='ready'
    ),'[]'::jsonb)) from public.chat_messages m where m.id=p_message;
$$;
create function public.chat_require_employee() returns uuid
language plpgsql stable security definer set search_path=public as $$
begin
  if not public.chat_active(auth.uid()) then raise exception using errcode='42501',message='Chat access is unavailable.'; end if;
  return auth.uid();
end;
$$;
create function public.chat_contacts(p_search text default '') returns jsonb
language plpgsql stable security definer set search_path=public as $$
declare actor uuid:=public.chat_require_employee(); result jsonb;
begin
  select coalesce(jsonb_agg(row_to_json(x)),'[]'::jsonb) into result from (
    select p.id,coalesce(nullif(p.full_name,''),p.username,'Employee') full_name,p.role::text role
    from public.profiles p where public.chat_pair_allowed(actor,p.id)
    and (coalesce(p.full_name,'')||' '||coalesce(p.username,'')) ilike '%'||left(coalesce(p_search,''),100)||'%'
    order by full_name,p.id limit 100
  ) x;
  return result;
end;
$$;
create function public.chat_start(p_contact uuid) returns jsonb
language plpgsql security definer set search_path=public as $$
declare actor uuid:=public.chat_require_employee(); conversation uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('chat-pair:'||least(actor,p_contact)::text||greatest(actor,p_contact)::text,0));
  if not public.chat_pair_allowed(actor,p_contact) then raise exception using errcode='42501',message='This contact is unavailable.'; end if;
  insert into public.chat_conversations(user_low,user_high) values(least(actor,p_contact),greatest(actor,p_contact))
    on conflict(user_low,user_high) do nothing;
  select id into conversation from public.chat_conversations where user_low=least(actor,p_contact) and user_high=greatest(actor,p_contact);
  insert into public.chat_participants(conversation_id,user_id) values(conversation,actor),(conversation,p_contact) on conflict do nothing;
  return jsonb_build_object('id',conversation);
end;
$$;
create function public.chat_bootstrap() returns jsonb
language plpgsql stable security definer set search_path=public as $$
declare actor uuid:=public.chat_require_employee(); items jsonb; unread bigint;
begin
  select coalesce(jsonb_agg(to_jsonb(x) order by x.last_message_at desc nulls last,x.id),'[]'::jsonb),coalesce(sum(x.unread_count),0)
  into items,unread from (
    select c.id,jsonb_build_object('id',peer.id,'full_name',coalesce(nullif(peer.full_name,''),peer.username,'Employee'),'role',peer.role::text) peer,
      c.last_message_at,(select left(m.body,100) from public.chat_messages m where m.conversation_id=c.id order by m.seq desc limit 1) last_message_preview,
      (select count(*) from public.chat_messages m where m.conversation_id=c.id and m.seq>me.read_seq and m.sender_id<>actor) unread_count,
      public.chat_pair_allowed(c.user_low,c.user_high) can_send,theirs.read_seq peer_read_seq
    from public.chat_conversations c
    join public.chat_participants me on me.conversation_id=c.id and me.user_id=actor
    join public.profiles peer on peer.id=case when c.user_low=actor then c.user_high else c.user_low end
    join public.chat_participants theirs on theirs.conversation_id=c.id and theirs.user_id=peer.id
    where public.chat_can_read(c.id)
  ) x;
  return jsonb_build_object('userId',actor,'canMonitor',public.chat_can_monitor(),'canManage',public.chat_can_manage(),
    'limits',public.chat_limits(),'conversations',items,'unreadCount',unread);
end;
$$;
create function public.chat_history(p_conversation uuid,p_before bigint default null,p_limit integer default 40) returns jsonb
language plpgsql stable security definer set search_path=public as $$
declare actor uuid:=public.chat_require_employee(); items jsonb; oldest bigint; more boolean;
begin
  if not public.chat_can_read(p_conversation) then raise exception using errcode='42501',message='Conversation is unavailable.'; end if;
  select coalesce(jsonb_agg(public.chat_message_json(x.id) order by x.seq),'[]'::jsonb),min(x.seq) into items,oldest
  from (select id,seq from public.chat_messages where conversation_id=p_conversation and (p_before is null or seq<p_before)
    order by seq desc limit greatest(1,least(coalesce(p_limit,40),100))) x;
  select exists(select 1 from public.chat_messages where conversation_id=p_conversation and seq<oldest) into more;
  return jsonb_build_object('messages',items,'hasMore',more,'peer_read_seq',(select read_seq from public.chat_participants where conversation_id=p_conversation and user_id<>actor),
    'can_send',(select public.chat_pair_allowed(user_low,user_high) from public.chat_conversations where id=p_conversation));
end;
$$;
create function public.chat_send(p_conversation uuid,p_client_id uuid,p_body text default '',p_attachments uuid[] default '{}') returns jsonb
language plpgsql security definer set search_path=public as $$
declare actor uuid:=public.chat_require_employee(); c public.chat_conversations; existing public.chat_messages; message uuid;
  attachment_count integer; normalized text:=btrim(coalesce(p_body,''));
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
  select count(*) into attachment_count from public.chat_attachments
    where id=any(coalesce(p_attachments,'{}')) and conversation_id=p_conversation and owner_id=actor
    and message_id is null and status='ready' and created_at>clock_timestamp()-interval '24 hours';
  if attachment_count<>cardinality(coalesce(p_attachments,'{}')) then raise exception using errcode='42501',message='An attachment is unavailable.'; end if;
  update public.chat_conversations set last_seq=last_seq+1,last_message_at=clock_timestamp() where id=p_conversation returning * into c;
  insert into public.chat_messages(conversation_id,seq,sender_id,client_id,body)
    values(p_conversation,c.last_seq,actor,p_client_id,normalized) returning id into message;
  update public.chat_attachments set message_id=message where id=any(coalesce(p_attachments,'{}'));
  return public.chat_message_json(message);
end;
$$;
create function public.chat_read(p_conversation uuid,p_seq bigint) returns jsonb
language plpgsql security definer set search_path=public as $$
declare actor uuid:=public.chat_require_employee(); capped bigint;
begin
  if not public.chat_can_read(p_conversation) then raise exception using errcode='42501',message='Conversation is unavailable.'; end if;
  if p_seq is null or p_seq<0 then raise exception using errcode='22023',message='Invalid read position.'; end if;
  select least(p_seq,last_seq) into capped from public.chat_conversations where id=p_conversation;
  update public.chat_participants set read_seq=capped,read_at=clock_timestamp()
    where conversation_id=p_conversation and user_id=actor and read_seq<capped;
  return jsonb_build_object('ok',true);
end;
$$;
create function public.chat_reserve_attachment(p_conversation uuid,p_name text,p_bytes integer,p_mime text,p_kind text,p_duration_ms integer default null) returns jsonb
language plpgsql security definer set search_path=public as $$
declare actor uuid:=public.chat_require_employee(); c public.chat_conversations; config public.chat_settings; attachment uuid:=gen_random_uuid(); object_name text;
begin
  if not public.chat_can_read(p_conversation) then raise exception using errcode='42501',message='Conversation is unavailable.'; end if;
  select * into c from public.chat_conversations where id=p_conversation;
  perform pg_advisory_xact_lock(hashtextextended('chat-pair:'||c.user_low::text||c.user_high::text,0));
  if not public.chat_pair_allowed(c.user_low,c.user_high) then raise exception using errcode='42501',message='Contact permission has been revoked.'; end if;
  select * into config from public.chat_settings;
  if p_bytes is null or p_bytes<=0 or p_kind is null or p_name is null or length(p_name) not between 1 and 160 or p_name ~ '[[:cntrl:]/\\]'
    or not coalesce(((p_kind='file' and p_mime='application/pdf' or p_kind='image' and p_mime='image/jpeg') and p_duration_ms is null and p_bytes<=config.file_bytes)
      or (p_kind='voice' and p_mime in ('audio/webm','audio/ogg','audio/mp4') and p_duration_ms between 1 and config.voice_seconds*1000 and p_bytes<=config.voice_bytes),false) then
    raise exception using errcode='22023',message='Invalid attachment type, size or duration.';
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
-- The upload endpoint calls this in a separate committed request BEFORE reading
-- or parsing bytes, so rejected/invalid media still consume a durable attempt.
create function public.chat_begin_upload(p_conversation uuid) returns jsonb
language plpgsql security definer set search_path=public as $$
declare actor uuid:=public.chat_require_employee(); c public.chat_conversations; budget public.chat_upload_budgets;
begin
  if not public.chat_can_read(p_conversation) then raise exception using errcode='42501',message='Conversation is unavailable.'; end if;
  select * into c from public.chat_conversations where id=p_conversation;
  perform pg_advisory_xact_lock(hashtextextended('chat-pair:'||c.user_low::text||c.user_high::text,0));
  if not public.chat_pair_allowed(c.user_low,c.user_high) then raise exception using errcode='42501',message='Contact permission has been revoked.'; end if;
  insert into public.chat_upload_budgets(user_id) values(actor) on conflict do nothing;
  select * into budget from public.chat_upload_budgets where user_id=actor for update;
  if budget.window_start<=clock_timestamp()-interval '1 minute' then
    update public.chat_upload_budgets set window_start=clock_timestamp(),attempts=1 where user_id=actor;
  elsif budget.attempts>=10 then
    raise exception using errcode='P0001',message='CHAT_RATE_LIMIT';
  else
    update public.chat_upload_budgets set attempts=attempts+1 where user_id=actor;
  end if;
  return jsonb_build_object('limits',public.chat_limits());
end;
$$;
-- Finalization is callable only by the trusted server after byte validation and
-- private storage upload. A browser cannot fabricate a ready attachment.
create function public.chat_finalize_attachment(p_attachment uuid,p_actor uuid) returns jsonb
language plpgsql security definer set search_path=public as $$
declare a public.chat_attachments; c public.chat_conversations;
begin
  if auth.role() is distinct from 'service_role' then raise exception using errcode='42501',message='Trusted upload finalization is required.'; end if;
  select * into a from public.chat_attachments where id=p_attachment for update;
  select * into c from public.chat_conversations where id=a.conversation_id;
  if a.id is null or p_actor is null or a.owner_id<>p_actor or a.status<>'uploading' or not public.chat_pair_allowed(c.user_low,c.user_high) then
    raise exception using errcode='42501',message='Attachment is unavailable.';
  end if;
  update public.chat_attachments set status='ready' where id=a.id;
  return jsonb_build_object('id',a.id,'name',a.name,'bytes',a.bytes,'mime',a.mime,'kind',a.kind,'duration_ms',a.duration_ms);
end;
$$;
create function public.chat_attachment_access(p_attachment uuid,p_monitor boolean default false) returns jsonb
language plpgsql security definer set search_path=public as $$
declare actor uuid:=public.chat_require_employee(); a public.chat_attachments;
begin
  select * into a from public.chat_attachments where id=p_attachment and status='ready' and message_id is not null;
  if a.id is null then raise exception using errcode='42501',message='Attachment is unavailable.'; end if;
  if p_monitor then
    if not public.chat_can_monitor() then raise exception using errcode='42501',message='Chat monitoring permission is required.'; end if;
    insert into public.chat_monitor_audit(admin_id,conversation_id,attachment_id,action) values(actor,a.conversation_id,a.id,'attachment');
  elsif not public.chat_can_read(a.conversation_id) then
    raise exception using errcode='42501',message='Attachment is unavailable.';
  end if;
  return jsonb_build_object('id',a.id,'object_path',a.object_path,'name',a.name,'bytes',a.bytes,'mime',a.mime,'kind',a.kind,'duration_ms',a.duration_ms);
end;
$$;
create function public.chat_abandon_attachment(p_attachment uuid,p_actor uuid) returns jsonb
language plpgsql security definer set search_path=public as $$
declare result jsonb;
begin
  if auth.role() is distinct from 'service_role' then raise exception using errcode='42501',message='Trusted upload cleanup is required.'; end if;
  update public.chat_attachments set status='deleting' where id=p_attachment and owner_id=p_actor and message_id is null
    returning jsonb_build_object('id',id,'object_path',object_path) into result;
  return result;
end;
$$;
create function public.chat_orphan_candidates(p_limit integer default 50) returns jsonb
language plpgsql security definer set search_path=public as $$
declare result jsonb;
begin
  if auth.role() is distinct from 'service_role' then raise exception using errcode='42501',message='Trusted cleanup is required.'; end if;
  with selected as (
    select id from public.chat_attachments where message_id is null and created_at<clock_timestamp()-interval '24 hours'
    order by created_at limit greatest(1,least(coalesce(p_limit,50),100)) for update skip locked
  ), claimed as (
    update public.chat_attachments a set status='deleting' from selected s where a.id=s.id returning a.id,a.object_path
  ) select coalesce(jsonb_agg(to_jsonb(claimed)),'[]'::jsonb) into result from claimed;
  return result;
end;
$$;
create function public.chat_finish_cleanup(p_attachment uuid) returns jsonb
language plpgsql security definer set search_path=public as $$
begin
  if auth.role() is distinct from 'service_role' then raise exception using errcode='42501',message='Trusted cleanup is required.'; end if;
  delete from public.chat_attachments where id=p_attachment and message_id is null and status='deleting';
  return jsonb_build_object('ok',true);
end;
$$;
create function public.chat_monitor_list(p_search text default '',p_from timestamptz default null,p_to timestamptz default null,p_offset integer default 0) returns jsonb
language plpgsql security definer set search_path=public as $$
declare actor uuid:=public.chat_require_employee(); items jsonb; ids uuid[]; count_items integer;
begin
  if not public.chat_can_monitor() then raise exception using errcode='42501',message='Chat monitoring permission is required.'; end if;
  select coalesce(jsonb_agg(x.payload order by x.last_message_at desc nulls last,x.id),'[]'::jsonb),array_agg(x.id),count(*) into items,ids,count_items
  from (
    select c.id,c.last_message_at,jsonb_build_object('id',c.id,'last_message_at',c.last_message_at,'participants',(
      select jsonb_agg(jsonb_build_object('id',p.id,'full_name',coalesce(nullif(p.full_name,''),p.username,'Employee'),'role',p.role::text) order by p.id)
      from public.profiles p where p.id in(c.user_low,c.user_high))) payload
    from public.chat_conversations c where
      (coalesce(p_search,'')='' or exists(select 1 from public.profiles p where p.id in(c.user_low,c.user_high)
        and (coalesce(p.full_name,'')||' '||coalesce(p.username,'')) ilike '%'||left(p_search,100)||'%'))
      and ((p_from is null and p_to is null) or exists(select 1 from public.chat_messages m where m.conversation_id=c.id
        and (p_from is null or m.created_at>=p_from) and (p_to is null or m.created_at<p_to)))
    order by c.last_message_at desc nulls last,c.id offset greatest(0,least(coalesce(p_offset,0),100000)) limit 40
  ) x;
  insert into public.chat_monitor_audit(admin_id,conversation_id,action) select actor,unnest(ids),'list';
  if count_items=0 then insert into public.chat_monitor_audit(admin_id,action) values(actor,'list'); end if;
  return jsonb_build_object('conversations',items,'hasMore',count_items=40);
end;
$$;
create function public.chat_monitor_history(p_conversation uuid,p_before bigint default null,p_limit integer default 40,p_from timestamptz default null,p_to timestamptz default null) returns jsonb
language plpgsql security definer set search_path=public as $$
declare actor uuid:=public.chat_require_employee(); items jsonb; oldest bigint; more boolean;
begin
  if not public.chat_can_monitor() then raise exception using errcode='42501',message='Chat monitoring permission is required.'; end if;
  if not exists(select 1 from public.chat_conversations where id=p_conversation) then raise exception using errcode='42501',message='Conversation is unavailable.'; end if;
  insert into public.chat_monitor_audit(admin_id,conversation_id,action) values(actor,p_conversation,'history');
  select coalesce(jsonb_agg(public.chat_message_json(x.id) order by x.seq),'[]'::jsonb),min(x.seq) into items,oldest from (
    select id,seq from public.chat_messages where conversation_id=p_conversation and (p_before is null or seq<p_before)
      and (p_from is null or created_at>=p_from) and (p_to is null or created_at<p_to)
    order by seq desc limit greatest(1,least(coalesce(p_limit,40),100))) x;
  select exists(select 1 from public.chat_messages where conversation_id=p_conversation and seq<oldest
    and (p_from is null or created_at>=p_from) and (p_to is null or created_at<p_to)) into more;
  return jsonb_build_object('messages',items,'hasMore',more);
end;
$$;
create function public.chat_admin_settings() returns jsonb
language plpgsql stable security definer set search_path=public as $$
begin
  if not public.chat_can_manage() then raise exception using errcode='42501',message='Chat administration requires Admin access.'; end if;
  return jsonb_build_object('employees',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'full_name',coalesce(nullif(full_name,''),username,'Employee'),'role',role::text) order by full_name,id),'[]'::jsonb)
      from public.profiles where is_active and status='Active' and role::text<>'Company Owner'),
    'contacts',(select coalesce(jsonb_agg(jsonb_build_object('user_low',user_low,'user_high',user_high)),'[]'::jsonb) from public.chat_contacts_allowed),
    'monitors',(select coalesce(jsonb_agg(jsonb_build_object('user_id',user_id)),'[]'::jsonb) from public.chat_monitors),'limits',public.chat_limits());
end;
$$;
create function public.chat_admin_contact(p_first uuid,p_second uuid,p_allowed boolean) returns jsonb
language plpgsql security definer set search_path=public as $$
begin
  if not public.chat_can_manage() then raise exception using errcode='42501',message='Chat administration requires Admin access.'; end if;
  if p_first is null or p_second is null or p_allowed is null or p_first=p_second then raise exception using errcode='22023',message='Choose two different employees.'; end if;
  perform pg_advisory_xact_lock(hashtextextended('chat-pair:'||least(p_first,p_second)::text||greatest(p_first,p_second)::text,0));
  if p_allowed then
    if (select count(*) from public.profiles where id in(p_first,p_second) and is_active and status='Active' and role::text<>'Company Owner')<>2 then
      raise exception using errcode='42501',message='This contact is unavailable.';
    end if;
    insert into public.chat_contacts_allowed(user_low,user_high,granted_by) values(least(p_first,p_second),greatest(p_first,p_second),auth.uid()) on conflict do nothing;
  else
    delete from public.chat_contacts_allowed where user_low=least(p_first,p_second) and user_high=greatest(p_first,p_second);
  end if;
  insert into public.chat_monitor_audit(admin_id,action) values(auth.uid(),case when p_allowed then 'contact_grant' else 'contact_revoke' end);
  return jsonb_build_object('ok',true);
end;
$$;
create function public.chat_admin_monitor(p_user uuid,p_allowed boolean) returns jsonb
language plpgsql security definer set search_path=public as $$
begin
  if not public.chat_can_manage() then raise exception using errcode='42501',message='Chat administration requires Admin access.'; end if;
  if p_allowed is null or not public.chat_active(p_user) then raise exception using errcode='22023',message='Choose an active employee.'; end if;
  if p_allowed then
    insert into public.chat_monitors(user_id,granted_by) values(p_user,auth.uid()) on conflict do nothing;
  else
    delete from public.chat_monitors where user_id=p_user;
  end if;
  insert into public.chat_monitor_audit(admin_id,action) values(auth.uid(),case when p_allowed then 'monitor_grant' else 'monitor_revoke' end);
  return jsonb_build_object('ok',true);
end;
$$;
create function public.chat_admin_limits(p_file_bytes integer,p_voice_bytes integer,p_voice_seconds integer) returns jsonb
language plpgsql security definer set search_path=public as $$
begin
  if not public.chat_can_manage() then raise exception using errcode='42501',message='Chat administration requires Admin access.'; end if;
  if p_file_bytes is null or p_file_bytes not between 1024 and 3670016
    or p_voice_bytes is null or p_voice_bytes not between 1024 and 3670016
    or p_voice_seconds is null or p_voice_seconds not between 1 and 300 then
    raise exception using errcode='22023',message='File and voice limits must be 1 KiB to 3.5 MiB; voice duration must be 1 to 300 seconds.';
  end if;
  update public.chat_settings set file_bytes=p_file_bytes,voice_bytes=p_voice_bytes,voice_seconds=p_voice_seconds;
  insert into public.chat_monitor_audit(admin_id,action) values(auth.uid(),'limits');
  return public.chat_limits();
end;
$$;

-- Participant reads support authorized Postgres Changes subscriptions. Monitors
-- deliberately have NO direct-table bypass: every monitoring read uses an audited
-- RPC. No browser has DML grants, even on rows it can select.
do $$ declare t text; f record; begin
  foreach t in array array['chat_settings','chat_contacts_allowed','chat_monitors','chat_conversations','chat_participants','chat_messages','chat_attachments','chat_upload_budgets','chat_monitor_audit'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public,anon,authenticated,service_role',t);
  end loop;
  for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'chat\_%' escape '\' loop
    execute format('revoke all on function %s from public,anon,authenticated,service_role',f.signature);
  end loop;
end $$;
grant select on public.chat_conversations,public.chat_participants,public.chat_messages,public.chat_attachments to authenticated;
create policy chat_conversations_participant on public.chat_conversations for select to authenticated using(public.chat_can_read(id));
create policy chat_participants_participant on public.chat_participants for select to authenticated using(public.chat_can_read(conversation_id));
create policy chat_messages_participant on public.chat_messages for select to authenticated using(public.chat_can_read(conversation_id));
create policy chat_attachments_participant on public.chat_attachments for select to authenticated using(public.chat_can_read(conversation_id) and message_id is not null and status='ready');
grant execute on function public.chat_can_read(uuid),public.chat_can_monitor(),public.chat_can_manage(),public.chat_bootstrap(),public.chat_contacts(text),
  public.chat_start(uuid),public.chat_history(uuid,bigint,integer),public.chat_send(uuid,uuid,text,uuid[]),public.chat_read(uuid,bigint),
  public.chat_begin_upload(uuid),public.chat_reserve_attachment(uuid,text,integer,text,text,integer),public.chat_attachment_access(uuid,boolean),
  public.chat_monitor_list(text,timestamptz,timestamptz,integer),public.chat_monitor_history(uuid,bigint,integer,timestamptz,timestamptz),
  public.chat_admin_settings(),public.chat_admin_contact(uuid,uuid,boolean),public.chat_admin_monitor(uuid,boolean),public.chat_admin_limits(integer,integer,integer) to authenticated;
grant execute on function public.chat_finalize_attachment(uuid,uuid),public.chat_abandon_attachment(uuid,uuid),public.chat_orphan_candidates(integer),public.chat_finish_cleanup(uuid) to service_role;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
  values('employee-chat','employee-chat',false,3670016,array['application/pdf','image/jpeg','audio/webm','audio/ogg','audio/mp4'])
  on conflict(id) do update set public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;
-- Existing broad storage policies must not accidentally expose this bucket.
-- Trusted service-role server requests bypass RLS; authenticated clients never do.
create policy employee_chat_private_guard on storage.objects as restrictive for all to authenticated,anon
  using(bucket_id<>'employee-chat') with check(bucket_id<>'employee-chat');

do $$ declare t text; begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime') then
    foreach t in array array['chat_conversations','chat_messages','chat_participants'] loop
      if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename=t) then
        execute format('alter publication supabase_realtime add table public.%I',t);
      end if;
    end loop;
  end if;
end $$;

commit;
