begin;

-- Hybered combines residential payments on non-curtain work with commercial
-- payments on curtain-wall work. Existing contract rows and legacy policies stay intact.
do $hybered_baseline$
declare item record; installed text;
begin
 for item in select * from (values
  ('public.update_agreement_contract(uuid,integer,jsonb,jsonb,text,uuid)','e0080b0e1697e372817ac66a81053f1a','3395e5485c1ba3a6addce9defc5c67c3'),
  ('public.advance_sales_flow(uuid,text,integer,jsonb,uuid)','0c2e4f5ebb29af50a5fc333865c32a0b','b323f6371fb6f96fefab22a7f8a242f3'),
  ('public.skylight_removal_contract_valid(jsonb,jsonb)','d778b3822806e4d45e08398a196ab85c','febd4925d9f617b86d4f323ebdfb1a8e'),
  ('public.contract_scope_addition_valid(jsonb,jsonb)','020d911e2eda4b91fa47b2b8988a4ff0','83171915e9cfe02d14717ee9d260c8c0')
 ) reviewed(signature,previous_md5,next_md5) loop
  select md5(p.prosrc) into installed from pg_proc p where p.oid=to_regprocedure(item.signature);
  if installed is null or installed not in(item.previous_md5,item.next_md5) then
   raise exception 'The installed contract routine differs from the reviewed Hybered baseline: %',item.signature;
  end if;
 end loop;
 for item in select * from (values
  ('public.hybered_payment_stages(numeric,text)','5dfd1a61ec4bcabca4ca7729fbd64cee'),
  ('public.hybered_payment_schedules(jsonb)','27dd27b1bdb11d9e038e13003911d674'),
  ('public.hybered_agreement_valid(jsonb,jsonb)','0aa707505c4eb70f5d0bf6ddf64759ec'),
  ('public.hybered_contract_payments_ready()','7062170060bb05cc2919d67e06360a0c')
 ) reviewed(signature,body_md5) loop
  select md5(p.prosrc) into installed from pg_proc p where p.oid=to_regprocedure(item.signature);
  if installed is not null and installed<>item.body_md5 then
   raise exception 'An unreviewed Hybered helper already exists: %',item.signature;
  end if;
 end loop;
end;
$hybered_baseline$;

-- hybered-definition: public.hybered_payment_stages(numeric,text) 5dfd1a61ec4bcabca4ca7729fbd64cee
CREATE OR REPLACE FUNCTION public.hybered_payment_stages(p_total numeric, p_kind text)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path = public
AS $$
declare definitions jsonb; stage jsonb; result jsonb:='[]'; remaining numeric:=p_total;
 stage_amount numeric; position integer:=0;
begin
 if p_total is null or p_total<0 or p_total>9007199254740991 or p_total<>trunc(p_total)
  or p_kind is null or p_kind not in('residential','commercial') then
  raise exception using errcode='22023',message='Invalid Hybered payment stage amount or policy.';
 end if;
 definitions:=case when p_kind='residential' then $stages$[{"id":"signing","label":"الدفعة الأولى","percent":50,"trigger":"عند توقيع العقد."},{"id":"before-installation","label":"الدفعة الثانية والأخيرة","percent":50,"trigger":"عند جهوزية البضاعة في مصنع الفريق الثاني خلال مدة أقصاها سبعة أيام من تاريخ إخبار الفريق الأول، وحسب الفاتورة النهائية وفقاً لذرعة واقع الحال."}]$stages$::jsonb
  else $stages$[{"id":"signing","label":"الدفعة الأولى","percent":30,"trigger":"عند توقيع العقد."},{"id":"profiles-installed","label":"توريد وتركيب بروفيلات الألمنيوم","percent":30,"trigger":"عند توريد وتركيب شبكة بروفيلات الألمنيوم في الموقع، مقابل فاتورة إنجاز مرحلية تستحق خلال سبعة أيام من تقديمها والمستندات المؤيدة."},{"id":"glass-installed","label":"توريد وتركيب الزجاج","percent":35,"trigger":"عند توريد وتركيب الزجاج في الموقع، مقابل فاتورة إنجاز مرحلية تستحق خلال سبعة أيام من تقديمها والمستندات المؤيدة."},{"id":"before-finishing","label":"الدفعة الأخيرة","percent":5,"trigger":"بعد تركيب الزجاج وقبل التشطيب النهائي للسلكون والبرشر والكاب وما يرتبط بها من أعمال، حسب الفاتورة النهائية وفقاً لذرعة واقع الحال."}]$stages$::jsonb end;
 for stage in select value from jsonb_array_elements(definitions) loop
  position:=position+1;
  stage_amount:=case when position=jsonb_array_length(definitions) then remaining
   else least(remaining,div(p_total*(stage->>'percent')::numeric+50,100)) end;
  remaining:=remaining-stage_amount;
  result:=result||jsonb_build_array(stage||jsonb_build_object('amount',stage_amount));
 end loop;
 return result;
end;
$$;
-- end-hybered-definition

-- hybered-definition: public.hybered_payment_schedules(jsonb) 27dd27b1bdb11d9e038e13003911d674
CREATE OR REPLACE FUNCTION public.hybered_payment_schedules(p_quote jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path = public
AS $$
declare line jsonb; item jsonb; charge jsonb; entry jsonb; system jsonb;
 charges numeric; charge_total numeric; raw_residential numeric:=0; raw_commercial numeric:=0;
 raw_total numeric; total numeric; commercial_total numeric; residential_total numeric;
 product_key text; pending boolean; result jsonb:='[]';
begin
 if jsonb_typeof(p_quote) is distinct from 'object' or p_quote->>'currency' is distinct from 'IQD'
  or jsonb_typeof(p_quote->'lines') is distinct from 'array'
  or (p_quote ? 'additionalItems' and jsonb_typeof(p_quote->'additionalItems') is distinct from 'array')
  or (p_quote ? 'pendingQuantityItems' and (jsonb_typeof(p_quote->'pendingQuantityItems') is distinct from 'array'
    or jsonb_array_length(p_quote->'pendingQuantityItems')<>0))
  or jsonb_typeof(p_quote->'total') is distinct from 'number' then
  raise exception using errcode='22023',message='Invalid Hybered quotation amounts.';
 end if;
 total:=(p_quote->>'total')::numeric;
 if total<0 or total>9007199254740991 or total<>trunc(total) then
  raise exception using errcode='22023',message='Invalid Hybered quotation amounts.';
 end if;
 for line in select value from jsonb_array_elements(p_quote->'lines') loop
  if jsonb_typeof(line) is distinct from 'object' or jsonb_typeof(line->'opening') is distinct from 'object'
   or jsonb_typeof(line->'system') is distinct from 'object' or jsonb_typeof(line->'extras') is distinct from 'array'
   or (line->'glass' is distinct from 'null'::jsonb and jsonb_typeof(line->'glass') is distinct from 'object')
   or jsonb_typeof(line->'total') is distinct from 'number' then
   raise exception using errcode='22023',message='Invalid Hybered quotation amounts.';
  end if;
  system:=line->'system';
  pending:=coalesce(line#>>'{opening,opening_type}'='Skylight' and system->'pricePending'='true'::jsonb,false);
  if pending and (system->>'id' is distinct from 'skylight:'||(line#>>'{opening,id}')
   or system->>'unit' is distinct from 'item'
   or system->'quantity' is distinct from case when line#>'{opening,quantity}' is null or line#>'{opening,quantity}'='null'::jsonb then '1'::jsonb else line#>'{opening,quantity}' end
   or line->'glass' is distinct from 'null'::jsonb or jsonb_array_length(line->'extras')<>0) then
   raise exception using errcode='22023',message='Invalid Hybered quotation amounts.';
  end if;
  charges:=0;
  for entry in select jsonb_build_object('charge',system,'pending',pending)
   union all select jsonb_build_object('charge',line->'glass','pending',false) where jsonb_typeof(line->'glass')='object'
   union all select jsonb_build_object('charge',value,'pending',false) from jsonb_array_elements(line->'extras') loop
   charge:=entry->'charge';
   if jsonb_typeof(charge) is distinct from 'object' or jsonb_typeof(charge->'name') is distinct from 'string'
    or (charge->>'name') ~ '^[[:space:]]*$' or jsonb_typeof(charge->'total') is distinct from 'number' then
    raise exception using errcode='22023',message='Invalid Hybered quotation amounts.';
   end if;
   charge_total:=(charge->>'total')::numeric;
   if charge_total<0 or charge_total>9007199254740991 or charge_total<>trunc(charge_total)
    or (entry->'pending'='true'::jsonb and (charge->'pricePending' is distinct from 'true'::jsonb
      or charge->'rate' is distinct from '0'::jsonb or charge_total<>0))
    or (entry->'pending'<>'true'::jsonb and (charge_total=0 or charge ? 'pricePending')) then
    raise exception using errcode='22023',message='Invalid Hybered quotation amounts.';
   end if;
   charges:=charges+charge_total;
  end loop;
  if (line->>'total')::numeric is distinct from charges then
   raise exception using errcode='22023',message='Invalid Hybered quotation amounts.';
  end if;
  product_key:=lower(regexp_replace(regexp_replace(regexp_replace(system->>'name','^[[:space:]]+|[[:space:]]+$','','g'),'[&-]',' ','g'),'[[:space:]]+',' ','g'));
  if line#>>'{opening,opening_type}'='Curtain Wall' or product_key in('curtain wall','curtain wall ex') then
   raw_commercial:=raw_commercial+charges;
  else raw_residential:=raw_residential+charges; end if;
 end loop;
 for item in select value from jsonb_array_elements(coalesce(p_quote->'additionalItems','[]'::jsonb)) loop
  if jsonb_typeof(item) is distinct from 'object'
   or (item ? 'extras' and jsonb_typeof(item->'extras') is distinct from 'array') then
   raise exception using errcode='22023',message='Invalid Hybered quotation amounts.';
  end if;
  charges:=0;
  for charge in select item union all select value from jsonb_array_elements(coalesce(item->'extras','[]'::jsonb)) loop
   if jsonb_typeof(charge) is distinct from 'object' or jsonb_typeof(charge->'name') is distinct from 'string'
    or (charge->>'name') ~ '^[[:space:]]*$' or jsonb_typeof(charge->'total') is distinct from 'number' then
    raise exception using errcode='22023',message='Invalid Hybered quotation amounts.';
   end if;
   charge_total:=(charge->>'total')::numeric;
   if charge_total<=0 or charge_total>9007199254740991 or charge_total<>trunc(charge_total) or charge ? 'pricePending' then
    raise exception using errcode='22023',message='Invalid Hybered quotation amounts.';
   end if;
   charges:=charges+charge_total;
  end loop;
  product_key:=lower(regexp_replace(regexp_replace(regexp_replace(item->>'name','^[[:space:]]+|[[:space:]]+$','','g'),'[&-]',' ','g'),'[[:space:]]+',' ','g'));
  if product_key in('curtain wall','curtain wall ex','curtain wall arch','curtain wall pushout') then
   raw_commercial:=raw_commercial+charges;
  else raw_residential:=raw_residential+charges; end if;
 end loop;
 raw_total:=raw_residential+raw_commercial;
 if raw_total>9007199254740991 then raise exception using errcode='22023',message='Invalid Hybered quotation amounts.'; end if;
 if p_quote ? 'discount' then
  if jsonb_typeof(p_quote->'discount') is distinct from 'object'
   or p_quote#>'{discount,percent}' is distinct from '5'::jsonb
   or p_quote#>'{discount,subtotal}' is distinct from to_jsonb(raw_total)
   or p_quote#>'{discount,amount}' is distinct from to_jsonb(div(raw_total+10,20))
   or total<>raw_total-div(raw_total+10,20) then
   raise exception using errcode='22023',message='Invalid Hybered quotation amounts.';
  end if;
 elsif total<>raw_total then raise exception using errcode='22023',message='Invalid Hybered quotation amounts.';
 end if;
 commercial_total:=case when raw_total=0 then 0 else div(total*raw_commercial+div(raw_total,2),raw_total) end;
 residential_total:=total-commercial_total;
 if residential_total>0 then result:=result||jsonb_build_array(jsonb_build_object('id','residential',
  'label','الأعمال غير الكيرتن وول — الدفعات السكنية','subtotal',residential_total,
  'stages',public.hybered_payment_stages(residential_total,'residential'))); end if;
 if commercial_total>0 then result:=result||jsonb_build_array(jsonb_build_object('id','commercial',
  'label','أعمال الكيرتن وول — الدفعات التجارية','subtotal',commercial_total,
  'stages',public.hybered_payment_stages(commercial_total,'commercial'))); end if;
 return result;
end;
$$;
-- end-hybered-definition

-- hybered-definition: public.hybered_agreement_valid(jsonb,jsonb) 0aa707505c4eb70f5d0bf6ddf64759ec
CREATE OR REPLACE FUNCTION public.hybered_agreement_valid(p_agreement jsonb, p_quote jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path = public
AS $$
begin
 return coalesce(jsonb_typeof(p_agreement)='object'
  and p_agreement->>'version'='agreement-2027' and p_agreement->>'sourceDocument'='عقد اتفاق 2027.pdf'
  and jsonb_typeof(p_agreement->'fields')='object' and jsonb_typeof(p_agreement->'openingSpecifications')='array'
  and jsonb_typeof(p_agreement->'readiness')='object' and jsonb_typeof(p_agreement->'specificationNotes')='array'
  and jsonb_typeof(p_agreement->'amountInWords')='string' and length(btrim(p_agreement->>'amountInWords')) between 1 and 2000
  and jsonb_typeof(p_agreement->'total')='number' and p_agreement->'total'=p_quote->'total'
  and p_agreement->'paymentSchedule'='[]'::jsonb
  and p_agreement->'paymentSchedules'=public.hybered_payment_schedules(p_quote),false);
exception when others then return false;
end;
$$;
-- end-hybered-definition

-- hybered-definition: public.hybered_contract_payments_ready() 7062170060bb05cc2919d67e06360a0c
CREATE OR REPLACE FUNCTION public.hybered_contract_payments_ready()
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path = public
AS $$
 select (select count(*)=4 and bool_and(position('Hybered scope payments' in p.prosrc)>0)
  from unnest(ARRAY['public.update_agreement_contract(uuid,integer,jsonb,jsonb,text,uuid)','public.advance_sales_flow(uuid,text,integer,jsonb,uuid)','public.skylight_removal_contract_valid(jsonb,jsonb)','public.contract_scope_addition_valid(jsonb,jsonb)']) requested(signature)
  join pg_proc p on p.oid=to_regprocedure(requested.signature))
  and to_regprocedure('public.hybered_payment_stages(numeric,text)') is not null
  and to_regprocedure('public.hybered_payment_schedules(jsonb)') is not null
  and to_regprocedure('public.hybered_agreement_valid(jsonb,jsonb)') is not null;
$$;
-- end-hybered-definition

-- hybered-patch: public.update_agreement_contract(uuid,integer,jsonb,jsonb,text,uuid) e0080b0e1697e372817ac66a81053f1a 3395e5485c1ba3a6addce9defc5c67c3
do $hybered_patch_update_agreement_contract$
declare definition text; installed text; patch jsonb;
 patches jsonb := $hybered_patches$[
  {
    "before": "p_template not in ('residential','commercial')",
    "after": "p_template not in ('residential','commercial','hybered')"
  },
  {
    "before": " -- Source PDF contracts retain their own selected payment policy on correction.",
    "after": " -- Hybered scope payments are validated against the approved quotation, not the full total twice.\n if p_template='hybered' then\n  if public.hybered_agreement_valid(p_agreement,flow.quotation) is distinct from true then\n   raise exception using errcode='22023',message='Hybered payment schedules must match their quotation portions.';\n  end if;\n elsif flow.contract->>'template'='hybered' then\n  if p_agreement ? 'paymentSchedules'\n   or p_agreement->'paymentSchedule' is distinct from public.hybered_payment_stages(total,p_template) then\n   raise exception using errcode='22023',message='Contract payment schedule is invalid.';\n  end if;\n elsif p_template is not distinct from flow.contract->>'template'\n  and flow.contract#>'{agreement2027,paymentSchedule}' is not distinct from public.hybered_payment_stages(total,p_template)\n  and p_agreement->'paymentSchedule' is not distinct from flow.contract#>'{agreement2027,paymentSchedule}' then\n  if p_agreement ? 'paymentSchedules' then\n   raise exception using errcode='22023',message='Contract payment schedule is invalid.';\n  end if;\n else\n -- Source PDF contracts retain their own selected payment policy on correction."
  },
  {
    "before": " replacement:=flow.contract||jsonb_build_object('template',p_template,'terms',p_terms,'agreement2027',p_agreement);",
    "after": " end if; -- Hybered scope payments\n replacement:=flow.contract||jsonb_build_object('template',p_template,'terms',p_terms,'agreement2027',p_agreement);"
  }
]$hybered_patches$::jsonb;
begin
 select pg_get_functiondef(p.oid),md5(p.prosrc) into definition,installed from pg_proc p where p.oid=to_regprocedure('public.update_agreement_contract(uuid,integer,jsonb,jsonb,text,uuid)');
 if installed='3395e5485c1ba3a6addce9defc5c67c3' then return; end if;
 if installed is distinct from 'e0080b0e1697e372817ac66a81053f1a' then raise exception 'Unexpected Hybered contract function baseline.'; end if;
 for patch in select value from jsonb_array_elements(patches) loop
  if cardinality(string_to_array(definition,patch->>'before'))<>2 then raise exception 'Unexpected Hybered contract patch anchor.'; end if;
  definition:=replace(definition,patch->>'before',patch->>'after');
 end loop;
 execute definition;
end;
$hybered_patch_update_agreement_contract$;
-- end-hybered-patch

-- hybered-patch: public.advance_sales_flow(uuid,text,integer,jsonb,uuid) 0c2e4f5ebb29af50a5fc333865c32a0b b323f6371fb6f96fefab22a7f8a242f3
do $hybered_patch_advance_sales_flow$
declare definition text; installed text; patch jsonb;
 patches jsonb := $hybered_patches$[
  {
    "before": " elsif p_action='contract' then\n  if f.stage <> 'approved' or f.stage is null then raise exception 'Client approval is required'; end if;",
    "after": " elsif p_action='contract' then\n  if f.stage <> 'approved' or f.stage is null then raise exception 'Client approval is required'; end if;\n  -- Hybered scope payments cannot be supplied for a different approved quotation.\n  if p_payload->>'template'='hybered'\n   and public.hybered_agreement_valid(p_payload->'agreement2027',f.quotation) is distinct from true then\n   raise exception using errcode='22023',message='Hybered payment schedules must match their quotation portions.';\n  end if;"
  },
  {
    "before": " elsif p_action='change-contract-template' then",
    "after": " elsif p_action='change-contract-template' then\n  if f.contract->>'template'='hybered' then\n   raise exception using errcode='22023',message='Use the agreement details update to change a Hybered contract type.';\n  end if;"
  }
]$hybered_patches$::jsonb;
begin
 select pg_get_functiondef(p.oid),md5(p.prosrc) into definition,installed from pg_proc p where p.oid=to_regprocedure('public.advance_sales_flow(uuid,text,integer,jsonb,uuid)');
 if installed='b323f6371fb6f96fefab22a7f8a242f3' then return; end if;
 if installed is distinct from '0c2e4f5ebb29af50a5fc333865c32a0b' then raise exception 'Unexpected Hybered contract function baseline.'; end if;
 for patch in select value from jsonb_array_elements(patches) loop
  if cardinality(string_to_array(definition,patch->>'before'))<>2 then raise exception 'Unexpected Hybered contract patch anchor.'; end if;
  definition:=replace(definition,patch->>'before',patch->>'after');
 end loop;
 execute definition;
end;
$hybered_patch_advance_sales_flow$;
-- end-hybered-patch

-- hybered-patch: public.skylight_removal_contract_valid(jsonb,jsonb) d778b3822806e4d45e08398a196ab85c febd4925d9f617b86d4f323ebdfb1a8e
do $hybered_patch_skylight_removal_contract_valid$
declare definition text; installed text; patch jsonb;
 patches jsonb := $hybered_patches$[
  {
    "before": "begin\n",
    "after": "begin\n if p_source->>'template'='hybered' and public.hybered_agreement_valid(p_source->'agreement2027',p_source->'quotation') is distinct from true then return false; end if;\n"
  },
  {
    "before": "  if agreement ? 'paymentSchedules' then",
    "after": "  -- Hybered scope payments follow the revised quotation's own portions.\n  if p_source->>'template'='hybered' then\n   agreement:=agreement||jsonb_build_object('paymentSchedule','[]'::jsonb,'paymentSchedules',public.hybered_payment_schedules(quote));\n  elsif agreement ? 'paymentSchedules' then"
  }
]$hybered_patches$::jsonb;
begin
 select pg_get_functiondef(p.oid),md5(p.prosrc) into definition,installed from pg_proc p where p.oid=to_regprocedure('public.skylight_removal_contract_valid(jsonb,jsonb)');
 if installed='febd4925d9f617b86d4f323ebdfb1a8e' then return; end if;
 if installed is distinct from 'd778b3822806e4d45e08398a196ab85c' then raise exception 'Unexpected Hybered contract function baseline.'; end if;
 for patch in select value from jsonb_array_elements(patches) loop
  if cardinality(string_to_array(definition,patch->>'before'))<>2 then raise exception 'Unexpected Hybered contract patch anchor.'; end if;
  definition:=replace(definition,patch->>'before',patch->>'after');
 end loop;
 execute definition;
end;
$hybered_patch_skylight_removal_contract_valid$;
-- end-hybered-patch

-- hybered-patch: public.contract_scope_addition_valid(jsonb,jsonb) 020d911e2eda4b91fa47b2b8988a4ff0 83171915e9cfe02d14717ee9d260c8c0
do $hybered_patch_contract_scope_addition_valid$
declare definition text; installed text; patch jsonb;
 patches jsonb := $hybered_patches$[
  {
    "before": "begin\n",
    "after": "begin\n if p_source->>'template'='hybered' and public.hybered_agreement_valid(p_source->'agreement2027',p_source->'quotation') is distinct from true then return false; end if;\n"
  },
  {
    "before": "  if agreement ? 'paymentSchedules' then",
    "after": "  -- Hybered scope payments follow the revised quotation's own portions.\n  if p_source->>'template'='hybered' then\n   agreement:=agreement||jsonb_build_object('paymentSchedule','[]'::jsonb,'paymentSchedules',public.hybered_payment_schedules(quote));\n  elsif agreement ? 'paymentSchedules' then"
  }
]$hybered_patches$::jsonb;
begin
 select pg_get_functiondef(p.oid),md5(p.prosrc) into definition,installed from pg_proc p where p.oid=to_regprocedure('public.contract_scope_addition_valid(jsonb,jsonb)');
 if installed='83171915e9cfe02d14717ee9d260c8c0' then return; end if;
 if installed is distinct from '020d911e2eda4b91fa47b2b8988a4ff0' then raise exception 'Unexpected Hybered contract function baseline.'; end if;
 for patch in select value from jsonb_array_elements(patches) loop
  if cardinality(string_to_array(definition,patch->>'before'))<>2 then raise exception 'Unexpected Hybered contract patch anchor.'; end if;
  definition:=replace(definition,patch->>'before',patch->>'after');
 end loop;
 execute definition;
end;
$hybered_patch_contract_scope_addition_valid$;
-- end-hybered-patch

revoke all on function public.hybered_payment_stages(numeric,text) from public,anon,authenticated,service_role;
grant execute on function public.hybered_payment_stages(numeric,text) to service_role;
revoke all on function public.hybered_payment_schedules(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.hybered_payment_schedules(jsonb) to service_role;
revoke all on function public.hybered_agreement_valid(jsonb,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.hybered_agreement_valid(jsonb,jsonb) to service_role;
revoke all on function public.hybered_contract_payments_ready() from public,anon,authenticated,service_role;
grant execute on function public.hybered_contract_payments_ready() to service_role;

do $hybered_verify$
declare item record; installed text;
begin
 for item in select * from (values
  ('public.update_agreement_contract(uuid,integer,jsonb,jsonb,text,uuid)','3395e5485c1ba3a6addce9defc5c67c3'),
  ('public.advance_sales_flow(uuid,text,integer,jsonb,uuid)','b323f6371fb6f96fefab22a7f8a242f3'),
  ('public.skylight_removal_contract_valid(jsonb,jsonb)','febd4925d9f617b86d4f323ebdfb1a8e'),
  ('public.contract_scope_addition_valid(jsonb,jsonb)','83171915e9cfe02d14717ee9d260c8c0'),
  ('public.hybered_payment_stages(numeric,text)','5dfd1a61ec4bcabca4ca7729fbd64cee'),
  ('public.hybered_payment_schedules(jsonb)','27dd27b1bdb11d9e038e13003911d674'),
  ('public.hybered_agreement_valid(jsonb,jsonb)','0aa707505c4eb70f5d0bf6ddf64759ec'),
  ('public.hybered_contract_payments_ready()','7062170060bb05cc2919d67e06360a0c')
 ) reviewed(signature,body_md5) loop
  select md5(p.prosrc) into installed from pg_proc p where p.oid=to_regprocedure(item.signature);
  if installed is distinct from item.body_md5 then raise exception 'The installed Hybered function differs from review: %',item.signature; end if;
 end loop;
 if public.hybered_contract_payments_ready() is distinct from true then raise exception 'Hybered contract payment safeguards are incomplete.'; end if;
end;
$hybered_verify$;

notify pgrst,'reload schema';
commit;
