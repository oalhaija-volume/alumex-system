begin;

-- Allow existing canonical TBD services in new contracts without changing payment, approval or access policy.
do $tbd_quantity_baseline$
declare item record; installed text;
begin
 for item in select * from (values
  ('public.advance_sales_flow(uuid,text,integer,jsonb,uuid)','05903e154bd849ee1555fbe5728d2f03','13649b86260ecb274c67819d0056ed2c'),
  ('public.hybered_payment_schedules(jsonb)','27dd27b1bdb11d9e038e13003911d674','e1c9ed2731a5bc7b6f215fa49a55c27a'),
  ('public.require_quotation_action_access(uuid,uuid,text,jsonb)','c06fd9c30e384f298332d8cf1c8191b4','495d5888e645712864b4c6c275c677d7')
 ) reviewed(signature,previous_md5,next_md5) loop
  select md5(p.prosrc) into installed from pg_proc p where p.oid=to_regprocedure(item.signature);
  if installed is null or installed not in(item.previous_md5,item.next_md5) then
   raise exception 'The installed routine differs from the reviewed TBD quantity baseline: %',item.signature;
  end if;
 end loop;
 select md5(p.prosrc) into installed from pg_proc p where p.oid=to_regprocedure('public.quotation_has_pending_quantities(jsonb)');
 if installed is not null and installed<>'c50dc2f6d2bb8ba5ae35287f758d4e6e' then
  raise exception 'An unreviewed pending-quantity helper already exists.';
 end if;
end;
$tbd_quantity_baseline$;

-- tbd-quantity-definition: public.quotation_has_pending_quantities(jsonb) c50dc2f6d2bb8ba5ae35287f758d4e6e
CREATE OR REPLACE FUNCTION public.quotation_has_pending_quantities(p_quote jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path = public
AS $$
declare items jsonb; item jsonb; item_id text; seen text[]:='{}';
begin
 if jsonb_typeof(p_quote) is distinct from 'object'
  or (p_quote ? 'additionalItems' and jsonb_typeof(p_quote->'additionalItems') is distinct from 'array') then
  raise exception using errcode='22023',message='Invalid quotation item with a pending quantity.';
 end if;
 if not p_quote ? 'pendingQuantityItems' then return false; end if;
 items:=p_quote->'pendingQuantityItems';
 if jsonb_typeof(items) is distinct from 'array' then
  raise exception using errcode='22023',message='Invalid quotation item with a pending quantity.';
 end if;
 if jsonb_array_length(items)>100 then
  raise exception using errcode='22023',message='Invalid quotation item with a pending quantity.';
 end if;
 for item in select value from jsonb_array_elements(items) loop
  if jsonb_typeof(item) is distinct from 'object' then
   raise exception using errcode='22023',message='Invalid quotation item with a pending quantity.';
  end if;
  if (select count(*) from jsonb_object_keys(item))<>7
   or not item ?& array['id','name','unit','rate','quantity','total','quantityPending']
   or jsonb_typeof(item->'id') is distinct from 'string'
   or item->>'id' !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
   or jsonb_typeof(item->'name') is distinct from 'string'
   or length(regexp_replace(item->>'name','^[[:space:]]+|[[:space:]]+$','','g')) not between 1 and 100
   or item->>'unit' is distinct from 'sqm'
   or jsonb_typeof(item->'rate') is distinct from 'number'
   or item->'quantity' is distinct from 'null'::jsonb
   or item->'total' is distinct from 'null'::jsonb
   or item->'quantityPending' is distinct from 'true'::jsonb then
   raise exception using errcode='22023',message='Invalid quotation item with a pending quantity.';
  end if;
  if (item->>'rate')::numeric<=0 or (item->>'rate')::numeric>10000000000
   or (item->>'rate')::numeric<>trunc((item->>'rate')::numeric) then
   raise exception using errcode='22023',message='Invalid quotation item with a pending quantity.';
  end if;
  item_id:=lower(item->>'id');
  if item_id=any(seen) or exists(select 1 from jsonb_array_elements(coalesce(p_quote->'additionalItems','[]'::jsonb)) known
    where lower(known->>'id')=item_id) then
   raise exception using errcode='22023',message='Choose each pending-quantity service only once.';
  end if;
  seen:=array_append(seen,item_id);
 end loop;
 -- A pending service must never make an ordinary zero-priced charge eligible.
 if jsonb_array_length(items)>0 and p_quote->'total'='0'::jsonb then
  if jsonb_typeof(p_quote->'lines') is distinct from 'array'
   or jsonb_array_length(coalesce(p_quote->'additionalItems','[]'::jsonb))>0 then
   raise exception using errcode='22023',message='A zero quotation total requires only TBD items.';
  end if;
  if exists(select 1 from jsonb_array_elements(p_quote->'lines') line
    where line#>'{system,pricePending}' is distinct from 'true'::jsonb) then
   raise exception using errcode='22023',message='A zero quotation total requires only TBD items.';
  end if;
  perform public.quotation_has_pending_skylights(p_quote);
 end if;
 return jsonb_array_length(items)>0;
end;
$$;
-- end-tbd-quantity-definition

-- tbd-quantity-patch: public.advance_sales_flow(uuid,text,integer,jsonb,uuid) 05903e154bd849ee1555fbe5728d2f03 13649b86260ecb274c67819d0056ed2c
do $tbd_quantity_patch_advance_sales_flow$
declare definition text; installed text; patch jsonb;
 patches jsonb := $tbd_quantity_patches$[
  {
    "before": " if p_action='save' then\n",
    "after": " if p_action='save' then\n  -- Pending service quantities are preserved as null metadata, never billable zeros.\n  perform public.quotation_has_pending_quantities(p_payload);\n"
  },
  {
    "before": "(jsonb_array_length(coalesce(p_payload->'additionalItems','[]'::jsonb))>0\n",
    "after": "(jsonb_array_length(coalesce(p_payload->'additionalItems','[]'::jsonb))>0\n    or public.quotation_has_pending_quantities(p_payload)\n"
  },
  {
    "before": "coalesce(jsonb_array_length(p_payload->'additionalItems'),0)) < 1",
    "after": "coalesce(jsonb_array_length(p_payload->'additionalItems'),0) + coalesce(jsonb_array_length(p_payload->'pendingQuantityItems'),0)) < 1"
  },
  {
    "before": "((p_payload->>'total')::numeric = 0 and not public.quotation_has_pending_skylights(p_payload))",
    "after": "((p_payload->>'total')::numeric = 0 and not public.quotation_has_pending_skylights(p_payload)\n      and not public.quotation_has_pending_quantities(p_payload))"
  },
  {
    "before": "  perform public.quotation_has_pending_skylights(f.quotation);\n",
    "after": "  perform public.quotation_has_pending_skylights(f.quotation);\n  perform public.quotation_has_pending_quantities(f.quotation);\n"
  }
]$tbd_quantity_patches$::jsonb;
begin
 select pg_get_functiondef(p.oid),md5(p.prosrc) into definition,installed from pg_proc p where p.oid=to_regprocedure('public.advance_sales_flow(uuid,text,integer,jsonb,uuid)');
 if installed='13649b86260ecb274c67819d0056ed2c' then return; end if;
 if installed is distinct from '05903e154bd849ee1555fbe5728d2f03' then raise exception 'Unexpected TBD quantity function baseline.'; end if;
 for patch in select value from jsonb_array_elements(patches) loop
  if cardinality(string_to_array(definition,patch->>'before'))<>2 then raise exception 'Unexpected TBD quantity patch anchor.'; end if;
  definition:=replace(definition,patch->>'before',patch->>'after');
 end loop;
 execute definition;
end;
$tbd_quantity_patch_advance_sales_flow$;
-- end-tbd-quantity-patch

-- tbd-quantity-patch: public.hybered_payment_schedules(jsonb) 27dd27b1bdb11d9e038e13003911d674 e1c9ed2731a5bc7b6f215fa49a55c27a
do $tbd_quantity_patch_hybered_payment_schedules$
declare definition text; installed text; patch jsonb;
 patches jsonb := $tbd_quantity_patches$[
  {
    "before": "  or (p_quote ? 'pendingQuantityItems' and (jsonb_typeof(p_quote->'pendingQuantityItems') is distinct from 'array'\n    or jsonb_array_length(p_quote->'pendingQuantityItems')<>0))\n",
    "after": ""
  },
  {
    "before": " total:=(p_quote->>'total')::numeric;",
    "after": " -- Unknown quantities contribute no amount to the canonical known-subtotal schedules.\n perform public.quotation_has_pending_quantities(p_quote);\n total:=(p_quote->>'total')::numeric;"
  }
]$tbd_quantity_patches$::jsonb;
begin
 select pg_get_functiondef(p.oid),md5(p.prosrc) into definition,installed from pg_proc p where p.oid=to_regprocedure('public.hybered_payment_schedules(jsonb)');
 if installed='e1c9ed2731a5bc7b6f215fa49a55c27a' then return; end if;
 if installed is distinct from '27dd27b1bdb11d9e038e13003911d674' then raise exception 'Unexpected TBD quantity function baseline.'; end if;
 for patch in select value from jsonb_array_elements(patches) loop
  if cardinality(string_to_array(definition,patch->>'before'))<>2 then raise exception 'Unexpected TBD quantity patch anchor.'; end if;
  definition:=replace(definition,patch->>'before',patch->>'after');
 end loop;
 execute definition;
end;
$tbd_quantity_patch_hybered_payment_schedules$;
-- end-tbd-quantity-patch

-- tbd-quantity-patch: public.require_quotation_action_access(uuid,uuid,text,jsonb) c06fd9c30e384f298332d8cf1c8191b4 495d5888e645712864b4c6c275c677d7
do $tbd_quantity_patch_require_quotation_action_access$
declare definition text; installed text; patch jsonb;
 patches jsonb := $tbd_quantity_patches$[
  {
    "before": "  perform public.quotation_has_pending_skylights(p_payload);",
    "after": "  perform public.quotation_has_pending_skylights(p_payload);\n  perform public.quotation_has_pending_quantities(p_payload);"
  },
  {
    "before": "(expected_total=0 and not public.quotation_has_pending_skylights(p_payload))",
    "after": "(expected_total=0 and not public.quotation_has_pending_skylights(p_payload)\n      and not public.quotation_has_pending_quantities(p_payload))"
  }
]$tbd_quantity_patches$::jsonb;
begin
 select pg_get_functiondef(p.oid),md5(p.prosrc) into definition,installed from pg_proc p where p.oid=to_regprocedure('public.require_quotation_action_access(uuid,uuid,text,jsonb)');
 if installed='495d5888e645712864b4c6c275c677d7' then return; end if;
 if installed is distinct from 'c06fd9c30e384f298332d8cf1c8191b4' then raise exception 'Unexpected TBD quantity function baseline.'; end if;
 for patch in select value from jsonb_array_elements(patches) loop
  if cardinality(string_to_array(definition,patch->>'before'))<>2 then raise exception 'Unexpected TBD quantity patch anchor.'; end if;
  definition:=replace(definition,patch->>'before',patch->>'after');
 end loop;
 execute definition;
end;
$tbd_quantity_patch_require_quotation_action_access$;
-- end-tbd-quantity-patch

REVOKE ALL ON FUNCTION public.quotation_has_pending_quantities(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quotation_has_pending_quantities(jsonb) TO service_role;

commit;
