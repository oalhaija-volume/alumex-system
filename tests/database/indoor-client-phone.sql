-- Disposable PostgreSQL fixtures only. All contacts, projects and edits roll back.
begin;
set local plpgsql.check_asserts=on;
select set_config('request.jwt.claim.role','service_role',true);
select set_config('request.jwt.claims','{"role":"service_role"}',true);
do $$
declare
  indoor uuid:=gen_random_uuid();
  rasafa uuid:=gen_random_uuid();
  najaf uuid:=gen_random_uuid();
  manager uuid:=gen_random_uuid();
  administrator uuid:=gen_random_uuid();
  outdoor uuid:=gen_random_uuid();
  branch_manager uuid:=gen_random_uuid();
  inactive uuid:=gen_random_uuid();
  customer uuid;
  site uuid;
  shared_site uuid;
  target uuid;
  actor uuid;
  branch_name text;
  invalid text;
  valid text;
  previous_mobile text;
  result jsonb;
  client_before jsonb;
  projects_before jsonb;
  workflow_before jsonb;
  audit_before bigint;
begin
  insert into auth.users(id,email) select id,id::text||'@example.invalid'
    from unnest(array[indoor,rasafa,najaf,manager,administrator,outdoor,branch_manager,inactive]) id;
  update public.profiles set role='Indoor Sales',branch='Karkh',is_active=true,status='Active' where id=indoor;
  update public.profiles set role='Indoor Sales',branch='Rasafa',is_active=true,status='Active' where id=rasafa;
  update public.profiles set role='Indoor Sales',branch='Najaf',is_active=true,status='Active' where id=najaf;
  update public.profiles set role='Sales Manager',branch='Karkh',is_active=true,status='Active' where id=manager;
  update public.profiles set role='Admin',is_active=true,status='Active' where id=administrator;
  update public.profiles set role='Outdoor Sales',branch='Karkh',is_active=true,status='Active' where id=outdoor;
  update public.profiles set role='Branch Manager',branch='Karkh',is_active=true,status='Active' where id=branch_manager;
  update public.profiles set role='Indoor Sales',branch='Karkh',is_active=false,status='Inactive' where id=inactive;

  foreach branch_name in array array['Karkh','Rasafa','Najaf','Governorates'] loop
    actor:=case branch_name when 'Rasafa' then rasafa when 'Najaf' then najaf else indoor end;
    insert into public.clients(client_name,mobile,client_type,company_name,notes,created_by)
      values('Preserved client','07701234567','company','Preserved legal company','Preserved contact note',administrator)
      returning id into customer;
    site:=gen_random_uuid(); shared_site:=gen_random_uuid();
    insert into public.projects(id,client_id,project_name,project_number,branch,governorate,created_by,structure_readiness)
    values(site,customer,'Preserved title','CLIENT-PHONE-'||site,branch_name,
      case when branch_name='Governorates' then 'البصرة' end,administrator,'ready'),
      (shared_site,customer,'Shared custom title','CLIENT-PHONE-'||shared_site,'Karkh',null,administrator,'ready');
    insert into public.sales_workflows(project_id,stage,quotation,contract,signed_at,revision)
      values(site,'signed','{"total":300000}','{"client":{"name":"Preserved client","mobile":"07701234567"},"signature":"Original signature"}',now(),7);
    select to_jsonb(c)-array['mobile','normalized_mobile','updated_at'] into client_before from public.clients c where id=customer;
    select jsonb_agg(to_jsonb(p) order by id) into projects_before from public.projects p where client_id=customer;
    select to_jsonb(w) into workflow_before from public.sales_workflows w where project_id=site;
    result:=public.update_project_client_phone(site,actor,'  +964 (780) 123-4567  ','07701234567');
    assert result=jsonb_build_object('client',jsonb_build_object('id',customer,'mobile','+964 (780) 123-4567')),'Expected trimmed phone response';
    assert (select mobile='+964 (780) 123-4567' and normalized_mobile='9647801234567' from public.clients where id=customer),'Phone or generated search value is stale';
    assert (select to_jsonb(c)-array['mobile','normalized_mobile','updated_at']=client_before from public.clients c where id=customer),'Unrelated client data changed';
    assert (select jsonb_agg(to_jsonb(p) order by id)=projects_before from public.projects p where client_id=customer),'Project data changed';
    assert (select to_jsonb(w)=workflow_before from public.sales_workflows w where project_id=site),'Saved signed document changed';
    assert (select c.mobile='+964 (780) 123-4567' from public.projects p join public.clients c on c.id=p.client_id where p.id=shared_site),'Shared client phone is stale';
    assert (select count(*)=1 from public.audit_events where entity_type='client' and entity_id=customer and action='client_phone_updated'
      and actor_id=actor and actor_role='Indoor Sales' and previous_value->>'mobile'='07701234567'
      and new_value->>'mobile'='+964 (780) 123-4567'),'Expected audit with both phone values and actual employee';
    if branch_name='Karkh' then target:=site; end if;
  end loop;

  site:=target;
  select client_id into customer from public.projects where id=site;
  previous_mobile:='+964 (780) 123-4567';
  foreach actor in array array[rasafa,najaf,outdoor,branch_manager,inactive,gen_random_uuid()] loop
    begin
      perform public.update_project_client_phone(site,actor,'07709999999',previous_mobile);
      raise exception using errcode='ZX001',message='Unauthorized employee changed a phone';
    exception when sqlstate '42501' then null;
    end;
  end loop;
  update public.profiles set branch=null where id=indoor;
  begin
    perform public.update_project_client_phone(site,indoor,'07709999999',previous_mobile);
    raise exception using errcode='ZX001',message='Unassigned office changed a phone';
  exception when sqlstate '42501' then null;
  end;
  update public.profiles set branch='Karkh' where id=indoor;
  perform public.update_project_client_phone(site,manager,'07709999999',previous_mobile);
  assert (select count(*)=1 from public.audit_events where entity_id=customer and action='client_phone_updated' and actor_id=manager and actor_role='Sales Manager'),'Manager audit lost the stored job title';
  perform public.update_project_client_phone(site,administrator,'07708888888','07709999999');
  previous_mobile:='07708888888';

  select to_jsonb(c) into client_before from public.clients c where id=customer;
  select count(*) into audit_before from public.audit_events where entity_id=customer;
  foreach invalid in array array[null::text,'07701234567'] loop
    begin
      perform public.update_project_client_phone(site,indoor,'07707777777',invalid);
      raise exception using errcode='ZX001',message='Stale phone overwrote newer contact details';
    exception when sqlstate '40001' then
      assert sqlerrm='This client phone number changed on another device. Reload the projects and try again.';
    end;
  end loop;
  foreach invalid in array array[null::text,'','   ',E'\n\t','123456','1234567890123456','0770ABC1234','0770/1234567',repeat(' ',40)||'07701234567'||repeat(' ',40)||'.',repeat('0',51)] loop
    begin
      perform public.update_project_client_phone(site,indoor,invalid,previous_mobile);
      raise exception using errcode='ZX001',message='Invalid phone was accepted';
    exception when sqlstate '22023' then null;
    end;
  end loop;
  perform public.update_project_client_phone(site,indoor,'  07708888888  ',previous_mobile);
  assert (select to_jsonb(c)=client_before from public.clients c where id=customer),'No-op or failed update changed client';
  assert (select count(*) from public.audit_events where entity_id=customer)=audit_before,'No-op or failed update created audit';

  foreach valid in array array['1234567','123456789012345','٠٧٧٠ ١٢٣ ٤٥٦٧','۰۷۷۰.۱۲۳.۴۵۶۷'] loop
    perform public.update_project_client_phone(site,indoor,valid,previous_mobile);
    assert (select mobile=valid from public.clients where id=customer),'Valid phone format was not preserved';
    previous_mobile:=valid;
  end loop;
  update public.clients set mobile=null where id=customer;
  perform public.update_project_client_phone(site,indoor,'07701234567',null);
  assert (select mobile='07701234567' from public.clients where id=customer),'Cannot fill a missing phone';
  previous_mobile:='07701234567';

  -- Guards use the verified employee and selected project, including archives.
  perform set_config('request.jwt.claim.role','authenticated',true);
  perform set_config('request.jwt.claim.sub',indoor::text,true);
  begin
    perform public.update_project_client_phone(site,administrator,'07707777777',previous_mobile);
    raise exception using errcode='ZX001',message='Authenticated actor spoofed Admin';
  exception when sqlstate '42501' then null;
  end;
  perform set_config('request.jwt.claim.role','service_role',true);
  begin
    perform public.update_project_client_phone(gen_random_uuid(),indoor,'07707777777',previous_mobile);
    raise exception using errcode='ZX001',message='Missing project allowed an update';
  exception when sqlstate '42501' then null;
  end;
  perform public.archive_projects(array[site],administrator,'Disposable client phone fixture');
  begin
    perform public.update_project_client_phone(site,indoor,'07707777777',previous_mobile);
    raise exception using errcode='ZX001',message='Archived project allowed an update';
  exception when sqlstate '42501' then null;
  end;
  assert (select mobile=previous_mobile from public.clients where id=customer),'Failed access check changed phone';
  assert not has_function_privilege('authenticated','public.update_project_client_phone(uuid,uuid,text,text)','execute');
  assert not has_function_privilege('anon','public.update_project_client_phone(uuid,uuid,text,text)','execute');
  assert has_function_privilege('service_role','public.update_project_client_phone(uuid,uuid,text,text)','execute');
  raise notice 'PASS: Client phone edits, all offices, role boundaries, stale edits, nulls, validation, audit, shared clients and preserved documents';
end;
$$;
rollback;
