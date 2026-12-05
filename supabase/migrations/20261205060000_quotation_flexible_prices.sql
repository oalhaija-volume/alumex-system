begin;

-- Shared price editors may change the rate of every existing charge. Product
-- identities, units, quantities, measurements, options and charge order remain
-- part of the immutable saved specification.
create or replace function public.quotation_price_access_shape(snapshot jsonb)
returns jsonb language plpgsql immutable set search_path=public as $$
declare
  shape jsonb;
  entries jsonb;
  entry jsonb;
  normalized jsonb;
  extras jsonb;
  extra jsonb;
  price_fields text[]:=array['rate','total','rateSource'];
begin
  if jsonb_typeof(snapshot) is distinct from 'object'
    or jsonb_typeof(snapshot->'lines') is distinct from 'array'
    or (snapshot ? 'additionalItems' and jsonb_typeof(snapshot->'additionalItems') is distinct from 'array') then
    raise exception using errcode='22023',message='Invalid shared quotation document.';
  end if;
  shape:=snapshot-array['total','createdAt','preparedBy','version','discount'];
  entries:='[]'::jsonb;
  for entry in select value from jsonb_array_elements(snapshot->'lines') loop
    if jsonb_typeof(entry) is distinct from 'object'
      or jsonb_typeof(entry->'system') is distinct from 'object' then
      raise exception using errcode='22023',message='Invalid shared quotation document.';
    end if;
    normalized:=(entry-'total')||jsonb_build_object(
      'system',(entry->'system')-array['rate','total','rateSource','pricePending']);
    if entry ? 'glass' then
      if jsonb_typeof(entry->'glass') not in ('object','null') then
        raise exception using errcode='22023',message='Invalid shared quotation document.';
      end if;
      normalized:=jsonb_set(normalized,'{glass}',case
        when jsonb_typeof(entry->'glass')='object' then (entry->'glass')-price_fields
        else entry->'glass' end);
    end if;
    if entry ? 'extras' then
      if jsonb_typeof(entry->'extras') is distinct from 'array' then
        raise exception using errcode='22023',message='Invalid shared quotation document.';
      end if;
      extras:='[]'::jsonb;
      for extra in select value from jsonb_array_elements(entry->'extras') loop
        if jsonb_typeof(extra) is distinct from 'object' then
          raise exception using errcode='22023',message='Invalid shared quotation document.';
        end if;
        extras:=extras||jsonb_build_array(extra-price_fields);
      end loop;
      normalized:=jsonb_set(normalized,'{extras}',extras);
    end if;
    entries:=entries||jsonb_build_array(normalized);
  end loop;
  shape:=jsonb_set(shape,'{lines}',entries);
  if snapshot ? 'additionalItems' then
    entries:='[]'::jsonb;
    for entry in select value from jsonb_array_elements(snapshot->'additionalItems') loop
      if jsonb_typeof(entry) is distinct from 'object' then
        raise exception using errcode='22023',message='Invalid shared quotation document.';
      end if;
      normalized:=entry-price_fields;
      if entry ? 'extras' then
        if jsonb_typeof(entry->'extras') is distinct from 'array' then
          raise exception using errcode='22023',message='Invalid shared quotation document.';
        end if;
        extras:='[]'::jsonb;
        for extra in select value from jsonb_array_elements(entry->'extras') loop
          if jsonb_typeof(extra) is distinct from 'object' then
            raise exception using errcode='22023',message='Invalid shared quotation document.';
          end if;
          extras:=extras||jsonb_build_array(extra-price_fields);
        end loop;
        normalized:=jsonb_set(normalized,'{extras}',extras);
      end if;
      entries:=entries||jsonb_build_array(normalized);
    end loop;
    shape:=jsonb_set(shape,'{additionalItems}',entries);
  end if;
  return shape;
end;
$$;
revoke all on function public.quotation_price_access_shape(jsonb) from public,anon,authenticated;
grant execute on function public.quotation_price_access_shape(jsonb) to service_role;

-- A deterministic location pairs each candidate charge with its saved charge.
-- Nested extras are separate charges: editing one must not turn an unchanged
-- historical parent rate into a new quotation-specific override.
create or replace function public.quotation_price_access_charges(snapshot jsonb)
returns table(charge_path text[],charge jsonb)
language sql immutable set search_path=public as $$
  select array['lines',(line.ordinal-1)::text,'system'],line.entry->'system'
    from jsonb_array_elements(snapshot->'lines') with ordinality line(entry,ordinal)
  union all
  select array['lines',(line.ordinal-1)::text,'glass'],line.entry->'glass'
    from jsonb_array_elements(snapshot->'lines') with ordinality line(entry,ordinal)
    where jsonb_typeof(line.entry->'glass')='object'
  union all
  select array['lines',(line.ordinal-1)::text,'extras',(extra.ordinal-1)::text],extra.entry
    from jsonb_array_elements(snapshot->'lines') with ordinality line(entry,ordinal)
    cross join lateral jsonb_array_elements(coalesce(line.entry->'extras','[]'::jsonb)) with ordinality extra(entry,ordinal)
  union all
  select array['additionalItems',(item.ordinal-1)::text],item.entry-'extras'
    from jsonb_array_elements(coalesce(snapshot->'additionalItems','[]'::jsonb)) with ordinality item(entry,ordinal)
  union all
  select array['additionalItems',(item.ordinal-1)::text,'extras',(extra.ordinal-1)::text],extra.entry
    from jsonb_array_elements(coalesce(snapshot->'additionalItems','[]'::jsonb)) with ordinality item(entry,ordinal)
    cross join lateral jsonb_array_elements(coalesce(item.entry->'extras','[]'::jsonb)) with ordinality extra(entry,ordinal)
$$;
revoke all on function public.quotation_price_access_charges(jsonb) from public,anon,authenticated;
grant execute on function public.quotation_price_access_charges(jsonb) to service_role;

-- Change only charge enumeration and the whole-currency rounding comparison.
-- All installed actor, activity, branch, explicit-grant, revision, closed-project
-- and signed-contract checks remain byte-for-byte in the installed function.
do $flexible_shared_prices$
declare
  definition text;
  previous_loop text:=$previous$  for charge,previous_charge in
    select candidate.entry->'system',previous.entry->'system'
      from jsonb_array_elements(p_payload->'lines') with ordinality candidate(entry,ordinal)
      join jsonb_array_elements(flow.quotation->'lines') with ordinality previous(entry,ordinal) using(ordinal)
    union all
    select candidate.entry,previous.entry
      from jsonb_array_elements(coalesce(p_payload->'additionalItems','[]'::jsonb)) with ordinality candidate(entry,ordinal)
      join jsonb_array_elements(coalesce(flow.quotation->'additionalItems','[]'::jsonb)) with ordinality previous(entry,ordinal) using(ordinal)
  loop$previous$;
  replacement_loop text:=$replacement$  for charge,previous_charge in
    select candidate.charge,previous.charge
      from public.quotation_price_access_charges(p_payload) candidate
      join public.quotation_price_access_charges(flow.quotation) previous using(charge_path)
  loop$replacement$;
  previous_rounding text:=$previous$charge_total is distinct from round((charge->>'rate')::numeric*(charge->>'quantity')::numeric)$previous$;
  replacement_rounding text:=$replacement$charge_total is distinct from greatest(1,round((charge->>'rate')::numeric*(charge->>'quantity')::numeric))$replacement$;
begin
  select pg_get_functiondef('public.require_quotation_action_access(uuid,uuid,text,jsonb)'::regprocedure) into definition;
  if position(replacement_loop in definition)>0 and position(replacement_rounding in definition)>0 then
    if cardinality(string_to_array(definition,replacement_loop))<>2
      or cardinality(string_to_array(definition,replacement_rounding))<>2 then
      raise exception 'Unexpected partial flexible quotation prices migration.';
    end if;
    return;
  end if;
  if cardinality(string_to_array(definition,previous_loop))<>2
    or cardinality(string_to_array(definition,previous_rounding))<>2
    or position('public.quotation_price_access_shape(p_payload)' in definition)=0
    or position('perform public.require_indoor_project_branch(p_project,p_actor);' in definition)=0
    or position('public.employee_has_quotation_price_access(p_project,p_actor)' in definition)=0
    or position('Signed contracts cannot be changed.' in definition)=0
    or position('if charge->''pricePending''=''true''::jsonb then continue; end if;' in definition)=0
    or position('perform public.quotation_has_pending_skylights(p_payload);' in definition)=0 then
    raise exception 'Unexpected shared quotation access; flexible prices were not applied.';
  end if;
  definition:=replace(definition,previous_loop,replacement_loop);
  execute replace(definition,previous_rounding,replacement_rounding);
end;
$flexible_shared_prices$;

create or replace function public.quotation_flexible_prices_ready()
returns boolean language sql stable security definer set search_path=public as $$
  select exists(select 1 from pg_proc
    where oid='public.require_quotation_action_access(uuid,uuid,text,jsonb)'::regprocedure
      and prosecdef and proconfig @> array['search_path=public']::text[]
      and position('public.quotation_price_access_charges(p_payload)' in prosrc)>0
      and position('charge_total is distinct from greatest(1,round(' in prosrc)>0)
    and exists(select 1 from pg_proc
      where oid='public.quotation_price_access_shape(jsonb)'::regprocedure
        and provolatile='i' and proconfig @> array['search_path=public']::text[]
        and position('''glass''' in prosrc)>0
        and position('extras:=extras||jsonb_build_array(extra-price_fields)' in prosrc)>0)
$$;
revoke all on function public.quotation_flexible_prices_ready() from public,anon,authenticated;
grant execute on function public.quotation_flexible_prices_ready() to service_role;

notify pgrst,'reload schema';
commit;
