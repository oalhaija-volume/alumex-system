-- All fixture employees and contracts are synthetic and must be rolled back.
begin;
set local plpgsql.check_asserts=on;
select set_config('request.jwt.claim.role','service_role',true);

create function pg_temp.authorizer_expect_error(statement text,expected_code text,label text) returns void language plpgsql as $$
declare denied boolean:=false;
begin
  begin execute statement;
  exception when others then
    if sqlstate is distinct from expected_code then raise; end if;
    denied:=true;
  end;
  assert denied,label;
end;
$$;

create temporary table authorizer_profile_fingerprints(id uuid primary key,digest text) on commit drop;
insert into authorizer_profile_fingerprints
select id,md5(to_jsonb(employee)::text) from public.profiles employee
where id='1e7b4cac-e541-44c7-a9a5-6c6d7ddce113'::uuid;

do $fixtures$
declare administrator uuid:=md5('authorizer-fixture-admin')::uuid; employee uuid; person record;
  customer uuid:=md5('authorizer-fixture-client')::uuid; site uuid; project_key text;
begin
  insert into auth.users(id,email) values(administrator,'authorizer-fixture-admin@example.invalid');
  insert into public.profiles(id,email,full_name,username,role,is_active,status)
  values(administrator,'authorizer-fixture-admin@example.invalid','Synthetic Admin','authorizer.fixture.admin','Admin',true,'Active')
  on conflict(id) do update set role='Admin',is_active=true,status='Active';
  perform set_config('request.jwt.claim.sub',administrator::text,true);
  for person in select * from (values
    ('recorder','Finance Manager',true),('designated-admin','Admin',true),('other-admin','Admin',true),
    ('inactive-admin','Admin',false),('native-director','Sales Director',true),('native-cfo','CFO',true),
    ('native-owner','Company Owner',true)
  ) people(key,role,active) loop
    employee:=md5('authorizer-fixture-'||person.key)::uuid;
    insert into auth.users(id,email) values(employee,'authorizer-fixture-'||person.key||'@example.invalid');
    insert into public.profiles(id,email,full_name,username,role,branch,is_active,status)
    values(employee,'authorizer-fixture-'||person.key||'@example.invalid','Synthetic '||person.key,
      'authorizer.fixture.'||person.key,person.role::public.app_role,null,person.active,
      case when person.active then 'Active' else 'Inactive' end)
    on conflict(id) do update set full_name=excluded.full_name,username=excluded.username,role=excluded.role,
      branch=excluded.branch,is_active=excluded.is_active,status=excluded.status;
  end loop;
  insert into public.finance_exception_authorizers(profile_id,authorizer_role,assignment_note) values
    (md5('authorizer-fixture-designated-admin')::uuid,'Sales Director','Synthetic explicit designation'),
    (md5('authorizer-fixture-inactive-admin')::uuid,'Sales Director','Synthetic inactive designation');
  insert into authorizer_profile_fingerprints
  select id,md5(to_jsonb(profile)::text) from public.profiles profile where id in (
    administrator,md5('authorizer-fixture-recorder')::uuid,md5('authorizer-fixture-designated-admin')::uuid,
    md5('authorizer-fixture-other-admin')::uuid,md5('authorizer-fixture-inactive-admin')::uuid,
    md5('authorizer-fixture-native-director')::uuid,md5('authorizer-fixture-native-cfo')::uuid,
    md5('authorizer-fixture-native-owner')::uuid
  );
  insert into public.clients(id,client_name,created_by) values(customer,'Synthetic authorizer client',administrator);
  foreach project_key in array array['designated-admin','other-admin','inactive-admin','native-director','native-cfo','native-owner'] loop
    site:=md5('authorizer-fixture-project-'||project_key)::uuid;
    insert into public.projects(id,project_number,project_name,client_id,branch,created_by,owner_id,sales_status,structure_readiness)
    values(site,'TEST-AUTHORIZER-'||project_key,'Synthetic authorizer contract',customer,'Rasafa',administrator,administrator,'new_lead','ready');
    insert into public.sales_workflows(project_id,revision,stage,quotation,contract,evidence,signed_at)
    values(site,4,'signed','{"lines":[],"total":1000000,"currency":"IQD"}',
      jsonb_build_object('number','CT-AUTHORIZER-'||project_key,'branch','Rasafa',
        'quotation',jsonb_build_object('lines','[]'::jsonb,'total',1000000,'currency','IQD')),
      '{"method":"hard_copy","signer":"Synthetic signer","confirmed":true}',now());
    update public.projects set sales_status='contract_signed',status='Contract' where id=site;
  end loop;
end;
$fixtures$;

do $effective_titles$
begin
  if exists(select 1 from public.profiles where id='1e7b4cac-e541-44c7-a9a5-6c6d7ddce113'::uuid) then
    assert exists(select 1 from public.finance_exception_authorizers
      where profile_id='1e7b4cac-e541-44c7-a9a5-6c6d7ddce113'::uuid and authorizer_role='Sales Director'),
      'Haydar does not have the reviewed Sales Director designation';
    assert public.finance_exception_authorizer_role('1e7b4cac-e541-44c7-a9a5-6c6d7ddce113'::uuid)='Sales Director',
      'Haydar cannot authorize a Finance exception as Sales Director';
    assert exists(select 1 from public.profiles where id='1e7b4cac-e541-44c7-a9a5-6c6d7ddce113'::uuid
      and role::text='Admin' and is_active and status='Active'), 'The designation changed Haydar Admin access';
  end if;
  assert public.finance_exception_authorizer_role(md5('authorizer-fixture-designated-admin')::uuid)='Sales Director';
  assert public.finance_exception_authorizer_role(md5('authorizer-fixture-other-admin')::uuid) is null,
    'An unrelated Admin gained exception authorization';
  assert public.finance_exception_authorizer_role(md5('authorizer-fixture-inactive-admin')::uuid) is null,
    'An inactive designated employee can authorize an exception';
  assert public.finance_exception_authorizer_role(md5('authorizer-fixture-native-director')::uuid)='Sales Director';
  assert public.finance_exception_authorizer_role(md5('authorizer-fixture-native-cfo')::uuid)='CFO';
  assert public.finance_exception_authorizer_role(md5('authorizer-fixture-native-owner')::uuid)='Company Owner';
  assert public.finance_exception_authorizer_role(md5('authorizer-fixture-recorder')::uuid) is null;
  assert public.finance_exception_authorizer_role(md5('authorizer-fixture-missing')::uuid) is null;
  assert public.finance_exception_authorizers_ready() and public.finance_payment_exceptions_ready(),
    'The designation or exception safeguards are not ready';
end;
$effective_titles$;

do $released_contracts$
declare item record; employee uuid; site uuid; released jsonb;
  recorder uuid:=md5('authorizer-fixture-recorder')::uuid;
begin
  for item in select * from (values
    ('designated-admin','Sales Director'),('native-director','Sales Director'),('native-cfo','CFO'),('native-owner','Company Owner')
  ) approvals(key,role) loop
    employee:=md5('authorizer-fixture-'||item.key)::uuid;
    site:=md5('authorizer-fixture-project-'||item.key)::uuid;
    released:=public.release_finance_payment_exception(site,4,employee,recorder,'Synthetic authorization note');
    assert (released->>'authorized_by')::uuid=employee and released->>'authorized_by_role'=item.role,
      'The effective Finance authorization title was not frozen';
    assert released->>'authorized_by_name'='Synthetic '||item.key;
    assert not (released ? 'amount') and not exists(select 1 from public.finance_first_payments where project_id=site),
      'A designated authorizer invented a received-payment receipt';
    assert exists(select 1 from public.sales_workflows where project_id=site and stage='operations' and revision=5);
    assert exists(select 1 from public.audit_events where entity_id=site and actor_id=recorder
      and action='finance_first_payment_exception_recorded' and new_value->>'authorized_by_role'=item.role
      and new_value->>'payment_received'='false'), 'The exception audit lost the effective authorization title';
  end loop;
  for item in select * from (values ('other-admin'),('inactive-admin')) denied(key) loop
    employee:=md5('authorizer-fixture-'||item.key)::uuid;
    site:=md5('authorizer-fixture-project-'||item.key)::uuid;
    perform pg_temp.authorizer_expect_error(format('select public.release_finance_payment_exception(%L,4,%L,%L)',site,employee,recorder),
      '22023','An unrelated or inactive Admin authorized an exception');
    assert not exists(select 1 from public.finance_first_payment_exceptions where project_id=site);
    assert exists(select 1 from public.sales_workflows where project_id=site and stage='signed' and revision=4);
  end loop;
  assert not exists(select 1 from authorizer_profile_fingerprints expected
    left join public.profiles profile on profile.id=expected.id where profile.id is null or md5(to_jsonb(profile)::text)<>expected.digest),
    'A designation or exception release changed an employee profile';
end;
$released_contracts$;

-- Direct designation changes remain unavailable even to the service role.
set local role service_role;
do $service_permissions$
begin
  assert has_table_privilege('service_role','public.finance_exception_authorizers','SELECT');
  assert not has_table_privilege('service_role','public.finance_exception_authorizers','INSERT,UPDATE,DELETE,TRUNCATE');
  assert public.finance_exception_authorizer_role(md5('authorizer-fixture-designated-admin')::uuid)='Sales Director';
  perform pg_temp.authorizer_expect_error(
    'update public.finance_exception_authorizers set authorizer_role=''CFO'' where profile_id=md5(''authorizer-fixture-designated-admin'')::uuid',
    '42501','The service role changed an authorization designation directly');
end;
$service_permissions$;
reset role;

set local role authenticated;
do $client_permissions$
begin
  assert not has_table_privilege('authenticated','public.finance_exception_authorizers','SELECT,INSERT,UPDATE,DELETE,TRUNCATE');
  assert not has_function_privilege('authenticated','public.finance_exception_authorizer_role(uuid)','EXECUTE');
  assert not has_function_privilege('anon','public.finance_exception_authorizer_role(uuid)','EXECUTE');
  assert not has_function_privilege('authenticated','public.finance_exception_authorizers_ready()','EXECUTE');
  assert not has_function_privilege('anon','public.finance_exception_authorizers_ready()','EXECUTE');
  perform pg_temp.authorizer_expect_error('select * from public.finance_exception_authorizers','42501',
    'A client read private authorizer designations directly');
end;
$client_permissions$;
reset role;
rollback;
