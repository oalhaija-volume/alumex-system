-- Synthetic accounts and project rows only. The entire fixture rolls back.
begin;
set local plpgsql.check_asserts=on;
select set_config('request.jwt.claim.role','service_role',true);

create or replace function pg_temp.payment_ledger_expect_error(statement text,expected_code text) returns void language plpgsql as $$
declare denied boolean:=false;
begin
 begin execute statement;
 exception when others then if sqlstate is distinct from expected_code then raise; end if; denied:=true;
 end;
 assert denied,'An invalid payment or unauthorized action was accepted';
end;
$$;

do $payments$
declare administrator uuid:=gen_random_uuid(); accountant uuid:=gen_random_uuid(); other_accountant uuid:=gen_random_uuid(); indoor uuid:=gen_random_uuid();
 customer uuid:=gen_random_uuid(); target uuid:=gen_random_uuid(); awaiting uuid:=gen_random_uuid(); before_first uuid:=gen_random_uuid();
 payment_id uuid:=gen_random_uuid(); second_id uuid:=gen_random_uuid(); signed_revision uuid:=gen_random_uuid(); original jsonb; revised jsonb; saved jsonb;
 original_flow jsonb; original_receipt jsonb; employee uuid;
 created_time text:=to_char(now() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
 insert into auth.users(id,email) values(administrator,administrator||'@example.invalid'),(accountant,accountant||'@example.invalid'),
  (other_accountant,other_accountant||'@example.invalid'),(indoor,indoor||'@example.invalid');
 update public.profiles set role='Admin',is_active=true,status='Active' where id=administrator;
 update public.profiles set role='Accountant',branch='Karkh',is_active=true,status='Active' where id=accountant;
 update public.profiles set role='Accountant',branch='Rasafa',is_active=true,status='Active' where id=other_accountant;
 update public.profiles set role='Indoor Sales',branch='Karkh',is_active=true,status='Active' where id=indoor;
 perform set_config('request.jwt.claim.sub',administrator::text,true);
 insert into public.clients(id,client_name,created_by) values(customer,'Payment ledger synthetic client',administrator);
 insert into public.projects(id,project_number,project_name,client_id,branch,created_by,owner_id,sales_status,structure_readiness,status)
 values(target,'LEDGER-'||target,'Synthetic ledger project',customer,'Karkh',administrator,administrator,'contract_signed','ready','Contract'),
  (awaiting,'LEDGER-'||awaiting,'Synthetic unpaid project',customer,'Karkh',administrator,administrator,'contract_signed','ready','Contract'),
  (before_first,'LEDGER-'||before_first,'Synthetic amendment before payment',customer,'Karkh',administrator,administrator,'contract_signed','ready','Contract');
 original:=jsonb_build_object('number','CT-LEDGER','branch','Karkh','template','residential','createdAt','2026-12-01T08:00:00Z','createdBy',administrator,
  'quotation',jsonb_build_object('lines','[]'::jsonb,'total',1000,'currency','IQD','version',1,'createdAt','2026-12-01T08:00:00Z','preparedBy',administrator,
   'additionalItems',jsonb_build_array(jsonb_build_object('id','base-product','name','Synthetic base product','rate',1000,'quantity',1,'unit','item','total',1000))),
  'project',jsonb_build_object('name','Synthetic project'),'client',jsonb_build_object('name','Synthetic client'),'terms','[]'::jsonb);
 insert into public.sales_workflows(project_id,revision,stage,quotation,contract,evidence,signed_at)
 values(target,8,'signed',original->'quotation',original,'{"method":"digital","signer":"Synthetic signer","signature":"synthetic"}',now()),
  (awaiting,8,'signed',original->'quotation',original,'{"method":"digital","signer":"Synthetic signer","signature":"synthetic"}',now()),
  (before_first,8,'signed',original->'quotation',original,'{"method":"digital","signer":"Synthetic signer","signature":"synthetic"}',now());

 perform pg_temp.payment_ledger_expect_error(format('update public.sales_workflows set stage=''operations'' where project_id=%L',awaiting),'42501');
 saved:=public.confirm_finance_first_payment(target,8,100,accountant);
 assert exists(select 1 from public.sales_workflows where project_id=target and stage='operations' and revision=9);
 assert (select count(*) from public.finance_project_payments where project_id=target)=1;
 assert (select sum(amount) from public.finance_project_payments where project_id=target)=100;
 assert exists(select 1 from public.finance_project_payments where project_id=target and first_payment and amount=100);
 select to_jsonb(f) into original_flow from public.sales_workflows f where project_id=target;
 select to_jsonb(r) into original_receipt from public.finance_first_payments r where project_id=target;

 saved:=public.record_finance_project_payment(target,9,300,accountant,payment_id,'Synthetic second receipt');
 assert (saved->>'id')::uuid=payment_id and (saved->>'amount')::numeric=300;
 assert saved=public.record_finance_project_payment(target,9,300,accountant,payment_id,'Synthetic second receipt'),'A retry changed the saved payment';
 assert (select count(*) from public.finance_project_payments where project_id=target)=2,'A retry duplicated a receipt';
 perform pg_temp.payment_ledger_expect_error(format('select public.record_finance_project_payment(%L,9,301,%L,%L,''Synthetic second receipt'')',target,accountant,payment_id),'40001');
 perform pg_temp.payment_ledger_expect_error(format('select public.record_finance_project_payment(%L,8,100,%L,%L)',target,accountant,gen_random_uuid()),'40001');
 perform pg_temp.payment_ledger_expect_error(format('select public.record_finance_project_payment(%L,9,601,%L,%L)',target,accountant,gen_random_uuid()),'22023');
 foreach employee in array array[indoor,other_accountant] loop
  perform pg_temp.payment_ledger_expect_error(format('select public.record_finance_project_payment(%L,9,100,%L,%L)',target,employee,gen_random_uuid()),'42501');
 end loop;
 perform public.record_finance_project_payment(target,9,600,accountant,second_id,'Synthetic partial installment');
 assert (select sum(amount) from public.finance_project_payments where project_id=target)=1000;
 perform pg_temp.payment_ledger_expect_error(format('select public.record_finance_project_payment(%L,9,1,%L,%L)',target,accountant,gen_random_uuid()),'22023');

 -- A signed amendment increases the payable total without rewriting the old
 -- contract, original receipt, Operations acceptance, or previous ledger rows.
 revised:=original||jsonb_build_object('number','CT-LEDGER-R1','createdAt',created_time,'createdBy',indoor,
  'quotation',(original->'quotation')||jsonb_build_object('total',1200,'version',2,'createdAt',created_time,'preparedBy',indoor,
   'additionalItems',(original#>'{quotation,additionalItems}')||jsonb_build_array(jsonb_build_object('id','extra-product','name','Synthetic extra product','rate',200,'quantity',1,'unit','item','total',200))));
 insert into public.contract_document_revisions(id,project_id,document_revision,source_workflow_revision,source_contract,contract,format_version,source_signed_at,
  created_by,revision_reason,status,revision,approved_at,approved_by,signed_at,evidence)
 values(signed_revision,target,1,9,original,revised,'billable-opening-schedule-v1',now(),indoor,'scope_addition','signed',3,now(),indoor,now(),'{"method":"digital","signer":"Synthetic signer"}');
 saved:=public.record_finance_project_payment(target,9,100,accountant,gen_random_uuid(),'First extra payment');
 assert saved->>'contract_number'='CT-LEDGER','An amendment split receipts under a new contract identity';
 perform public.record_finance_project_payment(target,9,100,accountant,gen_random_uuid(),'Final extra payment');
 assert (select sum(amount) from public.finance_project_payments where project_id=target)=1200;
 assert (select count(*) from public.finance_project_payments where project_id=target)=5;
 assert original_flow=(select to_jsonb(f) from public.sales_workflows f where project_id=target),'Payments rewrote Operations or signed evidence';
 assert original_receipt=(select to_jsonb(r) from public.finance_first_payments r where project_id=target),'Later payments rewrote the first receipt';
 perform pg_temp.payment_ledger_expect_error(format('update public.finance_project_payments set amount=1 where id=%L',payment_id),'42501');
 perform pg_temp.payment_ledger_expect_error(format('delete from public.finance_project_payments where id=%L',payment_id),'42501');

 revised:=original||jsonb_build_object('number','CT-LEDGER-R1','createdAt',created_time,'createdBy',indoor,
  'quotation',(original->'quotation')||jsonb_build_object('total',1500,'version',2,'createdAt',created_time,'preparedBy',indoor,
   'additionalItems',(original#>'{quotation,additionalItems}')||jsonb_build_array(jsonb_build_object('id','extra-product','name','Synthetic extra product','rate',500,'quantity',1,'unit','item','total',500))));
 insert into public.contract_document_revisions(project_id,document_revision,source_workflow_revision,source_contract,contract,format_version,source_signed_at,
  created_by,revision_reason,status,revision,approved_at,approved_by,signed_at,evidence)
 values(before_first,1,8,original,revised,'billable-opening-schedule-v1',now(),indoor,'scope_addition','signed',3,now(),indoor,now(),'{"method":"digital","signer":"Synthetic signer"}');
 saved:=public.confirm_finance_first_payment(before_first,8,1200,accountant);
 assert (saved->>'amount')::numeric=1200 and saved->>'contract_number'='CT-LEDGER','First payment ignored the latest signed amendment';
 assert not has_table_privilege('authenticated','public.finance_project_payments','SELECT');
 assert not has_function_privilege('authenticated','public.record_finance_project_payment(uuid,integer,numeric,uuid,uuid,text)','EXECUTE');
 assert not has_function_privilege('anon','public.record_finance_project_payment(uuid,integer,numeric,uuid,uuid,text)','EXECUTE');
end;
$payments$;
rollback;
