begin;

-- An employee's Finance authorization title can differ from the technical role
-- that gives them access to the application. Designations are migration-managed;
-- no client or service-role caller can write them through the data API.
create table public.finance_exception_authorizers (
  profile_id uuid primary key references public.profiles(id),
  authorizer_role text not null check (authorizer_role in ('Sales Director','CFO','Company Owner')),
  assigned_at timestamptz not null default now(),
  assignment_note text check (assignment_note is null or char_length(assignment_note) between 1 and 2000)
);
alter table public.finance_exception_authorizers enable row level security;
revoke all on public.finance_exception_authorizers from public,anon,authenticated,service_role;
grant select on public.finance_exception_authorizers to service_role;
create policy finance_page_only on public.finance_exception_authorizers
as restrictive for all to authenticated
using (public.current_user_role()::text not in ('Finance Manager','Accountant','CFO','Finance / Accountant','Finance'))
with check (public.current_user_role()::text not in ('Finance Manager','Accountant','CFO','Finance / Accountant','Finance'));

-- The user identified this existing active employee as Sales Director. Preserve
-- his Admin access and credentials, and fail rather than designating a different
-- account if the reviewed identity has changed before deployment.
do $designate_haydar$
declare employee public.profiles;
begin
  select * into employee from public.profiles
    where id='1e7b4cac-e541-44c7-a9a5-6c6d7ddce113'::uuid for share;
  -- A fresh installation has no production employees to designate. Deployment
  -- verifies that the reviewed production employee exists before committing.
  if employee.id is null then return; end if;
  if employee.username is distinct from 'haydar'
    or employee.full_name is distinct from 'Eng. Haydar Jabbar'
    or employee.role::text is distinct from 'Admin' or employee.branch is not null
    or employee.is_active is not true or employee.status is distinct from 'Active' then
    raise exception 'The reviewed Sales Director identity changed; Finance designation was not installed.';
  end if;
  insert into public.finance_exception_authorizers(profile_id,authorizer_role,assignment_note)
  values(employee.id,'Sales Director',
    'Sales Director for Finance exceptions, identified by the user on 2026-12-05. Existing Admin access is retained.');
end;
$designate_haydar$;

create function public.finance_exception_authorizer_role(p_profile uuid) returns text
language sql stable security definer set search_path=public as $$
  select coalesce(designation.authorizer_role,
    case when employee.role::text in ('Sales Director','CFO','Company Owner') then employee.role::text end)
  from public.profiles employee
  left join public.finance_exception_authorizers designation on designation.profile_id=employee.id
  where employee.id=p_profile and employee.is_active and employee.status='Active'
$$;
revoke all on function public.finance_exception_authorizer_role(uuid) from public,anon,authenticated;
grant execute on function public.finance_exception_authorizer_role(uuid) to service_role;

-- Keep every existing branch, revision, signature, immutable-history and money
-- check. Only the authorizer's effective Finance title changes.
do $effective_exception_authorizer$
declare definition text;
  declaration_anchor text:='contract_total numeric; contract_currency text; number text; authorizer_name text;';
  guard_anchor text:='  if authorizer.id is null or authorizer.role::text not in (''Sales Director'',''CFO'',''Company Owner'') or authorizer_name is null then';
  guard_updated text:=E'  perform 1 from public.finance_exception_authorizers where profile_id=p_authorized_by for share;\n  effective_authorizer_role:=public.finance_exception_authorizer_role(p_authorized_by);\n  if authorizer.id is null or effective_authorizer_role is null or authorizer_name is null then';
  values_anchor text:='values(p_project,p_authorized_by,authorizer_name,authorizer.role::text,p_actor,now(),normalized_note,number,flow.revision)';
begin
  select pg_get_functiondef('public.release_finance_payment_exception(uuid,integer,uuid,uuid,text)'::regprocedure) into definition;
  if cardinality(string_to_array(definition,declaration_anchor))<>2
    or cardinality(string_to_array(definition,guard_anchor))<>2
    or cardinality(string_to_array(definition,values_anchor))<>2
    or position('Accountants can only release contracts for their assigned branch.' in definition)=0
    or position('select * into authorizer from public.profiles where id=p_authorized_by and is_active and status=''Active'' for share;' in definition)=0 then
    raise exception 'Unexpected Finance exception definition; authorizer designations were not installed.';
  end if;
  definition:=replace(definition,declaration_anchor,declaration_anchor||' effective_authorizer_role text;');
  definition:=replace(definition,guard_anchor,guard_updated);
  definition:=replace(definition,values_anchor,
    'values(p_project,p_authorized_by,authorizer_name,effective_authorizer_role,p_actor,now(),normalized_note,number,flow.revision)');
  execute definition;
end;
$effective_exception_authorizer$;

create function public.finance_exception_authorizers_ready() returns boolean
language sql stable security definer set search_path=public as $$
  select exists(select 1 from pg_class where oid='public.finance_exception_authorizers'::regclass and relrowsecurity)
    and exists(select 1 from pg_policy where polrelid='public.finance_exception_authorizers'::regclass
      and polname='finance_page_only' and not polpermissive)
    and has_table_privilege('service_role','public.finance_exception_authorizers','SELECT')
    and not has_table_privilege('service_role','public.finance_exception_authorizers','INSERT,UPDATE,DELETE,TRUNCATE')
    and not has_table_privilege('authenticated','public.finance_exception_authorizers','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
    and not has_table_privilege('anon','public.finance_exception_authorizers','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
    and has_function_privilege('service_role','public.finance_exception_authorizer_role(uuid)','EXECUTE')
    and not has_function_privilege('authenticated','public.finance_exception_authorizer_role(uuid)','EXECUTE')
    and not has_function_privilege('anon','public.finance_exception_authorizer_role(uuid)','EXECUTE')
    and exists(select 1 from pg_proc where oid='public.finance_exception_authorizer_role(uuid)'::regprocedure
      and prosecdef and proconfig @> array['search_path=public']::text[]
      and position('coalesce(designation.authorizer_role,' in prosrc)>0
      and position('employee.is_active and employee.status=''Active''' in prosrc)>0)
    and position('effective_authorizer_role:=public.finance_exception_authorizer_role(p_authorized_by);'
      in pg_get_functiondef('public.release_finance_payment_exception(uuid,integer,uuid,uuid,text)'::regprocedure))>0
    and position('authorizer_name,effective_authorizer_role,p_actor'
      in pg_get_functiondef('public.release_finance_payment_exception(uuid,integer,uuid,uuid,text)'::regprocedure))>0
$$;
revoke all on function public.finance_exception_authorizers_ready() from public,anon,authenticated;
grant execute on function public.finance_exception_authorizers_ready() to service_role;

do $authorizer_readiness$
declare definition text;
  anchor text:='select public.accountant_branch_access_ready()';
begin
  select pg_get_functiondef('public.finance_payment_exceptions_ready()'::regprocedure) into definition;
  if cardinality(string_to_array(definition,anchor))<>2 then
    raise exception 'Unexpected Finance readiness definition; authorizer designations were not installed.';
  end if;
  execute replace(definition,anchor,anchor||' and public.finance_exception_authorizers_ready()');
end;
$authorizer_readiness$;

notify pgrst,'reload schema';
commit;
