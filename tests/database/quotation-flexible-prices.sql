-- Disposable database only, after all repository migrations. No production
-- connection is needed to author this fixture. Every fixture write rolls back.
begin;
select set_config('request.jwt.claim.role','service_role',true);
do $$
declare
  owner_id uuid:=gen_random_uuid();
  editor_id uuid:=gen_random_uuid();
  stranger_id uuid:=gen_random_uuid();
  customer_id uuid;
  site_id uuid:=gen_random_uuid();
  opening_id uuid:=gen_random_uuid();
  system_id uuid:=gen_random_uuid();
  glass_id uuid:=gen_random_uuid();
  extra_id uuid:=gen_random_uuid();
  facade_id uuid:=gen_random_uuid();
  film_id uuid:=gen_random_uuid();
  original jsonb;
  candidate jsonb;
  original_project jsonb;
  original_openings jsonb;
  before_flow jsonb;
  flow public.sales_workflows;
  bad record;
  item record;
  calculated numeric;
begin
  assert public.quotation_flexible_prices_ready(),'Flexible quotation prices migration is missing';
  insert into auth.users(id,email) values
    (owner_id,owner_id||'@example.invalid'),
    (editor_id,editor_id||'@example.invalid'),
    (stranger_id,stranger_id||'@example.invalid');
  update public.profiles set role='Indoor Sales',branch='Rasafa',is_active=true,status='Active' where id=owner_id;
  update public.profiles set role='Indoor Sales',branch='Karkh',is_active=true,status='Active' where id in(editor_id,stranger_id);
  insert into public.clients(client_name,mobile,created_by)
    values('Flexible price fixture','00000000000',owner_id) returning id into customer_id;
  insert into public.projects(id,client_id,project_name,project_number,created_by,branch,building_type,structure_readiness,follow_up_owner_id,assigned_outdoor_sales_id)
    values(site_id,customer_id,'Flexible price fixture','FLEX-'||site_id,owner_id,'Rasafa','residential_building','ready',owner_id,owner_id);
  insert into public.openings(id,project_id,opening_code,floor,room,width,height,quantity,opening_type,opening_direction,site_readiness,created_by,has_arch,has_roller_shutter)
    values(opening_id,site_id,'OP-'||opening_id,'Ground','Office',100,100,1,'Window','Sliding','ready',owner_id,false,false);
  update public.projects set sales_status='ready_for_quotation',status='Quotation' where id=site_id;
  select jsonb_build_object(
    'lines',jsonb_build_array(jsonb_build_object(
      'opening',to_jsonb(o),'area',1,
      'system',jsonb_build_object('id',system_id,'name','Alumex System','unit','sqm','quantity',1,'rate',280000,'total',280000),
      'glass',jsonb_build_object('id',glass_id,'name','Saint-Gobain Glass','unit','sqm','quantity',1,'rate',20000,'total',20000),
      'extras',jsonb_build_array(jsonb_build_object('id',extra_id,'name','Handle','unit','item','quantity',2,'rate',5000,'total',10000)),
      'total',310000)),
    'additionalItems',jsonb_build_array(jsonb_build_object(
      'id',facade_id,'name','Frontek','unit','sqm','quantity',0.1,'rate',70000.5,'total',7000,
      'extras',jsonb_build_array(jsonb_build_object('id',film_id,'name','Glass film shades','unit','sqm','quantity',0.1,'rate',8000,'total',800)))),
    'branch','Rasafa','governorate',null,'currency','IQD','total',317800,
    'createdAt',now(),'preparedBy',owner_id)
    into original from public.openings o where id=opening_id;
  flow:=public.advance_sales_flow(site_id,'save',0,original,owner_id);
  original:=flow.quotation;
  select to_jsonb(p)-array['updated_at'] into original_project from public.projects p where id=site_id;
  select jsonb_agg(to_jsonb(o) order by o.id) into original_openings from public.openings o where project_id=site_id;
  insert into public.project_quotation_price_access(project_id,employee_id,reason)
    values(site_id,editor_id,'Flexible price regression fixture');
  assert (select count(*)=5 from public.quotation_price_access_charges(original)),
    'Charge enumeration omitted a system, glass, opening extra, facade or nested extra';

  -- A nested-extra price edit must not reclassify its unchanged historical,
  -- fractional parent rate as a new whole-IQD override.
  candidate:=jsonb_set(flow.quotation,'{additionalItems,0,extras,0,rate}','1');
  candidate:=jsonb_set(candidate,'{additionalItems,0,extras,0,total}','1');
  candidate:=jsonb_set(candidate,'{additionalItems,0,extras,0,rateSource}','"quotation"');
  candidate:=jsonb_set(candidate,'{total}','317001');
  assert public.quotation_price_access_shape(candidate)=public.quotation_price_access_shape(flow.quotation),
    'Nested price changed the immutable specification';
  flow:=public.advance_sales_flow(site_id,'save',flow.revision,candidate,editor_id);
  assert flow.quotation#>>'{additionalItems,0,rate}'='70000.5','Unchanged historical parent rate was rewritten';
  assert flow.quotation#>>'{additionalItems,0,extras,0,total}'='1','Sub-IQD extended amount was not rounded to one whole IQD';

  -- Every saved product and accessory can be priced at one IQD. A positive
  -- fractional quantity still has a one-IQD charge, with no 240,000-IQD floor.
  candidate:=flow.quotation;
  for item in select * from public.quotation_price_access_charges(candidate) loop
    calculated:=greatest(1,round((item.charge->>'quantity')::numeric));
    candidate:=jsonb_set(candidate,item.charge_path||array['rate'],'1');
    candidate:=jsonb_set(candidate,item.charge_path||array['total'],to_jsonb(calculated));
    candidate:=jsonb_set(candidate,item.charge_path||array['rateSource'],'"quotation"');
  end loop;
  candidate:=jsonb_set(candidate,'{lines,0,total}','4');
  candidate:=jsonb_set(candidate,'{total}','6');
  assert public.quotation_price_access_shape(candidate)=public.quotation_price_access_shape(flow.quotation),
    'Price-only overrides changed the saved specification';
  before_flow:=to_jsonb(flow);

  -- Shared access still cannot change products, quantities, options, or the
  -- presence/order of charges while editing their prices.
  for bad in select * from (values
    ('glass identity',jsonb_set(candidate,'{lines,0,glass,id}',to_jsonb(gen_random_uuid()))),
    ('glass quantity',jsonb_set(candidate,'{lines,0,glass,quantity}','2')),
    ('removed glass',jsonb_set(candidate,'{lines,0,glass}','null')),
    ('opening extra identity',jsonb_set(candidate,'{lines,0,extras,0,id}',to_jsonb(gen_random_uuid()))),
    ('opening extra unit',jsonb_set(candidate,'{lines,0,extras,0,unit}','"sqm"')),
    ('motor attachment',jsonb_set(candidate,'{lines,0,extras,0,motorFor}','"other-product"')),
    ('nested extra quantity',jsonb_set(candidate,'{additionalItems,0,extras,0,quantity}','2')),
    ('nested extra name',jsonb_set(candidate,'{additionalItems,0,extras,0,name}','"Other product"')),
    ('removed nested extra',jsonb_set(candidate,'{additionalItems,0,extras}','[]')),
    ('project branch',candidate||'{"branch":"Karkh"}'::jsonb)
  ) cases(label,payload) loop
    begin
      perform public.advance_sales_flow(site_id,'save',flow.revision,bad.payload,editor_id);
      raise exception using errcode='ZX001',message='Shared structural change accepted: '||bad.label;
    exception when insufficient_privilege then null; end;
    assert (select to_jsonb(f)=before_flow from public.sales_workflows f where project_id=site_id),
      'A rejected structural change altered the saved flow';
  end loop;

  -- Each newly editable charge receives the same positive whole-IQD and exact
  -- derived-total validation that already applied to section prices.
  for bad in select * from (values
    ('zero glass price',jsonb_set(candidate,'{lines,0,glass,rate}','0')),
    ('negative glass price',jsonb_set(candidate,'{lines,0,glass,rate}','-1')),
    ('fractional glass price',jsonb_set(candidate,'{lines,0,glass,rate}','1.5')),
    ('string glass price',jsonb_set(candidate,'{lines,0,glass,rate}','"1"')),
    ('incorrect glass total',jsonb_set(candidate,'{lines,0,glass,total}','2')),
    ('incorrect extra total',jsonb_set(candidate,'{lines,0,extras,0,total}','3')),
    ('incorrect nested total',jsonb_set(candidate,'{additionalItems,0,extras,0,total}','0')),
    ('edited source',jsonb_set(candidate,'{additionalItems,0,extras,0,rateSource}','"client"')),
    ('unsafe nested rate',jsonb_set(candidate,'{additionalItems,0,extras,0,rate}','9007199254740992')),
    ('incorrect line total',jsonb_set(candidate,'{lines,0,total}','5')),
    ('incorrect quotation total',jsonb_set(candidate,'{total}','7'))
  ) cases(label,payload) loop
    begin
      perform public.advance_sales_flow(site_id,'save',flow.revision,bad.payload,editor_id);
      raise exception using errcode='ZX001',message='Invalid shared price accepted: '||bad.label;
    exception when sqlstate '22023' then null; end;
  end loop;
  begin
    perform public.advance_sales_flow(site_id,'save',flow.revision,candidate,stranger_id);
    raise exception using errcode='ZX001',message='An unshared employee saved flexible prices';
  exception when insufficient_privilege then null; end;
  flow:=public.advance_sales_flow(site_id,'save',flow.revision,candidate,editor_id);
  assert flow.quotation->>'total'='6','One-IQD item prices were not saved';
  assert flow.quotation#>>'{lines,0,glass,rate}'='1','Glass did not retain the chosen rate';
  assert flow.quotation#>>'{lines,0,extras,0,rate}'='1','Opening accessory did not retain the chosen rate';
  assert flow.quotation#>>'{additionalItems,0,rate}'='1','Facade did not retain the chosen rate';
  assert flow.quotation#>>'{additionalItems,0,extras,0,rate}'='1','Nested accessory did not retain the chosen rate';
  assert exists(select 1 from public.quotation_revisions where project_id=site_id and quotation=original),
    'The original quotation history was overwritten';
  assert (select to_jsonb(p)-array['updated_at']=original_project from public.projects p where id=site_id),
    'Price editing changed project ownership or branch';
  assert (select jsonb_agg(to_jsonb(o) order by o.id)=original_openings from public.openings o where project_id=site_id),
    'Price editing changed opening measurements';

  update public.sales_workflows set signed_at=now() where project_id=site_id;
  begin
    perform public.advance_sales_flow(site_id,'save',flow.revision,flow.quotation,editor_id);
    raise exception using errcode='ZX001',message='A signed quotation accepted price edits';
  exception when sqlstate 'P0001' then assert sqlerrm='Signed contracts cannot be changed.'; end;
  update public.sales_workflows set signed_at=null where project_id=site_id;
  update public.project_quotation_price_access set revoked_at=now(),reason='Fixture grant revoked'
    where project_id=site_id and employee_id=editor_id;
  begin
    perform public.advance_sales_flow(site_id,'save',flow.revision,flow.quotation,editor_id);
    raise exception using errcode='ZX001',message='A revoked editor saved prices';
  exception when insufficient_privilege then null; end;
  assert not has_function_privilege('authenticated','public.quotation_price_access_charges(jsonb)','execute');
  assert not has_function_privilege('anon','public.quotation_price_access_charges(jsonb)','execute');
  assert has_function_privilege('service_role','public.quotation_price_access_charges(jsonb)','execute');
  assert not has_function_privilege('authenticated','public.quotation_flexible_prices_ready()','execute');
  raise notice 'PASS: all saved charge prices, one-IQD fractional charges, immutable specifications, history, grant revocation and signing locks';
end;
$$;
rollback;
