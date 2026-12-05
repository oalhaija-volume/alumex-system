-- Synthetic employees and project metadata only. Always roll this fixture back.
-- No existing table permissions, policies or employee profiles are changed.
begin;
set local plpgsql.check_asserts=on;
select set_config('request.jwt.claim.role','service_role',true);

do $fixtures$
declare administrator uuid:=md5('bm-branch-admin')::uuid; person record; employee uuid; office text; customer uuid; site uuid;
begin
  insert into auth.users(id,email) values(administrator,'bm-branch-admin@example.invalid');
  insert into public.profiles(id,email,full_name,username,role,is_active,status)
  values(administrator,'bm-branch-admin@example.invalid','Synthetic branch administrator','bm.branch.admin','Admin',true,'Active')
  on conflict(id) do update set role='Admin',is_active=true,status='Active';
  perform set_config('request.jwt.claim.sub',administrator::text,true);
  for person in select * from (values
    ('karkh','Branch Manager','Karkh',true),('rasafa','Branch Manager','Rasafa',true),
    ('najaf','Branch Manager','Najaf',true),('unassigned','Branch Manager',null,true),
    ('inactive','Branch Manager','Karkh',false),('indoor','Indoor Sales','Karkh',true),
    ('sales-manager','Sales Manager','Karkh',true),('outdoor','Outdoor Sales','Karkh',true),
    ('director','Sales Director',null,true),('owner','Company Owner',null,true)
  ) employees(key,role,branch,active) loop
    employee:=md5('bm-branch-'||person.key)::uuid;
    insert into auth.users(id,email) values(employee,'bm-branch-'||person.key||'@example.invalid');
    insert into public.profiles(id,email,full_name,username,role,branch,is_active,status)
    values(employee,'bm-branch-'||person.key||'@example.invalid','Synthetic branch employee','bm.branch.'||person.key,
      person.role::public.app_role,person.branch,person.active,case when person.active then 'Active' else 'Inactive' end)
    on conflict(id) do update set role=excluded.role,branch=excluded.branch,is_active=excluded.is_active,status=excluded.status;
  end loop;
  foreach office in array array['Karkh','Rasafa','Najaf','Governorates'] loop
    customer:=md5('bm-branch-client-'||office)::uuid;
    site:=md5('bm-branch-project-'||office)::uuid;
    insert into public.clients(id,client_name,created_by) values(customer,'Synthetic branch client '||office,administrator);
    insert into public.projects(id,project_number,project_name,client_id,branch,governorate,created_by,owner_id,sales_status,structure_readiness,estimated_value)
    values(site,'TEST-BM-BRANCH-'||office,'Synthetic branch project '||office,customer,office,
      case when office='Governorates' then 'الحلة' else null end,administrator,administrator,'new_lead','ready',9999999);
    insert into public.openings(id,project_id,opening_code,width,height,area_sqm,quantity,floor,room,opening_type,opening_direction,created_by)
    values(md5('bm-branch-opening-'||office)::uuid,site,'W-01',100,100,1,1,'Ground','Room 1','Window','Sliding',administrator);
    insert into public.measurement_completion_reports(id,project_id,note,recorded_by,recorded_by_name,recorded_at)
    values(md5('bm-branch-report-'||office)::uuid,site,'Synthetic branch measurement note',administrator,'Synthetic branch administrator',now());
    insert into public.documents(id,owner_type,project_id,file_name,storage_bucket,storage_path,uploaded_by)
    values(md5('bm-branch-document-'||office)::uuid,'project',site,'site.pdf','project-attachments',site::text||'/site.pdf',administrator);
  end loop;
  -- A misleading same-office path must not expose a document whose metadata
  -- belongs to the opposite branch.
  insert into public.documents(id,owner_type,project_id,file_name,storage_bucket,storage_path,uploaded_by)
  values(md5('bm-branch-disguised-document')::uuid,'project',md5('bm-branch-project-Rasafa')::uuid,
    'disguised.pdf','project-attachments',md5('bm-branch-project-Karkh')::uuid::text||'/disguised.pdf',administrator);
end;
$fixtures$;

do $strict_manager_helpers$
declare office text; target text; employee uuid; site uuid; allowed boolean;
begin
  foreach office in array array['Karkh','Rasafa','Najaf'] loop
    employee:=md5('bm-branch-'||lower(office))::uuid;
    foreach target in array array['Karkh','Rasafa','Najaf','Governorates'] loop
      allowed:=office=target;
      assert public.employee_can_access_project_branch(employee,target)=allowed,
        'A Branch Manager static capability expanded beyond the assigned office';
      assert public.employee_can_access_project_row(employee,target,employee,employee,null)=allowed,
        'Creator or assignment attribution bypassed Branch Manager scope';
      assert public.employee_can_access_project_row(employee,target,employee,employee,
        case when target='Governorates' then 'الحلة' else null end,null,null)=allowed,
        'The complete project helper bypassed Branch Manager scope';
    end loop;
    assert not public.employee_can_access_project_branch(employee,null),'A Branch Manager could access a missing project branch';
    assert not public.employee_can_access_project_row(employee,null,employee,employee,null),'A missing project branch bypassed row scope';
  end loop;
  foreach office in array array['unassigned','inactive'] loop
    employee:=md5('bm-branch-'||office)::uuid;
    foreach target in array array['Karkh','Rasafa','Najaf','Governorates'] loop
      assert not public.employee_can_access_project_branch(employee,target),'An inactive/unassigned Branch Manager gained branch capability';
      assert not public.employee_can_access_project_row(employee,target,employee,employee,null),
        'An inactive/unassigned Branch Manager read a project';
    end loop;
  end loop;
  -- Measurement territory never moves a branch manager's commercial office.
  assert public.employee_can_access_project_row(md5('bm-branch-karkh')::uuid,'Karkh',null,null,null,null,'Rasafa');
  assert not public.employee_can_access_project_row(md5('bm-branch-rasafa')::uuid,'Karkh',null,null,null,null,'Rasafa');
  -- Preserve independent Najaf geography, including original unmarked records.
  assert public.employee_can_access_project_row(md5('bm-branch-najaf')::uuid,'Governorates',null,null,'النجف',null,null);
  assert not public.employee_can_access_project_row(md5('bm-branch-karkh')::uuid,'Governorates',null,null,'النجف',null,null);
  assert not public.employee_can_access_project_row(md5('bm-branch-karkh')::uuid,'Governorates',null,null,'النجف','Karkh',null),
    'The Karkh Indoor Najaf marker expanded Branch Manager scope';
  assert not public.employee_can_access_project_row(md5('bm-branch-najaf')::uuid,'Governorates',null,null,'النجف','Karkh',null);
end;
$strict_manager_helpers$;

do $other_roles_unchanged$
declare employee_key text; employee uuid; target text; current_area text;
begin
  foreach employee_key in array array['indoor','sales-manager','outdoor'] loop
    employee:=md5('bm-branch-'||employee_key)::uuid;
    assert public.employee_can_access_project_branch(employee,'Governorates'),'A sales role lost its existing Governorates capability';
    assert public.employee_can_access_project_row(employee,'Governorates',employee,employee,'الحلة',null,null),
      'A sales role lost its existing Governorates row access';
  end loop;
  employee:=md5('bm-branch-outdoor')::uuid;
  current_area:=public.outdoor_sales_branch_for_date('Karkh',statement_timestamp());
  assert public.employee_can_access_project_row(employee,current_area,employee,employee,null);
  assert not public.employee_can_access_project_row(employee,case when current_area='Karkh' then 'Rasafa' else 'Karkh' end,employee,employee,null),
    'The Branch Manager change bypassed Outdoor current-area rotation';
  foreach employee_key in array array['admin','director','owner'] loop
    foreach target in array array['Karkh','Rasafa','Najaf','Governorates'] loop
      employee:=md5('bm-branch-'||employee_key)::uuid;
      assert public.employee_can_access_project_branch(employee,target),'Company leadership lost existing global branch capability';
      assert public.employee_can_access_project_row(employee,target,null,null,null),'Company leadership lost existing global project access';
    end loop;
  end loop;
end;
$other_roles_unchanged$;

-- Current-user wrappers are evaluated with synthetic employee claims only.
-- The enclosing rollback savepoint restores claims after the fixture.
do $related_data_and_storage$
declare office text; target text; employee uuid; site uuid; customer uuid; allowed boolean;
begin
  foreach office in array array['Karkh','Rasafa'] loop
    employee:=md5('bm-branch-'||lower(office))::uuid;
    perform set_config('request.jwt.claim.sub',employee::text,true);
    foreach target in array array['Karkh','Rasafa','Najaf','Governorates'] loop
      site:=md5('bm-branch-project-'||target)::uuid;
      customer:=md5('bm-branch-client-'||target)::uuid;
      allowed:=office=target;
      assert public.can_access_indoor_project_branch(site)=allowed,'A project dependency bypassed Branch Manager scope';
      assert public.can_access_indoor_client_branch(customer)=allowed,'A linked client bypassed Branch Manager scope';
      assert public.can_access_indoor_entity_branch('project',site)=allowed,'An entity lookup bypassed project scope';
      assert public.can_access_indoor_entity_branch('opening',md5('bm-branch-opening-'||target)::uuid)=allowed;
      assert public.can_access_indoor_entity_branch('document',md5('bm-branch-document-'||target)::uuid)=allowed;
      assert public.can_access_project_storage_branch('project-attachments',site::text||'/site.pdf')=allowed,
        'Ordinary attachment metadata bypassed branch isolation';
      assert public.can_access_project_storage_branch('project-attachments',site::text||'/not-in-metadata.pdf')=allowed,
        'A project-prefixed path bypassed branch isolation';
    end loop;
    assert not public.branch_manager_can_read_storage('signed-contracts-private','test.pdf');
    assert not public.branch_manager_can_read_storage('costing-quotations','test.pdf');
  end loop;
  perform set_config('request.jwt.claim.sub',md5('bm-branch-karkh')::uuid::text,true);
  assert not public.can_access_project_storage_branch('project-attachments',md5('bm-branch-project-Karkh')::uuid::text||'/disguised.pdf'),
    'A same-branch path exposed opposite-branch attachment metadata';
  assert public.branch_manager_branch_access_ready(),'Branch Manager access safeguards are not ready';
  assert not has_function_privilege('authenticated','public.branch_manager_branch_access_ready()','EXECUTE');
  assert not has_function_privilege('anon','public.branch_manager_branch_access_ready()','EXECUTE');
end;
$related_data_and_storage$;

set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
do $direct_data_isolation$
declare office text; target text; site uuid;
begin
  foreach office in array array['Karkh','Rasafa'] loop
    perform set_config('request.jwt.claim.sub',md5('bm-branch-'||lower(office))::uuid::text,true);
    foreach target in array array['Karkh','Rasafa','Najaf','Governorates'] loop
      site:=md5('bm-branch-project-'||target)::uuid;
      -- Financial privacy still denies direct project rows even in the manager's
      -- own office; the application returns a safe progress-only projection.
      assert not exists(select 1 from public.projects where id=site),'Direct project reads exposed embedded financial data';
      if target=office then continue; end if;
      assert not exists(select 1 from public.clients where id=md5('bm-branch-client-'||target)::uuid),
        'Direct client reads crossed the Branch Manager boundary';
      assert not exists(select 1 from public.openings where project_id=site),'Direct opening reads crossed the branch boundary';
      assert not exists(select 1 from public.measurement_completion_reports where project_id=site),'Direct measurement reads crossed the branch boundary';
      assert not exists(select 1 from public.documents where project_id=site),'Direct attachment metadata crossed the branch boundary';
    end loop;
  end loop;
end;
$direct_data_isolation$;
reset role;
rollback;
