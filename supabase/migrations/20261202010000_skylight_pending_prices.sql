begin;

-- A TBD price is an explicit Skylight state. Zero is never a free item price.
-- This validator also covers mixed quotations and shared price-only edits.
create or replace function public.quotation_has_pending_skylights(snapshot jsonb)
returns boolean language plpgsql immutable set search_path=public as $$
declare line jsonb; charge jsonb; quantity numeric; pending boolean:=false;
begin
  if jsonb_typeof(snapshot) is distinct from 'object'
    or jsonb_typeof(snapshot->'lines') is distinct from 'array'
    or (snapshot ? 'additionalItems' and jsonb_typeof(snapshot->'additionalItems') is distinct from 'array') then
    raise exception using errcode='22023',message='Invalid quotation document.';
  end if;
  for line in select value from jsonb_array_elements(snapshot->'lines') loop
    charge:=line->'system';
    if charge ? 'pricePending' then
      if charge->'pricePending' is distinct from 'true'::jsonb
        or line#>>'{opening,opening_type}' is distinct from 'Skylight'
        or coalesce(line#>>'{opening,id}','')=''
        or charge->>'id' is distinct from ('skylight:'||(line#>>'{opening,id}'))
        or charge->>'name' is distinct from 'Skylight'
        or charge->>'unit' is distinct from 'item'
        or charge->>'rateSource' is distinct from 'quotation'
        or charge->'rate' is distinct from '0'::jsonb
        or charge->'total' is distinct from '0'::jsonb
        or line->'total' is distinct from '0'::jsonb
        or charge ? 'motorFor' or line ? 'systemModel' or line ? 'curtainWallGlassType'
        or line->'glass' is distinct from 'null'::jsonb or line->'extras' is distinct from '[]'::jsonb
        or jsonb_typeof(charge->'quantity') is distinct from 'number'
        or (line->'opening' ? 'quantity' and jsonb_typeof(line#>'{opening,quantity}') is distinct from 'number') then
        raise exception using errcode='22023',message='Invalid pending Skylight price.';
      end if;
      quantity:=(charge->>'quantity')::numeric;
      if quantity<1 or quantity>10000 or quantity<>trunc(quantity)
        or quantity is distinct from coalesce((line#>>'{opening,quantity}')::numeric,1) then
        raise exception using errcode='22023',message='Invalid pending Skylight price.';
      end if;
      pending:=true;
    end if;
    if (line->'glass') ? 'pricePending'
      or exists(select 1 from jsonb_array_elements(coalesce(line->'extras','[]'::jsonb)) item where item ? 'pricePending') then
      raise exception using errcode='22023',message='Only Skylight prices can be TBD.';
    end if;
  end loop;
  for charge in select value from jsonb_array_elements(coalesce(snapshot->'additionalItems','[]'::jsonb)) loop
    if charge ? 'pricePending'
      or exists(select 1 from jsonb_array_elements(coalesce(charge->'extras','[]'::jsonb)) item where item ? 'pricePending') then
      raise exception using errcode='22023',message='Only Skylight prices can be TBD.';
    end if;
  end loop;
  if pending and snapshot->'total'='0'::jsonb and (
    jsonb_array_length(coalesce(snapshot->'additionalItems','[]'::jsonb))>0
    or exists(select 1 from jsonb_array_elements(snapshot->'lines') item
      where item#>'{system,pricePending}' is distinct from 'true'::jsonb)
  ) then
    raise exception using errcode='22023',message='A zero quotation total requires only TBD Skylights.';
  end if;
  return pending;
end;
$$;
revoke all on function public.quotation_has_pending_skylights(jsonb) from public,anon,authenticated;
grant execute on function public.quotation_has_pending_skylights(jsonb) to service_role;

-- Preserve the installed branch, measurement, revision and contract guards.
do $pending_workflow$
declare
  definition text;
  previous_check text:=$previous$or coalesce((p_payload->>'total')::numeric,0) <= 0 then raise exception 'Incomplete quotation'; end if;$previous$;
  replacement text:=$replacement$or jsonb_typeof(p_payload->'total') is distinct from 'number'
    or (p_payload->>'total')::numeric < 0
    or ((p_payload->>'total')::numeric = 0 and not public.quotation_has_pending_skylights(p_payload)) then raise exception 'Incomplete quotation'; end if;
  perform public.quotation_has_pending_skylights(p_payload);$replacement$;
  contract_anchor text:=$contract$elsif p_action='contract' then
  if f.stage <> 'approved' or f.stage is null then raise exception 'Client approval is required'; end if;$contract$;
  contract_guard text:=$guard$elsif p_action='contract' then
  if f.stage <> 'approved' or f.stage is null then raise exception 'Client approval is required'; end if;
  if public.quotation_has_pending_skylights(f.quotation) then raise exception 'Enter all skylight prices before generating a contract.'; end if;$guard$;
  -- A first Skylight-only quotation uses the same ready-project exception as
  -- standalone products. All later opening measurement checks still apply.
  readiness_anchor text:=$anchor$and jsonb_array_length(coalesce(p_payload->'additionalItems','[]'::jsonb))>0) then raise exception 'Complete measurements first.'; end if;$anchor$;
  readiness_guard text:=$guard$and (jsonb_array_length(coalesce(p_payload->'additionalItems','[]'::jsonb))>0
    or case when jsonb_typeof(p_payload->'lines')='array' then
      jsonb_array_length(p_payload->'lines')>0
      and not exists(select 1 from jsonb_array_elements(p_payload->'lines') skylight_line
        where skylight_line#>>'{opening,opening_type}' is distinct from 'Skylight')
      else false end)) then raise exception 'Complete measurements first.'; end if;$guard$;
begin
  select pg_get_functiondef('public.advance_sales_flow(uuid,text,integer,jsonb,uuid)'::regprocedure) into definition;
  if position(replacement in definition)>0 and position(contract_guard in definition)>0
    and position(readiness_guard in definition)>0 then
    if cardinality(string_to_array(definition,replacement))<>2
      or cardinality(string_to_array(definition,contract_guard))<>2
      or cardinality(string_to_array(definition,readiness_guard))<>2 then
      raise exception 'Unexpected partial pending Skylight prices migration.';
    end if;
    return;
  end if;
  if cardinality(string_to_array(definition,previous_check))<>2
    or cardinality(string_to_array(definition,contract_anchor))<>2
    or cardinality(string_to_array(definition,readiness_anchor))<>2
    or position('''Curtain Wall'',''Skylight'')' in definition)=0
    or position('perform public.require_quotation_action_access(p_project,p_actor,p_action,p_payload);' in definition)=0
    or position('This project changed. Reload before continuing.' in definition)=0
    or position('Signed contracts cannot be changed.' in definition)=0
    or position('insert into quotation_revisions' in definition)=0 then
    raise exception 'Unexpected sales workflow definition; pending Skylight prices were not applied.';
  end if;
  definition:=replace(definition,previous_check,replacement);
  definition:=replace(definition,contract_anchor,contract_guard);
  execute replace(definition,readiness_anchor,readiness_guard);
end;
$pending_workflow$;

-- A shared editor may change only the saved price and its pending state.
do $pending_shared_shape$
declare
  definition text;
  previous_shape text:=$previous$'system',(entry->'system')-array['rate','total','rateSource']$previous$;
  replacement text:=$replacement$'system',(entry->'system')-array['rate','total','rateSource','pricePending']$replacement$;
begin
  select pg_get_functiondef('public.quotation_price_access_shape(jsonb)'::regprocedure) into definition;
  if position(replacement in definition)>0 then return; end if;
  if cardinality(string_to_array(definition,previous_shape))<>2 then
    raise exception 'Unexpected shared quotation shape; pending Skylight prices were not applied.';
  end if;
  execute replace(definition,previous_shape,replacement);
end;
$pending_shared_shape$;

do $pending_shared_prices$
declare
  definition text;
  price_anchor text:=$anchor$if charge is not distinct from previous_charge then continue; end if;$anchor$;
  pending_price text:=$pending$if charge is not distinct from previous_charge then continue; end if;
    if charge->'pricePending'='true'::jsonb then continue; end if;$pending$;
  total_anchor text:=$total$or expected_total<=0 or expected_total>9007199254740991$total$;
  pending_total text:=$pending$or expected_total<0 or expected_total>9007199254740991
    or (expected_total=0 and not public.quotation_has_pending_skylights(p_payload))$pending$;
  validation_anchor text:=$anchor$-- Newly edited prices use whole IQD and their correctly rounded totals.$anchor$;
  validation text:=$validation$perform public.quotation_has_pending_skylights(p_payload);
  -- Newly edited prices use whole IQD and their correctly rounded totals.$validation$;
begin
  select pg_get_functiondef('public.require_quotation_action_access(uuid,uuid,text,jsonb)'::regprocedure) into definition;
  if position(pending_price in definition)>0 and position(pending_total in definition)>0 and position(validation in definition)>0 then return; end if;
  if cardinality(string_to_array(definition,price_anchor))<>2
    or cardinality(string_to_array(definition,total_anchor))<>2
    or cardinality(string_to_array(definition,validation_anchor))<>2
    or position('public.quotation_price_access_shape(p_payload)' in definition)=0
    or position('perform public.require_indoor_project_branch(p_project,p_actor);' in definition)=0 then
    raise exception 'Unexpected shared quotation access; pending Skylight prices were not applied.';
  end if;
  definition:=replace(definition,price_anchor,pending_price);
  definition:=replace(definition,total_anchor,pending_total);
  execute replace(definition,validation_anchor,validation);
end;
$pending_shared_prices$;

notify pgrst,'reload schema';
commit;
