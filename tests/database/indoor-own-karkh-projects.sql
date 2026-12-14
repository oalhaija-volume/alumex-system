-- Synthetic actors and records only; always run inside a rolled-back savepoint.
begin;
do $own_karkh_setup$
declare actor uuid:=md5('own-karkh-flagged')::uuid; normal uuid:=md5('own-karkh-normal')::uuid;
 karkh uuid:=md5('own-karkh-office')::uuid; employee uuid; payload jsonb; saved jsonb; stamp timestamptz;
 project_id uuid:=md5('own-karkh-created-project')::uuid; other_project uuid:=md5('own-karkh-other-project')::uuid;
 rasafa_project uuid:=md5('own-karkh-other-rasafa')::uuid;
begin
 perform set_config('request.jwt.claims','{"role":"service_role"}',true);
 perform set_config('request.jwt.claim.role','service_role',true);
 foreach employee in array array[actor,normal,karkh] loop
  insert into auth.users(id,email) values(employee,employee||'@example.invalid');
  update public.profiles set full_name='Synthetic own-Karkh fixture',role='Indoor Sales',
   branch=case when employee=karkh then 'Karkh' else 'Rasafa' end,is_active=true,status='Active',
   indoor_own_karkh_projects=employee=actor where id=employee;
 end loop;
 assert public.employee_can_access_own_karkh_project(actor,'Karkh',actor);
 assert not public.employee_can_access_own_karkh_project(actor,'Karkh',karkh);
 assert not public.employee_can_access_own_karkh_project(normal,'Karkh',normal);
 assert not public.employee_can_access_own_karkh_project(actor,'Governorates',actor);
 assert not public.employee_can_access_own_karkh_project(actor,'Najaf',actor);
 assert not public.employee_can_access_project_branch(actor,'Karkh'),'The exception broadened raw Karkh branch access';
 assert public.employee_can_access_project_row(actor,'Rasafa',normal,null,null),'All Rasafa visibility was restricted';
 payload:=jsonb_build_object('client',jsonb_build_object('clientName','Synthetic own-Karkh fixture','clientType','individual','mobile','00000000000'),
  'project',jsonb_build_object('address','Synthetic fixture address','structureReadiness','ready','branch','Karkh',
   'buildingType','villa_house','assignedOutdoorSalesId',actor));
 saved:=public.sync_field_change(md5('own-karkh-register')::uuid,actor,project_id,'register',payload,now(),null);
 assert saved->>'branch'='Karkh';
 assert (select created_by=actor and owner_id=actor and sales_engineer_id=actor and follow_up_owner_id=actor
  and assigned_outdoor_sales_id=actor and branch='Karkh' from public.projects where id=project_id),
  'Own Karkh registration lost creator, self-measurement or follow-up ownership';
 assert public.sync_field_change(md5('own-karkh-register')::uuid,actor,project_id,'register',payload,now(),null)=saved,
  'Registration replay changed its saved receipt';
 saved:=public.register_sales_project(actor,payload);
 assert (select branch='Karkh' and created_by=actor from public.projects where id=(saved->>'projectId')::uuid),
  'Online registration did not permit own Karkh creation';
 begin
  perform public.sync_field_change(gen_random_uuid(),normal,gen_random_uuid(),'register',
   jsonb_set(payload,'{project,assignedOutdoorSalesId}',to_jsonb(normal)),now(),null);
  raise exception using errcode='ZX001',message='Unflagged Rasafa employee created Karkh work';
 exception when insufficient_privilege then null; end;
 perform public.sync_field_change(gen_random_uuid(),karkh,other_project,'register',
  jsonb_set(payload,'{project,assignedOutdoorSalesId}',to_jsonb(karkh)),now(),null);
 perform public.sync_field_change(gen_random_uuid(),normal,rasafa_project,'register',
  jsonb_set(jsonb_set(payload,'{project,assignedOutdoorSalesId}',to_jsonb(normal)),'{project,branch}','"Rasafa"'),now(),null);
 select updated_at into stamp from public.projects where id=project_id;
 saved:=public.sync_field_change(gen_random_uuid(),actor,project_id,'follow-up',jsonb_build_object(
  'followUpType','call','followUpOwnerId',actor,'nextFollowUp',now()-interval '1 day','note','Synthetic own-Karkh follow-up'),now(),stamp);
 assert saved->>'follow_up_owner_id'=actor::text and saved->>'project_notes'='Synthetic own-Karkh follow-up';
 select updated_at into stamp from public.projects where id=rasafa_project;
 perform public.sync_field_change(gen_random_uuid(),actor,rasafa_project,'follow-up',jsonb_build_object(
  'followUpType','call','followUpOwnerId',actor,'nextFollowUp',now()+interval '1 day','note','Synthetic all-Rasafa follow-up'),now(),stamp);
 begin
  perform public.sync_field_change(gen_random_uuid(),actor,other_project,'follow-up',jsonb_build_object(
   'followUpType','call','followUpOwnerId',actor,'nextFollowUp',now()+interval '1 day','note','Must be rejected'),now(),
    (select updated_at from public.projects where id=other_project));
  raise exception using errcode='ZX001',message='Flagged Rasafa employee followed another creator Karkh project';
 exception when insufficient_privilege then null; end;
 begin
  update public.projects set follow_up_owner_id=actor where id=other_project;
  raise exception using errcode='ZX001',message='Another Karkh project accepted the creator-only follow-up owner';
 exception when insufficient_privilege then null; end;
 assert exists(select 1 from public.sales_notification_recipients(project_id) recipient where recipient=actor);
 assert not exists(select 1 from public.sales_notification_recipients(other_project) recipient where recipient=actor);
 insert into public.notifications(recipient_id,notification_kind,event_type,entity_type,entity_id,title_key,message_key,payload,deduplication_key)
 values(actor,'action_required','project_follow_up_assigned','project',other_project,'Synthetic fixture','Synthetic fixture','{}',
  'own-karkh-hidden-notification-'||other_project);
 -- The capability becomes inert when role, branch or active state changes.
 update public.profiles set is_active=false,status='Inactive' where id=actor;
 assert not public.employee_can_access_own_karkh_project(actor,'Karkh',actor);
 update public.profiles set is_active=true,status='Active',branch='Najaf' where id=actor;
 assert not public.employee_can_access_own_karkh_project(actor,'Karkh',actor);
 update public.profiles set branch='Rasafa',role='Outdoor Sales' where id=actor;
 assert not public.employee_can_access_own_karkh_project(actor,'Karkh',actor);
 update public.profiles set role='Indoor Sales' where id=actor;
end;
$own_karkh_setup$;

set local role authenticated;
select set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',md5('own-karkh-flagged')::uuid)::text,true);
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub',md5('own-karkh-flagged')::uuid::text,true);
do $own_karkh_rls$
declare actor uuid:=md5('own-karkh-flagged')::uuid; other uuid:=md5('own-karkh-office')::uuid; affected integer;
 own_project uuid:=md5('own-karkh-created-project')::uuid; other_project uuid:=md5('own-karkh-other-project')::uuid;
 client_id uuid; detail text;
begin
 assert exists(select 1 from public.projects where id=own_project),'RLS hid the own-created Karkh project';
 assert not exists(select 1 from public.projects where id=other_project),'RLS exposed another creator Karkh project';
 assert exists(select 1 from public.projects where id=md5('own-karkh-other-rasafa')::uuid),'RLS hid another creator Rasafa project';
 assert exists(select 1 from public.clients where id=(select p.client_id from public.projects p where id=own_project));
 assert not exists(select 1 from public.clients where client_name='Synthetic own-Karkh fixture' and created_by=other),
  'Linked client RLS exposed another Karkh project';
 assert not exists(select 1 from public.notifications where entity_id=other_project),'Notification RLS exposed another Karkh project';
 perform public.deliver_due_follow_up_notifications();
 assert exists(select 1 from public.notifications where recipient_id=actor and entity_id=own_project and event_type='follow_up_due'),
  'Own Karkh due reminder did not reach its creator';
 update public.projects set created_by=actor where id=other_project;
 get diagnostics affected=row_count;
 assert affected=0,'RLS allowed taking ownership of another Karkh project';
 begin
  update public.projects set created_by=other where id=own_project;
  raise exception using errcode='ZX001',message='Original creator was mutable';
 exception when insufficient_privilege or raise_exception then null; end;
 assert (select created_by=actor from public.projects where id=own_project),'Creator changed after a rejected update';
 select p.client_id into client_id from public.projects p where id=own_project;
 begin
  insert into public.projects(id,client_id,project_name,project_number,created_by,branch,structure_readiness,assigned_outdoor_sales_id)
   values(gen_random_uuid(),client_id,'Spoofed fixture','SPOOF-'||gen_random_uuid(),other,'Karkh','ready',other);
  raise exception using errcode='ZX001',message='Authenticated insert spoofed another creator';
 exception when insufficient_privilege then null; end;
 begin
  update public.profiles set indoor_own_karkh_projects=false where id=actor;
  raise exception using errcode='ZX001',message='Employee changed their protected own-Karkh grant';
 exception when insufficient_privilege then
  get stacked diagnostics detail=message_text;
  assert position('Only the service' in detail)>0,'An unrelated guard masked the protected grant test';
 end;
end;
$own_karkh_rls$;
select set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',md5('own-karkh-normal')::uuid)::text,true);
select set_config('request.jwt.claim.sub',md5('own-karkh-normal')::uuid::text,true);
do $own_karkh_self_grant$
declare actor uuid:=md5('own-karkh-normal')::uuid; detail text;
begin
 assert not exists(select 1 from public.projects where id=md5('own-karkh-created-project')::uuid);
 begin
  update public.profiles set indoor_own_karkh_projects=true where id=actor;
  raise exception using errcode='ZX001',message='Employee self-granted own-Karkh access';
 exception when insufficient_privilege then
  get stacked diagnostics detail=message_text;
  assert position('Only the service' in detail)>0;
 end;
 begin
  insert into public.profiles(id,email,indoor_own_karkh_projects) values(actor,actor||'@example.invalid',true);
  raise exception using errcode='ZX001',message='Employee inserted a protected own-Karkh grant';
 exception when insufficient_privilege then
  get stacked diagnostics detail=message_text;
  assert position('Only the service' in detail)>0;
 end;
end;
$own_karkh_self_grant$;
reset role;
-- Native actor checks remain effective even for callable security-definer code.
select set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',md5('own-karkh-flagged')::uuid)::text,true);
select set_config('request.jwt.claim.sub',md5('own-karkh-flagged')::uuid::text,true);
do $own_karkh_actor_guard$
begin
 begin
  perform public.sync_field_change(gen_random_uuid(),md5('own-karkh-office')::uuid,
   md5('own-karkh-other-project')::uuid,'follow-up','{}',now(),null);
  raise exception using errcode='ZX001',message='Native RPC accepted an actor different from the authenticated user';
 exception when insufficient_privilege then null; end;
end;
$own_karkh_actor_guard$;
rollback;
