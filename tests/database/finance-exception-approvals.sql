-- Synthetic records only. Run after the approval migration; all writes roll back.
begin;
set local plpgsql.check_asserts=on;
select set_config('request.jwt.claim.role','service_role',true);
create temporary table finance_approval_fixture_ids(key text primary key,id uuid not null) on commit drop;
create function pg_temp.finance_approval_id(p_key text) returns uuid language sql as $$
  select id from finance_approval_fixture_ids where key=p_key
$$;
create function pg_temp.finance_approval_expect_error(statement text,expected_code text,label text) returns void language plpgsql as $$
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

do $setup$
declare administrator uuid:=gen_random_uuid(); person record; employee uuid; site uuid; customer uuid:=gen_random_uuid(); project_key text;
begin
  insert into finance_approval_fixture_ids values('administrator',administrator);
  insert into auth.users(id,email) values(administrator,administrator||'@example.invalid');
  insert into public.profiles(id,email,full_name,username,role,is_active,status)
  values(administrator,administrator||'@example.invalid','Synthetic approval admin','approval.admin.'||administrator,'Admin',true,'Active')
  on conflict(id) do update set full_name=excluded.full_name,username=excluded.username,role='Admin',is_active=true,status='Active';
  perform set_config('request.jwt.claim.sub',administrator::text,true);
  for person in select * from (values
    ('recorder','Accountant','Rasafa'),('director','Admin',null),('other-director','Sales Director',null),
    ('cfo','CFO',null),('unrelated-admin','Admin',null),('wrong-branch','Accountant','Karkh')
  ) employees(key,role,branch) loop
    employee:=gen_random_uuid();
    insert into finance_approval_fixture_ids values(person.key,employee);
    insert into auth.users(id,email) values(employee,employee||'@example.invalid');
    insert into public.profiles(id,email,full_name,username,role,branch,is_active,status)
    values(employee,employee||'@example.invalid','Synthetic '||person.key,'approval.'||employee,
      person.role::public.app_role,person.branch,true,'Active')
    on conflict(id) do update set full_name=excluded.full_name,username=excluded.username,role=excluded.role,
      branch=excluded.branch,is_active=true,status='Active';
  end loop;
  insert into public.finance_exception_authorizers(profile_id,authorizer_role,assignment_note)
  values(pg_temp.finance_approval_id('director'),'Sales Director','Synthetic designated approval director');
  insert into public.clients(id,client_name,created_by) values(customer,'Synthetic approval customer '||customer,administrator);
  foreach project_key in array array['partial','zero','legacy','full','reject','stale','changed-contract','changed-evidence',
    'inactive','recorder-branch','archived','invalid','history'] loop
    site:=gen_random_uuid();
    insert into finance_approval_fixture_ids values(project_key,site);
    insert into public.projects(id,project_number,project_name,client_id,branch,created_by,owner_id,sales_status,structure_readiness)
    values(site,'TEST-APPROVAL-'||site,'Synthetic approval project',customer,'Rasafa',administrator,administrator,'new_lead','ready');
    insert into public.sales_workflows(project_id,revision,stage,quotation,contract,evidence,signed_at)
    values(site,4,'signed','{"lines":[],"total":1000000,"currency":"IQD"}',
      jsonb_build_object('number','CT-APPROVAL-'||site,'branch','Rasafa',
        'quotation',jsonb_build_object('lines','[]'::jsonb,'total',1000000,'currency','IQD')),
      '{"method":"hard_copy","signer":"Synthetic signer","confirmed":true}',now());
    update public.projects set sales_status='contract_signed',status='Contract' where id=site;
  end loop;
  assert public.finance_exception_approvals_ready(),'The approval schema and preserved Finance guards are not ready';
end;
$setup$;

do $pending_and_approval$
declare item record; site uuid; request jsonb; result jsonb; request_id uuid; old_flow jsonb; old_project jsonb;
  recorder uuid:=pg_temp.finance_approval_id('recorder'); director uuid:=pg_temp.finance_approval_id('director');
begin
  for item in select * from (values ('partial',250000.50::numeric),('zero',0::numeric),('legacy',0::numeric),('full',1000000::numeric)) cases(key,amount) loop
    site:=pg_temp.finance_approval_id(item.key);
    select to_jsonb(f) into old_flow from public.sales_workflows f where project_id=site;
    select to_jsonb(p) into old_project from public.projects p where id=site;
    if item.key='legacy' then
      request:=public.release_finance_payment_exception(site,4,director,recorder,'Legacy client asks for approval');
    elsif item.key='zero' then
      request:=public.release_finance_payment_exception_with_amount(site,4,director,recorder,null,0);
    else
      request:=public.request_finance_payment_exception(site,4,director,recorder,'Actual amount reported for review',item.amount);
    end if;
    request_id:=(request->>'id')::uuid;
    assert request->>'status'='pending' and (request->>'amount')::numeric=item.amount;
    assert (request->>'assigned_to')::uuid=director and request->>'assigned_to_role'='Sales Director';
    assert (request->>'requested_by')::uuid=recorder and request->>'source_workflow_revision'='4';
    assert not exists(select 1 from public.finance_first_payments where project_id=site),'Pending requests invented a payment receipt';
    assert not exists(select 1 from public.finance_first_payment_exceptions where project_id=site),'Pending requests invented an approved exception';
    assert (select to_jsonb(f)=old_flow from public.sales_workflows f where project_id=site),'Request changed the workflow or signed contract';
    assert (select to_jsonb(p)=old_project from public.projects p where id=site),'Request prematurely transferred the project';
    assert exists(select 1 from public.notifications where recipient_id=director
      and event_type='finance_exception_requested' and link_path='/exceptions?requestId='||request_id::text
      and deduplication_key='finance-exception:'||request_id::text||':requested'),'Selected authorizer did not receive the request';
    assert exists(select 1 from public.audit_events where actor_id=recorder and entity_id=site
      and action='finance_payment_exception_requested' and (new_value->>'amount')::numeric=item.amount
      and new_value->>'status'='pending'),'Pending request amount is missing its audit';
    perform pg_temp.finance_approval_expect_error(format('select public.confirm_finance_first_payment(%L,4,100,%L)',site,recorder),
      '40001','Normal payment confirmation bypassed pending approval');
    perform pg_temp.finance_approval_expect_error(format('select public.release_finance_payment_exception_with_amount(%L,4,%L,%L,null,0)',site,director,recorder),
      '40001','A legacy client submitted a second pending request');
    perform pg_temp.finance_approval_expect_error(format('update public.sales_workflows set stage=''operations'',accepted_at=now() where project_id=%L',site),
      '42501','Workflow transfer bypassed pending approval');
    perform pg_temp.finance_approval_expect_error(format('update public.projects set status=''Production'',sales_status=''transferred_to_operations'',responsible_department=''operations'' where id=%L',site),
      '42501','Project transfer bypassed pending approval');
    perform pg_temp.finance_approval_expect_error(format('insert into public.operations_handoffs(project_id,contract_id,quotation_version_id) values(%L,%L,%L)',site,gen_random_uuid(),gen_random_uuid()),
      '42501','Operations preparation bypassed pending approval');
    -- Even a receipt must not permit an Operations transition while approval is
    -- pending. The enclosing subtransaction discards this synthetic receipt.
    begin
      insert into public.finance_first_payments(project_id,amount,currency,confirmed_by,contract_number,source_workflow_revision)
      values(site,100,'IQD',recorder,request->>'contract_number',4);
      perform pg_temp.finance_approval_expect_error(format('update public.sales_workflows set stage=''operations'' where project_id=%L',site),
        '42501','A receipt bypassed a pending payment-exception decision');
      raise exception using errcode='ZX002',message='Roll back synthetic receipt';
    exception when sqlstate 'ZX002' then null; end;
    perform pg_temp.finance_approval_expect_error(format('select public.decide_finance_payment_exception(%L,%L,''approve'')',request_id,recorder),
      '42501','The requester approved without an authorizer role');
    perform pg_temp.finance_approval_expect_error(format('select public.decide_finance_payment_exception(%L,%L,''approve'')',request_id,pg_temp.finance_approval_id('unrelated-admin')),
      '42501','An unrelated Admin approved the exception');
    perform pg_temp.finance_approval_expect_error(format('select public.decide_finance_payment_exception(%L,%L,''approve'')',request_id,pg_temp.finance_approval_id('other-director')),
      'P0002','Another eligible director approved someone else''s request');
    -- Match createAdminClient(selectedApprover): the trusted service JWT uses
    -- the selected person's header while the private receipt records Finance.
    perform set_config('request.headers',jsonb_build_object('x-alumex-actor-id',director)::text,true);
    result:=public.decide_finance_payment_exception(request_id,director,'approve','Reviewed by the selected authorizer');
    assert result->>'status'='approved' and (result->>'decided_by')::uuid=director and result->>'workflow_revision'='5';
    assert public.audit_actor_id()=director,'Approval did not restore the deciding person after recording the Finance receipt';
    assert exists(select 1 from public.finance_first_payment_exceptions where project_id=site and authorized_by=director
      and authorized_by_role='Sales Director' and recorded_by=recorder),'Approval did not preserve its actual authorizer and Finance recorder';
    if item.amount>0 then
      assert exists(select 1 from public.finance_first_payments where project_id=site and amount=item.amount and confirmed_by=recorder),
        'Approval lost or changed the actual reported payment';
    else
      assert not exists(select 1 from public.finance_first_payments where project_id=site),'Zero-payment approval invented a receipt';
    end if;
    assert exists(select 1 from public.sales_workflows where project_id=site and stage='operations' and revision=5
      and accepted_at is not null and contract=old_flow->'contract'),'Approved request failed to release exactly the signed contract';
    assert exists(select 1 from public.projects where id=site and status::text='Production' and responsible_department='operations');
    assert exists(select 1 from public.audit_events where entity_id=site and actor_id=director
      and action='finance_payment_exception_approved' and new_value->>'request_id'=request_id::text),'Approval was not attributed to the deciding person';
    assert exists(select 1 from public.notifications where recipient_id=recorder and event_type='finance_exception_approved'
      and deduplication_key='finance-exception:'||request_id::text||':approved'),'Finance did not receive the approval result';
    assert exists(select 1 from public.notifications where recipient_id=director and read_at is not null
      and deduplication_key='finance-exception:'||request_id::text||':requested'),'The decided request notification stayed unread';
    perform pg_temp.finance_approval_expect_error(format('select public.decide_finance_payment_exception(%L,%L,''approve'')',request_id,director),
      '40001','Approval released the same project twice');
    perform pg_temp.finance_approval_expect_error(format('update public.finance_payment_exception_requests set status=''pending'',decided_by=null,decided_at=null,decision_note=null where id=%L',request_id),
      '42501','A decided request was reopened');
    perform pg_temp.finance_approval_expect_error(format('update public.finance_first_payment_exceptions set note=''Changed'' where project_id=%L',site),
      '42501','An approved exception was mutable');
  end loop;
end;
$pending_and_approval$;

do $rejections_and_stale_requests$
declare item text; site uuid; request jsonb; new_request jsonb; request_id uuid;
  recorder uuid:=pg_temp.finance_approval_id('recorder'); director uuid:=pg_temp.finance_approval_id('director');
begin
  foreach item in array array['reject','stale','changed-contract','changed-evidence','archived'] loop
    site:=pg_temp.finance_approval_id(item);
    request:=public.request_finance_payment_exception(site,4,director,recorder,'Pending review',100);
    request_id:=(request->>'id')::uuid;
    if item='stale' then update public.sales_workflows set revision=5 where project_id=site;
    elsif item='changed-contract' then update public.sales_workflows set contract=jsonb_set(contract,'{quotation,total}','999999') where project_id=site;
    elsif item='changed-evidence' then update public.sales_workflows set evidence=evidence||'{"signer":"Changed signer"}' where project_id=site;
    elsif item='archived' then
      perform public.archive_projects(array[site],pg_temp.finance_approval_id('administrator'),'Synthetic Finance approval archive');
    end if;
    if item in ('stale','changed-contract','changed-evidence') then
      perform pg_temp.finance_approval_expect_error(format('select public.decide_finance_payment_exception(%L,%L,''approve'')',request_id,director),
        '40001','Approval accepted a changed signed contract');
    elsif item='archived' then
      perform pg_temp.finance_approval_expect_error(format('select public.decide_finance_payment_exception(%L,%L,''approve'')',request_id,director),
        'P0002','Approval accepted an archived project');
    end if;
    request:=public.decide_finance_payment_exception(request_id,director,'reject','Please resolve the outstanding payment.');
    assert request->>'status'='rejected';
    assert (select stage='signed' and accepted_at is null from public.sales_workflows where project_id=site);
    assert not exists(select 1 from public.finance_first_payments where project_id=site);
    assert not exists(select 1 from public.finance_first_payment_exceptions where project_id=site);
    assert exists(select 1 from public.notifications where recipient_id=recorder and event_type='finance_exception_rejected'
      and deduplication_key='finance-exception:'||request_id::text||':rejected');
    if item<>'archived' then
      new_request:=public.request_finance_payment_exception(site,case when item='stale' then 5 else 4 end,director,recorder,'Updated request',100);
      assert new_request->>'status'='pending' and new_request->>'id'<>request_id::text;
      assert (select count(*)=2 from public.finance_payment_exception_requests where project_id=site),'Rejection history was overwritten by resubmission';
    end if;
  end loop;
end;
$rejections_and_stale_requests$;

do $current_access_and_validation$
declare site uuid; request jsonb; request_id uuid; invalid numeric;
  recorder uuid:=pg_temp.finance_approval_id('recorder'); director uuid:=pg_temp.finance_approval_id('director');
begin
  site:=pg_temp.finance_approval_id('inactive');
  request:=public.request_finance_payment_exception(site,4,director,recorder,null,0);
  request_id:=(request->>'id')::uuid;
  update public.profiles set is_active=false,status='Inactive' where id=director;
  perform pg_temp.finance_approval_expect_error(format('select public.decide_finance_payment_exception(%L,%L,''approve'')',request_id,director),
    '42501','An inactive selected authorizer approved a request');
  assert (select status='pending' from public.finance_payment_exception_requests where id=request_id);
  update public.profiles set is_active=true,status='Active' where id=director;
  perform public.decide_finance_payment_exception(request_id,director,'reject');
  site:=pg_temp.finance_approval_id('recorder-branch');
  request:=public.request_finance_payment_exception(site,4,director,recorder,null,100);
  request_id:=(request->>'id')::uuid;
  update public.profiles set branch='Karkh' where id=recorder;
  perform pg_temp.finance_approval_expect_error(format('select public.decide_finance_payment_exception(%L,%L,''approve'')',request_id,director),
    '42501','Approval skipped the original accountant''s current branch guard');
  assert (select status='pending' from public.finance_payment_exception_requests where id=request_id),'Failed approval partially changed request status';
  assert (select stage='signed' from public.sales_workflows where project_id=site);
  update public.profiles set branch='Rasafa' where id=recorder;
  perform public.decide_finance_payment_exception(request_id,director,'approve');
  site:=pg_temp.finance_approval_id('invalid');
  foreach invalid in array array[-1,1.234,1000001,'NaN'::numeric,'Infinity'::numeric] loop
    perform pg_temp.finance_approval_expect_error(format('select public.request_finance_payment_exception(%L,4,%L,%L,null,%L)',site,director,recorder,invalid),
      '22023','An invalid payment amount was accepted');
  end loop;
  perform pg_temp.finance_approval_expect_error(format('select public.request_finance_payment_exception(%L,3,%L,%L)',site,director,recorder),
    '40001','An old workflow revision created a request');
  perform pg_temp.finance_approval_expect_error(format('select public.request_finance_payment_exception(%L,4,%L,%L)',site,pg_temp.finance_approval_id('unrelated-admin'),recorder),
    '22023','An undesignated Admin was selectable as authorizer');
  perform pg_temp.finance_approval_expect_error(format('select public.request_finance_payment_exception(%L,4,%L,%L)',site,director,pg_temp.finance_approval_id('wrong-branch')),
    '42501','A different branch accountant requested approval');
  assert not exists(select 1 from public.finance_payment_exception_requests where project_id=site);
  assert not has_function_privilege('service_role','public.apply_approved_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric)','EXECUTE');
  assert not has_function_privilege('authenticated','public.decide_finance_payment_exception(uuid,uuid,text,text)','EXECUTE');
  assert not has_function_privilege('anon','public.request_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric)','EXECUTE');
  assert not has_table_privilege('service_role','public.finance_payment_exception_requests','INSERT,UPDATE,DELETE,TRUNCATE');
  assert not has_table_privilege('authenticated','public.finance_payment_exception_requests','SELECT,INSERT,UPDATE,DELETE,TRUNCATE');
  assert public.finance_exception_approvals_ready(),'Approval guards changed during the fixture';
  raise notice 'PASS: pending approval, named authorizer access, truthful partial/zero receipts, stale rejection and resubmission, all Operations/legacy gates, immutable history and notifications';
end;
$current_access_and_validation$;
rollback;
