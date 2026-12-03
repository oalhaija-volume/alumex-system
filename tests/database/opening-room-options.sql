-- Disposable PostgreSQL only. Every employee, opening and receipt rolls back.
begin;
set local plpgsql.check_asserts=on;
select set_config('request.jwt.claim.role','service_role',true);
select set_config('request.jwt.claims','{"role":"service_role"}',true);
do $$
<<fixture>>
declare
  employee uuid:=gen_random_uuid();
  other_branch uuid:=gen_random_uuid();
  client_id uuid;
  project_id uuid:=gen_random_uuid();
  opening_id uuid;
  operation uuid;
  room_name text;
  previous jsonb;
  changed jsonb;
  result jsonb;
  before_opening jsonb;
  definition text;
begin
  insert into auth.users(id,email) values(employee,employee::text||'@example.invalid'),(other_branch,other_branch::text||'@example.invalid');
  insert into public.profiles(id,email,full_name,username,role,branch,is_active,status)
    values(employee,employee::text||'@example.invalid','Room options fixture','room.'||replace(employee::text,'-',''),'Indoor Sales','Karkh',true,'Active'),
      (other_branch,other_branch::text||'@example.invalid','Other room fixture','room.'||replace(other_branch::text,'-',''),'Indoor Sales','Rasafa',true,'Active')
    on conflict(id) do update set role=excluded.role,branch=excluded.branch,is_active=true,status='Active';
  perform public.set_audit_actor(employee);
  insert into public.clients(client_name,mobile,created_by) values('New room options fixture','00000000000',employee) returning id into client_id;
  insert into public.projects(id,client_id,project_name,project_number,created_by,assigned_outdoor_sales_id,
    branch,building_type,structure_readiness,sales_status,status)
  values(project_id,client_id,'New room options','ROOM-'||project_id,employee,employee,'Karkh','villa_house','ready','new_lead','Draft');

  foreach room_name in array array['Front facade','Side facade','Facade kitchen'] loop
    opening_id:=gen_random_uuid();
    previous:=jsonb_build_object('id',opening_id,'floor','Ground','room',room_name,'width',120,'height',150,
      'quantity',2,'structuralType','Window','openingType','Sliding','hasArch',false);
    perform public.sync_field_change(gen_random_uuid(),employee,project_id,'opening',previous,now(),null);
    assert (select room=room_name and created_by=employee from public.openings where id=opening_id),'New room creation failed: '||room_name;
    changed:=previous||'{"width":135}'::jsonb;
    operation:=gen_random_uuid();
    result:=public.sync_field_change(operation,employee,project_id,'edit-opening',jsonb_build_object('opening',changed,'previous',previous),now(),null);
    assert (select room=room_name and width=135 and height=150 and quantity=2 and floor='Ground'
      and opening_type='Window' and opening_direction='Sliding' and created_by=employee from public.openings where id=opening_id),
      'Room edit changed unrelated measurements or creator';
    assert public.sync_field_change(operation,employee,project_id,'edit-opening',jsonb_build_object('opening',changed,'previous',previous),now(),null)=result,
      'A room edit retry lost its receipt';
    select to_jsonb(o) into before_opening from public.openings o where id=opening_id;
    begin
      perform public.sync_field_change(gen_random_uuid(),employee,project_id,'edit-opening',jsonb_build_object('opening',changed||'{"width":140}','previous',previous),now(),null);
      raise exception using errcode='ZX001',message='Stale room edit accepted';
    exception when sqlstate 'P0001' then
      assert sqlerrm='This opening changed on another device. Reload measurements before editing it again.';
    end;
    begin
      perform public.sync_field_change(gen_random_uuid(),employee,project_id,'edit-opening',jsonb_build_object('opening',changed||'{"room":"Unknown facade"}','previous',changed),now(),null);
      raise exception using errcode='ZX001',message='Unknown room accepted';
    exception when sqlstate 'P0001' then assert sqlerrm='Complete the opening details.';
    end;
    begin
      perform public.sync_field_change(gen_random_uuid(),other_branch,project_id,'edit-opening',jsonb_build_object('opening',changed||'{"width":140}','previous',changed),now(),null);
      raise exception using errcode='ZX001',message='Cross-branch room edit accepted';
    exception when insufficient_privilege then null;
      when sqlstate 'P0001' then assert sqlerrm='Project is not available to this employee';
    end;
    assert (select to_jsonb(o)=before_opening from public.openings o where id=opening_id),'Rejected edit changed the opening';
  end loop;
  assert (select count(*)=3 from public.openings where openings.project_id=fixture.project_id),'Room retries duplicated an opening';
  select pg_get_functiondef('public.sync_field_change(uuid,uuid,uuid,text,jsonb,timestamptz,timestamptz)'::regprocedure) into definition;
  assert position('original_project_date:=public.old_project_registration_date(' in definition)>0,'Room migration lost historical registration validation';
  assert position('public.require_indoor_project_branch' in definition)>0,'Room migration lost branch access';
  raise notice 'PASS: New front/side/kitchen facade rooms persist, edit and retry while stale edits, unknown values and foreign branches stay protected';
end;
$$;
rollback;
