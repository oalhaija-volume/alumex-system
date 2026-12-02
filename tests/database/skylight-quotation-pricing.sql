-- Disposable database only, after repository migrations. All fixtures roll back.
begin;
select set_config('request.jwt.claim.role','service_role',true);
do $$
declare
  indoor uuid:=gen_random_uuid(); shared_indoor uuid:=gen_random_uuid();
  site uuid:=gen_random_uuid(); first_id uuid:=gen_random_uuid(); second_id uuid:=gen_random_uuid(); customer uuid;
  quote jsonb; proposed jsonb; original_rows jsonb; before_flow jsonb; invalid jsonb;
  flow public.sales_workflows;
begin
  insert into auth.users(id,email) values
    (indoor,indoor||'@example.invalid'),(shared_indoor,shared_indoor||'@example.invalid');
  update public.profiles set role='Indoor Sales',branch='Rasafa',is_active=true,status='Active' where id=indoor;
  update public.profiles set role='Indoor Sales',branch='Karkh',is_active=true,status='Active' where id=shared_indoor;
  insert into public.clients(client_name,mobile,created_by)
    values('Skylight quotation fixture','00000000000',indoor) returning id into customer;
  insert into public.projects(id,client_id,project_name,project_number,created_by,branch,building_type,structure_readiness,follow_up_owner_id)
    values(site,customer,'Skylight quotation fixture','SKY-'||site,indoor,'Rasafa','residential_building','ready',indoor);
  insert into public.openings(id,project_id,opening_code,floor,room,width,height,quantity,opening_type,opening_direction,site_readiness,created_by,has_arch,has_roller_shutter)
    values(first_id,site,'OP-'||first_id,'F3','Skylight',73,252,1,'Skylight',null,'ready',indoor,false,false),
      (second_id,site,'OP-'||second_id,'Roof','Skylight',200,150,2,'Skylight',null,'ready',indoor,false,false);
  update public.projects set sales_status='ready_for_quotation',status='Quotation' where id=site;
  select jsonb_agg(to_jsonb(o) order by o.id) into original_rows from public.openings o where project_id=site;
  select jsonb_build_object('lines',jsonb_agg(jsonb_build_object('opening',to_jsonb(o),'area',o.width*o.height*o.quantity/10000,
      'system',jsonb_build_object('id','skylight:'||o.id,'name','Skylight','unit','item','rate',150000,'quantity',o.quantity,'total',150000*o.quantity,'rateSource','quotation'),
      'glass',null,'extras','[]'::jsonb,'total',150000*o.quantity) order by o.quantity),
    'branch','Rasafa','governorate',null,'currency','IQD','total',450000,'createdAt',now(),'preparedBy',indoor)
    into quote from public.openings o where project_id=site;
  flow:=public.advance_sales_flow(site,'save',0,quote,indoor);
  assert jsonb_array_length(flow.quotation->'lines')=2,'Both Skylight entries must persist';
  assert flow.quotation#>>'{lines,0,system,quantity}'='1','The corrected single Skylight quantity changed';
  assert flow.quotation#>>'{lines,1,system,quantity}'='2','Repeated Skylights must retain their item count';
  assert flow.quotation->>'total'='450000','Skylight amounts were not included in the quotation';
  before_flow:=to_jsonb(flow);

  -- The new type allowance preserves null-direction and measured-set guards.
  begin
    perform public.advance_sales_flow(site,'save',flow.revision,jsonb_set(flow.quotation,'{lines,0,opening,opening_direction}','"Sliding"'),indoor);
    raise exception using errcode='ZX001',message='A Skylight with an opening direction was accepted';
  exception when sqlstate 'P0001' then assert sqlerrm='Incomplete opening measurements'; end;
  begin
    perform public.advance_sales_flow(site,'save',flow.revision,jsonb_set(flow.quotation,'{lines,0,opening,width}','74'),indoor);
    raise exception using errcode='ZX001',message='Changed Skylight measurements were accepted';
  exception when sqlstate 'P0001' then assert sqlerrm='Measurements changed. Reload the quotation.'; end;
  assert (select to_jsonb(f)=before_flow from public.sales_workflows f where project_id=site),'Rejected Skylight edits changed the quotation';

  -- A granted Indoor Sales employee changes only one Skylight unit price.
  insert into public.project_quotation_price_access(project_id,employee_id,reason)
    values(site,shared_indoor,'Skylight price fixture');
  proposed:=jsonb_set(jsonb_set(jsonb_set(jsonb_set(flow.quotation,
    '{lines,1,system,rate}','175000'),'{lines,1,system,total}','350000'),'{lines,1,total}','350000'),'{total}','500000');
  flow:=public.advance_sales_flow(site,'save',flow.revision,proposed,shared_indoor);
  assert flow.quotation#>>'{lines,0,system,rate}'='150000','Editing one Skylight changed another price';
  assert flow.quotation#>>'{lines,1,system,rate}'='175000','The shared Skylight price did not persist';
  assert flow.quotation->>'total'='500000','The shared Skylight total is incorrect';
  assert (select jsonb_agg(to_jsonb(o) order by o.id)=original_rows from public.openings o where project_id=site),'Saving prices changed recorded Skylights';

  -- A missing price is explicit TBD, excluded from known amounts, never a free item.
  proposed:=jsonb_set(jsonb_set(jsonb_set(jsonb_set(flow.quotation,
    '{lines,0,system}',(flow.quotation#>'{lines,0,system}')||'{"rate":0,"total":0,"pricePending":true}'::jsonb),
    '{lines,0,total}','0'),'{total}','350000'),'{createdAt}',to_jsonb(now()));
  flow:=public.advance_sales_flow(site,'save',flow.revision,proposed,indoor);
  assert flow.quotation#>'{lines,0,system,pricePending}'='true'::jsonb,'TBD Skylight marker was lost';
  assert flow.quotation->>'total'='350000','A TBD Skylight entered the known subtotal';
  proposed:=jsonb_set(jsonb_set(jsonb_set(flow.quotation,
    '{lines,1,system}',(flow.quotation#>'{lines,1,system}')||'{"rate":0,"total":0,"pricePending":true}'::jsonb),
    '{lines,1,total}','0'),'{total}','0');
  flow:=public.advance_sales_flow(site,'save',flow.revision,proposed,shared_indoor);
  assert flow.quotation->>'total'='0','An all-TBD quotation must save with no known amount';
  assert public.quotation_has_pending_skylights(flow.quotation),'All-TBD quotation lost its pending state';
  before_flow:=to_jsonb(flow);
  for invalid in select value from jsonb_array_elements(jsonb_build_array(
    jsonb_set(flow.quotation,'{lines,0,system,rate}','1'),
    jsonb_set(flow.quotation,'{lines,0,system,pricePending}','false'),
    jsonb_set(flow.quotation,'{lines,0,system,quantity}','2'),
    jsonb_set(flow.quotation,'{lines,0,system,name}','"Another product"'),
    jsonb_set(flow.quotation,'{lines,0,opening,opening_type}','"Window"'),
    jsonb_set(flow.quotation,'{lines,0,glass}','{"pricePending":true}'),
    jsonb_set(flow.quotation,'{additionalItems}','[{"pricePending":true}]'),
    jsonb_set(flow.quotation,'{additionalItems}','[{"id":"free-item","rate":0,"quantity":1,"total":0}]'),
    jsonb_set(flow.quotation,'{lines,0,system}',(flow.quotation#>'{lines,0,system}')-'pricePending'),
    jsonb_set(flow.quotation,'{lines,0,system}',(flow.quotation#>'{lines,0,system}')-'pricePending'||'{"rate":150000,"total":150000}'::jsonb)
  )) loop
    begin
      perform public.advance_sales_flow(site,'save',flow.revision,invalid,indoor);
      raise exception using errcode='ZX001',message='Malformed TBD Skylight accepted';
    exception when sqlstate '22023' then null; end;
    assert (select to_jsonb(f)=before_flow from public.sales_workflows f where project_id=site),'Rejected TBD edit changed the quotation';
  end loop;
  -- Returning to a real price removes the marker and keeps the other TBD item.
  proposed:=jsonb_set(jsonb_set(jsonb_set(flow.quotation,'{lines,0,system}',
    (flow.quotation#>'{lines,0,system}')-'pricePending'||'{"rate":180000,"total":180000}'::jsonb),
    '{lines,0,total}','180000'),'{total}','180000');
  flow:=public.advance_sales_flow(site,'save',flow.revision,proposed,shared_indoor);
  assert not ((flow.quotation#>'{lines,0,system}') ? 'pricePending'),'Entered price retained a stale TBD marker';
  assert flow.quotation#>'{lines,1,system,pricePending}'='true'::jsonb,'Pricing one Skylight changed another';
  flow:=public.advance_sales_flow(site,'approve',flow.revision,'{}',indoor);
  begin
    perform public.advance_sales_flow(site,'contract',flow.revision,'{"template":"residential"}',indoor);
    raise exception using errcode='ZX001',message='A contract with TBD Skylights was generated';
  exception when sqlstate 'P0001' then assert sqlerrm='Enter all skylight prices before generating a contract.'; end;
  -- Completing pricing restores the existing approval and contract handoff.
  flow:=public.advance_sales_flow(site,'save',flow.revision,quote,indoor);

  flow:=public.advance_sales_flow(site,'approve',flow.revision,'{}',indoor);
  quote:=flow.quotation;
  flow:=public.advance_sales_flow(site,'contract',flow.revision,'{"template":"residential","number":"SKY-FIXTURE","terms":[]}',indoor);
  assert flow.contract->'quotation'=quote,'Contract handoff changed the approved Skylight charges';
  assert not has_function_privilege('authenticated','public.advance_sales_flow(uuid,text,integer,jsonb,uuid)','execute');
  assert not has_function_privilege('anon','public.advance_sales_flow(uuid,text,integer,jsonb,uuid)','execute');
  raise notice 'PASS: manual Skylight quotation persistence, shared price edits, measurement guards and contract handoff';
end;
$$;

-- Indoor Sales may add the first Skylight directly to a ready new lead and
-- append another Skylight to a saved quotation without reopening measurements.
do $$
declare
  indoor uuid:=gen_random_uuid(); customer uuid;
  first_site uuid:=gen_random_uuid(); ordinary_site uuid:=gen_random_uuid();
  skylight_id uuid:=gen_random_uuid(); window_id uuid:=gen_random_uuid(); added_id uuid:=gen_random_uuid();
  quote jsonb; invalid jsonb; window_quote jsonb; added_line jsonb; window_before jsonb;
  flow public.sales_workflows;
begin
  insert into auth.users(id,email) values(indoor,indoor||'@example.invalid');
  update public.profiles set role='Indoor Sales',branch='Rasafa',is_active=true,status='Active' where id=indoor;
  insert into public.clients(client_name,mobile,created_by)
    values('Add Skylight fixture','00000000000',indoor) returning id into customer;
  insert into public.projects(id,client_id,project_name,project_number,created_by,branch,building_type,structure_readiness,follow_up_owner_id)
    values(first_site,customer,'First Skylight fixture','SKY-NEW-'||first_site,indoor,'Rasafa','residential_building','ready',indoor),
      (ordinary_site,customer,'Ordinary measurement fixture','SKY-WINDOW-'||ordinary_site,indoor,'Rasafa','residential_building','ready',indoor);
  assert (select sales_status='new_lead' from public.projects where id=first_site),'First Skylight fixture must start as a new lead';
  quote:=jsonb_build_object('lines',jsonb_build_array(jsonb_build_object(
      'opening',jsonb_build_object('id',skylight_id,'floor','Roof','room','Rooftop','width',205,'height',130,'quantity',2,'opening_type','Skylight','opening_direction',null,'has_arch',false,'has_roller_shutter',false),
      'area',5.33,'system',jsonb_build_object('id','skylight:'||skylight_id,'name','Skylight','unit','item','rate',0,'quantity',2,'total',0,'rateSource','quotation','pricePending',true),
      'glass',null,'extras','[]'::jsonb,'total',0)),
    'branch','Rasafa','governorate',null,'currency','IQD','total',0,'createdAt',now(),'preparedBy',indoor);

  -- A Skylight must not allow empty, ordinary or mixed structural selections
  -- to bypass the existing measurement-completion requirement.
  for invalid in select value from jsonb_array_elements(jsonb_build_array(
    jsonb_set(quote,'{lines}','[]'),
    jsonb_set(quote,'{lines,0,opening,opening_type}','"Window"'),
    jsonb_set(quote,'{lines,0,opening,opening_type}','"Door"'),
    jsonb_set(quote,'{lines,0,opening,opening_type}','"Curtain Wall"'),
    jsonb_set(quote,'{lines,0,opening,opening_type}','"Louver"'),
    jsonb_set(quote,'{lines}',(quote->'lines')||jsonb_build_array(jsonb_set(quote#>'{lines,0}','{opening,opening_type}','"Window"')))
  )) loop
    begin
      perform public.advance_sales_flow(first_site,'save',0,invalid,indoor);
      raise exception using errcode='ZX001',message='Ordinary or incomplete selections bypassed Skylight readiness';
    exception when sqlstate 'P0001' then assert sqlerrm='Complete measurements first.'; end;
  end loop;
  begin
    perform public.advance_sales_flow(first_site,'save',0,jsonb_set(quote,'{lines,0,opening,width}','0'),indoor);
    raise exception using errcode='ZX001',message='An incomplete Skylight measurement was saved';
  exception when sqlstate 'P0001' then assert sqlerrm='Incomplete opening measurements'; end;
  assert not exists(select 1 from public.sales_workflows where project_id=first_site),'Rejected additions created a quotation';
  assert not exists(select 1 from public.openings where project_id=first_site),'Rejected additions created measurements';

  insert into public.openings(id,project_id,opening_code,floor,room,width,height,quantity,opening_type,opening_direction,site_readiness,created_by,has_arch,has_roller_shutter)
    values(window_id,ordinary_site,'OP-'||window_id,'GF','Office',100,100,1,'Window','Sliding','ready',indoor,false,false);
  select to_jsonb(o) into window_before from public.openings o where id=window_id;
  begin
    perform public.advance_sales_flow(ordinary_site,'save',0,quote,indoor);
    raise exception using errcode='ZX001',message='A Skylight bypassed unfinished ordinary measurements';
  exception when sqlstate 'P0001' then assert sqlerrm='Complete measurements first.'; end;

  flow:=public.advance_sales_flow(first_site,'save',0,quote,indoor);
  assert flow.stage='quotation' and flow.quotation->>'total'='0','The first TBD Skylight-only quotation did not save';
  assert (select sales_status='quotation_in_progress' from public.projects where id=first_site),'First Skylight quotation did not advance normally';
  assert (select count(*)=1 from public.openings where project_id=first_site),'First Skylight was not inserted atomically';
  assert exists(select 1 from public.openings where id=skylight_id and project_id=first_site
    and opening_type='Skylight' and opening_direction is null and width=205 and height=130 and quantity=2),
    'First Skylight measurements or quantity changed';

  -- A previously quoted Window can gain a Skylight while its original site
  -- measurement and all existing quoted charges stay intact.
  update public.projects set sales_status='ready_for_quotation',status='Quotation' where id=ordinary_site;
  window_quote:=jsonb_build_object('lines',jsonb_build_array(jsonb_build_object('opening',window_before,'area',1,
      'system',jsonb_build_object('id',gen_random_uuid(),'name','Alumex System','unit','sqm','rate',250000,'quantity',1,'total',250000),
      'glass',null,'extras','[]'::jsonb,'total',250000)),
    'branch','Rasafa','governorate',null,'currency','IQD','total',250000,'createdAt',now(),'preparedBy',indoor);
  flow:=public.advance_sales_flow(ordinary_site,'save',0,window_quote,indoor);
  added_line:=jsonb_set(jsonb_set(quote#>'{lines,0}','{opening,id}',to_jsonb(added_id)),
    '{system,id}',to_jsonb('skylight:'||added_id));
  invalid:=jsonb_set(flow.quotation,'{lines}',(flow.quotation->'lines')||jsonb_build_array(added_line));
  flow:=public.advance_sales_flow(ordinary_site,'save',flow.revision,invalid,indoor);
  assert jsonb_array_length(flow.quotation->'lines')=2 and flow.quotation->>'total'='250000','Adding a TBD Skylight changed known charges';
  assert flow.quotation#>'{lines,0}'=window_quote#>'{lines,0}','Adding a Skylight changed the existing Window charge';
  assert exists(select 1 from public.openings where id=added_id and project_id=ordinary_site and opening_type='Skylight' and quantity=2),
    'A new Skylight was not attached to the saved quotation';
  assert (select to_jsonb(o)=window_before from public.openings o where id=window_id),'Adding a Skylight changed an existing site measurement';
  raise notice 'PASS: first Skylight-only quotation, normal readiness guards and Skylight additions to saved Window quotations';
end;
$$;
rollback;
