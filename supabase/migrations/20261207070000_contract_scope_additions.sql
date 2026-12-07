begin;

-- A scope addition is an independent, immutable amendment. The executed
-- workflow, first-payment evidence and Operations progress remain untouched.
create or replace function public.contract_scope_addition_valid(p_source jsonb,p_contract jsonb)
returns boolean language plpgsql immutable set search_path=public as $$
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
$$;
revoke all on function public.contract_scope_addition_valid(jsonb,jsonb) from public,anon,authenticated,service_role;

do $scope_validator$
declare definition text; anchor text:=$anchor$ if p_contract is distinct from public.clear_contract_document_signatures(p_contract) then return false; end if;$anchor$;
begin
 select pg_get_functiondef('public.contract_document_content_valid(jsonb,jsonb,text)'::regprocedure) into definition;
 if position('if p_reason=''scope_addition'' then' in definition)=0 then
  if cardinality(string_to_array(definition,anchor))<>2 then raise exception 'Unexpected contract content validator.'; end if;
  execute replace(definition,anchor,$guard$ if p_reason='scope_addition' then return public.contract_scope_addition_valid(p_source,p_contract); end if;
$guard$||anchor);
 end if;
end;
$scope_validator$;
alter table public.contract_document_revisions drop constraint if exists contract_document_revisions_revision_reason_check;
alter table public.contract_document_revisions drop constraint if exists contract_document_quotation_preserved;
alter table public.contract_document_revisions drop constraint if exists contract_document_agreement_preserved;
alter table public.contract_document_revisions
 add constraint contract_document_revisions_revision_reason_check check(revision_reason in ('opening_schedule','client_name_correction','skylight_removal','scope_addition')),
 add constraint contract_document_quotation_preserved check(revision_reason in ('skylight_removal','scope_addition') or contract->'quotation' is not distinct from source_contract->'quotation'),
 add constraint contract_document_agreement_preserved check(revision_reason in ('skylight_removal','scope_addition') or (contract->'agreement2027')-'fields' is not distinct from (source_contract->'agreement2027')-'fields');

create or replace function public.create_contract_scope_addition(p_project uuid,p_source_revision integer,p_source_document uuid,p_contract jsonb,p_actor uuid)
returns public.contract_document_revisions language plpgsql security definer set search_path=public as $$
declare employee public.profiles; site public.projects; flow public.sales_workflows; latest public.contract_document_revisions;
 saved public.contract_document_revisions; source jsonb; signed_date timestamptz; next_number integer; replacement jsonb; created_time timestamptz;
begin
 if auth.role()='authenticated' and p_actor is distinct from auth.uid() then raise exception using errcode='42501',message='The actor does not match the authenticated user.'; end if;
 select * into employee from public.profiles where id=p_actor for share;
 if employee.id is null or employee.is_active is not true or employee.status is distinct from 'Active'
  or coalesce(public.sales_permission_role(employee.role)::text,'') not in ('Admin','Sales Director','CEO','Company Owner','Indoor Sales') then
  raise exception using errcode='42501',message='Only authorized sales employees can add contract scope.';
 end if;
 perform public.require_indoor_project_branch(p_project,p_actor);
 select * into site from public.projects where id=p_project for update;
 if not found or site.archived_at is not null or site.sales_status in ('cancelled','lost','closed') then raise exception using errcode='42501',message='Active project not found.'; end if;
 select * into flow from public.sales_workflows where project_id=p_project for update;
 if not found or p_source_revision is null or flow.revision is distinct from p_source_revision then raise exception using errcode='40001',message='The source workflow changed. Reload before creating the revision.'; end if;
 if flow.signed_at is null or jsonb_typeof(flow.evidence) is distinct from 'object' or jsonb_typeof(flow.contract) is distinct from 'object' then raise exception using errcode='22023',message='A signed source contract is required.'; end if;
 if exists(select 1 from public.contract_document_revisions where project_id=p_project and superseded_at is null and status in ('pending_approval','approved')) then raise exception using errcode='22023',message='Complete the existing contract revision before creating another.'; end if;
 select * into latest from public.contract_document_revisions where project_id=p_project and status='signed' and superseded_at is null order by document_revision desc limit 1 for update;
 if latest.id is distinct from p_source_document then raise exception using errcode='40001',message='The latest signed contract revision changed. Reload before continuing.'; end if;
 source:=case when latest.id is null then flow.contract else latest.contract end;
 signed_date:=case when latest.id is null then flow.signed_at else latest.signed_at end;
 if p_contract->>'createdBy' is distinct from p_actor::text or not public.contract_scope_addition_valid(source,p_contract) then raise exception using errcode='22023',message='Add priced scope while preserving the signed contract.'; end if;
 created_time:=(p_contract->>'createdAt')::timestamptz;
 if created_time is null or not isfinite(created_time) or created_time<now()-interval '1 day' or created_time>now()+interval '5 minutes' then raise exception using errcode='22023',message='Reload before creating the contract revision.'; end if;
 if exists(select 1 from jsonb_array_elements(p_contract#>'{quotation,lines}') line join public.openings o on o.id=(line#>>'{opening,id}')::uuid where o.project_id<>p_project) then raise exception using errcode='42501',message='Each opening must belong to this project.'; end if;
 select coalesce(max(document_revision),0)+1 into next_number from public.contract_document_revisions where project_id=p_project;
 replacement:=p_contract||jsonb_build_object('number',flow.contract->>'number'||'-R'||next_number);
 perform public.set_audit_actor(p_actor);
 insert into public.contract_document_revisions(project_id,document_revision,source_workflow_revision,source_contract,contract,format_version,source_signed_at,created_by,revision_reason)
 values(p_project,next_number,flow.revision,source,replacement,'billable-opening-schedule-v1',signed_date,p_actor,'scope_addition') returning * into saved;
 insert into public.audit_events(actor_id,actor_role,action,entity_type,entity_id,previous_value,new_value)
 values(p_actor,employee.role,'contract_scope_added','project',p_project,jsonb_build_object('contract_number',source->>'number','total',source#>'{quotation,total}'),jsonb_build_object('document_revision_id',saved.id,'contract_number',replacement->>'number','total',replacement#>'{quotation,total}','extra_amount',(replacement#>>'{quotation,total}')::numeric-(source#>>'{quotation,total}')::numeric,'original_signed_contract_preserved',true));
 return saved;
end;
$$;
revoke all on function public.create_contract_scope_addition(uuid,integer,uuid,jsonb,uuid) from public,anon,authenticated;
grant execute on function public.create_contract_scope_addition(uuid,integer,uuid,jsonb,uuid) to service_role;

-- Reuse the audited discard lifecycle with the identical actor/branch locks.
do $scope_discard$
declare definition text;
begin
 select pg_get_functiondef('public.discard_skylight_removal_revision(uuid,integer,uuid)'::regprocedure) into definition;
 definition:=replace(replace(replace(replace(definition,'discard_skylight_removal_revision','discard_contract_scope_addition'),'''skylight_removal''','''scope_addition'''),'Skylight removal','scope addition'),'contract_skylight_revision_discarded','contract_scope_addition_discarded');
 execute definition;
end;
$scope_discard$;
revoke all on function public.discard_contract_scope_addition(uuid,integer,uuid) from public,anon,authenticated;
grant execute on function public.discard_contract_scope_addition(uuid,integer,uuid) to service_role;

-- All new sales revision signatures are captured on the iPad.
do $scope_signing$
declare definition text;
begin
 select pg_get_functiondef('public.sign_contract_document_revision(uuid,integer,jsonb,uuid)'::regprocedure) into definition;
 definition:=replace(definition,'method not in (''digital'',''hard_copy'')','method<>''digital''');
 execute definition;
end;
$scope_signing$;

-- Names and legacy opening copies must compose with the latest signed scope.
do $scope_composition$
declare definition text; routine text;
begin
 foreach routine in array array['public.rename_project_client(uuid,uuid,text,text)','public.create_contract_document_revision(uuid,integer,uuid)'] loop
  select pg_get_functiondef(routine::regprocedure) into definition;
  definition:=replace(definition,'revision_reason=''skylight_removal'' and superseded_at is null','revision_reason in (''skylight_removal'',''scope_addition'') and superseded_at is null');
  execute definition;
 end loop;
end;
$scope_composition$;

notify pgrst,'reload schema';
commit;
