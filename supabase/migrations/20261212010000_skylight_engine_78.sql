begin;

-- Permit the pinned legacy engine and the newly imported release independently.
-- Keep existing snapshots, prices, history, assignments and documents unchanged.
-- CREATE OR REPLACE preserves routine ownership and grants; no ACL is changed.
do $engine_78_baseline$
declare routine record; installed text;
begin
  for routine in select * from (values
    ('public.save_skylight_calculation(uuid,uuid,integer,integer,jsonb,uuid)','467e881d33de4fb107389fbbe611f2f0','65276e5ca7f86acd55509681b6564807'),
    ('public.complete_skylight_calculation(uuid,uuid,integer,integer,jsonb,uuid,numeric,text)','9651a9dcd3d815ca62dc34da7569f675','cc5f1635701841c8d6ef906d7d207e4c')
  ) expected(signature,previous_md5,next_md5) loop
    select prosrc into installed from pg_proc where oid=to_regprocedure(routine.signature);
    if installed is null then raise exception 'Required skylight engine routine is missing: %',routine.signature; end if;
    if md5(installed) not in (routine.previous_md5,routine.next_md5) then
      raise exception 'Unexpected skylight engine routine definition: %',routine.signature;
    end if;
  end loop;
end;
$engine_78_baseline$;

-- engine-definition: public.save_skylight_calculation(uuid,uuid,integer,integer,jsonb,uuid) 467e881d33de4fb107389fbbe611f2f0 65276e5ca7f86acd55509681b6564807
create or replace function public.save_skylight_calculation(p_project uuid,p_opening uuid,p_calculation_revision integer,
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
    or jsonb_typeof(p_snapshot->'engineVersion') is distinct from 'string'
    or coalesce(p_snapshot->>'engineVersion','') not in ('53','78') then
    raise exception using errcode='22023',message='Invalid skylight design snapshot.';
  end if;
  update public.skylight_calculations set status='draft',snapshot=p_snapshot,engine_version=p_snapshot->>'engineVersion',revision=revision+1,updated_at=now()
    where id=job.id returning * into job;
  insert into public.skylight_calculation_versions(calculation_id,revision,request_cycle,status,snapshot,engine_version,recorded_by)
    values(job.id,job.revision,job.request_cycle,'draft',p_snapshot,p_snapshot->>'engineVersion',p_actor);
  return job;
end;
$$;
-- end-engine-definition

-- engine-definition: public.complete_skylight_calculation(uuid,uuid,integer,integer,jsonb,uuid,numeric,text) 9651a9dcd3d815ca62dc34da7569f675 cc5f1635701841c8d6ef906d7d207e4c
CREATE OR REPLACE FUNCTION public.complete_skylight_calculation(p_project uuid, p_opening uuid, p_calculation_revision integer, p_workflow_revision integer, p_snapshot jsonb, p_actor uuid, p_selling_price_iqd numeric, p_engine_version text)
 RETURNS skylight_calculations
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  site public.projects; flow public.sales_workflows; job public.skylight_calculations;
  quantity numeric; line_total numeric;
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
    or coalesce(p_engine_version,'') not in ('53','78')
    or jsonb_typeof(p_snapshot->'engineVersion') is distinct from 'string'
    or p_snapshot->>'engineVersion' is distinct from p_engine_version
    or p_selling_price_iqd is null or p_selling_price_iqd<=0 or p_selling_price_iqd<>trunc(p_selling_price_iqd)
    or p_selling_price_iqd>9007199254740991 then
    raise exception using errcode='22023',message='Invalid calculated selling price.';
  end if;
  -- Keep a valid per-skylight amount and its repeated-opening total. The
  -- independent document applies quantity once; main-sales totals stay put.
  quantity:=coalesce((job.opening_snapshot->>'quantity')::numeric,1);
  line_total:=p_selling_price_iqd*quantity;
  if quantity<1 or quantity>10000 or quantity<>trunc(quantity) or line_total>9007199254740991 then
    raise exception using errcode='22023',message='Invalid skylight quantity or total.';
  end if;
  update public.skylight_calculations set status='completed',snapshot=p_snapshot,selling_price_iqd=p_selling_price_iqd,
    engine_version=p_engine_version,completed_by=p_actor,completed_at=now(),source_workflow_revision=flow.revision,
    revision=revision+1,updated_at=now() where id=job.id returning * into job;
  insert into public.skylight_calculation_versions(calculation_id,revision,request_cycle,status,snapshot,selling_price_iqd,engine_version,recorded_by)
    values(job.id,job.revision,job.request_cycle,'completed',p_snapshot,p_selling_price_iqd,p_engine_version,p_actor);
  update public.notifications set read_at=now() where entity_type='skylight_calculation' and entity_id=job.id
    and event_type='skylight_calculation_requested' and read_at is null;
  insert into public.notifications(recipient_id,notification_kind,event_type,entity_type,entity_id,
    title_key,message_key,link_path,payload,deduplication_key)
  select employee.id,'information','skylight_calculation_completed','skylight_calculation',job.id,
    'notifications.skylightCalculationCompleted','notifications.skylightCalculationCompleted',
    '/skylight?projectId='||p_project::text||'&view=quotation',
    jsonb_build_object('project_name',site.project_name,'project_number',site.project_number,'opening_id',p_opening,
      'selling_price_iqd',p_selling_price_iqd,'independent_quotation',true),
    'skylight:'||job.id::text||':'||job.request_cycle::text||':completed'
  from public.profiles employee where employee.is_active and employee.status='Active'
    and (employee.id=job.requested_by or employee.id in (select public.sales_notification_recipients(p_project)))
    and employee.role::text in ('Admin','Sales Director','Company Owner','CEO','Indoor Sales','Sales Manager')
    and public.employee_can_access_project_row(employee.id,
      public.effective_project_branch(site.branch,site.governorate,site.governorate_office),site.created_by,site.assigned_outdoor_sales_id,null)
  on conflict(recipient_id,deduplication_key) where deduplication_key is not null do nothing;
  return job;
end;
$function$;
-- end-engine-definition

notify pgrst, 'reload schema';
commit;
