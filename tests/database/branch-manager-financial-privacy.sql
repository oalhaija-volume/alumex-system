-- Run only on a disposable database with the repository migrations installed.
-- All fixtures, deliberately broad legacy policies, and grants roll back.
begin;
set local plpgsql.check_asserts=on;
select set_config('request.jwt.claim.role','service_role',true);

do $fixtures$
declare
  administrator uuid:=md5('bm-financial-admin')::uuid;
  employee uuid; office text; customer uuid; site uuid; quote uuid; version uuid; agreement uuid;
  relation text;
begin
  insert into auth.users(id,email) values(administrator,'bm-financial-admin@example.invalid');
  insert into public.profiles(id,email,full_name,username,role,is_active,status)
    values(administrator,'bm-financial-admin@example.invalid','Financial privacy fixture','bm.financial.admin','Admin',true,'Active')
    on conflict(id) do update set role='Admin',is_active=true,status='Active';
  perform set_config('request.jwt.claim.sub',administrator::text,true);
  foreach office in array array['Karkh','Najaf','Unassigned'] loop
    employee:=md5('bm-financial-manager-'||office)::uuid;
    insert into auth.users(id,email) values(employee,'bm-financial-'||lower(office)||'@example.invalid');
    insert into public.profiles(id,email,full_name,username,role,branch,is_active,status)
      values(employee,'bm-financial-'||lower(office)||'@example.invalid','Financial privacy manager',
        'bm.financial.'||lower(office),'Branch Manager',nullif(office,'Unassigned'),true,'Active')
      on conflict(id) do update set role='Branch Manager',branch=excluded.branch,is_active=true,status='Active';
  end loop;

  insert into public.product_price_settings(id,product_name,category,unit,unit_price,created_by)
    values(md5('bm-financial-catalog')::uuid,'Branch manager financial fixture','opening_product','sqm',810000,administrator);
  insert into storage.buckets(id,name,public)
    values('bm-financial-fixture','bm-financial-fixture',false);

  foreach office in array array['Karkh','Najaf'] loop
    customer:=md5('bm-financial-client-'||office)::uuid;
    site:=md5('bm-financial-project-'||office)::uuid;
    quote:=md5('bm-financial-quotation-'||office)::uuid;
    version:=md5('bm-financial-version-'||office)::uuid;
    agreement:=md5('bm-financial-contract-'||office)::uuid;
    insert into public.clients(id,client_name,created_by) values(customer,'Financial fixture '||office,administrator);
    insert into public.projects(id,project_number,project_name,client_id,branch,created_by,owner_id,sales_status,structure_readiness,estimated_value)
      values(site,'TEST-BM-FINANCIAL-'||office,'Financial fixture '||office,customer,office,administrator,administrator,'new_lead','ready',9200000);
    insert into public.quotations(id,quotation_number,project_id,client_id,grand_total,created_by)
      values(quote,'TEST-BM-Q-'||office,site,customer,8100000,administrator);
    insert into public.quotation_items(id,quotation_id,opening_code,width,height,unit_price)
      values(md5('bm-financial-item-'||office)::uuid,quote,'W-01',100,100,810000);
    insert into public.quotation_versions(id,quotation_id,version_number,status,grand_total,approved_at,approved_by,created_by)
      values(version,quote,1,'approved',8100000,now(),administrator,administrator);
    insert into public.quotation_version_items(id,quotation_version_id,opening_code,width,height,unit_price,net_total)
      values(md5('bm-financial-version-item-'||office)::uuid,version,'W-01',100,100,810000,8100000);
    insert into public.contracts(id,contract_number,project_id,client_id,quotation_id,quotation_version_id,contract_value,created_by)
      values(agreement,'TEST-BM-C-'||office,site,customer,quote,version,8100000,administrator);
    insert into public.operations_handoffs(id,project_id,contract_id,quotation_version_id,package_snapshot,created_by)
      values(md5('bm-financial-handoff-'||office)::uuid,site,agreement,version,'{"contract_value":8100000}',administrator);

    -- A commercial file in an arbitrary bucket remains private even if another
    -- ordinary document points at the same storage path.
    insert into public.documents(id,owner_type,contract_id,file_name,storage_bucket,storage_path,uploaded_by)
      values(md5('bm-financial-document-'||office)::uuid,'contract',agreement,
        'contract.pdf','bm-financial-fixture',site::text||'/contract.pdf',administrator);
    insert into public.documents(id,owner_type,project_id,file_name,storage_bucket,storage_path,uploaded_by)
      values(md5('bm-financial-shared-document-'||office)::uuid,'project',site,
        'duplicate.pdf','bm-financial-fixture',site::text||'/contract.pdf',administrator);
    insert into public.documents(id,owner_type,project_id,attachment_category,file_name,storage_bucket,storage_path,uploaded_by)
      values(md5('bm-financial-photo-'||office)::uuid,'project',site,'site_photo',
        'site.jpg','project-attachments',site::text||'/site.jpg',administrator);
    insert into storage.objects(bucket_id,name) values
      ('bm-financial-fixture',site::text||'/contract.pdf'),
      ('project-attachments',site::text||'/site.jpg'),
      ('signed-contracts-private',site::text||'/signed.pdf'),
      ('costing-quotations',site::text||'/supplier.pdf');
  end loop;

  -- Make the regression independent of older permissive policy/GRANT names.
  -- The new restrictive policies must still win after these broad permissions.
  foreach relation in array array[
    'product_price_settings','project_price_settings','quotations','quotation_items',
    'quotation_versions','quotation_version_items','contracts','operations_handoffs',
    'project_costings','project_finance','sales_workflows','quotation_revisions','contract_document_revisions','projects'
  ] loop
    if to_regclass(format('public.%I',relation)) is null then continue; end if;
    assert exists(select 1 from pg_class c where c.oid=to_regclass(format('public.%I',relation)) and c.relrowsecurity),
      format('Financial table RLS is disabled: %s',relation);
    assert exists(select 1 from pg_policies p where p.schemaname='public' and p.tablename=relation
      and p.policyname='branch_manager_financial_privacy' and p.permissive='RESTRICTIVE' and p.cmd='SELECT'),
      format('Missing restrictive financial read policy: %s',relation);
    execute format('grant select on public.%I to authenticated',relation);
    execute format('create policy bm_financial_fixture_legacy_read on public.%I for select to authenticated using(true)',relation);
  end loop;
  create policy bm_financial_fixture_legacy_read on public.documents for select to authenticated using(true);
  create policy bm_financial_fixture_legacy_read on storage.objects for select to authenticated using(true);
  grant select on storage.objects to authenticated;
end;
$fixtures$;

set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
do $managers$
declare office text; relation text; visible integer; site uuid;
begin
  foreach office in array array['Karkh','Najaf','Unassigned'] loop
    perform set_config('request.jwt.claim.sub',md5('bm-financial-manager-'||office)::uuid::text,true);
    foreach relation in array array[
      'product_price_settings','project_price_settings','quotations','quotation_items',
      'quotation_versions','quotation_version_items','contracts','operations_handoffs',
      'project_costings','project_finance','sales_workflows','quotation_revisions','contract_document_revisions','projects'
    ] loop
      if to_regclass(format('public.%I',relation)) is null then continue; end if;
      execute format('select count(*) from public.%I',relation) into visible;
      assert visible=0,format('Branch Manager %s read financial rows from %s',office,relation);
    end loop;
    assert not exists(select 1 from public.documents where id in (
      md5('bm-financial-document-Karkh')::uuid,md5('bm-financial-document-Najaf')::uuid)),
      'Commercial document metadata was exposed';
    assert not exists(select 1 from storage.objects where bucket_id='bm-financial-fixture'),
      'A shared ordinary document reference exposed a commercial file';
    assert not exists(select 1 from storage.objects where bucket_id in ('signed-contracts-private','costing-quotations')),
      'Branch Manager read a financial storage bucket';
    assert not public.branch_manager_can_read_storage('signed-contracts-private','unknown.pdf');
    assert not public.branch_manager_can_read_storage('costing-quotations','unknown.pdf');

    if office<>'Unassigned' then
      site:=md5('bm-financial-project-'||office)::uuid;
      assert not exists(select 1 from public.projects where id=site),
        'Direct project reads exposed embedded estimated_value';
      assert exists(select 1 from public.documents where id=md5('bm-financial-photo-'||office)::uuid),
        'An ordinary site photo was hidden';
      assert exists(select 1 from storage.objects where bucket_id='project-attachments' and name=site::text||'/site.jpg'),
        'An ordinary site photo file was hidden';
    else
      assert not exists(select 1 from public.projects where project_number like 'TEST-BM-FINANCIAL-%'),
        'An unassigned manager gained project access';
    end if;
  end loop;
end;
$managers$;

do $administrator$
declare relation text; visible integer;
begin
  perform set_config('request.jwt.claim.sub',md5('bm-financial-admin')::uuid::text,true);
  foreach relation in array array['quotations','quotation_items','quotation_versions','quotation_version_items','contracts','operations_handoffs'] loop
    execute format('select count(*) from public.%I where id in ($1,$2)',relation)
      into visible using
        md5('bm-financial-'||case relation when 'quotations' then 'quotation' when 'quotation_items' then 'item'
          when 'quotation_versions' then 'version' when 'quotation_version_items' then 'version-item'
          when 'contracts' then 'contract' else 'handoff' end||'-Karkh')::uuid,
        md5('bm-financial-'||case relation when 'quotations' then 'quotation' when 'quotation_items' then 'item'
          when 'quotation_versions' then 'version' when 'quotation_version_items' then 'version-item'
          when 'contracts' then 'contract' else 'handoff' end||'-Najaf')::uuid;
    assert visible=2,format('Admin lost existing financial reads: %s',relation);
  end loop;
  assert (select count(*)=2 from storage.objects where bucket_id='bm-financial-fixture'),
    'Admin lost commercial file access';
  assert public.branch_manager_can_read_storage('costing-quotations','unknown.pdf'),
    'The new storage restriction changed another role';
  assert (select contract_value=8100000 from public.contracts where id=md5('bm-financial-contract-Karkh')::uuid),
    'Privacy rules changed stored contract values';
  assert (select count(*)=2 from public.projects where project_number like 'TEST-BM-FINANCIAL-%'
    and sales_status='contract_generated' and estimated_value=9200000),
    'Privacy rules changed project progress/status or embedded financial values';
end;
$administrator$;
reset role;
rollback;
