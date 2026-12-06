-- Isolated fixtures only. The caller must apply the reviewed migration and run
-- this whole script on one connection; every fixture/write is rolled back.
begin;
select set_config('request.jwt.claim.role','service_role',true);
do $$
declare
 administrator uuid:=gen_random_uuid(); indoor uuid:=gen_random_uuid(); foreign_indoor uuid:=gen_random_uuid();
 branch_manager uuid:=gen_random_uuid(); inactive uuid:=gen_random_uuid(); outdoor uuid:=gen_random_uuid();
 target uuid:=gen_random_uuid(); unsigned_target uuid:=gen_random_uuid(); only_sky_target uuid:=gen_random_uuid(); customer uuid;
 window_id uuid:=gen_random_uuid(); sky_a uuid:=gen_random_uuid(); sky_b uuid:=gen_random_uuid(); previously_removed uuid:=gen_random_uuid();
 window_line jsonb; sky_a_line jsonb; sky_b_line jsonb; quote jsonb; contract jsonb; candidate jsonb; second_candidate jsonb; empty_candidate jsonb;
 original_flow jsonb; original_project jsonb; original_history jsonb; original_finance jsonb;
 saved public.contract_document_revisions; second_saved public.contract_document_revisions; zero_saved public.contract_document_revisions;
 first_signed public.contract_document_revisions; invalid jsonb; employee uuid; created_time text:=to_char(now() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
 unified_source jsonb; unified_candidate jsonb; source_revision integer;
begin
 insert into auth.users(id,email) values
  (administrator,administrator||'@example.invalid'),(indoor,indoor||'@example.invalid'),
  (foreign_indoor,foreign_indoor||'@example.invalid'),(branch_manager,branch_manager||'@example.invalid'),
  (inactive,inactive||'@example.invalid'),(outdoor,outdoor||'@example.invalid');
 update public.profiles set role='Admin',is_active=true,status='Active' where id=administrator;
 update public.profiles set role='Indoor Sales',branch='Karkh',is_active=true,status='Active' where id=indoor;
 update public.profiles set role='Indoor Sales',branch='Rasafa',is_active=true,status='Active' where id=foreign_indoor;
 update public.profiles set role='Branch Manager',branch='Karkh',is_active=true,status='Active' where id=branch_manager;
 update public.profiles set role='Admin',is_active=false,status='Inactive' where id=inactive;
 update public.profiles set role='Outdoor Sales',branch='Karkh',is_active=true,status='Active' where id=outdoor;
 insert into public.clients(client_name,mobile,created_by) values('Skylight revision fixture','00000000000',administrator) returning id into customer;
 insert into public.projects(id,client_id,project_name,project_number,created_by,branch,structure_readiness,sales_status,status)
 values(target,customer,'Signed Skylight revision fixture','SKY-REV-'||target,administrator,'Karkh','ready','contract_signed','Contract'),
  (unsigned_target,customer,'Unsigned Skylight revision fixture','SKY-REV-'||unsigned_target,administrator,'Karkh','ready','contract_generated','Contract'),
  (only_sky_target,customer,'Only Skylights fixture','SKY-REV-'||only_sky_target,administrator,'Karkh','ready','contract_signed','Contract');
 window_line:=jsonb_build_object('opening',jsonb_build_object('id',window_id,'opening_type','Window','width',100,'height',100,'quantity',1),
  'system',jsonb_build_object('id','window-system','name','Saved system','rate',300000,'quantity',1,'unit','sqm','total',300000),
  'glass',jsonb_build_object('id','glass','name','Saved glass','rate',50000,'quantity',1,'unit','sqm','total',50000),
  'extras',jsonb_build_array(jsonb_build_object('id','accessory','name','Saved accessory','rate',25000,'quantity',1,'unit','item','total',25000)),
  'area',1,'total',375000);
 sky_a_line:=jsonb_build_object('opening',jsonb_build_object('id',sky_a,'opening_type','Skylight','width',200,'height',150,'quantity',2),
  'system',jsonb_build_object('id','skylight:'||sky_a,'name','Skylight','rate',200000,'quantity',2,'unit','item','total',400000,'rateSource','quotation'),
  'glass',null,'extras','[]'::jsonb,'area',6,'total',400000);
 sky_b_line:=jsonb_build_object('opening',jsonb_build_object('id',sky_b,'opening_type','Skylight','width',100,'height',100,'quantity',1),
  'system',jsonb_build_object('id','skylight:'||sky_b,'name','Skylight','rate',250000,'quantity',1,'unit','item','total',250000,'rateSource','quotation'),
  'glass',null,'extras','[]'::jsonb,'area',1,'total',250000);
 quote:=jsonb_build_object('lines',jsonb_build_array(window_line,sky_a_line,sky_b_line),'total',1282500,'currency','IQD','version',4,
  'createdAt','2026-11-15T08:00:00Z','preparedBy',administrator,'excludedOpeningIds',jsonb_build_array(previously_removed),
  'discount',jsonb_build_object('percent',5,'subtotal',1350000,'amount',67500),
  'catalogSpecificationSelections',jsonb_build_array(jsonb_build_object('productKey','saved-selection','specificationId',null)),
  'facadeMeasurements','[]'::jsonb,'pricingPolicy',jsonb_build_object('curtainWallMinimumRate',1),
  'additionalItems',jsonb_build_array(jsonb_build_object('id','quotation-service-diecut','name','Diecut','unit','item','rate',150000,'quantity',2,'total',300000,'projectAddon',true),
   jsonb_build_object('id','standalone','name','Saved standalone','unit','item','rate',20000,'quantity',1,'total',20000,
    'extras',jsonb_build_array(jsonb_build_object('id','standalone-extra','name','Saved extra','unit','item','rate',5000,'quantity',1,'total',5000)))));
 contract:=jsonb_build_object('number','CT-SKY-ORIGINAL','createdAt','2026-11-15T08:00:00Z','createdBy',administrator,'approvedAt','2026-11-15T08:00:00Z',
  'quotation',quote,'template','residential','client',jsonb_build_object('name','Saved client','mobile','000'),
  'project',jsonb_build_object('name','Saved project','number','Saved reference','address','Saved address'),
  'terms',jsonb_build_array(jsonb_build_object('title','Saved custom term','text','Keep the original payment policy, including custom triggers.')),
  'agreement2027',jsonb_build_object('version','agreement-2027','sourceDocument','عقد اتفاق 2027.pdf','total',1282500,'amountInWords','Original saved amount',
   'readiness',jsonb_build_object('notes',jsonb_build_array('Saved readiness note')),'specificationNotes',jsonb_build_array('Saved specification note'),
   'openingSpecifications',jsonb_build_array(jsonb_build_object('openingId',window_id,'notes','Window specification'),
    jsonb_build_object('openingId',sky_a,'notes','First Skylight specification'),jsonb_build_object('openingId',sky_b,'notes','Second Skylight specification')),
   'paymentSchedule',jsonb_build_array(jsonb_build_object('id','first','label','Saved first','percent',50,'amount',641250,'trigger','Saved first trigger'),
    jsonb_build_object('id','final','label','Saved final','percent',50,'amount',641250,'trigger','Saved final trigger')),
   'fields',jsonb_build_object('clientLegalName','Saved legal name','projectApprovalDate','2026-11-15',
    'companyRepresentativeName','Saved representative','companyRepresentativeDate','2026-11-15','companyRepresentativeSignature','OLD_COMPANY_SIGNATURE',
    'approvals',jsonb_build_object('salesEngineer',jsonb_build_object('name','Saved employee','date','2026-11-15','signature','OLD_EMPLOYEE_SIGNATURE')))));
 insert into public.sales_workflows(project_id,revision,stage,quotation,contract,evidence,signed_at,accepted_by,accepted_at)
 values(target,8,'signed',quote,contract,'{"method":"hard_copy","signer":"Original signer"}',now(),null,null),
  (unsigned_target,4,'contract',quote,contract,null,null,null,null);
 perform public.confirm_finance_first_payment(target,8,100000,administrator);
 update public.sales_workflows set stage='operations',accepted_by=administrator,accepted_at=now() where project_id=target;
 update public.projects set sales_status='transferred_to_operations',status='Production' where id=target;
 select revision into source_revision from public.sales_workflows where project_id=target;
 select to_jsonb(f) into original_flow from public.sales_workflows f where project_id=target;
 select to_jsonb(p) into original_project from public.projects p where id=target;
 select coalesce(jsonb_agg(to_jsonb(h) order by version),'[]') into original_history from public.quotation_revisions h where project_id=target;
 select coalesce(jsonb_agg(to_jsonb(p)),'[]') into original_finance from public.finance_first_payments p where project_id=target;
 candidate:=public.clear_contract_document_signatures(contract)||jsonb_build_object('number','Client proposed number','createdAt',created_time,'createdBy',indoor);
 candidate:=jsonb_set(candidate,'{agreement2027,fields,projectApprovalDate}','""');
 candidate:=jsonb_set(candidate,'{quotation}',quote||jsonb_build_object('lines',jsonb_build_array(window_line,sky_b_line),'version',5,'createdAt',created_time,'preparedBy',indoor,
  'excludedOpeningIds',jsonb_build_array(previously_removed,sky_a),'total',902500,'discount',jsonb_build_object('percent',5,'subtotal',950000,'amount',47500)));
 candidate:=jsonb_set(candidate,'{agreement2027}',(candidate->'agreement2027')||jsonb_build_object('total',902500,'amountInWords','Revised amount in words',
  'openingSpecifications',jsonb_build_array(contract#>'{agreement2027,openingSpecifications,0}',contract#>'{agreement2027,openingSpecifications,2}'),
  'paymentSchedule',jsonb_build_array(jsonb_build_object('id','first','label','Saved first','percent',50,'amount',451250,'trigger','Saved first trigger'),
   jsonb_build_object('id','final','label','Saved final','percent',50,'amount',451250,'trigger','Saved final trigger'))));
 assert public.skylight_removal_contract_valid(contract,candidate),'Valid saved-price removal was rejected';
 assert public.skylight_removal_contract_valid(jsonb_set(contract,'{quotation}',quote-'version'),jsonb_set(candidate,'{quotation,version}','2')),
  'A historical quotation without an explicit version was rejected';
 assert not public.contract_document_content_valid(contract,candidate,'opening_schedule'),'Legacy opening schedule validation was weakened';
 assert not public.contract_document_content_valid(contract,candidate,'client_name_correction'),'Legacy name correction validation was weakened';
 unified_source:=contract||jsonb_build_object('template','unified','agreement2027',(contract->'agreement2027')||jsonb_build_object('paymentSchedule','[]'::jsonb,
  'paymentSchedules',jsonb_build_array(
   jsonb_build_object('id','residential','label','Saved residential policy','stages',contract#>'{agreement2027,paymentSchedule}'),
   jsonb_build_object('id','commercial','label','Saved commercial policy','stages','[{"id":"a","percent":25,"amount":320625},{"id":"b","percent":25,"amount":320625},{"id":"c","percent":25,"amount":320625},{"id":"d","percent":15,"amount":192375},{"id":"e","percent":10,"amount":128250}]'::jsonb))));
 unified_candidate:=candidate||jsonb_build_object('template','unified','agreement2027',(candidate->'agreement2027')||jsonb_build_object('paymentSchedule','[]'::jsonb,
  'paymentSchedules',jsonb_build_array(
   jsonb_build_object('id','residential','label','Saved residential policy','stages',candidate#>'{agreement2027,paymentSchedule}'),
   jsonb_build_object('id','commercial','label','Saved commercial policy','stages','[{"id":"a","percent":25,"amount":225625},{"id":"b","percent":25,"amount":225625},{"id":"c","percent":25,"amount":225625},{"id":"d","percent":15,"amount":135375},{"id":"e","percent":10,"amount":90250}]'::jsonb))));
 assert public.skylight_removal_contract_valid(unified_source,unified_candidate),'Saved dual payment policies were not preserved';
 assert not public.skylight_removal_contract_valid(unified_source,jsonb_set(unified_candidate,'{agreement2027,paymentSchedules,1,label}','"New commercial policy"'));
 assert not public.skylight_removal_contract_valid(jsonb_set(contract,'{quotation,total}','1'),candidate),'Malformed source total was silently repaired';
 for invalid in select value from jsonb_array_elements(jsonb_build_array(
  jsonb_set(candidate,'{quotation,lines,0,system,rate}','1'),jsonb_set(candidate,'{quotation,additionalItems,0,quantity}','3'),
  jsonb_set(candidate,'{quotation,total}','1'),jsonb_set(candidate,'{quotation,discount,amount}','1'),
  jsonb_set(candidate,'{quotation,catalogSpecificationSelections}','[]'),jsonb_set(candidate,'{quotation,pricingPolicy,curtainWallMinimumRate}','2'),
  jsonb_set(candidate,'{client,name}','"Different client"'),jsonb_set(candidate,'{project,name}','"Different project"'),
  jsonb_set(candidate,'{terms}','[]'),jsonb_set(candidate,'{template}','"commercial"'),
  jsonb_set(candidate,'{agreement2027,paymentSchedule,0,trigger}','"Different trigger"'),
  jsonb_set(candidate,'{agreement2027,paymentSchedule,0,amount}','1'),
  jsonb_set(candidate,'{agreement2027,fields,projectApprovalDate}','"2026-11-15"'),
  jsonb_set(candidate,'{agreement2027,fields,approvals,salesEngineer,signature}','"REUSED_SIGNATURE"'),
  jsonb_set(candidate,'{quotation,excludedOpeningIds}',jsonb_build_array(sky_a,previously_removed)),
  jsonb_set(candidate,'{quotation,version}','4'),candidate||jsonb_build_object('approvedAt',created_time))) loop
  assert not public.skylight_removal_contract_valid(contract,invalid),'An unrelated change was accepted';
 end loop;
 foreach employee in array array[foreign_indoor,branch_manager,inactive,outdoor] loop
  begin
   perform public.create_skylight_removal_revision(target,source_revision,null,array[sky_a],candidate,employee);
   raise exception using errcode='ZX001',message='Unauthorized employee created a Skylight scope revision';
  exception when insufficient_privilege then null; end;
 end loop;
 begin
  perform public.create_skylight_removal_revision(unsigned_target,4,null,array[sky_a],candidate,indoor);
  raise exception using errcode='ZX001',message='Unsigned source accepted';
 exception when invalid_parameter_value then null; end;
 begin
  perform public.create_skylight_removal_revision(target,source_revision-1,null,array[sky_a],candidate,indoor);
  raise exception using errcode='ZX001',message='Stale workflow revision accepted';
 exception when serialization_failure then null; end;
 begin
  perform public.create_skylight_removal_revision(target,source_revision,null,array[window_id],candidate,indoor);
  raise exception using errcode='ZX001',message='A Window was removed through the Skylight action';
 exception when invalid_parameter_value then null; end;
 begin
  perform public.create_skylight_removal_revision(target,source_revision,null,array[sky_a,sky_a],candidate,indoor);
  raise exception using errcode='ZX001',message='Duplicate removal IDs accepted';
 exception when invalid_parameter_value then null; end;
 saved:=public.create_skylight_removal_revision(target,source_revision,null,array[sky_a],candidate,indoor);
 assert saved.status='pending_approval' and saved.revision=1 and saved.document_revision=1 and saved.revision_reason='skylight_removal';
 assert saved.source_contract=contract and saved.source_signed_at is not null;
 assert saved.contract->>'number'='CT-SKY-ORIGINAL-R1' and saved.contract#>>'{quotation,total}'='902500';
 assert saved.approved_at is null and saved.approved_by is null and saved.signed_at is null and saved.evidence is null;
 assert saved.contract#>'{quotation,additionalItems}'=quote->'additionalItems';
 assert saved.contract#>>'{agreement2027,fields,approvals,salesEngineer,name}'='Saved employee';
 begin
  perform public.create_skylight_removal_revision(target,source_revision,null,array[sky_a],candidate,indoor);
  raise exception using errcode='ZX001',message='A parallel unfinished revision was accepted';
 exception when invalid_parameter_value then null; end;
 begin
  perform public.sign_contract_document_revision(saved.id,1,'{"method":"hard_copy","signer":"New signer","confirmed":true}',indoor);
  raise exception using errcode='ZX001',message='Original approval reused';
 exception when invalid_parameter_value then null; end;
 begin
  perform public.rename_project_client(target,indoor,'Changed name','Skylight revision fixture');
  raise exception using errcode='ZX001',message='Name correction resurrected removed scope';
 exception when invalid_parameter_value then null; end;
 begin
  perform public.create_contract_document_revision(target,source_revision,administrator);
  raise exception using errcode='ZX001',message='Opening schedule copy resurrected removed scope';
 exception when invalid_parameter_value then null; end;
 saved:=public.approve_contract_document_revision(saved.id,1,indoor);
 saved:=public.sign_contract_document_revision(saved.id,2,'{"method":"hard_copy","signer":"New signer","confirmed":true}',indoor);
 assert saved.status='signed' and saved.revision=3 and saved.approved_by=indoor and saved.evidence->>'signer'='New signer';
 first_signed:=saved;
 begin
  perform public.discard_skylight_removal_revision(saved.id,3,indoor);
  raise exception using errcode='ZX001',message='A signed Skylight amendment was discarded';
 exception when invalid_parameter_value then null; end;
 second_candidate:=saved.contract||jsonb_build_object('createdAt',created_time,'createdBy',indoor);
 second_candidate:=jsonb_set(second_candidate,'{quotation}',(second_candidate->'quotation')||jsonb_build_object('lines',jsonb_build_array(window_line),
  'version',6,'total',665000,'discount',jsonb_build_object('percent',5,'subtotal',700000,'amount',35000),
  'excludedOpeningIds',jsonb_build_array(previously_removed,sky_a,sky_b)));
 second_candidate:=jsonb_set(second_candidate,'{agreement2027}',(second_candidate->'agreement2027')||jsonb_build_object('total',665000,'amountInWords','Second revised amount',
  'openingSpecifications',jsonb_build_array(contract#>'{agreement2027,openingSpecifications,0}'),
  'paymentSchedule',jsonb_build_array(jsonb_build_object('id','first','label','Saved first','percent',50,'amount',332500,'trigger','Saved first trigger'),
   jsonb_build_object('id','final','label','Saved final','percent',50,'amount',332500,'trigger','Saved final trigger'))));
 begin
  perform public.create_skylight_removal_revision(target,source_revision,null,array[sky_b],second_candidate,indoor);
  raise exception using errcode='ZX001',message='Original source accepted after a signed revision';
 exception when serialization_failure then null; end;
 second_saved:=public.create_skylight_removal_revision(target,source_revision,saved.id,array[sky_b],second_candidate,indoor);
 assert second_saved.source_contract=first_signed.contract and second_saved.document_revision=2;
 assert second_saved.contract->>'number'='CT-SKY-ORIGINAL-R2' and second_saved.contract#>>'{quotation,total}'='665000';
 assert second_saved.status='pending_approval' and second_saved.approved_at is null;
 foreach employee in array array[foreign_indoor,branch_manager,inactive,outdoor] loop
  begin
   perform public.discard_skylight_removal_revision(second_saved.id,1,employee);
   raise exception using errcode='ZX001',message='Unauthorized employee discarded a Skylight revision';
  exception when insufficient_privilege then null; end;
 end loop;
 begin
  perform public.discard_skylight_removal_revision(second_saved.id,2,indoor);
  raise exception using errcode='ZX001',message='A stale Skylight revision was discarded';
 exception when serialization_failure then null; end;
 second_saved:=public.approve_contract_document_revision(second_saved.id,1,indoor);
 second_saved:=public.discard_skylight_removal_revision(second_saved.id,2,indoor);
 assert second_saved.superseded_at is not null and second_saved.status='approved' and second_saved.revision=3;
 begin
  perform public.sign_contract_document_revision(second_saved.id,3,'{"method":"hard_copy","signer":"New signer","confirmed":true}',indoor);
  raise exception using errcode='ZX001',message='A discarded Skylight revision was signed';
 exception when invalid_parameter_value then null; end;
 second_saved:=public.create_skylight_removal_revision(target,source_revision,first_signed.id,array[sky_b],second_candidate,indoor);
 assert second_saved.document_revision=3 and second_saved.status='pending_approval' and second_saved.contract->>'number'='CT-SKY-ORIGINAL-R3';
 second_saved:=public.approve_contract_document_revision(second_saved.id,1,indoor);
 second_saved:=public.sign_contract_document_revision(second_saved.id,2,'{"method":"hard_copy","signer":"Second signer","confirmed":true}',indoor);
 assert (select to_jsonb(f)=original_flow from public.sales_workflows f where project_id=target),'Original workflow/Finance references changed';
 assert (select to_jsonb(p)=original_project from public.projects p where id=target),'Original project/Operations handoff changed';
 assert (select coalesce(jsonb_agg(to_jsonb(h) order by version),'[]')=original_history from public.quotation_revisions h where project_id=target),'Original quotation history changed';
 assert (select coalesce(jsonb_agg(to_jsonb(p)),'[]')=original_finance from public.finance_first_payments p where project_id=target),'Original payment receipts changed';
 assert (select r.contract=first_signed.contract and r.evidence=first_signed.evidence from public.contract_document_revisions r where id=first_signed.id),'Signed revision was overwritten';

 -- Name corrections compose with the latest signed reduced scope, so changing
 -- a client name after an amendment never restores the original Skylights.
 perform public.rename_project_client(target,indoor,'Renamed fixture client','Skylight revision fixture');
 select * into saved from public.contract_document_revisions where project_id=target and revision_reason='client_name_correction' and superseded_at is null order by document_revision desc limit 1;
 assert saved.source_contract=second_saved.contract and saved.contract->'quotation'=second_saved.contract->'quotation';
 assert saved.contract#>>'{client,name}'='Renamed fixture client' and saved.contract#>>'{quotation,total}'='665000';
 begin
  perform public.discard_skylight_removal_revision(saved.id,1,indoor);
  raise exception using errcode='ZX001',message='A non-Skylight revision was discarded';
 exception when invalid_parameter_value then null; end;
 perform public.rename_project_client(target,indoor,'Renamed fixture again','Renamed fixture client');
 assert (select superseded_at is not null from public.contract_document_revisions where id=saved.id),'An obsolete name correction was not superseded';
 select * into saved from public.contract_document_revisions where project_id=target and revision_reason='client_name_correction' and superseded_at is null order by document_revision desc limit 1;
 assert saved.source_contract=second_saved.contract and saved.contract->'quotation'=second_saved.contract->'quotation';
 assert saved.contract#>>'{client,name}'='Renamed fixture again';

 -- Removing the last Skylight is an independent zero-valued amendment, with
 -- the original positive signed order retained for Finance/Operations.
 quote:=jsonb_build_object('lines',jsonb_build_array(sky_a_line,sky_b_line),'total',650000,'currency','IQD','version',1,'createdAt','2026-11-15T08:00:00Z','preparedBy',administrator);
 contract:=(contract-'agreement2027')||jsonb_build_object('number','CT-ONLY-SKY','quotation',quote);
 insert into public.sales_workflows(project_id,revision,stage,quotation,contract,evidence,signed_at)
 values(only_sky_target,3,'signed',quote,contract,'{"method":"hard_copy","signer":"Original signer"}',now());
 empty_candidate:=public.clear_contract_document_signatures(contract)||jsonb_build_object('createdAt',created_time,'createdBy',indoor,
  'quotation',quote||jsonb_build_object('lines','[]'::jsonb,'total',0,'version',2,'createdAt',created_time,'preparedBy',indoor,'excludedOpeningIds',jsonb_build_array(sky_b,sky_a)));
 zero_saved:=public.create_skylight_removal_revision(only_sky_target,3,null,array[sky_b,sky_a],empty_candidate,indoor);
 assert zero_saved.contract#>'{quotation,lines}'='[]'::jsonb and zero_saved.contract#>>'{quotation,total}'='0';
 zero_saved:=public.approve_contract_document_revision(zero_saved.id,1,indoor);
 zero_saved:=public.sign_contract_document_revision(zero_saved.id,2,'{"method":"hard_copy","signer":"Zero amendment signer","confirmed":true}',indoor);
 assert zero_saved.status='signed';
 assert (select f.contract->>'number'='CT-ONLY-SKY' and f.quotation->>'total'='650000' from public.sales_workflows f where project_id=only_sky_target);

 -- Rounding uses saved percentages, including the last-stage IQD remainder.
 assert public.skylight_revision_payment_stages('[{"percent":50,"amount":5},{"percent":50,"amount":5}]',3)='[{"percent":50,"amount":2},{"percent":50,"amount":1}]';
 assert public.skylight_revision_payment_stages('[{"percent":25,"amount":5},{"percent":25,"amount":5}]',3) is null;
 assert not has_function_privilege('anon','public.create_skylight_removal_revision(uuid,integer,uuid,uuid[],jsonb,uuid)','EXECUTE');
 assert not has_function_privilege('authenticated','public.create_skylight_removal_revision(uuid,integer,uuid,uuid[],jsonb,uuid)','EXECUTE');
 assert has_function_privilege('service_role','public.create_skylight_removal_revision(uuid,integer,uuid,uuid[],jsonb,uuid)','EXECUTE');
 assert not has_function_privilege('anon','public.discard_skylight_removal_revision(uuid,integer,uuid)','EXECUTE');
 assert not has_function_privilege('authenticated','public.discard_skylight_removal_revision(uuid,integer,uuid)','EXECUTE');
 assert has_function_privilege('service_role','public.discard_skylight_removal_revision(uuid,integer,uuid)','EXECUTE');
 assert not has_function_privilege('service_role','public.skylight_removal_contract_valid(jsonb,jsonb)','EXECUTE');
 assert not has_table_privilege('service_role','public.contract_document_revisions','INSERT');
 assert not has_table_privilege('service_role','public.contract_document_revisions','UPDATE');
 assert not has_table_privilege('service_role','public.contract_document_revisions','DELETE');
end;
$$;
rollback;
