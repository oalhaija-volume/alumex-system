begin;

-- Explicit routing settings do not grant a Project Engineer general access
-- to company projects. Every calculation still requires project assignment.
create table public.skylight_engineer_routing (
  scope_key text primary key check(scope_key in ('all','Karkh','Rasafa','Najaf')),
  engineer_id uuid not null references public.profiles(id),
  updated_by uuid not null references public.profiles(id),
  updated_at timestamptz not null default clock_timestamp()
);
alter table public.skylight_engineer_routing enable row level security;
revoke all on public.skylight_engineer_routing from public,anon,authenticated,service_role;
grant select on public.skylight_engineer_routing to service_role;

-- Preserve all installed employee account protections while permitting the
-- existing Project Engineer role and its explicitly assigned central workload.
do $employee_roles$
declare definition text; previous text; replacement text;
begin
  select pg_get_functiondef('public.update_employee_profile(uuid,uuid,timestamptz,text,text,text,boolean)'::regprocedure) into definition;
  previous:=$old$if p_role is distinct from employee.role::text and p_role not in
     ('Admin','HR','Sales Director','CEO','Company Owner','Sales Manager','Indoor Sales','Outdoor Sales','Operations Manager','Project Manager','Branch Manager','Finance Manager','Accountant','CFO','Finance / Accountant','Finance')$old$;
  replacement:=replace(previous,'''Project Manager'',''Branch Manager''','''Project Manager'',''Project Engineer'',''Branch Manager''');
  if position(replacement in definition)=0 then
    if position(previous in definition)=0 then raise exception 'Unexpected employee role guard; Project Engineer support was not applied.'; end if;
    execute replace(definition,previous,replacement);
  end if;
  select pg_get_functiondef('public.update_employee_profile_with_branch(uuid,uuid,timestamptz,text,text,text,boolean,text)'::regprocedure) into definition;
  previous:=$old$p_role not in ('Admin','Sales Director','Company Owner','Finance Manager','CFO','Finance / Accountant','Finance') and p_branch is null$old$;
  replacement:=$new$p_role not in ('Admin','Sales Director','Company Owner','Project Engineer','Finance Manager','CFO','Finance / Accountant','Finance') and p_branch is null$new$;
  if position(replacement in definition)=0 then
    if position(previous in definition)=0 then raise exception 'Unexpected employee branch guard; central engineer support was not applied.'; end if;
    execute replace(definition,previous,replacement);
  end if;
end;
$employee_roles$;

-- Only a configured central engineer may be assigned across branches, and
-- only through the Project Engineer column for a saved TBD skylight project.
do $engineer_assignment_guard$
declare definition text;
  anchor text:=$anchor$    if not public.employee_can_access_project_branch(employee_id,project_branch) then$anchor$;
  central_guard text:=$exception$    if tg_table_name='projects' and column_name='project_engineer_id'
      and exists(select 1 from public.profiles employee where employee.id=employee_id
        and employee.role::text='Project Engineer' and employee.branch is null and employee.is_active and employee.status='Active')
      and exists(select 1 from public.skylight_engineer_routing routing where routing.engineer_id=employee_id
        and routing.scope_key in ('all',project_branch))
      and exists(select 1 from public.sales_workflows flow where flow.project_id=(current_row->>'id')::uuid
        and flow.stage in ('quotation','approved') and public.quotation_has_pending_skylights(flow.quotation)) then
      continue;
    end if;
$exception$;
begin
  select pg_get_functiondef('public.require_project_employee_branch()'::regprocedure) into definition;
  if position(central_guard in definition)=0 then
    if position(anchor in definition)=0 then raise exception 'Unexpected project assignment branch guard; central engineer routing was not applied.'; end if;
    execute replace(definition,anchor,central_guard||anchor);
  end if;
end;
$engineer_assignment_guard$;

create function public.apply_skylight_engineer_routing(p_project uuid)
returns boolean language plpgsql security definer set search_path=public as $$
declare site public.projects; flow public.sales_workflows; target uuid; project_branch text;
begin
  select * into site from public.projects where id=p_project for update;
  if not found or site.project_engineer_id is not null or site.archived_at is not null
    or site.sales_status::text in ('cancelled','lost','closed','contract_signed','transferred_to_operations') then return false; end if;
  select * into flow from public.sales_workflows where project_id=p_project for update;
  if not found or flow.stage not in ('quotation','approved') or flow.signed_at is not null
    or flow.contract is not null or flow.evidence is not null or flow.accepted_at is not null or flow.accepted_by is not null
    or not public.quotation_has_pending_skylights(flow.quotation) then return false; end if;
  project_branch:=public.effective_project_branch(site.branch,site.governorate,site.governorate_office);
  select employee.id into target from public.skylight_engineer_routing routing
    join public.profiles employee on employee.id=routing.engineer_id
    where routing.scope_key in ('all',project_branch) and employee.role::text='Project Engineer'
      and employee.is_active and employee.status='Active' and (employee.branch is null or employee.branch=project_branch)
    order by (routing.scope_key=project_branch) desc limit 1;
  if target is null then return false; end if;
  -- The existing assignment trigger synchronizes each request and sends its
  -- deduplicated notification. Explicit assignments are never overwritten.
  update public.projects set project_engineer_id=target where id=p_project and project_engineer_id is null;
  return found;
end;
$$;
revoke all on function public.apply_skylight_engineer_routing(uuid) from public,anon,authenticated;
grant execute on function public.apply_skylight_engineer_routing(uuid) to service_role;

create function public.configure_skylight_engineer_routing(p_scope text,p_engineer uuid,p_actor uuid,p_expected_updated_at timestamptz default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare actor public.profiles; engineer public.profiles; previous public.skylight_engineer_routing;
  routing public.skylight_engineer_routing; target uuid; assigned_count integer:=0;
begin
  perform public.set_audit_actor(p_actor);
  select * into actor from public.profiles where id=p_actor and is_active and status='Active' for share;
  if not found or actor.role::text not in ('Admin','Sales Director','Company Owner') then
    raise exception using errcode='42501',message='Only authorized managers can configure skylight engineer assignments.';
  end if;
  if p_scope is null or p_scope not in ('all','Karkh','Rasafa','Najaf') then
    raise exception using errcode='22023',message='Choose all Alumex skylights or one supported branch.';
  end if;
  select * into engineer from public.profiles where id=p_engineer and role::text='Project Engineer' and is_active and status='Active' for share;
  if not found then raise exception using errcode='22023',message='Choose an active Project Engineer.'; end if;
  if engineer.branch is not null and p_scope is distinct from engineer.branch then
    raise exception using errcode='22023',message='Choose a central Project Engineer for all-branch routing, or match the engineer branch.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('alumex-skylight-engineer-routing',0));
  select * into previous from public.skylight_engineer_routing where scope_key=p_scope for update;
  if (previous.scope_key is null and p_expected_updated_at is not null)
    or (previous.scope_key is not null and previous.updated_at is distinct from p_expected_updated_at) then
    raise exception using errcode='40001',message='The engineer routing changed. Reload the current settings before saving.';
  end if;
  insert into public.skylight_engineer_routing(scope_key,engineer_id,updated_by)
    values(p_scope,p_engineer,p_actor)
    on conflict(scope_key) do update set engineer_id=excluded.engineer_id,updated_by=excluded.updated_by,updated_at=clock_timestamp()
    returning * into routing;
  for target in select project.id from public.projects project join public.sales_workflows flow on flow.project_id=project.id
    where project.project_engineer_id is null and project.archived_at is null
      and (p_scope='all' or public.effective_project_branch(project.branch,project.governorate,project.governorate_office)=p_scope)
      and public.quotation_has_pending_skylights(flow.quotation) order by project.id loop
    if public.apply_skylight_engineer_routing(target) then assigned_count:=assigned_count+1; end if;
  end loop;
  return jsonb_build_object('routing',to_jsonb(routing),'assignedProjects',assigned_count);
end;
$$;
revoke all on function public.configure_skylight_engineer_routing(text,uuid,uuid,timestamptz) from public,anon,authenticated;
grant execute on function public.configure_skylight_engineer_routing(text,uuid,uuid,timestamptz) to service_role;

-- Preserve the installed trigger and its permissions. Routing runs before the
-- existing request synchronizer; both use project -> workflow lock order.
do $quotation_routing$
declare definition text;
  anchor text:=$anchor$  perform public.sync_pending_skylight_requests(new.project_id);$anchor$;
  routed text:=$routed$  perform public.apply_skylight_engineer_routing(new.project_id);
  perform public.sync_pending_skylight_requests(new.project_id);$routed$;
begin
  select pg_get_functiondef('public.notify_skylight_quotation_change()'::regprocedure) into definition;
  if position(routed in definition)=0 then
    if position(anchor in definition)=0 then raise exception 'Unexpected skylight request trigger; automatic engineer routing was not applied.'; end if;
    execute replace(definition,anchor,routed);
  end if;
end;
$quotation_routing$;

notify pgrst,'reload schema';
commit;
