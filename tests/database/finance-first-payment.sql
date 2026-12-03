-- This complete security fixture runs inside a rollback-only savepoint. It
-- never confirms a real customer's payment or alters an existing account.
begin;
set local plpgsql.check_asserts=on;
select set_config('request.jwt.claim.role','service_role',true);

create function pg_temp.finance_expect_error(statement text,expected_code text,label text) returns void language plpgsql as $$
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
declare administrator uuid:=md5('finance-fixture-admin')::uuid; employee uuid; employee_role text;
  role_key text; customer uuid; site uuid; contract jsonb; relation record; quote uuid; version uuid; agreement uuid;
begin
  insert into auth.users(id,email) values(administrator,'finance-fixture-admin@example.invalid');
  insert into public.profiles(id,email,full_name,username,role,is_active,status)
  values(administrator,'finance-fixture-admin@example.invalid','Finance fixture administrator','finance.fixture.admin','Admin',true,'Active')
  on conflict(id) do update set role='Admin',is_active=true,status='Active';
  perform set_config('request.jwt.claim.sub',administrator::text,true);
  foreach employee_role in array array['Finance Manager','Accountant','CFO','Finance / Accountant','Operations Manager','Branch Manager','Indoor Sales','HR'] loop
    role_key:=lower(replace(replace(employee_role,' / ','-'),' ','-'));
    employee:=md5('finance-fixture-'||employee_role)::uuid;
    insert into auth.users(id,email) values(employee,'finance-fixture-'||role_key||'@example.invalid');
    insert into public.profiles(id,email,full_name,username,role,branch,is_active,status)
    values(employee,'finance-fixture-'||role_key||'@example.invalid','Finance fixture employee','finance.fixture.'||role_key,
      employee_role::public.app_role,case when employee_role in ('Finance Manager','Accountant','CFO','Finance / Accountant') then null else 'Karkh' end,true,'Active')
    on conflict(id) do update set role=excluded.role,branch=excluded.branch,is_active=true,status='Active';
  end loop;
  -- A deactivated finance employee cannot confirm, even with a stale session.
  employee:=md5('finance-fixture-inactive')::uuid;
  insert into auth.users(id,email) values(employee,'finance-fixture-inactive@example.invalid');
  insert into public.profiles(id,email,username,role,is_active,status)
  values(employee,'finance-fixture-inactive@example.invalid','finance.fixture.inactive','CFO',false,'Inactive')
  on conflict(id) do update set role='CFO',is_active=false,status='Inactive';

  customer:=md5('finance-fixture-client')::uuid;
  insert into public.clients(id,client_name,created_by) values(customer,'Synthetic Finance client',administrator);
  foreach role_key in array array['Finance Manager','Accountant','CFO','Finance / Accountant','Admin','invalid','unsigned','closed','stale','legacy-handoff','profile-edit'] loop
    site:=md5('finance-fixture-project-'||role_key)::uuid;
    insert into public.projects(id,project_number,project_name,client_id,branch,created_by,owner_id,sales_status,structure_readiness)
    values(site,'TEST-FINANCE-'||role_key,'Synthetic Finance project',customer,'Karkh',administrator,administrator,'new_lead','ready');
    contract:=jsonb_build_object('number','CT-FINANCE-'||role_key,'quotation',jsonb_build_object('lines','[]'::jsonb,'total',1200000.50,'currency','IQD'),
      'project',jsonb_build_object('name','Frozen signed project'),'client',jsonb_build_object('name','Frozen signed client'));
    insert into public.sales_workflows(project_id,revision,stage,quotation,contract,evidence,signed_at)
    values(site,8,case when role_key='unsigned' then 'contract' else 'signed' end,
      '{"lines":[],"total":99999999,"currency":"USD"}',contract,
      case when role_key='unsigned' then null else '{"method":"hard_copy","signer":"Synthetic signer","confirmed":true}'::jsonb end,
      case when role_key='unsigned' then null else now() end);
    update public.projects set sales_status=case when role_key='unsigned' then 'contract_generated' else 'contract_signed' end,status='Contract' where id=site;
  end loop;
  update public.projects set sales_status='cancelled',client_cancelled_at=now(),client_cancelled_by=administrator,
    client_cancellation_note='Synthetic closed fixture' where id=md5('finance-fixture-project-closed')::uuid;

  foreach role_key in array array['Admin','legacy-handoff'] loop
    site:=md5('finance-fixture-project-'||role_key)::uuid;
    quote:=md5('finance-fixture-quotation-'||role_key)::uuid;
    version:=md5('finance-fixture-version-'||role_key)::uuid;
    agreement:=md5('finance-fixture-contract-'||role_key)::uuid;
    insert into public.quotations(id,quotation_number,project_id,client_id,grand_total,created_by)
    values(quote,'TEST-FINANCE-Q-'||role_key,site,customer,1200000.50,administrator);
    insert into public.quotation_versions(id,quotation_id,version_number,status,grand_total,approved_at,approved_by,created_by)
    values(version,quote,1,'approved',1200000.50,now(),administrator,administrator);
    insert into public.contracts(id,contract_number,project_id,client_id,quotation_id,quotation_version_id,contract_value,created_by)
    values(agreement,'TEST-FINANCE-C-'||role_key,site,customer,quote,version,1200000.50,administrator);
  end loop;

  -- Simulate broad old SELECT policies/GRANTs. Finance-only restrictive rules
  -- must still win for both database rows and private storage metadata.
  for relation in select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relkind in ('r','p') loop
    execute format('grant select on public.%I to authenticated',relation.relname);
    execute format('create policy finance_fixture_broad_read on public.%I for select to authenticated using(true)',relation.relname);
  end loop;
  create policy finance_fixture_broad_read on storage.objects for select to authenticated using(true);
  grant select on storage.objects to authenticated;
end;
$fixtures$;

do $confirmations$
declare employee_role text; employee uuid; site uuid; result jsonb; original_contract jsonb;
  administrator uuid:=md5('finance-fixture-admin')::uuid;
begin
  foreach employee_role in array array['Finance Manager','Accountant','CFO','Finance / Accountant','Admin'] loop
    employee:=case when employee_role='Admin' then administrator else md5('finance-fixture-'||employee_role)::uuid end;
    site:=md5('finance-fixture-project-'||employee_role)::uuid;
    select contract into original_contract from public.sales_workflows where project_id=site;
    result:=public.confirm_finance_first_payment(site,8,123456.78,employee);
    assert result->>'currency'='IQD' and (result->>'amount')::numeric=123456.78,
      'Finance used the live quotation amount/currency instead of the frozen contract';
    assert result->>'contract_number'='CT-FINANCE-'||employee_role and (result->>'source_workflow_revision')::integer=8;
    assert (result->>'workflow_revision')::integer=9 and (result->>'confirmed_by')::uuid=employee;
    assert exists(select 1 from public.sales_workflows where project_id=site and stage='operations' and revision=9
      and accepted_by=employee and accepted_at=(result->>'confirmed_at')::timestamptz and contract=original_contract),
      'Payment confirmation did not atomically preserve the signed contract and move the workflow';
    assert exists(select 1 from public.projects where id=site and status::text='Production'
      and sales_status='transferred_to_operations' and responsible_department='operations'),
      'Payment confirmation did not release the project to Operations';
    assert exists(select 1 from public.audit_events where entity_id=site and action='finance_first_payment_confirmed'
      and actor_id=employee and new_value->>'currency'='IQD'),'Finance confirmation audit attribution is missing';
    perform pg_temp.finance_expect_error(format('select public.confirm_finance_first_payment(%L,8,123456.78,%L)',site,employee),'40001','A repeated confirmation must not record another payment');
    perform pg_temp.finance_expect_error(format('update public.finance_first_payments set amount=1 where project_id=%L',site),'42501','A confirmed payment amount must be immutable');
    perform pg_temp.finance_expect_error(format('delete from public.finance_first_payments where project_id=%L',site),'42501','A confirmed payment must not be removable');
  end loop;
end;
$confirmations$;

do $rejections$
declare employee_role text; site uuid:=md5('finance-fixture-project-invalid')::uuid;
  finance_employee uuid:=md5('finance-fixture-Accountant')::uuid; invalid_amount text;
begin
  foreach employee_role in array array['Operations Manager','Branch Manager','Indoor Sales','HR'] loop
    perform pg_temp.finance_expect_error(format('select public.confirm_finance_first_payment(%L,8,100,%L)',site,md5('finance-fixture-'||employee_role)::uuid),'42501','A nonfinance actor confirmed a first payment');
  end loop;
  perform pg_temp.finance_expect_error(format('select public.confirm_finance_first_payment(%L,8,100,%L)',site,md5('finance-fixture-inactive')::uuid),'42501','An inactive finance actor confirmed a payment');
  foreach invalid_amount in array array['null','0','-1','0.001','1200000.51','10000000000000000','''NaN''::numeric','''Infinity''::numeric'] loop
    perform pg_temp.finance_expect_error(format('select public.confirm_finance_first_payment(%L,8,%s,%L)',site,invalid_amount,finance_employee),'22023','An invalid first-payment amount was accepted');
  end loop;
  perform pg_temp.finance_expect_error(format('select public.confirm_finance_first_payment(%L,7,100,%L)',site,finance_employee),'40001','An obsolete contract revision was accepted');
  perform pg_temp.finance_expect_error(format('select public.confirm_finance_first_payment(%L,8,100,%L)',md5('finance-fixture-project-unsigned')::uuid,finance_employee),'22023','An unsigned contract was accepted');
  perform pg_temp.finance_expect_error(format('select public.confirm_finance_first_payment(%L,8,100,%L)',md5('finance-fixture-project-closed')::uuid,finance_employee),'P0002','A closed contract was accepted');
  assert not exists(select 1 from public.finance_first_payments where project_id=site),'A rejected confirmation leaked a payment row';
  assert exists(select 1 from public.sales_workflows where project_id=site and stage='signed' and revision=8 and accepted_at is null),'A rejected confirmation advanced the workflow';
  perform pg_temp.finance_expect_error(format('update public.sales_workflows set stage=''operations'',accepted_at=now(),accepted_by=%L where project_id=%L',finance_employee,site),'42501','A direct workflow update bypassed Finance');
  perform pg_temp.finance_expect_error(format('update public.projects set status=''Production'' where id=%L',site),'42501','A direct project update bypassed Finance');
  perform pg_temp.finance_expect_error(format('update public.projects set sales_status=''transferred_to_operations'' where id=%L',site),'42501','A direct project handoff bypassed Finance');
  perform pg_temp.finance_expect_error(format('select public.advance_sales_flow(%L,''accept'',8,''{}'',%L)',site,md5('finance-fixture-Operations Manager')::uuid),'42501','The older Operations accept RPC bypassed Finance');
  perform pg_temp.finance_expect_error(format('update public.sales_workflows set project_id=%L where project_id=%L',site,md5('finance-fixture-project-Admin')::uuid),'42501','An old Operations workflow was transplanted to an unpaid project');
  perform pg_temp.finance_expect_error(format('update public.projects set id=%L where id=%L',site,md5('finance-fixture-project-Admin')::uuid),'42501','An old Operations project was transplanted to an unpaid project');
  perform pg_temp.finance_expect_error(format('insert into public.operations_handoffs(id,project_id,contract_id,quotation_version_id,created_by) values(%L,%L,%L,%L,%L)',
    md5('finance-fixture-handoff-pending')::uuid,md5('finance-fixture-project-legacy-handoff')::uuid,
    md5('finance-fixture-contract-legacy-handoff')::uuid,md5('finance-fixture-version-legacy-handoff')::uuid,
    md5('finance-fixture-admin')::uuid),'42501','A legacy handoff insert bypassed Finance');
  perform pg_temp.finance_expect_error(format('select public.sign_contract_and_create_handoff(%L,''signature'',''Client'',now(),''signature'',''Sales'',now(),%L)',
    md5('finance-fixture-contract-legacy-handoff')::uuid,md5('finance-fixture-admin')::uuid),
    '42501','A legacy contract-signing RPC bypassed Finance');
  insert into public.operations_handoffs(id,project_id,contract_id,quotation_version_id,status,accepted_at,accepted_by,created_by)
  values(md5('finance-fixture-handoff-paid')::uuid,md5('finance-fixture-project-Admin')::uuid,
    md5('finance-fixture-contract-Admin')::uuid,md5('finance-fixture-version-Admin')::uuid,
    'accepted',now(),md5('finance-fixture-admin')::uuid,md5('finance-fixture-admin')::uuid);
  perform pg_temp.finance_expect_error(format('update public.operations_handoffs set project_id=%L where id=%L',
    site,md5('finance-fixture-handoff-paid')::uuid),'42501','An accepted legacy handoff was transplanted to an unpaid project');
end;
$rejections$;

do $employee_roles$
declare administrator uuid:=md5('finance-fixture-admin')::uuid; employee uuid:=md5('finance-fixture-HR')::uuid;
  target uuid:=md5('finance-fixture-Indoor Sales')::uuid; updated timestamptz; result jsonb;
begin
  select updated_at into updated from public.profiles where id=target;
  perform pg_temp.finance_expect_error(format('select public.update_employee_profile(%L,%L,%L,''Finance target'',''finance.fixture.target'',''CFO'',true)',employee,target,updated),'42501','HR assigned a central finance role');
  result:=public.update_employee_profile_with_branch(administrator,target,updated,'Finance target','finance.fixture.target','CFO',true,null);
  assert result->>'role'='CFO' and result->>'branch' is null,'Admin could not assign a central Finance role without a branch';
  assert exists(select 1 from public.profiles where id=target and role::text='CFO' and branch is null),'Finance profile branch was not cleared';
end;
$employee_roles$;

set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
do $client_isolation$
declare employee_role text; employee uuid; relation record; visible bigint;
begin
  foreach employee_role in array array['Finance Manager','Accountant','CFO','Finance / Accountant'] loop
    employee:=md5('finance-fixture-'||employee_role)::uuid;
    perform set_config('request.jwt.claim.sub',employee::text,true);
    for relation in select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='public' and c.relkind in ('r','p') loop
      execute format('select count(*) from public.%I',relation.relname) into visible;
      if relation.relname='profiles' then
        assert visible=1,'A Finance account could not read only its own profile';
      else assert visible=0,format('A Finance account read nonfinance data directly from %s',relation.relname); end if;
    end loop;
    assert not exists(select 1 from storage.objects),'A Finance account read storage files directly';
    assert not has_function_privilege('authenticated','public.confirm_finance_first_payment(uuid,integer,numeric,uuid)','EXECUTE'),
      'Finance confirmation must pass through the authenticated server';
    perform pg_temp.finance_expect_error(format('update public.profiles set full_name=''Tamper'' where id=%L',employee),'42501','A Finance account directly changed its profile');
    perform pg_temp.finance_expect_error('select public.claim_sales_follow_up_task(null::uuid,null::uuid)','42501','A Finance account called a legacy follow-up RPC');
    perform pg_temp.finance_expect_error('select public.create_measurement_request(null::uuid,null::uuid,null::timestamptz,null::text,null::uuid)','42501','A Finance account called a legacy measurement RPC');
  end loop;
  perform set_config('request.jwt.claim.sub',md5('finance-fixture-admin')::uuid::text,true);
  assert exists(select 1 from public.projects where project_number='TEST-FINANCE-Admin'),'Admin lost existing project visibility';
  assert (select count(*) from public.profiles)>1,'Admin lost existing employee directory access';
end;
$client_isolation$;
reset role;
rollback;
