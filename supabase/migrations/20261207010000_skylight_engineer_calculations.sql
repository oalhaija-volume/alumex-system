begin;

-- A request belongs to one accepted quotation opening. The opening identifier
-- intentionally has no physical-openings FK: a new quotation writes its JSON
-- snapshot before persisting any newly added physical-opening rows.
create table public.skylight_calculations (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  opening_id uuid not null,
  opening_snapshot jsonb not null check(jsonb_typeof(opening_snapshot)='object'),
  status text not null default 'pending' check(status in ('pending','draft','completed','cancelled')),
  revision integer not null default 0 check(revision>=0),
  request_cycle integer not null default 1 check(request_cycle>0),
  source_workflow_revision integer not null,
  assigned_to uuid references public.profiles(id) on delete set null,
  requested_by uuid references public.profiles(id) on delete set null,
  requested_at timestamptz not null default now(),
  snapshot jsonb,
  selling_price_iqd numeric check(selling_price_iqd>0 and selling_price_iqd=trunc(selling_price_iqd) and selling_price_iqd<=9007199254740991),
  engine_version text,
  completed_by uuid references public.profiles(id) on delete set null,
  completed_at timestamptz,
  updated_at timestamptz not null default now(),
  unique(project_id,opening_id),
  check(status<>'completed' or (snapshot is not null and selling_price_iqd is not null and completed_at is not null))
);
create index skylight_calculations_assigned_pending_idx on public.skylight_calculations(assigned_to,requested_at)
  where status in ('pending','draft');

create table public.skylight_calculation_versions (
  calculation_id uuid not null references public.skylight_calculations(id) on delete cascade,
  revision integer not null,
  request_cycle integer not null,
  status text not null check(status in ('draft','completed')),
  snapshot jsonb not null,
  selling_price_iqd numeric,
  engine_version text not null,
  recorded_by uuid not null references public.profiles(id),
  recorded_at timestamptz not null default now(),
  primary key(calculation_id,revision)
);
alter table public.skylight_calculations enable row level security;
alter table public.skylight_calculation_versions enable row level security;
revoke all on public.skylight_calculations,public.skylight_calculation_versions from public,anon,authenticated,service_role;
grant select on public.skylight_calculations,public.skylight_calculation_versions to service_role;

-- Include the new notification entity in existing archive visibility. Preserve
-- every other installed relation mapping and all permissions on the helper.
do $skylight_activity_parent$
declare
  definition text;
  anchor text:=$anchor$when 'opening' then select project_id into target from public.openings where id=parent;$anchor$;
  mapping text:=$mapping$when 'skylight_calculation' then select project_id into target from public.skylight_calculations where id=parent;$mapping$;
begin
  select pg_get_functiondef('public.activity_project_id(text,jsonb)'::regprocedure) into definition;
  if position(mapping in definition)>0 then return; end if;
  if cardinality(string_to_array(definition,anchor))<>2 then
    raise exception 'Unexpected project activity mapping; skylight archive visibility was not applied.';
  end if;
  execute replace(definition,anchor,anchor||chr(10)||'      '||mapping);
end;
$skylight_activity_parent$;

-- Called both from triggers and from authenticated API reads to repair a
-- pending request after assignment. Repeated calls neither reset a draft nor
-- emit another notification. Project -> workflow -> calculation is the shared
-- lock order for request syncing, draft saves and completion.
create function public.sync_pending_skylight_requests(p_project uuid)
returns void language plpgsql security definer set search_path=public as $$
declare
  site public.projects;
  flow public.sales_workflows;
  line jsonb;
  job public.skylight_calculations;
  pending_ids uuid[]:=array[]::uuid[];
  requester uuid;
  live boolean;
begin
  select * into site from public.projects where id=p_project for update;
  if not found then return; end if;
  select * into flow from public.sales_workflows where project_id=p_project for update;
  live:=flow.project_id is not null and site.archived_at is null
    and site.sales_status::text not in ('cancelled','lost','closed','contract_signed','transferred_to_operations')
    and flow.stage in ('quotation','approved') and flow.signed_at is null
    and flow.contract is null and flow.evidence is null and flow.accepted_at is null and flow.accepted_by is null;
  if live and jsonb_typeof(flow.quotation->'lines')='array' then
    for line in select value from jsonb_array_elements(flow.quotation->'lines') loop
      if line#>>'{opening,opening_type}' is distinct from 'Skylight'
        or line#>'{system,pricePending}' is distinct from 'true'::jsonb then continue; end if;
      pending_ids:=array_append(pending_ids,(line#>>'{opening,id}')::uuid);
      requester:=null;
      if flow.quotation->>'preparedBy' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        select id into requester from public.profiles where id=(flow.quotation->>'preparedBy')::uuid;
      end if;
      insert into public.skylight_calculations(project_id,opening_id,opening_snapshot,source_workflow_revision,assigned_to,requested_by)
      values(p_project,(line#>>'{opening,id}')::uuid,line->'opening',flow.revision,site.project_engineer_id,requester)
      on conflict(project_id,opening_id) do update set
        status=case when skylight_calculations.status in ('pending','draft') and skylight_calculations.opening_snapshot=excluded.opening_snapshot
          then skylight_calculations.status else 'pending' end,
        revision=skylight_calculations.revision+1,
        request_cycle=skylight_calculations.request_cycle+1,
        source_workflow_revision=excluded.source_workflow_revision,
        assigned_to=excluded.assigned_to,
        requested_by=coalesce(excluded.requested_by,skylight_calculations.requested_by),
        requested_at=now(),
        snapshot=case when skylight_calculations.opening_snapshot=excluded.opening_snapshot then skylight_calculations.snapshot else null end,
        engine_version=case when skylight_calculations.opening_snapshot=excluded.opening_snapshot then skylight_calculations.engine_version else null end,
        opening_snapshot=excluded.opening_snapshot,
        selling_price_iqd=null,completed_by=null,completed_at=null,updated_at=now()
      where skylight_calculations.status not in ('pending','draft')
        or skylight_calculations.assigned_to is distinct from excluded.assigned_to
        or skylight_calculations.opening_snapshot is distinct from excluded.opening_snapshot;
      select * into job from public.skylight_calculations where project_id=p_project and opening_id=(line#>>'{opening,id}')::uuid;
      update public.notifications set read_at=now()
        where entity_type='skylight_calculation' and entity_id=job.id and event_type='skylight_calculation_requested'
          and read_at is null and (recipient_id is distinct from job.assigned_to
            or deduplication_key is distinct from 'skylight:'||job.id::text||':'||job.request_cycle::text||':requested');
      insert into public.notifications(recipient_id,notification_kind,event_type,entity_type,entity_id,
        title_key,message_key,link_path,payload,deduplication_key)
      select employee.id,'action_required','skylight_calculation_requested','skylight_calculation',job.id,
        'notifications.skylightCalculationRequested','notifications.skylightCalculationRequested',
        '/skylight?projectId='||p_project::text||'&openingId='||job.opening_id::text,
        jsonb_build_object('project_name',site.project_name,'project_number',site.project_number,'opening_id',job.opening_id),
        'skylight:'||job.id::text||':'||job.request_cycle::text||':requested'
      from public.profiles employee where employee.id=job.assigned_to and employee.role::text='Project Engineer'
        and employee.is_active and employee.status='Active'
      on conflict(recipient_id,deduplication_key) where deduplication_key is not null do nothing;
    end loop;
  end if;
  update public.skylight_calculations set status='cancelled',revision=revision+1,updated_at=now()
    where project_id=p_project and status in ('pending','draft') and not(opening_id=any(pending_ids));
  update public.notifications n set read_at=now()
    from public.skylight_calculations c where c.project_id=p_project and c.status not in ('pending','draft')
      and n.entity_type='skylight_calculation' and n.entity_id=c.id
      and n.event_type='skylight_calculation_requested' and n.read_at is null;
end;
$$;
revoke all on function public.sync_pending_skylight_requests(uuid) from public,anon,authenticated;
grant execute on function public.sync_pending_skylight_requests(uuid) to service_role;

create function public.notify_skylight_quotation_change()
returns trigger language plpgsql security definer set search_path=public as $$
begin
  perform public.sync_pending_skylight_requests(new.project_id);
  return new;
end;
$$;
revoke all on function public.notify_skylight_quotation_change() from public,anon,authenticated,service_role;
create trigger sales_workflows_sync_skylights after insert or update of quotation,stage,signed_at on public.sales_workflows
  for each row execute function public.notify_skylight_quotation_change();

create function public.notify_skylight_engineer_assignment()
returns trigger language plpgsql security definer set search_path=public as $$
begin
  if old.project_engineer_id is distinct from new.project_engineer_id or old.archived_at is distinct from new.archived_at
    or old.sales_status is distinct from new.sales_status then
    perform public.sync_pending_skylight_requests(new.id);
  end if;
  return new;
end;
$$;
revoke all on function public.notify_skylight_engineer_assignment() from public,anon,authenticated,service_role;
create trigger projects_sync_skylight_assignment after update of project_engineer_id,archived_at,sales_status on public.projects
  for each row execute function public.notify_skylight_engineer_assignment();

-- Engineers write only projects explicitly assigned to them. Commercial
-- readers retain the existing branch boundary and cannot use this write RPC.
create function public.require_skylight_calculation_write(p_project uuid,p_actor uuid)
returns void language plpgsql security definer set search_path=public as $$
declare employee public.profiles; site public.projects;
begin
  select * into employee from public.profiles where id=p_actor and is_active and status='Active' for share;
  if not found then raise exception using errcode='42501',message='Inactive employee.'; end if;
  select * into site from public.projects where id=p_project for update;
  if not found or site.archived_at is not null then raise exception using errcode='42501',message='Project not found.'; end if;
  if employee.role::text in ('Admin','Sales Director','Company Owner') then return; end if;
  if employee.role::text is distinct from 'Project Engineer' or site.project_engineer_id is distinct from p_actor then
    raise exception using errcode='42501',message='Only the assigned Project Engineer can complete this calculation.';
  end if;
end;
$$;
revoke all on function public.require_skylight_calculation_write(uuid,uuid) from public,anon,authenticated,service_role;

create function public.require_pending_skylight(p_project uuid,p_opening uuid,p_workflow_revision integer)
returns void language plpgsql security definer set search_path=public as $$
declare site public.projects; flow public.sales_workflows; line jsonb;
begin
  select * into site from public.projects where id=p_project for update;
  select * into flow from public.sales_workflows where project_id=p_project for update;
  if flow.project_id is null or flow.revision is distinct from p_workflow_revision then
    raise exception using errcode='40001',message='The quotation changed. Reload before continuing.';
  end if;
  if site.archived_at is not null or site.sales_status::text in ('cancelled','lost','closed','contract_signed','transferred_to_operations')
    or site.additional_openings_state is not null or flow.stage not in ('quotation','approved')
    or flow.signed_at is not null or flow.contract is not null or flow.evidence is not null
    or flow.accepted_at is not null or flow.accepted_by is not null then
    raise exception 'This quotation is read-only. Signed contracts cannot be changed.';
  end if;
  if jsonb_typeof(flow.quotation->'lines') is distinct from 'array'
    or (select count(*) from jsonb_array_elements(flow.quotation->'lines') entry where entry#>>'{opening,id}'=p_opening::text)<>1 then
    raise exception 'Skylight not found in the current quotation.';
  end if;
  select entry into line from jsonb_array_elements(flow.quotation->'lines') entry where entry#>>'{opening,id}'=p_opening::text;
  perform public.quotation_has_pending_skylights(flow.quotation);
  if line#>>'{opening,opening_type}' is distinct from 'Skylight'
    or line#>'{system,pricePending}' is distinct from 'true'::jsonb
    or line#>>'{system,id}' is distinct from 'skylight:'||p_opening::text then
    raise exception 'Only a TBD skylight can receive a completed calculation.';
  end if;
end;
$$;
revoke all on function public.require_pending_skylight(uuid,uuid,integer) from public,anon,authenticated,service_role;

create function public.save_skylight_calculation(p_project uuid,p_opening uuid,p_calculation_revision integer,
  p_workflow_revision integer,p_snapshot jsonb,p_actor uuid)
returns public.skylight_calculations language plpgsql security definer set search_path=public as $$
declare job public.skylight_calculations;
begin
  perform public.set_audit_actor(p_actor);
  perform public.require_skylight_calculation_write(p_project,p_actor);
  perform public.require_pending_skylight(p_project,p_opening,p_workflow_revision);
  select * into job from public.skylight_calculations where project_id=p_project and opening_id=p_opening for update;
  if not found or job.revision is distinct from p_calculation_revision or job.status not in ('pending','draft') then
    raise exception using errcode='40001',message='The calculation changed. Reload before continuing.';
  end if;
  if job.opening_snapshot is distinct from (select entry->'opening' from public.sales_workflows f,
    lateral jsonb_array_elements(f.quotation->'lines') entry where f.project_id=p_project and entry#>>'{opening,id}'=p_opening::text) then
    raise exception using errcode='40001',message='The skylight measurements changed. Reload before continuing.';
  end if;
  if jsonb_typeof(p_snapshot) is distinct from 'object' or pg_column_size(p_snapshot)>2000000
    or p_snapshot->>'engineVersion' is distinct from '53' then
    raise exception using errcode='22023',message='Invalid skylight design snapshot.';
  end if;
  update public.skylight_calculations set status='draft',snapshot=p_snapshot,engine_version='53',revision=revision+1,updated_at=now()
    where id=job.id returning * into job;
  insert into public.skylight_calculation_versions(calculation_id,revision,request_cycle,status,snapshot,engine_version,recorded_by)
    values(job.id,job.revision,job.request_cycle,'draft',p_snapshot,'53',p_actor);
  return job;
end;
$$;
revoke all on function public.save_skylight_calculation(uuid,uuid,integer,integer,jsonb,uuid) from public,anon,authenticated;
grant execute on function public.save_skylight_calculation(uuid,uuid,integer,integer,jsonb,uuid) to service_role;

-- The API recomputes the selected engine total before calling this service-only
-- RPC. Price, design snapshot and quotation revision commit in one transaction.
create function public.complete_skylight_calculation(p_project uuid,p_opening uuid,p_calculation_revision integer,
  p_workflow_revision integer,p_snapshot jsonb,p_actor uuid,p_selling_price_iqd numeric,p_engine_version text)
returns public.skylight_calculations language plpgsql security definer set search_path=public as $$
declare
  site public.projects; flow public.sales_workflows; job public.skylight_calculations;
  line jsonb; lines jsonb:='[]'::jsonb; next_quotation jsonb; quantity numeric;
  subtotal numeric:=0; line_total numeric; discount_amount numeric; quote_version integer;
begin
  perform public.set_audit_actor(p_actor);
  perform public.require_skylight_calculation_write(p_project,p_actor);
  perform public.require_pending_skylight(p_project,p_opening,p_workflow_revision);
  select * into site from public.projects where id=p_project;
  select * into flow from public.sales_workflows where project_id=p_project;
  select * into job from public.skylight_calculations where project_id=p_project and opening_id=p_opening for update;
  if not found or job.revision is distinct from p_calculation_revision or job.status not in ('pending','draft') then
    raise exception using errcode='40001',message='The calculation changed. Reload before continuing.';
  end if;
  if job.opening_snapshot is distinct from (select entry->'opening' from jsonb_array_elements(flow.quotation->'lines') entry
    where entry#>>'{opening,id}'=p_opening::text) then
    raise exception using errcode='40001',message='The skylight measurements changed. Reload before continuing.';
  end if;
  if jsonb_typeof(p_snapshot) is distinct from 'object' or pg_column_size(p_snapshot)>2000000
    or p_engine_version is distinct from '53' or p_snapshot->>'engineVersion' is distinct from p_engine_version
    or p_selling_price_iqd is null or p_selling_price_iqd<=0 or p_selling_price_iqd<>trunc(p_selling_price_iqd)
    or p_selling_price_iqd>9007199254740991 then
    raise exception using errcode='22023',message='Invalid calculated selling price.';
  end if;
  for line in select value from jsonb_array_elements(flow.quotation->'lines') loop
    if line#>>'{opening,id}'=p_opening::text then
      -- One design yields the per-skylight selling price. Existing repeated
      -- openings multiply this unit price once, exactly as manual IQD pricing.
      quantity:=coalesce((line#>>'{opening,quantity}')::numeric,1);
      line_total:=p_selling_price_iqd*quantity;
      if quantity<1 or quantity>10000 or quantity<>trunc(quantity) or line_total>9007199254740991 then
        raise exception using errcode='22023',message='Invalid skylight quantity or total.';
      end if;
      line:=jsonb_set(line,'{system}',((line->'system')-'pricePending')||jsonb_build_object(
        'rate',p_selling_price_iqd,'quantity',quantity,'total',line_total,'rateSource','quotation'));
      line:=jsonb_set(line,'{total}',to_jsonb(line_total));
    end if;
    subtotal:=subtotal+(line->>'total')::numeric;
    lines:=lines||jsonb_build_array(line);
  end loop;
  for line in select value from jsonb_array_elements(coalesce(flow.quotation->'additionalItems','[]'::jsonb)) loop
    subtotal:=subtotal+(line->>'total')::numeric+coalesce((
      select sum((extra->>'total')::numeric) from jsonb_array_elements(coalesce(line->'extras','[]'::jsonb)) extra),0);
  end loop;
  if subtotal is null or subtotal<=0 or subtotal<>trunc(subtotal) or subtotal>9007199254740991 then
    raise exception using errcode='22023',message='Invalid quotation total.';
  end if;
  next_quotation:=jsonb_set(flow.quotation,'{lines}',lines);
  if next_quotation ? 'discount' then
    if next_quotation#>'{discount,percent}' is distinct from '5'::jsonb then
      raise exception using errcode='22023',message='Review the saved quotation discount.';
    end if;
    discount_amount:=round(subtotal/20);
    next_quotation:=next_quotation||jsonb_build_object('discount',jsonb_build_object('percent',5,'subtotal',subtotal,'amount',discount_amount),
      'total',subtotal-discount_amount);
  else
    next_quotation:=next_quotation||jsonb_build_object('total',subtotal);
  end if;
  quote_version:=coalesce((flow.quotation->>'version')::integer,1)+1;
  insert into public.quotation_revisions(project_id,version,workflow_revision,quotation,contract,previous_stage,approved_by,approved_at,superseded_by)
    values(p_project,quote_version-1,flow.revision,flow.quotation,flow.contract,flow.stage,flow.approved_by,flow.approved_at,p_actor);
  next_quotation:=next_quotation||jsonb_build_object('version',quote_version,'createdAt',now());
  perform public.quotation_has_pending_skylights(next_quotation);
  -- Mark completed first so the workflow trigger does not cancel this request
  -- when it observes that the line's TBD flag has been removed.
  update public.skylight_calculations set status='completed',snapshot=p_snapshot,selling_price_iqd=p_selling_price_iqd,
    engine_version=p_engine_version,completed_by=p_actor,completed_at=now(),source_workflow_revision=flow.revision+1,
    revision=revision+1,updated_at=now() where id=job.id returning * into job;
  insert into public.skylight_calculation_versions(calculation_id,revision,request_cycle,status,snapshot,selling_price_iqd,engine_version,recorded_by)
    values(job.id,job.revision,job.request_cycle,'completed',p_snapshot,p_selling_price_iqd,p_engine_version,p_actor);
  update public.sales_workflows set quotation=next_quotation,revision=flow.revision+1,stage='quotation',
    approved_by=null,approved_at=null,updated_at=now() where project_id=p_project;
  update public.projects set sales_status='quotation_in_progress',status='Quotation' where id=p_project;
  update public.notifications set read_at=now() where entity_type='skylight_calculation' and entity_id=job.id
    and event_type='skylight_calculation_requested' and read_at is null;
  insert into public.notifications(recipient_id,notification_kind,event_type,entity_type,entity_id,
    title_key,message_key,link_path,payload,deduplication_key)
  select employee.id,'information','skylight_calculation_completed','skylight_calculation',job.id,
    'notifications.skylightCalculationCompleted','notifications.skylightCalculationCompleted',
    '/quotation/'||p_project::text,
    jsonb_build_object('project_name',site.project_name,'project_number',site.project_number,'opening_id',p_opening,'selling_price_iqd',p_selling_price_iqd),
    'skylight:'||job.id::text||':'||job.request_cycle::text||':completed'
  from public.profiles employee where employee.is_active and employee.status='Active'
    and (employee.id=job.requested_by or employee.id in (select public.sales_notification_recipients(p_project)))
    and employee.role::text in ('Admin','Sales Director','Company Owner','CEO','Indoor Sales','Sales Manager')
    and public.employee_can_access_project_row(employee.id,
      public.effective_project_branch(site.branch,site.governorate,site.governorate_office),site.created_by,site.assigned_outdoor_sales_id,null)
  on conflict(recipient_id,deduplication_key) where deduplication_key is not null do nothing;
  return job;
end;
$$;
revoke all on function public.complete_skylight_calculation(uuid,uuid,integer,integer,jsonb,uuid,numeric,text) from public,anon,authenticated;
grant execute on function public.complete_skylight_calculation(uuid,uuid,integer,integer,jsonb,uuid,numeric,text) to service_role;

-- Existing TBD quotations are queued without requiring another sales save.
do $$
declare target uuid;
begin
  for target in select project_id from public.sales_workflows where public.quotation_has_pending_skylights(quotation) loop
    perform public.sync_pending_skylight_requests(target);
  end loop;
end;
$$;

notify pgrst,'reload schema';
commit;
