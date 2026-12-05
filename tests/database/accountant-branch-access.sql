-- Synthetic security fixtures only. Execute inside a rollback-only transaction
-- after the Finance workflow and Accountant branch migration are installed.
begin;
set local plpgsql.check_asserts=on;
select set_config('request.jwt.claim.role','service_role',true);

create function pg_temp.accountant_expect_error(statement text,expected_code text,label text) returns void language plpgsql as $$
declare denied boolean:=false;
begin
  begin
    execute statement;
  exception when others then
    if sqlstate is distinct from expected_code then raise; end if;
    denied:=true;
  end;
  assert denied,label;
end;
$$;

do $fixtures$
declare administrator uuid:=md5('accountant-branch-admin')::uuid; person record; item record;
  employee uuid; customer uuid:=md5('accountant-branch-client')::uuid; site uuid; snapshot jsonb;
begin
  insert into auth.users(id,email) values(administrator,'accountant-branch-admin@example.invalid');
  insert into public.profiles(id,email,full_name,username,role,is_active,status)
  values(administrator,'accountant-branch-admin@example.invalid','Accountant fixture administrator','accountant.branch.admin','Admin',true,'Active')
  on conflict(id) do update set role='Admin',is_active=true,status='Active';
  perform set_config('request.jwt.claim.sub',administrator::text,true);
  for person in select * from (values
    ('rasafa','Accountant','Rasafa'),('karkh','Accountant','Karkh'),('najaf','Accountant','Najaf'),
    ('manager','Finance Manager',null),('cfo','CFO',null),('legacy','Finance / Accountant',null),
    ('unassigned','CFO',null),('role-only','CFO',null),('converted','CFO',null)
  ) employee_rows(key,role,branch) loop
    employee:=md5('accountant-branch-'||person.key)::uuid;
    insert into auth.users(id,email) values(employee,'accountant-branch-'||person.key||'@example.invalid');
    insert into public.profiles(id,email,full_name,username,role,branch,is_active,status)
    values(employee,'accountant-branch-'||person.key||'@example.invalid','Synthetic accountant','accountant.branch.'||person.key,
      person.role::public.app_role,person.branch,true,'Active')
    on conflict(id) do update set role=excluded.role,branch=excluded.branch,is_active=true,status='Active';
  end loop;
  insert into public.clients(id,client_name,created_by) values(customer,'Synthetic Accountant client',administrator);
  for item in select * from (values
    ('rasafa-issued','Karkh','Rasafa'),('karkh-issued','Governorates','Karkh'),('najaf-issued','Najaf','Najaf'),
    ('legacy-fallback','Karkh',null),('blank-fallback','Karkh','   '),
    ('rasafa-denied','Rasafa','Karkh'),('karkh-denied','Karkh','Rasafa'),
    ('unsupported','Karkh','Governorates'),('no-fallback','Governorates',null),
    ('unassigned','Rasafa','Rasafa'),('manager','Rasafa','Rasafa'),('cfo','Karkh','Karkh'),('legacy','Najaf','Najaf')
  ) project_rows(key,branch,contract_branch) loop
    site:=md5('accountant-branch-project-'||item.key)::uuid;
    insert into public.projects(id,project_number,project_name,client_id,branch,governorate,created_by,owner_id,sales_status,structure_readiness)
    values(site,'TEST-ACCOUNTANT-'||item.key,'Synthetic Accountant project',customer,item.branch,
      case when item.branch='Governorates' then 'الحلة' else null end,administrator,administrator,'new_lead','ready');
    snapshot:=jsonb_build_object('number','CT-ACCOUNTANT-'||item.key,
      'quotation',jsonb_build_object('lines','[]'::jsonb,'total',1000000,'currency','IQD'));
    if item.contract_branch is not null then snapshot:=snapshot||jsonb_build_object('branch',item.contract_branch); end if;
    insert into public.sales_workflows(project_id,revision,stage,quotation,contract,evidence,signed_at)
    values(site,4,'signed','{"lines":[],"total":1000000,"currency":"IQD"}',snapshot,
      '{"method":"hard_copy","signer":"Synthetic signer","confirmed":true}',now());
    update public.projects set sales_status='contract_signed',status='Contract' where id=site;
  end loop;
end;
$fixtures$;

do $branch_confirmations$
declare item record; receipt jsonb; employee uuid; site uuid;
begin
  for item in select * from (values
    ('rasafa-issued','rasafa'),('karkh-issued','karkh'),('najaf-issued','najaf'),
    ('legacy-fallback','karkh'),('blank-fallback','karkh'),
    ('manager','manager'),('cfo','cfo'),('legacy','legacy')
  ) confirmations(project_key,employee_key) loop
    employee:=md5('accountant-branch-'||item.employee_key)::uuid;
    site:=md5('accountant-branch-project-'||item.project_key)::uuid;
    receipt:=public.confirm_finance_first_payment(site,4,100000,employee);
    assert (receipt->>'confirmed_by')::uuid=employee,'The authorized branch accountant was not attributed';
    assert exists(select 1 from public.finance_first_payments where project_id=site and confirmed_by=employee),
      'A permitted branch or central Finance role could not confirm its contract';
  end loop;
end;
$branch_confirmations$;

do $branch_rejections$
declare item record; employee uuid; site uuid;
begin
  for item in select * from (values
    ('rasafa-denied','rasafa'),('karkh-denied','karkh'),('unsupported','karkh'),('no-fallback','karkh')
  ) rejections(project_key,employee_key) loop
    employee:=md5('accountant-branch-'||item.employee_key)::uuid;
    site:=md5('accountant-branch-project-'||item.project_key)::uuid;
    perform pg_temp.accountant_expect_error(format('select public.confirm_finance_first_payment(%L,4,100000,%L)',site,employee),
      '42501','An accountant confirmed another branch or an unsupported branch');
    assert not exists(select 1 from public.finance_first_payments where project_id=site),'A rejected branch payment created a receipt';
    assert exists(select 1 from public.sales_workflows where project_id=site and stage='signed' and revision=4),
      'A rejected branch payment released the project to Operations';
  end loop;

  -- Simulate an old unassigned Accountant during this rollback-only transaction.
  -- Both the payment check and the deferred profile invariant must fail closed.
  employee:=md5('accountant-branch-unassigned')::uuid;
  update public.profiles set role='Accountant' where id=employee;
  perform pg_temp.accountant_expect_error(format('select public.confirm_finance_first_payment(%L,4,100000,%L)',
    md5('accountant-branch-project-unassigned')::uuid,employee),'42501','An unassigned accountant confirmed a payment');
  perform pg_temp.accountant_expect_error('set constraints profiles_accountant_branch_required immediate',
    '22023','An unassigned Accountant could be committed');
  update public.profiles set role='CFO' where id=employee;
end;
$branch_rejections$;

do $employee_invariants$
declare administrator uuid:=md5('accountant-branch-admin')::uuid; employee uuid; updated timestamptz; result jsonb;
begin
  employee:=md5('accountant-branch-role-only')::uuid;
  select updated_at into updated from public.profiles where id=employee;
  perform pg_temp.accountant_expect_error(format(
    'do $role_only$ begin perform public.update_employee_profile(%L,%L,%L,''Synthetic accountant'',''accountant.branch.role-only'',''Accountant'',true); set constraints profiles_accountant_branch_required immediate; end; $role_only$',
    administrator,employee,updated),'22023','The older role-only RPC bypassed the required Accountant branch');
  assert exists(select 1 from public.profiles where id=employee and role::text='CFO' and branch is null),
    'A rejected role-only conversion changed the employee';

  employee:=md5('accountant-branch-converted')::uuid;
  select updated_at into updated from public.profiles where id=employee;
  perform pg_temp.accountant_expect_error(format(
    'select public.update_employee_profile_with_branch(%L,%L,%L,''Synthetic accountant'',''accountant.branch.converted'',''Accountant'',true,null)',
    administrator,employee,updated),'22023','The branch wrapper accepted an unassigned Accountant');
  result:=public.update_employee_profile_with_branch(administrator,employee,updated,
    'Synthetic accountant','accountant.branch.converted','Accountant',true,'Rasafa');
  assert result->>'role'='Accountant' and result->>'branch'='Rasafa','The atomic branch assignment failed';
  -- Earlier deferred events must inspect the final row, including the event
  -- emitted between the wrapper's role update and its branch update.
  set constraints profiles_accountant_branch_required immediate;
  assert exists(select 1 from public.profiles where id=employee and role::text='Accountant' and branch='Rasafa');
  assert not has_function_privilege('authenticated','public.accountant_branch_access_ready()','EXECUTE');
  assert not has_function_privilege('anon','public.accountant_branch_access_ready()','EXECUTE');
  assert has_function_privilege('service_role','public.accountant_branch_access_ready()','EXECUTE');
  assert public.accountant_branch_access_ready(),'The Accountant migration readiness marker is missing';
  assert exists(select 1 from pg_trigger where tgrelid='public.profiles'::regclass
    and tgname='profiles_accountant_branch_required' and tgdeferrable and tginitdeferred and tgenabled='O'),
    'The deferred Accountant branch guard is missing';
end;
$employee_invariants$;

-- Exercise the installed permissions without upgrading locks on existing
-- production tables by adding test-only GRANTs or policies.
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub',md5('accountant-branch-rasafa')::uuid::text,true);
do $direct_isolation$
begin
  assert not exists(select 1 from public.projects where id in (
    md5('accountant-branch-project-rasafa-issued')::uuid,md5('accountant-branch-project-karkh-issued')::uuid
  )),'Accountants bypassed the Finance API through projects';
  if has_table_privilege('authenticated','public.sales_workflows','SELECT') then
    assert not exists(select 1 from public.sales_workflows where project_id in (
      md5('accountant-branch-project-rasafa-issued')::uuid,md5('accountant-branch-project-karkh-issued')::uuid
    )),'Accountants bypassed the Finance API through contracts';
  else
    perform pg_temp.accountant_expect_error(
      'select 1 from public.sales_workflows where project_id=md5(''accountant-branch-project-rasafa-issued'')::uuid',
      '42501','An Accountant read contracts without table access');
  end if;
  assert not has_table_privilege('authenticated','public.finance_first_payments','SELECT'),
    'Authenticated sessions gained direct receipt access';
  perform pg_temp.accountant_expect_error(
    'select 1 from public.finance_first_payments where project_id=md5(''accountant-branch-project-rasafa-issued'')::uuid',
    '42501','An Accountant bypassed the Finance API through receipts');
  assert not has_function_privilege('authenticated','public.confirm_finance_first_payment(uuid,integer,numeric,uuid)','EXECUTE');
end;
$direct_isolation$;
reset role;
rollback;
