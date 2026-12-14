-- Synthetic actors/projects only. The guarded runner always rolls back this fixture.
-- The live shared-reference allocator remains enabled and is never reset or rewritten.
begin;
create function pg_temp.tbd_quantity_quote(actor uuid, known_total numeric, pending_sky uuid default null)
returns jsonb language plpgsql as $$
declare pending jsonb; result jsonb;
begin
 pending:=jsonb_build_object('id','73111111-1111-4111-8111-111111111111','name','اعمال هيكل وتركيب',
  'unit','sqm','rate',70000,'quantity',null,'total',null,'quantityPending',true);
 result:=jsonb_build_object('currency','IQD','branch','Karkh','total',known_total,'lines','[]'::jsonb,
  'pendingQuantityItems',jsonb_build_array(pending),'createdAt',now(),'preparedBy',actor,
  'additionalItems',case when known_total>0 then jsonb_build_array(
   jsonb_build_object('id','75111111-1111-4111-8111-111111111111','name','Alumex Sliding','unit','sqm',
    'rate',known_total/2,'quantity',1,'total',known_total/2),
   jsonb_build_object('id','76111111-1111-4111-8111-111111111111','name','Curtain Wall Ex','unit','sqm',
    'rate',known_total/2,'quantity',1,'total',known_total/2)) else '[]'::jsonb end);
 if pending_sky is not null then
  result:=jsonb_set(result,'{lines}',jsonb_build_array(jsonb_build_object(
   'opening',jsonb_build_object('id',pending_sky,'opening_type','Skylight','opening_direction',null,'floor','Ground',
    'room','Hall','width',100,'height',200,'quantity',1,'has_arch',false,'has_roller_shutter',false),
   'system',jsonb_build_object('id','skylight:'||pending_sky,'name','Skylight','unit','item','rateSource','quotation',
    'rate',0,'quantity',1,'total',0,'pricePending',true),'glass',null,'extras','[]'::jsonb,'area',2,'total',0)));
 end if;
 return result;
end;
$$;
create function pg_temp.tbd_quantity_contract(actor uuid, target uuid, quote jsonb, kind text)
returns jsonb language plpgsql as $$
declare site public.projects; clauses jsonb; agreement jsonb; result jsonb; office_name text;
begin
 select * into site from public.projects where id=target;
 select jsonb_agg(jsonb_build_object('title','Clause '||n,'text','Synthetic reviewed clause '||n) order by n)
  into clauses from generate_series(1,19) n;
 agreement:=jsonb_build_object('version','agreement-2027','sourceDocument','عقد اتفاق 2027.pdf','documentLayout','source-pdf-2027',
  'selectedProductsOnly',true,'compactLayout',true,'fields',jsonb_build_object('clientLegalName','Synthetic client','projectApprovalDate',''),
  'openingSpecifications','[]'::jsonb,'readiness','{}'::jsonb,'specificationNotes','[]'::jsonb,'amountInWords','قيمة اختبار',
  'total',quote->'total','paymentSchedule',case when kind='hybered' then '[]'::jsonb
    else public.hybered_payment_stages((quote->>'total')::numeric,kind) end);
 if kind='hybered' then agreement:=agreement||jsonb_build_object('paymentSchedules',public.hybered_payment_schedules(quote)); end if;
 result:=jsonb_build_object('number','CT-SYNTHETIC-'||target,'template',kind,'createdAt',now(),'createdBy',actor,'branch',site.branch,
  'client',jsonb_build_object('name','Synthetic client'),'project',jsonb_build_object('number',site.project_number,'name',site.project_name,'branch',site.branch),
  'terms',clauses,'agreement2027',agreement);
 if site.reference_scheme='shared-v1' then
  select office into office_name from public.shared_project_references where project_id=target;
  result:=result||jsonb_build_object('number',public.shared_project_document_number(target,(quote->>'referenceCopy')::integer),
   'referenceCopy',quote->'referenceCopy','branch',office_name);
  result:=jsonb_set(result,'{project,reference_scheme}','"shared-v1"');
 end if;
 return result;
end;
$$;

do $tbd_quantity_validation_fixtures$
declare quote jsonb:=pg_temp.tbd_quantity_quote(gen_random_uuid(),0); bad jsonb; schedules jsonb;
 pending jsonb; known jsonb;
begin
 assert public.quotation_has_pending_quantities(quote),'Canonical pending quantity was rejected';
 assert not public.quotation_has_pending_skylights(quote),'A service was incorrectly routed as a pending Skylight';
 assert public.hybered_payment_schedules(quote)='[]'::jsonb,'An unknown quantity invented a payable amount';
 assert not public.quotation_has_pending_quantities(quote-'pendingQuantityItems');
 assert not public.quotation_has_pending_quantities(quote||'{"pendingQuantityItems":[]}'::jsonb);
 pending:=quote#>'{pendingQuantityItems,0}';
 foreach bad in array array[
  quote||'{"pendingQuantityItems":null}'::jsonb,
  quote||'{"pendingQuantityItems":{}}'::jsonb,
  jsonb_set(quote,'{pendingQuantityItems,0,quantity}','0'),
  jsonb_set(quote,'{pendingQuantityItems,0,total}','0'),
  jsonb_set(quote,'{pendingQuantityItems,0,rate}','0'),
  jsonb_set(quote,'{pendingQuantityItems,0,rate}','70000.5'),
  jsonb_set(quote,'{pendingQuantityItems,0,rate}','10000000001'),
  jsonb_set(quote,'{pendingQuantityItems,0,rate}','"70000"'),
  jsonb_set(quote,'{pendingQuantityItems,0,quantityPending}','false'),
  jsonb_set(quote,'{pendingQuantityItems,0,unit}','"item"'),
  jsonb_set(quote,'{pendingQuantityItems,0,id}','"not-a-uuid"'),
  jsonb_set(quote,'{pendingQuantityItems,0,name}','"   "'),
  jsonb_set(quote,'{pendingQuantityItems,0}',pending-'rate'),
  jsonb_set(quote,'{pendingQuantityItems,0}',pending||'{"pricePending":true}'::jsonb),
  quote||jsonb_build_object('pendingQuantityItems',jsonb_build_array(pending,pending)),
  quote||jsonb_build_object('pendingQuantityItems',jsonb_build_array(pending,jsonb_set(pending,'{id}',to_jsonb(upper(pending->>'id'))))),
  quote||jsonb_build_object('additionalItems',jsonb_build_array(pending||'{"quantity":1,"total":70000}'::jsonb)),
  quote||jsonb_build_object('pendingQuantityItems',(select jsonb_agg(pending) from generate_series(1,101))),
  quote||jsonb_build_object('additionalItems',jsonb_build_array(jsonb_build_object('id','normal','name','Normal service','unit','sqm','quantity',1,'rate',0,'total',0)))
 ] loop
  begin
   perform public.quotation_has_pending_quantities(bad);
   raise exception using errcode='ZX001',message='Malformed pending metadata was accepted';
  exception when invalid_parameter_value then null; end;
  begin
   perform public.hybered_payment_schedules(bad);
   raise exception using errcode='ZX001',message='Hybered accepted malformed pending metadata';
  exception when invalid_parameter_value then null; end;
 end loop;
 quote:=pg_temp.tbd_quantity_quote(gen_random_uuid(),60000000);
 schedules:=public.hybered_payment_schedules(quote);
 assert schedules=public.hybered_payment_schedules(quote-'pendingQuantityItems'),'Pending service changed known-scope allocations';
 assert schedules#>'{0,subtotal}'='30000000'::jsonb and schedules#>'{1,subtotal}'='30000000'::jsonb;
 quote:=quote||jsonb_build_object('total',57000000,'discount',jsonb_build_object('percent',5,'subtotal',60000000,'amount',3000000));
 schedules:=public.hybered_payment_schedules(quote);
 assert schedules#>'{0,subtotal}'='28500000'::jsonb and schedules#>'{1,subtotal}'='28500000'::jsonb;
 -- Generic price-pending flags still cannot impersonate engineer-only Skylights.
 known:=jsonb_build_object('id','normal','name','Normal service','unit','sqm','quantity',1,'rate',0,'total',0,'pricePending',true);
 begin
  perform public.quotation_has_pending_skylights(jsonb_build_object('lines','[]'::jsonb,'additionalItems',jsonb_build_array(known),'total',0));
  raise exception using errcode='ZX001',message='A generic unpriced zero charge was accepted';
 exception when invalid_parameter_value then null; end;
end;
$tbd_quantity_validation_fixtures$;

do $tbd_quantity_native_contract_fixtures$
declare actor uuid:=gen_random_uuid(); other_actor uuid:=gen_random_uuid(); engineer uuid:=gen_random_uuid();
 target uuid; skylight uuid; person uuid; saved jsonb; quote jsonb; payload jsonb; agreement jsonb;
 kind text; other_kind text; case_number integer; known_total numeric; base text; old_copy integer; counter_before bigint;
 before_flow public.sales_workflows; flow public.sales_workflows; original jsonb; candidate jsonb;
 source jsonb; replacement jsonb; next_quote jsonb;
begin
 perform set_config('request.jwt.claims','{"role":"service_role"}',true);
 perform set_config('request.jwt.claim.role','service_role',true);
 perform set_config('request.jwt.claim.sub','',true);
 assert public.shared_project_references_enabled(),'Fixtures require the current active shared numbering state';
 select last_sequence into counter_before from public.shared_project_reference_counter where reference_scheme='shared-v1';
 foreach person in array array[actor,other_actor,engineer] loop
  insert into auth.users(id,email) values(person,person||'@example.invalid');
  update public.profiles set full_name='Synthetic TBD contract actor',is_active=true,status='Active',
   role=case when person=engineer then 'Project Engineer'::public.app_role else 'Indoor Sales'::public.app_role end,
   branch=case when person=other_actor then 'Rasafa' else 'Karkh' end where id=person;
 end loop;
 foreach kind in array array['residential','commercial','hybered'] loop
  for case_number in 1..4 loop
   target:=gen_random_uuid(); skylight:=case when case_number>=3 then gen_random_uuid() else null end;
   known_total:=case when case_number in(2,4) then 60000000 else 0 end;
   saved:=public.sync_field_change(gen_random_uuid(),actor,target,'register',jsonb_build_object(
    'client',jsonb_build_object('clientName','Synthetic TBD quantity contract','clientType','individual','mobile','00000000000'),
    'project',jsonb_build_object('address','Synthetic fixture site','structureReadiness','ready','branch','Karkh',
     'buildingType','villa_house','assignedOutdoorSalesId',actor)),now(),null);
   select project_number into base from public.projects where id=target and reference_scheme='shared-v1';
   assert base is not null and saved->>'project_number'=base,'Native registration lost its shared filing reference';
   update public.projects set project_engineer_id=engineer where id=target;
   quote:=pg_temp.tbd_quantity_quote(actor,known_total,skylight);
   flow:=public.advance_sales_flow(target,'save',0,quote,actor);
   assert flow.quotation->>'number'=base and flow.quotation->'referenceCopy'='1'::jsonb,'A new TBD quotation lost its first copy';
   assert flow.quotation->'pendingQuantityItems'=quote->'pendingQuantityItems','Saving invented pending quantities or amounts';
   before_flow:=flow;
   flow:=public.advance_sales_flow(target,'save',flow.revision,flow.quotation,actor);
   assert flow is not distinct from before_flow,'An exact pending quote replay consumed a revision or copy';
   payload:=pg_temp.tbd_quantity_contract(actor,target,flow.quotation,kind);
   begin
    perform public.advance_sales_flow(target,'contract',flow.revision,payload,actor);
    raise exception using errcode='ZX001',message='TBD creation skipped client approval';
   exception when sqlstate 'P0001' then assert sqlerrm='Client approval is required'; end;
   begin
    perform public.advance_sales_flow(target,'approve',flow.revision,'{}',other_actor);
    raise exception using errcode='ZX001',message='TBD creation bypassed branch access';
   exception when insufficient_privilege then null; end;
   begin
    perform public.advance_sales_flow(target,'save',flow.revision-1,flow.quotation,actor);
    raise exception using errcode='ZX001',message='TBD creation accepted a stale revision';
   exception when sqlstate 'P0001' then assert sqlerrm='This project changed. Reload before continuing.'; end;
   -- A price-only recipient may replay the same zero-known quote, but cannot alter TBD metadata or create a contract.
   insert into public.project_quotation_price_access(project_id,employee_id,reason) values(target,other_actor,'Synthetic exact project grant');
   flow:=public.advance_sales_flow(target,'save',flow.revision,flow.quotation,other_actor);
   assert flow is not distinct from before_flow,'An exact shared TBD save consumed a copy';
   begin
    perform public.advance_sales_flow(target,'save',flow.revision,jsonb_set(flow.quotation,'{pendingQuantityItems,0,rate}','1'),other_actor);
    raise exception using errcode='ZX001',message='Shared price access altered agreed pending service metadata';
   exception when insufficient_privilege then null; end;
   begin
    perform public.advance_sales_flow(target,'contract',flow.revision,payload,other_actor);
    raise exception using errcode='ZX001',message='Price sharing granted contract generation';
   exception when insufficient_privilege then null; end;
   perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',other_actor)::text,true);
   perform set_config('request.jwt.claim.role','authenticated',true);
   perform set_config('request.jwt.claim.sub',other_actor::text,true);
   begin
    perform public.advance_sales_flow(target,'save',flow.revision,flow.quotation,actor);
    raise exception using errcode='ZX001',message='An authenticated request spoofed the TBD quote actor';
   exception when insufficient_privilege then null; end;
   perform set_config('request.jwt.claims','{"role":"service_role"}',true);
   perform set_config('request.jwt.claim.role','service_role',true);
   perform set_config('request.jwt.claim.sub','',true);
   flow:=public.advance_sales_flow(target,'approve',flow.revision,'{}',actor);
   payload:=pg_temp.tbd_quantity_contract(actor,target,flow.quotation,kind);
   begin
    perform public.advance_sales_flow(target,'contract',flow.revision,jsonb_set(payload,'{number}','"FORGED"'),actor);
    raise exception using errcode='ZX001',message='TBD generation bypassed shared-reference checks';
   exception when invalid_parameter_value then null; end;
   flow:=public.advance_sales_flow(target,'contract',flow.revision,payload,actor);
   assert flow.stage='contract' and flow.contract->>'template'=kind,'An eligible TBD contract was not created';
   assert flow.contract->'quotation'=flow.quotation,'Contract creation replaced the approved quotation snapshot';
   assert flow.contract#>'{quotation,pendingQuantityItems}'=quote->'pendingQuantityItems','Contract creation invented pending service values';
   assert flow.contract#>'{quotation,total}'=to_jsonb(known_total),'Contract creation invented a final total';
   assert flow.contract->>'number'=base and flow.contract->'referenceCopy'='1'::jsonb,'First contract failed to inherit the approved quotation copy';
   assert (select current_copy=1 from public.shared_project_references where project_id=target),'First contract consumed another shared copy';
   if skylight is not null then
    assert flow.contract#>'{quotation,lines,0,system,pricePending}'='true'::jsonb,'Existing TBD price was lost';
    assert exists(select 1 from public.skylight_calculations where project_id=target and opening_id=skylight
     and status='pending' and assigned_to=engineer),'Contract creation lost pending Skylight engineer work';
   else
    assert not exists(select 1 from public.skylight_calculations where project_id=target),'A pending service created Skylight engineer work';
   end if;
   if kind='hybered' then
    assert flow.contract#>'{agreement2027,paymentSchedules}'=public.hybered_payment_schedules(flow.quotation);
    if known_total=0 then assert flow.contract#>'{agreement2027,paymentSchedules}'='[]'::jsonb; end if;
   else
    assert flow.contract#>'{agreement2027,paymentSchedule}'=public.hybered_payment_stages(known_total,kind);
   end if;
   before_flow:=flow;
   flow:=public.update_agreement_contract(target,flow.revision,flow.contract->'agreement2027',flow.contract->'terms',kind,actor);
   assert flow is not distinct from before_flow,'Exact pending contract details replay consumed a copy';
   agreement:=jsonb_set(flow.contract->'agreement2027','{fields,directPhone}','"00000000000"');
   old_copy:=(flow.contract->>'referenceCopy')::integer;
   flow:=public.update_agreement_contract(target,flow.revision,agreement,flow.contract->'terms',kind,actor);
   assert (flow.contract->>'referenceCopy')::integer=old_copy+1 and flow.contract->>'number'=base||'-R'||(old_copy+1),
    'A pending contract detail amendment did not advance its copy exactly once';
   other_kind:=case when kind='hybered' then 'commercial' else 'hybered' end;
   candidate:=pg_temp.tbd_quantity_contract(actor,target,flow.quotation,other_kind);
   flow:=public.update_agreement_contract(target,flow.revision,candidate->'agreement2027',flow.contract->'terms',other_kind,actor);
   assert flow.contract->>'template'=other_kind,'A valid pending contract type edit was blocked';
   candidate:=pg_temp.tbd_quantity_contract(actor,target,flow.quotation,kind);
   flow:=public.update_agreement_contract(target,flow.revision,candidate->'agreement2027',flow.contract->'terms',kind,actor);
   assert flow.contract->>'template'=kind and flow.contract->'quotation'=flow.quotation,'Returning to a pending contract type changed its quote';
   -- Use the existing native digital signature flow before verifying unchanged signed locks.
   flow:=public.advance_sales_flow(target,'sign',flow.revision,jsonb_build_object('method','digital','signer','Synthetic client',
    'signature','data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9WlrfVkAAAAASUVORK5CYII='),actor);
   assert flow.signed_at is not null and flow.stage='signed','The existing digital signature flow changed for pending contracts';
   original:=flow.contract;
   begin
    perform public.update_agreement_contract(target,flow.revision,flow.contract->'agreement2027',flow.contract->'terms',kind,actor);
    raise exception using errcode='ZX001',message='Pending values bypassed the signed agreement lock';
   exception when insufficient_privilege then assert sqlerrm='Only an unsigned generated contract can have its details changed.'; end;
   begin
    perform public.advance_sales_flow(target,'save',flow.revision,flow.quotation,actor);
    raise exception using errcode='ZX001',message='Pending values bypassed the signed quotation lock';
   exception when sqlstate 'P0001' then assert sqlerrm='Signed contracts cannot be changed.'; end;
   assert (select contract=original from public.sales_workflows where project_id=target),'A rejected pending edit rewrote the signed contract';
  end loop;
 end loop;
 assert (select enabled and last_sequence=counter_before+12 from public.shared_project_reference_counter where reference_scheme='shared-v1'),
  'TBD document work changed the global serial counter beyond the twelve synthetic registrations';
 -- Legacy controls use pure JSON: the active allocator assigns every new database project a shared reference.
 -- Do not disable that guard, reset its control row, or touch a real preexisting legacy project for a fixture.
 quote:=pg_temp.tbd_quantity_quote(actor,0)||jsonb_build_object('version',1,'createdAt','2026-12-14T08:00:00Z');
 agreement:=jsonb_build_object('version','agreement-2027','sourceDocument','عقد اتفاق 2027.pdf',
  'fields',jsonb_build_object('projectApprovalDate',''),'openingSpecifications','[]'::jsonb,'readiness','{}'::jsonb,
  'specificationNotes','[]'::jsonb,'amountInWords','قيمة الاختبار','total',0,'paymentSchedule','[]'::jsonb,
  'paymentSchedules',public.hybered_payment_schedules(quote));
 source:=jsonb_build_object('template','hybered','number','CT-PRJ-LEGACY-TBD','createdAt','2026-12-14T08:00:00Z','createdBy',actor,
  'project',jsonb_build_object('number','PRJ-202611-LEGACY'),'quotation',quote,'agreement2027',agreement,'terms','[]'::jsonb);
 next_quote:=quote||jsonb_build_object('version',2,'createdAt','2026-12-14T09:00:00Z','preparedBy',actor,
  'additionalItems',jsonb_build_array(jsonb_build_object('id','77111111-1111-4111-8111-111111111111',
   'name','Known additional installation','unit','sqm','rate',100,'quantity',1,'total',100)),'total',100);
 agreement:=(public.clear_contract_document_signatures(source)->'agreement2027')||jsonb_build_object('total',100,'amountInWords','قيمة الاختبار المعدلة',
  'paymentSchedules',public.hybered_payment_schedules(next_quote));
 replacement:=(public.clear_contract_document_signatures(source)-'approvedAt')||jsonb_build_object(
  'number','CT-PRJ-LEGACY-TBD-R2','createdAt','2026-12-14T09:00:00Z','createdBy',actor,'quotation',next_quote,'agreement2027',agreement);
 assert public.contract_scope_addition_valid(source,replacement),'A legacy pending contract scope addition was rejected';
 assert public.contract_document_content_valid(source,replacement,'scope_addition'),'Legacy document guard changed for pending services';
 assert source->>'number'='CT-PRJ-LEGACY-TBD' and replacement->>'number'='CT-PRJ-LEGACY-TBD-R2'
  and not source ? 'referenceCopy' and not replacement ? 'referenceCopy','Legacy TBD generation changed numbering';
 assert not public.contract_scope_addition_valid(source,jsonb_set(replacement,'{quotation,pendingQuantityItems,0,rate}','1')),
  'A legacy scope amendment changed the agreed pending rate';
 assert replacement#>'{quotation,pendingQuantityItems}'=source#>'{quotation,pendingQuantityItems}',
  'A legacy scope addition invented its pending quantity or amount';
 assert (select enabled and last_sequence=counter_before+12 from public.shared_project_reference_counter where reference_scheme='shared-v1');
end;
$tbd_quantity_native_contract_fixtures$;
rollback;
