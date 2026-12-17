-- Disposable PostgreSQL fixture only. Every synthetic receipt and correction rolls back.
begin;
set local plpgsql.check_asserts=on;
select set_config('request.jwt.claim.role','service_role',true);

create function pg_temp.finance_edit_expect_error(statement text,expected_code text,label text) returns void language plpgsql as $$
declare denied boolean:=false;
begin
  begin execute statement;
  exception when others then if sqlstate is distinct from expected_code then raise; end if; denied:=true;
  end;
  assert denied,label;
end;
$$;

do $fixtures$
declare administrator uuid:=md5('finance-edit-admin')::uuid; customer uuid:=md5('finance-edit-client')::uuid;
  employee uuid; person record; site uuid; key text; seed jsonb; branch_name text;
begin
  for person in select * from (values ('admin','Admin'),('accountant','Accountant'),('ops','Operations Manager'),('sales','Indoor Sales')) people(key,role) loop
    employee:=md5('finance-edit-'||person.key)::uuid;
    insert into auth.users(id,email) values(employee,'finance-edit-'||person.key||'@example.invalid');
    insert into public.profiles(id,email,full_name,username,role,branch,is_active,status)
    values(employee,'finance-edit-'||person.key||'@example.invalid','Synthetic '||person.key,'finance.edit.'||person.key,
      person.role::public.app_role,'Rasafa',true,'Active');
  end loop;
  perform set_config('request.jwt.claim.sub',administrator::text,true);
  perform public.set_audit_actor(administrator);
  insert into public.clients(id,client_name,created_by) values(customer,'Synthetic payment edit client',administrator);
  foreach key in array array['first','additional','reopen','foreign'] loop
    site:=md5('finance-edit-project-'||key)::uuid;
    branch_name:=case when key='foreign' then 'Karkh' else 'Rasafa' end;
    insert into public.projects(id,project_number,project_name,client_id,branch,created_by,owner_id,sales_status,structure_readiness)
    values(site,'TEST-FINANCE-EDIT-'||key,'Synthetic payment correction',customer,branch_name,administrator,administrator,'new_lead','ready');
    seed:=jsonb_build_object('number','CT-FINANCE-EDIT-'||key,'branch',branch_name,
      'quotation',jsonb_build_object('lines','[]'::jsonb,'total',1000,'currency','IQD'));
    insert into public.sales_workflows(project_id,revision,stage,quotation,contract,evidence,signed_at)
    values(site,4,'signed',seed->'quotation',seed,'{"method":"digital","signer":"Synthetic signer","signature":"synthetic"}',now());
    update public.projects set sales_status='contract_signed',status='Contract' where id=site;
    perform public.confirm_finance_first_payment(site,4,case when key='reopen' then 1000 else 500 end,administrator);
  end loop;
end;
$fixtures$;

do $first_receipt$
declare site uuid:=md5('finance-edit-project-first')::uuid; payment uuid; changed jsonb; replay jsonb;
  recorder uuid:=md5('finance-edit-admin')::uuid; editor uuid:=md5('finance-edit-accountant')::uuid;
  edit_key uuid:=md5('finance-edit-first-correction')::uuid; original_receipt jsonb; original_ledger jsonb;
  source_revision integer; edits integer;
begin
  select id,to_jsonb(p) into payment,original_ledger from public.finance_project_payments p where project_id=site;
  select to_jsonb(p) into original_receipt from public.finance_first_payments p where project_id=site;
  select revision into source_revision from public.sales_workflows where project_id=site;
  changed:=public.edit_finance_project_payment(site,source_revision,payment,0,edit_key,23403000,editor,'  Corrected actual first receipt  ');
  assert (changed->>'amount')::numeric=23403000 and (changed->>'edit_revision')::integer=1,
    'The first correction was capped, rounded or lost its edit revision';
  assert changed->>'confirmed_by'=recorder::text and changed->>'confirmed_at'=original_ledger->>'confirmed_at',
    'Editing changed the original receipt recorder or time';
  assert (select revision from public.sales_workflows where project_id=site)=source_revision+1,
    'A correction must advance the workflow revision exactly once';
  assert exists(select 1 from public.finance_first_payments where project_id=site and amount=23403000),
    'The first-payment mirror was not corrected';
  assert original_receipt-'amount'=(select to_jsonb(p)-'amount' from public.finance_first_payments p where project_id=site),
    'The first-payment correction changed unrelated receipt metadata';
  assert exists(select 1 from public.finance_payment_edits where id=edit_key and payment_id=payment and project_id=site
    and previous_amount=500 and amount=23403000 and previous_note is null and note='Corrected actual first receipt'
    and edited_by=editor and source_workflow_revision=source_revision and previous_edit_revision=0 and edit_revision=1
    and edited_at is not null and final_payment_reopened=false),
    'The correction did not preserve original amount, revised amount, note, editor and time';
  select count(*) into edits from public.finance_payment_edits where payment_id=payment;
  replay:=public.edit_finance_project_payment(site,source_revision,payment,0,edit_key,23403000,editor,'Corrected actual first receipt');
  assert (replay->>'amount')::numeric=23403000 and (replay->>'edit_revision')::integer=1;
  assert (select count(*) from public.finance_payment_edits where payment_id=payment)=edits,
    'Retrying one correction created duplicate correction history';
  assert (select revision from public.sales_workflows where project_id=site)=source_revision+1,
    'Retrying one correction advanced the project again';
  perform pg_temp.finance_edit_expect_error(format('select public.edit_finance_project_payment(%L,%s,%L,0,%L,700,%L,null)',
    site,source_revision+1,payment,gen_random_uuid(),editor),'40001','A stale payment edit revision overwrote a newer correction');
  perform pg_temp.finance_edit_expect_error(format('select public.edit_finance_project_payment(%L,%s,%L,1,%L,700,%L,null)',
    site,source_revision,payment,gen_random_uuid(),editor),'40001','A stale workflow revision overwrote a newer correction');
  perform pg_temp.finance_edit_expect_error(format('select public.edit_finance_project_payment(%L,%s,%L,0,%L,700,%L,null)',
    site,source_revision,payment,edit_key,editor),'40001','One correction ID was reused with another amount');
  assert (select amount from public.finance_project_payments where id=payment)=23403000;
end;
$first_receipt$;

do $additional_receipt$
declare site uuid:=md5('finance-edit-project-additional')::uuid; payment uuid:=md5('finance-edit-additional-payment')::uuid;
  editor uuid:=md5('finance-edit-accountant')::uuid; changed jsonb; original_first jsonb; source_revision integer;
begin
  select to_jsonb(p) into original_first from public.finance_first_payments p where project_id=site;
  select revision into source_revision from public.sales_workflows where project_id=site;
  perform public.record_finance_project_payment(site,source_revision,100,editor,payment,'Original additional receipt');
  changed:=public.edit_finance_project_payment(site,source_revision,payment,0,gen_random_uuid(),99.99,editor,'Corrected additional receipt');
  assert (changed->>'amount')::numeric=99.99 and (changed->>'first_payment')::boolean=false;
  assert (select sum(amount) from public.finance_project_payments where project_id=site)=599.99,
    'A revised additional payment was counted twice or lost cents';
  assert original_first=(select to_jsonb(p) from public.finance_first_payments p where project_id=site),
    'Editing an additional receipt changed the first receipt';
  select revision into source_revision from public.sales_workflows where project_id=site;
  changed:=public.edit_finance_project_payment(site,source_revision,payment,1,gen_random_uuid(),99.99,editor,'Note-only correction');
  assert (changed->>'edit_revision')::integer=2 and changed->>'note'='Note-only correction';
  assert (select count(*) from public.finance_payment_edits where payment_id=payment)=2;
end;
$additional_receipt$;

do $final_review$
declare site uuid:=md5('finance-edit-project-reopen')::uuid; payment uuid; original_confirmation jsonb; corrected jsonb; reconfirmed jsonb;
  editor uuid:=md5('finance-edit-accountant')::uuid; operator_id uuid:=md5('finance-edit-ops')::uuid; source_revision integer;
begin
  select id into payment from public.finance_project_payments where project_id=site;
  select revision into source_revision from public.sales_workflows where project_id=site;
  perform public.complete_operations_project(site,source_revision,operator_id);
  select revision into source_revision from public.sales_workflows where project_id=site;
  perform public.confirm_finance_final_payment(site,source_revision,editor);
  select to_jsonb(f) into original_confirmation from public.finance_final_payment_confirmations f where project_id=site;
  select revision into source_revision from public.sales_workflows where project_id=site;
  corrected:=public.edit_finance_project_payment(site,source_revision,payment,0,gen_random_uuid(),400,editor,'Corrected overstatement after final review');
  assert (corrected->>'amount')::numeric=400;
  assert exists(select 1 from public.projects where id=site and workflow_status='final_payment_requested' and responsible_department='finance'),
    'A correction below the contract total did not reopen final Finance review';
  assert exists(select 1 from public.finance_payment_edits where payment_id=payment and final_payment_reopened=true);
  assert original_confirmation=(select to_jsonb(f) from public.finance_final_payment_confirmations f where project_id=site),
    'Reopening Finance destroyed the original final confirmation';
  perform pg_temp.finance_edit_expect_error(format('update public.projects set workflow_status=''final_payment_received'' where id=%L',site),
    '42501','An old final confirmation bypassed renewed Finance review');
  select revision into source_revision from public.sales_workflows where project_id=site;
  perform pg_temp.finance_edit_expect_error(format('select public.confirm_finance_final_payment(%L,%s,%L)',site,source_revision,editor),
    '22023','An underpaid correction was falsely reconfirmed');
  perform public.record_finance_project_payment(site,source_revision,700,editor,gen_random_uuid(),'Actual balance received after correction');
  reconfirmed:=public.confirm_finance_final_payment(site,source_revision,editor);
  assert (reconfirmed->>'total_paid')::numeric=1100;
  assert exists(select 1 from public.projects where id=site and workflow_status='final_payment_received');
  assert (select count(*) from public.finance_final_payment_reconfirmations where project_id=site)=1,
    'Reconfirmation was not retained separately from the original confirmation';
  assert original_confirmation=(select to_jsonb(f) from public.finance_final_payment_confirmations f where project_id=site);
end;
$final_review$;

do $validation$
declare site uuid:=md5('finance-edit-project-first')::uuid; payment uuid; source_revision integer; edit_revision integer; invalid text;
  editor uuid:=md5('finance-edit-accountant')::uuid; foreign_site uuid:=md5('finance-edit-project-foreign')::uuid; foreign_payment uuid;
begin
  select id,p.edit_revision into payment,edit_revision from public.finance_project_payments p where project_id=site;
  select revision into source_revision from public.sales_workflows where project_id=site;
  foreach invalid in array array['0','-1','0.001','NaN','Infinity','-Infinity'] loop
    perform pg_temp.finance_edit_expect_error(format('select public.edit_finance_project_payment(%L,%s,%L,%s,%L,%L::numeric,%L,null)',
      site,source_revision,payment,edit_revision,gen_random_uuid(),invalid,editor),'22023','An invalid corrected amount was accepted');
  end loop;
  perform pg_temp.finance_edit_expect_error(format('select public.edit_finance_project_payment(%L,%s,%L,%s,%L,100,%L,null)',
    site,source_revision,payment,edit_revision,gen_random_uuid(),md5('finance-edit-sales')::uuid),'42501','Sales edited a Finance receipt');
  select id into foreign_payment from public.finance_project_payments where project_id=foreign_site;
  perform pg_temp.finance_edit_expect_error(format('select public.edit_finance_project_payment(%L,5,%L,0,%L,100,%L,null)',
    foreign_site,foreign_payment,gen_random_uuid(),editor),'42501','An Accountant edited another branch receipt');
  perform pg_temp.finance_edit_expect_error(format('select public.edit_finance_project_payment(%L,%s,%L,%s,%L,100,%L,null)',
    site,source_revision,foreign_payment,edit_revision,gen_random_uuid(),editor),'P0002','A payment from another project was reassigned');
  perform pg_temp.finance_edit_expect_error(format('update public.finance_project_payments set amount=1 where id=%L',payment),
    '42501','A direct ledger update bypassed correction history');
  perform pg_temp.finance_edit_expect_error(format('update public.finance_first_payments set amount=1 where project_id=%L',site),
    '42501','A direct first receipt update bypassed correction history');
  perform pg_temp.finance_edit_expect_error(format('delete from public.finance_project_payments where id=%L',payment),
    '42501','A recorded receipt was deleted');
  perform pg_temp.finance_edit_expect_error(format('update public.finance_payment_edits set amount=1 where payment_id=%L',payment),
    '42501','Correction history could be rewritten');
  perform pg_temp.finance_edit_expect_error(format('delete from public.finance_payment_edits where payment_id=%L',payment),
    '42501','Correction history could be removed');
  assert not has_table_privilege('service_role','public.finance_payment_edits','INSERT,UPDATE,DELETE,TRUNCATE');
  assert not has_function_privilege('authenticated','public.edit_finance_project_payment(uuid,integer,uuid,integer,uuid,numeric,uuid,text)','EXECUTE');
  assert not has_function_privilege('anon','public.edit_finance_project_payment(uuid,integer,uuid,integer,uuid,numeric,uuid,text)','EXECUTE');
end;
$validation$;
rollback;
