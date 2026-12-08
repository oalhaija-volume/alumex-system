begin;

-- Independent engineer quotes preserve the main sales document, signed evidence,
-- approvals, project status, and Finance/Operations state. Existing rows stay put.
-- Only reviewed function bodies may be replaced; grants and owners are retained.
do $independent_baseline$
declare routine record; installed text;
begin
  for routine in select * from (values
    ('public.complete_skylight_calculation(uuid,uuid,integer,integer,jsonb,uuid,numeric,text)','865cf6adbf48ce80c258597d00b468d8','9651a9dcd3d815ca62dc34da7569f675'),
    ('public.sync_pending_skylight_requests(uuid)','510eefa2849a6c2d9c23ac084f84104f','20fa144ecfee8a36f5562e3465a00a38'),
    ('public.require_pending_skylight(uuid,uuid,integer)','e05475b1c81345b76f1d05dd405d68ea','64fa177e7dbe869f11ee85af538c415d'),
    ('public.advance_sales_flow(uuid,text,integer,jsonb,uuid)','e32d8394e461f495bde68fd4de298d2b','0c2e4f5ebb29af50a5fc333865c32a0b'),
    ('public.sign_contract_document_revision(uuid,integer,jsonb,uuid)','d898043c880ab63eb5b57d716c3850f6','30970576c2af29ac1da67f1de168e2d8'),
    ('public.contract_scope_addition_valid(jsonb,jsonb)','e7ace89cac593c40f453ba1469571d4f','020d911e2eda4b91fa47b2b8988a4ff0')
  ) expected(signature,previous_md5,next_md5) loop
    select prosrc into installed from pg_proc where oid=to_regprocedure(routine.signature);
    if installed is null then raise exception 'Required standalone skylight routine is missing: %',routine.signature; end if;
    if md5(installed) not in (routine.previous_md5,routine.next_md5) then
      raise exception 'Unexpected standalone skylight routine definition: %',routine.signature;
    end if;
  end loop;
end;
$independent_baseline$;

-- independent-definition: public.complete_skylight_calculation(uuid,uuid,integer,integer,jsonb,uuid,numeric,text) 865cf6adbf48ce80c258597d00b468d8 9651a9dcd3d815ca62dc34da7569f675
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
    or p_engine_version is distinct from '53' or p_snapshot->>'engineVersion' is distinct from p_engine_version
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
-- end-independent-definition

-- independent-definition: public.sync_pending_skylight_requests(uuid) 510eefa2849a6c2d9c23ac084f84104f 20fa144ecfee8a36f5562e3465a00a38
CREATE OR REPLACE FUNCTION public.sync_pending_skylight_requests(p_project uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    and site.sales_status::text not in ('cancelled','lost','closed')
    and site.additional_openings_state is null
    and flow.stage in ('quotation','approved','contract','signed','operations');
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
      where skylight_calculations.status not in ('pending','draft','completed')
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
        and job.status in ('pending','draft')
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
$function$;
-- end-independent-definition

-- independent-definition: public.require_pending_skylight(uuid,uuid,integer) e05475b1c81345b76f1d05dd405d68ea 64fa177e7dbe869f11ee85af538c415d
CREATE OR REPLACE FUNCTION public.require_pending_skylight(p_project uuid, p_opening uuid, p_workflow_revision integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare site public.projects; flow public.sales_workflows; line jsonb;
begin
  select * into site from public.projects where id=p_project for update;
  select * into flow from public.sales_workflows where project_id=p_project for update;
  if flow.project_id is null or flow.revision is distinct from p_workflow_revision then
    raise exception using errcode='40001',message='The quotation changed. Reload before continuing.';
  end if;
  -- Only the independent calculation can change. Signed sales documents and
  -- Operations/Finance state remain untouched by the completion RPC.
  if site.archived_at is not null or site.sales_status::text in ('cancelled','lost','closed')
    or site.additional_openings_state is not null or flow.stage not in ('quotation','approved','contract','signed','operations') then
    raise exception 'This project is unavailable for independent skylight calculations.';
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
$function$;
-- end-independent-definition

-- independent-definition: public.advance_sales_flow(uuid,text,integer,jsonb,uuid) e32d8394e461f495bde68fd4de298d2b 0c2e4f5ebb29af50a5fc333865c32a0b
CREATE OR REPLACE FUNCTION public.advance_sales_flow(p_project uuid, p_action text, p_revision integer, p_payload jsonb, p_actor uuid)
 RETURNS sales_workflows
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare f public.sales_workflows; project public.projects; actor_role text; line jsonb; opening jsonb; existing public.openings; quote_version integer; opening_quantity numeric;
begin
  perform public.set_audit_actor(p_actor);
  perform public.require_quotation_action_access(p_project,p_actor,p_action,p_payload);
 select role::text into actor_role from profiles where id=p_actor and is_active=true and status='Active';
 if actor_role is null then raise exception 'Inactive employee'; end if;
 select * into project from projects where id=p_project for update;
 if not found then raise exception 'Project not found'; end if;
 if project.sales_status in ('cancelled','lost','closed') then raise exception 'This project is closed. Its quotation and contract history is read-only.'; end if;
 if p_action='accept' then
  if public.sales_permission_role(actor_role::public.app_role) not in ('Admin','CEO','Company Owner','Operations Manager') then raise exception 'Not allowed'; end if;
 else
  if public.sales_permission_role(actor_role::public.app_role) not in ('Admin','Sales Director','CEO','Company Owner','Indoor Sales') then raise exception 'Quotations and contracts are handled by Indoor Sales and company leadership.' using errcode='42501'; end if;
 end if;
 select * into f from sales_workflows where project_id=p_project for update;
 if coalesce(f.revision,0) <> p_revision then raise exception 'This project changed. Reload before continuing.'; end if;
 if project.additional_openings_state='requested' or (project.additional_openings_state='submitted' and p_action<>'save') then raise exception 'Complete the additional measurements and save a quotation revision before continuing.'; end if;
 if p_action='save' then
  if f.signed_at is not null or (f.stage is not null and f.stage not in ('quotation','approved','contract')) then raise exception 'Signed contracts cannot be changed.'; end if;
  if project.sales_status::text not in ('ready_for_quotation','quotation_in_progress','quotation_approved','contract_generated') and not (project.sales_status::text='new_lead' and project.structure_readiness::text='ready' and not exists(select 1 from openings where project_id=p_project and opening_type is distinct from 'Skylight') and (jsonb_array_length(coalesce(p_payload->'additionalItems','[]'::jsonb))>0
    or case when jsonb_typeof(p_payload->'lines')='array' then
      jsonb_array_length(p_payload->'lines')>0
      and not exists(select 1 from jsonb_array_elements(p_payload->'lines') skylight_line
        where skylight_line#>>'{opening,opening_type}' is distinct from 'Skylight')
      else false end)) then raise exception 'Complete measurements first.'; end if;
  if jsonb_typeof(p_payload->'lines') is distinct from 'array' or (coalesce(jsonb_array_length(p_payload->'lines'),0) + coalesce(jsonb_array_length(p_payload->'additionalItems'),0)) < 1 or jsonb_typeof(p_payload->'total') is distinct from 'number'
    or (p_payload->>'total')::numeric < 0
    or ((p_payload->>'total')::numeric = 0 and not public.quotation_has_pending_skylights(p_payload)) then raise exception 'Incomplete quotation'; end if;
  perform public.quotation_has_pending_skylights(p_payload);
  if (select count(distinct x#>>'{opening,id}') from jsonb_array_elements(p_payload->'lines') x) <> jsonb_array_length(p_payload->'lines') then raise exception 'Duplicate opening'; end if;
  -- Recheck the measured set under the project lock, including changes since API pricing.
  -- Explicit quotation exclusions share the existing project lock and revision.
  if p_payload ? 'excludedOpeningIds' then
   if jsonb_typeof(p_payload->'excludedOpeningIds') is distinct from 'array' then
    raise exception using errcode='22023',message='Invalid removed openings. Reload the quotation.';
   end if;
   if exists(select 1 from jsonb_array_elements(p_payload->'excludedOpeningIds') entry
     where jsonb_typeof(entry) is distinct from 'string')
    or (select count(distinct entry#>>'{}') from jsonb_array_elements(p_payload->'excludedOpeningIds') entry)
      <> jsonb_array_length(p_payload->'excludedOpeningIds') then
    raise exception using errcode='22023',message='Invalid removed openings. Reload the quotation.';
   end if;
   if exists(select 1 from jsonb_array_elements_text(p_payload->'excludedOpeningIds') entry
     where not exists(select 1 from openings o where o.project_id=p_project and o.id::text=entry
       and o.opening_type is distinct from 'Facade')
       or exists(select 1 from jsonb_array_elements(p_payload->'lines') quoted_line where quoted_line.value#>>'{opening,id}'=entry)) then
    raise exception using errcode='22023',message='Invalid removed openings. Reload the quotation.';
   end if;
  end if;
  if exists(select 1 from openings o where o.project_id=p_project
    and o.opening_type is distinct from 'Skylight' and o.opening_type is distinct from 'Facade'
    and not exists(select 1 from jsonb_array_elements(p_payload->'lines') x where x#>>'{opening,id}'=o.id::text)
    and not exists(select 1 from jsonb_array_elements_text(coalesce(p_payload->'excludedOpeningIds','[]'::jsonb)) entry where entry=o.id::text)) then
   raise exception 'Measurements changed. Reload the quotation.';
  end if;
  -- Include new whole-building facades without changing any saved measurement.
  if jsonb_typeof(coalesce(p_payload->'facadeMeasurements','[]'::jsonb)) is distinct from 'array' then
   raise exception 'Facade dimensions changed. Reload the quotation.';
  end if;
  if (select count(distinct x->>'id') from jsonb_array_elements(coalesce(p_payload->'facadeMeasurements','[]'::jsonb)) x)
    <> coalesce(jsonb_array_length(p_payload->'facadeMeasurements'),0) then raise exception 'Duplicate opening'; end if;
  if exists(select 1 from openings o where o.project_id=p_project and o.opening_type='Facade' and not exists(
   select 1 from jsonb_array_elements(coalesce(p_payload->'facadeMeasurements','[]'::jsonb)) x
   where x @> jsonb_build_object('id',o.id,'width',o.width,'height',o.height,'opening_type','Facade','facade_number',o.facade_number)
  )) then raise exception 'Facade dimensions changed. Reload the quotation.'; end if;
  for opening in select value from jsonb_array_elements(coalesce(p_payload->'facadeMeasurements','[]'::jsonb)) loop
   if jsonb_typeof(opening) is distinct from 'object'
    or jsonb_typeof(opening->'id') is distinct from 'string'
    or opening->>'id' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or opening->>'opening_type' is distinct from 'Facade'
    or jsonb_typeof(opening->'width') is distinct from 'number'
    or jsonb_typeof(opening->'height') is distinct from 'number'
    or jsonb_typeof(opening->'facade_number') is distinct from 'number' then
    raise exception 'Facade dimensions changed. Reload the quotation.';
   end if;
   if (opening->>'width')::numeric<=0 or (opening->>'width')::numeric>100000
    or (opening->>'height')::numeric<=0 or (opening->>'height')::numeric>100000
    or (opening->>'facade_number')::numeric not between 1 and 1000
    or (opening->>'facade_number')::numeric<>trunc((opening->>'facade_number')::numeric) then
    raise exception 'Facade dimensions changed. Reload the quotation.';
   end if;
   if exists(select 1 from jsonb_array_elements(p_payload->'lines') x where x#>>'{opening,id}'=opening->>'id') then
    raise exception 'Duplicate opening';
   end if;
   select * into existing from openings where id=(opening->>'id')::uuid;
   if found then
    if existing.project_id is distinct from p_project or existing.opening_type is distinct from 'Facade'
     or not opening @> jsonb_build_object('width',existing.width,'height',existing.height,'facade_number',existing.facade_number)
     or (opening ? 'floor' and opening->>'floor' is distinct from existing.floor)
     or (opening ? 'room' and opening->>'room' is distinct from existing.room)
     or (opening ? 'quantity' and opening->'quantity' is distinct from to_jsonb(existing.quantity))
     or (opening ? 'work_area' and opening->>'work_area' is distinct from existing.work_area)
     or (opening ? 'opening_direction' and opening->>'opening_direction' is distinct from existing.opening_direction)
     or (opening ? 'has_arch' and opening->'has_arch' is distinct from to_jsonb(existing.has_arch))
     or (opening ? 'has_roller_shutter' and opening->'has_roller_shutter' is distinct from to_jsonb(existing.has_roller_shutter)) then
     raise exception 'Facade dimensions changed. Reload the quotation.';
    end if;
   else
    if project.building_type is distinct from 'commercial_building' then
     raise exception 'Facade and Internal works are only available for commercial buildings.';
    end if;
    if (opening->>'width')::numeric<>round((opening->>'width')::numeric,3)
     or (opening->>'height')::numeric<>round((opening->>'height')::numeric,3) then
     raise exception 'Enter a facade number and valid width and length.';
    end if;
    if opening->>'id' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
     or opening->>'floor' is distinct from 'Whole building'
     or opening->>'room' is distinct from ('Facade '||(opening->>'facade_number')::numeric::integer::text)
     or opening->'quantity' is distinct from '1'::jsonb
     or opening->>'work_area' is distinct from 'facade'
     or opening->>'opening_direction' is not null
     or coalesce(opening->'has_arch','false'::jsonb) is distinct from 'false'::jsonb
     or coalesce(opening->'has_roller_shutter','false'::jsonb) is distinct from 'false'::jsonb then
     raise exception 'Facade dimensions changed. Reload the quotation.';
    end if;
   end if;
  end loop;
  if (select count(distinct (x->>'facade_number')::numeric) from jsonb_array_elements(coalesce(p_payload->'facadeMeasurements','[]'::jsonb)) x)
    <> coalesce(jsonb_array_length(p_payload->'facadeMeasurements'),0) then
   raise exception 'This facade number is already saved. Edit it or choose another number.';
  end if;
  if (select count(*) from jsonb_array_elements(p_payload->'lines') x where not exists(select 1 from openings o where o.id::text=x#>>'{opening,id}'))
    + (select count(*) from jsonb_array_elements(coalesce(p_payload->'facadeMeasurements','[]'::jsonb)) x where not exists(select 1 from openings o where o.id::text=x->>'id'))>100 then
   raise exception 'Add up to 100 openings per revision.';
  end if;
  for line in select value from jsonb_array_elements(p_payload->'lines') loop
   opening=line->'opening';
   perform normalize_opening_arch(opening->'has_arch',opening->>'opening_type');
   perform normalize_opening_shutter(opening->'has_roller_shutter',opening->>'opening_type');
   if opening ? 'quantity' and jsonb_typeof(opening->'quantity') is distinct from 'number' then raise exception 'Enter a whole-number opening quantity between 1 and 10,000.'; end if;
   opening_quantity=coalesce((opening->>'quantity')::numeric,1);
   if opening_quantity<1 or opening_quantity>10000 or opening_quantity<>trunc(opening_quantity) then raise exception 'Enter a whole-number opening quantity between 1 and 10,000.'; end if;
   if coalesce(opening->>'floor','')='' or length(opening->>'floor')>100 or coalesce(opening->>'room','')='' or length(opening->>'room')>100
     or coalesce((opening->>'width')::numeric,0) not between 0.01 and 100000 or coalesce((opening->>'height')::numeric,0) not between 0.01 and 100000
     or coalesce(opening->>'opening_type','') not in ('Window','Door','Louver','Curtain Wall','Skylight')
     or (opening->>'opening_type' in ('Window','Door') and coalesce(opening->>'opening_direction','') not in ('Sliding','Hinged'))
     or (opening->>'opening_type'='Louver' and opening->>'opening_direction' is distinct from 'Hinged')
     or (opening->>'opening_type' in ('Curtain Wall','Skylight') and opening->>'opening_direction' is not null)
     then raise exception 'Incomplete opening measurements'; end if;
   select * into existing from openings where id=(opening->>'id')::uuid;
   if found and (existing.project_id is distinct from p_project or existing.has_roller_shutter is distinct from normalize_opening_shutter(opening->'has_roller_shutter',opening->>'opening_type') or existing.has_arch is distinct from normalize_opening_arch(opening->'has_arch',opening->>'opening_type') or existing.quantity is distinct from opening_quantity::integer or
     not opening @> jsonb_build_object('floor',existing.floor,'room',existing.room,'width',existing.width,'height',existing.height,'opening_type',existing.opening_type,'opening_direction',existing.opening_direction))
     then raise exception 'Measurements changed. Reload the quotation.'; end if;
  end loop;
  quote_version=coalesce((f.quotation->>'version')::integer,case when f.project_id is null then (select coalesce(max(history.version),0) from public.quotation_revisions history where history.project_id=p_project) else 1 end)+1;
  if f.project_id is not null then
   insert into quotation_revisions(project_id,version,workflow_revision,quotation,contract,previous_stage,approved_by,approved_at,superseded_by)
   values(p_project,quote_version-1,f.revision,f.quotation,f.contract,f.stage,f.approved_by,f.approved_at,p_actor);
  end if;
  p_payload=p_payload || jsonb_build_object('version',quote_version,'preparedBy',p_actor,'createdAt',now());
  insert into sales_workflows(project_id,revision,stage,quotation) values(p_project,case when f.project_id is null then (select coalesce(max(history.workflow_revision),0)+1 from public.quotation_revisions history where history.project_id=p_project) else p_revision+1 end,'quotation',p_payload)
  on conflict(project_id) do update set revision=p_revision+1,stage='quotation',quotation=p_payload,approved_by=null,approved_at=null,contract=null,evidence=null,updated_at=now();
  update projects set sales_status='quotation_in_progress',status='Quotation',additional_openings_state=null,additional_openings_original_ids='{}' where id=p_project;
  -- Insert only after the authoritative snapshot exists; the trigger below permits
  -- these exact new measurements and rejects changes to any existing opening.
  for line in select value from jsonb_array_elements(p_payload->'lines') loop
   opening=line->'opening';
   perform normalize_opening_arch(opening->'has_arch',opening->>'opening_type');
   perform normalize_opening_shutter(opening->'has_roller_shutter',opening->>'opening_type');
   if not exists(select 1 from openings where id=(opening->>'id')::uuid) then
    insert into openings(id,project_id,opening_code,floor,room,width,height,quantity,opening_type,opening_direction,site_readiness,created_by,has_arch,has_roller_shutter)
    values((opening->>'id')::uuid,p_project,'OP-'||(opening->>'id'),opening->>'floor',opening->>'room',(opening->>'width')::numeric,(opening->>'height')::numeric,coalesce((opening->>'quantity')::numeric,1)::integer,opening->>'opening_type',opening->>'opening_direction','ready',p_actor,normalize_opening_arch(opening->'has_arch',opening->>'opening_type'),normalize_opening_shutter(opening->'has_roller_shutter',opening->>'opening_type'));
   end if;
  end loop;
  -- The exact snapshot is already saved in this transaction when its facades insert.
  for opening in select value from jsonb_array_elements(coalesce(p_payload->'facadeMeasurements','[]'::jsonb)) loop
   if not exists(select 1 from openings where id=(opening->>'id')::uuid) then
    insert into openings(id,project_id,opening_code,floor,room,width,height,quantity,opening_type,opening_direction,site_readiness,created_by,has_arch,has_roller_shutter,work_area,facade_number)
    values((opening->>'id')::uuid,p_project,'OP-'||(opening->>'id'),'Whole building',opening->>'room',(opening->>'width')::numeric,(opening->>'height')::numeric,1,'Facade',null,'ready',p_actor,false,false,'facade',(opening->>'facade_number')::numeric::integer);
   end if;
  end loop;
 elsif p_action='approve' then
  if f.stage <> 'quotation' or f.stage is null then raise exception 'Save a quotation first'; end if;
  update sales_workflows set stage='approved',revision=revision+1,approved_by=p_actor,approved_at=now(),updated_at=now() where project_id=p_project;
  update projects set sales_status='quotation_approved' where id=p_project;
 elsif p_action='contract' then
  if f.stage <> 'approved' or f.stage is null then raise exception 'Client approval is required'; end if;
  perform public.quotation_has_pending_skylights(f.quotation);
  update sales_workflows set stage='contract',revision=revision+1,contract=p_payload || jsonb_build_object('quotation',f.quotation,'approvedAt',f.approved_at),updated_at=now() where project_id=p_project;
  update projects set sales_status='contract_generated',status='Contract' where id=p_project;
 elsif p_action='change-contract-template' then
  if f.stage is distinct from 'contract' or project.sales_status is distinct from 'contract_generated'
    or jsonb_typeof(f.contract) is distinct from 'object'
    or f.signed_at is not null or f.evidence is not null
    or f.accepted_at is not null or f.accepted_by is not null then
   raise exception using errcode='22023',message='Only an unsigned generated contract can have its type changed.';
  end if;
  if jsonb_typeof(p_payload) is distinct from 'object'
    or jsonb_typeof(p_payload->'template') is distinct from 'string'
    or p_payload->>'template' not in ('residential','commercial') then
   raise exception using errcode='22023',message='Choose the residential or commercial contract template.';
  end if;
  if f.contract->>'template'=p_payload->>'template' then
   raise exception using errcode='22023',message='Choose a different contract type.';
  end if;
  if jsonb_typeof(p_payload->'terms') is distinct from 'array' then
   raise exception using errcode='22023',message='Contract template terms are invalid.';
  end if;
  if jsonb_array_length(p_payload->'terms') not between 1 and 50 or exists (
   select 1 from jsonb_array_elements(p_payload->'terms') section
   where jsonb_typeof(section) is distinct from 'object'
    or jsonb_typeof(section->'title') is distinct from 'string'
    or jsonb_typeof(section->'text') is distinct from 'string'
    or length(trim(section->>'title')) not between 1 and 500
    or length(trim(section->>'text')) not between 1 and 20000
  ) then
   raise exception using errcode='22023',message='Contract template terms are invalid.';
  end if;
  insert into public.contract_template_corrections(
   project_id,workflow_revision,previous_contract,replacement_contract,corrected_by
  ) values (
   p_project,f.revision+1,f.contract,
   jsonb_set(jsonb_set(f.contract,'{template}',p_payload->'template'),'{terms}',p_payload->'terms'),p_actor
  );
  update public.sales_workflows set
   contract=jsonb_set(jsonb_set(f.contract,'{template}',p_payload->'template'),'{terms}',p_payload->'terms'),
   revision=f.revision+1,updated_at=now() where project_id=p_project;
 elsif p_action='sign' then
  if f.stage <> 'contract' or f.stage is null then raise exception 'Generate the contract first'; end if;
  if exists(select 1 from public.contract_document_revisions r where r.project_id=p_project
   and r.revision_reason='client_name_correction' and r.superseded_at is null and r.status in ('pending_approval','approved')) then
   raise exception using errcode='22023',message='Approve and sign the latest corrected contract before continuing.';
  end if;
  -- A staff attestation records a signed paper contract without inventing an attachment.
  if f.signed_at is not null or f.evidence is not null or f.accepted_at is not null or f.accepted_by is not null then
   raise exception 'Signed contracts cannot be changed.';
  end if;
  if coalesce(p_payload->>'signer','')='' or coalesce(p_payload->>'method','') not in ('digital','upload','hard_copy') then raise exception 'Signed evidence required'; end if;
  if p_payload->>'method'='hard_copy' then
   if project.sales_status is distinct from 'contract_generated' or jsonb_typeof(f.contract) is distinct from 'object' then
    raise exception using errcode='22023',message='Generate the contract first';
   end if;
   if jsonb_typeof(p_payload->'signer') is distinct from 'string' or length(trim(p_payload->>'signer')) not between 1 and 150 then
    raise exception using errcode='22023',message='Enter the client signer’s full name.';
   end if;
   if p_payload->'confirmed' is distinct from 'true'::jsonb then
    raise exception using errcode='22023',message='Confirm that the client signed the hard copy.';
   end if;
   p_payload=jsonb_build_object('method','hard_copy','signer',trim(p_payload->>'signer'),'confirmed',true);
  end if;
  if p_payload->>'method'='digital' and coalesce(p_payload->>'signature','')='' then raise exception 'Signature required'; end if;
  if p_payload->>'method'='upload' and coalesce(p_payload->>'path','')='' then raise exception 'Signed document required'; end if;
  update sales_workflows set stage='signed',revision=revision+1,evidence=p_payload || jsonb_build_object('recordedBy',p_actor),signed_at=now(),updated_at=now() where project_id=p_project;
  update projects set sales_status='contract_signed',status='Contract' where id=p_project;
 elsif p_action='accept' then
  if f.stage <> 'signed' or f.signed_at is null then raise exception 'A signed contract is required'; end if;
  update sales_workflows set stage='operations',revision=revision+1,accepted_by=p_actor,accepted_at=now(),updated_at=now() where project_id=p_project;
  update projects set status='Production' where id=p_project;
 else raise exception 'Unknown action'; end if;
 select * into f from sales_workflows where project_id=p_project;
 return f;
end $function$;
-- end-independent-definition

-- independent-definition: public.sign_contract_document_revision(uuid,integer,jsonb,uuid) d898043c880ab63eb5b57d716c3850f6 30970576c2af29ac1da67f1de168e2d8
CREATE OR REPLACE FUNCTION public.sign_contract_document_revision(p_id uuid, p_revision integer, p_evidence jsonb, p_actor uuid)
 RETURNS contract_document_revisions
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare saved public.contract_document_revisions; actor_role text; method text; signer text; signature text; signed_evidence jsonb; source_flow public.sales_workflows; source_project public.projects; promote_main boolean:=false;
begin
  perform public.set_audit_actor(p_actor);
 select public.sales_permission_role(role)::text into actor_role from public.profiles where id=p_actor and is_active and status='Active';
 if actor_role is null or actor_role not in ('Admin','Sales Director','CEO','Company Owner','Indoor Sales') then
  raise exception using errcode='42501',message='Only the commercial team can sign contract revisions.';
 end if;
 perform public.require_indoor_project_branch((select project_id from public.contract_document_revisions where id=p_id),p_actor);
 perform 1 from public.sales_workflows
  where project_id=(select project_id from public.contract_document_revisions where id=p_id) for update;
 select * into saved from public.contract_document_revisions where id=p_id for update;
 if not found then raise exception using errcode='42501',message='Contract document revision not found.'; end if;
 perform public.require_indoor_project_branch(saved.project_id,p_actor);
 if not exists(select 1 from public.projects where id=saved.project_id and archived_at is null) then raise exception using errcode='42501',message='Project not found.'; end if;
 if saved.superseded_at is not null then
  raise exception using errcode='22023',message='This contract revision was superseded. Open the latest revised contract.';
 end if;
 if p_revision is null or saved.revision is distinct from p_revision then raise exception using errcode='40001',message='The contract revision changed. Reload and try again.'; end if;
 if saved.status is distinct from 'approved' then raise exception using errcode='22023',message='New client approval is required before signing this revision.'; end if;
 if jsonb_typeof(p_evidence) is distinct from 'object' or p_evidence->'confirmed' is distinct from 'true'::jsonb then
  raise exception using errcode='22023',message='Confirm the client signed this revised contract.';
 end if;
 method:=p_evidence->>'method'; signer:=btrim(p_evidence->>'signer');
 if method is null or (method<>'digital' and not (method='hard_copy' and exists(
    select 1 from public.profiles where id=p_actor and role::text='Indoor Sales' and is_active and status='Active'
  ))) or signer is null or length(signer) not between 2 and 200 then
  raise exception using errcode='22023',message='Enter the client signer and choose a supported signing method.';
 end if;
 signed_evidence:=jsonb_build_object('method',method,'signer',signer,'confirmed',true,'recordedBy',p_actor);
 if method='digital' then
  signature:=p_evidence->>'signature';
  if signature is null or length(signature) not between 500 and 2000000 or signature !~ '^data:image/png;base64,[A-Za-z0-9+/]*={0,2}$' then
   raise exception using errcode='22023',message='Please sign in the signature box.';
  end if;
  if encode(substring(decode(split_part(signature,',',2),'base64') from 1 for 8),'hex')<>'89504e470d0a1a0a' then
   raise exception using errcode='22023',message='Invalid signature image.';
  end if;
  signed_evidence:=signed_evidence||jsonb_build_object('signature',signature);
 end if;
 if saved.revision_reason='client_name_correction' then
  select * into source_project from public.projects where id=saved.project_id;
  select * into source_flow from public.sales_workflows where project_id=saved.project_id for update;
  if not found then raise exception using errcode='40001',message='The source contract changed. Reload before signing the revised copy.'; end if;
  promote_main:=source_flow.signed_at is null and source_flow.evidence is null and source_flow.accepted_at is null and source_flow.accepted_by is null
   and source_flow.stage not in ('signed','operations') and source_project.sales_status not in ('contract_signed','transferred_to_operations');
  if promote_main and (source_flow.stage is distinct from 'contract' or source_project.sales_status is distinct from 'contract_generated'
   or source_flow.revision is distinct from saved.source_workflow_revision or source_flow.contract is distinct from saved.source_contract) then
   raise exception using errcode='40001',message='The source contract changed. Correct its names again before signing the revised copy.';
  end if;
 end if;
 update public.contract_document_revisions set status='signed',revision=revision+1,signed_at=now(),evidence=signed_evidence where id=p_id returning * into saved;
 if promote_main then
  update public.sales_workflows set contract=saved.contract||jsonb_build_object('approvedAt',saved.approved_at),
   approved_at=saved.approved_at,approved_by=saved.approved_by where project_id=saved.project_id;
  perform public.advance_sales_flow(saved.project_id,'sign',source_flow.revision,signed_evidence,p_actor);
 end if;
 return saved;
end;
$function$;
-- end-independent-definition

-- independent-definition: public.contract_scope_addition_valid(jsonb,jsonb) e7ace89cac593c40f453ba1469571d4f 020d911e2eda4b91fa47b2b8988a4ff0
CREATE OR REPLACE FUNCTION public.contract_scope_addition_valid(p_source jsonb, p_contract jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
declare original jsonb:=p_source->'quotation'; quote jsonb:=p_contract->'quotation'; expected jsonb;
 line jsonb; charge jsonb; item jsonb; agreement jsonb; schedule jsonb; schedules jsonb; stages jsonb;
 old_lines integer; old_items integer; amount numeric; subtotal numeric:=0; old_subtotal numeric:=0; total numeric;
 source_total numeric; ids text[]:='{}'; opening_id text; specifications jsonb; n integer;
begin
 if jsonb_typeof(original) is distinct from 'object' or jsonb_typeof(quote) is distinct from 'object'
  or jsonb_typeof(original->'lines') is distinct from 'array' or jsonb_typeof(quote->'lines') is distinct from 'array'
  or jsonb_typeof(coalesce(original->'additionalItems','[]')) is distinct from 'array'
  or jsonb_typeof(quote->'additionalItems') is distinct from 'array' then return false; end if;
 old_lines:=jsonb_array_length(original->'lines'); old_items:=jsonb_array_length(coalesce(original->'additionalItems','[]'));
 if jsonb_array_length(quote->'lines')<old_lines or jsonb_array_length(quote->'additionalItems')<old_items
  or jsonb_array_length(quote->'lines')+jsonb_array_length(quote->'additionalItems')<=old_lines+old_items
  or jsonb_array_length(quote->'lines')>old_lines+100 or jsonb_array_length(quote->'additionalItems')>old_items+100
  or quote->>'currency' is distinct from 'IQD' or original->>'currency' is distinct from 'IQD'
  or (quote->>'version')::numeric<>coalesce((original->>'version')::numeric,1)+1
  or quote->>'createdAt' is distinct from p_contract->>'createdAt'
  or quote->>'preparedBy' is distinct from p_contract->>'createdBy' then return false; end if;
 for n in 0..old_lines-1 loop
  if quote#>array['lines',n::text] is distinct from original#>array['lines',n::text] then return false; end if;
 end loop;
 for n in 0..old_items-1 loop
  if quote#>array['additionalItems',n::text] is distinct from original#>array['additionalItems',n::text] then return false; end if;
 end loop;
 n:=0;
 for line in select value from jsonb_array_elements(quote->'lines') loop
  opening_id:=line#>>'{opening,id}'; n:=n+1;
  if opening_id is null or opening_id='' or opening_id=any(ids) then return false; end if;
  ids:=array_append(ids,opening_id);
  if n>old_lines and (opening_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   or coalesce(original->'excludedOpeningIds','[]') ? opening_id
   or (line#>>'{opening,width}')::numeric<=0 or (line#>>'{opening,height}')::numeric<=0
   or (line#>>'{opening,quantity}')::numeric<1 or (line#>>'{opening,quantity}')::numeric>10000
   or (line#>>'{opening,quantity}')::numeric<>trunc((line#>>'{opening,quantity}')::numeric)
   or coalesce(btrim(line#>>'{opening,floor}'),'')='' or coalesce(btrim(line#>>'{opening,room}'),'')=''
   or line#>>'{opening,opening_type}' not in ('Window','Door','Louver','Curtain Wall','Skylight','Internal')) then return false; end if;
  -- These exact original rows were compared byte-for-byte above. A signed
  -- main quotation may retain an independently quoted TBD Skylight reference.
  -- Validate its full pending-price shape, then retain its zero contribution.
  if n<=old_lines and line#>'{system,pricePending}'='true'::jsonb then
   if not public.quotation_has_pending_skylights(jsonb_build_object(
    'lines',jsonb_build_array(line),'additionalItems','[]'::jsonb,'total',0)) then return false; end if;
   continue;
  end if;
  amount:=0;
  for charge in select line->'system' union all select line->'glass' where jsonb_typeof(line->'glass')='object'
   union all select value from jsonb_array_elements(line->'extras') loop
   if jsonb_typeof(charge->'total') is distinct from 'number' or (charge->>'total')::numeric<=0
    or (charge->>'total')::numeric<>trunc((charge->>'total')::numeric) or charge ? 'pricePending' then return false; end if;
   amount:=amount+(charge->>'total')::numeric;
  end loop;
  if amount is distinct from (line->>'total')::numeric then return false; end if;
  subtotal:=subtotal+amount;
  if n<=old_lines then old_subtotal:=old_subtotal+amount; end if;
 end loop;
 n:=0;
 for item in select value from jsonb_array_elements(quote->'additionalItems') loop
  n:=n+1;
  for charge in select item union all select value from jsonb_array_elements(coalesce(item->'extras','[]')) loop
   if jsonb_typeof(charge->'total') is distinct from 'number' or (charge->>'total')::numeric<=0
    or (charge->>'total')::numeric<>trunc((charge->>'total')::numeric) or charge ? 'pricePending' then return false; end if;
   subtotal:=subtotal+(charge->>'total')::numeric;
   if n<=old_items then old_subtotal:=old_subtotal+(charge->>'total')::numeric; end if;
  end loop;
 end loop;
 total:=subtotal; source_total:=old_subtotal;
 expected:=original||jsonb_build_object('lines',quote->'lines','additionalItems',quote->'additionalItems','version',quote->'version','createdAt',quote->'createdAt','preparedBy',quote->'preparedBy');
 if original ? 'discount' then
  if original->'discount' is distinct from jsonb_build_object('percent',5,'subtotal',old_subtotal,'amount',round(old_subtotal/20)) then return false; end if;
  total:=subtotal-round(subtotal/20); source_total:=old_subtotal-round(old_subtotal/20);
  expected:=expected||jsonb_build_object('discount',jsonb_build_object('percent',5,'subtotal',subtotal,'amount',round(subtotal/20)));
 end if;
 if total<=source_total or total>9007199254740991 or source_total is distinct from (original->>'total')::numeric then return false; end if;
 expected:=expected||jsonb_build_object('total',total);
 if expected is distinct from quote then return false; end if;
 expected:=public.clear_contract_document_signatures(p_source)-'approvedAt';
 if jsonb_typeof(expected#>'{agreement2027,fields}')='object' then expected:=jsonb_set(expected,'{agreement2027,fields,projectApprovalDate}','""'); end if;
 expected:=expected||jsonb_build_object('quotation',quote);
 if p_source ? 'agreement2027' then
  agreement:=expected->'agreement2027'; specifications:=p_contract#>'{agreement2027,openingSpecifications}';
  if jsonb_typeof(specifications) is distinct from 'array'
   or jsonb_array_length(specifications)<>jsonb_array_length(agreement->'openingSpecifications')+jsonb_array_length(quote->'lines')-old_lines
   or (agreement->>'total')::numeric is distinct from source_total
   or jsonb_typeof(p_contract#>'{agreement2027,amountInWords}') is distinct from 'string'
   or length(btrim(p_contract#>>'{agreement2027,amountInWords}')) not between 1 and 2000 then return false; end if;
  for n in 0..jsonb_array_length(agreement->'openingSpecifications')-1 loop
   if specifications->n is distinct from agreement#>array['openingSpecifications',n::text] then return false; end if;
  end loop;
  for n in old_lines..jsonb_array_length(quote->'lines')-1 loop
   if not exists(select 1 from jsonb_array_elements(specifications) spec where spec->>'openingId'=quote#>>array['lines',n::text,'opening','id']) then return false; end if;
  end loop;
  stages:=public.skylight_revision_payment_stages(agreement->'paymentSchedule',total);
  if stages is null then return false; end if;
  agreement:=agreement||jsonb_build_object('total',total,'amountInWords',p_contract#>'{agreement2027,amountInWords}','openingSpecifications',specifications,'paymentSchedule',stages);
  if agreement ? 'paymentSchedules' then
   schedules:='[]';
   for schedule in select value from jsonb_array_elements(agreement->'paymentSchedules') loop
    stages:=public.skylight_revision_payment_stages(schedule->'stages',total);
    if stages is null then return false; end if;
    schedules:=schedules||jsonb_build_array(schedule||jsonb_build_object('stages',stages));
   end loop;
   agreement:=agreement||jsonb_build_object('paymentSchedules',schedules);
  end if;
  expected:=expected||jsonb_build_object('agreement2027',agreement);
 end if;
 return expected-array['number','createdAt','createdBy'] is not distinct from p_contract-array['number','createdAt','createdBy'];
exception when others then return false;
end;
$function$;
-- end-independent-definition

do $independent_verify$
declare routine record; installed text;
begin
  for routine in select * from (values
    ('public.complete_skylight_calculation(uuid,uuid,integer,integer,jsonb,uuid,numeric,text)','865cf6adbf48ce80c258597d00b468d8','9651a9dcd3d815ca62dc34da7569f675'),
    ('public.sync_pending_skylight_requests(uuid)','510eefa2849a6c2d9c23ac084f84104f','20fa144ecfee8a36f5562e3465a00a38'),
    ('public.require_pending_skylight(uuid,uuid,integer)','e05475b1c81345b76f1d05dd405d68ea','64fa177e7dbe869f11ee85af538c415d'),
    ('public.advance_sales_flow(uuid,text,integer,jsonb,uuid)','e32d8394e461f495bde68fd4de298d2b','0c2e4f5ebb29af50a5fc333865c32a0b'),
    ('public.sign_contract_document_revision(uuid,integer,jsonb,uuid)','d898043c880ab63eb5b57d716c3850f6','30970576c2af29ac1da67f1de168e2d8'),
    ('public.contract_scope_addition_valid(jsonb,jsonb)','e7ace89cac593c40f453ba1469571d4f','020d911e2eda4b91fa47b2b8988a4ff0')
  ) expected(signature,previous_md5,next_md5) loop
    select prosrc into installed from pg_proc where oid=to_regprocedure(routine.signature);
    if installed is null then raise exception 'Required standalone skylight routine is missing: %',routine.signature; end if;
    if md5(installed)<>routine.next_md5 then
      raise exception 'Unexpected standalone skylight routine definition: %',routine.signature;
    end if;
  end loop;
end;
$independent_verify$;

notify pgrst,'reload schema';
commit;
