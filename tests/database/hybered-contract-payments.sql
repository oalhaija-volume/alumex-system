-- Synthetic fixtures only. The runner executes this inside a rollback savepoint.
begin;
do $hybered_arithmetic_fixtures$
declare quote jsonb; schedules jsonb; invalid jsonb; agreement jsonb;
 line jsonb; charge jsonb; total numeric; stages jsonb;
begin
 charge:=jsonb_build_object('id','system','name','Alumex Sliding','unit','sqm','rate',1,'quantity',101,'total',101);
 line:=jsonb_build_object('opening',jsonb_build_object('id','window','opening_type','Window'),
  'system',charge,'glass',null,'extras','[]'::jsonb,'total',101);
 quote:=jsonb_build_object('currency','IQD','lines',jsonb_build_array(line),
  'additionalItems',jsonb_build_array(jsonb_build_object('id','curtain','name','Curtain Wall Ex','unit','sqm','rate',1,'quantity',299,'total',299)),
  'total',380,'discount',jsonb_build_object('percent',5,'subtotal',400,'amount',20));
 schedules:=public.hybered_payment_schedules(quote);
 assert schedules#>>'{0,id}'='residential' and schedules#>>'{1,id}'='commercial','Hybered scope ordering differs';
 assert schedules#>'{0,subtotal}'='96'::jsonb and schedules#>'{1,subtotal}'='284'::jsonb,'Discounted scopes do not sum to the exact approved value';
 assert (select sum((value->>'amount')::numeric) from jsonb_array_elements(schedules#>'{0,stages}'))=96;
 assert (select sum((value->>'amount')::numeric) from jsonb_array_elements(schedules#>'{1,stages}'))=284;
 assert (select jsonb_agg(value->'percent') from jsonb_array_elements(schedules#>'{0,stages}'))='[50,50]'::jsonb;
 assert (select jsonb_agg(value->'percent') from jsonb_array_elements(schedules#>'{1,stages}'))='[30,30,35,5]'::jsonb;
 stages:=public.hybered_payment_stages(2,'commercial');
 assert (select jsonb_agg(value->'amount') from jsonb_array_elements(stages))='[1,1,0,0]'::jsonb,'Tiny commercial subtotals produced a negative remainder';
 assert (select sum((value->>'amount')::numeric) from jsonb_array_elements(public.hybered_payment_stages(9007199254740991,'commercial')))=9007199254740991;
 -- This exact ratio is just below a half; numeric division before round would lose it.
 invalid:=jsonb_build_object('currency','IQD','total',8556839292003941,'lines','[]'::jsonb,
  'discount',jsonb_build_object('percent',5,'subtotal',9007199254740991,'amount',450359962737050),
  'additionalItems',jsonb_build_array(jsonb_build_object('name','Sliding','total',7005599420354103),
    jsonb_build_object('name','Curtain Wall','total',2001599834386888)));
 assert public.hybered_payment_schedules(invalid)#>'{1,subtotal}'='1901519842667543'::jsonb,
  'A near-maximum discounted split was rounded before the exact integer division';
 agreement:=jsonb_build_object('version','agreement-2027','sourceDocument','عقد اتفاق 2027.pdf','fields','{}'::jsonb,
  'openingSpecifications','[]'::jsonb,'readiness','{}'::jsonb,'specificationNotes','[]'::jsonb,'amountInWords','قيمة الاختبار',
  'total',380,'paymentSchedule','[]'::jsonb,'paymentSchedules',schedules);
 assert public.hybered_agreement_valid(agreement,quote),'Canonical Hybered payments were rejected';
 foreach invalid in array array[
  jsonb_set(agreement,'{paymentSchedules,0,subtotal}','380'),
  jsonb_set(agreement,'{paymentSchedules,1,stages,0,amount}','1'),
  jsonb_set(agreement,'{paymentSchedules,1,stages,0,percent}','25'),
  jsonb_set(agreement,'{paymentSchedules,1,id}','"residential"'),
  jsonb_set(agreement,'{paymentSchedules}',schedules-1),
  jsonb_set(agreement,'{paymentSchedule}',schedules#>'{0,stages}'),
  jsonb_set(agreement,'{total}','400'),
  agreement-'fields'
 ] loop
  assert public.hybered_agreement_valid(invalid,quote) is false,'A forged Hybered scope or amount was accepted';
 end loop;
 foreach invalid in array array[
  jsonb_set(quote,'{total}','381'),
  jsonb_set(quote,'{lines,0,total}','102'),
  jsonb_set(quote,'{discount,amount}','19'),
  jsonb_set(quote,'{additionalItems,0,total}','-1'),
  jsonb_set(quote,'{pendingQuantityItems}','[{"quantityPending":true}]')
 ] loop
  begin
   perform public.hybered_payment_schedules(invalid);
   raise exception using errcode='ZX001',message='An invalid Hybered quotation was accepted';
  exception when invalid_parameter_value then null; end;
 end loop;
 quote:=jsonb_build_object('currency','IQD','total',12,'lines','[]'::jsonb,'additionalItems',jsonb_build_array(
  jsonb_build_object('id','arch','name','Curtain Wall Arch','unit','item','rate',1,'quantity',4,'total',4,
   'extras',jsonb_build_array(jsonb_build_object('id','extra','name','Glass accessory','total',1))),
  jsonb_build_object('id','pushout','name','Curtain Wall Pushout','unit','item','rate',1,'quantity',3,'total',3),
  jsonb_build_object('id','installation','name','Installation / اعمال هيكل وتركيب','unit','sqm','rate',1,'quantity',4,'total',4)));
 schedules:=public.hybered_payment_schedules(quote);
 assert schedules#>'{0,subtotal}'='4'::jsonb and schedules#>'{1,subtotal}'='8'::jsonb,'Curtain accessories and installation scopes differ';
 quote:=jsonb_build_object('currency','IQD','total',0,'lines','[]'::jsonb);
 assert public.hybered_payment_schedules(quote)='[]'::jsonb,'Zero portions must not manufacture payable stages';
 quote:=jsonb_build_object('currency','IQD','total',3,'lines','[]'::jsonb,'additionalItems',jsonb_build_array(
  jsonb_build_object('name',E'\tCurtain\tWall Ex\n','total',3)));
 assert public.hybered_payment_schedules(quote)#>>'{0,id}'='commercial','Whitespace-normalized curtain aliases changed payment scope';
 quote:=jsonb_build_object('currency','IQD','total',0,'lines',jsonb_build_array(jsonb_build_object(
  'opening',jsonb_build_object('id','11111111-1111-4111-8111-111111111111','opening_type','Skylight','quantity',1),
  'system',jsonb_build_object('id','skylight:11111111-1111-4111-8111-111111111111','name','Skylight','unit','item','quantity',1,'rate',0,'total',0,'pricePending',true),
  'glass',null,'extras','[]'::jsonb,'total',0)));
 assert public.hybered_payment_schedules(quote)='[]'::jsonb,'An unpriced skylight reference manufactured a payment amount';
end;
$hybered_arithmetic_fixtures$;

do $hybered_rpc_fixtures$
declare actor uuid:=gen_random_uuid(); other_actor uuid:=gen_random_uuid(); target uuid:=gen_random_uuid(); client uuid;
 window_id uuid:=gen_random_uuid(); curtain_id uuid:=gen_random_uuid(); quote jsonb; agreement jsonb; terms jsonb;
 payload jsonb; original_contract jsonb; invalid jsonb; current_flow public.sales_workflows; schedules jsonb;
begin
 perform set_config('request.jwt.claims','{"role":"service_role"}',true);
 perform set_config('request.jwt.claim.role','service_role',true);
 insert into auth.users(id,email) values(actor,actor||'@example.invalid'),(other_actor,other_actor||'@example.invalid');
 update public.profiles set role='Indoor Sales',branch='Karkh',is_active=true,status='Active' where id=actor;
 update public.profiles set role='Indoor Sales',branch='Rasafa',is_active=true,status='Active' where id=other_actor;
 insert into public.clients(client_name,mobile,created_by) values('Hybered synthetic fixture','00000000000',actor) returning id into client;
 insert into public.projects(id,client_id,project_name,project_number,created_by,assigned_outdoor_sales_id,branch,building_type,structure_readiness,sales_status,status)
 values(target,client,'Hybered synthetic fixture','HYBERED-'||target,actor,actor,'Karkh','commercial_building','ready','quotation_approved','Quotation');
 quote:=jsonb_build_object('currency','IQD','total',60000000,'version',1,'createdAt','2026-12-14T08:00:00Z','preparedBy',actor,'additionalItems','[]'::jsonb,
  'lines',jsonb_build_array(
   jsonb_build_object('opening',jsonb_build_object('id',window_id,'opening_type','Window','opening_direction','Sliding','floor','GF','room','Office','width',1000,'height',1000,'quantity',1),
    'system',jsonb_build_object('id','window-system','name','Alumex Sliding','unit','sqm','rate',300000,'quantity',100,'total',30000000),'glass',null,'extras','[]'::jsonb,'area',100,'total',30000000),
   jsonb_build_object('opening',jsonb_build_object('id',curtain_id,'opening_type','Curtain Wall','floor','GF','room','Facade','width',1000,'height',1000,'quantity',1),
    'system',jsonb_build_object('id','curtain-system','name','Curtain Wall','unit','sqm','rate',300000,'quantity',100,'total',30000000),'glass',null,'extras','[]'::jsonb,'area',100,'total',30000000)));
 insert into public.sales_workflows(project_id,revision,stage,quotation,approved_by,approved_at)
 values(target,2,'approved',quote,actor,now());
 select jsonb_agg(jsonb_build_object('title','Clause '||n,'text','Reviewed clause '||n) order by n) into terms from generate_series(1,19) n;
 schedules:=public.hybered_payment_schedules(quote);
 agreement:=jsonb_build_object('version','agreement-2027','sourceDocument','عقد اتفاق 2027.pdf','documentLayout','source-pdf-2027','selectedProductsOnly',true,'compactLayout',true,
  'fields',jsonb_build_object('clientLegalName','Synthetic client'),'openingSpecifications','[]'::jsonb,'readiness','{}'::jsonb,'specificationNotes','[]'::jsonb,
  'amountInWords','قيمة الاختبار','total',60000000,'paymentSchedule','[]'::jsonb,'paymentSchedules',schedules);
 payload:=jsonb_build_object('template','hybered','number','KH-HYBERED-FIXTURE','createdAt','2026-12-14T08:00:00Z','createdBy',actor,'branch','Karkh',
  'client',jsonb_build_object('name','Synthetic client'),'project',jsonb_build_object('number','HYBERED-'||target),'terms',terms,'agreement2027',agreement);
 begin
  perform public.advance_sales_flow(target,'contract',2,jsonb_set(payload,'{agreement2027,paymentSchedules,0,subtotal}','60000000'),actor);
  raise exception using errcode='ZX001',message='Generation accepted a forged Hybered subtotal';
 exception when invalid_parameter_value then null; end;
 current_flow:=public.advance_sales_flow(target,'contract',2,payload,actor);
 assert current_flow.contract->>'template'='hybered' and current_flow.stage='contract';
 begin
  perform public.advance_sales_flow(target,'change-contract-template',current_flow.revision,jsonb_build_object('template','commercial','terms',terms),actor);
  raise exception using errcode='ZX001',message='The legacy type-change path retained Hybered split payments under a single type';
 exception when invalid_parameter_value then null; end;
 assert (select revision=current_flow.revision and contract=current_flow.contract from public.sales_workflows where project_id=target),
  'Rejecting the legacy Hybered type change altered the saved contract';
 original_contract:=current_flow.contract;
 agreement:=jsonb_set(agreement,'{fields,clientLegalName}','"Corrected synthetic client"');
 current_flow:=public.update_agreement_contract(target,current_flow.revision,agreement,terms,'hybered',actor);
 assert current_flow.contract#>'{agreement2027,paymentSchedules}'=schedules,'Details edits altered split payments';
 assert current_flow.quotation=quote,'Details edits altered the approved quotation';
 foreach invalid in array array[
  jsonb_set(agreement,'{paymentSchedules,0,subtotal}','60000000'),
  jsonb_set(agreement,'{paymentSchedules,1,stages,0,amount}','1'),
  jsonb_set(agreement,'{total}','60000001')
 ] loop
  begin
   perform public.update_agreement_contract(target,current_flow.revision,invalid,terms,'hybered',actor);
   raise exception using errcode='ZX001',message='Details edits accepted a forged Hybered payment';
  exception when invalid_parameter_value then null; end;
 end loop;
 begin
  perform public.update_agreement_contract(target,current_flow.revision,agreement,terms,'hybered',other_actor);
  raise exception using errcode='ZX001',message='A different branch changed the Hybered agreement';
 exception when insufficient_privilege then null; end;
 -- New transitions use the current selected policy; old single-policy paths are untouched.
 agreement:=(agreement-'paymentSchedules')||jsonb_build_object('paymentSchedule',public.hybered_payment_stages(60000000,'commercial'));
 current_flow:=public.update_agreement_contract(target,current_flow.revision,agreement,terms,'commercial',actor);
 assert current_flow.contract->>'template'='commercial' and not(current_flow.contract->'agreement2027' ? 'paymentSchedules');
 current_flow:=public.update_agreement_contract(target,current_flow.revision,agreement,terms,'commercial',actor);
 assert current_flow.contract->>'template'='commercial','A selected current commercial policy could not retain its later details';
 begin
  perform public.update_agreement_contract(target,current_flow.revision,jsonb_set(agreement,'{paymentSchedule,0,amount}','1'),terms,'commercial',actor);
  raise exception using errcode='ZX001',message='A commercial details edit changed a selected current payment';
 exception when invalid_parameter_value then null; end;
 agreement:=agreement||jsonb_build_object('paymentSchedule','[]'::jsonb,'paymentSchedules',schedules);
 current_flow:=public.update_agreement_contract(target,current_flow.revision,agreement,terms,'hybered',actor);
 assert current_flow.contract->>'template'='hybered';
 agreement:=(agreement-'paymentSchedules')||jsonb_build_object('paymentSchedule',public.hybered_payment_stages(60000000,'residential'));
 current_flow:=public.update_agreement_contract(target,current_flow.revision,agreement,terms,'residential',actor);
 assert current_flow.contract->>'template'='residential';
 current_flow:=public.update_agreement_contract(target,current_flow.revision,agreement,terms,'residential',actor);
 assert current_flow.contract->>'template'='residential','Existing residential field edits regressed';
 agreement:=agreement||jsonb_build_object('paymentSchedule','[]'::jsonb,'paymentSchedules',schedules);
 current_flow:=public.update_agreement_contract(target,current_flow.revision,agreement,terms,'hybered',actor);
 current_flow:=public.advance_sales_flow(target,'sign',current_flow.revision,jsonb_build_object('method','digital',
  'signer','Synthetic Hybered fixture client',
  'signature','data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9WlrfVkAAAAASUVORK5CYII='),actor);
 assert current_flow.stage='signed' and current_flow.signed_at is not null,'The synthetic digital-signing path did not sign the fixture';
 begin
  perform public.update_agreement_contract(target,current_flow.revision,agreement,terms,'hybered',actor);
  raise exception using errcode='ZX001',message='A signed Hybered contract was changed';
 exception when insufficient_privilege then null; end;
end;
$hybered_rpc_fixtures$;

do $hybered_small_residential_followup$
declare actor uuid:=gen_random_uuid(); target uuid:=gen_random_uuid(); client uuid;
 quote jsonb; agreement jsonb; terms jsonb; current_flow public.sales_workflows;
begin
 perform set_config('request.jwt.claims','{"role":"service_role"}',true);
 perform set_config('request.jwt.claim.role','service_role',true);
 insert into auth.users(id,email) values(actor,actor||'@example.invalid');
 update public.profiles set role='Indoor Sales',branch='Karkh',is_active=true,status='Active' where id=actor;
 insert into public.clients(client_name,mobile,created_by) values('Hybered small synthetic fixture','00000000000',actor) returning id into client;
 insert into public.projects(id,client_id,project_name,project_number,created_by,assigned_outdoor_sales_id,branch,building_type,structure_readiness,sales_status,status)
 values(target,client,'Hybered small synthetic fixture','HYBERED-SMALL-'||target,actor,actor,'Karkh','commercial_building','ready','contract_generated','Contract');
 quote:=jsonb_build_object('currency','IQD','total',10000000,'version',1,'lines','[]'::jsonb,
  'additionalItems',jsonb_build_array(jsonb_build_object('name','Installation','total',5000000),jsonb_build_object('name','Curtain Wall','total',5000000)));
 agreement:=jsonb_build_object('version','agreement-2027','sourceDocument','عقد اتفاق 2027.pdf','documentLayout','source-pdf-2027','selectedProductsOnly',true,'compactLayout',true,
  'fields','{}'::jsonb,'openingSpecifications','[]'::jsonb,'readiness','{}'::jsonb,'specificationNotes','[]'::jsonb,
  'amountInWords','قيمة الاختبار','total',10000000,'paymentSchedule','[]'::jsonb,'paymentSchedules',public.hybered_payment_schedules(quote));
 select jsonb_agg(jsonb_build_object('title','Clause '||n,'text','Reviewed clause '||n) order by n) into terms from generate_series(1,19) n;
 insert into public.sales_workflows(project_id,revision,stage,quotation,contract)
 values(target,3,'contract',quote,jsonb_build_object('template','hybered','quotation',quote,'terms',terms,'agreement2027',agreement));
 agreement:=(agreement-'paymentSchedules')||jsonb_build_object('paymentSchedule',public.hybered_payment_stages(10000000,'residential'));
 current_flow:=public.update_agreement_contract(target,3,agreement,terms,'residential',actor);
 current_flow:=public.update_agreement_contract(target,current_flow.revision,agreement,terms,'residential',actor);
 assert jsonb_array_length(current_flow.contract#>'{agreement2027,paymentSchedule}')=2,'A selected small residential policy reverted to legacy full payment';
 begin
  perform public.update_agreement_contract(target,current_flow.revision,jsonb_set(agreement,'{paymentSchedule,0,amount}','1'),terms,'residential',actor);
  raise exception using errcode='ZX001',message='A small residential details edit changed the selected payment amount';
 exception when invalid_parameter_value then null; end;
end;
$hybered_small_residential_followup$;

do $hybered_revision_fixtures$
declare actor uuid:=gen_random_uuid(); skylight uuid:=gen_random_uuid(); quote jsonb; next_quote jsonb;
 source jsonb; replacement jsonb; agreement jsonb; changed_agreement jsonb; line jsonb; source_with_skylight jsonb;
begin
 line:=jsonb_build_object('opening',jsonb_build_object('id','window','opening_type','Window'),
  'system',jsonb_build_object('id','window-system','name','Alumex Sliding','unit','sqm','rate',101,'quantity',1,'total',101),
  'glass',null,'extras','[]'::jsonb,'total',101);
 quote:=jsonb_build_object('currency','IQD','version',1,'createdAt','2026-12-14T08:00:00Z','preparedBy',actor,
  'lines',jsonb_build_array(line),'additionalItems',jsonb_build_array(jsonb_build_object('id','curtain','name','Curtain Wall Ex','unit','sqm','rate',299,'quantity',1,'total',299)),
  'total',380,'discount',jsonb_build_object('percent',5,'subtotal',400,'amount',20));
 agreement:=jsonb_build_object('version','agreement-2027','sourceDocument','عقد اتفاق 2027.pdf',
  'fields','{}'::jsonb,'openingSpecifications','[]'::jsonb,'readiness','{}'::jsonb,'specificationNotes','[]'::jsonb,
  'amountInWords','قيمة الاختبار','total',380,'paymentSchedule','[]'::jsonb,'paymentSchedules',public.hybered_payment_schedules(quote));
 source:=jsonb_build_object('template','hybered','number','HYBERED-SOURCE','createdAt','2026-12-14T08:00:00Z','createdBy',actor,
  'quotation',quote,'agreement2027',agreement,'terms','[]'::jsonb);
 next_quote:=quote||jsonb_build_object('version',2,'createdAt','2026-12-14T09:00:00Z','preparedBy',actor,
  'additionalItems',(quote->'additionalItems')||jsonb_build_array(jsonb_build_object('id','installation','name','Installation','unit','sqm','rate',5,'quantity',1,'total',5)),
  'total',385,'discount',jsonb_build_object('percent',5,'subtotal',405,'amount',20));
 replacement:=public.clear_contract_document_signatures(source)-'approvedAt';
 changed_agreement:=replacement->'agreement2027';
 changed_agreement:=jsonb_set(changed_agreement,'{fields,projectApprovalDate}','""')||jsonb_build_object('total',385,
  'amountInWords','قيمة الاختبار المعدلة','paymentSchedule','[]'::jsonb,'paymentSchedules',public.hybered_payment_schedules(next_quote));
 replacement:=replacement||jsonb_build_object('number','HYBERED-ADDED','createdAt','2026-12-14T09:00:00Z','createdBy',actor,
  'quotation',next_quote,'agreement2027',changed_agreement);
 assert public.contract_scope_addition_valid(source,replacement),'A valid Hybered scope addition was rejected';
 assert public.contract_scope_addition_valid(source,jsonb_set(replacement,'{agreement2027,paymentSchedules,1,subtotal}','385')) is false,
  'A scope addition rebased the curtain schedule on the full total';
 -- Removing a priced skylight changes only the residential portion.
 line:=jsonb_build_object('opening',jsonb_build_object('id',skylight,'opening_type','Skylight','width',100,'height',100,'quantity',1),
  'system',jsonb_build_object('id','skylight:'||skylight,'name','Skylight','unit','item','rate',5,'quantity',1,'total',5),
  'glass',null,'extras','[]'::jsonb,'total',5);
 next_quote:=quote||jsonb_build_object('lines',(quote->'lines')||jsonb_build_array(line),'total',385,
  'discount',jsonb_build_object('percent',5,'subtotal',405,'amount',20));
 source_with_skylight:=source||jsonb_build_object('quotation',next_quote,'agreement2027',agreement||jsonb_build_object(
  'total',385,'openingSpecifications',jsonb_build_array(jsonb_build_object('openingId',skylight)),
  'paymentSchedules',public.hybered_payment_schedules(next_quote)));
 next_quote:=quote||jsonb_build_object('version',2,'createdAt','2026-12-14T09:00:00Z','preparedBy',actor,'excludedOpeningIds',jsonb_build_array(skylight));
 replacement:=public.clear_contract_document_signatures(source_with_skylight)-'approvedAt';
 changed_agreement:=replacement->'agreement2027';
 changed_agreement:=jsonb_set(changed_agreement,'{fields,projectApprovalDate}','""')||jsonb_build_object('total',380,
  'amountInWords','قيمة الاختبار المعدلة','openingSpecifications','[]'::jsonb,'paymentSchedule','[]'::jsonb,
  'paymentSchedules',public.hybered_payment_schedules(next_quote));
 replacement:=replacement||jsonb_build_object('number','HYBERED-REMOVED','createdAt','2026-12-14T09:00:00Z','createdBy',actor,
  'quotation',next_quote,'agreement2027',changed_agreement);
 assert public.skylight_removal_contract_valid(source_with_skylight,replacement),'A valid Hybered skylight removal was rejected';
 assert public.skylight_removal_contract_valid(source_with_skylight,jsonb_set(replacement,'{agreement2027,paymentSchedules,0,subtotal}','380')) is false,
  'A skylight removal rebased the residential schedule on the full total';
end;
$hybered_revision_fixtures$;
rollback;
