-- Disposable PostgreSQL only. Every synthetic value, receipt and approval rolls back.
begin;
set local plpgsql.check_asserts=on;
select set_config('request.jwt.claim.role','service_role',true);

create function pg_temp.finance_value_expect_error(statement text,expected_code text,label text) returns void language plpgsql as $$
declare denied boolean:=false;
begin
  begin execute statement;
  exception when others then if sqlstate is distinct from expected_code then raise; end if; denied:=true;
  end;
  assert denied,label;
end;
$$;

do $fixtures$
declare administrator uuid:=md5('finance-value-admin')::uuid; customer uuid:=md5('finance-value-client')::uuid;
  person record; employee uuid; site uuid; key text; seed jsonb; branch_name text;
begin
  for person in select * from (values ('admin','Admin'),('accountant','Accountant'),('sales','Indoor Sales'),
    ('ops','Operations Manager'),('director','Sales Director')) people(key,role) loop
    employee:=md5('finance-value-'||person.key)::uuid;
    insert into auth.users(id,email) values(employee,'finance-value-'||person.key||'@example.invalid');
    insert into public.profiles(id,email,full_name,username,role,branch,is_active,status)
    values(employee,'finance-value-'||person.key||'@example.invalid','Synthetic '||person.key,'finance.value.'||person.key,
      person.role::public.app_role,'Rasafa',true,'Active');
  end loop;
  perform set_config('request.jwt.claim.sub',administrator::text,true);
  perform public.set_audit_actor(administrator);
  insert into public.clients(id,client_name,created_by) values(customer,'Synthetic actual value client',administrator);
  foreach key in array array['first','additional','historical','final','foreign','deferred','partial','approval','old-pending','amendment'] loop
    site:=md5('finance-value-project-'||key)::uuid;
    branch_name:=case when key='foreign' then 'Karkh' else 'Rasafa' end;
    insert into public.projects(id,project_number,project_name,client_id,branch,created_by,owner_id,sales_status,structure_readiness)
    values(site,'TEST-FINANCE-VALUE-'||key,'Synthetic actual value',customer,branch_name,administrator,administrator,'new_lead','ready');
    seed:=jsonb_build_object('number','CT-FINANCE-VALUE-'||key,'branch',branch_name,
      'quotation',jsonb_build_object('lines','[]'::jsonb,'total',1000,'currency','IQD'));
    insert into public.sales_workflows(project_id,revision,stage,quotation,contract,evidence,signed_at)
    values(site,4,'signed',seed->'quotation',seed,'{"method":"digital","signer":"Synthetic signer","signature":"synthetic"}',now());
    update public.projects set sales_status='contract_signed',status='Contract' where id=site;
    if key in ('additional','historical','final') then
      -- Existing pre-migration receipts have no invented actual-value records.
      insert into public.finance_first_payments(project_id,amount,currency,confirmed_by,contract_number,source_workflow_revision)
      values(site,1000,'IQD',administrator,seed->>'number',4);
      update public.sales_workflows set stage='operations',revision=5,accepted_at=now(),accepted_by=administrator where project_id=site;
      update public.projects set status='Production',sales_status='transferred_to_operations',responsible_department='operations' where id=site;
    end if;
  end loop;
end;
$fixtures$;

do $actual_before_first$
declare site uuid:=md5('finance-value-project-first')::uuid; actor uuid:=md5('finance-value-accountant')::uuid;
  value_key uuid:=md5('finance-value-first-value')::uuid; saved jsonb; replay jsonb; original_contract jsonb; original_quote jsonb;
begin
  select contract,quotation into original_contract,original_quote from public.sales_workflows where project_id=site;
  perform pg_temp.finance_value_expect_error(format('select public.confirm_finance_first_payment(%L,4,500,%L)',site,actor),
    '22023','A first payment was received without an actual contract value');
  saved:=public.record_finance_contract_value(site,4,value_key,1500.50,actor,'  Additional openings  ');
  assert (saved->>'amount')::numeric=1500.50 and saved->>'previous_amount' is null and saved->>'note'='Additional openings';
  assert (saved->>'workflow_revision')::integer=5 and (saved->>'source_workflow_revision')::integer=4;
  assert saved->>'contract_number'=original_contract->>'number' and saved->>'currency'='IQD';
  replay:=public.record_finance_contract_value(site,4,value_key,1500.50,actor,'Additional openings');
  assert replay=saved and (select revision from public.sales_workflows where project_id=site)=5,
    'Replaying one value created duplicate history or advanced the workflow';
  perform pg_temp.finance_value_expect_error(format('select public.record_finance_contract_value(%L,4,%L,1600,%L,null)',site,gen_random_uuid(),actor),
    '40001','A stale value overwrote current Finance data');
  perform pg_temp.finance_value_expect_error(format('select public.record_finance_contract_value(%L,4,%L,1600,%L,null)',site,value_key,actor),
    '40001','A value replay ID was reused with another amount');
  perform public.confirm_finance_first_payment(site,5,500,actor);
  assert (select sum(amount) from public.finance_project_payments where project_id=site)=500;
  assert original_contract=(select contract from public.sales_workflows where project_id=site)
    and original_quote=(select quotation from public.sales_workflows where project_id=site),
    'Finance actual value changed the signed contract or sales quotation';
  saved:=public.record_finance_contract_value(site,6,gen_random_uuid(),1800,actor,'More sections');
  assert (saved->>'previous_amount')::numeric=1500.50 and (saved->>'workflow_revision')::integer=7;
  assert (select count(*) from public.finance_contract_values where project_id=site)=2;
  perform public.record_finance_project_payment(site,7,1400,actor,gen_random_uuid(),'Receipt may exceed the actual remaining balance');
  assert (select sum(amount) from public.finance_project_payments where project_id=site)=1900,
    'The existing unlimited receipt policy was unexpectedly capped';
  assert exists(select 1 from public.audit_events where entity_id=site and action='finance_actual_contract_value_recorded'
    and (new_value->>'amount')::numeric=1800 and (new_value->>'previous_amount')::numeric=1500.50);
end;
$actual_before_first$;

do $historical_receipts$
declare actor uuid:=md5('finance-value-accountant')::uuid; site uuid:=md5('finance-value-project-additional')::uuid;
  historical uuid:=md5('finance-value-project-historical')::uuid; payment uuid; corrected jsonb;
begin
  perform pg_temp.finance_value_expect_error(format('select public.record_finance_project_payment(%L,5,500,%L,%L,null)',site,actor,gen_random_uuid()),
    '22023','An additional payment bypassed the actual value requirement');
  perform public.record_finance_contract_value(site,5,gen_random_uuid(),2000,actor,'Updated scope');
  perform public.record_finance_project_payment(site,6,500,actor,gen_random_uuid(),null);
  assert (select sum(amount) from public.finance_project_payments where project_id=site)=1500;
  select id into payment from public.finance_project_payments where project_id=historical;
  corrected:=public.edit_finance_project_payment(historical,5,payment,0,gen_random_uuid(),950,actor,'Correct historical receipt');
  assert (corrected->>'amount')::numeric=950 and not exists(select 1 from public.finance_contract_values where project_id=historical),
    'Correcting a historical receipt invented an actual contract value';
end;
$historical_receipts$;

do $exceptions$
declare actor uuid:=md5('finance-value-accountant')::uuid; director uuid:=md5('finance-value-director')::uuid;
  site uuid; request jsonb; saved jsonb; key text;
begin
  foreach key in array array['deferred','partial','approval'] loop
    site:=md5('finance-value-project-'||key)::uuid;
    if key='approval' then
      perform pg_temp.finance_value_expect_error(format('select public.request_finance_payment_exception(%L,4,%L,%L,null,100)',site,director,actor),
        '22023','Legacy approval requests bypassed actual contract value');
    else
      perform pg_temp.finance_value_expect_error(format('select public.record_finance_payment_exception(%L,4,%L,%L,null,%s)',
        site,director,actor,case when key='deferred' then '0' else '100' end),
        '22023','A direct exception bypassed actual contract value');
    end if;
    perform public.record_finance_contract_value(site,4,gen_random_uuid(),1500,actor,'Additional client sections');
    if key='approval' then
      request:=public.request_finance_payment_exception(site,5,director,actor,'Approved partial payment',100);
      perform pg_temp.finance_value_expect_error(format('select public.record_finance_contract_value(%L,5,%L,1600,%L,null)',site,gen_random_uuid(),actor),
        '40001','A pending approval snapshot was overwritten');
      saved:=public.decide_finance_payment_exception((request->>'id')::uuid,director,'approve',null);
      assert saved->>'status'='approved';
    else
      saved:=public.record_finance_payment_exception(site,5,director,actor,'Leader authorized release',case when key='deferred' then 0 else 100 end);
    end if;
    assert (select stage from public.sales_workflows where project_id=site)='operations';
    assert (select coalesce(sum(amount),0) from public.finance_project_payments where project_id=site)=case when key='deferred' then 0 else 100 end;
  end loop;
end;
$exceptions$;

do $old_pending_recovery$
declare site uuid:=md5('finance-value-project-old-pending')::uuid; actor uuid:=md5('finance-value-accountant')::uuid;
  director uuid:=md5('finance-value-director')::uuid; request_key uuid:=gen_random_uuid(); flow public.sales_workflows;
begin
  select * into flow from public.sales_workflows where project_id=site;
  -- A request that was pending before this migration must not create a new
  -- receipt using only a signed total. Rejection leaves a recoverable workflow.
  insert into public.finance_payment_exception_requests(id,project_id,assigned_to,assigned_to_name,assigned_to_role,
    requested_by,note,amount,currency,contract_number,contract_total,source_workflow_revision,contract_fingerprint)
  values(request_key,site,director,'Synthetic director','Sales Director',actor,'Historical pending approval',100,'IQD',
    flow.contract->>'number',1000,flow.revision,public.finance_exception_contract_fingerprint(flow.contract,flow.evidence,flow.signed_at));
  perform pg_temp.finance_value_expect_error(format('select public.decide_finance_payment_exception(%L,%L,''approve'',null)',request_key,director),
    '22023','A historical pending approval bypassed actual contract value');
  assert not exists(select 1 from public.finance_project_payments where project_id=site),
    'A rejected approval created a partial receipt';
  assert (select status from public.finance_payment_exception_requests where id=request_key)='pending',
    'A failed approval partially changed the request';
  perform public.decide_finance_payment_exception(request_key,director,'reject','Finance must save the actual value first');
  perform public.record_finance_contract_value(site,4,gen_random_uuid(),1500,actor,'Value saved after rejecting old request');
  assert exists(select 1 from public.finance_contract_values where project_id=site and amount=1500),
    'Rejecting a historical pending request did not allow Finance recovery';
end;
$old_pending_recovery$;

do $final_confirmation$
declare site uuid:=md5('finance-value-project-final')::uuid; actor uuid:=md5('finance-value-accountant')::uuid;
  operator_id uuid:=md5('finance-value-ops')::uuid; source_revision integer; original jsonb; saved jsonb; payment uuid;
begin
  perform public.complete_operations_project(site,5,operator_id);
  select revision into source_revision from public.sales_workflows where project_id=site;
  perform pg_temp.finance_value_expect_error(format('select public.confirm_finance_final_payment(%L,%s,%L)',site,source_revision,actor),
    '22023','Final payment was confirmed without an actual contract value');
  perform public.record_finance_contract_value(site,source_revision,gen_random_uuid(),1000,actor,null);
  select revision into source_revision from public.sales_workflows where project_id=site;
  perform public.confirm_finance_final_payment(site,source_revision,actor);
  select to_jsonb(f) into original from public.finance_final_payment_confirmations f where project_id=site;
  select revision into source_revision from public.sales_workflows where project_id=site;
  saved:=public.record_finance_contract_value(site,source_revision,gen_random_uuid(),1500,actor,'Unquoted extra openings');
  assert (saved->>'final_payment_reopened')::boolean;
  assert exists(select 1 from public.projects where id=site and workflow_status='final_payment_requested' and responsible_department='finance'),
    'An unpaid actual-value increase did not reopen final Finance review';
  assert original=(select to_jsonb(f) from public.finance_final_payment_confirmations f where project_id=site),
    'Changing actual value overwrote the original final confirmation';
  perform pg_temp.finance_value_expect_error(format('update public.projects set workflow_status=''final_payment_received'' where id=%L',site),
    '42501','An older final confirmation bypassed a value increase');
  select revision into source_revision from public.sales_workflows where project_id=site;
  perform pg_temp.finance_value_expect_error(format('select public.confirm_finance_final_payment(%L,%s,%L)',site,source_revision,actor),
    '22023','Final confirmation used signed total instead of actual total');
  perform public.record_finance_project_payment(site,source_revision,500,actor,gen_random_uuid(),null);
  saved:=public.confirm_finance_final_payment(site,source_revision,actor);
  assert (saved->>'contract_total')::numeric=1500 and (saved->>'total_paid')::numeric=1500;
  assert exists(select 1 from public.projects where id=site and workflow_status='final_payment_received');
  -- Receipt corrections also use actual value, even when signed value was fully paid.
  select id into payment from public.finance_project_payments where project_id=site and not first_payment;
  select revision into source_revision from public.sales_workflows where project_id=site;
  perform public.edit_finance_project_payment(site,source_revision,payment,0,gen_random_uuid(),400,actor,'Correct actual receipt');
  assert exists(select 1 from public.projects where id=site and workflow_status='final_payment_requested'),
    'Receipt correction ignored the actual contract total';
  select revision into source_revision from public.sales_workflows where project_id=site;
  perform public.record_finance_project_payment(site,source_revision,100,actor,gen_random_uuid(),null);
  insert into public.contract_document_revisions(project_id,document_revision,status,revision_reason,contract)
  select site,1,'pending_approval','scope_addition',contract from public.sales_workflows where project_id=site;
  perform pg_temp.finance_value_expect_error(format('select public.confirm_finance_final_payment(%L,%s,%L)',site,source_revision,actor),
    '40001','Saving actual value bypassed the pending monetary amendment gate');
end;
$final_confirmation$;

do $amendment_identity$
declare site uuid:=md5('finance-value-project-amendment')::uuid; actor uuid:=md5('finance-value-accountant')::uuid; seed jsonb;
begin
  select jsonb_set(jsonb_set(contract,'{number}','"CT-PRINTED-AMENDMENT"'),'{quotation,total}','1200') into seed from public.sales_workflows where project_id=site;
  insert into public.contract_document_revisions(project_id,document_revision,status,contract,revision_reason)
  values(site,1,'signed',seed,'scope_addition');
  perform public.record_finance_contract_value(site,4,gen_random_uuid(),1600,actor,'Actual total includes other openings');
  perform public.confirm_finance_first_payment(site,5,100,actor);
  assert exists(select 1 from public.finance_project_payments where project_id=site and contract_number='CT-FINANCE-VALUE-amendment'),
    'An amendment changed the original receipt identity';
end;
$amendment_identity$;

do $validation_and_isolation$
declare site uuid:=md5('finance-value-project-first')::uuid; actor uuid:=md5('finance-value-accountant')::uuid;
  source_revision integer; value_key uuid; invalid text;
begin
  select revision into source_revision from public.sales_workflows where project_id=site;
  foreach invalid in array array['0','-1','1.001','NaN','Infinity','-Infinity','10000000000000'] loop
    perform pg_temp.finance_value_expect_error(format('select public.record_finance_contract_value(%L,%s,%L,%L::numeric,%L,null)',
      site,source_revision,gen_random_uuid(),invalid,actor),'22023','An invalid actual contract value was accepted');
  end loop;
  perform pg_temp.finance_value_expect_error(format('select public.record_finance_contract_value(%L,%s,%L,2000,%L,null)',
    site,source_revision,gen_random_uuid(),md5('finance-value-sales')::uuid),'42501','Sales changed actual Finance value');
  perform pg_temp.finance_value_expect_error(format('select public.record_finance_contract_value(%L,4,%L,2000,%L,null)',
    md5('finance-value-project-foreign')::uuid,gen_random_uuid(),actor),'42501','An Accountant changed another branch actual value');
  perform pg_temp.finance_value_expect_error(format('select public.record_finance_contract_value(%L,%s,%L,2000,%L,%L)',
    site,source_revision,gen_random_uuid(),actor,repeat('x',2001)),'22023','An oversized note was accepted');
  select id into value_key from public.finance_contract_values where project_id=site limit 1;
  perform pg_temp.finance_value_expect_error(format('update public.finance_contract_values set amount=1 where id=%L',value_key),
    '42501','A direct actual-value update bypassed immutable history');
  perform pg_temp.finance_value_expect_error(format('delete from public.finance_contract_values where id=%L',value_key),
    '42501','Actual-value history was deleted');
  assert public.finance_contract_values_ready(),'The completed migration is not ready';
  assert not has_function_privilege('authenticated','public.record_finance_contract_value(uuid,integer,uuid,numeric,uuid,text)','EXECUTE');
  assert not has_function_privilege('service_role','public.finance_actual_contract_total(uuid,text,text,boolean)','EXECUTE');
  assert not has_table_privilege('service_role','public.finance_contract_values','INSERT,UPDATE,DELETE,TRUNCATE');
end;
$validation_and_isolation$;

rollback;
