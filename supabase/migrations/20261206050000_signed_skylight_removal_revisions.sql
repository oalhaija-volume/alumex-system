begin;

-- A signed scope amendment has its own approval/signature lifecycle. It never
-- replaces the executed sales workflow or its Finance/Operations references.
create or replace function public.skylight_revision_payment_stages(p_stages jsonb,p_total numeric)
returns jsonb language plpgsql immutable set search_path=public as $$
declare stage jsonb; result jsonb:='[]'; allocated numeric:=0; percentages numeric:=0;
 amount numeric; position integer:=0; count_stages integer;
begin
 if jsonb_typeof(p_stages) is distinct from 'array' or p_total<0 or p_total>9007199254740991
  or p_total<>trunc(p_total) then return null; end if;
 count_stages:=jsonb_array_length(p_stages);
 for stage in select value from jsonb_array_elements(p_stages) loop
  position:=position+1;
  if jsonb_typeof(stage) is distinct from 'object' or jsonb_typeof(stage->'percent') is distinct from 'number'
   or (stage->>'percent')::numeric<0 or (stage->>'percent')::numeric>100 then return null; end if;
  percentages:=percentages+(stage->>'percent')::numeric;
  amount:=case when position=count_stages then p_total-allocated else round(p_total*(stage->>'percent')::numeric/100) end;
  if amount<0 then return null; end if;
  allocated:=allocated+amount;
  result:=result||jsonb_build_array(stage||jsonb_build_object('amount',amount));
 end loop;
 if count_stages>0 and abs(percentages-100)>0.00000001 then return null; end if;
 return result;
exception when others then return null;
end;
$$;

-- Reconstruct the only allowed delta using saved values, never today's catalog,
-- prices, payment policy or measurement data. CHECK callers also use this guard.
create or replace function public.skylight_removal_contract_valid(p_source jsonb,p_contract jsonb)
returns boolean language plpgsql immutable set search_path=public as $$
declare source_quote jsonb:=p_source->'quotation'; quote jsonb:=p_contract->'quotation'; expected jsonb;
 line jsonb; charge jsonb; item jsonb; stage_schedule jsonb; rebuilt_stages jsonb;
 lines jsonb:='[]'; removed text[]:='{}'; source_ids text[]:='{}'; exclusions jsonb;
 source_exclusions jsonb:=coalesce(source_quote->'excludedOpeningIds','[]');
 agreement jsonb; schedules jsonb; opening_specs jsonb; subtotal numeric:=0; line_total numeric;
 total numeric; discount_amount numeric; source_subtotal numeric:=0; source_total numeric;
 source_version numeric; quote_version numeric; id text; candidate_ids text[];
begin
 if jsonb_typeof(p_source) is distinct from 'object' or jsonb_typeof(p_contract) is distinct from 'object'
  or jsonb_typeof(source_quote) is distinct from 'object' or jsonb_typeof(quote) is distinct from 'object'
  or jsonb_typeof(source_quote->'lines') is distinct from 'array' or jsonb_typeof(quote->'lines') is distinct from 'array'
  or jsonb_typeof(source_exclusions) is distinct from 'array'
  or source_quote->>'currency' is distinct from 'IQD'
  or jsonb_typeof(quote->'createdAt') is distinct from 'string' or quote->>'createdAt' is distinct from p_contract->>'createdAt'
  or jsonb_typeof(quote->'preparedBy') is distinct from 'string' or quote->>'preparedBy' is distinct from p_contract->>'createdBy'
  or jsonb_typeof(quote->'version') is distinct from 'number' then return false; end if;
 source_version:=case when source_quote ? 'version' then (source_quote->>'version')::numeric else 1 end;
 quote_version:=(quote->>'version')::numeric;
 if source_version is null or source_version<1 or source_version<>trunc(source_version)
  or quote_version<>source_version+1 or quote_version>9007199254740991 then return false; end if;
 if exists(select 1 from jsonb_array_elements(source_exclusions) e where jsonb_typeof(e) is distinct from 'string')
  or (select count(distinct value) from jsonb_array_elements_text(source_exclusions))<>jsonb_array_length(source_exclusions) then return false; end if;
 select coalesce(array_agg(value#>>'{opening,id}'),'{}') into candidate_ids from jsonb_array_elements(quote->'lines');
 if array_position(candidate_ids,null) is not null or cardinality(candidate_ids)<>(select count(distinct x) from unnest(candidate_ids) x) then return false; end if;
 for line in select value from jsonb_array_elements(source_quote->'lines') loop
  id:=line#>>'{opening,id}';
  if jsonb_typeof(line) is distinct from 'object' or id is null or id='' or id=any(source_ids)
   or jsonb_typeof(line->'system') is distinct from 'object' or jsonb_typeof(line->'extras') is distinct from 'array'
   or jsonb_typeof(line->'total') is distinct from 'number' then return false; end if;
  source_ids:=array_append(source_ids,id); line_total:=0;
  for charge in select line->'system' union all select line->'glass' where jsonb_typeof(line->'glass')='object'
   union all select value from jsonb_array_elements(line->'extras') loop
   if jsonb_typeof(charge->'total') is distinct from 'number' or (charge->>'total')::numeric<0
    or (charge->>'total')::numeric>9007199254740991 or (charge->>'total')::numeric<>trunc((charge->>'total')::numeric) then return false; end if;
   line_total:=line_total+(charge->>'total')::numeric;
  end loop;
  if line_total<>(line->>'total')::numeric then return false; end if;
  source_subtotal:=source_subtotal+line_total;
  if id=any(candidate_ids) then lines:=lines||jsonb_build_array(line); subtotal:=subtotal+line_total;
  elsif line#>>'{opening,opening_type}'='Skylight' and not(source_exclusions ? id) then removed:=array_append(removed,id);
  else return false; end if;
 end loop;
 if cardinality(removed)=0 or lines is distinct from quote->'lines' then return false; end if;
 if source_quote ? 'additionalItems' then
  if jsonb_typeof(source_quote->'additionalItems') is distinct from 'array' then return false; end if;
  for item in select value from jsonb_array_elements(source_quote->'additionalItems') loop
   if jsonb_typeof(item) is distinct from 'object' or (item ? 'extras' and jsonb_typeof(item->'extras') is distinct from 'array') then return false; end if;
   for charge in select item union all select value from jsonb_array_elements(coalesce(item->'extras','[]')) loop
    if jsonb_typeof(charge->'total') is distinct from 'number' or (charge->>'total')::numeric<0
     or (charge->>'total')::numeric>9007199254740991 or (charge->>'total')::numeric<>trunc((charge->>'total')::numeric) then return false; end if;
    subtotal:=subtotal+(charge->>'total')::numeric; source_subtotal:=source_subtotal+(charge->>'total')::numeric;
   end loop;
  end loop;
 end if;
 if source_subtotal>9007199254740991 or subtotal>9007199254740991 or jsonb_typeof(source_quote->'total') is distinct from 'number' then return false; end if;
 expected:=source_quote||jsonb_build_object('lines',lines,'version',quote_version,'createdAt',quote->'createdAt','preparedBy',quote->'preparedBy');
 total:=subtotal; source_total:=source_subtotal;
 if source_quote ? 'discount' then
  if source_quote->'discount' is distinct from jsonb_build_object('percent',5,'subtotal',source_subtotal,'amount',round(source_subtotal/20)) then return false; end if;
  discount_amount:=round(subtotal/20); total:=subtotal-discount_amount; source_total:=source_subtotal-round(source_subtotal/20);
  expected:=expected||jsonb_build_object('discount',jsonb_build_object('percent',5,'subtotal',subtotal,'amount',discount_amount));
 end if;
 if (source_quote->>'total')::numeric<>source_total then return false; end if;
 exclusions:=quote->'excludedOpeningIds';
 if jsonb_typeof(exclusions) is distinct from 'array' or jsonb_array_length(exclusions)<>jsonb_array_length(source_exclusions)+cardinality(removed)
  or exists(select 1 from jsonb_array_elements(exclusions) e where jsonb_typeof(e) is distinct from 'string')
  or (select count(distinct value) from jsonb_array_elements_text(exclusions))<>jsonb_array_length(exclusions)
  or exists(select 1 from jsonb_array_elements(source_exclusions) with ordinality e(value,n) where exclusions->(n::integer-1) is distinct from value)
  or exists(select 1 from jsonb_array_elements_text(exclusions) with ordinality e(value,n)
   where n>jsonb_array_length(source_exclusions) and not(value=any(removed))) then return false; end if;
 expected:=expected||jsonb_build_object('excludedOpeningIds',exclusions,'total',total);
 if expected is distinct from quote then return false; end if;
 expected:=public.clear_contract_document_signatures(p_source);
 if jsonb_typeof(expected#>'{agreement2027,fields}')='object' then
  expected:=jsonb_set(expected,'{agreement2027,fields,projectApprovalDate}','""');
 end if;
 expected:=expected||jsonb_build_object('quotation',quote);
 if p_source ? 'agreement2027' then
  agreement:=expected->'agreement2027';
  if jsonb_typeof(agreement) is distinct from 'object' or jsonb_typeof(agreement->'openingSpecifications') is distinct from 'array'
   or jsonb_typeof(agreement->'total') is distinct from 'number' or (agreement->>'total')::numeric<>source_total
   or jsonb_typeof(p_contract#>'{agreement2027,amountInWords}') is distinct from 'string'
   or length(btrim(p_contract#>>'{agreement2027,amountInWords}')) not between 1 and 2000 then return false; end if;
  select coalesce(jsonb_agg(value order by n),'[]') into opening_specs
   from jsonb_array_elements(agreement->'openingSpecifications') with ordinality e(value,n)
   where not(coalesce(value->>'openingId','')=any(removed));
  rebuilt_stages:=public.skylight_revision_payment_stages(agreement->'paymentSchedule',total);
  if rebuilt_stages is null then return false; end if;
  agreement:=agreement||jsonb_build_object('total',total,'amountInWords',p_contract#>'{agreement2027,amountInWords}',
   'openingSpecifications',opening_specs,'paymentSchedule',rebuilt_stages);
  if agreement ? 'paymentSchedules' then
   if jsonb_typeof(agreement->'paymentSchedules') is distinct from 'array' then return false; end if;
   schedules:='[]';
   for stage_schedule in select value from jsonb_array_elements(agreement->'paymentSchedules') loop
    if jsonb_typeof(stage_schedule) is distinct from 'object' then return false; end if;
    rebuilt_stages:=public.skylight_revision_payment_stages(stage_schedule->'stages',total);
    if rebuilt_stages is null then return false; end if;
    schedules:=schedules||jsonb_build_array(stage_schedule||jsonb_build_object('stages',rebuilt_stages));
   end loop;
   agreement:=agreement||jsonb_build_object('paymentSchedules',schedules);
  end if;
  expected:=expected||jsonb_build_object('agreement2027',agreement);
 end if;
 return expected-array['number','createdAt','createdBy','approvedAt'] is not distinct from p_contract-array['number','createdAt','createdBy','approvedAt']
  and not(p_contract ? 'approvedAt');
exception when others then return false;
end;
$$;

revoke all on function public.skylight_revision_payment_stages(jsonb,numeric) from public,anon,authenticated,service_role;
revoke all on function public.skylight_removal_contract_valid(jsonb,jsonb) from public,anon,authenticated,service_role;

-- Preserve both legacy validation branches and their existing permissions.
do $skylight_content_guard$
declare definition text; anchor text:=$anchor$ if p_contract is distinct from public.clear_contract_document_signatures(p_contract) then return false; end if;$anchor$;
begin
 select pg_get_functiondef('public.contract_document_content_valid(jsonb,jsonb,text)'::regprocedure) into definition;
 if cardinality(string_to_array(definition,anchor))<>2 then raise exception 'Unexpected contract document content validator.'; end if;
 if position('if p_reason=''skylight_removal'' then return public.skylight_removal_contract_valid(p_source,p_contract); end if;' in definition)>0 then return; end if;
 execute replace(definition,anchor,$guard$ if p_reason='skylight_removal' then return public.skylight_removal_contract_valid(p_source,p_contract); end if;
$guard$||anchor);
end;
$skylight_content_guard$;

do $skylight_constraints$
declare saved record; expected text;
begin
 if exists(select 1 from pg_constraint where conrelid='public.contract_document_revisions'::regclass and conname='contract_document_quotation_preserved') then
  if not exists(select 1 from pg_constraint where conrelid='public.contract_document_revisions'::regclass and conname='contract_document_agreement_preserved')
   or not exists(select 1 from pg_constraint where conrelid='public.contract_document_revisions'::regclass
    and conname='contract_document_revisions_revision_reason_check' and position('skylight_removal' in pg_get_constraintdef(oid))>0) then
   raise exception 'The Skylight document constraints are incomplete.';
  end if;
  return;
 end if;
 expected:='CHECK ((NOT ((contract -> ''quotation''::text) IS DISTINCT FROM (source_contract -> ''quotation''::text))))';
 select conname into saved from pg_constraint where conrelid='public.contract_document_revisions'::regclass and contype='c' and pg_get_constraintdef(oid)=expected;
 if not found then raise exception 'Unexpected contract quotation preservation constraint.'; end if;
 execute format('alter table public.contract_document_revisions drop constraint %I',saved.conname);
 select conname into saved from pg_constraint where conrelid='public.contract_document_revisions'::regclass and contype='c'
  and pg_get_constraintdef(oid) like 'CHECK (%' and position('agreement2027' in pg_get_constraintdef(oid))>0
  and position('source_contract' in pg_get_constraintdef(oid))>0 and position('fields' in pg_get_constraintdef(oid))>0;
 if not found then raise exception 'Unexpected contract agreement preservation constraint.'; end if;
 execute format('alter table public.contract_document_revisions drop constraint %I',saved.conname);
 alter table public.contract_document_revisions drop constraint contract_document_revisions_revision_reason_check;
 alter table public.contract_document_revisions
  add constraint contract_document_revisions_revision_reason_check check(revision_reason in ('opening_schedule','client_name_correction','skylight_removal')),
  add constraint contract_document_quotation_preserved check(revision_reason='skylight_removal' or contract->'quotation' is not distinct from source_contract->'quotation'),
  add constraint contract_document_agreement_preserved check(revision_reason='skylight_removal' or (contract->'agreement2027')-'fields' is not distinct from (source_contract->'agreement2027')-'fields');
end;
$skylight_constraints$;

create or replace function public.create_skylight_removal_revision(
 p_project uuid,p_source_revision integer,p_source_document uuid,p_removed_ids uuid[],p_contract jsonb,p_actor uuid
) returns public.contract_document_revisions language plpgsql security definer set search_path=public as $$
declare employee public.profiles; site public.projects; flow public.sales_workflows;
 latest public.contract_document_revisions; saved public.contract_document_revisions;
 source jsonb; source_signed_at timestamptz; next_number integer; replacement jsonb; created_time timestamptz;
begin
 if auth.role()='authenticated' and p_actor is distinct from auth.uid() then raise exception using errcode='42501',message='The actor does not match the authenticated user.'; end if;
 select * into employee from public.profiles where id=p_actor for share;
 if employee.id is null or employee.is_active is not true or employee.status is distinct from 'Active'
  or coalesce(public.sales_permission_role(employee.role)::text,'') not in ('Admin','Sales Director','CEO','Company Owner','Indoor Sales') then
  raise exception using errcode='42501',message='Only authorized sales employees can create a Skylight removal revision.';
 end if;
 perform public.require_indoor_project_branch(p_project,p_actor);
 select * into site from public.projects where id=p_project for update;
 if not found or site.archived_at is not null then raise exception using errcode='42501',message='Project not found.'; end if;
 select * into flow from public.sales_workflows where project_id=p_project for update;
 if not found or p_source_revision is null or flow.revision is distinct from p_source_revision then
  raise exception using errcode='40001',message='The source workflow changed. Reload before creating the revision.';
 end if;
 if flow.signed_at is null or jsonb_typeof(flow.evidence) is distinct from 'object'
  or jsonb_typeof(flow.contract) is distinct from 'object' or coalesce(btrim(flow.contract->>'number'),'')='' then
  raise exception using errcode='22023',message='A signed source contract is required.';
 end if;
 if exists(select 1 from public.contract_document_revisions where project_id=p_project and superseded_at is null and status in ('pending_approval','approved')) then
  raise exception using errcode='22023',message='Approve and sign the unfinished contract revision before creating another revision.';
 end if;
 select * into latest from public.contract_document_revisions where project_id=p_project and status='signed' and superseded_at is null
  order by document_revision desc limit 1 for update;
 if latest.id is distinct from p_source_document then
  raise exception using errcode='40001',message='The latest signed contract revision changed. Reload before continuing.';
 end if;
 source:=case when latest.id is null then flow.contract else latest.contract end;
 source_signed_at:=case when latest.id is null then flow.signed_at else latest.signed_at end;
 if p_removed_ids is null or cardinality(p_removed_ids)=0 or cardinality(p_removed_ids)>10000
  or array_ndims(p_removed_ids) is distinct from 1 or array_position(p_removed_ids,null) is not null
  or cardinality(p_removed_ids)<>(select count(distinct id) from unnest(p_removed_ids) id)
  or jsonb_typeof(source#>'{quotation,lines}') is distinct from 'array'
  or exists(select 1 from unnest(p_removed_ids) id where not exists(select 1 from jsonb_array_elements(source#>'{quotation,lines}') line
   where line#>>'{opening,id}'=id::text and line#>>'{opening,opening_type}'='Skylight')) then
  raise exception using errcode='22023',message='Choose saved Skylight openings from the latest signed contract.';
 end if;
 if jsonb_typeof(p_contract) is distinct from 'object' or p_contract->>'createdBy' is distinct from p_actor::text
  or p_contract#>>'{quotation,preparedBy}' is distinct from p_actor::text
  or jsonb_typeof(p_contract->'createdAt') is distinct from 'string'
  or p_contract#>>'{quotation,createdAt}' is distinct from p_contract->>'createdAt'
  or p_contract#>'{quotation,excludedOpeningIds}' is distinct from coalesce(source#>'{quotation,excludedOpeningIds}','[]')||to_jsonb(p_removed_ids)
  or exists(select 1 from jsonb_array_elements(p_contract#>'{quotation,lines}') line where line#>>'{opening,id}'=any(p_removed_ids::text[]))
  or not public.skylight_removal_contract_valid(source,p_contract) then
  raise exception using errcode='22023',message='The revised contract must preserve saved prices and remove only the selected Skylights.';
 end if;
 begin created_time:=(p_contract->>'createdAt')::timestamptz;
 exception when others then raise exception using errcode='22023',message='The revision creation date is invalid.'; end;
 if created_time is null or not isfinite(created_time) or created_time<now()-interval '1 day' or created_time>now()+interval '5 minutes' then
  raise exception using errcode='22023',message='Reload before creating the contract revision.';
 end if;
 select coalesce(max(document_revision),0)+1 into next_number from public.contract_document_revisions where project_id=p_project;
 replacement:=p_contract||jsonb_build_object('number',flow.contract->>'number'||'-R'||next_number);
 perform public.set_audit_actor(p_actor);
 insert into public.contract_document_revisions(project_id,document_revision,source_workflow_revision,source_contract,contract,format_version,source_signed_at,created_by,revision_reason)
 values(p_project,next_number,flow.revision,source,replacement,'billable-opening-schedule-v1',source_signed_at,p_actor,'skylight_removal') returning * into saved;
 insert into public.audit_events(actor_id,actor_role,action,entity_type,entity_id,previous_value,new_value)
 values(p_actor,employee.role,'contract_skylights_removed','project',p_project,
  jsonb_build_object('contract_number',source->>'number','total',source#>'{quotation,total}','source_document_id',p_source_document),
  jsonb_build_object('document_revision_id',saved.id,'contract_number',replacement->>'number','removed_opening_ids',to_jsonb(p_removed_ids),
   'total',replacement#>'{quotation,total}','original_signed_contract_preserved',true));
 return saved;
end;
$$;
revoke all on function public.create_skylight_removal_revision(uuid,integer,uuid,uuid[],jsonb,uuid) from public,anon,authenticated;
grant execute on function public.create_skylight_removal_revision(uuid,integer,uuid,uuid[],jsonb,uuid) to service_role;

create or replace function public.discard_skylight_removal_revision(p_id uuid,p_revision integer,p_actor uuid)
returns public.contract_document_revisions language plpgsql security definer set search_path=public as $$
declare employee public.profiles; saved public.contract_document_revisions; target uuid;
begin
 if auth.role()='authenticated' and p_actor is distinct from auth.uid() then raise exception using errcode='42501',message='The actor does not match the authenticated user.'; end if;
 select * into employee from public.profiles where id=p_actor for share;
 if employee.id is null or employee.is_active is not true or employee.status is distinct from 'Active'
  or coalesce(public.sales_permission_role(employee.role)::text,'') not in ('Admin','Sales Director','CEO','Company Owner','Indoor Sales') then
  raise exception using errcode='42501',message='Only authorized sales employees can discard a Skylight removal revision.';
 end if;
 select project_id into target from public.contract_document_revisions where id=p_id;
 if not found then raise exception using errcode='42501',message='Contract revision not found.'; end if;
 perform public.require_indoor_project_branch(target,p_actor);
 if not exists(select 1 from public.projects where id=target and archived_at is null) then
  raise exception using errcode='42501',message='Project not found.';
 end if;
 perform 1 from public.sales_workflows where project_id=target for update;
 select * into saved from public.contract_document_revisions where id=p_id for update;
 if p_revision is null or saved.revision is distinct from p_revision then
  raise exception using errcode='40001',message='The contract revision changed. Reload before discarding it.';
 end if;
 if saved.revision_reason is distinct from 'skylight_removal' or saved.status not in ('pending_approval','approved')
  or saved.superseded_at is not null or saved.signed_at is not null or saved.evidence is not null then
  raise exception using errcode='22023',message='Only an unfinished Skylight removal revision can be discarded.';
 end if;
 perform public.set_audit_actor(p_actor);
 update public.contract_document_revisions set superseded_at=now(),revision=revision+1 where id=p_id returning * into saved;
 insert into public.audit_events(actor_id,actor_role,action,entity_type,entity_id,previous_value,new_value)
 values(p_actor,employee.role,'contract_skylight_revision_discarded','project',saved.project_id,
  jsonb_build_object('document_revision_id',saved.id,'contract_number',saved.contract->>'number','status',saved.status),
  jsonb_build_object('document_revision_id',saved.id,'superseded_at',saved.superseded_at,'original_signed_contract_preserved',true));
 return saved;
end;
$$;
revoke all on function public.discard_skylight_removal_revision(uuid,integer,uuid) from public,anon,authenticated;
grant execute on function public.discard_skylight_removal_revision(uuid,integer,uuid) to service_role;

-- These legacy generators rebuild from the original workflow, so they must not
-- silently restore scope already removed by an independent amendment.
do $skylight_legacy_conflicts$
declare definition text; anchor text;
begin
 select pg_get_functiondef('public.rename_project_client(uuid,uuid,text,text)'::regprocedure) into definition;
 if position('scope_revision_source' in definition)=0 then
  anchor:=' next_document integer; created_count integer:=0; updated_projects jsonb:=''[]''; correlation uuid:=gen_random_uuid();';
  if cardinality(string_to_array(definition,anchor))<>2 then raise exception 'Unexpected client revision declarations.'; end if;
  definition:=replace(definition,anchor,anchor||$guard$
 scope_revision_source jsonb; scope_revision_signed_at timestamptz; latest_scope public.contract_document_revisions;$guard$);
  anchor:=$anchor$   before_contract:=flow.contract;
   corrected_contract:=public.contract_with_corrected_names(flow.contract,renamed_client,renamed_project,customer.client_name);$anchor$;
  if cardinality(string_to_array(definition,anchor))<>2 then raise exception 'Unexpected client revision contract source.'; end if;
  definition:=replace(definition,anchor,$guard$   scope_revision_source:=flow.contract; scope_revision_signed_at:=flow.signed_at;
   if exists(select 1 from public.contract_document_revisions where project_id=site.id and revision_reason='skylight_removal' and superseded_at is null) then
    if exists(select 1 from public.contract_document_revisions where project_id=site.id and revision_reason='skylight_removal' and superseded_at is null and status in ('pending_approval','approved')) then
     raise exception using errcode='22023',message='Approve, sign or discard the unfinished scope revision before changing client names.';
    end if;
    select * into latest_scope from public.contract_document_revisions where project_id=site.id and status='signed' and superseded_at is null
     order by document_revision desc limit 1 for update;
    if latest_scope.id is not null then scope_revision_source:=latest_scope.contract; scope_revision_signed_at:=latest_scope.signed_at; end if;
   end if;
   before_contract:=scope_revision_source;
   corrected_contract:=public.contract_with_corrected_names(scope_revision_source,renamed_client,renamed_project,customer.client_name);$guard$);
  anchor:='latest.source_contract is distinct from flow.contract';
  if cardinality(string_to_array(definition,anchor))<>2 then raise exception 'Unexpected client revision source comparison.'; end if;
  definition:=replace(definition,anchor,'latest.source_contract is distinct from scope_revision_source');
  anchor:=$anchor$values(site.id,next_document,flow.revision,flow.contract,candidate,'billable-opening-schedule-v1',flow.signed_at,p_actor,'client_name_correction')$anchor$;
  if cardinality(string_to_array(definition,anchor))<>2 then raise exception 'Unexpected client revision source insertion.'; end if;
  definition:=replace(definition,anchor,$guard$values(site.id,next_document,flow.revision,scope_revision_source,candidate,'billable-opening-schedule-v1',scope_revision_signed_at,p_actor,'client_name_correction')$guard$);
  execute definition;
 end if;
 select pg_get_functiondef('public.create_contract_document_revision(uuid,integer,uuid)'::regprocedure) into definition;
 anchor:=' perform public.require_indoor_project_branch(p_project,p_actor);';
 if cardinality(string_to_array(definition,anchor))<>2 then raise exception 'Unexpected opening schedule revision generator.'; end if;
 if position('Use the latest Skylight scope revision;' in definition)=0 then
 execute replace(definition,anchor,anchor||$guard$
 if exists(select 1 from public.contract_document_revisions where project_id=p_project and revision_reason='skylight_removal' and superseded_at is null) then
  raise exception using errcode='22023',message='Use the latest Skylight scope revision; the original scope cannot be copied over it.';
 end if;$guard$);
 end if;
end;
$skylight_legacy_conflicts$;

notify pgrst,'reload schema';
commit;
