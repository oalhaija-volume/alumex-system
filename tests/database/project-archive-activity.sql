-- Synthetic fixtures only. Run inside a rollback rehearsal of the migration.
begin;
set local plpgsql.check_asserts=on;
select set_config('request.jwt.claim.role','service_role',true);
select set_config('request.jwt.claims','{"role":"service_role"}',true);

do $fixtures$
declare administrator uuid:=gen_random_uuid(); indoor uuid:=gen_random_uuid(); foreign_indoor uuid:=gen_random_uuid();
  outdoor uuid:=gen_random_uuid(); director uuid:=gen_random_uuid(); inactive uuid:=gen_random_uuid();
  customer uuid; target uuid:=gen_random_uuid(); foreign_site uuid:=gen_random_uuid(); other_site uuid:=gen_random_uuid();
  opening uuid:=gen_random_uuid(); product uuid:=gen_random_uuid(); event_count bigint; result public.projects; snapshot jsonb;
begin
  insert into auth.users(id,email) select id,id::text||'@example.invalid'
    from unnest(array[administrator,indoor,foreign_indoor,outdoor,director,inactive]) id;
  update public.profiles set role='Admin',full_name='Archive fixture Admin',is_active=true,status='Active' where id=administrator;
  update public.profiles set role='Indoor Sales',full_name='Archive fixture Indoor',branch='Karkh',is_active=true,status='Active' where id=indoor;
  update public.profiles set role='Indoor Sales',branch='Rasafa',is_active=true,status='Active' where id=foreign_indoor;
  update public.profiles set role='Outdoor Sales',branch='Karkh',is_active=true,status='Active' where id=outdoor;
  update public.profiles set role='Sales Director',is_active=true,status='Active' where id=director;
  update public.profiles set role='Admin',is_active=false,status='Inactive' where id=inactive;
  perform set_config('alumex.audit_actor','',true);
  perform set_config('request.headers',jsonb_build_object('x-alumex-actor-id',indoor)::text,true);
  insert into public.clients(client_name,mobile,client_type,created_by)
    values('Archive fixture customer','00000000000','individual',indoor) returning id into customer;
  insert into public.projects(id,client_id,project_name,project_number,created_by,branch,structure_readiness,sales_status)
    values(target,customer,'Archive fixture target','ARCHIVE-'||target,administrator,'Karkh','ready','new_lead'),
      (foreign_site,customer,'Archive fixture foreign','ARCHIVE-'||foreign_site,administrator,'Rasafa','ready','new_lead'),
      (other_site,customer,'Archive fixture other','ARCHIVE-'||other_site,administrator,'Karkh','ready','new_lead');
  insert into public.openings(id,project_id,created_by,opening_code,floor,room,width,height,quantity,opening_type,opening_direction)
    values(opening,target,indoor,'ARCH-01','Ground Floor','Kitchen',120,150,1,'Window','Sliding');
  insert into public.sales_workflows(project_id,stage,quotation,contract,evidence)
    values(target,'contract','{"fixture":"retained quotation"}','{"fixture":"retained contract"}',
      jsonb_build_object('method','upload','path',target::text||'/retained-signed.pdf'));
  insert into public.quotation_revisions(project_id,version,workflow_revision,quotation,contract,previous_stage)
    values(target,1,1,'{"fixture":"old quotation"}','{"fixture":"old contract"}','contract');
  insert into public.product_price_settings(id,product_name,category,unit,unit_price,created_by)
    values(product,'Archive catalog fixture '||product,'aluminum_section','sqm',1000,administrator);
  update public.product_price_settings set unit_price=2000 where id=product;
  assert exists(select 1 from public.audit_events where entity_id=product and action='catalog_item_updated'
    and actor_id=indoor and actor_name='Archive fixture Indoor' and changed_fields @> array['unit_price']);
  assert exists(select 1 from public.audit_events where entity_id=target and action='project_created'
    and actor_id=indoor and project_id=target and project_label like 'ARCHIVE-%');
  assert not exists(select 1 from public.audit_events where entity_id=target and action='sales_workflow_created'
    and (new_value ? 'quotation' or new_value ? 'contract' or new_value ? 'evidence'));

  select jsonb_build_object('opening',(select to_jsonb(o) from public.openings o where id=opening),
    'flow',(select to_jsonb(f) from public.sales_workflows f where project_id=target),
    'history',(select jsonb_agg(to_jsonb(r) order by version) from public.quotation_revisions r where project_id=target)) into snapshot;
  perform set_config('fixture.archive_snapshot',snapshot::text,true);
  perform set_config('fixture.archive_admin',administrator::text,true);
  perform set_config('fixture.archive_indoor',indoor::text,true);
  perform set_config('fixture.archive_target',target::text,true);
  perform set_config('fixture.archive_other',other_site::text,true);
  perform set_config('fixture.archive_opening',opening::text,true);
  perform set_config('fixture.archive_customer',customer::text,true);
  perform set_config('fixture.archive_outdoor',outdoor::text,true);

  -- Cross-branch and disallowed roles fail before changing any requested row.
  begin
    perform public.archive_projects(array[target,foreign_site],indoor,'Wrong branch batch');
    raise exception using errcode='ZX001',message='Indoor Sales deleted across branches';
  exception when insufficient_privilege then null; end;
  assert (select archived_at is null from public.projects where id=target);
  begin
    perform public.archive_projects(array[target],outdoor,null);
    raise exception using errcode='ZX001',message='Outdoor Sales deleted a project';
  exception when insufficient_privilege then null; end;
  begin
    perform public.archive_projects(array[target],director,null);
    raise exception using errcode='ZX001',message='Sales Director deleted a project';
  exception when insufficient_privilege then null; end;
  begin
    perform public.archive_projects(array[target],inactive,null);
    raise exception using errcode='ZX001',message='Inactive Admin deleted a project';
  exception when insufficient_privilege then null; end;
  begin
    perform public.archive_projects(array[target,gen_random_uuid()],administrator,null);
    raise exception using errcode='ZX001',message='Partial nonexistent batch committed';
  exception when no_data_found then null; end;
  assert (select archived_at is null from public.projects where id=target);
  begin
    update public.projects set archived_at=now(),archived_by=indoor,archive_reason='Direct forgery' where id=target;
    raise exception using errcode='ZX001',message='Direct archive mutation bypassed validated action';
  exception when insufficient_privilege then null; end;
  begin
    delete from public.projects where id=other_site;
    raise exception using errcode='ZX001',message='A project was permanently deleted';
  exception when insufficient_privilege then null; end;

  perform public.archive_projects(array[target],indoor,'Duplicate lead');
  assert (select archived_at is not null and archived_by=indoor and archive_reason='Duplicate lead' from public.projects where id=target);
  assert exists(select 1 from public.audit_events where entity_id=target and action='project_deleted' and actor_id=indoor
    and project_id=target and actor_name='Archive fixture Indoor');
  assert exists(select 1 from public.admin_activity_log where project_id=target and project_archived_at is not null);
  assert not public.can_access_indoor_project_branch(target);
  assert not public.archived_project_storage_is_active('signed-contracts-private',target::text||'/retained-signed.pdf');
  assert not public.archived_project_storage_is_active('project-attachments',target::text||'/retained-photo.jpg');
  assert not exists(select 1 from public.deleted_project_ids where project_id=target);
  assert not exists(select 1 from public.project_file_cleanup where project_id=target);
  select count(*) into event_count from public.audit_events where project_id=target;
  perform public.archive_projects(array[target],indoor,'Retry');
  assert (select count(*)=event_count from public.audit_events where project_id=target),'Archive retry duplicated the event';
  assert snapshot=jsonb_build_object('opening',(select to_jsonb(o) from public.openings o where id=opening),
    'flow',(select to_jsonb(f) from public.sales_workflows f where project_id=target),
    'history',(select jsonb_agg(to_jsonb(r) order by version) from public.quotation_revisions r where project_id=target)),
    'Archiving changed retained records';
  begin
    update public.sales_workflows set quotation='{"tampered":true}' where project_id=target;
    raise exception using errcode='ZX001',message='Archived quotation was modified';
  exception when insufficient_privilege then null; end;
  begin
    update public.openings set notes='Tampered' where id=opening;
    raise exception using errcode='ZX001',message='Archived opening was modified';
  exception when insufficient_privilege then null; end;
  begin
    perform public.sync_field_change(gen_random_uuid(),indoor,target,'follow-up','{}',now(),null);
    raise exception using errcode='ZX001',message='Offline sync changed an archived project';
  exception when insufficient_privilege then null; end;
  begin
    perform public.restore_project(target,indoor);
    raise exception using errcode='ZX001',message='Indoor Sales restored a project';
  exception when insufficient_privilege then null; end;
end;
$fixtures$;

set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claims','{"role":"authenticated"}',true);
select set_config('request.jwt.claim.sub',current_setting('fixture.archive_indoor'),true);
do $indoor_visibility$
declare target uuid:=current_setting('fixture.archive_target')::uuid;
begin
  assert not exists(select 1 from public.projects where id=target),'Indoor Sales read deleted project';
  assert not exists(select 1 from public.openings where project_id=target),'Indoor Sales read deleted measurements';
  begin
    assert not exists(select 1 from public.sales_workflows where project_id=target),'Indoor Sales read deleted workflow';
  exception when insufficient_privilege then null; end;
  assert not exists(select 1 from public.audit_events),'Indoor Sales read Admin activity';
  begin
    perform public.restore_project(target,current_setting('fixture.archive_admin')::uuid);
    raise exception using errcode='ZX001',message='Browser forged restore actor';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.project_archive_write_intents values(txid_current(),target,'restore',auth.uid());
    raise exception using errcode='ZX001',message='Browser forged restore intent';
  exception when insufficient_privilege then null; end;
end;
$indoor_visibility$;
select set_config('request.jwt.claim.sub',current_setting('fixture.archive_admin'),true);
do $admin_visibility$
begin
  assert exists(select 1 from public.audit_events where project_id=current_setting('fixture.archive_target')::uuid),
    'Active Admin cannot read activity';
  assert not exists(select 1 from public.projects where id=current_setting('fixture.archive_target')::uuid),
    'Deleted project leaked into regular Admin project views';
end;
$admin_visibility$;
reset role;
select set_config('request.jwt.claim.role','service_role',true);
select set_config('request.jwt.claims','{"role":"service_role"}',true);

do $restore$
declare target uuid:=current_setting('fixture.archive_target')::uuid; administrator uuid:=current_setting('fixture.archive_admin')::uuid;
  opening uuid:=current_setting('fixture.archive_opening')::uuid; result public.projects; event_count bigint; expected_update timestamptz;
  assignment uuid; approval jsonb;
begin
  result:=public.restore_project(target,administrator);
  assert result.archived_at is null and result.archived_by is null and result.archive_reason is null;
  assert public.archived_project_storage_is_active('signed-contracts-private',target::text||'/retained-signed.pdf');
  assert exists(select 1 from public.audit_events where entity_id=target and action='project_restored' and actor_id=administrator);
  assert not exists(select 1 from public.admin_activity_log where project_id=target and project_archived_at is not null);
  assert current_setting('fixture.archive_snapshot')::jsonb=jsonb_build_object(
    'opening',(select to_jsonb(o) from public.openings o where id=opening),
    'flow',(select to_jsonb(f) from public.sales_workflows f where project_id=target),
    'history',(select jsonb_agg(to_jsonb(r) order by version) from public.quotation_revisions r where project_id=target)),
    'Restoration changed preserved commercial data';
  select count(*) into event_count from public.audit_events where project_id=target;
  result:=public.restore_project(target,administrator);
  assert (select count(*)=event_count from public.audit_events where project_id=target),'Restore retry duplicated the event';
  select updated_at into expected_update from public.projects where id=current_setting('fixture.archive_other')::uuid;
  perform public.sync_field_change(gen_random_uuid(),current_setting('fixture.archive_indoor')::uuid,
    current_setting('fixture.archive_other')::uuid,'rename-project','{"projectName":"Audited active project name"}',now(),expected_update);
  assert exists(select 1 from public.audit_events where entity_id=current_setting('fixture.archive_other')::uuid
    and action='project_updated' and actor_id=current_setting('fixture.archive_indoor')::uuid and changed_fields @> array['project_name']),
    'An RPC project edit was not attributed to its employee';
  select updated_at into expected_update from public.projects where id=current_setting('fixture.archive_other')::uuid;
  perform public.sync_field_change(gen_random_uuid(),administrator,current_setting('fixture.archive_other')::uuid,
    'assign-measurements',jsonb_build_object('assignedOutdoorSalesId',current_setting('fixture.archive_outdoor'),
      'measurementExceptionReason','Retain this named measurement approval'),now(),expected_update);
  select jsonb_build_array(measurement_exception_employee_id,measurement_exception_assignment_id,measurement_exception_reason),measurement_assignment_id
    into approval,assignment from public.projects where id=current_setting('fixture.archive_other')::uuid;
  perform public.delete_projects_as_admin(array[current_setting('fixture.archive_other')::uuid],administrator);
  assert exists(select 1 from public.projects where id=current_setting('fixture.archive_other')::uuid and archived_at is not null),
    'Legacy Admin deletion permanently removed a project';
  assert (select approval=jsonb_build_array(measurement_exception_employee_id,measurement_exception_assignment_id,measurement_exception_reason)
    and measurement_assignment_id=assignment from public.projects where id=current_setting('fixture.archive_other')::uuid),
    'Archiving destroyed the existing Admin measurement approval';
  assert not public.employee_has_measurement_rotation_exception(current_setting('fixture.archive_outdoor')::uuid,current_setting('fixture.archive_other')::uuid),
    'A retained archived approval granted project access';
  result:=public.restore_project(current_setting('fixture.archive_other')::uuid,administrator);
  assert approval=jsonb_build_array(result.measurement_exception_employee_id,result.measurement_exception_assignment_id,result.measurement_exception_reason)
    and result.measurement_assignment_id=assignment,'Restoration changed the original measurement approval';
  assert public.employee_has_measurement_rotation_exception(current_setting('fixture.archive_outdoor')::uuid,current_setting('fixture.archive_other')::uuid),
    'A valid restored measurement approval was lost';
  begin
    update public.audit_events set action='forged' where entity_id=target;
    raise exception using errcode='ZX001',message='Activity log was editable';
  exception when insufficient_privilege then null; end;
  begin
    delete from public.audit_events where entity_id=target;
    raise exception using errcode='ZX001',message='Activity log was deletable';
  exception when insufficient_privilege then null; end;
  assert not exists(select 1 from public.project_archive_write_intents),'Private intents survived completed actions';
end;
$restore$;

set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claims','{"role":"authenticated"}',true);
select set_config('request.jwt.claim.sub',current_setting('fixture.archive_indoor'),true);
do $restored_visibility$
begin
  assert exists(select 1 from public.projects where id=current_setting('fixture.archive_target')::uuid),
    'Restored project did not return to Indoor Sales';
  assert public.can_access_indoor_project_branch(current_setting('fixture.archive_target')::uuid),
    'Restored project branch access did not return';
end;
$restored_visibility$;
-- A browser-supplied actor header cannot override the authenticated identity.
select set_config('request.headers',jsonb_build_object('x-alumex-actor-id',current_setting('fixture.archive_admin'))::text,true);
-- Keep the JWT identity while bypassing unrelated legacy client table policies.
reset role;
do $authenticated_attribution$
begin
  update public.clients set notes='Authenticated actor attribution fixture'
    where id=current_setting('fixture.archive_customer')::uuid;
end;
$authenticated_attribution$;
do $verify_authenticated_attribution$
begin
  assert exists(select 1 from public.audit_events where entity_id=current_setting('fixture.archive_customer')::uuid
    and action='client_updated' and actor_id=current_setting('fixture.archive_indoor')::uuid
    and changed_fields @> array['notes']),'A browser forged the audit actor';
end;
$verify_authenticated_attribution$;
set local role service_role;
do $direct_audit_insert_denied$
begin
  begin
    insert into public.audit_events(action,entity_type) values('forged','project');
    raise exception using errcode='ZX001',message='The service REST role inserted an untrusted audit event';
  exception when insufficient_privilege then null; end;
end;
$direct_audit_insert_denied$;
reset role;
rollback;
