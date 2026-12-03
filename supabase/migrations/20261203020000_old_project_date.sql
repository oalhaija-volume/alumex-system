begin;

-- Historical work keeps its own business date. The server entry timestamp and
-- the employee who entered it remain separate, current audit metadata.
alter table public.projects add column project_date date;
comment on column public.projects.project_date is
  'Original date supplied for an old project at registration; null for ordinary registrations. created_at records actual system entry.';

create function public.old_project_registration_date(p_project jsonb,p_role public.app_role)
returns date language plpgsql stable set search_path=public as $$
declare selected text; original_date date;
begin
  if p_project ? 'isOldProject' and jsonb_typeof(p_project->'isOldProject') is distinct from 'boolean' then
    raise exception using errcode='22023',message='Choose whether this is an old project.';
  end if;
  if p_project->'isOldProject' is distinct from 'true'::jsonb then
    if p_project ? 'projectDate' and p_project->'projectDate'<>'null'::jsonb and p_project->>'projectDate'<>'' then
      raise exception using errcode='22023',message='Select Old project before choosing its original date.';
    end if;
    return null;
  end if;
  if p_role is null or p_role::text not in ('Admin','Indoor Sales','Sales Manager') then
    raise exception using errcode='42501',message='Only Indoor Sales, Sales Managers, and Admin can register an old project.';
  end if;
  selected:=regexp_replace(p_project->>'projectDate','^[[:space:]]+|[[:space:]]+$','','g');
  if jsonb_typeof(p_project->'projectDate') is distinct from 'string' or selected !~ '^(?!0000)[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise exception using errcode='22023',message='Choose a valid original project date.';
  end if;
  begin
    original_date:=selected::date;
  exception when invalid_datetime_format or datetime_field_overflow then
    raise exception using errcode='22023',message='Choose a valid original project date.';
  end;
  if not isfinite(original_date) or to_char(original_date,'YYYY-MM-DD')<>selected then
    raise exception using errcode='22023',message='Choose a valid original project date.';
  end if;
  if original_date>(statement_timestamp() at time zone 'Asia/Baghdad')::date then
    raise exception using errcode='22023',message='The original project date cannot be in the future.';
  end if;
  return original_date;
end;
$$;
revoke all on function public.old_project_registration_date(jsonb,public.app_role) from public,anon,authenticated,service_role;

-- RLS cannot restrict individual inserted/updated columns. Enforce the same
-- role/date boundary for direct writes and freeze both dates after import.
create function public.protect_project_original_date()
returns trigger language plpgsql security definer set search_path=public as $$
declare employee public.profiles; actor uuid;
begin
  if tg_op='UPDATE' then
    if new.project_date is distinct from old.project_date then
      raise exception using errcode='42501',message='The original project date cannot be changed after registration.';
    end if;
    if old.project_date is not null and new.created_at is distinct from old.created_at then
      raise exception using errcode='42501',message='The system entry date cannot be changed for an old project.';
    end if;
    return new;
  end if;
  if new.project_date is null then return new; end if;
  actor:=public.audit_actor_id();
  select * into employee from public.profiles where id=actor for share;
  if employee.id is null or employee.is_active is not true or employee.status is distinct from 'Active'
    or employee.role::text not in ('Admin','Indoor Sales','Sales Manager') or new.created_by is distinct from actor then
    raise exception using errcode='42501',message='Only Indoor Sales, Sales Managers, and Admin can register an old project.';
  end if;
  perform public.old_project_registration_date(jsonb_build_object('isOldProject',true,'projectDate',new.project_date::text),employee.role);
  -- A caller cannot pass a historical created_at along with the business date.
  new.created_at:=statement_timestamp();
  return new;
end;
$$;
revoke all on function public.protect_project_original_date() from public,anon,authenticated,service_role;
create trigger projects_protect_original_date before insert or update on public.projects
for each row execute function public.protect_project_original_date();

-- Extend the current atomic transaction. Existing operation receipts are
-- returned before these new checks, with their original fingerprints intact.
do $old_project_registration$
declare definition text;
  declaration_marker text:='declare actor_role text;';
  register_marker text:='if p_action=''register'' then';
  columns_marker text:='insert into projects(id,client_id,';
  values_marker text:='values(p_project,client_id,';
  result_marker text:=' select jsonb_build_object(''additional_openings_state''';
begin
  select pg_get_functiondef('public.sync_field_change(uuid,uuid,uuid,text,jsonb,timestamptz,timestamptz)'::regprocedure) into definition;
  if cardinality(string_to_array(definition,declaration_marker))<>2
    or cardinality(string_to_array(definition,register_marker))<>2
    or cardinality(string_to_array(definition,columns_marker))<>2
    or cardinality(string_to_array(definition,values_marker))<>2
    or cardinality(string_to_array(definition,result_marker))<>2
    or position('return saved.result;' in definition)=0
    or position('return saved.result;' in definition)>position(register_marker in definition)
    or position('perform public.set_audit_actor(p_actor)' in definition)=0
    or position('public.require_indoor_project_branch' in definition)=0
    or position('public.require_outdoor_project_creation_branch' in definition)=0 then
    raise exception 'Unexpected registration definition; original project dates were not applied.';
  end if;
  definition:=replace(definition,declaration_marker,declaration_marker||' original_project_date date;');
  definition:=replace(definition,register_marker,register_marker||E'\n  original_project_date:=public.old_project_registration_date(p_payload->''project'',actor_role::public.app_role);');
  definition:=replace(definition,columns_marker,'insert into projects(id,project_date,client_id,');
  definition:=replace(definition,values_marker,'values(p_project,original_project_date,client_id,');
  definition:=replace(definition,result_marker,' select case when project_date is null then ''{}''::jsonb else jsonb_build_object(''project_date'',project_date) end || jsonb_build_object(''additional_openings_state''');
  execute definition;
end;
$old_project_registration$;

-- A separate server-only entry point makes an unapplied migration fail before
-- creating any project, rather than silently discarding a historical date.
create function public.register_old_sales_project(p_actor uuid,p_payload jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare employee public.profiles; original_date date; saved_date date; result jsonb;
begin
  perform public.set_audit_actor(p_actor);
  if coalesce(auth.role(),'')<>'service_role' then
    raise exception using errcode='42501',message='Only the service may register an old project.';
  end if;
  select * into employee from public.profiles where id=p_actor for share;
  original_date:=public.old_project_registration_date(p_payload->'project',employee.role);
  if original_date is null then
    raise exception using errcode='22023',message='Choose a valid original project date.';
  end if;
  result:=public.register_sales_project(p_actor,p_payload);
  select project_date into saved_date from public.projects where id=(result->>'projectId')::uuid;
  if not found or saved_date is distinct from original_date then
    raise exception using errcode='55000',message='Old project registration is not available yet. Please contact Admin.';
  end if;
  return result||jsonb_build_object('projectDate',original_date);
end;
$$;
revoke all on function public.register_old_sales_project(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.register_old_sales_project(uuid,jsonb) to service_role;

notify pgrst,'reload schema';
commit;
