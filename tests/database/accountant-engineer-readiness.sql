-- Synthetic employee compatibility checks. Run only inside an outer transaction
-- that always rolls back; this fixture must never provision a real login.
begin;
set local plpgsql.check_asserts=on;
select set_config('request.jwt.claim.role','service_role',true);
select set_config('request.jwt.claims','{"role":"service_role"}',true);

do $accountant_engineer_compatibility$
declare
  administrator uuid:=gen_random_uuid(); engineer uuid:=gen_random_uuid(); accountant uuid;
  office text; username text; expected_updated_at timestamptz; saved jsonb; denied boolean;
  wrapper_definition text; unsafe_wrapper text; payment_definition text; payment_after text;
  readiness_definition text; missing_trigger_readiness text; missing_payment_marker text;
  old_branch_clause text:=$old$p_role not in ('Admin','Sales Director','Company Owner','Finance Manager','CFO','Finance / Accountant','Finance') and p_branch is null$old$;
  engineer_exemption text:=$engineer$'Company Owner','Project Engineer','Finance Manager'$engineer$;
  accountant_exemption text:=$unsafe$'Company Owner','Project Engineer','Accountant','Finance Manager'$unsafe$;
begin
  assert public.finance_workflow_ready(),'The installed Finance workflow is not ready';
  assert public.accountant_branch_access_ready(),'Accountant provisioning remains blocked after the Project Engineer update';
  assert not has_function_privilege('anon','public.accountant_branch_access_ready()','EXECUTE'),
    'Anonymous sessions gained Accountant readiness access';
  assert not has_function_privilege('authenticated','public.accountant_branch_access_ready()','EXECUTE'),
    'Ordinary sessions gained Accountant readiness access';
  assert has_function_privilege('service_role','public.accountant_branch_access_ready()','EXECUTE'),
    'The trusted employee API cannot inspect Accountant readiness';

  select pg_get_functiondef('public.update_employee_profile_with_branch(uuid,uuid,timestamptz,text,text,text,boolean,text)'::regprocedure)
    into wrapper_definition;
  select pg_get_functiondef('public.confirm_finance_first_payment(uuid,integer,numeric,uuid)'::regprocedure)
    into payment_definition;
  assert position(engineer_exemption in wrapper_definition)>0,
    'The central Project Engineer exception is not installed';
  assert position(old_branch_clause in wrapper_definition)=0,
    'This fixture does not exercise the older readiness marker incompatibility';
  assert position(old_branch_clause in replace(wrapper_definition,engineer_exemption,$original$'Company Owner','Finance Manager'$original$))>0,
    'Removing only the Project Engineer exception does not restore the Accountant-required branch clause';

  -- An Accountant exemption must still make readiness fail. This temporary
  -- function alteration is restored immediately and the entire fixture rolls
  -- back; no table trigger is disabled and no real profile is touched.
  unsafe_wrapper:=replace(wrapper_definition,engineer_exemption,accountant_exemption);
  assert unsafe_wrapper is distinct from wrapper_definition,'The unsafe fixture did not change the exact allowlist';
  execute unsafe_wrapper;
  assert not public.accountant_branch_access_ready(),
    'Readiness incorrectly accepts a branch-free Accountant exemption';
  execute wrapper_definition;
  assert public.accountant_branch_access_ready(),'Restoring the protected wrapper did not restore readiness';

  -- Simulate an unavailable trigger prerequisite by changing only the marker's
  -- lookup. The real enforcing trigger remains enabled throughout the test.
  select pg_get_functiondef('public.accountant_branch_access_ready()'::regprocedure)
    into readiness_definition;
  missing_trigger_readiness:=replace(readiness_definition,'profiles_accountant_branch_required','fixture_missing_accountant_branch_trigger');
  assert missing_trigger_readiness is distinct from readiness_definition,
    'The missing-trigger readiness fixture did not change its lookup';
  execute missing_trigger_readiness;
  assert not public.accountant_branch_access_ready(),'Readiness accepted a missing Accountant branch trigger';
  execute readiness_definition;
  assert public.accountant_branch_access_ready(),'Restoring the trigger lookup did not restore readiness';

  -- Removing only the payment guard's recognized marker must also fail closed.
  -- Its actual conditional authorization and error code remain enforced.
  missing_payment_marker:=replace(payment_definition,
    'Accountants can only confirm contracts for their assigned branch.',
    'Fixture payment authorization marker unavailable.');
  assert missing_payment_marker is distinct from payment_definition,
    'The missing-payment-marker fixture did not change its exact marker';
  execute missing_payment_marker;
  assert not public.accountant_branch_access_ready(),'Readiness accepted an unavailable Accountant payment branch marker';
  execute payment_definition;
  assert public.accountant_branch_access_ready(),'Restoring the payment guard marker did not restore readiness';

  insert into auth.users(id,email) values(administrator,administrator||'@example.invalid'),(engineer,engineer||'@example.invalid');
  update public.profiles set role='Admin',branch=null,is_active=true,status='Active',
    full_name='Synthetic employee administrator',username='compat.admin.'||left(replace(administrator::text,'-',''),16)
    where id=administrator;

  -- Exercise the same atomic profile wrapper used by Employees editing,
  -- including the deferred constraint between its role and branch updates.
  foreach office in array array['Karkh','Rasafa','Najaf'] loop
    accountant:=gen_random_uuid(); username:='compat.accountant.'||left(replace(accountant::text,'-',''),16);
    insert into auth.users(id,email) values(accountant,accountant||'@example.invalid');
    select updated_at into expected_updated_at from public.profiles where id=accountant;
    saved:=public.update_employee_profile_with_branch(administrator,accountant,expected_updated_at,
      'Synthetic branch accountant',username,'Accountant',true,office);
    set constraints profiles_accountant_branch_required immediate;
    assert saved->>'role'='Accountant' and saved->>'branch'=office,
      'Admin could not assign the requested Accountant branch';
    assert exists(select 1 from public.profiles where id=accountant and role::text='Accountant'
      and branch=office and is_active and status='Active'),
      'The stored Accountant does not retain its assigned branch';
    set constraints profiles_accountant_branch_required deferred;
  end loop;

  select updated_at into expected_updated_at from public.profiles where id=engineer;
  username:='compat.engineer.'||left(replace(engineer::text,'-',''),16);
  saved:=public.update_employee_profile_with_branch(administrator,engineer,expected_updated_at,
    'Synthetic central engineer',username,'Project Engineer',true,null);
  set constraints profiles_accountant_branch_required immediate;
  assert saved->>'role'='Project Engineer' and saved->>'branch' is null,
    'The compatibility update removed central Project Engineer support';
  assert exists(select 1 from public.profiles where id=engineer and role::text='Project Engineer' and branch is null),
    'The central engineer profile was not stored correctly';
  set constraints profiles_accountant_branch_required deferred;

  -- The branch wrapper rejects an unassigned Accountant before writing.
  select updated_at into expected_updated_at from public.profiles where id=engineer;
  denied:=false;
  begin
    perform public.update_employee_profile_with_branch(administrator,engineer,expected_updated_at,
      'Synthetic invalid accountant',username,'Accountant',true,null);
  exception when sqlstate '22023' then denied:=true;
  end;
  assert denied,'The branch wrapper accepted an Accountant without a branch';
  assert exists(select 1 from public.profiles where id=engineer and role::text='Project Engineer' and branch is null),
    'A denied Accountant conversion changed the central engineer';

  -- The older role-only function must not bypass the deferred profile guard.
  denied:=false;
  begin
    perform public.update_employee_profile(administrator,engineer,expected_updated_at,
      'Synthetic invalid accountant',username,'Accountant',true);
    set constraints profiles_accountant_branch_required immediate;
  exception when sqlstate '22023' then denied:=true;
  end;
  assert denied,'The legacy role-only function committed an Accountant without a branch';
  assert exists(select 1 from public.profiles where id=engineer and role::text='Project Engineer' and branch is null),
    'A rejected role-only conversion changed the central engineer';
  set constraints profiles_accountant_branch_required immediate;

  select pg_get_functiondef('public.confirm_finance_first_payment(uuid,integer,numeric,uuid)'::regprocedure)
    into payment_after;
  assert payment_after=payment_definition,'Employee compatibility checks changed Finance confirmation rules';
  assert position('Accountants can only confirm contracts for their assigned branch.' in payment_after)>0,
    'The Accountant payment branch guard is missing';
  assert public.accountant_branch_access_ready(),'Accountant readiness did not survive its compatibility checks';
end;
$accountant_engineer_compatibility$;
rollback;
