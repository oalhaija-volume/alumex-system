-- Isolated synthetic employees and contracts only; the entire fixture rolls back.
begin;
set local plpgsql.check_asserts=on;
select set_config('request.jwt.claim.role','service_role',true);

create or replace function pg_temp.paper_contract_expect_error(statement text,expected_code text) returns void language plpgsql as $$
declare denied boolean:=false;
begin
 begin execute statement;
 exception when others then if sqlstate is distinct from expected_code then raise; end if; denied:=true;
 end;
 assert denied,'An unauthorized paper signature or unpaid Operations handover was accepted';
end;
$$;

do $paper_contracts$
declare administrator uuid:=gen_random_uuid(); indoor uuid:=gen_random_uuid(); foreign_indoor uuid:=gen_random_uuid(); inactive uuid:=gen_random_uuid();
 manager uuid:=gen_random_uuid(); accountant uuid:=gen_random_uuid(); customer uuid:=gen_random_uuid(); target uuid:=gen_random_uuid(); digital_target uuid:=gen_random_uuid();
 invalid_target uuid:=gen_random_uuid(); contract jsonb; quote jsonb; original_evidence jsonb; result public.sales_workflows; saved public.contract_document_revisions;
 actor uuid; signature text:='data:image/png;base64,'||replace(encode(decode('89504e470d0a1a0a','hex')||decode(repeat('00',600),'hex'),'base64'),E'\n','');
begin
 assert public.finance_workflow_ready() and public.accountant_branch_access_ready() and public.finance_payment_exceptions_ready()
  and public.finance_exception_authorizers_ready() and public.finance_exception_payments_ready() and public.finance_exception_approvals_ready(),
  'Temporary paper signing regressed Finance readiness';
 insert into auth.users(id,email) values(administrator,administrator||'@example.invalid'),(indoor,indoor||'@example.invalid'),
  (foreign_indoor,foreign_indoor||'@example.invalid'),(inactive,inactive||'@example.invalid'),(manager,manager||'@example.invalid'),(accountant,accountant||'@example.invalid');
 update public.profiles set role='Admin',is_active=true,status='Active' where id=administrator;
 update public.profiles set role='Indoor Sales',branch='Karkh',is_active=true,status='Active' where id=indoor;
 update public.profiles set role='Indoor Sales',branch='Rasafa',is_active=true,status='Active' where id=foreign_indoor;
 update public.profiles set role='Indoor Sales',branch='Karkh',is_active=false,status='Inactive' where id=inactive;
 update public.profiles set role='Sales Manager',branch='Karkh',is_active=true,status='Active' where id=manager;
 update public.profiles set role='Accountant',branch='Karkh',is_active=true,status='Active' where id=accountant;
 perform set_config('request.jwt.claim.sub',administrator::text,true);
 insert into public.clients(id,client_name,created_by) values(customer,'Synthetic paper-contract client',administrator);
 insert into public.projects(id,project_number,project_name,client_id,branch,created_by,owner_id,sales_status,structure_readiness,status)
 values(target,'PAPER-'||target,'Temporary Indoor paper fixture',customer,'Karkh',administrator,administrator,'contract_generated','ready','Contract'),
  (digital_target,'PAPER-'||digital_target,'Digital signing retained fixture',customer,'Karkh',administrator,administrator,'contract_generated','ready','Contract'),
  (invalid_target,'PAPER-'||invalid_target,'Denied paper fixture',customer,'Karkh',administrator,administrator,'contract_generated','ready','Contract');
 quote:=jsonb_build_object('lines','[]'::jsonb,'total',1000,'currency','IQD','createdAt','2026-12-07T08:00:00Z','preparedBy',administrator,
  'additionalItems',jsonb_build_array(jsonb_build_object('id','fixture-product','name','Synthetic product','rate',1000,'quantity',1,'unit','item','total',1000)));
 contract:=jsonb_build_object('number','CT-PAPER','branch','Karkh','template','residential','createdAt','2026-12-07T08:00:00Z','createdBy',administrator,
  'quotation',quote,'terms','[]'::jsonb,'client',jsonb_build_object('name','Synthetic client','mobile',null,'client_type','individual'),
  'project',jsonb_build_object('name','Synthetic project','number','PAPER-TEST','address','Synthetic address'));
 insert into public.sales_workflows(project_id,revision,stage,quotation,contract)
 values(target,8,'contract',quote,contract),(digital_target,8,'contract',quote,contract),(invalid_target,8,'contract',quote,contract);

 foreach actor in array array[administrator,manager,inactive,foreign_indoor] loop
  perform pg_temp.paper_contract_expect_error(format('select public.advance_sales_flow(%L,''sign'',8,%L::jsonb,%L)',invalid_target,
   '{"method":"hard_copy","signer":"Synthetic client","confirmed":true}',actor),'42501');
 end loop;
 perform pg_temp.paper_contract_expect_error(format('select public.advance_sales_flow(%L,''sign'',8,%L::jsonb,%L)',invalid_target,
  '{"method":"hard_copy","signer":"Synthetic client","confirmed":false}',indoor),'22023');
 perform pg_temp.paper_contract_expect_error(format('select public.advance_sales_flow(%L,''sign'',8,%L::jsonb,%L)',invalid_target,
  '{"method":"upload","signer":"Synthetic client","path":"forged-signed-file.pdf"}',indoor),'42501');

 result:=public.advance_sales_flow(target,'sign',8,jsonb_build_object('method','hard_copy','signer','  Synthetic client  ','confirmed',true,
  'recordedBy',administrator,'path','forged-upload.pdf','signature','forged-digital-signature'),indoor);
 assert result.stage='signed' and result.revision=9 and result.signed_at is not null and result.accepted_at is null and result.accepted_by is null;
 assert result.evidence=jsonb_build_object('method','hard_copy','signer','Synthetic client','confirmed',true,'recordedBy',indoor),
  'Paper signing accepted spoofed employee identity or invented attachment/signature evidence';
 assert exists(select 1 from public.projects where id=target and sales_status='contract_signed' and status::text='Contract');
 assert not exists(select 1 from public.finance_first_payments where project_id=target);
 assert not exists(select 1 from public.finance_project_payments where project_id=target);
 original_evidence:=result.evidence;
 perform pg_temp.paper_contract_expect_error(format('update public.sales_workflows set stage=''operations'' where project_id=%L',target),'42501');
 perform pg_temp.paper_contract_expect_error(format('update public.projects set status=''Production'' where id=%L',target),'42501');
 perform pg_temp.paper_contract_expect_error(format('select public.advance_sales_flow(%L,''sign'',9,%L::jsonb,%L)',target,
  '{"method":"hard_copy","signer":"Replacement signer","confirmed":true}',indoor),'P0001');

 -- Revised paper contracts require their own client approval and fresh consent.
 saved:=public.create_contract_document_revision(target,9,administrator);
 perform pg_temp.paper_contract_expect_error(format('select public.sign_contract_document_revision(%L,1,%L::jsonb,%L)',saved.id,
  '{"method":"hard_copy","signer":"Synthetic client","confirmed":true}',indoor),'22023');
 saved:=public.approve_contract_document_revision(saved.id,1,indoor);
 foreach actor in array array[administrator,manager] loop
  perform pg_temp.paper_contract_expect_error(format('select public.sign_contract_document_revision(%L,2,%L::jsonb,%L)',saved.id,
   '{"method":"hard_copy","signer":"Synthetic client","confirmed":true}',actor),'22023');
 end loop;
 foreach actor in array array[inactive,foreign_indoor] loop
  perform pg_temp.paper_contract_expect_error(format('select public.sign_contract_document_revision(%L,2,%L::jsonb,%L)',saved.id,
   '{"method":"hard_copy","signer":"Synthetic client","confirmed":true}',actor),'42501');
 end loop;
 perform pg_temp.paper_contract_expect_error(format('select public.sign_contract_document_revision(%L,2,%L::jsonb,%L)',saved.id,
  '{"method":"hard_copy","signer":"Synthetic client","confirmed":false}',indoor),'22023');
 saved:=public.sign_contract_document_revision(saved.id,2,jsonb_build_object('method','hard_copy','signer','Synthetic revised client','confirmed',true,
  'recordedBy',administrator,'path','forged-upload.pdf'),indoor);
 assert saved.status='signed' and saved.signed_at is not null and saved.evidence=jsonb_build_object('method','hard_copy','signer','Synthetic revised client','confirmed',true,'recordedBy',indoor);
 assert (select evidence from public.sales_workflows where project_id=target)=original_evidence,'Revision paper signing rewrote the original signed contract';
 assert not exists(select 1 from public.finance_first_payments where project_id=target);
 perform pg_temp.paper_contract_expect_error(format('update public.sales_workflows set stage=''operations'' where project_id=%L',target),'42501');

 -- Digital signing remains available for the existing authorized commercial roles.
 result:=public.advance_sales_flow(digital_target,'sign',8,jsonb_build_object('method','digital','signer','Digital client','signature',signature),administrator);
 assert result.stage='signed' and result.evidence->>'method'='digital';
 saved:=public.create_contract_document_revision(digital_target,9,administrator);
 saved:=public.approve_contract_document_revision(saved.id,1,administrator);
 saved:=public.sign_contract_document_revision(saved.id,2,jsonb_build_object('method','digital','signer','Digital revised client','signature',signature,'confirmed',true),administrator);
 assert saved.status='signed' and saved.evidence->>'method'='digital';

 -- Only Finance's real first receipt can advance the signed paper project.
 perform public.confirm_finance_first_payment(target,9,100,accountant);
 assert exists(select 1 from public.sales_workflows where project_id=target and stage='operations' and evidence=original_evidence);
 assert exists(select 1 from public.finance_first_payments where project_id=target and amount=100 and confirmed_by=accountant);
 assert exists(select 1 from public.finance_project_payments where project_id=target and amount=100 and first_payment);
 assert public.finance_payment_exceptions_ready() and public.finance_exception_approvals_ready(),'Paper handover regressed Finance readiness';
end;
$paper_contracts$;
rollback;
