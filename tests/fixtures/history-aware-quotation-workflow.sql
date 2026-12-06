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
       and o.opening_type is distinct from 'Skylight' and o.opening_type is distinct from 'Facade')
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
  quote_version=coalesce((f.quotation->>'version')::integer,case when f.project_id is null then 0 else 1 end)+1;
  if f.project_id is not null then
   insert into quotation_revisions(project_id,version,workflow_revision,quotation,contract,previous_stage,approved_by,approved_at,superseded_by)
   values(p_project,quote_version-1,f.revision,f.quotation,f.contract,f.stage,f.approved_by,f.approved_at,p_actor);
  end if;
  p_payload=p_payload || jsonb_build_object('version',quote_version,'preparedBy',p_actor,'createdAt',now());
  insert into sales_workflows(project_id,revision,stage,quotation) values(p_project,p_revision+1,'quotation',p_payload)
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
  if public.quotation_has_pending_skylights(f.quotation) then raise exception 'Enter all skylight prices before generating a contract.'; end if;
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
end $function$
