-- Synthetic actors/projects only. The guarded runner always rolls back this fixture.
begin;
create function pg_temp.shared_reference_registration(actor uuid,branch text)
returns jsonb language sql as $$
 select jsonb_build_object('client',jsonb_build_object('clientName','Synthetic shared-reference fixture','clientType','individual','mobile','00000000000'),
  'project',jsonb_build_object('address','Synthetic fixture site','structureReadiness','ready','branch',branch,
    'buildingType','villa_house','assignedOutdoorSalesId',actor));
$$;
create function pg_temp.shared_reference_quote(actor uuid,skylight uuid default null,price numeric default 500000)
returns jsonb language sql as $$
 select jsonb_build_object('currency','IQD','total',price,'version',1,'createdAt',now(),'preparedBy',actor,
  'additionalItems',case when price>0 then jsonb_build_array(jsonb_build_object('id','fixture-service','name','Synthetic installation',
    'unit','item','rate',price,'quantity',1,'total',price)) else '[]'::jsonb end,
  'lines',case when skylight is null then '[]'::jsonb else jsonb_build_array(jsonb_build_object(
    'opening',jsonb_build_object('id',skylight,'opening_type','Skylight','opening_direction',null,'floor','Ground',
      'room','Hall','width',100,'height',200,'quantity',1,'has_arch',false,'has_roller_shutter',false),
    'system',jsonb_build_object('id','skylight:'||skylight::text,'name','Skylight','unit','item','rateSource','quotation','rate',0,'quantity',1,'total',0,'pricePending',true),
    'glass',null,'extras','[]'::jsonb,'area',2,'total',0)) end);
$$;
create function pg_temp.shared_reference_contract(actor uuid,project_id uuid,quote jsonb)
returns jsonb language plpgsql as $$
declare site public.projects; reference_value text; office_name text; clauses jsonb; agreement jsonb; result jsonb;
begin
 select * into site from public.projects where id=project_id;
 if site.reference_scheme='shared-v1' then
  reference_value:=public.shared_project_document_number(project_id,(quote->>'referenceCopy')::integer);
  select office into office_name from public.shared_project_references where shared_project_references.project_id=shared_reference_contract.project_id;
 else reference_value:='CT-SYNTHETIC-'||project_id::text; office_name:=site.branch; end if;
 select jsonb_agg(jsonb_build_object('title','Clause '||n,'text','Synthetic reviewed clause '||n) order by n) into clauses from generate_series(1,19) n;
 agreement:=jsonb_build_object('version','agreement-2027','sourceDocument','عقد اتفاق 2027.pdf','documentLayout','source-pdf-2027',
  'selectedProductsOnly',true,'compactLayout',true,'fields',jsonb_build_object('clientLegalName','Synthetic client','projectApprovalDate',''),
  'openingSpecifications','[]'::jsonb,'readiness','{}'::jsonb,'specificationNotes','[]'::jsonb,'amountInWords','قيمة اختبار',
  'total',quote->'total','paymentSchedule','[]'::jsonb,'paymentSchedules',public.hybered_payment_schedules(quote));
 result:=jsonb_build_object('number',reference_value,'template','hybered','createdAt',now(),'createdBy',actor,'branch',office_name,
  'client',jsonb_build_object('name','Synthetic client'),'project',jsonb_build_object('number',site.project_number,'name',site.project_name,'branch',site.branch),
  'terms',clauses,'agreement2027',agreement);
 if site.reference_scheme='shared-v1' then
  result:=result||jsonb_build_object('referenceCopy',quote->'referenceCopy');
  result:=jsonb_set(result,'{project,reference_scheme}','"shared-v1"');
 end if;
 return result;
end;
$$;

do $shared_reference_registration_fixtures$
declare actor uuid:=md5('shared-reference-karkh')::uuid; rasafa uuid:=md5('shared-reference-rasafa')::uuid;
 duaa_like uuid:=md5('shared-reference-own-karkh')::uuid; outdoor uuid:=md5('shared-reference-outdoor')::uuid;
 admin uuid:=md5('shared-reference-admin')::uuid; engineer uuid:=md5('shared-reference-engineer')::uuid;
 najaf uuid:=md5('shared-reference-najaf')::uuid; person uuid; saved jsonb; legacy_saved jsonb; prior bigint; client uuid;
 project_id uuid:=md5('shared-reference-primary-project')::uuid; period_key text:=to_char(now() at time zone 'Asia/Baghdad','YYYYMM');
 payload jsonb; expected text; record_number integer:=0;
begin
 perform set_config('request.jwt.claims','{"role":"service_role"}',true);
 perform set_config('request.jwt.claim.role','service_role',true);
 perform set_config('request.jwt.claim.sub','',true);
 assert public.shared_project_reference_ready(),'The inactive schema is not ready';
 assert not public.shared_project_references_enabled(),'Schema installation activated numbering';
 assert (select last_sequence=4051 and not enabled from public.shared_project_reference_counter where reference_scheme='shared-v1');
 foreach person in array array[actor,rasafa,duaa_like,outdoor,admin,engineer,najaf] loop
  insert into auth.users(id,email) values(person,person||'@example.invalid');
  update public.profiles set full_name='Synthetic shared-reference actor',is_active=true,status='Active',
   role=case when person=admin then 'Admin'::public.app_role when person=outdoor then 'Outdoor Sales'::public.app_role
     when person=engineer then 'Project Engineer'::public.app_role else 'Indoor Sales'::public.app_role end,
   branch=case when person in(rasafa,duaa_like,admin) then 'Rasafa' when person=najaf then 'Najaf' else 'Karkh' end,
   indoor_own_karkh_projects=person=duaa_like,
   outdoor_rotation_start_branch=case when person=outdoor then case when extract(day from now() at time zone 'Asia/Baghdad')<=15 then 'Rasafa' else 'Karkh' end else null end
   where id=person;
 end loop;
 legacy_saved:=public.sync_field_change(md5('shared-reference-legacy-operation')::uuid,actor,md5('shared-reference-legacy-project')::uuid,
  'register',pg_temp.shared_reference_registration(actor,'Karkh'),now(),null);
 assert legacy_saved->>'project_number' like 'PRJ-%','Inactive rollout did not retain legacy registration';
 assert not legacy_saved ? 'reference_scheme','An inactive registration claimed the shared scheme';
 assert not exists(select 1 from public.shared_project_references),'Inactive registration allocated a filing number';
 update public.shared_project_reference_counter set enabled=true where reference_scheme='shared-v1';
 payload:=pg_temp.shared_reference_registration(actor,'Karkh');
 saved:=public.sync_field_change(md5('shared-reference-first-operation')::uuid,actor,project_id,'register',payload,now(),null);
 expected:='KH-'||period_key||'-4052';
 assert saved->>'project_number'=expected and saved->>'reference_scheme'='shared-v1','The first new reference is not KH year/month 4052';
 assert public.sync_field_change(md5('shared-reference-first-operation')::uuid,actor,project_id,'register',payload,now(),null)=saved,
  'Registration replay changed the allocated reference';
 assert (select last_sequence=4052 from public.shared_project_reference_counter where reference_scheme='shared-v1'),'Replay consumed another base number';
 select client_id into client from public.projects where id=project_id;
 begin
  insert into public.projects(id,client_id,project_name,project_number,created_by,assigned_outdoor_sales_id,branch,building_type,structure_readiness,sales_status,status)
  values(md5('shared-reference-invalid-project')::uuid,client,'Invalid synthetic','FORGED',actor,actor,'Karkh','invalid-building','ready','new_lead','Draft');
  raise exception using errcode='ZX001',message='Invalid registration succeeded';
 exception when check_violation then null; end;
 assert (select last_sequence=4052 from public.shared_project_reference_counter where reference_scheme='shared-v1'),'A failed registration consumed a base number';
 saved:=public.sync_field_change(gen_random_uuid(),rasafa,md5('shared-reference-rasafa-project')::uuid,'register',
  pg_temp.shared_reference_registration(rasafa,'Rasafa')||jsonb_build_object('number','FORGED','reference_scheme','forged'),now(),null);
 assert saved->>'project_number'='RA-'||period_key||'-4053','The global sequence did not continue at Rasafa 4053';
 saved:=public.register_sales_project(duaa_like,pg_temp.shared_reference_registration(duaa_like,'Karkh'));
 assert saved->>'projectNumber'='RA-'||period_key||'-4054' and saved->>'reference_scheme'='shared-v1',
  'Rasafa Indoor own-Karkh work lost its issuing-team code or wrapper metadata';
 saved:=public.register_sales_project(najaf,pg_temp.shared_reference_registration(najaf,'Najaf'));
 assert saved->>'projectNumber'='NAJ-'||period_key||'-4055','Najaf did not share the same global sequence';
 saved:=public.sync_field_change(gen_random_uuid(),outdoor,md5('shared-reference-outdoor-project')::uuid,'register',
  pg_temp.shared_reference_registration(outdoor,'Rasafa'),now(),null);
 assert saved->>'project_number'='RA-'||period_key||'-4056','Outdoor rotation area did not select the responsible issuing office';
 saved:=public.register_sales_project(admin,pg_temp.shared_reference_registration(admin,'Karkh')#-array['project','assignedOutdoorSalesId']);
 assert saved->>'projectNumber'='KH-'||period_key||'-4057','Leadership did not use the effective project office';
 insert into public.projects(id,client_id,project_name,project_number,reference_scheme,created_by,assigned_outdoor_sales_id,branch,structure_readiness,sales_status,status)
 values(md5('shared-reference-forged-project')::uuid,client,'Synthetic forged-number request','RA-190001-999999','forged',actor,actor,'Karkh','ready','new_lead','Draft');
 assert (select project_number='KH-'||period_key||'-4058' and reference_scheme='shared-v1' from public.projects where id=md5('shared-reference-forged-project')::uuid),
  'A forged prefix, period or serial controlled registration';
 begin
  update public.projects set project_number='KH-190001-999999' where id=project_id;
  raise exception using errcode='ZX001',message='The project base reference was mutable';
 exception when insufficient_privilege then null; end;
 begin
  update public.projects set reference_scheme='shared-v1' where id=md5('shared-reference-legacy-project')::uuid;
  raise exception using errcode='ZX001',message='An old project was opted into new numbering';
 exception when insufficient_privilege then null; end;
 assert (select last_sequence=4058 from public.shared_project_reference_counter where reference_scheme='shared-v1');
 assert (select count(*)=7 and count(distinct sequence)=7 and count(distinct base_reference)=7 from public.shared_project_references),
  'The global sequence or project allocation is duplicated';
end;
$shared_reference_registration_fixtures$;

do $shared_reference_document_fixtures$
declare actor uuid:=md5('shared-reference-karkh')::uuid; admin uuid:=md5('shared-reference-admin')::uuid;
 rasafa uuid:=md5('shared-reference-rasafa')::uuid; target uuid:=md5('shared-reference-primary-project')::uuid;
 legacy uuid:=md5('shared-reference-legacy-project')::uuid; skylight uuid:=md5('shared-reference-primary-skylight')::uuid;
 base text; quote jsonb; agreement jsonb; payload jsonb; original jsonb; candidate jsonb; replacement_quote jsonb;
 flow public.sales_workflows; before_flow public.sales_workflows; revision public.contract_document_revisions; repeated public.contract_document_revisions;
 counter_before bigint; evidence jsonb; source jsonb;
begin
 select project_number into base from public.projects where id=target;
 select last_sequence into counter_before from public.shared_project_reference_counter where reference_scheme='shared-v1';
 insert into public.openings(id,project_id,opening_code,floor,room,width,height,quantity,opening_type,opening_direction,site_readiness,created_by,has_arch,has_roller_shutter)
 values(skylight,target,'SYNTHETIC-SHARED-SKYLIGHT','Ground','Hall',100,200,1,'Skylight',null,'ready',actor,false,false);
 quote:=pg_temp.shared_reference_quote(actor,skylight);
 flow:=public.advance_sales_flow(target,'save',0,quote||jsonb_build_object('referenceCopy',999,'number','FORGED'),actor);
 assert flow.quotation->>'number'=base and flow.quotation->'referenceCopy'='1'::jsonb,'Original quotation did not use the shared base';
 before_flow:=flow;
 flow:=public.advance_sales_flow(target,'save',flow.revision,quote,actor);
 assert flow is not distinct from before_flow,'An exact quotation no-op consumed a revision or copy';
 quote:=jsonb_set(jsonb_set(quote,'{additionalItems,0,rate}','500001'),'{additionalItems,0,total}','500001')||jsonb_build_object('total',500001);
 flow:=public.advance_sales_flow(target,'save',flow.revision,quote,actor);
 assert flow.quotation->'referenceCopy'='2'::jsonb and flow.quotation->>'number'=base||'-R2','An amended quotation did not claim copy R2';
 flow:=public.advance_sales_flow(target,'approve',flow.revision,'{}',actor);
 payload:=pg_temp.shared_reference_contract(actor,target,flow.quotation);
 begin
  perform public.advance_sales_flow(target,'contract',flow.revision,jsonb_set(payload,'{number}','"FORGED"'),actor);
  raise exception using errcode='ZX001',message='A forged first contract reference was accepted';
 exception when invalid_parameter_value then null; end;
 flow:=public.advance_sales_flow(target,'contract',flow.revision,payload,actor);
 assert flow.contract->>'number'=base||'-R2' and flow.contract->'referenceCopy'='2'::jsonb,'First contract did not inherit the approved quote copy';
 assert (select current_copy=2 from public.shared_project_references where project_id=target),'Generating the first contract consumed a new copy';
 before_flow:=flow;
 flow:=public.update_agreement_contract(target,flow.revision,flow.contract->'agreement2027',flow.contract->'terms','hybered',actor);
 assert flow is not distinct from before_flow,'An exact unsigned contract no-op consumed a copy';
 agreement:=jsonb_set(flow.contract->'agreement2027','{fields,directPhone}','"00000000000"');
 flow:=public.update_agreement_contract(target,flow.revision,agreement,flow.contract->'terms','hybered',actor);
 assert flow.contract->>'number'=base||'-R3' and flow.contract->'referenceCopy'='3'::jsonb,'Unsigned contract changes did not claim R3';
 -- Reproduce an approved regeneration with a retained, newer unsigned copy.
 update public.sales_workflows set stage='approved' where project_id=target returning * into flow;
 payload:=flow.contract-array['quotation','approvedAt'];
 before_flow:=flow;
 flow:=public.advance_sales_flow(target,'contract',flow.revision,payload,actor);
 assert flow is not distinct from before_flow and flow.contract->>'number'=base||'-R3','Regeneration decreased an unchanged contract copy';
 payload:=jsonb_set(payload,'{terms,0,text}','"Changed synthetic reviewed term"');
 flow:=public.advance_sales_flow(target,'contract',flow.revision,payload,actor);
 assert flow.contract->>'number'=base||'-R4' and flow.contract->'referenceCopy'='4'::jsonb,'Changed regeneration failed to claim R4';
 evidence:=jsonb_build_object('method','digital','signer','Synthetic fixture client',
  'signature','data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9WlrfVkAAAAASUVORK5CYII=');
 flow:=public.advance_sales_flow(target,'sign',flow.revision,evidence,actor);
 original:=flow.contract;
 revision:=public.create_contract_document_revision(target,flow.revision,admin);
 assert revision.contract->>'number'=base||'-R5' and revision.contract->'referenceCopy'='5'::jsonb,'Signed opening-schedule copy did not use the project copy counter';
 repeated:=public.create_contract_document_revision(target,flow.revision,admin);
 assert repeated.id=revision.id and (select current_copy=5 from public.shared_project_references where project_id=target),
  'Idempotent document-copy creation consumed another number';
 evidence:=jsonb_build_object('method','hard_copy','signer','Synthetic fixture client','confirmed',true);
 revision:=public.approve_contract_document_revision(revision.id,revision.revision,actor);
 revision:=public.sign_contract_document_revision(revision.id,revision.revision,evidence,actor);
 source:=revision.contract;
 replacement_quote:=(source->'quotation')||jsonb_build_object('version',(source#>>'{quotation,version}')::integer+1,'createdAt',now(),'preparedBy',actor,
  'additionalItems',(source#>'{quotation,additionalItems}')||jsonb_build_array(jsonb_build_object('id','fixture-extra','name','Synthetic added service','unit','item','rate',1000,'quantity',1,'total',1000)),
  'total',(source#>>'{quotation,total}')::numeric+1000);
 candidate:=public.clear_contract_document_signatures(source)-'approvedAt';
 candidate:=candidate||jsonb_build_object('quotation',replacement_quote,'createdAt',now(),'createdBy',actor);
 agreement:=(candidate->'agreement2027')||jsonb_build_object('total',replacement_quote->'total','amountInWords','قيمة اختبار معدلة',
  'paymentSchedules',public.hybered_payment_schedules(replacement_quote));
 candidate:=jsonb_set(candidate,'{agreement2027}',agreement);
 candidate:=jsonb_set(candidate,'{agreement2027,fields,projectApprovalDate}','""');
 assert public.contract_scope_addition_valid(source,candidate),'Synthetic scope-addition setup is invalid';
 revision:=public.create_contract_scope_addition(target,flow.revision,revision.id,candidate,actor);
 assert revision.contract->>'number'=base||'-R6' and revision.contract->'referenceCopy'='6'::jsonb,'Signed scope addition did not claim R6';
 revision:=public.approve_contract_document_revision(revision.id,revision.revision,actor);
 revision:=public.sign_contract_document_revision(revision.id,revision.revision,evidence,actor);
 source:=revision.contract;
 replacement_quote:=(source->'quotation')||jsonb_build_object('version',(source#>>'{quotation,version}')::integer+1,'createdAt',now(),'preparedBy',actor,'lines','[]'::jsonb,
  'excludedOpeningIds',jsonb_build_array(skylight));
 candidate:=public.clear_contract_document_signatures(source)-'approvedAt';
 candidate:=candidate||jsonb_build_object('quotation',replacement_quote,'createdAt',now(),'createdBy',actor);
 candidate:=jsonb_set(candidate,'{agreement2027,fields,projectApprovalDate}','""');
 assert public.skylight_removal_contract_valid(source,candidate),'Synthetic Skylight-removal setup is invalid';
 revision:=public.create_skylight_removal_revision(target,flow.revision,revision.id,array[skylight],candidate,actor);
 assert revision.contract->>'number'=base||'-R7' and revision.contract->'referenceCopy'='7'::jsonb,'Signed Skylight removal did not claim R7';
 revision:=public.approve_contract_document_revision(revision.id,revision.revision,actor);
 revision:=public.sign_contract_document_revision(revision.id,revision.revision,evidence,actor);
 assert revision.status='signed','The stamped Skylight-removal copy could not be approved and signed';
 assert (select contract=original from public.sales_workflows where project_id=target),'A signed amendment rewrote the canonical signed contract/Finance identity';
 assert (select project_number=base from public.projects where id=target),'A document copy changed the project base';
 assert (select last_sequence=counter_before from public.shared_project_reference_counter where reference_scheme='shared-v1'),'Copies consumed global base serials';
 -- A new-series project can still change contract type, while legacy projects retain their old references.
 target:=md5('shared-reference-rasafa-project')::uuid;
 quote:=pg_temp.shared_reference_quote(rasafa);
 flow:=public.advance_sales_flow(target,'save',0,quote,rasafa);
 flow:=public.advance_sales_flow(target,'approve',flow.revision,'{}',rasafa);
 payload:=pg_temp.shared_reference_contract(rasafa,target,flow.quotation);
 flow:=public.advance_sales_flow(target,'contract',flow.revision,payload,rasafa);
 assert flow.contract->>'number'=(select project_number from public.projects where id=target),'First-copy contract did not use the bare shared base';
 agreement:=(flow.contract->'agreement2027')-'paymentSchedules';
 agreement:=agreement||jsonb_build_object('paymentSchedule',public.hybered_payment_stages((flow.quotation->>'total')::numeric,'commercial'));
 flow:=public.update_agreement_contract(target,flow.revision,agreement,flow.contract->'terms','commercial',rasafa);
 assert flow.contract->>'number'=(select project_number||'-R2' from public.projects where id=target)
  and flow.contract->'referenceCopy'='2'::jsonb,'Contract-type changes did not claim the next copy';
 flow:=public.advance_sales_flow(legacy,'save',0,pg_temp.shared_reference_quote(actor),actor);
 assert not flow.quotation ? 'referenceCopy' and not flow.quotation ? 'number','A legacy project received new quotation metadata';
 flow:=public.advance_sales_flow(legacy,'approve',flow.revision,'{}',actor);
 payload:=pg_temp.shared_reference_contract(actor,legacy,flow.quotation);
 flow:=public.advance_sales_flow(legacy,'contract',flow.revision,payload,actor);
 assert flow.contract->>'number'=payload->>'number' and not flow.contract ? 'referenceCopy','A legacy contract number changed';
 assert (select reference_scheme is null from public.projects where id=legacy),'The cutover opted an existing project into new numbering';
end;
$shared_reference_document_fixtures$;

do $shared_reference_client_rename_fixtures$
declare actor uuid:=md5('shared-reference-rasafa')::uuid; target uuid:=md5('shared-reference-rasafa-project')::uuid;
 result jsonb; old_client_name text; base text; flow public.sales_workflows; original jsonb;
 revision public.contract_document_revisions; evidence jsonb; prior_rows integer; counter_before bigint;
begin
 select project_number into base from public.projects where id=target;
 select client_name into old_client_name from public.clients where id=(select client_id from public.projects where id=target);
 select last_sequence into counter_before from public.shared_project_reference_counter where reference_scheme='shared-v1';
 result:=public.rename_project_client(target,actor,'Synthetic renamed unsigned client',old_client_name);
 select * into flow from public.sales_workflows where project_id=target;
 select * into revision from public.contract_document_revisions where project_id=target and superseded_at is null order by document_revision desc limit 1;
 assert flow.contract->>'number'=base||'-R3' and flow.contract->'referenceCopy'='3'::jsonb,
  'Unsigned client-name correction left the active contract on its old copy';
 assert revision.contract->>'number'=base||'-R3' and revision.contract->'referenceCopy'='3'::jsonb
  and revision.source_contract=flow.contract,'Unsigned name revision did not reuse the corrected active snapshot and its single copy';
 assert (select current_copy=3 from public.shared_project_references where project_id=target),'Unsigned name correction claimed two copies';
 select count(*) into prior_rows from public.contract_document_revisions where project_id=target;
 result:=public.rename_project_client(target,actor,'Synthetic renamed unsigned client','Synthetic renamed unsigned client');
 assert (select current_copy=3 from public.shared_project_references where project_id=target)
  and (select count(*)=prior_rows from public.contract_document_revisions where project_id=target),
  'An exact unsigned client-name no-op consumed a copy or revision';
 evidence:=jsonb_build_object('method','hard_copy','signer','Synthetic renamed client','confirmed',true);
 revision:=public.approve_contract_document_revision(revision.id,revision.revision,actor);
 revision:=public.sign_contract_document_revision(revision.id,revision.revision,evidence,actor);
 select * into flow from public.sales_workflows where project_id=target;
 assert flow.signed_at is not null and flow.contract->>'number'=base||'-R3',
  'The corrected unsigned contract copy could not be approved and signed';
 original:=flow.contract;
 result:=public.rename_project_client(target,actor,'Synthetic renamed signed client','Synthetic renamed unsigned client');
 select * into revision from public.contract_document_revisions where project_id=target and superseded_at is null order by document_revision desc limit 1;
 assert revision.contract->>'number'=base||'-R4' and revision.contract->'referenceCopy'='4'::jsonb,
  'Signed client-name correction did not claim the next copy';
 assert (select contract=original from public.sales_workflows where project_id=target),
  'Signed client-name correction rewrote the canonical signed contract/Finance identity';
 revision:=public.approve_contract_document_revision(revision.id,revision.revision,actor);
 revision:=public.sign_contract_document_revision(revision.id,revision.revision,evidence,actor);
 assert revision.status='signed','The signed client-name copy could not be approved and signed';
 assert (select contract=original from public.sales_workflows where project_id=target)
  and (select project_number=base from public.projects where id=target),
  'A signed name revision changed the saved signed reference or project base';
 assert (select last_sequence=counter_before from public.shared_project_reference_counter where reference_scheme='shared-v1'),
  'Client-name copies consumed a global project serial';
end;
$shared_reference_client_rename_fixtures$;
-- Append inside the mandatory rollback-only main fixture, before its final rollback.
-- Requires its pg_temp.shared_reference_registration / shared_reference_quote helpers.
-- Uses only newly created synthetic actors/projects/openings. Does not change routing.
-- Main quotation claims copy1; first blank engineer draft claims copy2; completion copy3.
-- Snapshots below were generated and validated by src/lib/skylight-engine/snapshot.ts.

do $shared_reference_skylight_native_fixtures$
declare
 actor uuid:=md5('shared-ref-sky-indoor')::uuid;
 engineer uuid:=md5('shared-ref-sky-engineer')::uuid;
 target uuid:=md5('shared-ref-sky-project')::uuid;
 skylight uuid:=md5('shared-ref-sky-opening')::uuid;
 person uuid; saved jsonb; quote jsonb; base text; sequence_before bigint; sequence_after bigint;
 flow public.sales_workflows; original_flow public.sales_workflows;
 job public.skylight_calculations; draft_job public.skylight_calculations; completed_job public.skylight_calculations;
 versions_before bigint; versions_after bigint; copy_before integer;
 blank_snapshot jsonb:=$blank_snapshot${"engineVersion":"78","project":{"length":14,"width":5,"low":45,"high":60,"fall":"width","sides":[],"opening":"rectangle","cutMode":"equal","paneShape":"rectangle","heightMode":"slope"},"company":{"name":"خبراء الومكس","subtitle":"للألمنيوم والزجاج","logo":"/logos/AlumexLogo.svg","face":6,"bite":1.5,"limit":100,"cap":"all","connectorLength":null,"gasketRuns":1,"pressureRuns":2,"fixGasketRuns":1,"bracketsPerEnd":1,"extraBrackets":0,"screwSpacing":null,"screwOffset":5,"screwsPerConnector":0,"screwsPerBracket":0,"sealant":"transoms","perimeterSealant":true,"waste":0},"prices":{"other":"0","steel":"0","connector":"1.73","mullion":"38.30","transom":"29.80","fix":"15.30","cap":"11.50","cwGasket":"3.00","fixGasket":"1.50","pressureGasket":"1.50","glassRoof":"120.00","glassSides":"120.00","glassFacades":"120.00","brackets":"15.00","sealant":"1.50","screws":"50.00"},"currency":{"currency":"IQD","iqdPerUsd":"","showUsd":true,"showIqd":true},"glassOption":"standard"}$blank_snapshot$::jsonb;
 complete_snapshot jsonb:=$complete_snapshot${"engineVersion":"78","project":{"length":4,"width":3,"low":45,"high":60,"fall":"width","sides":[],"opening":"rectangle","cutMode":"equal","paneShape":"rectangle","heightMode":"slope","screwCount":0},"company":{"name":"خبراء الومكس","subtitle":"للألمنيوم والزجاج","logo":"/logos/AlumexLogo.svg","face":6,"bite":1.5,"limit":100,"cap":"all","connectorLength":null,"gasketRuns":1,"pressureRuns":2,"fixGasketRuns":1,"bracketsPerEnd":1,"extraBrackets":0,"screwSpacing":null,"screwOffset":5,"screwsPerConnector":0,"screwsPerBracket":0,"sealant":"transoms","perimeterSealant":true,"waste":0},"prices":{"other":"0","steel":"0","connector":"1.73","mullion":"38.30","transom":"29.80","fix":"15.30","cap":"11.50","cwGasket":"3.00","fixGasket":"1.50","pressureGasket":"1.50","glassRoof":"120.00","glassSides":"120.00","glassFacades":"120.00","brackets":"15.00","sealant":"1.50","screws":"50.00","curbConcrete":"0","curbCapping":"0","curbFlashing":"0"},"currency":{"currency":"IQD","iqdPerUsd":"1540","showUsd":true,"showIqd":true},"glassOption":"standard"}$complete_snapshot$::jsonb;
 selling_price numeric:=4575063;
 projected_number text; projected_copy integer;
begin
 perform set_config('request.jwt.claims','{"role":"service_role"}',true);
 perform set_config('request.jwt.claim.role','service_role',true);
 perform set_config('request.jwt.claim.sub','',true);
 assert public.shared_project_references_enabled(),'The rollback fixture must enable the new scheme before SKY checks';
 select last_sequence into sequence_before from public.shared_project_reference_counter where reference_scheme='shared-v1';
 foreach person in array array[actor,engineer] loop
  insert into auth.users(id,email) values(person,person||'@example.invalid');
  update public.profiles set full_name='Synthetic shared-ref-sky actor',is_active=true,status='Active',
   role=case when person=engineer then 'Project Engineer'::public.app_role else 'Indoor Sales'::public.app_role end,
   branch='Karkh' where id=person;
 end loop;
 saved:=public.sync_field_change(md5('shared-ref-sky-operation')::uuid,actor,target,'register',
  pg_temp.shared_reference_registration(actor,'Karkh'),now(),null);
 select project_number into base from public.projects where id=target and reference_scheme='shared-v1';
 assert base is not null and saved->>'project_number'=base,'SKY project did not receive its frozen shared base';
 assert (select current_copy=0 from public.shared_project_references where project_id=target),'Registration allocated a document copy';
 select last_sequence into sequence_after from public.shared_project_reference_counter where reference_scheme='shared-v1';
 assert sequence_after=sequence_before+1,'SKY registration did not consume exactly one new project serial';
 -- Fix the synthetic assignment before saving the pending quote, so automatic routing
 -- never targets any existing real employee. Branch enforcement remains active.
 update public.projects set project_engineer_id=engineer where id=target;
 insert into public.openings(id,project_id,opening_code,floor,room,width,height,quantity,opening_type,opening_direction,site_readiness,created_by,has_arch,has_roller_shutter)
 values(skylight,target,'SYNTHETIC-SHARED-REF-SKY','Ground','Hall',100,200,2,'Skylight',null,'ready',actor,false,false);
 quote:=pg_temp.shared_reference_quote(actor,skylight);
 quote:=jsonb_set(jsonb_set(quote,'{lines,0,opening,quantity}','2'),'{lines,0,system,quantity}','2');
 flow:=public.advance_sales_flow(target,'save',0,quote,actor);
 assert flow.quotation->'referenceCopy'='1'::jsonb and flow.quotation->>'number'=base,'Main SKY quotation did not claim copy1';
 original_flow:=flow;
 select * into job from public.skylight_calculations where project_id=target and opening_id=skylight;
 assert job.id is not null and job.status='pending' and job.assigned_to=engineer and job.reference_copy is null,
  'Pending SKY request was not created for the synthetic engineer';
 assert blank_snapshot#>>'{currency,iqdPerUsd}'='' and blank_snapshot#>'{company,connectorLength}'='null'::jsonb,
  'The draft fixture unexpectedly filled required SKY prices or quantities';
 job:=public.save_skylight_calculation(target,skylight,job.revision,flow.revision,blank_snapshot,engineer);
 assert job.status='draft' and job.reference_copy=2 and job.snapshot=blank_snapshot,
  'A genuine blank TBD engineer draft did not persist copy2';
 assert job.selling_price_iqd is null and job.completed_at is null,'A blank draft was incorrectly completed';
 assert (select current_copy=2 from public.shared_project_references where project_id=target),'Blank draft did not claim exactly one copy';
 assert exists(select 1 from public.skylight_calculation_versions where calculation_id=job.id and revision=job.revision
  and status='draft' and reference_copy=2 and snapshot=blank_snapshot),'Draft version lost canonical reference_copy';
 draft_job:=job;
 select count(*) into versions_before from public.skylight_calculation_versions where calculation_id=job.id;
 job:=public.save_skylight_calculation(target,skylight,job.revision,flow.revision,blank_snapshot,engineer);
 assert job is not distinct from draft_job,'Identical blank draft save changed a revision, timestamp, or copy';
 assert (select count(*)=versions_before from public.skylight_calculation_versions where calculation_id=job.id),
  'Identical blank draft save inserted another version';
 assert (select current_copy=2 from public.shared_project_references where project_id=target),'Identical draft save consumed another copy';
 begin
  perform public.complete_skylight_calculation(target,skylight,job.revision,flow.revision,complete_snapshot,engineer,0,'78');
  raise exception using errcode='ZX001',message='Invalid zero-price SKY completion succeeded';
 exception when invalid_parameter_value then null; end;
 assert (select current_copy=2 from public.shared_project_references where project_id=target),'Failed completion consumed a copy';
 assert (select count(*)=versions_before from public.skylight_calculation_versions where calculation_id=job.id),
  'Failed completion inserted another version';
 job:=public.complete_skylight_calculation(target,skylight,job.revision,flow.revision,complete_snapshot,engineer,selling_price,'78');
 assert job.status='completed' and job.reference_copy=3 and job.snapshot=complete_snapshot
  and job.selling_price_iqd=selling_price and job.engine_version='78' and job.completed_by=engineer,
  'Valid engine78 completion lost its canonical price or copy3';
 assert (select current_copy=3 from public.shared_project_references where project_id=target),'Completion did not claim exactly the next copy';
 assert exists(select 1 from public.skylight_calculation_versions where calculation_id=job.id and revision=job.revision
  and status='completed' and reference_copy=3 and selling_price_iqd=selling_price and snapshot=complete_snapshot),
  'Completed version lost canonical reference_copy or price';
 assert job.selling_price_iqd*(job.opening_snapshot->>'quantity')::numeric=selling_price*2,
  'Independent document projection did not apply repeated-opening quantity once';
 select * into flow from public.sales_workflows where project_id=target;
 assert flow is not distinct from original_flow,'Independent SKY completion changed the main quotation or workflow';
 completed_job:=job;
 select count(*) into versions_before from public.skylight_calculation_versions where calculation_id=job.id;
 begin
  perform public.complete_skylight_calculation(target,skylight,job.revision,flow.revision,complete_snapshot,engineer,selling_price,'78');
  raise exception using errcode='ZX001',message='Repeated completion of an already completed SKY job succeeded';
 exception when serialization_failure then null; end;
 select * into job from public.skylight_calculations where id=completed_job.id;
 assert job is not distinct from completed_job,'Repeated completion changed the saved SKY job';
 assert (select count(*)=versions_before from public.skylight_calculation_versions where calculation_id=job.id),
  'Repeated completion inserted another version';
 -- Repeat the same readonly number/copy projection used by engineer document loads.
 for read_pass in 1..3 loop
  select greatest((flow.quotation->>'referenceCopy')::integer,coalesce(max(reference_copy),1),1)
   into projected_copy from public.skylight_calculations where project_id=target and opening_id=skylight
   and opening_snapshot=flow.quotation#>'{lines,0,opening}';
  projected_number:=public.shared_project_document_number(target,projected_copy);
  assert projected_copy=3 and projected_number=base||'-R3','Engineer quote projection used an old or internal workflow copy';
 end loop;
 assert (select current_copy=3 from public.shared_project_references where project_id=target),'Readonly engineer views allocated another copy';
 assert (select last_sequence=sequence_after from public.shared_project_reference_counter where reference_scheme='shared-v1'),
  'SKY document copies consumed a new global project serial';
end;
$shared_reference_skylight_native_fixtures$;

rollback;
