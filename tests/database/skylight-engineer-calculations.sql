-- Disposable database only, after repository migrations. Fixtures roll back.
-- Run separately from production: this exercises authenticated-write RPC
-- permissions, transactional trigger behavior and historical quotation math.
begin;
select set_config('request.jwt.claim.role','service_role',true);
do $$
declare
  indoor uuid:=gen_random_uuid(); engineer uuid:=gen_random_uuid(); other_engineer uuid:=gen_random_uuid();
  site uuid:=gen_random_uuid(); customer uuid; first_id uuid:=gen_random_uuid(); second_id uuid:=gen_random_uuid(); priced_id uuid:=gen_random_uuid();
  opening jsonb; quote jsonb; line jsonb; unchanged jsonb; design jsonb:='{"engineVersion":"53","testDesign":true}';
  flow public.sales_workflows; first_job public.skylight_calculations; second_job public.skylight_calculations;
  saved_revision integer; saved_cycle integer; count_before integer;
begin
  insert into auth.users(id,email) values(indoor,indoor||'@example.invalid'),
    (engineer,engineer||'@example.invalid'),(other_engineer,other_engineer||'@example.invalid');
  update public.profiles set role='Indoor Sales',branch='Rasafa',is_active=true,status='Active' where id=indoor;
  update public.profiles set role='Project Engineer',branch='Rasafa',is_active=true,status='Active' where id in (engineer,other_engineer);
  insert into public.clients(client_name,mobile,created_by) values('Engineer skylight fixture','00000000000',indoor) returning id into customer;
  insert into public.projects(id,client_id,project_name,project_number,created_by,branch,building_type,structure_readiness,follow_up_owner_id)
    values(site,customer,'Engineer skylight fixture','SKY-ENGINEER-'||site,indoor,'Rasafa','residential_building','ready',indoor);

  quote:=jsonb_build_object('lines','[]'::jsonb,'currency','IQD','branch','Rasafa','governorate',null,
    'total',150000,'createdAt',now(),'preparedBy',indoor);
  foreach opening in array array[
    jsonb_build_object('id',first_id,'floor','Roof','room','First','width',300,'height',200,'quantity',1,'opening_type','Skylight','opening_direction',null),
    jsonb_build_object('id',second_id,'floor','Roof','room','Repeated','width',200,'height',150,'quantity',2,'opening_type','Skylight','opening_direction',null),
    jsonb_build_object('id',priced_id,'floor','Roof','room','Existing price','width',100,'height',100,'quantity',1,'opening_type','Skylight','opening_direction',null)
  ] loop
    line:=jsonb_build_object('opening',opening,'area',(opening->>'width')::numeric*(opening->>'height')::numeric*(opening->>'quantity')::numeric/10000,
      'system',jsonb_build_object('id','skylight:'||(opening->>'id'),'name','Skylight','unit','item','rate',0,'quantity',(opening->>'quantity')::integer,
        'total',0,'rateSource','quotation','pricePending',true),'glass',null,'extras','[]'::jsonb,'total',0);
    if opening->>'id'=priced_id::text then
      line:=jsonb_set(jsonb_set(line,'{system}',((line->'system')-'pricePending')||'{"rate":150000,"total":150000}'),'{total}','150000');
    end if;
    quote:=jsonb_set(quote,'{lines}',(quote->'lines')||jsonb_build_array(line));
  end loop;
  -- Request creation must succeed before the sales save persists new opening
  -- rows; requests therefore follow the accepted JSON rather than a row FK.
  flow:=public.advance_sales_flow(site,'save',0,quote,indoor);
  assert (select count(*)=2 from public.skylight_calculations where project_id=site),'Both TBD skylights must create requests atomically';
  assert not exists(select 1 from public.skylight_calculations where project_id=site and assigned_to is not null),'Requests before staffing must await assignment';
  assert not exists(select 1 from public.notifications where payload->>'project_number'='SKY-ENGINEER-'||site
    and event_type='skylight_calculation_requested'),'No engineer means no misdirected alert';
  update public.projects set project_engineer_id=engineer where id=site;
  select * into first_job from public.skylight_calculations where project_id=site and opening_id=first_id;
  saved_revision:=first_job.revision;
  perform public.sync_pending_skylight_requests(site);
  assert (select revision=saved_revision from public.skylight_calculations where id=first_job.id),'Repeated sync reset the calculation revision';
  assert (select count(*)=2 from public.notifications where recipient_id=engineer and event_type='skylight_calculation_requested'
    and payload->>'project_number'='SKY-ENGINEER-'||site),'Request sync duplicated notifications';

  first_job:=public.save_skylight_calculation(site,first_id,first_job.revision,flow.revision,design,engineer);
  assert first_job.status='draft' and first_job.snapshot=design,'Draft must preserve engine inputs';
  saved_revision:=first_job.revision;
  unchanged:=flow.quotation#>'{lines,2}';
  -- Unrelated accepted price edits do not discard an engineer's saved design.
  quote:=jsonb_set(jsonb_set(jsonb_set(jsonb_set(flow.quotation,'{lines,2,system,rate}','175000'),
    '{lines,2,system,total}','175000'),'{lines,2,total}','175000'),'{total}','175000');
  flow:=public.advance_sales_flow(site,'save',flow.revision,quote,indoor);
  select * into first_job from public.skylight_calculations where id=first_job.id;
  assert first_job.revision=saved_revision and first_job.snapshot=design,'Unrelated quotation price edit reset the draft';
  unchanged:=flow.quotation#>'{lines,2}';

  -- The trusted server computes a per-skylight selling price. Completion
  -- changes this line only and archives the previous quote under one lock.
  first_job:=public.complete_skylight_calculation(site,first_id,first_job.revision,flow.revision,design,engineer,200000,'53');
  select * into flow from public.sales_workflows where project_id=site;
  assert first_job.status='completed' and first_job.selling_price_iqd=200000,'Completed calculation did not retain its selling price';
  assert flow.quotation->>'total'='375000','Completed single skylight total is incorrect';
  assert flow.quotation#>'{lines,2}'=unchanged,'Completing one skylight changed another selling price';
  assert flow.quotation#>'{lines,1,system,pricePending}'='true'::jsonb,'Completing one skylight priced a different pending skylight';
  assert not ((flow.quotation#>'{lines,0,system}')?'pricePending'),'Completed skylight still shows TBD';
  assert exists(select 1 from public.quotation_revisions where project_id=site and workflow_revision=flow.revision-1),'Previous quotation was not archived';
  assert not exists(select 1 from public.notifications where entity_type='skylight_calculation' and entity_id=first_job.id
    and event_type='skylight_calculation_requested' and read_at is null),'Completed request alert was not retired';
  assert exists(select 1 from public.notifications where recipient_id=indoor and entity_id=first_job.id
    and event_type='skylight_calculation_completed'),'Indoor Sales was not told that its quotation changed';

  select * into second_job from public.skylight_calculations where project_id=site and opening_id=second_id;
  begin
    perform public.save_skylight_calculation(site,second_id,second_job.revision,flow.revision,design,other_engineer);
    raise exception using errcode='ZX001',message='Unassigned engineer wrote a calculation';
  exception when sqlstate '42501' then null; end;
  begin
    perform public.complete_skylight_calculation(site,second_id,second_job.revision,flow.revision-1,design,engineer,300000,'53');
    raise exception using errcode='ZX001',message='A stale quotation revision was accepted';
  exception when sqlstate '40001' then null; end;

  second_job:=public.save_skylight_calculation(site,second_id,second_job.revision,flow.revision,design,engineer);
  saved_revision:=second_job.revision;
  saved_cycle:=second_job.request_cycle;
  select count(*) into count_before from public.notifications where entity_id=second_job.id and event_type='skylight_calculation_requested';
  -- Simulate a newly accepted dimension snapshot, as produced by the size-edit
  -- transaction. The trigger must invalidate a design for the former opening.
  update public.sales_workflows set quotation=jsonb_set(quotation,'{lines,1,opening,width}','210'),revision=revision+1 where project_id=site;
  select * into flow from public.sales_workflows where project_id=site;
  select * into second_job from public.skylight_calculations where id=second_job.id;
  assert second_job.revision=saved_revision+1 and second_job.request_cycle=saved_cycle+1,'Changed opening did not invalidate stale engineer edits';
  assert second_job.snapshot is null and second_job.status='pending','Changed opening reused the former design';
  assert exists(select 1 from public.skylight_calculation_versions where calculation_id=second_job.id and revision=saved_revision
    and snapshot=design),'Invalidating a design erased its saved history';
  assert (select count(*)=count_before+1 from public.notifications where entity_id=second_job.id and event_type='skylight_calculation_requested'),
    'Changed measurements did not alert the assigned engineer again';
  begin
    perform public.complete_skylight_calculation(site,second_id,saved_revision,flow.revision,design,engineer,300000,'53');
    raise exception using errcode='ZX001',message='A design opened before measurement changes was accepted';
  exception when sqlstate '40001' then null; end;

  -- Legacy saved 5% discounts continue to apply once to the whole revised
  -- subtotal. The repeated-opening quantity multiplies the unit total once.
  update public.sales_workflows set quotation=quotation||'{"discount":{"percent":5,"subtotal":375000,"amount":18750},"total":356250}'
    where project_id=site;
  second_job:=public.complete_skylight_calculation(site,second_id,second_job.revision,flow.revision,design,engineer,300000,'53');
  select * into flow from public.sales_workflows where project_id=site;
  assert flow.quotation#>>'{lines,1,system,rate}'='300000','Per-skylight selling price was multiplied before saving';
  assert flow.quotation#>>'{lines,1,system,total}'='600000','Repeated opening did not multiply the unit price exactly once';
  assert flow.quotation#>>'{discount,subtotal}'='975000' and flow.quotation#>>'{discount,amount}'='48750'
    and flow.quotation->>'total'='926250','Existing discount was lost or applied twice';
  assert not public.quotation_has_pending_skylights(flow.quotation),'Fully calculated quotation still has pending prices';

  assert not has_table_privilege('authenticated','public.skylight_calculations','select'),'Engineering data escaped server authorization';
  assert public.activity_project_id('notifications',jsonb_build_object('entity_type','skylight_calculation','entity_id',first_job.id))=site,
    'Skylight notifications bypass the existing archived-project visibility filter';
  assert not has_table_privilege('service_role','public.skylight_calculation_versions','update'),'Saved calculation history is mutable through the app client';
  assert not has_function_privilege('authenticated','public.complete_skylight_calculation(uuid,uuid,integer,integer,jsonb,uuid,numeric,text)','execute'),
    'A browser could bypass trusted engine repricing';
  assert not has_function_privilege('anon','public.save_skylight_calculation(uuid,uuid,integer,integer,jsonb,uuid)','execute'),
    'Anonymous callers can save calculation drafts';
  raise notice 'PASS: engineer authorization, deferred assignment, request deduplication, draft invalidation, atomic selling price/revision update and discount/quantity arithmetic';
end;
$$;
rollback;
