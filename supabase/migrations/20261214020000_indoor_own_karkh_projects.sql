begin;

-- Explicitly granted Rasafa Indoor Sales may create and follow only their own
-- Karkh projects. This schema migration grants no employee access by itself.
do $own_karkh_baseline$
declare item record; installed text;
begin
 for item in select * from (values
  ('public.employee_can_access_project_row(uuid,text,uuid,uuid,text)','5d6b7c8e9dc49257d5fd6e130aea8788','1c0a82ad0bf568390ad44fac23061c44'),
  ('public.assign_indoor_project_branch()','dcb2cab52878cf12d2b1847d59324fff','28889b886bfbcbf567c69baced56220d'),
  ('public.require_project_employee_branch()','4f59f9d8117677800796b1ad47e4c0fa','b98672bc8d8ec0169c1f6f1c8e2a8a79'),
  ('public.sales_notification_recipients(uuid)','ccd5ab1dac8a597275e8faca3752d4e5','8dd6846e7936318f40e0ebb599bc25ba'),
  ('public.deliver_due_follow_up_notifications()','f80e0826f840c85d64c50f76344c4fc7','b26fb3f8dce8843f52d43aa6a9624845')
 ) reviewed(signature,previous_md5,next_md5) loop
  select md5(p.prosrc) into installed from pg_proc p where p.oid=to_regprocedure(item.signature);
  if installed is null or installed not in(item.previous_md5,item.next_md5) then
   raise exception 'The installed access routine differs from the reviewed own-Karkh baseline: %',item.signature;
  end if;
 end loop;
 for item in select * from (values
  ('public.employee_can_access_own_karkh_project(uuid,text,uuid)','8bed2c70c673b56d4dfe4e120bcd3b32'),
  ('public.protect_indoor_own_karkh_projects()','ab5934256891024e71e3e1c31c96b4ea'),
  ('public.indoor_own_karkh_projects_ready()','d6856140b20f046f8a6ee6f777b92353')
 ) reviewed(signature,body_md5) loop
  select md5(p.prosrc) into installed from pg_proc p where p.oid=to_regprocedure(item.signature);
  if installed is not null and installed<>item.body_md5 then
   raise exception 'An unreviewed own-Karkh helper exists: %',item.signature;
  end if;
 end loop;
end;
$own_karkh_baseline$;

alter table public.profiles add column if not exists indoor_own_karkh_projects boolean not null default false;

-- own-karkh-definition: public.employee_can_access_own_karkh_project(uuid,text,uuid) 8bed2c70c673b56d4dfe4e120bcd3b32
CREATE OR REPLACE FUNCTION public.employee_can_access_own_karkh_project(actor_user_id uuid,project_branch text,project_creator uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path = public
AS $$
  select coalesce(project_branch='Karkh' and project_creator=actor_user_id and exists(
    select 1 from public.profiles employee where employee.id=actor_user_id
      and employee.role::text='Indoor Sales' and employee.branch='Rasafa'
      and employee.is_active and employee.status='Active' and employee.indoor_own_karkh_projects
  ),false);
$$;
-- end-own-karkh-definition

-- own-karkh-definition: public.protect_indoor_own_karkh_projects() ab5934256891024e71e3e1c31c96b4ea
CREATE OR REPLACE FUNCTION public.protect_indoor_own_karkh_projects()
 RETURNS trigger
 LANGUAGE plpgsql
 
 SET search_path = public
AS $$
begin
  if (tg_op='INSERT' and new.indoor_own_karkh_projects)
    or (tg_op='UPDATE' and new.indoor_own_karkh_projects is distinct from old.indoor_own_karkh_projects) then
    if auth.role() is distinct from 'service_role' then
      raise exception using errcode='42501',message='Only the service may grant own-created Karkh project access.';
    end if;
  end if;
  return new;
end;
$$;
-- end-own-karkh-definition

-- own-karkh-definition: public.indoor_own_karkh_projects_ready() d6856140b20f046f8a6ee6f777b92353
CREATE OR REPLACE FUNCTION public.indoor_own_karkh_projects_ready()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path = public
AS $$
  select exists(select 1 from information_schema.columns where table_schema='public' and table_name='profiles'
    and column_name='indoor_own_karkh_projects' and data_type='boolean' and is_nullable='NO')
    and exists(select 1 from pg_trigger where tgrelid='public.profiles'::regclass
      and tgname='profiles_protect_indoor_own_karkh_projects' and tgenabled='O'
      and tgfoid='public.protect_indoor_own_karkh_projects()'::regprocedure)
    and not exists(select 1 from (values
      ('public.employee_can_access_project_row(uuid,text,uuid,uuid,text)','1c0a82ad0bf568390ad44fac23061c44'),
      ('public.assign_indoor_project_branch()','28889b886bfbcbf567c69baced56220d'),
      ('public.require_project_employee_branch()','b98672bc8d8ec0169c1f6f1c8e2a8a79'),
      ('public.sales_notification_recipients(uuid)','8dd6846e7936318f40e0ebb599bc25ba'),
      ('public.deliver_due_follow_up_notifications()','b26fb3f8dce8843f52d43aa6a9624845')
    ) reviewed(signature,body_md5) left join pg_proc p on p.oid=to_regprocedure(reviewed.signature)
      where p.oid is null or md5(p.prosrc)<>reviewed.body_md5);
$$;
-- end-own-karkh-definition

-- own-karkh-patch: public.employee_can_access_project_row(uuid,text,uuid,uuid,text) 5d6b7c8e9dc49257d5fd6e130aea8788 1c0a82ad0bf568390ad44fac23061c44
do $own_karkh_patch$
declare signature text := 'public.employee_can_access_project_row(uuid,text,uuid,uuid,text)';
 previous_md5 text := '5d6b7c8e9dc49257d5fd6e130aea8788'; next_md5 text := '1c0a82ad0bf568390ad44fac23061c44';
 patches jsonb := $own_karkh_patches$[
  {
    "before": "      or (employee.branch in ('Karkh','Rasafa')",
    "after": "      or public.employee_can_access_own_karkh_project(employee.id,project_branch,project_creator)\n      or (employee.branch in ('Karkh','Rasafa')"
  }
]$own_karkh_patches$::jsonb;
 source text; definition text; original_source text; change jsonb;
begin
 select prosrc,pg_get_functiondef(oid) into source,definition from pg_proc where oid=to_regprocedure(signature);
 if md5(source)=next_md5 then return; end if;
 if source is null or md5(source)<>previous_md5 then raise exception 'Unreviewed own-Karkh function: %',signature; end if;
 original_source:=source;
 for change in select value from jsonb_array_elements(patches) loop
  if cardinality(string_to_array(source,change->>'before'))<>2 then raise exception 'Ambiguous own-Karkh patch: %',signature; end if;
  source:=replace(source,change->>'before',change->>'after');
 end loop;
 if md5(source)<>next_md5 then raise exception 'Unexpected own-Karkh patch digest: %',signature; end if;
 if cardinality(string_to_array(definition,original_source))<>2 then raise exception 'Ambiguous own-Karkh definition: %',signature; end if;
 execute replace(definition,original_source,source);
end;
$own_karkh_patch$;
-- end-own-karkh-patch

-- own-karkh-patch: public.assign_indoor_project_branch() dcb2cab52878cf12d2b1847d59324fff 28889b886bfbcbf567c69baced56220d
do $own_karkh_patch$
declare signature text := 'public.assign_indoor_project_branch()';
 previous_md5 text := 'dcb2cab52878cf12d2b1847d59324fff'; next_md5 text := '28889b886bfbcbf567c69baced56220d';
 patches jsonb := $own_karkh_patches$[
  {
    "before": "    elsif not public.employee_can_access_project_branch(creator.id,new.branch) then",
    "after": "    elsif not (public.employee_can_access_project_branch(creator.id,new.branch)\n      or public.employee_can_access_own_karkh_project(creator.id,new.branch,new.created_by)) then"
  }
]$own_karkh_patches$::jsonb;
 source text; definition text; original_source text; change jsonb;
begin
 select prosrc,pg_get_functiondef(oid) into source,definition from pg_proc where oid=to_regprocedure(signature);
 if md5(source)=next_md5 then return; end if;
 if source is null or md5(source)<>previous_md5 then raise exception 'Unreviewed own-Karkh function: %',signature; end if;
 original_source:=source;
 for change in select value from jsonb_array_elements(patches) loop
  if cardinality(string_to_array(source,change->>'before'))<>2 then raise exception 'Ambiguous own-Karkh patch: %',signature; end if;
  source:=replace(source,change->>'before',change->>'after');
 end loop;
 if md5(source)<>next_md5 then raise exception 'Unexpected own-Karkh patch digest: %',signature; end if;
 if cardinality(string_to_array(definition,original_source))<>2 then raise exception 'Ambiguous own-Karkh definition: %',signature; end if;
 execute replace(definition,original_source,source);
end;
$own_karkh_patch$;
-- end-own-karkh-patch

-- own-karkh-patch: public.require_project_employee_branch() 4f59f9d8117677800796b1ad47e4c0fa b98672bc8d8ec0169c1f6f1c8e2a8a79
do $own_karkh_patch$
declare signature text := 'public.require_project_employee_branch()';
 previous_md5 text := '4f59f9d8117677800796b1ad47e4c0fa'; next_md5 text := 'b98672bc8d8ec0169c1f6f1c8e2a8a79';
 patches jsonb := $own_karkh_patches$[
  {
    "before": "employee_id uuid; project_branch text;",
    "after": "employee_id uuid; project_branch text; project_creator uuid;"
  },
  {
    "before": "  if tg_table_name='projects' then project_branch:=public.effective_project_branch(new.branch,new.governorate,new.governorate_office);\n  else select public.effective_project_branch(branch,governorate,governorate_office) into project_branch from public.projects\n    where id=(current_row->>'project_id')::uuid; end if;",
    "after": "  if tg_table_name='projects' then\n    project_branch:=public.effective_project_branch(new.branch,new.governorate,new.governorate_office);\n    project_creator:=new.created_by;\n  else select public.effective_project_branch(branch,governorate,governorate_office),created_by\n    into project_branch,project_creator from public.projects\n    where id=(current_row->>'project_id')::uuid; end if;"
  },
  {
    "before": "    if not public.employee_can_access_project_branch(employee_id,project_branch) then",
    "after": "    if not (public.employee_can_access_project_branch(employee_id,project_branch)\n      or public.employee_can_access_own_karkh_project(employee_id,project_branch,project_creator)) then"
  }
]$own_karkh_patches$::jsonb;
 source text; definition text; original_source text; change jsonb;
begin
 select prosrc,pg_get_functiondef(oid) into source,definition from pg_proc where oid=to_regprocedure(signature);
 if md5(source)=next_md5 then return; end if;
 if source is null or md5(source)<>previous_md5 then raise exception 'Unreviewed own-Karkh function: %',signature; end if;
 original_source:=source;
 for change in select value from jsonb_array_elements(patches) loop
  if cardinality(string_to_array(source,change->>'before'))<>2 then raise exception 'Ambiguous own-Karkh patch: %',signature; end if;
  source:=replace(source,change->>'before',change->>'after');
 end loop;
 if md5(source)<>next_md5 then raise exception 'Unexpected own-Karkh patch digest: %',signature; end if;
 if cardinality(string_to_array(definition,original_source))<>2 then raise exception 'Ambiguous own-Karkh definition: %',signature; end if;
 execute replace(definition,original_source,source);
end;
$own_karkh_patch$;
-- end-own-karkh-patch

-- own-karkh-patch: public.sales_notification_recipients(uuid) ccd5ab1dac8a597275e8faca3752d4e5 8dd6846e7936318f40e0ebb599bc25ba
do $own_karkh_patch$
declare signature text := 'public.sales_notification_recipients(uuid)';
 previous_md5 text := 'ccd5ab1dac8a597275e8faca3752d4e5'; next_md5 text := '8dd6846e7936318f40e0ebb599bc25ba';
 patches jsonb := $own_karkh_patches$[
  {
    "before": "      and public.project_branch_matches_employee(employee.branch,public.effective_project_branch(project.branch,project.governorate,project.governorate_office))",
    "after": "      and (public.project_branch_matches_employee(employee.branch,public.effective_project_branch(project.branch,project.governorate,project.governorate_office))\n        or public.employee_can_access_own_karkh_project(employee.id,project.branch,project.created_by))"
  }
]$own_karkh_patches$::jsonb;
 source text; definition text; original_source text; change jsonb;
begin
 select prosrc,pg_get_functiondef(oid) into source,definition from pg_proc where oid=to_regprocedure(signature);
 if md5(source)=next_md5 then return; end if;
 if source is null or md5(source)<>previous_md5 then raise exception 'Unreviewed own-Karkh function: %',signature; end if;
 original_source:=source;
 for change in select value from jsonb_array_elements(patches) loop
  if cardinality(string_to_array(source,change->>'before'))<>2 then raise exception 'Ambiguous own-Karkh patch: %',signature; end if;
  source:=replace(source,change->>'before',change->>'after');
 end loop;
 if md5(source)<>next_md5 then raise exception 'Unexpected own-Karkh patch digest: %',signature; end if;
 if cardinality(string_to_array(definition,original_source))<>2 then raise exception 'Ambiguous own-Karkh definition: %',signature; end if;
 execute replace(definition,original_source,source);
end;
$own_karkh_patch$;
-- end-own-karkh-patch

-- own-karkh-patch: public.deliver_due_follow_up_notifications() f80e0826f840c85d64c50f76344c4fc7 b26fb3f8dce8843f52d43aa6a9624845
do $own_karkh_patch$
declare signature text := 'public.deliver_due_follow_up_notifications()';
 previous_md5 text := 'f80e0826f840c85d64c50f76344c4fc7'; next_md5 text := 'b26fb3f8dce8843f52d43aa6a9624845';
 patches jsonb := $own_karkh_patches$[
  {
    "before": "        and public.employee_can_access_project_branch(employee.id,public.effective_project_branch(p.branch,p.governorate,p.governorate_office))",
    "after": "        and (public.employee_can_access_project_branch(employee.id,public.effective_project_branch(p.branch,p.governorate,p.governorate_office))\n          or public.employee_can_access_own_karkh_project(employee.id,p.branch,p.created_by))"
  },
  {
    "before": "    and public.employee_can_access_project_branch(employee.id,public.effective_project_branch(p.branch,p.governorate,p.governorate_office))",
    "after": "    and (public.employee_can_access_project_branch(employee.id,public.effective_project_branch(p.branch,p.governorate,p.governorate_office))\n      or public.employee_can_access_own_karkh_project(employee.id,p.branch,p.created_by))"
  }
]$own_karkh_patches$::jsonb;
 source text; definition text; original_source text; change jsonb;
begin
 select prosrc,pg_get_functiondef(oid) into source,definition from pg_proc where oid=to_regprocedure(signature);
 if md5(source)=next_md5 then return; end if;
 if source is null or md5(source)<>previous_md5 then raise exception 'Unreviewed own-Karkh function: %',signature; end if;
 original_source:=source;
 for change in select value from jsonb_array_elements(patches) loop
  if cardinality(string_to_array(source,change->>'before'))<>2 then raise exception 'Ambiguous own-Karkh patch: %',signature; end if;
  source:=replace(source,change->>'before',change->>'after');
 end loop;
 if md5(source)<>next_md5 then raise exception 'Unexpected own-Karkh patch digest: %',signature; end if;
 if cardinality(string_to_array(definition,original_source))<>2 then raise exception 'Ambiguous own-Karkh definition: %',signature; end if;
 execute replace(definition,original_source,source);
end;
$own_karkh_patch$;
-- end-own-karkh-patch

create or replace trigger profiles_protect_indoor_own_karkh_projects
before insert or update of indoor_own_karkh_projects on public.profiles
for each row execute function public.protect_indoor_own_karkh_projects();

revoke all on function public.employee_can_access_own_karkh_project(uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.employee_can_access_own_karkh_project(uuid,text,uuid) to service_role;
revoke all on function public.protect_indoor_own_karkh_projects() from public,anon,authenticated;
grant execute on function public.protect_indoor_own_karkh_projects() to service_role;
revoke all on function public.indoor_own_karkh_projects_ready() from public,anon,authenticated;
grant execute on function public.indoor_own_karkh_projects_ready() to service_role;

notify pgrst,'reload schema';
commit;
