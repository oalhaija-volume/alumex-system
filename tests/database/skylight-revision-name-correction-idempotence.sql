-- Synthetic fixtures only. The complete script always rolls back on one
-- connection after migrations 20261206050000 and 20261206050100 are installed.
begin;
select set_config('request.jwt.claim.role','service_role',true);
do $$
declare administrator uuid:=gen_random_uuid(); indoor uuid:=gen_random_uuid(); target uuid:=gen_random_uuid(); customer uuid;
 window_id uuid:=gen_random_uuid(); sky_id uuid:=gen_random_uuid(); window_line jsonb; sky_line jsonb;
 quote jsonb; contract jsonb; candidate jsonb; original_flow jsonb; count_before bigint;
 sky_revision public.contract_document_revisions; name_revision public.contract_document_revisions; previous_name_revision public.contract_document_revisions;
 created_time text:=to_char(now() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
 insert into auth.users(id,email) values(administrator,administrator||'@example.invalid'),(indoor,indoor||'@example.invalid');
 update public.profiles set role='Admin',is_active=true,status='Active' where id=administrator;
 update public.profiles set role='Indoor Sales',branch='Karkh',is_active=true,status='Active' where id=indoor;
 insert into public.clients(client_name,mobile,created_by) values('Name idempotence fixture','00000000000',administrator) returning id into customer;
 insert into public.projects(id,client_id,project_name,project_number,created_by,branch,structure_readiness,sales_status,status)
 values(target,customer,'Name idempotence fixture','SKY-NAME-'||target,administrator,'Karkh','ready','contract_signed','Contract');
 window_line:=jsonb_build_object('opening',jsonb_build_object('id',window_id,'opening_type','Window','width',100,'height',100,'quantity',1),
  'system',jsonb_build_object('id','window-system','name','Saved system','rate',100000,'quantity',1,'unit','sqm','total',100000),
  'glass',null,'extras','[]'::jsonb,'area',1,'total',100000);
 sky_line:=jsonb_build_object('opening',jsonb_build_object('id',sky_id,'opening_type','Skylight','width',100,'height',100,'quantity',1),
  'system',jsonb_build_object('id','skylight:'||sky_id,'name','Skylight','rate',200000,'quantity',1,'unit','item','total',200000,'rateSource','quotation'),
  'glass',null,'extras','[]'::jsonb,'area',1,'total',200000);
 quote:=jsonb_build_object('lines',jsonb_build_array(window_line,sky_line),'total',300000,'currency','IQD','version',1,
  'createdAt','2026-11-15T08:00:00Z','preparedBy',administrator);
 contract:=jsonb_build_object('number','CT-SKY-NAME','createdAt','2026-11-15T08:00:00Z','createdBy',administrator,
  'quotation',quote,'template','residential','client',jsonb_build_object('name','Name idempotence fixture','mobile','000'),
  'project',jsonb_build_object('name','Name idempotence fixture','number','Saved reference','address','Saved address'),
  'terms',jsonb_build_array(jsonb_build_object('title','Saved term','text','Preserve the executed original.')));
 insert into public.sales_workflows(project_id,revision,stage,quotation,contract,evidence,signed_at)
 values(target,4,'signed',quote,contract,'{"method":"hard_copy","signer":"Original signer"}',now());
 select to_jsonb(f) into original_flow from public.sales_workflows f where project_id=target;
 candidate:=contract||jsonb_build_object('createdAt',created_time,'createdBy',indoor,
  'quotation',quote||jsonb_build_object('lines',jsonb_build_array(window_line),'total',100000,'version',2,
   'createdAt',created_time,'preparedBy',indoor,'excludedOpeningIds',jsonb_build_array(sky_id)));
 sky_revision:=public.create_skylight_removal_revision(target,4,null,array[sky_id],candidate,indoor);
 sky_revision:=public.approve_contract_document_revision(sky_revision.id,1,indoor);
 sky_revision:=public.sign_contract_document_revision(sky_revision.id,2,'{"method":"hard_copy","signer":"Scope signer","confirmed":true}',indoor);

 -- The latest signed scope differs from its historical source, but the names
 -- already match. Repeated no-op saves must leave it signed and ready for edits.
 select count(*) into count_before from public.contract_document_revisions where project_id=target;
 perform public.rename_project_client(target,indoor,'Name idempotence fixture','Name idempotence fixture');
 perform public.rename_project_client(target,indoor,'Name idempotence fixture','Name idempotence fixture');
 assert (select count(*)=count_before from public.contract_document_revisions where project_id=target),'A no-op rename created a pending scope-backed name copy';
 assert not exists(select 1 from public.contract_document_revisions where project_id=target and superseded_at is null and status in ('pending_approval','approved'));

 -- A real name correction still creates a new approval/signature lifecycle.
 perform public.rename_project_client(target,indoor,'Updated fixture','Name idempotence fixture');
 select * into name_revision from public.contract_document_revisions where project_id=target and superseded_at is null order by document_revision desc limit 1;
 assert name_revision.revision_reason='client_name_correction' and name_revision.status='pending_approval';
 assert name_revision.source_contract=sky_revision.contract and name_revision.contract->'quotation'=sky_revision.contract->'quotation';
 assert name_revision.contract#>>'{client,name}'='Updated fixture' and name_revision.contract#>>'{project,name}'='Updated fixture';
 select count(*) into count_before from public.contract_document_revisions where project_id=target;
 perform public.rename_project_client(target,indoor,'Updated fixture','Updated fixture');
 assert (select count(*)=count_before from public.contract_document_revisions where project_id=target),'An unchanged pending name correction was replaced';
 assert (select superseded_at is null and status='pending_approval' from public.contract_document_revisions where id=name_revision.id);

 -- Correcting a pending name again remains possible without signing a mistake.
 previous_name_revision:=name_revision;
 perform public.rename_project_client(target,indoor,'Updated fixture twice','Updated fixture');
 select * into name_revision from public.contract_document_revisions where project_id=target and superseded_at is null order by document_revision desc limit 1;
 assert name_revision.id<>previous_name_revision.id and name_revision.source_contract=sky_revision.contract;
 assert (select superseded_at is not null from public.contract_document_revisions where id=previous_name_revision.id);
 assert name_revision.contract->'quotation'=sky_revision.contract->'quotation';
 name_revision:=public.approve_contract_document_revision(name_revision.id,1,indoor);
 name_revision:=public.sign_contract_document_revision(name_revision.id,2,'{"method":"hard_copy","signer":"Corrected name signer","confirmed":true}',indoor);

 -- The latest signed name correction itself becomes the scope-backed source.
 select count(*) into count_before from public.contract_document_revisions where project_id=target;
 perform public.rename_project_client(target,indoor,'Updated fixture twice','Updated fixture twice');
 assert (select count(*)=count_before from public.contract_document_revisions where project_id=target),'A no-op rename copied the signed name revision';
 assert not exists(select 1 from public.contract_document_revisions where project_id=target and superseded_at is null and status in ('pending_approval','approved'));
 previous_name_revision:=name_revision;
 perform public.rename_project_client(target,indoor,'Updated fixture finally','Updated fixture twice');
 select * into name_revision from public.contract_document_revisions where project_id=target and superseded_at is null order by document_revision desc limit 1;
 assert name_revision.status='pending_approval' and name_revision.source_contract=previous_name_revision.contract;
 assert name_revision.contract->'quotation'=sky_revision.contract->'quotation' and name_revision.contract#>>'{quotation,total}'='100000';
 assert (select to_jsonb(f)=original_flow from public.sales_workflows f where project_id=target),'Original executed workflow changed';
end;
$$;
rollback;
