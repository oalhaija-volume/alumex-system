-- Rollback-only synthetic regression. Never execute without the outer rollback.
-- No existing client, employee, quotation, contract, payment or job is reused.
begin;
select set_config('request.jwt.claim.role','service_role',true);
select set_config('request.jwt.claims','{"role":"service_role"}',true);
do $$
declare
 administrator uuid:=gen_random_uuid(); sales uuid:=gen_random_uuid(); engineer uuid:=gen_random_uuid();
 other_engineer uuid:=gen_random_uuid(); outdoor uuid:=gen_random_uuid(); foreign_sales uuid:=gen_random_uuid();
 site uuid:=gen_random_uuid(); customer uuid; first_id uuid:=gen_random_uuid(); second_id uuid:=gen_random_uuid(); window_id uuid:=gen_random_uuid();
 pending_line jsonb; second_line jsonb; window_line jsonb; quote jsonb; contract_payload jsonb; candidate jsonb; invalid_candidate jsonb;
 before_flow jsonb; before_project jsonb; before_finance jsonb; before_history jsonb; before_job jsonb;
 original_contract jsonb; source_quote jsonb; design jsonb:='{"engineVersion":"53","independentQuotationFixture":true}';
 signature text:='data:image/png;base64,iVBORw0KGgoA'||repeat('AAAA',150);
 created_time text:=to_char(now() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
 flow public.sales_workflows; first_job public.skylight_calculations; second_job public.skylight_calculations;
 amendment public.contract_document_revisions; saved_revision integer; saved_cycle integer; notice_count integer; failed boolean;
begin
 insert into auth.users(id,email) values(administrator,administrator||'@example.invalid'),(sales,sales||'@example.invalid'),
  (engineer,engineer||'@example.invalid'),(other_engineer,other_engineer||'@example.invalid'),
  (outdoor,outdoor||'@example.invalid'),(foreign_sales,foreign_sales||'@example.invalid');
 update public.profiles set role='Admin',is_active=true,status='Active' where id=administrator;
 update public.profiles set role='Indoor Sales',branch='Rasafa',is_active=true,status='Active' where id=sales;
 update public.profiles set role='Indoor Sales',branch='Karkh',is_active=true,status='Active' where id=foreign_sales;
 update public.profiles set role='Project Engineer',branch='Rasafa',is_active=true,status='Active' where id in (engineer,other_engineer);
 update public.profiles set role='Outdoor Sales',branch='Rasafa',is_active=true,status='Active' where id=outdoor;
 insert into public.clients(client_name,mobile,created_by) values('Independent skylight fixture','00000000000',sales) returning id into customer;
 insert into public.projects(id,client_id,project_name,project_number,created_by,branch,building_type,structure_readiness,
  follow_up_owner_id,project_engineer_id,assigned_outdoor_sales_id,sales_status,status)
 values(site,customer,'Independent skylight fixture','SKY-INDEPENDENT-'||site,sales,'Rasafa','residential_building','ready',
  sales,engineer,outdoor,'ready_for_quotation','Quotation');
 pending_line:=jsonb_build_object('opening',jsonb_build_object('id',first_id,'floor','Roof','room','First skylight','width',300,'height',200,
  'quantity',2,'opening_type','Skylight','opening_direction',null),'area',12,
  'system',jsonb_build_object('id','skylight:'||first_id,'name','Skylight','unit','item','rate',0,'quantity',2,'total',0,'rateSource','quotation','pricePending',true),
  'glass',null,'extras','[]'::jsonb,'total',0);
 second_line:=jsonb_set(jsonb_set(jsonb_set(pending_line,'{opening,id}',to_jsonb(second_id::text)),
  '{system,id}',to_jsonb('skylight:'||second_id)), '{opening,room}','"Second skylight"');
 window_line:=jsonb_build_object('opening',jsonb_build_object('id',window_id,'floor','Ground','room','Office','width',100,'height',100,
  'quantity',1,'opening_type','Window','opening_direction','Sliding'),'area',1,
  'system',jsonb_build_object('id','saved-system','name','Saved system','unit','item','rate',150000,'quantity',1,'total',150000),
  'glass',null,'extras','[]'::jsonb,'total',150000);
 quote:=jsonb_build_object('lines',jsonb_build_array(pending_line,second_line,window_line),'additionalItems','[]'::jsonb,
  'currency','IQD','branch','Rasafa','governorate',null,'total',150000,'createdAt',created_time,'preparedBy',sales);
 flow:=public.advance_sales_flow(site,'save',0,quote,sales);
 select * into first_job from public.skylight_calculations where project_id=site and opening_id=first_id;
 select * into second_job from public.skylight_calculations where project_id=site and opening_id=second_id;
 assert first_job.status='pending' and first_job.assigned_to=engineer and second_job.assigned_to=engineer,
  'A saved TBD skylight did not create its engineer request';
 assert (select count(*)=2 from public.notifications where recipient_id=engineer and event_type='skylight_calculation_requested'
  and payload->>'project_number'='SKY-INDEPENDENT-'||site),'Engineer assignment notifications are missing';

 -- An independent quote survives unrelated sales revisions. Changed accepted
 -- geometry starts a new request without discarding its completed version.
 before_flow:=to_jsonb(flow);
 first_job:=public.complete_skylight_calculation(site,first_id,first_job.revision,flow.revision,design,engineer,125000,'53');
 assert (select to_jsonb(f) from public.sales_workflows f where project_id=site)=before_flow,'Initial completion changed the sales quotation';
 before_job:=to_jsonb(first_job); saved_revision:=first_job.revision; saved_cycle:=first_job.request_cycle;
 update public.sales_workflows set quotation=quotation||'{"fixtureReference":"unrelated"}',revision=revision+1 where project_id=site;
 assert (select to_jsonb(c) from public.skylight_calculations c where id=first_job.id)=before_job,
  'An unrelated main-quotation edit reopened the completed independent quotation';
 update public.sales_workflows set quotation=jsonb_set(quotation,'{lines,0,opening,width}','310'),revision=revision+1 where project_id=site;
 select * into first_job from public.skylight_calculations where id=first_job.id;
 select * into flow from public.sales_workflows where project_id=site;
 assert first_job.status='pending' and first_job.revision=saved_revision+1 and first_job.request_cycle=saved_cycle+1
  and first_job.snapshot is null and first_job.selling_price_iqd is null,'Changed geometry did not create a fresh independent request';
 assert exists(select 1 from public.skylight_calculation_versions where calculation_id=first_job.id and revision=saved_revision
  and status='completed' and snapshot=design and selling_price_iqd=125000),'Geometry changes erased a completed version';
 begin perform public.complete_skylight_calculation(site,first_id,saved_revision,flow.revision,design,engineer,200000,'53');
  raise exception using errcode='ZX001',message='A calculation from before the geometry change was accepted';
 exception when serialization_failure then null; end;
 saved_cycle:=second_job.request_cycle;
 update public.sales_workflows set quotation=jsonb_set(quotation,'{lines}',
  jsonb_build_array(quotation#>'{lines,0}',quotation#>'{lines,2}')),revision=revision+1 where project_id=site;
 assert (select status='cancelled' from public.skylight_calculations where id=second_job.id),'A withdrawn pending request stayed active';
 update public.sales_workflows set quotation=jsonb_set(quotation,'{lines}',
  jsonb_build_array(quotation#>'{lines,0}',second_line,quotation#>'{lines,1}')),revision=revision+1 where project_id=site;
 select * into second_job from public.skylight_calculations where id=second_job.id;
 select * into flow from public.sales_workflows where project_id=site;
 assert second_job.status='pending' and second_job.request_cycle=saved_cycle+1,'A reintroduced request did not start its new cycle';

 -- Main-contract signing still requires its approval and client evidence.
 contract_payload:=jsonb_build_object('number','CT-INDEPENDENT-'||site,'createdAt',created_time,'createdBy',sales,'branch','Rasafa',
  'template','residential','terms','[]'::jsonb,'client',jsonb_build_object('name','Independent skylight fixture'),
  'project',jsonb_build_object('number','SKY-INDEPENDENT-'||site,'name','Independent skylight fixture'));
 failed:=false;
 begin perform public.advance_sales_flow(site,'contract',flow.revision,contract_payload,sales);
 exception when others then if sqlerrm<>'Client approval is required' then raise; end if; failed:=true; end;
 assert failed,'An unapproved main quotation generated a contract';
 flow:=public.advance_sales_flow(site,'approve',flow.revision,'{}',sales);
 flow:=public.advance_sales_flow(site,'contract',flow.revision,contract_payload,sales);
 failed:=false;
 begin perform public.advance_sales_flow(site,'sign',flow.revision,'{}',sales);
 exception when others then if sqlerrm<>'Signed evidence required' then raise; end if; failed:=true; end;
 assert failed,'Main signing accepted missing evidence';
 begin perform public.advance_sales_flow(site,'sign',flow.revision,'{}',engineer);
  raise exception using errcode='ZX001',message='Engineer signed a sales contract';
 exception when insufficient_privilege then null; end;
 flow:=public.advance_sales_flow(site,'sign',flow.revision,
  jsonb_build_object('method','digital','signer','Fixture client','signature',signature,'confirmed',true),sales);
 assert flow.stage='signed' and public.quotation_has_pending_skylights(flow.contract->'quotation'),
  'The approved main contract could not be signed while preserving its TBD references';
 original_contract:=flow.contract;
 select to_jsonb(f) into before_flow from public.sales_workflows f where project_id=site;
 select to_jsonb(p) into before_project from public.projects p where id=site;
 select coalesce(jsonb_agg(to_jsonb(r) order by version),'[]') into before_history from public.quotation_revisions r where project_id=site;
 select * into first_job from public.skylight_calculations where id=first_job.id;
 assert first_job.status='pending','Signing the independent main contract cancelled its engineer request';

 begin perform public.save_skylight_calculation(site,first_id,first_job.revision,flow.revision,design,other_engineer);
  raise exception using errcode='ZX001',message='An unassigned engineer edited the standalone quotation';
 exception when insufficient_privilege then null; end;
 begin perform public.complete_skylight_calculation(site,first_id,first_job.revision,flow.revision-1,design,engineer,200000,'53');
  raise exception using errcode='ZX001',message='A stale sales revision was accepted';
 exception when serialization_failure then null; end;
 first_job:=public.save_skylight_calculation(site,first_id,first_job.revision,flow.revision,design,engineer);
 first_job:=public.complete_skylight_calculation(site,first_id,first_job.revision,flow.revision,design,engineer,200000,'53');
 assert first_job.status='completed' and first_job.selling_price_iqd=200000 and first_job.source_workflow_revision=flow.revision,
  'Independent completion did not retain its unit amount/source revision';
 assert (first_job.opening_snapshot->>'quantity')::numeric*first_job.selling_price_iqd=400000,
  'The repeated opening quantity did not apply to the standalone price exactly once';
 assert (select to_jsonb(f) from public.sales_workflows f where project_id=site)=before_flow,'Completion changed the signed main workflow';
 assert (select to_jsonb(p) from public.projects p where id=site)=before_project,'Completion changed project status or assignment';
 assert (select coalesce(jsonb_agg(to_jsonb(r) order by version),'[]') from public.quotation_revisions r where project_id=site)=before_history,
  'Completion inserted or changed main quotation history';
 assert exists(select 1 from public.skylight_calculation_versions where calculation_id=first_job.id and status='completed'
  and revision=first_job.revision and snapshot=design and selling_price_iqd=200000 and recorded_by=engineer),'Completed design history was not retained';
 assert not exists(select 1 from public.notifications where entity_id=first_job.id and event_type='skylight_calculation_requested' and read_at is null),
  'Completed measurement alert is still actionable';
 assert exists(select 1 from public.notifications where recipient_id=sales and entity_id=first_job.id and event_type='skylight_calculation_completed'
  and link_path='/skylight?projectId='||site||'&view=quotation' and payload->'independent_quotation'='true'::jsonb),
  'Sales did not receive the standalone quotation link';
 before_job:=to_jsonb(first_job);
 select count(*) into notice_count from public.notifications where entity_id=first_job.id;
 perform public.sync_pending_skylight_requests(site); perform public.sync_pending_skylight_requests(site);
 assert (select to_jsonb(c) from public.skylight_calculations c where id=first_job.id)=before_job,
  'A completed standalone quote reopened because its sales reference remains TBD';
 assert (select count(*)=notice_count from public.notifications where entity_id=first_job.id),'Sync duplicated a completed quotation notification';
 begin perform public.complete_skylight_calculation(site,first_id,first_job.revision,flow.revision,design,engineer,200000,'53');
  raise exception using errcode='ZX001',message='An already completed quotation was overwritten';
 exception when serialization_failure then null; end;

 -- Finance and Operations may progress independently while another skylight is
 -- still being calculated. Its completion must not rewrite their saved state.
 perform public.confirm_finance_first_payment(site,flow.revision,100000,administrator);
 update public.sales_workflows set stage='operations',accepted_by=administrator,accepted_at=now() where project_id=site;
 update public.projects set sales_status='transferred_to_operations',status='Production' where id=site;
 select * into flow from public.sales_workflows where project_id=site;
 select to_jsonb(f) into before_flow from public.sales_workflows f where project_id=site;
 select to_jsonb(p) into before_project from public.projects p where id=site;
 select coalesce(jsonb_agg(to_jsonb(p)),'[]') into before_finance from public.finance_first_payments p where project_id=site;
 select * into second_job from public.skylight_calculations where id=second_job.id;
 assert second_job.status='pending','Operations handoff cancelled an independent skylight request';
 second_job:=public.complete_skylight_calculation(site,second_id,second_job.revision,flow.revision,design,engineer,300000,'53');
 assert second_job.status='completed','An assigned engineer could not complete the independent quote after Operations handoff';
 assert (select to_jsonb(f) from public.sales_workflows f where project_id=site)=before_flow,'Independent completion changed Operations workflow/evidence';
 assert (select to_jsonb(p) from public.projects p where id=site)=before_project,'Independent completion changed Operations project state';
 assert (select coalesce(jsonb_agg(to_jsonb(p)),'[]') from public.finance_first_payments p where project_id=site)=before_finance,'Independent completion changed Finance evidence';

 -- Append a separately signed/priced skylight item; preserve every original
 -- main line, including its zero/TBD reference. The amendment requires its own
 -- approval and signature rather than inheriting the original signatures.
 source_quote:=original_contract->'quotation';
 candidate:=public.clear_contract_document_signatures(original_contract)-'approvedAt';
 candidate:=candidate||jsonb_build_object('number','CT-INDEPENDENT-R1','createdAt',created_time,'createdBy',sales,
  'quotation',source_quote||jsonb_build_object('additionalItems',jsonb_build_array(jsonb_build_object(
   'id','skylight-quotation:'||first_job.id||':'||first_job.request_cycle,'name','Independent skylight quotation',
   'unit','item','rate',200000,'quantity',2,'total',400000,'extras','[]'::jsonb)),
   'version',(source_quote->>'version')::integer+1,'total',(source_quote->>'total')::numeric+400000,'createdAt',created_time,'preparedBy',sales));
 assert public.contract_scope_addition_valid(original_contract,candidate),'A valid priced independent skylight could not be appended';
 assert not public.contract_document_content_valid(original_contract,candidate,'opening_schedule'),'Document-only revisions gained price-changing access';
 for invalid_candidate in select value from jsonb_array_elements(jsonb_build_array(
  jsonb_set(candidate,'{quotation,lines,0,opening,width}','1'),
  jsonb_set(candidate,'{quotation,lines,0,system,rate}','1'),
  jsonb_set(candidate,'{quotation,additionalItems,0,pricePending}','true'),
  jsonb_set(candidate,'{quotation,additionalItems,0,total}','0'),
  jsonb_set(candidate,'{quotation,total}','1'))) loop
  assert not public.contract_scope_addition_valid(original_contract,invalid_candidate),'A changed original or unpriced new scope was accepted';
 end loop;
 begin perform public.create_contract_scope_addition(site,flow.revision,null,candidate,foreign_sales);
  raise exception using errcode='ZX001',message='A foreign sales employee added independent scope';
 exception when insufficient_privilege then null; end;
 amendment:=public.create_contract_scope_addition(site,flow.revision,null,candidate,sales);
 assert amendment.status='pending_approval' and amendment.contract#>'{quotation,lines,0}'=original_contract#>'{quotation,lines,0}'
  and amendment.contract#>>'{quotation,total}'='550000','The amendment did not preserve the original pending reference and correct sum';
 begin perform public.sign_contract_document_revision(amendment.id,amendment.revision,
  jsonb_build_object('method','digital','signer','Fixture client','signature',signature,'confirmed',true),sales);
  raise exception using errcode='ZX001',message='Original contract approval was reused';
 exception when invalid_parameter_value then null; end;
 amendment:=public.approve_contract_document_revision(amendment.id,amendment.revision,sales);
 begin perform public.sign_contract_document_revision(amendment.id,amendment.revision,
  jsonb_build_object('method','digital','signer','Fixture client','signature',signature,'confirmed',false),sales);
  raise exception using errcode='ZX001',message='A new signature did not require client confirmation';
 exception when invalid_parameter_value then null; end;
 begin perform public.sign_contract_document_revision(amendment.id,amendment.revision,
  jsonb_build_object('method','digital','signer','Fixture client','signature',signature,'confirmed',true),engineer);
  raise exception using errcode='ZX001',message='An engineer signed the sales amendment';
 exception when insufficient_privilege then null; end;
 amendment:=public.sign_contract_document_revision(amendment.id,amendment.revision,
  jsonb_build_object('method','digital','signer','Fixture client','signature',signature,'confirmed',true),sales);
 assert amendment.status='signed' and amendment.evidence->>'recordedBy'=sales::text,'The independent scope amendment was not signed with new evidence';
 assert (select to_jsonb(f) from public.sales_workflows f where project_id=site)=before_flow,'The amendment changed the original signed workflow';
 assert (select to_jsonb(p) from public.projects p where id=site)=before_project,'The amendment changed Operations progress';
 assert (select coalesce(jsonb_agg(to_jsonb(p)),'[]') from public.finance_first_payments p where project_id=site)=before_finance,'The amendment changed Finance evidence';

 assert not has_function_privilege('anon','public.complete_skylight_calculation(uuid,uuid,integer,integer,jsonb,uuid,numeric,text)','execute');
 assert not has_function_privilege('authenticated','public.complete_skylight_calculation(uuid,uuid,integer,integer,jsonb,uuid,numeric,text)','execute');
 assert not has_table_privilege('service_role','public.skylight_calculation_versions','update');
 assert not has_function_privilege('service_role','public.contract_scope_addition_valid(jsonb,jsonb)','execute');
 raise notice 'PASS: standalone sky pricing after signed/Operations sources, preserved original documents/Finance, retained TBD references, immutable versions, and separately approved/signed amendment';
end;
$$;
rollback;
