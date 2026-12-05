begin;

-- Branch Managers supervise their configured office. The Karkh sales-office
-- Governorates capability belongs to sales roles and must not expand a branch
-- manager's project list, direct record access, related data or attachments.
-- All existing role, activity, Outdoor rotation and Najaf routing checks stay
-- intact: only these two shared predicates gain a narrower role-specific guard.
do $branch_manager_scope$
declare routine record; installed record; anchor text;
  restriction text; definition text;
begin
  anchor:=E'    and employee.is_active and employee.status=''Active''';
  for routine in select * from (values
    ('public.employee_can_access_project_branch(uuid,text)','3ad957a2069b47dfa4f123b3a72dea31',
      'project_branch'),
    ('public.employee_can_access_project_row(uuid,text,uuid,uuid,text)','552d7b3eb5336b7a693b5b2943339d7f',
      'public.effective_project_branch(project_branch,project_governorate)')
  ) expected(signature,source_md5,project_scope) loop
    select p.prosrc,p.prosecdef,p.provolatile,p.proconfig,l.lanname,pg_get_functiondef(p.oid) as definition
      into strict installed from pg_proc p join pg_language l on l.oid=p.prolang
      where p.oid=routine.signature::regprocedure;
    if md5(installed.prosrc) is distinct from routine.source_md5
      or not installed.prosecdef or installed.provolatile is distinct from 's'
      or installed.lanname is distinct from 'sql'
      or not coalesce(installed.proconfig @> array['search_path=public']::text[],false)
      or cardinality(string_to_array(installed.prosrc,anchor))<>2 then
      raise exception 'Unexpected installed project access helper; Branch Manager isolation was not installed.';
    end if;
    restriction:=E'\n    and (employee.role::text is distinct from ''Branch Manager''\n      or coalesce(employee.branch in (''Karkh'',''Rasafa'',''Najaf'')\n        and '
      ||routine.project_scope||E'=employee.branch,false))';
    definition:=replace(installed.definition,installed.prosrc,replace(installed.prosrc,anchor,anchor||restriction));
    execute definition;
  end loop;
end;
$branch_manager_scope$;

create function public.branch_manager_branch_access_ready() returns boolean
language sql stable security definer set search_path=public as $$
  select exists(select 1 from pg_proc where oid='public.employee_can_access_project_branch(uuid,text)'::regprocedure
      and prosecdef and provolatile='s' and proconfig @> array['search_path=public']::text[]
      and position('employee.role::text is distinct from ''Branch Manager''' in prosrc)>0
      and position('and project_branch=employee.branch,false)' in prosrc)>0)
    and exists(select 1 from pg_proc where oid='public.employee_can_access_project_row(uuid,text,uuid,uuid,text)'::regprocedure
      and prosecdef and provolatile='s' and proconfig @> array['search_path=public']::text[]
      and position('employee.role::text is distinct from ''Branch Manager''' in prosrc)>0
      and position('and public.effective_project_branch(project_branch,project_governorate)=employee.branch,false)' in prosrc)>0)
$$;
revoke all on function public.branch_manager_branch_access_ready() from public,anon,authenticated;
grant execute on function public.branch_manager_branch_access_ready() to service_role;

notify pgrst,'reload schema';
commit;
