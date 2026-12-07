-- Synthetic lifecycle and access fixtures. Always run inside a rollback.
begin;
select set_config('request.jwt.claim.role','service_role',true);
do $$
declare administrator uuid:=gen_random_uuid(); indoor uuid:=gen_random_uuid(); foreign_indoor uuid:=gen_random_uuid(); outdoor uuid:=gen_random_uuid();
 target uuid:=gen_random_uuid(); customer uuid; original_opening uuid:=gen_random_uuid(); added_opening uuid:=gen_random_uuid();
 original_line jsonb; added_line jsonb; quotation jsonb; original jsonb; candidate jsonb; changed jsonb; before_flow jsonb; before_project jsonb; before_finance jsonb;
 saved public.contract_document_revisions; employee uuid; source_revision integer; created_time text:=to_char(now() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
 signature text:='data:image/png;base64,iVBORw0KGgoA'||repeat('AAAA',150);
begin
 insert into auth.users(id,email) values(administrator,administrator||'@example.invalid'),(indoor,indoor||'@example.invalid'),(foreign_indoor,foreign_indoor||'@example.invalid'),(outdoor,outdoor||'@example.invalid');
 update public.profiles set role='Admin',is_active=true,status='Active' where id=administrator;
 update public.profiles set role='Indoor Sales',branch='Karkh',is_active=true,status='Active' where id=indoor;
 update public.profiles set role='Indoor Sales',branch='Rasafa',is_active=true,status='Active' where id=foreign_indoor;
 update public.profiles set role='Outdoor Sales',branch='Karkh',is_active=true,status='Active' where id=outdoor;
 insert into public.clients(client_name,mobile,created_by) values('Scope addition fixture','00000000000',administrator) returning id into customer;
 insert into public.projects(id,client_id,project_name,project_number,created_by,branch,structure_readiness,sales_status,status)
 values(target,customer,'Scope addition fixture','SCOPE-'||target,administrator,'Karkh','ready','contract_signed','Contract');
 original_line:=jsonb_build_object('opening',jsonb_build_object('id',original_opening,'opening_type','Window','floor','Ground','room','Office','width',100,'height',100,'quantity',1),
  'system',jsonb_build_object('id','saved-system','name','Saved system','unit','item','rate',1000000,'quantity',1,'total',1000000),'glass',null,'extras','[]'::jsonb,'total',1000000,'area',1);
 added_line:=jsonb_build_object('opening',jsonb_build_object('id',added_opening,'opening_type','Window','floor','First','room','Office','width',100,'height',100,'quantity',1),
  'system',jsonb_build_object('id','new-system','name','New system','unit','item','rate',400000,'quantity',1,'total',400000),'glass',null,'extras','[]'::jsonb,'total',400000,'area',1);
 quotation:=jsonb_build_object('lines',jsonb_build_array(original_line),'additionalItems','[]'::jsonb,'total',1000000,'currency','IQD','version',2,'createdAt',created_time,'preparedBy',administrator);
 original:=jsonb_build_object('number','CT-SCOPE','createdAt',created_time,'createdBy',administrator,'quotation',quotation,'template','residential','client',jsonb_build_object('name','Saved client'),'project',jsonb_build_object('name','Saved project'),'terms',jsonb_build_array(jsonb_build_object('title','Saved terms','text','Retain delivery and payment terms')));
 insert into public.sales_workflows(project_id,revision,stage,quotation,contract,evidence,signed_at) values(target,8,'signed',quotation,original,jsonb_build_object('method','digital','signer','Original client','signature',signature),now());
 perform public.confirm_finance_first_payment(target,8,100000,administrator);
 update public.sales_workflows set stage='operations',accepted_by=administrator,accepted_at=now() where project_id=target;
 update public.projects set sales_status='transferred_to_operations',status='Production' where id=target;
 select revision,to_jsonb(f) into source_revision,before_flow from public.sales_workflows f where project_id=target;
 select to_jsonb(p) into before_project from public.projects p where id=target;
 select coalesce(jsonb_agg(to_jsonb(p)),'[]') into before_finance from public.finance_first_payments p where project_id=target;
 candidate:=original||jsonb_build_object('number','CT-SCOPE-R1','createdAt',created_time,'createdBy',indoor,'quotation',quotation||jsonb_build_object('lines',jsonb_build_array(original_line,added_line),'total',1400000,'version',3,'createdAt',created_time,'preparedBy',indoor));
 assert public.contract_scope_addition_valid(original,candidate),'Valid scope addition was rejected';
 assert not public.contract_document_content_valid(original,candidate,'opening_schedule'),'Legacy document-only policy was weakened';
 for changed in select value from jsonb_array_elements(jsonb_build_array(
  jsonb_set(candidate,'{quotation,lines,0,total}','1'),jsonb_set(candidate,'{quotation,lines,0,system,rate}','1'),
  jsonb_set(candidate,'{quotation,total}','1'),jsonb_set(candidate,'{terms}','[]'),jsonb_set(candidate,'{client,name}','"Changed client"'),
  jsonb_set(candidate,'{quotation,lines,1,opening,id}',to_jsonb(original_opening::text)),jsonb_set(candidate,'{quotation,version}','2'),
  candidate||jsonb_build_object('approvedAt',created_time))) loop
  assert not public.contract_scope_addition_valid(original,changed),'A mutation of signed scope was accepted';
 end loop;
 foreach employee in array array[foreign_indoor,outdoor] loop
  begin perform public.create_contract_scope_addition(target,source_revision,null,candidate,employee); raise exception using errcode='ZX001',message='Unauthorized employee added scope'; exception when insufficient_privilege then null; end;
 end loop;
 begin perform public.create_contract_scope_addition(target,source_revision-1,null,candidate,indoor); raise exception using errcode='ZX001',message='Stale source accepted'; exception when serialization_failure then null; end;
 saved:=public.create_contract_scope_addition(target,source_revision,null,candidate,indoor);
 assert saved.status='pending_approval' and saved.revision_reason='scope_addition' and saved.contract#>>'{quotation,total}'='1400000';
 assert saved.source_contract=original and saved.source_signed_at is not null and saved.evidence is null;
 begin perform public.create_contract_scope_addition(target,source_revision,null,candidate,indoor); raise exception using errcode='ZX001',message='Parallel unfinished amendment accepted'; exception when invalid_parameter_value then null; end;
 begin perform public.sign_contract_document_revision(saved.id,saved.revision,jsonb_build_object('method','digital','signer','Client','signature',signature,'confirmed',true),indoor); raise exception using errcode='ZX001',message='Old approval reused'; exception when invalid_parameter_value then null; end;
 saved:=public.approve_contract_document_revision(saved.id,saved.revision,indoor);
 begin perform public.sign_contract_document_revision(saved.id,saved.revision,'{"method":"hard_copy","signer":"Client","confirmed":true}',indoor); raise exception using errcode='ZX001',message='Paper signature accepted'; exception when invalid_parameter_value then null; end;
 saved:=public.sign_contract_document_revision(saved.id,saved.revision,jsonb_build_object('method','digital','signer','Client','signature',signature,'confirmed',true),indoor);
 assert saved.status='signed' and saved.evidence->>'method'='digital';
 assert (select to_jsonb(f) from public.sales_workflows f where project_id=target)=before_flow,'Executed workflow or Operations progress changed';
 assert (select to_jsonb(p) from public.projects p where id=target)=before_project,'Project stage changed';
 assert (select coalesce(jsonb_agg(to_jsonb(p)),'[]') from public.finance_first_payments p where project_id=target)=before_finance,'Existing first payment changed';
 assert not has_function_privilege('authenticated','public.create_contract_scope_addition(uuid,integer,uuid,jsonb,uuid)','execute');
 assert not has_function_privilege('anon','public.create_contract_scope_addition(uuid,integer,uuid,jsonb,uuid)','execute');
end;
$$;
rollback;
