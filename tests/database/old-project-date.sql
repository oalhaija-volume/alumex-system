-- Run only against a disposable migrated PostgreSQL database. All fixture
-- people, registrations, receipts, dates and audit records roll back together.
begin;
set local plpgsql.check_asserts=on;
select set_config('request.jwt.claim.role','service_role',true);
select set_config('request.jwt.claims','{"role":"service_role"}',true);
do $test$
<<fixture>>
declare
  people jsonb:='{}'; job text; office text; actor uuid; measurer uuid;
  project_id uuid; operation_id uuid; retained_project uuid;
  result jsonb; replayed jsonb; payload jsonb; invalid jsonb;
  project_count bigint; client_count bigint; receipt_count bigint; audit_count bigint;
  today date:=(statement_timestamp() at time zone 'Asia/Baghdad')::date;
  original_date text:='2020-02-29'; entered timestamptz;
begin
  foreach job in array array['Admin','Indoor Sales','Sales Manager','Outdoor Sales','Sales Director','CEO','Company Owner'] loop
    foreach office in array array['Karkh','Rasafa','Najaf'] loop
      actor:=gen_random_uuid();
      insert into auth.users(id,email) values(actor,actor::text||'@example.invalid');
      insert into public.profiles(id,email,full_name,username,role,branch,is_active,status)
        values(actor,actor::text||'@example.invalid','Old project fixture','old.'||replace(actor::text,'-',''),job::public.app_role,office,true,'Active')
        on conflict(id) do update set role=excluded.role,branch=excluded.branch,is_active=true,status='Active';
      if job='Outdoor Sales' and office in ('Karkh','Rasafa') then
        update public.profiles set outdoor_rotation_start_branch=case when extract(day from statement_timestamp() at time zone 'Asia/Baghdad')<=15 then office
          when office='Karkh' then 'Rasafa' else 'Karkh' end where id=actor;
      end if;
      people:=people||jsonb_build_object(job||':'||office,actor);
    end loop;
  end loop;

  foreach job in array array['Admin','Indoor Sales','Sales Manager'] loop
    foreach office in array array['Karkh','Rasafa','Najaf'] loop
      actor:=(people->>(job||':'||office))::uuid;
      measurer:=case when job='Admin' then (people->>('Outdoor Sales:'||office))::uuid else actor end;
      payload:=jsonb_build_object('client',jsonb_build_object('clientName','Historical project '||gen_random_uuid(),'mobile','07701234567','clientType','individual'),
        'project',jsonb_build_object('isOldProject',true,'projectDate','  '||original_date||'  ',
          'address','Saved historical site','branch',office,'structureReadiness','ready','assignedOutdoorSalesId',measurer,
          'locationLatitude',33.3,'locationLongitude',44.4,'createdAt','1995-01-01T00:00:00Z','created_by',gen_random_uuid()));
      result:=public.register_old_sales_project(actor,payload);
      project_id:=(result->>'projectId')::uuid;
      assert result->>'projectDate'=original_date,'Wrapper did not confirm the original calendar date';
      select created_at into entered from public.projects where id=fixture.project_id;
      assert (select project_date=original_date::date and created_by=actor and original_creator_id=actor
        and original_creator_role::text=job and branch=office and assigned_outdoor_sales_id=measurer
        and legacy_outdoor_sales_id is null from public.projects where id=fixture.project_id),'Original date changed assignment or attribution';
      assert (entered at time zone 'Asia/Baghdad')::date=today and entered>'2020-02-29T23:59:59+03:00','Historical date overwrote actual system entry time';
      assert (select created_by=actor from public.clients where id=(result->>'clientId')::uuid),'Client creator is not the entering employee';
      assert exists(select 1 from public.audit_events where entity_id=fixture.project_id and action='project_created'
        and actor_id=actor and (created_at at time zone 'Asia/Baghdad')::date=today),'Creation audit did not retain current entry time and employee';
      assert exists(select 1 from public.field_sync_receipts r where r.project_id=fixture.project_id and r.result->>'project_date'=original_date),'Registration receipt lost the original date';
      if job='Indoor Sales' and office='Karkh' then retained_project:=fixture.project_id; end if;
    end loop;
  end loop;

  actor:=(people->>'Indoor Sales:Karkh')::uuid;
  -- Today and Gregorian years below 1000 remain valid calendar dates.
  foreach original_date in array array[today::text,'0001-01-01','2000-02-29'] loop
    payload:=jsonb_build_object('client',jsonb_build_object('clientName','Accepted date '||gen_random_uuid(),'mobile','07701234567','clientType','individual'),
      'project',jsonb_build_object('isOldProject',true,'projectDate',original_date,'address','Fixture','branch','Karkh','structureReadiness','ready','assignedOutdoorSalesId',actor,'locationLatitude',33.3,'locationLongitude',44.4));
    project_id:=gen_random_uuid(); operation_id:=gen_random_uuid();
    result:=public.sync_field_change(operation_id,actor,project_id,'register',payload,'1995-01-01T00:00:00Z',null);
    assert (select project_date=original_date::date and (created_at at time zone 'Asia/Baghdad')::date=today from public.projects where id=fixture.project_id),'Original date or entry timestamp is wrong';
    select count(*) into audit_count from public.audit_events where entity_id=fixture.project_id;
    replayed:=public.sync_field_change(operation_id,actor,project_id,'register',payload,now(),null);
    assert result=replayed,'Replay did not return the unchanged original receipt';
    assert (select count(*) from public.audit_events where entity_id=fixture.project_id)=audit_count,'Replay duplicated creation audit';
  end loop;

  select count(*) into project_count from public.projects;
  select count(*) into client_count from public.clients;
  select count(*) into receipt_count from public.field_sync_receipts;
  foreach invalid in array array[
    '{"isOldProject":null}'::jsonb,'{"isOldProject":"true","projectDate":"2020-02-29"}',
    '{"isOldProject":1,"projectDate":"2020-02-29"}',
    '{"projectDate":"2020-02-29"}','{"isOldProject":false,"projectDate":"2020-02-29"}',
    '{"isOldProject":false,"projectDate":"   "}',
    '{"isOldProject":true}','{"isOldProject":true,"projectDate":null}','{"isOldProject":true,"projectDate":123}',
    '{"isOldProject":true,"projectDate":""}','{"isOldProject":true,"projectDate":"2023-02-29"}',
    '{"isOldProject":true,"projectDate":"2020-13-01"}','{"isOldProject":true,"projectDate":"2020-01-32"}',
    '{"isOldProject":true,"projectDate":"0000-01-01"}','{"isOldProject":true,"projectDate":"2020-2-01"}',
    '{"isOldProject":true,"projectDate":"2020-02-29T00:00:00Z"}',
    jsonb_build_object('isOldProject',true,'projectDate',(today+1)::text)
  ] loop
    payload:=jsonb_build_object('client',jsonb_build_object('clientName','Rejected date','mobile','07701234567','clientType','individual'),
      'project',jsonb_build_object('address','Fixture','branch','Karkh','structureReadiness','ready','assignedOutdoorSalesId',actor,'locationLatitude',33.3,'locationLongitude',44.4)||invalid);
    begin
      perform public.sync_field_change(gen_random_uuid(),actor,gen_random_uuid(),'register',payload,now(),null);
      raise exception using errcode='ZX001',message='Invalid original date was accepted';
    exception when sqlstate '22023' then null;
    end;
  end loop;
  assert (select count(*) from public.projects)=project_count,'Rejected date left a project';
  assert (select count(*) from public.clients)=client_count,'Rejected date left a client';
  assert (select count(*) from public.field_sync_receipts)=receipt_count,'Rejected date left a receipt';

  -- The new endpoint requires an actual old-project selection, while existing
  -- normal clients retain both their payload fingerprints and response shape.
  payload:=jsonb_build_object('client',jsonb_build_object('clientName','Normal fixture','mobile','07701234567','clientType','individual'),
    'project',jsonb_build_object('address','Fixture','branch','Karkh','structureReadiness','ready','assignedOutdoorSalesId',actor,'locationLatitude',33.3,'locationLongitude',44.4));
  begin
    perform public.register_old_sales_project(actor,payload);
    raise exception using errcode='ZX001',message='Old-only endpoint accepted an unchecked project';
  exception when sqlstate '22023' then null;
  end;
  operation_id:=gen_random_uuid(); project_id:=gen_random_uuid();
  result:=public.sync_field_change(operation_id,actor,project_id,'register',payload,now(),null);
  assert not result ? 'project_date','Normal receipt response changed';
  assert (select project_date is null from public.projects where id=fixture.project_id),'Normal registration gained a historical date';
  assert (select payload_hash=md5(payload::text||'register'||fixture.project_id::text) from public.field_sync_receipts r where r.operation_id=fixture.operation_id),'Normal receipt fingerprint changed';
  assert public.sync_field_change(operation_id,actor,project_id,'register',payload,now(),null)=result,'Normal replay changed';
  result:=public.register_sales_project(actor,payload);
  assert not result ? 'projectDate','Normal wrapper response changed';
  result:=public.register_sales_project(actor,jsonb_set(payload,'{project,isOldProject}','false'));
  assert (select project_date is null from public.projects where id=(result->>'projectId')::uuid),'Unchecked normal registration gained a historical date';

  foreach job in array array['Outdoor Sales','Sales Director','CEO','Company Owner'] loop
    actor:=(people->>(job||':Karkh'))::uuid;
    payload:=jsonb_build_object('client',jsonb_build_object('clientName','Denied old project','mobile','07701234567','clientType','individual'),
      'project',jsonb_build_object('isOldProject',true,'projectDate','2020-02-29','address','Fixture','branch','Karkh','structureReadiness','ready','locationLatitude',33.3,'locationLongitude',44.4));
    begin
      perform public.register_old_sales_project(actor,payload);
      raise exception using errcode='ZX001',message='Forbidden role registered an old project';
    exception when sqlstate '42501' then null;
    end;
    begin
      perform public.sync_field_change(gen_random_uuid(),actor,gen_random_uuid(),'register',payload,now(),null);
      raise exception using errcode='ZX001',message='Forbidden role bypassed date role guard through sync';
    exception when sqlstate '42501' then null;
    end;
  end loop;

  actor:=(people->>'Indoor Sales:Karkh')::uuid;
  perform public.set_audit_actor(actor);
  begin
    update public.projects set project_date='2020-03-01' where id=retained_project;
    raise exception using errcode='ZX001',message='Original project date was mutable';
  exception when sqlstate '42501' then null;
  end;
  begin
    update public.projects set created_at='2000-01-01T00:00:00Z' where id=retained_project;
    raise exception using errcode='ZX001',message='Original entry timestamp was mutable';
  exception when sqlstate '42501' then null;
  end;
  begin
    update public.projects set project_date='2020-03-01' where id=fixture.project_id;
    raise exception using errcode='ZX001',message='Normal project was backdated after registration';
  exception when sqlstate '42501' then null;
  end;
  update public.projects set project_name='Retained original date' where id=retained_project;
  assert (select project_date='2020-02-29'::date from public.projects where id=retained_project),'Unrelated update disturbed original date';

  -- A forged raw insert cannot bypass the checked-import role or future guard.
  actor:=(people->>'Outdoor Sales:Karkh')::uuid;
  perform public.set_audit_actor(actor);
  begin
    insert into public.projects(project_name,project_number,client_id,created_by,project_date,branch)
      values('Denied direct import','OLD-DENIED-'||gen_random_uuid(),(select client_id from public.projects where id=retained_project),actor,'2020-02-29','Karkh');
    raise exception using errcode='ZX001',message='Forbidden direct insert bypassed import role';
  exception when sqlstate '42501' then null;
  end;
  assert not has_function_privilege('authenticated','public.register_old_sales_project(uuid,jsonb)','execute');
  assert not has_function_privilege('anon','public.register_old_sales_project(uuid,jsonb)','execute');
  assert has_function_privilege('service_role','public.register_old_sales_project(uuid,jsonb)','execute');
  assert not has_function_privilege('authenticated','public.old_project_registration_date(jsonb,public.app_role)','execute');
  raise notice 'PASS: Old project dates, actual entry timestamps/actors, normal clients, roles, calendar validation, immutable dates and atomic receipts';
end;
$test$;
rollback;
