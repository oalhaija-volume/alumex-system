-- Metadata-only verification against existing accessible records. No project,
-- profile or Storage row is changed, and no file bytes are uploaded or removed.
-- Every reservation and its automatic audit events roll back with this fixture.
-- PDF byte verification is covered separately by the API tests; finalization
-- below exercises only the trusted service's metadata state transition.
begin;
create temporary table project_pdf_verification_results (
  case_name text primary key,
  status text not null check(status in ('passed','skipped')),
  detail text not null
) on commit drop;

do $pdf_verification$
declare
  indoor uuid; site uuid; other_site uuid; other_uploader uuid;
  engineer uuid; engineer_site uuid; unassigned_engineer uuid; unassigned_site uuid;
  denied_site uuid; archived_site uuid; disallowed_actor uuid;
  document_id uuid:=gen_random_uuid(); failed_id uuid:=gen_random_uuid(); engineer_document uuid:=gen_random_uuid();
  reserved jsonb; finalized jsonb; repeated jsonb; listed jsonb; visible bigint; expected_name text;
  database_role text:=current_user;
begin
  perform set_config('request.jwt.claim.role','service_role',true);
  -- Exercise PostgreSQL EXECUTE permissions themselves, not merely an API mock
  -- or a helper's JWT check. The role switch is local to this rolled-back test.
  begin
    execute 'set local role authenticated';
    perform public.list_project_pdfs(gen_random_uuid(),gen_random_uuid());
    raise exception using errcode='ZX001',message='Authenticated callers directly executed a service-only PDF RPC';
  exception when insufficient_privilege then null; end;
  execute 'reset role';
  insert into pg_temp.project_pdf_verification_results values('authenticated_rpc_execution_denied','passed','Actual authenticated database role cannot execute the service-only RPC.');
  begin
    execute 'set local role anon';
    perform public.list_project_pdfs(gen_random_uuid(),gen_random_uuid());
    raise exception using errcode='ZX001',message='Anonymous callers directly executed a service-only PDF RPC';
  exception when insufficient_privilege then null; end;
  execute 'reset role';
  insert into pg_temp.project_pdf_verification_results values('anonymous_rpc_execution_denied','passed','Actual anonymous database role cannot execute the service-only RPC.');

  select employee.id,project.id into indoor,site from public.profiles employee cross join public.projects project
    where employee.role::text='Indoor Sales' and employee.is_active and employee.status='Active' and project.archived_at is null
      and public.employee_can_access_project_row(employee.id,
        public.effective_project_branch(project.branch,project.governorate,project.governorate_office),project.created_by,project.assigned_outdoor_sales_id,null)
    order by employee.id,project.id limit 1;
  if indoor is null then
    insert into pg_temp.project_pdf_verification_results
      select test,'skipped','No existing active Indoor Sales employee with an accessible active project.' from unnest(array[
        'indoor_reservation_and_pending_visibility','metadata_finalization_and_idempotence','wrong_size_rejected','failed_upload_stays_hidden',
        'ready_file_cannot_be_marked_failed','direct_metadata_read_denied','wrong_uploader_denied','wrong_project_denied','cross_branch_denied']) test;
  else
    perform set_config('request.jwt.claim.sub',indoor::text,true);
    execute 'set local role service_role';
    reserved:=public.reserve_project_pdf(site,document_id,indoor,'rollback-verification.pdf',128);
    listed:=public.list_project_pdfs(site,indoor);
    execute 'reset role';
    select coalesce(full_name,username) into expected_name from public.profiles where id=indoor;
    assert reserved->>'project_id'=site::text and reserved->>'uploaded_by'=indoor::text and reserved->>'upload_status'='uploading';
    assert reserved->>'storage_path'=site::text||'/project-pdfs/'||document_id::text||'.pdf';
    assert reserved->>'uploaded_by_name' is not distinct from expected_name,'Reservation did not return the real uploader name';
    assert not exists(select 1 from jsonb_array_elements(listed->'files') entry where entry->>'id'=document_id::text),'Pending upload appeared in the file list';
    begin
      perform public.get_project_pdf(site,document_id,indoor,false);
      raise exception using errcode='ZX001',message='Pending upload was available for download';
    exception when no_data_found then null; end;
    insert into pg_temp.project_pdf_verification_results values('indoor_reservation_and_pending_visibility','passed','Actual service_role reserves metadata; pending rows remain absent from list/download.');

    begin
      perform public.finalize_project_pdf(site,document_id,indoor,129);
      raise exception using errcode='ZX001',message='Wrong attested byte count was accepted';
    exception when invalid_parameter_value then null; end;
    assert (select upload_status='uploading' from public.documents where id=document_id);
    insert into pg_temp.project_pdf_verification_results values('wrong_size_rejected','passed','Wrong service-attested size is rejected without changing pending status.');

    execute 'set local role service_role';
    finalized:=public.finalize_project_pdf(site,document_id,indoor,128);
    repeated:=public.finalize_project_pdf(site,document_id,indoor,128);
    listed:=public.list_project_pdfs(site,indoor);
    execute 'reset role';
    assert finalized->>'upload_status'='ready' and finalized=repeated,'Metadata finalization is not idempotent';
    assert finalized->>'uploaded_by_name' is not distinct from expected_name,'Finalization did not return the real uploader name';
    assert exists(select 1 from jsonb_array_elements(listed->'files') entry where entry->>'id'=document_id::text
      and entry->>'uploadedByName' is not distinct from expected_name),'Ready metadata was absent from the list';
    insert into pg_temp.project_pdf_verification_results values('metadata_finalization_and_idempotence','passed','Service-attested metadata becomes ready once and retains uploader names; no file object was created.');

    perform public.fail_project_pdf(site,document_id,indoor);
    assert public.get_project_pdf(site,document_id,indoor,true)=finalized,'Failure handling modified an already-ready document';
    insert into pg_temp.project_pdf_verification_results values('ready_file_cannot_be_marked_failed','passed','Failure handling leaves ready file metadata unchanged.');
    perform public.reserve_project_pdf(site,failed_id,indoor,'failed-rollback-verification.pdf',128);
    perform public.fail_project_pdf(site,failed_id,indoor);
    begin
      perform public.finalize_project_pdf(site,failed_id,indoor,128);
      raise exception using errcode='ZX001',message='Failed upload was finalized';
    exception when serialization_failure then null; end;
    listed:=public.list_project_pdfs(site,indoor);
    assert not exists(select 1 from jsonb_array_elements(listed->'files') entry where entry->>'id'=failed_id::text);
    insert into pg_temp.project_pdf_verification_results values('failed_upload_stays_hidden','passed','Failed metadata cannot become ready or appear in the file list.');

    begin
      execute 'set local role authenticated';
      perform set_config('request.jwt.claim.role','authenticated',true);
      execute 'select count(*) from public.documents where id=$1' into visible using document_id;
      assert visible=0,'Direct authenticated metadata access exposed a managed PDF';
    exception when insufficient_privilege then null; end;
    execute 'reset role';
    perform set_config('request.jwt.claim.role','service_role',true);
    insert into pg_temp.project_pdf_verification_results values('direct_metadata_read_denied','passed','Actual authenticated role sees no managed metadata, or is denied direct table access.');

    select employee.id into other_uploader from public.profiles employee join public.projects project on project.id=site
      where employee.id<>indoor and employee.is_active and employee.status='Active'
        and ((employee.role::text in ('Indoor Sales','Sales Manager') and public.employee_can_access_project_row(employee.id,
          public.effective_project_branch(project.branch,project.governorate,project.governorate_office),project.created_by,project.assigned_outdoor_sales_id,null))
          or (employee.role::text='Project Engineer' and project.project_engineer_id=employee.id)) order by employee.id limit 1;
    if other_uploader is null then insert into pg_temp.project_pdf_verification_results values('wrong_uploader_denied','skipped','No second non-Admin upload employee currently has access to the same project.');
    else
      begin
        perform public.get_project_pdf(site,document_id,other_uploader,true);
        raise exception using errcode='ZX001',message='Another uploader verified a file they did not upload';
      exception when insufficient_privilege then null; end;
      insert into pg_temp.project_pdf_verification_results values('wrong_uploader_denied','passed','An independently authorized upload employee cannot verify another employee reservation.');
    end if;

    select project.id into other_site from public.projects project where project.id<>site and project.archived_at is null
      and public.employee_can_access_project_row(indoor,public.effective_project_branch(project.branch,project.governorate,project.governorate_office),
        project.created_by,project.assigned_outdoor_sales_id,null) order by project.id limit 1;
    if other_site is null then insert into pg_temp.project_pdf_verification_results values('wrong_project_denied','skipped','No second accessible existing project for the selected Indoor Sales employee.');
    else
      begin
        perform public.get_project_pdf(other_site,document_id,indoor,false);
        raise exception using errcode='ZX001',message='A file was associated with another project';
      exception when no_data_found then null; end;
      insert into pg_temp.project_pdf_verification_results values('wrong_project_denied','passed','A real accessible second project cannot resolve the first project file.');
    end if;

    select project.id into denied_site from public.projects project where project.archived_at is null
      and not public.employee_can_access_project_row(indoor,public.effective_project_branch(project.branch,project.governorate,project.governorate_office),
        project.created_by,project.assigned_outdoor_sales_id,null) order by project.id limit 1;
    if denied_site is null then insert into pg_temp.project_pdf_verification_results values('cross_branch_denied','skipped','No existing project outside the selected Indoor Sales employee scope.');
    else
      begin
        perform public.list_project_pdfs(denied_site,indoor);
        raise exception using errcode='ZX001',message='An employee listed files outside their project branch';
      exception when insufficient_privilege then null; end;
      insert into pg_temp.project_pdf_verification_results values('cross_branch_denied','passed','An existing project outside the actual employee branch scope is denied.');
    end if;
  end if;

  select employee.id,project.id into engineer,engineer_site from public.profiles employee join public.projects project on project.project_engineer_id=employee.id
    where employee.role::text='Project Engineer' and employee.is_active and employee.status='Active' and project.archived_at is null
    order by employee.id,project.id limit 1;
  if engineer is null then insert into pg_temp.project_pdf_verification_results values('assigned_engineer_upload','skipped','No existing active Project Engineer currently has an active assigned project.');
  else
    execute 'set local role service_role';
    reserved:=public.reserve_project_pdf(engineer_site,engineer_document,engineer,'engineer-rollback-verification.pdf',128);
    finalized:=public.finalize_project_pdf(engineer_site,engineer_document,engineer,128);
    execute 'reset role';
    assert reserved->>'uploaded_by'=engineer::text and finalized->>'upload_status'='ready';
    insert into pg_temp.project_pdf_verification_results values('assigned_engineer_upload','passed','An actual assigned active engineer reserves and finalizes metadata through service_role.');
  end if;
  select employee.id,project.id into unassigned_engineer,unassigned_site from public.profiles employee cross join public.projects project
    where employee.role::text='Project Engineer' and employee.is_active and employee.status='Active' and project.archived_at is null
      and project.project_engineer_id is distinct from employee.id order by employee.id,project.id limit 1;
  if unassigned_engineer is null then insert into pg_temp.project_pdf_verification_results values('unassigned_engineer_denied','skipped','No existing active engineer and unassigned active project pair.');
  else
    begin
      perform public.list_project_pdfs(unassigned_site,unassigned_engineer);
      raise exception using errcode='ZX001',message='An unassigned engineer listed project files';
    exception when insufficient_privilege then null; end;
    insert into pg_temp.project_pdf_verification_results values('unassigned_engineer_denied','passed','An actual engineer cannot read an existing project assigned elsewhere.');
  end if;

  select id into archived_site from public.projects where archived_at is not null order by id limit 1;
  if archived_site is null or coalesce(indoor,engineer) is null then
    insert into pg_temp.project_pdf_verification_results values('archived_project_denied','skipped','No existing archived project and eligible active employee pair.');
  else
    begin
      perform public.list_project_pdfs(archived_site,coalesce(indoor,engineer));
      raise exception using errcode='ZX001',message='An archived project exposed files';
    exception when no_data_found then null; end;
    insert into pg_temp.project_pdf_verification_results values('archived_project_denied','passed','Existing archived project access is denied before any file lookup.');
  end if;
  select id into disallowed_actor from public.profiles where is_active and status='Active'
    and role::text not in ('Admin','Sales Director','Company Owner','CEO','Branch Manager','Indoor Sales','Sales Manager','Project Engineer') order by id limit 1;
  if disallowed_actor is null or coalesce(site,engineer_site) is null then
    insert into pg_temp.project_pdf_verification_results values('unsupported_role_denied','skipped','No existing active employee outside the file roles and active project pair.');
  else
    begin
      perform public.list_project_pdfs(coalesce(site,engineer_site),disallowed_actor);
      raise exception using errcode='ZX001',message='An unsupported employee role listed files';
    exception when insufficient_privilege then null; end;
    insert into pg_temp.project_pdf_verification_results values('unsupported_role_denied','passed','Existing unsupported employee role is denied by the service RPC.');
  end if;
  assert current_user=database_role,'A local role switch escaped its verification scope';
end;
$pdf_verification$;
select case_name,status,detail from pg_temp.project_pdf_verification_results order by case_name;
rollback;
