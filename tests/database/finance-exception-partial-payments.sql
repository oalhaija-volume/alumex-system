-- Synthetic Finance receipts and exceptions only; always roll back the fixture.
begin;
set local plpgsql.check_asserts=on;
select set_config('request.jwt.claim.role','service_role',true);

create function pg_temp.exception_amount_expect_error(statement text,expected_code text,label text) returns void language plpgsql as $$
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
declare administrator uuid:=md5('exception-amount-admin')::uuid; employee uuid; person record;
  customer uuid:=md5('exception-amount-client')::uuid; site uuid; project_key text;
begin
  insert into auth.users(id,email) values(administrator,'exception-amount-admin@example.invalid');
  insert into public.profiles(id,email,full_name,username,role,is_active,status)
  values(administrator,'exception-amount-admin@example.invalid','Synthetic Admin','exception.amount.admin','Admin',true,'Active')
  on conflict(id) do update set role='Admin',is_active=true,status='Active';
  perform set_config('request.jwt.claim.sub',administrator::text,true);
  for person in select * from (values
    ('recorder','Accountant','Rasafa'),('director','Admin',null),('other-admin','Admin',null)
  ) people(key,role,branch) loop
    employee:=md5('exception-amount-'||person.key)::uuid;
    insert into auth.users(id,email) values(employee,'exception-amount-'||person.key||'@example.invalid');
    insert into public.profiles(id,email,full_name,username,role,branch,is_active,status)
    values(employee,'exception-amount-'||person.key||'@example.invalid','Synthetic '||person.key,
      'exception.amount.'||person.key,person.role::public.app_role,person.branch,true,'Active')
    on conflict(id) do update set full_name=excluded.full_name,username=excluded.username,role=excluded.role,
      branch=excluded.branch,is_active=true,status='Active';
  end loop;
  insert into public.finance_exception_authorizers(profile_id,authorizer_role,assignment_note)
  values(md5('exception-amount-director')::uuid,'Sales Director','Synthetic amount exception authorizer');
  insert into public.clients(id,client_name,created_by) values(customer,'Synthetic exception amount client',administrator);
  foreach project_key in array array['partial','full','zero','null','legacy','invalid','cross-branch','stale','invalid-authorizer','already-paid','already-excepted'] loop
    site:=md5('exception-amount-project-'||project_key)::uuid;
    insert into public.projects(id,project_number,project_name,client_id,branch,created_by,owner_id,sales_status,structure_readiness)
    values(site,'TEST-EXCEPTION-AMOUNT-'||project_key,'Synthetic exception amount contract',customer,
      case when project_key='cross-branch' then 'Karkh' else 'Rasafa' end,administrator,administrator,'new_lead','ready');
    insert into public.sales_workflows(project_id,revision,stage,quotation,contract,evidence,signed_at)
    values(site,4,'signed','{"lines":[],"total":1000000,"currency":"IQD"}',
      jsonb_build_object('number','CT-EXCEPTION-AMOUNT-'||project_key,
        'branch',case when project_key='cross-branch' then 'Karkh' else 'Rasafa' end,
        'quotation',jsonb_build_object('lines','[]'::jsonb,'total',1000000,'currency','IQD')),
      '{"method":"hard_copy","signer":"Synthetic signer","confirmed":true}',now());
    update public.projects set sales_status='contract_signed',status='Contract' where id=site;
  end loop;
  assert public.finance_exception_payments_ready() and public.finance_payment_exceptions_ready()
    and public.finance_exception_authorizers_ready(),'The amount-aware exception safeguards are not ready';
end;
$fixtures$;

do $actual_payments$
declare item record; site uuid; released jsonb; original_contract jsonb;
  recorder uuid:=md5('exception-amount-recorder')::uuid; director uuid:=md5('exception-amount-director')::uuid;
begin
  for item in select * from (values ('partial',250000.50::numeric),('full',1000000::numeric)) payments(key,amount) loop
    site:=md5('exception-amount-project-'||item.key)::uuid;
    select contract into original_contract from public.sales_workflows where project_id=site;
    released:=public.release_finance_payment_exception_with_amount(site,4,director,recorder,'Actual partial payment authorized',item.amount);
    assert (released->>'authorized_by')::uuid=director and released->>'authorized_by_role'='Sales Director';
    assert released->>'note'='Actual partial payment authorized';
    assert (released#>>'{receipt,amount}')::numeric=item.amount and released#>>'{receipt,currency}'='IQD',
      'An authorized exception lost or invented the actual payment amount';
    assert (released#>>'{receipt,confirmed_by}')::uuid=recorder and released#>>'{receipt,contract_number}'=released->>'contract_number';
    assert exists(select 1 from public.finance_first_payments where project_id=site and amount=item.amount
      and currency='IQD' and confirmed_by=recorder and source_workflow_revision=4),
      'An exception with money received did not create a truthful immutable receipt';
    assert exists(select 1 from public.finance_first_payment_exceptions where project_id=site and authorized_by=director
      and authorized_by_role='Sales Director' and recorded_by=recorder and source_workflow_revision=4);
    assert exists(select 1 from public.sales_workflows where project_id=site and stage='operations' and revision=5
      and accepted_by=recorder and accepted_at=(released->>'recorded_at')::timestamptz and contract=original_contract),
      'An exception payment did not release the project exactly once without changing the contract';
    assert exists(select 1 from public.audit_events where entity_id=site and actor_id=recorder
      and action='finance_first_payment_exception_recorded' and new_value->>'payment_received'='true'
      and (new_value->>'amount')::numeric=item.amount and new_value->>'currency'='IQD'
      and new_value->>'authorized_by_role'='Sales Director'),'The exception audit misrepresented money received';
    assert exists(select 1 from public.audit_events where entity_id=site and actor_id=recorder
      and action='finance_first_payment_confirmed' and (new_value->>'amount')::numeric=item.amount
      and new_value->>'currency'='IQD' and new_value->>'with_exception'='true'),
      'The actual payment was missing its receipt confirmation audit';
    perform pg_temp.exception_amount_expect_error(format('select public.release_finance_payment_exception_with_amount(%L,5,%L,%L,null,100)',site,director,recorder),
      '40001','A retry recorded another receipt or exception');
    perform pg_temp.exception_amount_expect_error(format('select public.confirm_finance_first_payment(%L,5,100,%L)',site,recorder),
      '40001','The normal payment RPC bypassed an existing exception release');
    perform pg_temp.exception_amount_expect_error(format('update public.finance_first_payments set amount=1 where project_id=%L',site),
      '42501','An exception receipt was mutable');
    perform pg_temp.exception_amount_expect_error(format('update public.finance_first_payment_exceptions set note=''Changed'' where project_id=%L',site),
      '42501','An exception authorization was mutable');
  end loop;
end;
$actual_payments$;

do $no_payments$
declare project_key text; site uuid; released jsonb;
  recorder uuid:=md5('exception-amount-recorder')::uuid; director uuid:=md5('exception-amount-director')::uuid;
begin
  foreach project_key in array array['zero','null','legacy'] loop
    site:=md5('exception-amount-project-'||project_key)::uuid;
    if project_key='zero' then
      released:=public.release_finance_payment_exception_with_amount(site,4,director,recorder,null,0);
    elsif project_key='null' then
      released:=public.release_finance_payment_exception_with_amount(site,4,director,recorder);
    else
      released:=public.release_finance_payment_exception(site,4,director,recorder,'Legacy client with no amount');
    end if;
    assert released->'receipt'='null'::jsonb and not exists(select 1 from public.finance_first_payments where project_id=site),
      'A zero or omitted exception amount invented money received';
    assert exists(select 1 from public.finance_first_payment_exceptions where project_id=site and authorized_by=director);
    assert exists(select 1 from public.audit_events where entity_id=site and action='finance_first_payment_exception_recorded'
      and new_value->>'payment_received'='false' and (new_value->>'amount')::numeric=0),
      'A zero-payment exception audit claimed payment was received';
    assert not exists(select 1 from public.audit_events where entity_id=site and action='finance_first_payment_confirmed'),
      'A zero-payment exception invented a payment confirmation event';
  end loop;
end;
$no_payments$;

do $rejected_payments$
declare amount_text text; site uuid:=md5('exception-amount-project-invalid')::uuid; paid_site uuid; excepted_site uuid;
  recorder uuid:=md5('exception-amount-recorder')::uuid; director uuid:=md5('exception-amount-director')::uuid;
begin
  foreach amount_text in array array['-1','-0.01','0.001','1000000.01','''NaN''::numeric','''Infinity''::numeric','''-Infinity''::numeric','10000000000000000'] loop
    perform pg_temp.exception_amount_expect_error(format('select public.release_finance_payment_exception_with_amount(%L,4,%L,%L,null,%s)',
      site,director,recorder,amount_text),'22023','An invalid or excessive exception payment was accepted');
    assert not exists(select 1 from public.finance_first_payments where project_id=site)
      and not exists(select 1 from public.finance_first_payment_exceptions where project_id=site);
  end loop;
  perform pg_temp.exception_amount_expect_error(format('select public.release_finance_payment_exception_with_amount(%L,4,%L,%L,null,100)',
    md5('exception-amount-project-cross-branch')::uuid,director,recorder),'42501','An Accountant released a foreign branch exception payment');
  perform pg_temp.exception_amount_expect_error(format('select public.release_finance_payment_exception_with_amount(%L,3,%L,%L,null,100)',
    md5('exception-amount-project-stale')::uuid,director,recorder),'40001','An exception payment used a stale workflow revision');
  perform pg_temp.exception_amount_expect_error(format('select public.release_finance_payment_exception_with_amount(%L,4,%L,%L,null,100)',
    md5('exception-amount-project-invalid-authorizer')::uuid,md5('exception-amount-other-admin')::uuid,recorder),
    '22023','An unrelated Admin authorized a payment exception');
  paid_site:=md5('exception-amount-project-already-paid')::uuid;
  perform public.confirm_finance_first_payment(paid_site,4,100,recorder);
  perform pg_temp.exception_amount_expect_error(format('select public.release_finance_payment_exception_with_amount(%L,5,%L,%L,null,100)',
    paid_site,director,recorder),'40001','A separately paid contract gained a duplicate exception payment');
  assert not exists(select 1 from public.finance_first_payment_exceptions where project_id=paid_site);
  excepted_site:=md5('exception-amount-project-already-excepted')::uuid;
  perform public.release_finance_payment_exception(excepted_site,4,director,recorder);
  perform pg_temp.exception_amount_expect_error(format('select public.release_finance_payment_exception_with_amount(%L,5,%L,%L,null,100)',
    excepted_site,director,recorder),'40001','An existing deferred exception was silently rewritten as a payment');
  assert not exists(select 1 from public.finance_first_payments where project_id=excepted_site);
  perform pg_temp.exception_amount_expect_error(format('update public.sales_workflows set stage=''operations'',accepted_at=now(),accepted_by=%L where project_id=%L',recorder,site),
    '42501','A direct workflow change bypassed the guarded Finance release');
end;
$rejected_payments$;

do $permissions$
begin
  assert not has_function_privilege('authenticated','public.release_finance_payment_exception_with_amount(uuid,integer,uuid,uuid,text,numeric)','EXECUTE');
  assert not has_function_privilege('anon','public.release_finance_payment_exception_with_amount(uuid,integer,uuid,uuid,text,numeric)','EXECUTE');
  assert has_function_privilege('service_role','public.release_finance_payment_exception_with_amount(uuid,integer,uuid,uuid,text,numeric)','EXECUTE');
  assert not has_function_privilege('authenticated','public.finance_exception_payments_ready()','EXECUTE');
  assert not has_function_privilege('anon','public.finance_exception_payments_ready()','EXECUTE');
  assert public.finance_exception_payments_ready() and public.finance_payment_exceptions_ready()
    and public.finance_exception_authorizers_ready(),'The optional amount changed existing authorization safeguards';
end;
$permissions$;
rollback;
