begin;

-- Finance accounts retain the existing restrictive finance_page_only policies:
-- signed contracts and receipts are exposed only by the scoped Finance API.
-- The confirmation RPC also checks the stored employee and signed snapshot in
-- the same transaction, so a stale page cannot confirm another office's work.
do $accountant_payment_branch$
declare definition text;
  anchor text := '  if exists(select 1 from public.finance_first_payments where project_id=p_project) then';
  branch_guard text := E'  if employee.role::text=''Accountant'' and (\n    employee.branch is null or employee.branch not in (''Karkh'',''Rasafa'',''Najaf'')\n    or coalesce(nullif(btrim(flow.contract->>''branch''),''''),project.branch) is distinct from employee.branch\n  ) then\n    raise exception using errcode=''42501'',message=''Accountants can only confirm contracts for their assigned branch.'';\n  end if;\n';
begin
  select pg_get_functiondef('public.confirm_finance_first_payment(uuid,integer,numeric,uuid)'::regprocedure) into definition;
  if cardinality(string_to_array(definition,anchor))<>2
    or position('select * into employee from public.profiles where id=p_actor and is_active and status=''Active'' for share;' in definition)=0
    or position('select * into project from public.projects where id=p_project for update;' in definition)=0
    or position('select * into flow from public.sales_workflows where project_id=p_project for update;' in definition)=0 then
    raise exception 'Unexpected Finance confirmation definition; Accountant branch access was not installed.';
  end if;
  execute replace(definition,anchor,branch_guard||anchor);
end;
$accountant_payment_branch$;

-- Accountant is the branch-specific role. Central Finance Manager, CFO and
-- legacy Finance roles retain their established branch-free administration.
do $accountant_employee_branch$
declare definition text;
  previous text := 'p_role not in (''Admin'',''Sales Director'',''Company Owner'',''Finance Manager'',''Accountant'',''CFO'',''Finance / Accountant'',''Finance'') and p_branch is null';
  updated text := 'p_role not in (''Admin'',''Sales Director'',''Company Owner'',''Finance Manager'',''CFO'',''Finance / Accountant'',''Finance'') and p_branch is null';
begin
  select pg_get_functiondef('public.update_employee_profile_with_branch(uuid,uuid,timestamptz,text,text,text,boolean,text)'::regprocedure) into definition;
  if cardinality(string_to_array(definition,previous))<>2
    or position('Only Admin can assign employee branches.' in definition)=0 then
    raise exception 'Unexpected employee branch definition; Accountant branch access was not installed.';
  end if;
  execute replace(definition,previous,updated);
end;
$accountant_employee_branch$;

-- The branch wrapper sets role and branch in separate statements. Validate the
-- final stored row at transaction end so both that atomic wrapper and the older
-- role-only RPC enforce the same invariant. No existing profiles are changed.
create function public.require_accountant_employee_branch() returns trigger
language plpgsql security definer set search_path=public as $$
declare employee public.profiles;
begin
  select * into employee from public.profiles where id=new.id;
  if employee.role::text='Accountant' and (
    employee.branch is null or employee.branch not in ('Karkh','Rasafa','Najaf')
  ) then
    raise exception using errcode='22023',message='Choose a branch for this accountant.';
  end if;
  return null;
end;
$$;

create constraint trigger profiles_accountant_branch_required
after insert or update of role,branch on public.profiles
deferrable initially deferred for each row
execute function public.require_accountant_employee_branch();
revoke all on function public.require_accountant_employee_branch() from public,anon,authenticated,service_role;

-- A separate marker prevents app releases from treating the earlier unscoped
-- Finance workflow as ready for branch-accountant provisioning or payments.
create function public.accountant_branch_access_ready() returns boolean
language sql stable security definer set search_path=public as $$
  select exists(
    select 1 from pg_trigger where tgrelid='public.profiles'::regclass
      and tgname='profiles_accountant_branch_required'
      and tgfoid='public.require_accountant_employee_branch()'::regprocedure
      and tgdeferrable and tginitdeferred and tgenabled='O'
  ) and position('Accountants can only confirm contracts for their assigned branch.'
    in pg_get_functiondef('public.confirm_finance_first_payment(uuid,integer,numeric,uuid)'::regprocedure))>0
    and position('p_role not in (''Admin'',''Sales Director'',''Company Owner'',''Finance Manager'',''CFO'',''Finance / Accountant'',''Finance'') and p_branch is null'
      in pg_get_functiondef('public.update_employee_profile_with_branch(uuid,uuid,timestamptz,text,text,text,boolean,text)'::regprocedure))>0
$$;
revoke all on function public.accountant_branch_access_ready() from public,anon,authenticated;
grant execute on function public.accountant_branch_access_ready() to service_role;

notify pgrst,'reload schema';
commit;
