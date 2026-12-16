-- Synthetic Operations/Finance data only. All records and trigger probes roll back.
begin;
set local plpgsql.check_asserts=on;
select set_config('request.jwt.claim.role','service_role',true);

create function pg_temp.final_payment_expect_error(statement text,expected_code text,label text) returns void language plpgsql as $$
declare denied boolean:=false;
begin
  begin execute statement;
  exception when others then if sqlstate is distinct from expected_code then raise; end if; denied:=true;
  end;
  assert denied,label;
end;
$$;

do $fixtures$
declare administrator uuid:=md5('operations-final-admin')::uuid; employee uuid; person record;
  customer uuid:=md5('operations-final-client')::uuid; site uuid; project_key text; seed jsonb; branch_name text;
begin
  insert into auth.users(id,email) values(administrator,'operations-final-admin@example.invalid');
  insert into public.profiles(id,email,full_name,username,role,is_active,status)
  values(administrator,'operations-final-admin@example.invalid','Synthetic final-payment admin','operations.final.admin','Admin',true,'Active')
  on conflict(id) do update set role='Admin',is_active=true,status='Active';
  perform set_config('request.jwt.claim.sub',administrator::text,true);
  perform public.set_audit_actor(administrator);
  for person in select * from (values
    ('ops','Operations Manager','Rasafa'),('ops-karkh','Operations Manager','Karkh'),('ops-najaf','Operations Manager','Najaf'),
    ('ops-unassigned','Operations Manager',null),('accountant','Accountant','Rasafa'),('accountant-karkh','Accountant','Karkh'),
    ('project-manager','Project Manager','Rasafa'),('ceo','CEO','Karkh'),('owner','Company Owner',null),('sales','Indoor Sales','Rasafa')
  ) people(key,role,branch) loop
    employee:=md5('operations-final-'||person.key)::uuid;
    insert into auth.users(id,email) values(employee,'operations-final-'||person.key||'@example.invalid');
    insert into public.profiles(id,email,full_name,username,role,branch,is_active,status)
    values(employee,'operations-final-'||person.key||'@example.invalid','Synthetic '||person.key,'operations.final.'||person.key,
      person.role::public.app_role,person.branch,true,'Active')
    on conflict(id) do update set full_name=excluded.full_name,username=excluded.username,role=excluded.role,branch=excluded.branch,is_active=true,status='Active';
  end loop;
  insert into public.finance_exception_authorizers(profile_id,authorizer_role,assignment_note)
  values(administrator,'Sales Director','Synthetic final-payment authorizer');
  insert into public.clients(id,client_name,created_by) values(customer,'Synthetic final-payment client',administrator);
  foreach project_key in array array['partial','zero','paid','guarded','stale','cross','najaf','karkhgov','pending','pending-monetary','pending-nonmonetary','amended','awaiting','owner'] loop
    site:=md5('operations-final-project-'||project_key)::uuid;
    branch_name:=case when project_key='najaf' then 'Najaf' when project_key='karkhgov' then 'Governorates' else 'Rasafa' end;
    insert into public.projects(id,project_number,project_name,client_id,branch,governorate,created_by,owner_id,sales_status,structure_readiness)
    values(site,'TEST-OPERATIONS-FINAL-'||project_key,'Synthetic completed project',customer,branch_name,
      case when project_key='karkhgov' then 'البصرة' else null end,administrator,administrator,'new_lead','ready');
    seed:=jsonb_build_object('number','CT-OPERATIONS-FINAL-'||project_key,'branch',case when branch_name='Governorates' then 'Karkh' else branch_name end,
      'template','residential','createdAt','2026-12-01T08:00:00Z','createdBy',administrator,
      'quotation',jsonb_build_object('lines','[]'::jsonb,'total',1000,'currency','IQD','version',1,'createdAt','2026-12-01T08:00:00Z','preparedBy',administrator,
        'additionalItems',jsonb_build_array(jsonb_build_object('id','base-product','name','Synthetic base product','rate',1000,'quantity',1,'unit','item','total',1000))),
      'project',jsonb_build_object('name','Synthetic project'),'client',jsonb_build_object('name','Synthetic client'),'terms','[]'::jsonb);
    insert into public.sales_workflows(project_id,revision,stage,quotation,contract,evidence,signed_at)
    values(site,4,'signed',seed->'quotation',seed,'{"method":"digital","signer":"Synthetic signer","signature":"synthetic"}',now());
    update public.projects set sales_status='contract_signed',status='Contract' where id=site;
    if project_key='zero' then
      perform public.record_finance_payment_exception(site,4,administrator,administrator,'Authorized deferred payment',0);
    elsif project_key<>'awaiting' then
      perform public.confirm_finance_first_payment(site,4,case when project_key='partial' then 500 else 1000 end,administrator);
    end if;
  end loop;
  assert public.operations_final_payment_ready() and public.finance_direct_exceptions_ready(),
    'Operations final-payment and existing Finance safeguards must both be ready';
end;
$fixtures$;

do $completion_and_payments$
declare project_key text; site uuid; completed jsonb; confirmed jsonb; before_flow jsonb; before_receipt jsonb;
  operator_id uuid:=md5('operations-final-ops')::uuid; accountant uuid:=md5('operations-final-accountant')::uuid; paid_count integer;
begin
  foreach project_key in array array['partial','zero','paid'] loop
    site:=md5('operations-final-project-'||project_key)::uuid;
    select to_jsonb(f)-array['revision','updated_at'] into before_flow from public.sales_workflows f where project_id=site;
    select to_jsonb(r) into before_receipt from public.finance_first_payments r where project_id=site;
    completed:=public.complete_operations_project(site,5,operator_id);
    assert completed->>'source_workflow_revision'='5' and completed->>'workflow_revision'='6';
    assert (completed->>'completed_by')::uuid=operator_id and completed->>'contract_number'='CT-OPERATIONS-FINAL-'||project_key;
    assert exists(select 1 from public.projects where id=site and workflow_status::text='final_payment_requested'
      and responsible_department='finance' and status::text='Production'),'Operations did not return the project to Finance';
    assert before_flow=(select to_jsonb(f)-array['revision','updated_at'] from public.sales_workflows f where project_id=site),
      'Completion rewrote signed scope, evidence, stage or Operations acceptance';
    assert not exists(select 1 from public.finance_final_payment_confirmations where project_id=site),
      'Operations falsely confirmed final payment';
    perform pg_temp.final_payment_expect_error(format('select public.complete_operations_project(%L,5,%L)',site,operator_id),'40001','A completion replay duplicated the event');
    perform pg_temp.final_payment_expect_error(format('update public.projects set workflow_status=''final_payment_received'' where id=%L',site),'42501','A direct project update bypassed Finance confirmation');
    if project_key<>'paid' then
      perform pg_temp.final_payment_expect_error(format('select public.confirm_finance_final_payment(%L,6,%L)',site,accountant),'22023','An unpaid balance was confirmed');
      assert not exists(select 1 from public.finance_final_payment_confirmations where project_id=site);
      perform public.record_finance_project_payment(site,6,case when project_key='zero' then 1000 else 500 end,accountant,gen_random_uuid(),'Remaining payment received');
    end if;
    select count(*) into paid_count from public.finance_project_payments where project_id=site;
    confirmed:=public.confirm_finance_final_payment(site,6,accountant);
    assert confirmed->>'source_workflow_revision'='6' and confirmed->>'workflow_revision'='7';
    assert (confirmed->>'contract_total')::numeric=1000 and (confirmed->>'total_paid')::numeric=1000
      and confirmed->>'currency'='IQD' and (confirmed->>'confirmed_by')::uuid=accountant;
    assert exists(select 1 from public.projects where id=site and workflow_status::text='final_payment_received'
      and responsible_department='unassigned' and status::text='Production' and sales_status<>'closed'),
      'Final confirmation closed or delivered the project automatically';
    assert (select count(*) from public.finance_project_payments where project_id=site)=paid_count,
      'Final confirmation invented a payment receipt';
    assert before_receipt is not distinct from (select to_jsonb(r) from public.finance_first_payments r where project_id=site),
      'Final confirmation rewrote the original receipt';
    assert before_flow=(select to_jsonb(f)-array['revision','updated_at'] from public.sales_workflows f where project_id=site);
    assert exists(select 1 from public.audit_events where entity_id=site and actor_id=operator_id and action='operations_project_completed');
    assert exists(select 1 from public.audit_events where entity_id=site and actor_id=accountant and action='finance_final_payment_confirmed'
      and new_value->>'new_receipt_created'='false');
    perform pg_temp.final_payment_expect_error(format('select public.confirm_finance_final_payment(%L,6,%L)',site,accountant),'40001','Final confirmation replay duplicated the event');
    perform pg_temp.final_payment_expect_error(format('update public.operations_project_completions set contract_number=''Changed'' where project_id=%L',site),'42501','Completion evidence was mutable');
    perform pg_temp.final_payment_expect_error(format('update public.finance_final_payment_confirmations set total_paid=1 where project_id=%L',site),'42501','Final confirmation evidence was mutable');
  end loop;
end;
$completion_and_payments$;

do $authorization_and_branches$
declare site uuid:=md5('operations-final-project-guarded')::uuid; key text;
begin
  foreach key in array array['accountant','project-manager','sales','ops-unassigned','ceo'] loop
    perform pg_temp.final_payment_expect_error(format('select public.complete_operations_project(%L,5,%L)',site,md5('operations-final-'||key)::uuid),'42501','A role or branch bypassed Operations completion restrictions');
  end loop;
  perform pg_temp.final_payment_expect_error(format('select public.complete_operations_project(%L,5,%L)',md5('operations-final-project-cross')::uuid,md5('operations-final-ops-karkh')::uuid),'42501','Operations completed another branch');
  perform pg_temp.final_payment_expect_error(format('select public.complete_operations_project(%L,4,%L)',md5('operations-final-project-stale')::uuid,md5('operations-final-ops')::uuid),'40001','A stale Operations revision was accepted');
  perform pg_temp.final_payment_expect_error(format('select public.complete_operations_project(%L,4,%L)',md5('operations-final-project-awaiting')::uuid,md5('operations-final-ops')::uuid),'22023','An unreleased signed contract was completed');
  perform pg_temp.final_payment_expect_error(format('select public.confirm_finance_final_payment(%L,5,%L)',site,md5('operations-final-accountant')::uuid),'22023','Finance confirmed before Operations completion');
  perform public.complete_operations_project(site,5,md5('operations-final-ops')::uuid);
  perform pg_temp.final_payment_expect_error(format('select public.confirm_finance_final_payment(%L,6,%L)',site,md5('operations-final-ops')::uuid),'42501','Operations confirmed Finance final payment');
  perform pg_temp.final_payment_expect_error(format('select public.confirm_finance_final_payment(%L,6,%L)',site,md5('operations-final-accountant-karkh')::uuid),'42501','An Accountant confirmed another signed branch');
  perform pg_temp.final_payment_expect_error(format('select public.confirm_finance_final_payment(%L,5,%L)',site,md5('operations-final-accountant')::uuid),'40001','A stale Finance revision was accepted');
  perform public.complete_operations_project(md5('operations-final-project-najaf')::uuid,5,md5('operations-final-ops-najaf')::uuid);
  perform public.complete_operations_project(md5('operations-final-project-karkhgov')::uuid,5,md5('operations-final-ops-karkh')::uuid);
  perform public.complete_operations_project(md5('operations-final-project-owner')::uuid,5,md5('operations-final-owner')::uuid);
  assert public.effective_project_branch('Governorates','النجف',null)='Najaf'
    and public.effective_project_branch('Governorates','النجف','Karkh')='Governorates',
    'Operations routing changed the Najaf/Karkh governorate boundary';
  perform pg_temp.final_payment_expect_error(format('update public.projects set workflow_status=''final_payment_requested'' where id=%L',md5('operations-final-project-cross')::uuid),'42501','A direct project update bypassed Operations completion');
end;
$authorization_and_branches$;

do $pending_and_amended$
declare site uuid; key text; source jsonb; revised jsonb; saved jsonb; administrator uuid:=md5('operations-final-admin')::uuid;
  operator_id uuid:=md5('operations-final-ops')::uuid; accountant uuid:=md5('operations-final-accountant')::uuid;
  created_time text:=to_char(now() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  site:=md5('operations-final-project-pending')::uuid;
  insert into public.finance_payment_exception_requests(project_id,assigned_to,assigned_to_name,assigned_to_role,requested_by,
    amount,currency,contract_number,contract_total,source_workflow_revision,contract_fingerprint)
  values(site,administrator,'Synthetic authorizer','Sales Director',accountant,100,'IQD','CT-OPERATIONS-FINAL-pending',1000,5,md5('synthetic-fingerprint'));
  perform pg_temp.final_payment_expect_error(format('select public.complete_operations_project(%L,5,%L)',site,operator_id),'40001','Completion bypassed a pending exception');
  foreach key in array array['pending-monetary','pending-nonmonetary','amended'] loop
    site:=md5('operations-final-project-'||key)::uuid;
    select contract into source from public.sales_workflows where project_id=site;
    revised:=source||jsonb_build_object('number',source->>'number'||'-R1','createdAt',created_time,'createdBy',administrator);
    if key<>'pending-nonmonetary' then
      revised:=revised||jsonb_build_object('quotation',(source->'quotation')||jsonb_build_object('total',1500,'version',2,
        'createdAt',created_time,'preparedBy',administrator,'additionalItems',(source#>'{quotation,additionalItems}')||
        jsonb_build_array(jsonb_build_object('id','extra-product','name','Synthetic extra product','rate',500,'quantity',1,'unit','item','total',500))));
    end if;
    insert into public.contract_document_revisions(project_id,document_revision,source_workflow_revision,source_contract,contract,format_version,
      source_signed_at,created_by,revision_reason,status,revision,approved_at,approved_by,signed_at,evidence)
    values(site,1,5,source,revised,'billable-opening-schedule-v1',now(),administrator,
      case when key='pending-nonmonetary' then 'opening_schedule' else 'scope_addition' end,
      case when key='amended' then 'signed' else 'pending_approval' end,case when key='amended' then 3 else 1 end,
      case when key='amended' then now() else null end,case when key='amended' then administrator else null end,
      case when key='amended' then now() else null end,case when key='amended' then '{"method":"digital","signer":"Synthetic signer"}'::jsonb else null end);
    perform public.complete_operations_project(site,5,operator_id);
    if key='pending-monetary' then
      perform pg_temp.final_payment_expect_error(format('select public.confirm_finance_final_payment(%L,6,%L)',site,accountant),'40001','Finance ignored an unsigned monetary revision');
    else
      if key='amended' then
        perform pg_temp.final_payment_expect_error(format('select public.confirm_finance_final_payment(%L,6,%L)',site,accountant),'22023','Finance ignored the increased signed amendment total');
        perform public.record_finance_project_payment(site,6,500,accountant,gen_random_uuid(),'Signed addition paid');
      end if;
      saved:=public.confirm_finance_final_payment(site,6,accountant);
      assert (saved->>'contract_total')::numeric=case when key='amended' then 1500 else 1000 end;
      assert saved->>'contract_number'='CT-OPERATIONS-FINAL-'||key,'Final confirmation lost original contract identity';
    end if;
  end loop;
end;
$pending_and_amended$;

alter table public.operations_project_completions disable trigger operations_project_completions_immutable;
do $$ begin assert not public.operations_final_payment_ready(),'Readiness ignored missing immutable completion protection'; end $$;
alter table public.operations_project_completions enable trigger operations_project_completions_immutable;
do $$ begin
  assert public.operations_final_payment_ready() and public.finance_direct_exceptions_ready(),'Existing Finance safeguards regressed';
  assert not has_table_privilege('authenticated','public.operations_project_completions','SELECT,INSERT,UPDATE,DELETE')
    and not has_table_privilege('service_role','public.finance_final_payment_confirmations','INSERT,UPDATE,DELETE');
  assert not has_function_privilege('authenticated','public.complete_operations_project(uuid,integer,uuid)','EXECUTE')
    and not has_function_privilege('anon','public.confirm_finance_final_payment(uuid,integer,uuid)','EXECUTE');
end $$;
rollback;
