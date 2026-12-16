-- Synthetic Finance regression data only; always roll back the fixture.
begin;
set local plpgsql.check_asserts=on;
select set_config('request.jwt.claim.role','service_role',true);

create function pg_temp.direct_finance_expect_error(statement text,expected_code text,label text) returns void language plpgsql as $$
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

do $fixtures$
declare administrator uuid:=md5('direct-finance-admin')::uuid; employee uuid; person record;
  customer uuid:=md5('direct-finance-client')::uuid; site uuid; project_key text; seed_contract jsonb;
begin
  insert into auth.users(id,email) values(administrator,'direct-finance-admin@example.invalid');
  insert into public.profiles(id,email,full_name,username,role,is_active,status)
  values(administrator,'direct-finance-admin@example.invalid','Synthetic Admin','direct.finance.admin','Admin',true,'Active')
  on conflict(id) do update set role='Admin',is_active=true,status='Active';
  perform set_config('request.jwt.claim.sub',administrator::text,true);
  for person in select * from (values
    ('recorder','Accountant','Rasafa'),('director','Admin',null),('sales','Indoor Sales','Rasafa')
  ) people(key,role,branch) loop
    employee:=md5('direct-finance-'||person.key)::uuid;
    insert into auth.users(id,email) values(employee,'direct-finance-'||person.key||'@example.invalid');
    insert into public.profiles(id,email,full_name,username,role,branch,is_active,status)
    values(employee,'direct-finance-'||person.key||'@example.invalid','Synthetic '||person.key,
      'direct.finance.'||person.key,person.role::public.app_role,person.branch,true,'Active')
    on conflict(id) do update set full_name=excluded.full_name,username=excluded.username,role=excluded.role,
      branch=excluded.branch,is_active=true,status='Active';
  end loop;
  insert into public.finance_exception_authorizers(profile_id,authorizer_role,assignment_note)
  values(md5('direct-finance-director')::uuid,'Sales Director','Synthetic direct-recording authorizer');
  insert into public.clients(id,client_name,created_by) values(customer,'Synthetic direct Finance client',administrator);
  foreach project_key in array array['normal-75','normal-full','zero','null','partial-75','exception-full','invalid','cross-branch','stale','invalid-authorizer','pending','unpaid','amendment'] loop
    site:=md5('direct-finance-project-'||project_key)::uuid;
    insert into public.projects(id,project_number,project_name,client_id,branch,created_by,owner_id,sales_status,structure_readiness)
    values(site,'TEST-DIRECT-FINANCE-'||project_key,'Synthetic direct Finance contract',customer,
      case when project_key='cross-branch' then 'Karkh' else 'Rasafa' end,administrator,administrator,'new_lead','ready');
    seed_contract:=jsonb_build_object('number','CT-DIRECT-FINANCE-'||project_key,
        'branch',case when project_key='cross-branch' then 'Karkh' else 'Rasafa' end,
        'quotation',jsonb_build_object('lines','[]'::jsonb,'total',1000000,'currency','IQD'));
    if project_key='amendment' then
      seed_contract:=seed_contract||jsonb_build_object('template','residential','createdAt','2026-12-01T08:00:00Z',
        'createdBy',administrator,'quotation',jsonb_build_object('lines','[]'::jsonb,'total',1000000,'currency','IQD','version',1,
          'createdAt','2026-12-01T08:00:00Z','preparedBy',administrator,'additionalItems',
          jsonb_build_array(jsonb_build_object('id','base-product','name','Synthetic base product','rate',1000000,'quantity',1,'unit','item','total',1000000))),
        'project',jsonb_build_object('name','Synthetic project'),'client',jsonb_build_object('name','Synthetic client'),'terms','[]'::jsonb);
    end if;
    insert into public.sales_workflows(project_id,revision,stage,quotation,contract,evidence,signed_at)
    values(site,4,'signed',seed_contract->'quotation',seed_contract,
      '{"method":"digital","signer":"Synthetic signer","signature":"synthetic"}',now());
    update public.projects set sales_status='contract_signed',status='Contract' where id=site;
  end loop;
  assert public.finance_direct_exceptions_ready() and public.finance_exception_approvals_ready(),
    'Direct Finance recording and legacy approval safeguards must both remain ready';
end;
$fixtures$;

do $payments$
declare item record; site uuid; saved jsonb; recorder uuid:=md5('direct-finance-recorder')::uuid;
begin
  for item in select * from (values ('normal-75',750000.50::numeric),('normal-full',1000000::numeric)) amounts(key,amount) loop
    site:=md5('direct-finance-project-'||item.key)::uuid;
    saved:=public.confirm_finance_first_payment(site,4,item.amount,recorder);
    assert (saved->>'amount')::numeric=item.amount,'A payment above 50% was rejected or changed';
    assert exists(select 1 from public.finance_project_payments where project_id=site and first_payment and amount=item.amount),
      'The first payment above 50% was missing from the immutable ledger';
    assert exists(select 1 from public.sales_workflows where project_id=site and stage='operations' and revision=5);
  end loop;
end;
$payments$;

do $exceptions$
declare item record; site uuid; saved jsonb; original_contract jsonb;
  recorder uuid:=md5('direct-finance-recorder')::uuid; director uuid:=md5('direct-finance-director')::uuid;
begin
  for item in select * from (values ('zero',0::numeric),('null',null::numeric),('partial-75',750000.50::numeric),('exception-full',1000000::numeric)) amounts(key,amount) loop
    site:=md5('direct-finance-project-'||item.key)::uuid;
    select contract into original_contract from public.sales_workflows where project_id=site;
    saved:=public.record_finance_payment_exception(site,4,director,recorder,'  Authorized before recording  ',item.amount);
    assert (saved->>'authorized_by')::uuid=director and saved->>'authorized_by_role'='Sales Director';
    assert saved->>'note'='Authorized before recording' and (saved->>'source_workflow_revision')::integer=4;
    assert exists(select 1 from public.sales_workflows where project_id=site and stage='operations' and revision=5
      and accepted_by=recorder and contract=original_contract),'A recorded exception failed to release Operations atomically';
    assert exists(select 1 from public.projects where id=site and status::text='Production' and responsible_department='operations');
    assert not exists(select 1 from public.finance_payment_exception_requests where project_id=site),
      'Direct recording unexpectedly created a pending approval request';
    if coalesce(item.amount,0)=0 then
      assert saved->'receipt'='null'::jsonb;
      assert not exists(select 1 from public.finance_first_payments where project_id=site)
        and not exists(select 1 from public.finance_project_payments where project_id=site),'A deferred payment invented money received';
    else
      assert (saved#>>'{receipt,amount}')::numeric=item.amount and saved#>>'{receipt,currency}'='IQD';
      assert exists(select 1 from public.finance_project_payments where project_id=site and first_payment and amount=item.amount);
    end if;
    assert exists(select 1 from public.audit_events where entity_id=site and actor_id=recorder
      and action='finance_first_payment_exception_recorded' and (new_value->>'amount')::numeric=coalesce(item.amount,0)
      and (new_value->>'payment_received')::boolean=(coalesce(item.amount,0)>0)),
      'The exception audit misrepresented money received';
    perform pg_temp.direct_finance_expect_error(format('select public.record_finance_payment_exception(%L,5,%L,%L,null,0)',site,director,recorder),'40001','A retry duplicated the immutable release');
    perform pg_temp.direct_finance_expect_error(format('update public.finance_first_payment_exceptions set note=''Changed'' where project_id=%L',site),'42501','The release authorization was mutable');
  end loop;
end;
$exceptions$;

do $subsequent_payments$
declare site uuid:=md5('direct-finance-project-zero')::uuid; saved jsonb;
  recorder uuid:=md5('direct-finance-recorder')::uuid; payment_id uuid:=gen_random_uuid();
begin
  saved:=public.record_finance_project_payment(site,5,750000.50,recorder,payment_id,'Payment received after exception');
  assert (saved->>'amount')::numeric=750000.50 and not (saved->>'first_payment')::boolean,
    'A later payment above 50% was rejected or rewritten as the original first receipt';
  assert saved=public.record_finance_project_payment(site,5,750000.50,recorder,payment_id,'Payment received after exception'),
    'A retry changed a later receipt';
  assert (select count(*) from public.finance_project_payments where project_id=site)=1;
  assert (select 1000000-sum(amount) from public.finance_project_payments where project_id=site)=249999.50,
    'The actual later payment did not reduce the remaining balance';
  perform pg_temp.direct_finance_expect_error(format('select public.record_finance_project_payment(%L,5,250000,%L,%L)',site,recorder,gen_random_uuid()),'22023','A later payment exceeded the remaining balance');
  perform public.record_finance_project_payment(site,5,249999.50,recorder,gen_random_uuid(),'Remaining balance received');
  assert (select sum(amount) from public.finance_project_payments where project_id=site)=1000000;
  assert not exists(select 1 from public.finance_first_payments where project_id=site),
    'Later payments rewrote a historical deferred-first-payment exception';
end;
$subsequent_payments$;

do $signed_amendment$
declare site uuid:=md5('direct-finance-project-amendment')::uuid; saved jsonb; original jsonb; revised jsonb;
  recorder uuid:=md5('direct-finance-recorder')::uuid; director uuid:=md5('direct-finance-director')::uuid;
  created_time text:=to_char(now() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  select contract into original from public.sales_workflows where project_id=site;
  revised:=original||jsonb_build_object('number','CT-DIRECT-FINANCE-amendment-R1','createdAt',created_time,'createdBy',director,
    'quotation',(original->'quotation')||jsonb_build_object('total',1500000,'version',2,'createdAt',created_time,'preparedBy',director,
      'additionalItems',(original#>'{quotation,additionalItems}')||jsonb_build_array(
        jsonb_build_object('id','extra-product','name','Synthetic extra product','rate',500000,'quantity',1,'unit','item','total',500000))));
  insert into public.contract_document_revisions(project_id,document_revision,source_workflow_revision,source_contract,contract,format_version,
    source_signed_at,created_by,revision_reason,status,revision,approved_at,approved_by,signed_at,evidence)
  values(site,1,4,original,revised,'billable-opening-schedule-v1',now(),director,'scope_addition','signed',3,now(),director,now(),
    '{"method":"digital","signer":"Synthetic signer"}');
  saved:=public.record_finance_payment_exception(site,4,director,recorder,'Latest signed addition included',1200000);
  assert (saved#>>'{receipt,amount}')::numeric=1200000 and saved->>'contract_number'='CT-DIRECT-FINANCE-amendment',
    'Direct Finance recording ignored the latest signed amendment or changed the original contract identity';
  assert exists(select 1 from public.sales_workflows where project_id=site and contract=original and stage='operations'),
    'Recording an amendment payment rewrote the signed original contract';
  assert (select 1500000-sum(amount) from public.finance_project_payments where project_id=site)=300000;
end;
$signed_amendment$;

do $validation$
declare site uuid:=md5('direct-finance-project-invalid')::uuid; invalid text;
  recorder uuid:=md5('direct-finance-recorder')::uuid; director uuid:=md5('direct-finance-director')::uuid;
begin
  foreach invalid in array array['-1','1000000.01','0.001','NaN','Infinity','-Infinity'] loop
    perform pg_temp.direct_finance_expect_error(format('select public.record_finance_payment_exception(%L,4,%L,%L,null,%L::numeric)',site,director,recorder,invalid),'22023','An invalid exception amount was accepted');
  end loop;
  perform pg_temp.direct_finance_expect_error(format('select public.record_finance_payment_exception(%L,4,%L,%L,null,0)',md5('direct-finance-project-cross-branch')::uuid,director,recorder),'42501','An Accountant released another branch');
  perform pg_temp.direct_finance_expect_error(format('select public.record_finance_payment_exception(%L,3,%L,%L,null,0)',md5('direct-finance-project-stale')::uuid,director,recorder),'40001','A stale contract was released');
  perform pg_temp.direct_finance_expect_error(format('select public.record_finance_payment_exception(%L,4,%L,%L,null,0)',md5('direct-finance-project-invalid-authorizer')::uuid,recorder,recorder),'22023','An ineligible authorizer was accepted');
  perform pg_temp.direct_finance_expect_error(format('select public.record_finance_payment_exception(%L,4,%L,%L,null,0)',site,director,md5('direct-finance-sales')::uuid),'42501','A sales employee recorded a Finance release');
  perform pg_temp.direct_finance_expect_error(format('select public.confirm_finance_first_payment(%L,4,1000000.01,%L)',site,recorder),'22023','A payment above the full contract value was accepted');
  perform pg_temp.direct_finance_expect_error(format('select public.record_finance_payment_exception(%L,4,%L,%L,%L,0)',site,director,recorder,repeat('x',2001)),'22023','An oversized exception note was accepted');
  assert not exists(select 1 from public.finance_first_payments where project_id=site)
    and not exists(select 1 from public.finance_first_payment_exceptions where project_id=site),
    'Failed validation persisted a receipt or release';
  perform pg_temp.direct_finance_expect_error(format('update public.sales_workflows set stage=''operations'',revision=5 where project_id=%L',md5('direct-finance-project-unpaid')::uuid),'42501','Operations bypassed Finance without payment or exception');
  insert into public.finance_first_payment_exceptions(project_id,authorized_by,authorized_by_name,authorized_by_role,recorded_by,contract_number,source_workflow_revision)
  values(md5('direct-finance-project-unpaid')::uuid,director,'Synthetic director','Sales Director',recorder,'ANOTHER-CONTRACT',4);
  perform pg_temp.direct_finance_expect_error(format('update public.sales_workflows set stage=''operations'',revision=5 where project_id=%L',md5('direct-finance-project-unpaid')::uuid),'42501','An exception for a different contract released Operations');
  assert not has_function_privilege('authenticated','public.record_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric)','EXECUTE')
    and not has_function_privilege('anon','public.record_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric)','EXECUTE');
end;
$validation$;

do $pending$
declare site uuid:=md5('direct-finance-project-pending')::uuid; request jsonb;
  recorder uuid:=md5('direct-finance-recorder')::uuid; director uuid:=md5('direct-finance-director')::uuid;
begin
  request:=public.request_finance_payment_exception(site,4,director,recorder,'Existing approval request',100);
  perform pg_temp.direct_finance_expect_error(format('select public.record_finance_payment_exception(%L,4,%L,%L,null,0)',site,director,recorder),'40001','Direct recording bypassed an existing pending approval');
  assert exists(select 1 from public.sales_workflows where project_id=site and stage='signed' and revision=4);
  perform public.decide_finance_payment_exception((request->>'id')::uuid,director,'approve','Legacy request still works');
  assert exists(select 1 from public.sales_workflows where project_id=site and stage='operations' and revision=5),
    'Direct Finance recording broke existing pending approvals';
end;
$pending$;

-- Readiness must continue to fail closed if immutable payment history breaks.
alter table public.finance_project_payments disable trigger finance_project_payments_immutable;
do $$ begin assert not public.finance_direct_exceptions_ready(),'Direct recording ignored disabled immutable payment history'; end $$;
alter table public.finance_project_payments enable trigger finance_project_payments_immutable;
do $$ begin assert public.finance_direct_exceptions_ready(),'Finance readiness failed to recover'; end $$;
rollback;
