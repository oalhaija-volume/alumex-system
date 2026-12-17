-- Synthetic receipts only; run in a disposable database and roll back every row.
begin;
set local plpgsql.check_asserts=on;
select set_config('request.jwt.claim.role','service_role',true);

create function pg_temp.unlimited_finance_expect_error(statement text,expected_code text,label text) returns void language plpgsql as $$
declare denied boolean:=false;
begin
  begin execute statement;
  exception when others then if sqlstate is distinct from expected_code then raise; end if; denied:=true;
  end;
  assert denied,label;
end;
$$;

do $fixtures$
declare administrator uuid:=md5('unlimited-finance-admin')::uuid; customer uuid:=md5('unlimited-finance-client')::uuid;
  employee uuid; person record; site uuid; key text; amount numeric; branch_name text; seed jsonb;
begin
  for person in select * from (values ('admin','Admin'),('accountant','Accountant'),('ops','Operations Manager')) people(key,role) loop
    employee:=md5('unlimited-finance-'||person.key)::uuid;
    insert into auth.users(id,email) values(employee,'unlimited-finance-'||person.key||'@example.invalid');
    insert into public.profiles(id,email,full_name,username,role,branch,is_active,status)
    values(employee,'unlimited-finance-'||person.key||'@example.invalid','Synthetic '||person.key,'unlimited.finance.'||person.key,
      person.role::public.app_role,'Rasafa',true,'Active');
  end loop;
  perform set_config('request.jwt.claim.sub',administrator::text,true);
  perform public.set_audit_actor(administrator);
  insert into public.finance_exception_authorizers(profile_id,authorizer_role,assignment_note)
  values(administrator,'Sales Director','Synthetic unlimited-payment authorizer');
  insert into public.clients(id,client_name,created_by) values(customer,'Synthetic unlimited Finance client',administrator);
  foreach key in array array['reported-overpayment','exception-over','deferred','legacy-over','after-final','underpaid','invalid','cross-branch'] loop
    site:=md5('unlimited-finance-project-'||key)::uuid;
    amount:=case when key='reported-overpayment' then 17250576 else 1000000 end;
    branch_name:=case when key='cross-branch' then 'Karkh' else 'Rasafa' end;
    insert into public.projects(id,project_number,project_name,client_id,branch,created_by,owner_id,sales_status,structure_readiness)
    values(site,'TEST-UNLIMITED-FINANCE-'||key,'Synthetic unlimited payment contract',customer,branch_name,administrator,administrator,'new_lead','ready');
    seed:=jsonb_build_object('number','CT-UNLIMITED-FINANCE-'||key,'branch',branch_name,
      'quotation',jsonb_build_object('lines','[]'::jsonb,'total',amount,'currency','IQD'));
    insert into public.sales_workflows(project_id,revision,stage,quotation,contract,evidence,signed_at)
    values(site,4,'signed',seed->'quotation',seed,'{"method":"digital","signer":"Synthetic signer","signature":"synthetic"}',now());
    update public.projects set sales_status='contract_signed',status='Contract' where id=site;
  end loop;
  assert public.finance_unlimited_payments_ready(),'Unlimited Finance payment safeguards are unavailable';
end;
$fixtures$;

do $overpayments$
declare site uuid:=md5('unlimited-finance-project-reported-overpayment')::uuid; saved jsonb; original jsonb;
  accountant uuid:=md5('unlimited-finance-accountant')::uuid; administrator uuid:=md5('unlimited-finance-admin')::uuid;
begin
  select contract into original from public.sales_workflows where project_id=site;
  saved:=public.confirm_finance_first_payment(site,4,23403000,accountant);
  assert (saved->>'amount')::numeric=23403000,'The reported first payment above the full signed value was blocked or changed';
  assert (select sum(amount)-17250576 from public.finance_project_payments where project_id=site)=6152424,
    'The reported overpayment was not preserved in the immutable ledger';
  assert exists(select 1 from public.sales_workflows where project_id=site and stage='operations' and revision=5 and contract=original);
  perform public.record_finance_project_payment(site,5,1000,accountant,gen_random_uuid(),'More money received while already overpaid');
  assert (select sum(amount) from public.finance_project_payments where project_id=site)=23404000;
  assert (select amount from public.finance_first_payments where project_id=site)=23403000,'A later receipt changed the original payment';
  perform pg_temp.unlimited_finance_expect_error(format('select public.confirm_finance_first_payment(%L,5,1,%L)',site,accountant),'40001','The first receipt was recorded twice');

  site:=md5('unlimited-finance-project-exception-over')::uuid;
  saved:=public.record_finance_payment_exception(site,4,administrator,accountant,'Actual money exceeds current contract',1250000.50);
  assert (saved#>>'{receipt,amount}')::numeric=1250000.50 and saved->>'workflow_revision'='5';
  assert exists(select 1 from public.sales_workflows where project_id=site and stage='operations');

  site:=md5('unlimited-finance-project-deferred')::uuid;
  saved:=public.record_finance_payment_exception(site,4,administrator,accountant,'No money received',null);
  assert saved->'receipt'='null'::jsonb and not exists(select 1 from public.finance_project_payments where project_id=site);
  perform public.record_finance_project_payment(site,5,1500000,accountant,gen_random_uuid(),'Actual later receipt above full value');
  assert (select sum(amount) from public.finance_project_payments where project_id=site)=1500000;

  site:=md5('unlimited-finance-project-legacy-over')::uuid;
  saved:=public.request_finance_payment_exception(site,4,administrator,accountant,'Legacy approval with actual excess money',1500000);
  assert (saved->>'amount')::numeric=1500000,'The legacy request still imposed a contract-value limit';
  perform public.decide_finance_payment_exception((saved->>'id')::uuid,administrator,'approve','Approved actual receipt');
  assert exists(select 1 from public.finance_project_payments where project_id=site and amount=1500000);
end;
$overpayments$;

do $final_confirmation$
declare site uuid:=md5('unlimited-finance-project-after-final')::uuid; confirmed jsonb; before_receipt jsonb; payment_count integer;
  accountant uuid:=md5('unlimited-finance-accountant')::uuid; operator_id uuid:=md5('unlimited-finance-ops')::uuid;
begin
  perform public.confirm_finance_first_payment(site,4,1000000,accountant);
  select to_jsonb(r) into before_receipt from public.finance_first_payments r where project_id=site;
  perform public.record_finance_project_payment(site,5,500,accountant,gen_random_uuid(),'Money received with zero balance');
  perform public.complete_operations_project(site,5,operator_id);
  select count(*) into payment_count from public.finance_project_payments where project_id=site;
  confirmed:=public.confirm_finance_final_payment(site,6,accountant);
  assert (confirmed->>'contract_total')::numeric=1000000 and (confirmed->>'total_paid')::numeric=1000500,
    'An overpaid project could not complete final Finance confirmation';
  assert (select count(*) from public.finance_project_payments where project_id=site)=payment_count,'Final confirmation invented money';
  perform public.record_finance_project_payment(site,7,250,accountant,gen_random_uuid(),'Actual payment after historical final confirmation');
  assert (select sum(amount) from public.finance_project_payments where project_id=site)=1000750;
  assert (select total_paid from public.finance_final_payment_confirmations where project_id=site)=1000500,
    'A new payment rewrote the immutable historical final confirmation';
  assert before_receipt=(select to_jsonb(r) from public.finance_first_payments r where project_id=site);

  site:=md5('unlimited-finance-project-underpaid')::uuid;
  perform public.confirm_finance_first_payment(site,4,500000,accountant);
  perform public.complete_operations_project(site,5,operator_id);
  perform pg_temp.unlimited_finance_expect_error(format('select public.confirm_finance_final_payment(%L,6,%L)',site,accountant),'22023','An unpaid balance was falsely confirmed');
end;
$final_confirmation$;

do $validation$
declare site uuid:=md5('unlimited-finance-project-invalid')::uuid; invalid text;
  accountant uuid:=md5('unlimited-finance-accountant')::uuid;
begin
  foreach invalid in array array['0','-1','0.001','NaN','Infinity','-Infinity'] loop
    perform pg_temp.unlimited_finance_expect_error(format('select public.confirm_finance_first_payment(%L,4,%L::numeric,%L)',site,invalid,accountant),'22023','An invalid payment amount was accepted');
  end loop;
  perform pg_temp.unlimited_finance_expect_error(format('select public.confirm_finance_first_payment(%L,4,2000000,%L)',md5('unlimited-finance-project-cross-branch')::uuid,accountant),'42501','An Accountant recorded another branch payment');
  assert not exists(select 1 from public.finance_project_payments where project_id=site),'Failed amount validation persisted a receipt';
  assert public.finance_unlimited_payments_ready() and public.finance_direct_exceptions_ready() and public.operations_final_payment_ready();
end;
$validation$;
rollback;
