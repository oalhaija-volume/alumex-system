begin;

-- Reuse project document metadata and the existing private attachment bucket.
-- Existing files and rows are retained; this feature never deletes objects.
do $pdf_storage$
begin
  if not exists(select 1 from storage.buckets where id='project-attachments' and not public
    and file_size_limit=26214400 and (allowed_mime_types is null or 'application/pdf'=any(allowed_mime_types))) then
    raise exception 'The existing private project attachment bucket must support 25 MiB PDFs.';
  end if;
end;
$pdf_storage$;

alter table public.documents add column if not exists upload_status text not null default 'ready';
do $pdf_status$
begin
  if not exists(select 1 from pg_constraint where conrelid='public.documents'::regclass and conname='documents_upload_status_check') then
    alter table public.documents add constraint documents_upload_status_check check(upload_status in ('uploading','ready','failed'));
  end if;
end;
$pdf_status$;

-- Legacy document/storage policies include broad management roles. Managed
-- PDFs use server authorization on every request, including assigned engineers.
-- The restrictions apply only to this new path namespace, never older files.
do $pdf_policies$
begin
  if not exists(select 1 from pg_policies where schemaname='public' and tablename='documents' and policyname='project_pdf_service_only') then
    create policy project_pdf_service_only on public.documents as restrictive for all to anon,authenticated
      using(not(storage_bucket='project-attachments' and split_part(storage_path,'/',2)='project-pdfs'))
      with check(not(storage_bucket='project-attachments' and split_part(storage_path,'/',2)='project-pdfs'));
  end if;
  if not exists(select 1 from pg_policies where schemaname='storage' and tablename='objects' and policyname='project_pdf_service_only') then
    create policy project_pdf_service_only on storage.objects as restrictive for all to anon,authenticated
      using(not(bucket_id='project-attachments' and split_part(name,'/',2)='project-pdfs'))
      with check(not(bucket_id='project-attachments' and split_part(name,'/',2)='project-pdfs'));
  end if;
end;
$pdf_policies$;

-- Do not replace an unrelated installed routine with a colliding name.
do $pdf_routine_baseline$
declare routine record; installed text;
begin
  for routine in select * from (values
    ('public.require_project_pdf_access(uuid,uuid,boolean)','6206bcaa85e08a6b1b9709cb8952595d'),
    ('public.list_project_pdfs(uuid,uuid)','8c771bd4b7cd09af4868eb56931a77e7'),
    ('public.reserve_project_pdf(uuid,uuid,uuid,text,bigint)','e57497a717f3c74317805dd07d8fa501'),
    ('public.get_project_pdf(uuid,uuid,uuid,boolean)','bbf1d62bd00ea59c5389edf59fc82b76'),
    ('public.finalize_project_pdf(uuid,uuid,uuid,bigint)','901ae444098e39032002939fdfae0597'),
    ('public.fail_project_pdf(uuid,uuid,uuid)','0ef8c20be4aecd1da1c5f00e5330f9f3')
  ) expected(signature,body_md5) loop
    select prosrc into installed from pg_proc where oid=to_regprocedure(routine.signature);
    if installed is not null and md5(installed)<>routine.body_md5 then
      raise exception 'Unexpected existing project PDF routine: %',routine.signature;
    end if;
  end loop;
end;
$pdf_routine_baseline$;

create or replace function public.require_project_pdf_access(p_project uuid,p_actor uuid,p_write boolean)
returns public.projects language plpgsql security definer set search_path=public as $$
declare actor public.profiles; project public.projects;
begin
  if coalesce(auth.role(),'')<>'service_role' then raise exception using errcode='42501',message='Use the project files service.'; end if;
  select * into actor from public.profiles where id=p_actor for share;
  if not found or actor.is_active is not true or actor.status is distinct from 'Active'
    or actor.role::text not in ('Admin','Sales Director','Company Owner','CEO','Branch Manager','Indoor Sales','Sales Manager','Project Engineer')
    or (p_write and actor.role::text not in ('Admin','Indoor Sales','Sales Manager','Project Engineer')) then
    raise exception using errcode='42501',message='Project file access is not allowed.';
  end if;
  -- The lock holds assignment and archive state throughout finalization.
  select * into project from public.projects where id=p_project for share;
  if not found or project.archived_at is not null then raise exception using errcode='P0002',message='Project not found.'; end if;
  if actor.role::text='Project Engineer' then
    if project.project_engineer_id is distinct from p_actor then raise exception using errcode='42501',message='This project is not assigned to this engineer.'; end if;
  elsif not public.employee_can_access_project_row(p_actor,
    public.effective_project_branch(project.branch,project.governorate,project.governorate_office),project.created_by,project.assigned_outdoor_sales_id,null) then
    raise exception using errcode='42501',message='Project file access is not allowed.';
  end if;
  perform public.set_audit_actor(p_actor);
  return project;
end;
$$;

create or replace function public.list_project_pdfs(p_project uuid,p_actor uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare files jsonb; can_upload boolean;
begin
  perform public.require_project_pdf_access(p_project,p_actor,false);
  select role::text in ('Admin','Indoor Sales','Sales Manager','Project Engineer') into can_upload from public.profiles where id=p_actor;
  select coalesce(jsonb_agg(jsonb_build_object('id',d.id,'name',d.file_name,'bytes',d.file_size_bytes,
    'mime','application/pdf','createdAt',d.created_at,'uploadedBy',d.uploaded_by,
    'uploadedByName',coalesce(employee.full_name,employee.username)) order by d.created_at desc,d.id),'[]'::jsonb) into files
    from public.documents d left join public.profiles employee on employee.id=d.uploaded_by
    where d.owner_type='project' and d.project_id=p_project and d.archived_at is null and d.upload_status='ready'
      and d.file_type='application/pdf' and d.storage_bucket='project-attachments'
      and d.storage_path=p_project::text||'/project-pdfs/'||d.id::text||'.pdf';
  return jsonb_build_object('files',files,'canUpload',can_upload);
end;
$$;

create or replace function public.reserve_project_pdf(p_project uuid,p_document uuid,p_actor uuid,p_name text,p_bytes bigint)
returns jsonb language plpgsql security definer set search_path=public as $$
declare document public.documents;
begin
  perform public.require_project_pdf_access(p_project,p_actor,true);
  if p_document is null or p_bytes is null or p_bytes not between 1 and 26214400 or p_name is null
    or length(p_name) not between 5 and 300 or p_name !~* '[.]pdf$' or p_name ~ '[/\\[:cntrl:]]' then
    raise exception using errcode='22023',message='Choose a valid PDF file up to 25 MiB.';
  end if;
  insert into public.documents(id,owner_type,project_id,file_name,file_type,storage_bucket,storage_path,file_size_bytes,uploaded_by,attachment_category,upload_status)
    values(p_document,'project',p_project,p_name,'application/pdf','project-attachments',
      p_project::text||'/project-pdfs/'||p_document::text||'.pdf',p_bytes,p_actor,'general','uploading') returning * into document;
  return to_jsonb(document)||jsonb_build_object('uploaded_by_name',(select coalesce(full_name,username) from public.profiles where id=document.uploaded_by));
end;
$$;

create or replace function public.get_project_pdf(p_project uuid,p_document uuid,p_actor uuid,p_write boolean)
returns jsonb language plpgsql security definer set search_path=public as $$
declare document public.documents; actor_role text;
begin
  perform public.require_project_pdf_access(p_project,p_actor,p_write);
  select * into document from public.documents where id=p_document and project_id=p_project and owner_type='project'
    and archived_at is null and storage_bucket='project-attachments' and file_type='application/pdf'
    and storage_path=p_project::text||'/project-pdfs/'||p_document::text||'.pdf' for share;
  if not found or (not p_write and document.upload_status<>'ready') then raise exception using errcode='P0002',message='Project file not found.'; end if;
  select role::text into actor_role from public.profiles where id=p_actor;
  if p_write and document.uploaded_by is distinct from p_actor and actor_role<>'Admin' then
    raise exception using errcode='42501',message='Only the uploader may verify this file.';
  end if;
  return to_jsonb(document)||jsonb_build_object('uploaded_by_name',(select coalesce(full_name,username) from public.profiles where id=document.uploaded_by));
end;
$$;

create or replace function public.finalize_project_pdf(p_project uuid,p_document uuid,p_actor uuid,p_bytes bigint)
returns jsonb language plpgsql security definer set search_path=public as $$
declare document public.documents;
begin
  perform public.require_project_pdf_access(p_project,p_actor,true);
  select * into document from public.documents where id=p_document and project_id=p_project and owner_type='project'
    and archived_at is null and storage_bucket='project-attachments' and file_type='application/pdf'
    and storage_path=p_project::text||'/project-pdfs/'||p_document::text||'.pdf' for update;
  if not found then raise exception using errcode='P0002',message='Project file not found.'; end if;
  if document.uploaded_by is distinct from p_actor and (select role::text from public.profiles where id=p_actor)<>'Admin' then
    raise exception using errcode='42501',message='Only the uploader may verify this file.';
  end if;
  if p_bytes is null or p_bytes<>document.file_size_bytes or p_bytes not between 1 and 26214400 then
    raise exception using errcode='22023',message='The uploaded PDF size does not match its reservation.';
  end if;
  if document.upload_status='ready' then return to_jsonb(document)||jsonb_build_object('uploaded_by_name',(select coalesce(full_name,username) from public.profiles where id=document.uploaded_by)); end if;
  if document.upload_status<>'uploading' then raise exception using errcode='40001',message='This upload could not be verified.'; end if;
  update public.documents set upload_status='ready' where id=p_document returning * into document;
  return to_jsonb(document)||jsonb_build_object('uploaded_by_name',(select coalesce(full_name,username) from public.profiles where id=document.uploaded_by));
end;
$$;

create or replace function public.fail_project_pdf(p_project uuid,p_document uuid,p_actor uuid)
returns void language plpgsql security definer set search_path=public as $$
begin
  perform public.require_project_pdf_access(p_project,p_actor,true);
  update public.documents set upload_status='failed' where id=p_document and project_id=p_project and owner_type='project'
    and archived_at is null and upload_status='uploading' and storage_bucket='project-attachments'
    and storage_path=p_project::text||'/project-pdfs/'||p_document::text||'.pdf'
    and (uploaded_by=p_actor or (select role::text from public.profiles where id=p_actor)='Admin');
end;
$$;

revoke all on function public.require_project_pdf_access(uuid,uuid,boolean), public.list_project_pdfs(uuid,uuid),
  public.reserve_project_pdf(uuid,uuid,uuid,text,bigint), public.get_project_pdf(uuid,uuid,uuid,boolean),
  public.finalize_project_pdf(uuid,uuid,uuid,bigint), public.fail_project_pdf(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.require_project_pdf_access(uuid,uuid,boolean), public.list_project_pdfs(uuid,uuid),
  public.reserve_project_pdf(uuid,uuid,uuid,text,bigint), public.get_project_pdf(uuid,uuid,uuid,boolean),
  public.finalize_project_pdf(uuid,uuid,uuid,bigint), public.fail_project_pdf(uuid,uuid,uuid) to service_role;

notify pgrst, 'reload schema';
commit;
