-- Synthetic records only; this fixture must always be rolled back.
begin;
set local plpgsql.check_asserts=on;
select set_config('request.jwt.claim.role','service_role',true);

create function pg_temp.finance_exception_expect_error(statement text,expected_code text,label text) returns void language plpgsql as $$
declare denied boolean:=false;
begin
  begin execute statement;
  exception when others then
    if sqlstate is distinct from expected_code then raise; end if;
    denied:=true;
  end;
  assert denied,label;
end;
$$;

do $fixtures$
declare administrator uuid:=md5('finance-exception-admin')::uuid; person record; item record;
  employee uuid; customer uuid:=md5('finance-exception-client')::uuid; site uuid; snapshot jsonb;
begin
  insert into auth.users(id,email) values(administrator,'finance-exception-admin@example.invalid');
  insert into public.profiles(id,email,full_name,username,role,is_active,status)
  values(administrator,'finance-exception-admin@example.invalid','Exception fixture Admin','finance.exception.admin','Admin',true,'Active')
  on conflict(id) do update set role='Admin',is_active=true,status='Active';
  perform set_config('request.jwt.claim.sub',administrator::text,true);
  for person in select * from (values
    ('rasafa','Accountant','Rasafa',true),('karkh','Accountant','Karkh',true),
    ('director','Sales Director',null,true),('cfo','CFO',null,true),('owner','Company Owner',null,true),
    ('manager','Finance Manager',null,true),('inactive','CFO',null,false),('ceo','CEO',null,true),
    ('indoor','Indoor Sales','Karkh',true),('unnamed','Sales Director',null,true),('blank','Sales Director',null,true)
  ) employees(key,role,branch,active) loop
    employee:=md5('finance-exception-'||person.key)::uuid;
    insert into auth.users(id,email) values(employee,'finance-exception-'||person.key||'@example.invalid');
    insert into public.profiles(id,email,full_name,username,role,branch,is_active,status)
    values(employee,'finance-exception-'||person.key||'@example.invalid',
      case when person.key='unnamed' then null when person.key='blank' then '   ' else 'Trusted '||person.key end,
      case when person.key in ('unnamed','blank') then null else 'finance.exception.'||person.key end,
      person.role::public.app_role,person.branch,person.active,case when person.active then 'Active' else 'Inactive' end)
    on conflict(id) do update set full_name=excluded.full_name,username=excluded.username,role=excluded.role,
      branch=excluded.branch,is_active=excluded.is_active,status=excluded.status;
  end loop;
  insert into public.clients(id,client_name,created_by) values(customer,'Synthetic exception client',administrator);
  for item in select * from (values
    ('director','Karkh','Rasafa'),('owner','Governorates','Karkh'),('cfo','Najaf','Najaf'),
    ('small-payment','Rasafa','Rasafa'),('already-paid','Rasafa','Rasafa'),
    ('invalid-authorizer','Rasafa','Rasafa'),('cross-branch','Rasafa','Karkh'),
    ('stale','Rasafa','Rasafa'),('unsigned','Rasafa','Rasafa'),('closed','Rasafa','Rasafa'),
    ('bad-total','Rasafa','Rasafa'),('bad-currency','Rasafa','Rasafa'),('bad-signer','Rasafa','Rasafa')
  ) projects(key,branch,contract_branch) loop
    site:=md5('finance-exception-project-'||item.key)::uuid;
    insert into public.projects(id,project_number,project_name,client_id,branch,governorate,created_by,owner_id,sales_status,structure_readiness)
    values(site,'TEST-EXCEPTION-'||item.key,'Synthetic exception project',customer,item.branch,
      case when item.branch='Governorates' then 'الحلة' else null end,administrator,administrator,'new_lead','ready');
    snapshot:=jsonb_build_object('number','CT-EXCEPTION-'||item.key,'branch',item.contract_branch,
      'quotation',jsonb_build_object('lines','[]'::jsonb,'total',1000000,'currency','IQD'));
    if item.key='bad-total' then snapshot:=jsonb_set(snapshot,'{quotation,total}','0'); end if;
    if item.key='bad-currency' then snapshot:=jsonb_set(snapshot,'{quotation,currency}','"bad"'); end if;
    insert into public.sales_workflows(project_id,revision,stage,quotation,contract,evidence,signed_at)
    values(site,4,case when item.key='unsigned' then 'contract' else 'signed' end,
      '{"lines":[],"total":1000000,"currency":"IQD"}',snapshot,
      case when item.key='unsigned' then null
        when item.key='bad-signer' then '{"method":"hard_copy","signer":"   ","confirmed":true}'::jsonb
        else '{"method":"hard_copy","signer":"Synthetic signer","confirmed":true}'::jsonb end,
      case when item.key='unsigned' then null else now() end);
    update public.projects set sales_status=case when item.key='unsigned' then 'contract_generated' else 'contract_signed' end,
      status='Contract' where id=site;
  end loop;
  update public.projects set sales_status='cancelled',client_cancelled_at=now(),client_cancelled_by=administrator,
    client_cancellation_note='Synthetic exception cancellation' where id=md5('finance-exception-project-closed')::uuid;
  assert public.finance_payment_exceptions_ready(),'The exception schema guards are not ready';
end;
$fixtures$;

do $normal_payments$
declare employee uuid:=md5('finance-exception-rasafa')::uuid; site uuid; receipt jsonb;
begin
  site:=md5('finance-exception-project-small-payment')::uuid;
  receipt:=public.confirm_finance_first_payment(site,4,1,employee);
  assert (receipt->>'amount')::numeric=1,'A normal payment below 50% was rejected or changed';
  assert not exists(select 1 from public.finance_first_payment_exceptions where project_id=site),
    'A normal small payment invented an exception';
  site:=md5('finance-exception-project-already-paid')::uuid;
  perform public.confirm_finance_first_payment(site,4,100000,employee);
  perform pg_temp.finance_exception_expect_error(format('select public.release_finance_payment_exception(%L,4,%L,%L)',
    site,md5('finance-exception-director')::uuid,employee),'40001','An already-paid contract gained an exception');
  assert not exists(select 1 from public.finance_first_payment_exceptions where project_id=site);
end;
$normal_payments$;

do $allowed_exceptions$
declare item record; site uuid; recorder uuid; authorizer uuid; released jsonb; original_contract jsonb;
begin
  for item in select * from (values ('director','rasafa','director'),('owner','karkh','owner'),('cfo','manager','cfo'))
    approvals(project_key,recorder_key,authorizer_key) loop
    site:=md5('finance-exception-project-'||item.project_key)::uuid;
    recorder:=md5('finance-exception-'||item.recorder_key)::uuid;
    authorizer:=md5('finance-exception-'||item.authorizer_key)::uuid;
    select contract into original_contract from public.sales_workflows where project_id=site;
    if item.project_key='director' then
      released:=public.release_finance_payment_exception(site,4,authorizer,recorder,'  استثناء معتمد قبل استلام الدفعة  ');
      assert released->>'note'='استثناء معتمد قبل استلام الدفعة','The optional exception note was not normalized and saved';
    elsif item.project_key='cfo' then
      released:=public.release_finance_payment_exception(site,4,authorizer,recorder,'   ');
      assert released->>'note' is null,'A blank optional exception note was not normalized to null';
    else
      released:=public.release_finance_payment_exception(site,4,authorizer,recorder);
      assert released->>'note' is null,'Omitting an optional exception note did not store null';
    end if;
    assert (released->>'authorized_by')::uuid=authorizer and (released->>'recorded_by')::uuid=recorder;
    assert released->>'authorized_by_name'='Trusted '||item.authorizer_key,'The trusted authorizer name was not frozen';
    assert (released->>'workflow_revision')::integer=5 and (released->>'source_workflow_revision')::integer=4;
    assert not (released ? 'amount') and not (released ? 'currency'),'An exception was returned as a payment receipt';
    assert not exists(select 1 from public.finance_first_payments where project_id=site),'An exception invented money received';
    assert exists(select 1 from public.sales_workflows where project_id=site and stage='operations' and revision=5
      and accepted_by=recorder and accepted_at=(released->>'recorded_at')::timestamptz and contract=original_contract),
      'An authorized exception did not atomically preserve the contract and release Operations';
    assert exists(select 1 from public.projects where id=site and status::text='Production'
      and sales_status='transferred_to_operations' and responsible_department='operations');
    assert exists(select 1 from public.audit_events where entity_id=site and actor_id=recorder
      and action='finance_first_payment_exception_recorded' and new_value->>'payment_received'='false'
      and (new_value->>'authorized_by')::uuid=authorizer and new_value->>'note' is not distinct from released->>'note'),
      'The exception audit lost authorizer, recorder or note attribution';
    perform pg_temp.finance_exception_expect_error(format('select public.release_finance_payment_exception(%L,4,%L,%L)',
      site,authorizer,recorder),'40001','A repeated release recorded a second exception');
    perform pg_temp.finance_exception_expect_error(format('select public.confirm_finance_first_payment(%L,5,100,%L)',
      site,recorder),'40001','An exception later gained a fictitious first-payment receipt');
    perform pg_temp.finance_exception_expect_error(format('update public.finance_first_payment_exceptions set authorized_by_name=''Changed'' where project_id=%L',site),
      '42501','An exception authorizer snapshot was mutable');
    perform pg_temp.finance_exception_expect_error(format('delete from public.finance_first_payment_exceptions where project_id=%L',site),
      '42501','A released exception could be deleted');
  end loop;
  update public.profiles set full_name='Renamed director',role='CEO' where id=md5('finance-exception-director')::uuid;
  assert exists(select 1 from public.finance_first_payment_exceptions where project_id=md5('finance-exception-project-director')::uuid
    and authorized_by_name='Trusted director' and authorized_by_role='Sales Director'),
    'An employee rename or role change rewrote exception history';
end;
$allowed_exceptions$;

do $rejected_exceptions$
declare item record; site uuid:=md5('finance-exception-project-invalid-authorizer')::uuid;
  accountant uuid:=md5('finance-exception-rasafa')::uuid; allowed_authorizer uuid:=md5('finance-exception-owner')::uuid;
  invalid_authorizer uuid;
begin
  foreach invalid_authorizer in array array[
    null::uuid,md5('finance-exception-manager')::uuid,md5('finance-exception-inactive')::uuid,
    md5('finance-exception-ceo')::uuid,md5('finance-exception-unnamed')::uuid,
    md5('finance-exception-blank')::uuid,md5('finance-exception-missing')::uuid
  ] loop
    perform pg_temp.finance_exception_expect_error(format('select public.release_finance_payment_exception(%L,4,%L,%L)',
      site,invalid_authorizer,accountant),'22023','An invalid, unnamed or inactive exception authorizer was accepted');
  end loop;
  perform pg_temp.finance_exception_expect_error(format('select public.release_finance_payment_exception(%L,4,%L,%L,%L)',
    site,allowed_authorizer,accountant,repeat('x',2001)),'22023','An overlong exception note was accepted');
  perform pg_temp.finance_exception_expect_error(format('select public.release_finance_payment_exception(%L,4,%L,%L)',
    site,allowed_authorizer,md5('finance-exception-indoor')::uuid),'42501','A non-Finance employee recorded an exception');
  perform pg_temp.finance_exception_expect_error(format('select public.release_finance_payment_exception(%L,4,%L,%L)',
    site,allowed_authorizer,md5('finance-exception-inactive')::uuid),'42501','An inactive Finance employee recorded an exception');
  for item in select * from (values
    ('cross-branch',4,'42501'),('stale',3,'40001'),('unsigned',4,'22023'),('closed',4,'P0002'),
    ('bad-total',4,'22023'),('bad-currency',4,'22023'),('bad-signer',4,'22023')
  ) invalid_projects(project_key,revision,error_code) loop
    perform pg_temp.finance_exception_expect_error(format('select public.release_finance_payment_exception(%L,%s,%L,%L)',
      md5('finance-exception-project-'||item.project_key)::uuid,item.revision,allowed_authorizer,accountant),
      item.error_code,'An invalid or unauthorized contract was released without payment');
  end loop;
  assert not exists(select 1 from public.finance_first_payment_exceptions where project_id=site),
    'A rejected exception created authorization history';
  assert exists(select 1 from public.sales_workflows where project_id=site and stage='signed' and revision=4 and accepted_at is null);
  perform pg_temp.finance_exception_expect_error(format('update public.sales_workflows set stage=''operations'',accepted_at=now(),accepted_by=%L where project_id=%L',accountant,site),
    '42501','Operations started without a receipt or authorized exception');
  perform pg_temp.finance_exception_expect_error(format('update public.projects set status=''Production'' where id=%L',site),
    '42501','A direct project transition bypassed the Finance release guard');
  assert not has_function_privilege('authenticated','public.release_finance_payment_exception(uuid,integer,uuid,uuid,text)','EXECUTE');
  assert not has_function_privilege('anon','public.release_finance_payment_exception(uuid,integer,uuid,uuid,text)','EXECUTE');
  assert not has_function_privilege('authenticated','public.finance_payment_exceptions_ready()','EXECUTE');
  assert not has_function_privilege('anon','public.finance_payment_exceptions_ready()','EXECUTE');
  assert public.finance_payment_exceptions_ready(),'An exception changed its schema guards';
end;
$rejected_exceptions$;

-- Broad legacy reads cannot expose even an accountant's own exception rows.
grant select on public.finance_first_payment_exceptions to authenticated;
create policy finance_exception_fixture_broad_read on public.finance_first_payment_exceptions for select to authenticated using(true);
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
do $direct_isolation$
declare employee_key text;
begin
  foreach employee_key in array array['rasafa','karkh','cfo','manager'] loop
    perform set_config('request.jwt.claim.sub',md5('finance-exception-'||employee_key)::uuid::text,true);
    assert not exists(select 1 from public.finance_first_payment_exceptions where project_id in (
      md5('finance-exception-project-director')::uuid,md5('finance-exception-project-owner')::uuid,
      md5('finance-exception-project-cfo')::uuid
    )),'A Finance account bypassed the Finance API to read exceptions directly';
  end loop;
end;
$direct_isolation$;
reset role;
rollback;
