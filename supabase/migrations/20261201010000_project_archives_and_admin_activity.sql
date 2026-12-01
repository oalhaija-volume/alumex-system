begin;

-- Retain the project and every related record. The existing archived_* fields
-- are the deletion marker; restoring only removes that marker.
alter table public.audit_events
  add column if not exists actor_name text,
  add column if not exists project_id uuid,
  add column if not exists project_label text,
  add column if not exists changed_fields text[] not null default '{}';
create index if not exists audit_events_system_timeline_idx
  on public.audit_events(created_at desc,id desc);
create index if not exists audit_events_project_timeline_idx
  on public.audit_events(project_id,created_at desc);

-- These intents cannot be supplied through a browser or the service-role REST
-- API. Only the validated owner-executed archive/restore transaction writes one.
create table public.project_archive_write_intents (
  transaction_id bigint not null,
  project_id uuid not null,
  action text not null check(action in ('archive','restore')),
  actor_id uuid not null,
  primary key(transaction_id,project_id)
);
alter table public.project_archive_write_intents enable row level security;
revoke all on public.project_archive_write_intents from public,anon,authenticated,service_role;

create function public.set_audit_actor(p_actor uuid)
returns void language plpgsql security definer set search_path=public as $$
begin
  if coalesce(auth.role(),'')<>'service_role'
    and (auth.role() is distinct from 'authenticated' or p_actor is distinct from auth.uid()) then
    raise exception using errcode='42501',message='The actor does not match the authenticated user.';
  end if;
  if not exists(select 1 from public.profiles where id=p_actor and is_active and status='Active') then
    raise exception using errcode='42501',message='An active employee is required.';
  end if;
  perform set_config('alumex.audit_actor',p_actor::text,true);
end;
$$;
revoke all on function public.set_audit_actor(uuid) from public,anon,authenticated,service_role;

create function public.audit_actor_id()
returns uuid language plpgsql stable security definer set search_path=public as $$
declare candidate text;
begin
  if auth.role()='authenticated' then return auth.uid(); end if;
  if auth.role()='service_role' then
    candidate:=nullif(current_setting('alumex.audit_actor',true),'');
    if candidate is null then
      candidate:=nullif(current_setting('request.headers',true),'')::jsonb->>'x-alumex-actor-id';
    end if;
    if candidate ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      and exists(select 1 from public.profiles where id=candidate::uuid) then return candidate::uuid; end if;
  end if;
  return null;
end;
$$;
revoke all on function public.audit_actor_id() from public,anon,authenticated,service_role;

-- Resolve parentage without returning commercial data or relying on caller RLS.
-- A null result means a non-project entity such as an employee or catalog item.
create function public.activity_project_id(p_table text,p_row jsonb)
returns uuid language plpgsql stable security definer set search_path=public as $$
declare target uuid; parent uuid; kind text;
begin
  if p_table='projects' then return (p_row->>'id')::uuid; end if;
  if p_row->>'project_id' is not null then return (p_row->>'project_id')::uuid; end if;
  if p_row->>'quotation_version_id' is not null then
    select q.project_id into target from public.quotation_versions v
      join public.quotations q on q.id=v.quotation_id where v.id=(p_row->>'quotation_version_id')::uuid;
    return target;
  end if;
  if p_row->>'quotation_id' is not null then
    select project_id into target from public.quotations where id=(p_row->>'quotation_id')::uuid;
    return target;
  end if;
  if p_row->>'contract_id' is not null then
    select project_id into target from public.contracts where id=(p_row->>'contract_id')::uuid;
    return target;
  end if;
  if p_row->>'measurement_request_id' is not null then
    select project_id into target from public.measurement_requests where id=(p_row->>'measurement_request_id')::uuid;
    return target;
  end if;
  if p_row->>'delivery_assignment_id' is not null then
    select project_id into target from public.delivery_assignments where id=(p_row->>'delivery_assignment_id')::uuid;
    return target;
  end if;
  if p_table in ('audit_events','activity_logs','notifications') then
    kind:=p_row->>'entity_type'; parent:=(p_row->>'entity_id')::uuid;
    case kind
      when 'project' then return parent;
      when 'opening' then select project_id into target from public.openings where id=parent;
      when 'quotation' then select project_id into target from public.quotations where id=parent;
      when 'quotation_version' then select q.project_id into target from public.quotation_versions v join public.quotations q on q.id=v.quotation_id where v.id=parent;
      when 'quotation_item' then select q.project_id into target from public.quotation_items i join public.quotations q on q.id=i.quotation_id where i.id=parent;
      when 'contract' then select project_id into target from public.contracts where id=parent;
      when 'measurement_request' then select project_id into target from public.measurement_requests where id=parent;
      when 'follow_up_task' then select project_id into target from public.follow_up_tasks where id=parent;
      when 'appointment' then select project_id into target from public.appointments where id=parent;
      when 'document' then select public.activity_project_id('documents',to_jsonb(d)) into target from public.documents d where d.id=parent;
      else return null;
    end case;
  end if;
  return target;
end;
$$;
revoke all on function public.activity_project_id(text,jsonb) from public,anon,authenticated,service_role;

create function public.project_is_active(p_project uuid)
returns boolean language sql stable security definer set search_path=public as $$
  select exists(select 1 from public.projects where id=p_project and archived_at is null);
$$;
revoke all on function public.project_is_active(uuid) from public,anon;
grant execute on function public.project_is_active(uuid) to authenticated,service_role;

create function public.activity_entity_is_active(p_table text,p_row jsonb)
returns boolean language plpgsql stable security definer set search_path=public as $$
declare target uuid:=public.activity_project_id(p_table,p_row);
begin
  return target is null or public.project_is_active(target);
end;
$$;
revoke all on function public.activity_entity_is_active(text,jsonb) from public,anon;
grant execute on function public.activity_entity_is_active(text,jsonb) to authenticated,service_role;

-- The existing helper is also called by service-role RPCs before replaying old
-- offline receipts. Preserve every installed geography and assignment check.
do $active_guards$
declare definition text; patched text;
begin
  select pg_get_functiondef('public.require_indoor_project_branch(uuid,uuid)'::regprocedure) into definition;
  patched:=replace(definition,'if not found or not public.employee_can_access_project_row(',
    'if not found or project.archived_at is not null or not public.employee_can_access_project_row(');
  if patched=definition then
    patched:=replace(definition,'if not found or not (public.employee_can_access_project_row(',
      'if not found or project.archived_at is not null or not (public.employee_can_access_project_row(');
  end if;
  if patched=definition then raise exception 'Unexpected project access guard; archive migration was not applied.'; end if;
  execute patched;

  select prosrc into definition from pg_proc where oid='public.can_access_indoor_project_branch(uuid)'::regprocedure;
  if position('public.has_global_project_access() or exists(' in definition)=0 then
    raise exception 'Unexpected project branch predicate; archive migration was not applied.';
  end if;
  -- This installed helper is a single boolean SQL expression.
  definition:=regexp_replace(definition,'\mselect\M','select public.project_is_active(target_project_id) and (','i');
  definition:=regexp_replace(definition,';[[:space:]]*$',');');
  execute 'create or replace function public.can_access_indoor_project_branch(target_project_id uuid) returns boolean '
    ||'language sql stable security definer set search_path=public as '||quote_literal(definition);
end;
$active_guards$;

-- Keep an Admin's named measurement approval as retained project data. Its
-- access predicate already requires archived_at IS NULL, so archiving suspends
-- access without destroying the approval needed for a faithful restoration.
do $retain_measurement_approval$
declare definition text; marker text:='or new.archived_at is not null)';
begin
  select pg_get_functiondef('public.protect_measurement_rotation_exception()'::regprocedure) into definition;
  if cardinality(string_to_array(definition,marker))<>2 then
    raise exception 'Unexpected measurement approval guard; archive migration was not applied.';
  end if;
  execute replace(definition,marker,')');
end;
$retain_measurement_approval$;
alter table public.projects drop constraint projects_measurement_exception_check;
alter table public.projects add constraint projects_measurement_exception_check check (
  (measurement_exception_employee_id is null and measurement_exception_assignment_id is null and measurement_exception_reason is null)
  or (measurement_exception_employee_id is not null and measurement_exception_assignment_id is not null
    and measurement_exception_reason is not null and length(btrim(measurement_exception_reason)) between 1 and 1000
    and assigned_outdoor_sales_id is not null and measurement_assignment_id is not null
    and measurement_exception_employee_id=assigned_outdoor_sales_id
    and measurement_exception_assignment_id=measurement_assignment_id
    and coalesce(branch in ('Karkh','Rasafa'),false)
    and coalesce(structure_readiness='ready' and sales_status='new_lead',false))
);

create policy project_archive_visibility on public.projects as restrictive for all to authenticated
  using(archived_at is null) with check(archived_at is null);

create function public.protect_project_archive()
returns trigger language plpgsql security definer set search_path=public as $$
declare intent public.project_archive_write_intents;
begin
  if tg_op='DELETE' then
    raise exception using errcode='42501',message='Projects must be deleted through the recoverable archive action.';
  end if;
  if tg_op='INSERT' then
    if new.archived_at is not null or new.archived_by is not null or new.archive_reason is not null then
      raise exception using errcode='42501',message='Projects cannot be created as deleted.';
    end if;
    return new;
  end if;
  if old.archived_at is not null or row(new.archived_at,new.archived_by,new.archive_reason)
    is distinct from row(old.archived_at,old.archived_by,old.archive_reason) then
    select * into intent from public.project_archive_write_intents
      where transaction_id=txid_current() and project_id=old.id;
    if intent.project_id is null
      or (intent.action='archive' and (old.archived_at is not null or new.archived_at is null or new.archived_by is distinct from intent.actor_id))
      or (intent.action='restore' and (old.archived_at is null or new.archived_at is not null or new.archived_by is not null or new.archive_reason is not null)) then
      raise exception using errcode='42501',message='Deleted projects are read-only. Use the authorized delete or restore action.';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.protect_project_archive() from public,anon,authenticated,service_role;
create trigger projects_protect_archive before insert or update or delete on public.projects
  for each row execute function public.protect_project_archive();

create function public.protect_archived_project_child()
returns trigger language plpgsql security definer set search_path=public as $$
declare target uuid; previous_target uuid; target_archived timestamptz;
begin
  if tg_op<>'DELETE' then target:=public.activity_project_id(tg_table_name,to_jsonb(new)); end if;
  if tg_op<>'INSERT' then previous_target:=public.activity_project_id(tg_table_name,to_jsonb(old)); end if;
  -- Locking the parent serializes child changes with archive and restore.
  for target in select distinct p from unnest(array[target,previous_target]) p where p is not null order by p loop
    select archived_at into target_archived from public.projects where id=target for share;
    if target_archived is not null then
      raise exception using errcode='42501',message='This project was deleted. Its archived records are read-only.';
    end if;
  end loop;
  if tg_op='DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function public.protect_archived_project_child() from public,anon,authenticated,service_role;

-- Cover every installed project relation plus indirect children. Restrictive
-- policies preserve all existing branch, commercial and ownership permissions.
do $children$
declare relation record;
begin
  for relation in
    select distinct c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
    join pg_attribute a on a.attrelid=c.oid
    where n.nspname='public' and c.relkind='r' and not a.attisdropped
      and a.attname in ('project_id','quotation_id','quotation_version_id','contract_id','measurement_request_id','delivery_assignment_id')
      and c.relname not in ('projects','audit_events','deleted_project_ids','project_file_cleanup','project_archive_write_intents')
  loop
    execute format('alter table public.%I enable row level security',relation.relname);
    execute format('create policy project_archive_visibility on public.%I as restrictive for all to authenticated '
      ||'using(public.activity_entity_is_active(%L,to_jsonb(%I))) with check(public.activity_entity_is_active(%L,to_jsonb(%I)))',
      relation.relname,relation.relname,relation.relname,relation.relname,relation.relname);
    execute format('create trigger archive_project_write_guard before insert or update or delete on public.%I '
      ||'for each row execute function public.protect_archived_project_child()',relation.relname);
  end loop;
end;
$children$;

create policy project_archive_visibility on public.notifications as restrictive for select to authenticated
  using(public.activity_entity_is_active('notifications',to_jsonb(notifications)));
create policy project_archive_visibility on public.activity_logs as restrictive for select to authenticated
  using(public.activity_entity_is_active('activity_logs',to_jsonb(activity_logs)));

-- Existing storage branch helpers allow leadership globally. Apply an
-- independent archive boundary so an old attachment link cannot bypass it.
create function public.archived_project_storage_is_active(p_bucket text,p_path text)
returns boolean language plpgsql stable security definer set search_path=public as $$
declare prefix text;
begin
  if p_bucket not in ('project-attachments','signed-contracts-private') then return true; end if;
  if exists(select 1 from public.documents d where d.storage_bucket=p_bucket and d.storage_path=p_path) then
    return not exists(select 1 from public.documents d where d.storage_bucket=p_bucket and d.storage_path=p_path
      and not public.activity_entity_is_active('documents',to_jsonb(d)));
  end if;
  prefix:=split_part(p_path,'/',1);
  if prefix ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return public.project_is_active(prefix::uuid);
  end if;
  return true;
end;
$$;
revoke all on function public.archived_project_storage_is_active(text,text) from public,anon;
grant execute on function public.archived_project_storage_is_active(text,text) to authenticated,service_role;
do $storage$
begin
  if to_regclass('storage.objects') is not null then
    create policy project_archive_visibility on storage.objects as restrictive for all to authenticated
      using(public.archived_project_storage_is_active(bucket_id,name))
      with check(public.archived_project_storage_is_active(bucket_id,name));
  end if;
end;
$storage$;

create function public.archive_projects(p_project_ids uuid[],p_actor uuid,p_reason text default null)
returns table(project_id uuid,archived_at timestamptz)
language plpgsql security definer set search_path=public as $$
declare actor public.profiles; requested uuid[]; target uuid; project public.projects; archive_time timestamptz:=clock_timestamp();
begin
  perform public.set_audit_actor(p_actor);
  select * into actor from public.profiles where id=p_actor for share;
  if actor.id is null or actor.is_active is not true or actor.status is distinct from 'Active'
    or actor.role::text not in ('Admin','Indoor Sales') then
    raise exception using errcode='42501',message='Only Admin and Indoor Sales can delete projects.';
  end if;
  select array_agg(distinct value order by value) into requested from unnest(p_project_ids) value where value is not null;
  if coalesce(cardinality(requested),0) not between 1 and 100 then
    raise exception using errcode='22023',message='Choose between 1 and 100 projects.';
  end if;
  if p_reason is not null and length(btrim(p_reason))>1000 then
    raise exception using errcode='22023',message='The deletion reason must be at most 1000 characters.';
  end if;
  -- Validate and lock the entire batch before updating any project.
  foreach target in array requested loop
    perform pg_advisory_xact_lock(hashtextextended(target::text,17));
    select * into project from public.projects where id=target for update;
    if not found then raise exception using errcode='P0002',message='Project not found.'; end if;
    if actor.role::text<>'Admin' and not public.employee_can_access_project_row(p_actor,
      project.branch,project.created_by,project.assigned_outdoor_sales_id,project.governorate,project.governorate_office,project.measurement_branch) then
      raise exception using errcode='42501',message='Project is not available to this employee.';
    end if;
  end loop;
  foreach target in array requested loop
    if exists(select 1 from public.projects p where p.id=target and p.archived_at is null) then
      insert into public.project_archive_write_intents values(txid_current(),target,'archive',p_actor);
      update public.projects p set archived_at=archive_time,archived_by=p_actor,
        archive_reason=coalesce(nullif(btrim(p_reason),''),'Deleted by '||actor.role::text),last_updated_by=p_actor
      where p.id=target;
      delete from public.project_archive_write_intents where transaction_id=txid_current() and project_archive_write_intents.project_id=target;
    end if;
  end loop;
  return query select p.id,p.archived_at from public.projects p where p.id=any(requested) order by p.id;
end;
$$;
revoke all on function public.archive_projects(uuid[],uuid,text) from public,anon,authenticated;
grant execute on function public.archive_projects(uuid[],uuid,text) to service_role;

create function public.restore_project(p_project uuid,p_actor uuid)
returns public.projects language plpgsql security definer set search_path=public as $$
declare actor public.profiles; project public.projects;
begin
  perform public.set_audit_actor(p_actor);
  select * into actor from public.profiles where id=p_actor for share;
  if actor.id is null or actor.is_active is not true or actor.status is distinct from 'Active' or actor.role::text<>'Admin' then
    raise exception using errcode='42501',message='Only Admin can restore deleted projects.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_project::text,17));
  select * into project from public.projects where id=p_project for update;
  if not found then raise exception using errcode='P0002',message='Project not found.'; end if;
  if project.archived_at is null then return project; end if;
  insert into public.project_archive_write_intents values(txid_current(),p_project,'restore',p_actor);
  update public.projects set archived_at=null,archived_by=null,archive_reason=null,last_updated_by=p_actor
    where id=p_project returning * into project;
  delete from public.project_archive_write_intents where transaction_id=txid_current() and project_id=p_project;
  return project;
end;
$$;
revoke all on function public.restore_project(uuid,uuid) from public,anon,authenticated;
grant execute on function public.restore_project(uuid,uuid) to service_role;

-- Keep already-open Admin clients compatible, while replacing their destructive
-- implementation. No file cleanup, tombstones, child deletion or receipt removal.
create or replace function public.delete_projects_as_admin(target_project_ids uuid[],actor_user_id uuid)
returns table(deleted_project_id uuid) language plpgsql security definer set search_path=public as $$
begin
  if not exists(select 1 from public.profiles where id=actor_user_id and role::text='Admin' and is_active and status='Active') then
    raise exception 'Only an active Admin can delete projects.';
  end if;
  return query select archived.project_id from public.archive_projects(target_project_ids,actor_user_id,'Deleted by Admin') archived;
end;
$$;
revoke all on function public.delete_projects_as_admin(uuid[],uuid) from public,anon,authenticated;
grant execute on function public.delete_projects_as_admin(uuid[],uuid) to service_role;

-- Existing RPCs keep their validation and body. Bind their actor once per
-- transaction so all related row triggers attribute work to the same employee.
do $rpc_actors$
declare routine record; argument_name text; body text; definition text; patched text;
begin
  for routine in select p.oid,p.proname,p.proargnames,p.prosrc from pg_proc p
    join pg_language l on l.oid=p.prolang
    where p.pronamespace='public'::regnamespace and l.lanname='plpgsql'
      and p.proname not in ('set_audit_actor','archive_projects','restore_project')
      and p.proname !~ '^(require_|employee_|acknowledge_|replay_)'
      and p.proargnames && array['p_actor','actor_user_id','p_created_by']::text[]
  loop
    argument_name:=case when 'p_actor'=any(routine.proargnames) then 'p_actor'
      when 'actor_user_id'=any(routine.proargnames) then 'actor_user_id' else 'p_created_by' end;
    if routine.prosrc like '%perform public.set_audit_actor(%' then continue; end if;
    body:=regexp_replace(routine.prosrc,'\mbegin\M','begin'||E'\n  perform public.set_audit_actor('||argument_name||');','i');
    if body=routine.prosrc then raise exception 'Unexpected actor-aware RPC: %',routine.proname; end if;
    select pg_get_functiondef(routine.oid) into definition;
    patched:=replace(definition,routine.prosrc,body);
    if patched=definition then raise exception 'Could not bind audit actor: %',routine.proname; end if;
    execute patched;
  end loop;
end;
$rpc_actors$;

-- Names and project references on old events are factual retained metadata.
update public.audit_events e set actor_name=coalesce(nullif(p.full_name,''),nullif(p.username,''),'Employee')
  from public.profiles p where e.actor_id=p.id and e.actor_name is null;
update public.audit_events e set project_id=public.activity_project_id('audit_events',to_jsonb(e))
  where e.project_id is null;
update public.audit_events e set project_label=p.project_number||' · '||p.project_name
  from public.projects p where p.id=e.project_id and e.project_label is null;
update public.audit_events e set project_label=coalesce(e.previous_value->>'project_number',e.new_value->>'project_number',e.entity_id::text)
  ||coalesce(' · '||coalesce(e.previous_value->>'project_name',e.new_value->>'project_name'),'')
  where e.entity_type='project' and e.project_label is null;

insert into public.audit_events(actor_id,actor_role,actor_name,action,entity_type,entity_id,project_id,project_label,reason,created_at)
select p.created_by,creator.role,coalesce(nullif(creator.full_name,''),nullif(creator.username,''),'Employee'),
  'project_created','project',p.id,p.id,p.project_number||' · '||p.project_name,
  'Historical creation record from retained project metadata.',p.created_at
from public.projects p left join public.profiles creator on creator.id=p.created_by
where not exists(select 1 from public.audit_events e where e.entity_type='project' and e.entity_id=p.id and e.action='project_created');

create function public.enrich_admin_audit_event()
returns trigger language plpgsql security definer set search_path=public as $$
begin
  if new.actor_id is null then new.actor_id:=public.audit_actor_id(); end if;
  if new.actor_id is not null then
    select coalesce(nullif(full_name,''),nullif(username,''),'Employee'),coalesce(new.actor_role,role)
      into new.actor_name,new.actor_role from public.profiles where id=new.actor_id;
  end if;
  if new.project_id is null then new.project_id:=public.activity_project_id('audit_events',to_jsonb(new)); end if;
  if new.project_id is not null and new.project_label is null then
    select project_number||' · '||project_name into new.project_label from public.projects where id=new.project_id;
  end if;
  return new;
end;
$$;
revoke all on function public.enrich_admin_audit_event() from public,anon,authenticated,service_role;
create trigger audit_events_enrich before insert on public.audit_events
  for each row execute function public.enrich_admin_audit_event();

-- Store small, useful summaries rather than signatures, phone numbers, files,
-- quotation payloads or credentials. Changed field names explain each update.
create function public.record_system_activity()
returns trigger language plpgsql security definer set search_path=public as $$
declare before_row jsonb; after_row jsonb; current_row jsonb; changed text[]; summary_before jsonb; summary_after jsonb;
  event_name text; entity_kind text; entity uuid; target uuid; actor uuid; actor_role_value public.app_role;
  safe_fields text[]:=array['id','project_id','project_number','project_name','product_name','category','unit','unit_price','setting_key',
    'role','status','is_active','branch','governorate','governorate_office','measurement_branch','created_by','sales_status','structure_readiness','stage','revision',
    'version','archived_at','archived_by','assigned_indoor_sales_id','assigned_outdoor_sales_id','follow_up_owner_id'];
begin
  if tg_op<>'INSERT' then before_row:=to_jsonb(old); end if;
  if tg_op<>'DELETE' then after_row:=to_jsonb(new); end if;
  if tg_op='UPDATE' and before_row-'updated_at' is not distinct from after_row-'updated_at' then return new; end if;
  current_row:=coalesce(after_row,before_row);
  if current_row->>'id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    entity:=(current_row->>'id')::uuid;
  elsif current_row->>'project_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    entity:=(current_row->>'project_id')::uuid;
  end if;
  target:=public.activity_project_id(tg_table_name,current_row);
  actor:=public.audit_actor_id();
  select role into actor_role_value from public.profiles where id=actor;
  entity_kind:=case tg_table_name when 'projects' then 'project' when 'clients' then 'client'
    when 'profiles' then 'employee' when 'product_price_settings' then 'catalog_item'
    when 'sales_workflows' then 'sales_workflow' when 'openings' then 'opening'
    when 'quotations' then 'quotation' when 'contracts' then 'contract'
    when 'project_quotation_price_access' then 'quotation_price_access'
    when 'employee_page_access' then 'employee_access'
    when 'follow_up_activities' then 'follow_up_activity'
    else regexp_replace(tg_table_name,'s$','') end;
  event_name:=entity_kind||case tg_op when 'INSERT' then '_created' when 'DELETE' then '_deleted' else '_updated' end;
  if tg_table_name='projects' and tg_op='UPDATE' then
    if old.archived_at is null and new.archived_at is not null then event_name:='project_deleted';
    elsif old.archived_at is not null and new.archived_at is null then event_name:='project_restored'; end if;
  end if;
  select coalesce(array_agg(key order by key),'{}') into changed from jsonb_object_keys(current_row) key
    where key<>'updated_at' and (tg_op<>'UPDATE' or before_row->key is distinct from after_row->key);
  select jsonb_object_agg(key,value) into summary_before from jsonb_each(before_row) where key=any(safe_fields);
  select jsonb_object_agg(key,value) into summary_after from jsonb_each(after_row) where key=any(safe_fields);
  insert into public.audit_events(actor_id,actor_role,action,entity_type,entity_id,project_id,previous_value,new_value,changed_fields,reason)
    values(actor,actor_role_value,event_name,entity_kind,entity,target,summary_before,summary_after,changed,
      case when event_name='project_deleted' then current_row->>'archive_reason' else null end);
  if tg_op='DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function public.record_system_activity() from public,anon,authenticated,service_role;

do $activity_triggers$
declare relation text;
begin
  foreach relation in array array['projects','clients','profiles','openings','sales_workflows','quotations','quotation_items',
    'quotation_versions','contracts','contract_document_revisions','documents','appointments','follow_up_tasks',
    'follow_up_activities','measurement_requests','measurement_visits','measurement_submissions','measurement_completion_reports',
    'project_assignments','project_quotation_price_access','product_price_settings','employee_page_access','workflow_settings',
    'delivery_assignments','installation_assignments','project_costings','project_finance','discount_policy_settings'] loop
    if to_regclass('public.'||relation) is not null then
      execute format('create trigger record_system_activity after insert or update or delete on public.%I '
        ||'for each row execute function public.record_system_activity()',relation);
    end if;
  end loop;
end;
$activity_triggers$;

create function public.prevent_audit_event_change()
returns trigger language plpgsql security definer set search_path=public as $$
begin
  raise exception using errcode='42501',message='The system activity log is immutable.';
end;
$$;
revoke all on function public.prevent_audit_event_change() from public,anon,authenticated,service_role;
create trigger audit_events_immutable before update or delete on public.audit_events
  for each row execute function public.prevent_audit_event_change();
revoke all on public.audit_events from public,anon,authenticated,service_role;
grant select on public.audit_events to authenticated,service_role;
create policy admin_activity_only on public.audit_events as restrictive for select to authenticated
  using(public.is_active_user() and public.current_user_role()::text='Admin');

create view public.admin_activity_log with (security_invoker=true) as
select e.id,e.actor_id,e.actor_role,e.actor_name,e.action,e.entity_type,e.entity_id,e.project_id,e.project_label,
  e.changed_fields,e.reason,e.correlation_id,e.created_at,p.archived_at as project_archived_at
from public.audit_events e left join public.projects p
  on p.id=coalesce(e.project_id,case when e.entity_type='project' then e.entity_id end);
revoke all on public.admin_activity_log from public,anon,authenticated;
grant select on public.admin_activity_log to service_role;

notify pgrst,'reload schema';
commit;
