begin;

-- Install inactive. Only a separate guarded activation enables the new series.

do $shared_reference_baseline$
declare item record; installed text;
begin
 for item in select * from (values
  ('public.assign_indoor_project_branch()','28889b886bfbcbf567c69baced56220d','e9fc9fbd308dca15a7b04a829f74b809'),
  ('public.advance_sales_flow(uuid,text,integer,jsonb,uuid)','b323f6371fb6f96fefab22a7f8a242f3','05903e154bd849ee1555fbe5728d2f03'),
  ('public.update_agreement_contract(uuid,integer,jsonb,jsonb,text,uuid)','3395e5485c1ba3a6addce9defc5c67c3','dc75e2506462e6b90c02a3d142ad089e'),
  ('public.create_contract_document_revision(uuid,integer,uuid)','1e81d944302e03108a1e91cfefc0ecef','f95717a6f08b05cb12e3d6d0632b5fe4'),
  ('public.create_contract_scope_addition(uuid,integer,uuid,jsonb,uuid)','a41d673f25edd27f2377fd757bc66ed6','bef63403eb1cd0813e873d5a9d2f4c90'),
  ('public.create_skylight_removal_revision(uuid,integer,uuid,uuid[],jsonb,uuid)','fc6a108d52ff089bf4e79364ae12a5ed','4dd1d4d8df2d835c5f9dfcf2fabc4b1a'),
  ('public.rename_project_client(uuid,uuid,text,text)','8293abd35334d8d43a1cd96a11386bc9','da0b8849955b038f6e33feced15a69d0'),
  ('public.save_skylight_calculation(uuid,uuid,integer,integer,jsonb,uuid)','65276e5ca7f86acd55509681b6564807','7c9b85b67435ea423548a0271a714bae'),
  ('public.complete_skylight_calculation(uuid,uuid,integer,integer,jsonb,uuid,numeric,text)','cc5f1635701841c8d6ef906d7d207e4c','5e33672241d5cf7db473c057c34e9e95'),
  ('public.sync_field_change(uuid,uuid,uuid,text,jsonb,timestamp with time zone,timestamp with time zone)','ba92c63093aeda38bbf5ed6fa4b0e130','1bdc9ae76758355660d692b1ee0742b4'),
  ('public.register_sales_project(uuid,jsonb)','585e9183036ae39788c9d7312ce284eb','a6e2b6389858607f07f3c583aa8c2510'),
  ('public.contract_scope_addition_valid(jsonb,jsonb)','83171915e9cfe02d14717ee9d260c8c0','8f30259e5b38d0bfe1acb5d15054041c'),
  ('public.skylight_removal_contract_valid(jsonb,jsonb)','febd4925d9f617b86d4f323ebdfb1a8e','34030584fd70015df109b172285f5e28'),
  ('public.contract_document_content_valid(jsonb,jsonb,text)','5900a75a9894a05aa9c162e358a48af1','82c0f2658b2a515609fc623061742d42')
 ) reviewed(signature,previous_md5,next_md5) loop
  select md5(prosrc) into installed from pg_proc where oid=to_regprocedure(item.signature);
  if installed is null or installed not in(item.previous_md5,item.next_md5) then raise exception 'Unreviewed shared-reference baseline: %',item.signature; end if;
 end loop;
 for item in select * from (values
  ('public.shared_project_references_enabled()','a27d9de6ccaac44216cd079266f5ea45'),
  ('public.allocate_shared_project_reference(uuid,uuid,text,text,text)','2d620e31bba427191085907e9312d81d'),
  ('public.protect_shared_project_reference()','4bce6c23160d79214a794599f3adc216'),
  ('public.protect_skylight_reference_copy()','405ee68d597aa1d4f707e338be31ea4b'),
  ('public.claim_shared_project_reference_copy(uuid)','c443e713e0f59f976b08f0986403f014'),
  ('public.shared_project_document_number(uuid,integer)','9c96f802d8022503263446719ccdc268'),
  ('public.with_next_shared_reference_copy(uuid,jsonb)','314b6cffdfc86c4e6b22d2506d9434a2'),
  ('public.shared_project_reference_ready()','1c6092325f9d21647bd3edd5f22d7aad')
 ) reviewed(signature,body_md5) loop
  select md5(prosrc) into installed from pg_proc where oid=to_regprocedure(item.signature);
  if installed is not null and installed<>item.body_md5 then raise exception 'Unreviewed shared-reference helper: %',item.signature; end if;
 end loop;
end;
$shared_reference_baseline$;

alter table public.projects add column if not exists reference_scheme text;
alter table public.skylight_calculations add column if not exists reference_copy integer;
alter table public.skylight_calculation_versions add column if not exists reference_copy integer;

create table if not exists public.shared_project_reference_counter (
 reference_scheme text primary key check(reference_scheme='shared-v1'),
 last_sequence bigint not null check(last_sequence between 4051 and 9007199254740991),
 enabled boolean not null default false,
 created_at timestamptz not null default now()
);
insert into public.shared_project_reference_counter(reference_scheme,last_sequence,enabled)
 values('shared-v1',4051,false) on conflict(reference_scheme) do nothing;
create table if not exists public.shared_project_references (
 project_id uuid primary key references public.projects(id) deferrable initially deferred,
 base_reference text not null unique,
 office text not null check(office in('Karkh','Rasafa','Najaf')),
 period text not null check(period ~ '^[0-9]{4}(0[1-9]|1[0-2])$'),
 sequence bigint not null unique check(sequence between 4052 and 9007199254740991),
 current_copy integer not null default 0 check(current_copy>=0),
 created_by uuid not null references public.profiles(id),
 created_at timestamptz not null default now(),
 check(base_reference=(case office when 'Karkh' then 'KH' when 'Rasafa' then 'RA' else 'NAJ' end)||'-'||period||'-'||sequence::text)
);
alter table public.shared_project_reference_counter enable row level security;
alter table public.shared_project_references enable row level security;
revoke all on public.shared_project_reference_counter,public.shared_project_references from public,anon,authenticated,service_role;
grant select on public.shared_project_reference_counter,public.shared_project_references to service_role;

do $shared_reference_constraints$
begin
 if not exists(select 1 from pg_constraint where conrelid='public.projects'::regclass and conname='projects_reference_scheme_valid') then
  alter table public.projects add constraint projects_reference_scheme_valid check(reference_scheme is null or reference_scheme='shared-v1');
 end if;
 if not exists(select 1 from pg_constraint where conrelid='public.skylight_calculations'::regclass and conname='skylight_calculations_reference_copy_valid') then
  alter table public.skylight_calculations add constraint skylight_calculations_reference_copy_valid check(reference_copy is null or reference_copy>=1);
 end if;
 if not exists(select 1 from pg_constraint where conrelid='public.skylight_calculation_versions'::regclass and conname='skylight_calculation_versions_reference_copy_valid') then
  alter table public.skylight_calculation_versions add constraint skylight_calculation_versions_reference_copy_valid check(reference_copy is null or reference_copy>=1);
 end if;
end;
$shared_reference_constraints$;

-- shared-reference-definition: public.shared_project_references_enabled() a27d9de6ccaac44216cd079266f5ea45
CREATE OR REPLACE FUNCTION public.shared_project_references_enabled()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path = public
AS $$
 select coalesce((select enabled from public.shared_project_reference_counter where reference_scheme='shared-v1'),false);
$$;
-- end-shared-reference-definition

-- shared-reference-definition: public.allocate_shared_project_reference(uuid,uuid,text,text,text) 2d620e31bba427191085907e9312d81d
CREATE OR REPLACE FUNCTION public.allocate_shared_project_reference(p_actor uuid,p_project uuid,p_branch text,p_governorate text,p_governorate_office text)
 RETURNS text
 LANGUAGE plpgsql
 VOLATILE SECURITY DEFINER
 SET search_path = public
AS $$
declare employee public.profiles; saved public.shared_project_references; office_name text; prefix text; period_key text; next_serial bigint; enabled_now boolean;
begin
 if p_actor is null or p_project is null or (auth.role()='authenticated' and p_actor is distinct from auth.uid()) then
  raise exception using errcode='42501',message='The actor does not match the authenticated user.';
 end if;
 select * into employee from public.profiles where id=p_actor for share;
 if employee.id is null or employee.is_active is not true or employee.status is distinct from 'Active' then
  raise exception using errcode='42501',message='An active employee is required to allocate a project reference.';
 end if;
 office_name:=case when public.sales_permission_role(employee.role)::text='Indoor Sales' then employee.branch
  else public.effective_project_branch(p_branch,p_governorate,p_governorate_office) end;
 if office_name='Governorates' then office_name:='Karkh'; end if;
 prefix:=case office_name when 'Karkh' then 'KH' when 'Rasafa' then 'RA' when 'Najaf' then 'NAJ' end;
 if prefix is null then raise exception using errcode='22023',message='Choose a supported issuing office before allocating a project reference.'; end if;
 select * into saved from public.shared_project_references where project_id=p_project for update;
 if found then
  if saved.created_by is distinct from p_actor or saved.office is distinct from office_name then
   raise exception using errcode='22023',message='The allocated project reference cannot be reassigned.';
  end if;
  return saved.base_reference;
 end if;
 if exists(select 1 from public.projects where id=p_project) then
  raise exception using errcode='22023',message='Existing projects retain their saved numbering scheme.';
 end if;
 select enabled into enabled_now from public.shared_project_reference_counter where reference_scheme='shared-v1' for update;
 if enabled_now is distinct from true then raise exception using errcode='55000',message='Shared project references are not active.'; end if;
 update public.shared_project_reference_counter set last_sequence=last_sequence+1
  where reference_scheme='shared-v1' and last_sequence<9007199254740991 returning last_sequence into next_serial;
 if next_serial is null then raise exception using errcode='22003',message='The project reference sequence is exhausted.'; end if;
 period_key:=to_char(statement_timestamp() at time zone 'Asia/Baghdad','YYYYMM');
 insert into public.shared_project_references(project_id,base_reference,office,period,sequence,created_by)
 values(p_project,prefix||'-'||period_key||'-'||next_serial::text,office_name,period_key,next_serial,p_actor) returning * into saved;
 return saved.base_reference;
end;
$$;
-- end-shared-reference-definition

-- shared-reference-definition: public.protect_shared_project_reference() 4bce6c23160d79214a794599f3adc216
CREATE OR REPLACE FUNCTION public.protect_shared_project_reference()
 RETURNS trigger
 LANGUAGE plpgsql
 VOLATILE SECURITY DEFINER
 SET search_path = public
AS $$
declare saved public.shared_project_references;
begin
 if tg_op='UPDATE' then
  if old.reference_scheme is not null and row(new.id,new.reference_scheme,new.project_number,new.created_by)
    is distinct from row(old.id,old.reference_scheme,old.project_number,old.created_by) then
   raise exception using errcode='42501',message='The project filing reference is immutable.';
  end if;
  if old.reference_scheme is null and new.reference_scheme is not null then
   raise exception using errcode='42501',message='Existing projects retain their saved numbering scheme.';
  end if;
 end if;
 if new.reference_scheme is null then return new; end if;
 select * into saved from public.shared_project_references where project_id=new.id;
 if new.reference_scheme is distinct from 'shared-v1' or saved.project_id is null
  or saved.base_reference is distinct from new.project_number or saved.created_by is distinct from new.created_by then
  raise exception using errcode='42501',message='Project filing references are assigned by the server.';
 end if;
 return new;
end;
$$;
-- end-shared-reference-definition

-- shared-reference-definition: public.protect_skylight_reference_copy() 405ee68d597aa1d4f707e338be31ea4b
CREATE OR REPLACE FUNCTION public.protect_skylight_reference_copy()
 RETURNS trigger
 LANGUAGE plpgsql
 VOLATILE SECURITY DEFINER
 SET search_path = public
AS $$
declare project_id_value uuid; current_value integer;
begin
 if (tg_op='INSERT' and new.reference_copy is null) or (tg_op='UPDATE' and new.reference_copy is not distinct from old.reference_copy) then return new; end if;
 if auth.role() is distinct from 'service_role' then
  raise exception using errcode='42501',message='Document copy references are assigned by the service.';
 end if;
 if tg_table_name='skylight_calculations' then project_id_value:=new.project_id;
 else select project_id into project_id_value from public.skylight_calculations where id=new.calculation_id; end if;
 select current_copy into current_value from public.shared_project_references where project_id=project_id_value;
 if new.reference_copy is null or new.reference_copy<1 or current_value is null or new.reference_copy>current_value then
  raise exception using errcode='22023',message='The document copy must belong to this project reference.';
 end if;
 return new;
end;
$$;
-- end-shared-reference-definition

-- shared-reference-definition: public.claim_shared_project_reference_copy(uuid) c443e713e0f59f976b08f0986403f014
CREATE OR REPLACE FUNCTION public.claim_shared_project_reference_copy(p_project uuid)
 RETURNS integer
 LANGUAGE plpgsql
 VOLATILE SECURITY DEFINER
 SET search_path = public
AS $$
declare scheme text; allocated integer;
begin
 select reference_scheme into scheme from public.projects where id=p_project for update;
 if not found then raise exception using errcode='22023',message='Project not found.'; end if;
 if scheme is null then return null; end if;
 if scheme is distinct from 'shared-v1' then raise exception using errcode='22023',message='Unsupported project reference scheme.'; end if;
 update public.shared_project_references set current_copy=current_copy+1
  where project_id=p_project and current_copy<2147483647 returning current_copy into allocated;
 if allocated is null then raise exception using errcode='22003',message='The project copy sequence is missing or exhausted.'; end if;
 return allocated;
end;
$$;
-- end-shared-reference-definition

-- shared-reference-definition: public.shared_project_document_number(uuid,integer) 9c96f802d8022503263446719ccdc268
CREATE OR REPLACE FUNCTION public.shared_project_document_number(p_project uuid,p_copy integer)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path = public
AS $$
declare saved public.shared_project_references;
begin
 select * into saved from public.shared_project_references where project_id=p_project;
 if not found or p_copy is null or p_copy<1 or p_copy>saved.current_copy then
  raise exception using errcode='22023',message='Invalid document copy for this project reference.';
 end if;
 return saved.base_reference||case when p_copy=1 then '' else '-R'||p_copy::text end;
end;
$$;
-- end-shared-reference-definition

-- shared-reference-definition: public.with_next_shared_reference_copy(uuid,jsonb) 314b6cffdfc86c4e6b22d2506d9434a2
CREATE OR REPLACE FUNCTION public.with_next_shared_reference_copy(p_project uuid,p_document jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 VOLATILE SECURITY DEFINER
 SET search_path = public
AS $$
declare next_copy integer;
begin
 if not exists(select 1 from public.projects where id=p_project and reference_scheme='shared-v1') then return p_document; end if;
 if jsonb_typeof(p_document) is distinct from 'object' then raise exception using errcode='22023',message='A document snapshot is required.'; end if;
 next_copy:=public.claim_shared_project_reference_copy(p_project);
 return p_document||jsonb_build_object('referenceCopy',next_copy,'number',public.shared_project_document_number(p_project,next_copy));
end;
$$;
-- end-shared-reference-definition

-- shared-reference-definition: public.shared_project_reference_ready() 1c6092325f9d21647bd3edd5f22d7aad
CREATE OR REPLACE FUNCTION public.shared_project_reference_ready()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path = public
AS $$
 select exists(select 1 from public.shared_project_reference_counter where reference_scheme='shared-v1' and last_sequence>=4051)
  and exists(select 1 from information_schema.columns where table_schema='public' and table_name='projects' and column_name='reference_scheme')
  and exists(select 1 from pg_trigger where tgrelid='public.projects'::regclass and tgname='projects_guard_shared_reference' and tgenabled='O')
  and not exists(select 1 from (values
   ('public.assign_indoor_project_branch()','e9fc9fbd308dca15a7b04a829f74b809'),
   ('public.advance_sales_flow(uuid,text,integer,jsonb,uuid)','05903e154bd849ee1555fbe5728d2f03'),
   ('public.update_agreement_contract(uuid,integer,jsonb,jsonb,text,uuid)','dc75e2506462e6b90c02a3d142ad089e'),
   ('public.create_contract_document_revision(uuid,integer,uuid)','f95717a6f08b05cb12e3d6d0632b5fe4'),
   ('public.create_contract_scope_addition(uuid,integer,uuid,jsonb,uuid)','bef63403eb1cd0813e873d5a9d2f4c90'),
   ('public.create_skylight_removal_revision(uuid,integer,uuid,uuid[],jsonb,uuid)','4dd1d4d8df2d835c5f9dfcf2fabc4b1a'),
   ('public.rename_project_client(uuid,uuid,text,text)','da0b8849955b038f6e33feced15a69d0'),
   ('public.save_skylight_calculation(uuid,uuid,integer,integer,jsonb,uuid)','7c9b85b67435ea423548a0271a714bae'),
   ('public.complete_skylight_calculation(uuid,uuid,integer,integer,jsonb,uuid,numeric,text)','5e33672241d5cf7db473c057c34e9e95'),
   ('public.sync_field_change(uuid,uuid,uuid,text,jsonb,timestamp with time zone,timestamp with time zone)','1bdc9ae76758355660d692b1ee0742b4'),
   ('public.register_sales_project(uuid,jsonb)','a6e2b6389858607f07f3c583aa8c2510'),
   ('public.contract_scope_addition_valid(jsonb,jsonb)','8f30259e5b38d0bfe1acb5d15054041c'),
   ('public.skylight_removal_contract_valid(jsonb,jsonb)','34030584fd70015df109b172285f5e28'),
   ('public.contract_document_content_valid(jsonb,jsonb,text)','82c0f2658b2a515609fc623061742d42')
  ) reviewed(signature,body_md5) left join pg_proc p on p.oid=to_regprocedure(reviewed.signature)
   where p.oid is null or md5(p.prosrc)<>reviewed.body_md5);
$$;
-- end-shared-reference-definition

-- shared-reference-patch: public.assign_indoor_project_branch() 28889b886bfbcbf567c69baced56220d e9fc9fbd308dca15a7b04a829f74b809
do $shared_reference_patch$
declare signature text:='public.assign_indoor_project_branch()'; previous_md5 text:='28889b886bfbcbf567c69baced56220d'; next_md5 text:='e9fc9fbd308dca15a7b04a829f74b809';
 patches jsonb := $shared_reference_patches$[
  {
    "before": "  if public.sales_permission_role(creator.role)='Indoor Sales' then new.original_creator_role:=creator.role; end if;\n  return new;",
    "after": "  if public.sales_permission_role(creator.role)='Indoor Sales' then new.original_creator_role:=creator.role; end if;\n  if public.shared_project_references_enabled() then\n    new.project_number:=public.allocate_shared_project_reference(creator.id,new.id,new.branch,new.governorate,new.governorate_office);\n    new.reference_scheme:='shared-v1';\n  elsif new.reference_scheme is not null then\n    raise exception using errcode='22023',message='Project filing references are assigned by the server.';\n  end if;\n  return new;"
  }
]$shared_reference_patches$::jsonb;
 source text; definition text; original_source text; change jsonb;
begin
 select prosrc,pg_get_functiondef(oid) into source,definition from pg_proc where oid=to_regprocedure(signature);
 if md5(source)=next_md5 then return; end if;
 if source is null or md5(source)<>previous_md5 then raise exception 'Unreviewed shared-reference function: %',signature; end if;
 original_source:=source;
 for change in select value from jsonb_array_elements(patches) loop
  if cardinality(string_to_array(source,change->>'before'))<>2 then raise exception 'Ambiguous shared-reference patch: %',signature; end if;
  source:=replace(source,change->>'before',change->>'after');
 end loop;
 if md5(source)<>next_md5 then raise exception 'Unexpected shared-reference patch digest: %',signature; end if;
 if cardinality(string_to_array(definition,original_source))<>2 then raise exception 'Ambiguous shared-reference definition: %',signature; end if;
 execute replace(definition,original_source,source);
end;
$shared_reference_patch$;
-- end-shared-reference-patch

-- shared-reference-patch: public.advance_sales_flow(uuid,text,integer,jsonb,uuid) b323f6371fb6f96fefab22a7f8a242f3 05903e154bd849ee1555fbe5728d2f03
do $shared_reference_patch$
declare signature text:='public.advance_sales_flow(uuid,text,integer,jsonb,uuid)'; previous_md5 text:='b323f6371fb6f96fefab22a7f8a242f3'; next_md5 text:='05903e154bd849ee1555fbe5728d2f03';
 patches jsonb := $shared_reference_patches$[
  {
    "before": "quote_version integer; opening_quantity numeric;",
    "after": "quote_version integer; opening_quantity numeric; shared_copy integer; shared_contract jsonb;"
  },
  {
    "before": "  quote_version=coalesce((f.quotation->>'version')::integer,case when f.project_id is null then (select coalesce(max(history.version),0) from public.quotation_revisions history where history.project_id=p_project) else 1 end)+1;",
    "after": "  if project.reference_scheme='shared-v1' then\n   if f.quotation is not null and project.additional_openings_state is null\n    and f.quotation-array['version','preparedBy','createdAt','referenceCopy','number']\n      is not distinct from p_payload-array['version','preparedBy','createdAt','referenceCopy','number'] then\n    return f;\n   end if;\n   p_payload:=public.with_next_shared_reference_copy(p_project,p_payload-array['referenceCopy','number']);\n  end if;\n  quote_version=coalesce((f.quotation->>'version')::integer,case when f.project_id is null then (select coalesce(max(history.version),0) from public.quotation_revisions history where history.project_id=p_project) else 1 end)+1;"
  },
  {
    "before": "  update sales_workflows set stage='contract',revision=revision+1,contract=p_payload || jsonb_build_object('quotation',f.quotation,'approvedAt',f.approved_at),updated_at=now() where project_id=p_project;",
    "after": "  if project.reference_scheme='shared-v1' then\n   if jsonb_typeof(f.quotation->'referenceCopy') is distinct from 'number'\n    or (f.quotation->>'referenceCopy')::numeric<>trunc((f.quotation->>'referenceCopy')::numeric)\n    or (f.quotation->>'referenceCopy')::numeric not between 1 and 2147483647 then\n    raise exception using errcode='22023',message='Save the shared-reference quotation before generating its contract.';\n   end if;\n   shared_copy:=(f.quotation->>'referenceCopy')::integer;\n   if not ((p_payload->>'number' is not distinct from public.shared_project_document_number(p_project,shared_copy)\n       and p_payload->'referenceCopy' is not distinct from f.quotation->'referenceCopy')\n     or (jsonb_typeof(f.contract) is not distinct from 'object' and p_payload->>'number' is not distinct from f.contract->>'number'\n       and p_payload->'referenceCopy' is not distinct from f.contract->'referenceCopy'))\n    or p_payload->>'branch' is distinct from (select office from public.shared_project_references where project_id=p_project)\n    or p_payload#>>'{project,number}' is distinct from project.project_number\n    or p_payload#>>'{project,reference_scheme}' is distinct from project.reference_scheme then\n    raise exception using errcode='22023',message='Contract reference must match its approved quotation and issuing office.';\n   end if;\n   if jsonb_typeof(f.contract)='object' then\n    if f.signed_at is not null or f.evidence is not null or f.accepted_at is not null or f.accepted_by is not null then\n     raise exception using errcode='42501',message='Signed contracts cannot be changed.';\n    end if;\n    if (p_payload||jsonb_build_object('quotation',f.quotation,'approvedAt',f.approved_at))\n      -array['number','referenceCopy','createdAt','createdBy','approvedAt']\n      is not distinct from f.contract-array['number','referenceCopy','createdAt','createdBy','approvedAt'] then\n     return f;\n    end if;\n    p_payload:=public.with_next_shared_reference_copy(p_project,p_payload);\n   end if;\n  end if;\n  update sales_workflows set stage='contract',revision=revision+1,contract=p_payload || jsonb_build_object('quotation',f.quotation,'approvedAt',f.approved_at),updated_at=now() where project_id=p_project;"
  },
  {
    "before": "  insert into public.contract_template_corrections(\n   project_id,workflow_revision,previous_contract,replacement_contract,corrected_by\n  ) values (",
    "after": "  if project.reference_scheme='shared-v1' then\n   shared_contract:=public.with_next_shared_reference_copy(p_project,\n    jsonb_set(jsonb_set(f.contract,'{template}',p_payload->'template'),'{terms}',p_payload->'terms'));\n  end if;\n  insert into public.contract_template_corrections(\n   project_id,workflow_revision,previous_contract,replacement_contract,corrected_by\n  ) values ("
  },
  {
    "before": "   jsonb_set(jsonb_set(f.contract,'{template}',p_payload->'template'),'{terms}',p_payload->'terms'),p_actor\n  );\n  update public.sales_workflows set\n   contract=jsonb_set(jsonb_set(f.contract,'{template}',p_payload->'template'),'{terms}',p_payload->'terms'),",
    "after": "   case when project.reference_scheme='shared-v1' then shared_contract\n    else jsonb_set(jsonb_set(f.contract,'{template}',p_payload->'template'),'{terms}',p_payload->'terms') end,p_actor\n  );\n  update public.sales_workflows set\n   contract=case when project.reference_scheme='shared-v1' then shared_contract\n    else jsonb_set(jsonb_set(f.contract,'{template}',p_payload->'template'),'{terms}',p_payload->'terms') end,"
  }
]$shared_reference_patches$::jsonb;
 source text; definition text; original_source text; change jsonb;
begin
 select prosrc,pg_get_functiondef(oid) into source,definition from pg_proc where oid=to_regprocedure(signature);
 if md5(source)=next_md5 then return; end if;
 if source is null or md5(source)<>previous_md5 then raise exception 'Unreviewed shared-reference function: %',signature; end if;
 original_source:=source;
 for change in select value from jsonb_array_elements(patches) loop
  if cardinality(string_to_array(source,change->>'before'))<>2 then raise exception 'Ambiguous shared-reference patch: %',signature; end if;
  source:=replace(source,change->>'before',change->>'after');
 end loop;
 if md5(source)<>next_md5 then raise exception 'Unexpected shared-reference patch digest: %',signature; end if;
 if cardinality(string_to_array(definition,original_source))<>2 then raise exception 'Ambiguous shared-reference definition: %',signature; end if;
 execute replace(definition,original_source,source);
end;
$shared_reference_patch$;
-- end-shared-reference-patch

-- shared-reference-patch: public.update_agreement_contract(uuid,integer,jsonb,jsonb,text,uuid) 3395e5485c1ba3a6addce9defc5c67c3 dc75e2506462e6b90c02a3d142ad089e
do $shared_reference_patch$
declare signature text:='public.update_agreement_contract(uuid,integer,jsonb,jsonb,text,uuid)'; previous_md5 text:='3395e5485c1ba3a6addce9defc5c67c3'; next_md5 text:='dc75e2506462e6b90c02a3d142ad089e';
 patches jsonb := $shared_reference_patches$[
  {
    "before": " replacement:=flow.contract||jsonb_build_object('template',p_template,'terms',p_terms,'agreement2027',p_agreement);",
    "after": " replacement:=flow.contract||jsonb_build_object('template',p_template,'terms',p_terms,'agreement2027',p_agreement);\n if project.reference_scheme='shared-v1' then\n  if replacement is not distinct from flow.contract then return flow; end if;\n  replacement:=public.with_next_shared_reference_copy(p_project,replacement);\n end if;"
  }
]$shared_reference_patches$::jsonb;
 source text; definition text; original_source text; change jsonb;
begin
 select prosrc,pg_get_functiondef(oid) into source,definition from pg_proc where oid=to_regprocedure(signature);
 if md5(source)=next_md5 then return; end if;
 if source is null or md5(source)<>previous_md5 then raise exception 'Unreviewed shared-reference function: %',signature; end if;
 original_source:=source;
 for change in select value from jsonb_array_elements(patches) loop
  if cardinality(string_to_array(source,change->>'before'))<>2 then raise exception 'Ambiguous shared-reference patch: %',signature; end if;
  source:=replace(source,change->>'before',change->>'after');
 end loop;
 if md5(source)<>next_md5 then raise exception 'Unexpected shared-reference patch digest: %',signature; end if;
 if cardinality(string_to_array(definition,original_source))<>2 then raise exception 'Ambiguous shared-reference definition: %',signature; end if;
 execute replace(definition,original_source,source);
end;
$shared_reference_patch$;
-- end-shared-reference-patch

-- shared-reference-patch: public.create_contract_document_revision(uuid,integer,uuid) 1e81d944302e03108a1e91cfefc0ecef f95717a6f08b05cb12e3d6d0632b5fe4
do $shared_reference_patch$
declare signature text:='public.create_contract_document_revision(uuid,integer,uuid)'; previous_md5 text:='1e81d944302e03108a1e91cfefc0ecef'; next_md5 text:='f95717a6f08b05cb12e3d6d0632b5fe4';
 patches jsonb := $shared_reference_patches$[
  {
    "before": " replacement:=(flow.contract-'approvedAt')||jsonb_build_object('number',flow.contract->>'number'||'-R'||next_number,'createdAt',now(),'createdBy',p_actor);",
    "after": " replacement:=(flow.contract-'approvedAt')||jsonb_build_object('number',flow.contract->>'number'||'-R'||next_number,'createdAt',now(),'createdBy',p_actor);\n if site.reference_scheme='shared-v1' then\n  replacement:=public.with_next_shared_reference_copy(p_project,replacement);\n end if;"
  }
]$shared_reference_patches$::jsonb;
 source text; definition text; original_source text; change jsonb;
begin
 select prosrc,pg_get_functiondef(oid) into source,definition from pg_proc where oid=to_regprocedure(signature);
 if md5(source)=next_md5 then return; end if;
 if source is null or md5(source)<>previous_md5 then raise exception 'Unreviewed shared-reference function: %',signature; end if;
 original_source:=source;
 for change in select value from jsonb_array_elements(patches) loop
  if cardinality(string_to_array(source,change->>'before'))<>2 then raise exception 'Ambiguous shared-reference patch: %',signature; end if;
  source:=replace(source,change->>'before',change->>'after');
 end loop;
 if md5(source)<>next_md5 then raise exception 'Unexpected shared-reference patch digest: %',signature; end if;
 if cardinality(string_to_array(definition,original_source))<>2 then raise exception 'Ambiguous shared-reference definition: %',signature; end if;
 execute replace(definition,original_source,source);
end;
$shared_reference_patch$;
-- end-shared-reference-patch

-- shared-reference-patch: public.create_contract_scope_addition(uuid,integer,uuid,jsonb,uuid) a41d673f25edd27f2377fd757bc66ed6 bef63403eb1cd0813e873d5a9d2f4c90
do $shared_reference_patch$
declare signature text:='public.create_contract_scope_addition(uuid,integer,uuid,jsonb,uuid)'; previous_md5 text:='a41d673f25edd27f2377fd757bc66ed6'; next_md5 text:='bef63403eb1cd0813e873d5a9d2f4c90';
 patches jsonb := $shared_reference_patches$[
  {
    "before": " replacement:=p_contract||jsonb_build_object('number',flow.contract->>'number'||'-R'||next_number);",
    "after": " replacement:=p_contract||jsonb_build_object('number',flow.contract->>'number'||'-R'||next_number);\n if site.reference_scheme='shared-v1' then\n  replacement:=public.with_next_shared_reference_copy(p_project,replacement);\n end if;"
  }
]$shared_reference_patches$::jsonb;
 source text; definition text; original_source text; change jsonb;
begin
 select prosrc,pg_get_functiondef(oid) into source,definition from pg_proc where oid=to_regprocedure(signature);
 if md5(source)=next_md5 then return; end if;
 if source is null or md5(source)<>previous_md5 then raise exception 'Unreviewed shared-reference function: %',signature; end if;
 original_source:=source;
 for change in select value from jsonb_array_elements(patches) loop
  if cardinality(string_to_array(source,change->>'before'))<>2 then raise exception 'Ambiguous shared-reference patch: %',signature; end if;
  source:=replace(source,change->>'before',change->>'after');
 end loop;
 if md5(source)<>next_md5 then raise exception 'Unexpected shared-reference patch digest: %',signature; end if;
 if cardinality(string_to_array(definition,original_source))<>2 then raise exception 'Ambiguous shared-reference definition: %',signature; end if;
 execute replace(definition,original_source,source);
end;
$shared_reference_patch$;
-- end-shared-reference-patch

-- shared-reference-patch: public.create_skylight_removal_revision(uuid,integer,uuid,uuid[],jsonb,uuid) fc6a108d52ff089bf4e79364ae12a5ed 4dd1d4d8df2d835c5f9dfcf2fabc4b1a
do $shared_reference_patch$
declare signature text:='public.create_skylight_removal_revision(uuid,integer,uuid,uuid[],jsonb,uuid)'; previous_md5 text:='fc6a108d52ff089bf4e79364ae12a5ed'; next_md5 text:='4dd1d4d8df2d835c5f9dfcf2fabc4b1a';
 patches jsonb := $shared_reference_patches$[
  {
    "before": " replacement:=p_contract||jsonb_build_object('number',flow.contract->>'number'||'-R'||next_number);",
    "after": " replacement:=p_contract||jsonb_build_object('number',flow.contract->>'number'||'-R'||next_number);\n if site.reference_scheme='shared-v1' then\n  replacement:=public.with_next_shared_reference_copy(p_project,replacement);\n end if;"
  }
]$shared_reference_patches$::jsonb;
 source text; definition text; original_source text; change jsonb;
begin
 select prosrc,pg_get_functiondef(oid) into source,definition from pg_proc where oid=to_regprocedure(signature);
 if md5(source)=next_md5 then return; end if;
 if source is null or md5(source)<>previous_md5 then raise exception 'Unreviewed shared-reference function: %',signature; end if;
 original_source:=source;
 for change in select value from jsonb_array_elements(patches) loop
  if cardinality(string_to_array(source,change->>'before'))<>2 then raise exception 'Ambiguous shared-reference patch: %',signature; end if;
  source:=replace(source,change->>'before',change->>'after');
 end loop;
 if md5(source)<>next_md5 then raise exception 'Unexpected shared-reference patch digest: %',signature; end if;
 if cardinality(string_to_array(definition,original_source))<>2 then raise exception 'Ambiguous shared-reference definition: %',signature; end if;
 execute replace(definition,original_source,source);
end;
$shared_reference_patch$;
-- end-shared-reference-patch

-- shared-reference-patch: public.rename_project_client(uuid,uuid,text,text) 8293abd35334d8d43a1cd96a11386bc9 da0b8849955b038f6e33feced15a69d0
do $shared_reference_patch$
declare signature text:='public.rename_project_client(uuid,uuid,text,text)'; previous_md5 text:='8293abd35334d8d43a1cd96a11386bc9'; next_md5 text:='da0b8849955b038f6e33feced15a69d0';
 patches jsonb := $shared_reference_patches$[
  {
    "before": "scope_revision_source jsonb; scope_revision_signed_at timestamptz; latest_scope public.contract_document_revisions;",
    "after": "scope_revision_source jsonb; scope_revision_signed_at timestamptz; latest_scope public.contract_document_revisions; shared_unsigned_copy integer;"
  },
  {
    "before": "  renamed_project:=case when site.id=p_project",
    "after": "  shared_unsigned_copy:=null;\n  renamed_project:=case when site.id=p_project"
  },
  {
    "before": "   if not is_executed and contract_changed then\n    insert into public.contract_template_corrections",
    "after": "   if not is_executed and contract_changed then\n    if site.reference_scheme='shared-v1' then\n     corrected_contract:=public.with_next_shared_reference_copy(site.id,corrected_contract);\n     shared_unsigned_copy:=(corrected_contract->>'referenceCopy')::integer;\n    end if;\n    insert into public.contract_template_corrections"
  },
  {
    "before": "    update public.sales_workflows set contract=corrected_contract,revision=revision+1,updated_at=now() where project_id=site.id returning * into flow;\n   end if;",
    "after": "    update public.sales_workflows set contract=corrected_contract,revision=revision+1,updated_at=now() where project_id=site.id returning * into flow;\n    if site.reference_scheme='shared-v1' then scope_revision_source:=flow.contract; end if;\n   end if;"
  },
  {
    "before": "   if needs_copy then\n",
    "after": "   if site.reference_scheme='shared-v1' and has_latest\n    and site.project_name is not distinct from renamed_project and customer.client_name is not distinct from renamed_client\n    and latest.contract-array['number','createdAt','createdBy','approvedAt','referenceCopy']\n      is not distinct from candidate-array['number','createdAt','createdBy','approvedAt','referenceCopy'] then\n    needs_copy:=false;\n   end if;\n   if needs_copy then\n"
  },
  {
    "before": "    candidate:=candidate||jsonb_build_object('number',flow.contract->>'number'||'-R'||next_document,'createdAt',now(),'createdBy',p_actor);",
    "after": "    candidate:=candidate||jsonb_build_object('number',flow.contract->>'number'||'-R'||next_document,'createdAt',now(),'createdBy',p_actor);\n    if site.reference_scheme='shared-v1' then\n     if shared_unsigned_copy is not null then\n      candidate:=candidate||jsonb_build_object('referenceCopy',shared_unsigned_copy,'number',public.shared_project_document_number(site.id,shared_unsigned_copy));\n     else candidate:=public.with_next_shared_reference_copy(site.id,candidate); end if;\n    end if;"
  }
]$shared_reference_patches$::jsonb;
 source text; definition text; original_source text; change jsonb;
begin
 select prosrc,pg_get_functiondef(oid) into source,definition from pg_proc where oid=to_regprocedure(signature);
 if md5(source)=next_md5 then return; end if;
 if source is null or md5(source)<>previous_md5 then raise exception 'Unreviewed shared-reference function: %',signature; end if;
 original_source:=source;
 for change in select value from jsonb_array_elements(patches) loop
  if cardinality(string_to_array(source,change->>'before'))<>2 then raise exception 'Ambiguous shared-reference patch: %',signature; end if;
  source:=replace(source,change->>'before',change->>'after');
 end loop;
 if md5(source)<>next_md5 then raise exception 'Unexpected shared-reference patch digest: %',signature; end if;
 if cardinality(string_to_array(definition,original_source))<>2 then raise exception 'Ambiguous shared-reference definition: %',signature; end if;
 execute replace(definition,original_source,source);
end;
$shared_reference_patch$;
-- end-shared-reference-patch

-- shared-reference-patch: public.save_skylight_calculation(uuid,uuid,integer,integer,jsonb,uuid) 65276e5ca7f86acd55509681b6564807 7c9b85b67435ea423548a0271a714bae
do $shared_reference_patch$
declare signature text:='public.save_skylight_calculation(uuid,uuid,integer,integer,jsonb,uuid)'; previous_md5 text:='65276e5ca7f86acd55509681b6564807'; next_md5 text:='7c9b85b67435ea423548a0271a714bae';
 patches jsonb := $shared_reference_patches$[
  {
    "before": "  select * into job from public.skylight_calculations where project_id=p_project and opening_id=p_opening for update;",
    "after": "  if exists(select 1 from public.projects where id=p_project and reference_scheme='shared-v1') then\n    perform 1 from public.projects where id=p_project for update;\n  end if;\n  select * into job from public.skylight_calculations where project_id=p_project and opening_id=p_opening for update;"
  },
  {
    "before": "  update public.skylight_calculations set status='draft',snapshot=p_snapshot,engine_version=p_snapshot->>'engineVersion',revision=revision+1,updated_at=now()",
    "after": "  if exists(select 1 from public.projects where id=p_project and reference_scheme='shared-v1') then\n    if job.status='draft' and job.snapshot is not distinct from p_snapshot then return job; end if;\n    job.reference_copy:=public.claim_shared_project_reference_copy(p_project);\n  end if;\n  update public.skylight_calculations set status='draft',snapshot=p_snapshot,engine_version=p_snapshot->>'engineVersion',reference_copy=job.reference_copy,revision=revision+1,updated_at=now()"
  },
  {
    "before": "  insert into public.skylight_calculation_versions(calculation_id,revision,request_cycle,status,snapshot,engine_version,recorded_by)\n    values(job.id,job.revision,job.request_cycle,'draft',p_snapshot,p_snapshot->>'engineVersion',p_actor);",
    "after": "  insert into public.skylight_calculation_versions(calculation_id,revision,request_cycle,status,snapshot,engine_version,recorded_by,reference_copy)\n    values(job.id,job.revision,job.request_cycle,'draft',p_snapshot,p_snapshot->>'engineVersion',p_actor,job.reference_copy);"
  }
]$shared_reference_patches$::jsonb;
 source text; definition text; original_source text; change jsonb;
begin
 select prosrc,pg_get_functiondef(oid) into source,definition from pg_proc where oid=to_regprocedure(signature);
 if md5(source)=next_md5 then return; end if;
 if source is null or md5(source)<>previous_md5 then raise exception 'Unreviewed shared-reference function: %',signature; end if;
 original_source:=source;
 for change in select value from jsonb_array_elements(patches) loop
  if cardinality(string_to_array(source,change->>'before'))<>2 then raise exception 'Ambiguous shared-reference patch: %',signature; end if;
  source:=replace(source,change->>'before',change->>'after');
 end loop;
 if md5(source)<>next_md5 then raise exception 'Unexpected shared-reference patch digest: %',signature; end if;
 if cardinality(string_to_array(definition,original_source))<>2 then raise exception 'Ambiguous shared-reference definition: %',signature; end if;
 execute replace(definition,original_source,source);
end;
$shared_reference_patch$;
-- end-shared-reference-patch

-- shared-reference-patch: public.complete_skylight_calculation(uuid,uuid,integer,integer,jsonb,uuid,numeric,text) cc5f1635701841c8d6ef906d7d207e4c 5e33672241d5cf7db473c057c34e9e95
do $shared_reference_patch$
declare signature text:='public.complete_skylight_calculation(uuid,uuid,integer,integer,jsonb,uuid,numeric,text)'; previous_md5 text:='cc5f1635701841c8d6ef906d7d207e4c'; next_md5 text:='5e33672241d5cf7db473c057c34e9e95';
 patches jsonb := $shared_reference_patches$[
  {
    "before": "  select * into job from public.skylight_calculations where project_id=p_project and opening_id=p_opening for update;",
    "after": "  if site.reference_scheme='shared-v1' then\n    perform 1 from public.projects where id=p_project for update;\n  end if;\n  select * into job from public.skylight_calculations where project_id=p_project and opening_id=p_opening for update;"
  },
  {
    "before": "  update public.skylight_calculations set status='completed',snapshot=p_snapshot,selling_price_iqd=p_selling_price_iqd,",
    "after": "  if site.reference_scheme='shared-v1' then\n    job.reference_copy:=public.claim_shared_project_reference_copy(p_project);\n  end if;\n  update public.skylight_calculations set status='completed',snapshot=p_snapshot,selling_price_iqd=p_selling_price_iqd,reference_copy=job.reference_copy,"
  },
  {
    "before": "  insert into public.skylight_calculation_versions(calculation_id,revision,request_cycle,status,snapshot,selling_price_iqd,engine_version,recorded_by)\n    values(job.id,job.revision,job.request_cycle,'completed',p_snapshot,p_selling_price_iqd,p_engine_version,p_actor);",
    "after": "  insert into public.skylight_calculation_versions(calculation_id,revision,request_cycle,status,snapshot,selling_price_iqd,engine_version,recorded_by,reference_copy)\n    values(job.id,job.revision,job.request_cycle,'completed',p_snapshot,p_selling_price_iqd,p_engine_version,p_actor,job.reference_copy);"
  }
]$shared_reference_patches$::jsonb;
 source text; definition text; original_source text; change jsonb;
begin
 select prosrc,pg_get_functiondef(oid) into source,definition from pg_proc where oid=to_regprocedure(signature);
 if md5(source)=next_md5 then return; end if;
 if source is null or md5(source)<>previous_md5 then raise exception 'Unreviewed shared-reference function: %',signature; end if;
 original_source:=source;
 for change in select value from jsonb_array_elements(patches) loop
  if cardinality(string_to_array(source,change->>'before'))<>2 then raise exception 'Ambiguous shared-reference patch: %',signature; end if;
  source:=replace(source,change->>'before',change->>'after');
 end loop;
 if md5(source)<>next_md5 then raise exception 'Unexpected shared-reference patch digest: %',signature; end if;
 if cardinality(string_to_array(definition,original_source))<>2 then raise exception 'Ambiguous shared-reference definition: %',signature; end if;
 execute replace(definition,original_source,source);
end;
$shared_reference_patch$;
-- end-shared-reference-patch

-- shared-reference-patch: public.sync_field_change(uuid,uuid,uuid,text,jsonb,timestamp with time zone,timestamp with time zone) ba92c63093aeda38bbf5ed6fa4b0e130 1bdc9ae76758355660d692b1ee0742b4
do $shared_reference_patch$
declare signature text:='public.sync_field_change(uuid,uuid,uuid,text,jsonb,timestamp with time zone,timestamp with time zone)'; previous_md5 text:='ba92c63093aeda38bbf5ed6fa4b0e130'; next_md5 text:='1bdc9ae76758355660d692b1ee0742b4';
 patches jsonb := $shared_reference_patches$[
  {
    "before": " select case when project_date is null then '{}'::jsonb else jsonb_build_object('project_date',project_date) end || jsonb_build_object(",
    "after": " select case when project_date is null then '{}'::jsonb else jsonb_build_object('project_date',project_date) end || case when reference_scheme='shared-v1' then jsonb_build_object('reference_scheme',reference_scheme) else '{}'::jsonb end || jsonb_build_object("
  }
]$shared_reference_patches$::jsonb;
 source text; definition text; original_source text; change jsonb;
begin
 select prosrc,pg_get_functiondef(oid) into source,definition from pg_proc where oid=to_regprocedure(signature);
 if md5(source)=next_md5 then return; end if;
 if source is null or md5(source)<>previous_md5 then raise exception 'Unreviewed shared-reference function: %',signature; end if;
 original_source:=source;
 for change in select value from jsonb_array_elements(patches) loop
  if cardinality(string_to_array(source,change->>'before'))<>2 then raise exception 'Ambiguous shared-reference patch: %',signature; end if;
  source:=replace(source,change->>'before',change->>'after');
 end loop;
 if md5(source)<>next_md5 then raise exception 'Unexpected shared-reference patch digest: %',signature; end if;
 if cardinality(string_to_array(definition,original_source))<>2 then raise exception 'Ambiguous shared-reference definition: %',signature; end if;
 execute replace(definition,original_source,source);
end;
$shared_reference_patch$;
-- end-shared-reference-patch

-- shared-reference-patch: public.register_sales_project(uuid,jsonb) 585e9183036ae39788c9d7312ce284eb a6e2b6389858607f07f3c583aa8c2510
do $shared_reference_patch$
declare signature text:='public.register_sales_project(uuid,jsonb)'; previous_md5 text:='585e9183036ae39788c9d7312ce284eb'; next_md5 text:='a6e2b6389858607f07f3c583aa8c2510';
 patches jsonb := $shared_reference_patches$[
  {
    "before": "  select jsonb_build_object('projectId', id, 'clientId', client_id, 'projectNumber', project_number)",
    "after": "  select jsonb_build_object('projectId', id, 'clientId', client_id, 'projectNumber', project_number)||case when reference_scheme='shared-v1' then jsonb_build_object('reference_scheme',reference_scheme) else '{}'::jsonb end"
  }
]$shared_reference_patches$::jsonb;
 source text; definition text; original_source text; change jsonb;
begin
 select prosrc,pg_get_functiondef(oid) into source,definition from pg_proc where oid=to_regprocedure(signature);
 if md5(source)=next_md5 then return; end if;
 if source is null or md5(source)<>previous_md5 then raise exception 'Unreviewed shared-reference function: %',signature; end if;
 original_source:=source;
 for change in select value from jsonb_array_elements(patches) loop
  if cardinality(string_to_array(source,change->>'before'))<>2 then raise exception 'Ambiguous shared-reference patch: %',signature; end if;
  source:=replace(source,change->>'before',change->>'after');
 end loop;
 if md5(source)<>next_md5 then raise exception 'Unexpected shared-reference patch digest: %',signature; end if;
 if cardinality(string_to_array(definition,original_source))<>2 then raise exception 'Ambiguous shared-reference definition: %',signature; end if;
 execute replace(definition,original_source,source);
end;
$shared_reference_patch$;
-- end-shared-reference-patch

-- shared-reference-patch: public.contract_scope_addition_valid(jsonb,jsonb) 83171915e9cfe02d14717ee9d260c8c0 8f30259e5b38d0bfe1acb5d15054041c
do $shared_reference_patch$
declare signature text:='public.contract_scope_addition_valid(jsonb,jsonb)'; previous_md5 text:='83171915e9cfe02d14717ee9d260c8c0'; next_md5 text:='8f30259e5b38d0bfe1acb5d15054041c';
 patches jsonb := $shared_reference_patches$[
  {
    "before": " return expected-array['number','createdAt','createdBy'] is not distinct from p_contract-array['number','createdAt','createdBy']",
    "after": " if p_source#>>'{project,reference_scheme}'='shared-v1' then\n  if jsonb_typeof(p_source#>'{project,number}') is distinct from 'string'\n   or p_source#>>'{project,number}' !~ '^(KH|RA|NAJ)-[0-9]{4}(0[1-9]|1[0-2])-[0-9]{4,}$'\n   or p_contract#>>'{project,reference_scheme}' is distinct from 'shared-v1'\n   or p_contract#>>'{project,number}' is distinct from p_source#>>'{project,number}'\n   or jsonb_typeof(p_source->'referenceCopy') is distinct from 'number'\n   or jsonb_typeof(p_contract->'referenceCopy') is distinct from 'number'\n   or (p_source->>'referenceCopy')::numeric not between 1 and 2147483647\n   or (p_contract->>'referenceCopy')::numeric not between 1 and 2147483647\n   or (p_source->>'referenceCopy')::numeric<>trunc((p_source->>'referenceCopy')::numeric)\n   or (p_contract->>'referenceCopy')::numeric<>trunc((p_contract->>'referenceCopy')::numeric)\n   or (p_contract->>'referenceCopy')::numeric<(p_source->>'referenceCopy')::numeric\n   or p_source->>'number' is distinct from ((p_source#>>'{project,number}')||case when (p_source->>'referenceCopy')::integer=1 then '' else '-R'||(p_source->>'referenceCopy')::integer::text end)\n   or p_contract->>'number' is distinct from ((p_source#>>'{project,number}')||case when (p_contract->>'referenceCopy')::integer=1 then '' else '-R'||(p_contract->>'referenceCopy')::integer::text end) then\n   return false;\n  end if;\n  return expected-array['number','createdAt','createdBy','referenceCopy'] is not distinct from p_contract-array['number','createdAt','createdBy','referenceCopy'];\n end if;\n return expected-array['number','createdAt','createdBy'] is not distinct from p_contract-array['number','createdAt','createdBy']"
  }
]$shared_reference_patches$::jsonb;
 source text; definition text; original_source text; change jsonb;
begin
 select prosrc,pg_get_functiondef(oid) into source,definition from pg_proc where oid=to_regprocedure(signature);
 if md5(source)=next_md5 then return; end if;
 if source is null or md5(source)<>previous_md5 then raise exception 'Unreviewed shared-reference function: %',signature; end if;
 original_source:=source;
 for change in select value from jsonb_array_elements(patches) loop
  if cardinality(string_to_array(source,change->>'before'))<>2 then raise exception 'Ambiguous shared-reference patch: %',signature; end if;
  source:=replace(source,change->>'before',change->>'after');
 end loop;
 if md5(source)<>next_md5 then raise exception 'Unexpected shared-reference patch digest: %',signature; end if;
 if cardinality(string_to_array(definition,original_source))<>2 then raise exception 'Ambiguous shared-reference definition: %',signature; end if;
 execute replace(definition,original_source,source);
end;
$shared_reference_patch$;
-- end-shared-reference-patch

-- shared-reference-patch: public.skylight_removal_contract_valid(jsonb,jsonb) febd4925d9f617b86d4f323ebdfb1a8e 34030584fd70015df109b172285f5e28
do $shared_reference_patch$
declare signature text:='public.skylight_removal_contract_valid(jsonb,jsonb)'; previous_md5 text:='febd4925d9f617b86d4f323ebdfb1a8e'; next_md5 text:='34030584fd70015df109b172285f5e28';
 patches jsonb := $shared_reference_patches$[
  {
    "before": " return expected-array['number','createdAt','createdBy','approvedAt'] is not distinct from p_contract-array['number','createdAt','createdBy','approvedAt']",
    "after": " if p_source#>>'{project,reference_scheme}'='shared-v1' then\n  if jsonb_typeof(p_source#>'{project,number}') is distinct from 'string'\n   or p_source#>>'{project,number}' !~ '^(KH|RA|NAJ)-[0-9]{4}(0[1-9]|1[0-2])-[0-9]{4,}$'\n   or p_contract#>>'{project,reference_scheme}' is distinct from 'shared-v1'\n   or p_contract#>>'{project,number}' is distinct from p_source#>>'{project,number}'\n   or jsonb_typeof(p_source->'referenceCopy') is distinct from 'number'\n   or jsonb_typeof(p_contract->'referenceCopy') is distinct from 'number'\n   or (p_source->>'referenceCopy')::numeric not between 1 and 2147483647\n   or (p_contract->>'referenceCopy')::numeric not between 1 and 2147483647\n   or (p_source->>'referenceCopy')::numeric<>trunc((p_source->>'referenceCopy')::numeric)\n   or (p_contract->>'referenceCopy')::numeric<>trunc((p_contract->>'referenceCopy')::numeric)\n   or (p_contract->>'referenceCopy')::numeric<(p_source->>'referenceCopy')::numeric\n   or p_source->>'number' is distinct from ((p_source#>>'{project,number}')||case when (p_source->>'referenceCopy')::integer=1 then '' else '-R'||(p_source->>'referenceCopy')::integer::text end)\n   or p_contract->>'number' is distinct from ((p_source#>>'{project,number}')||case when (p_contract->>'referenceCopy')::integer=1 then '' else '-R'||(p_contract->>'referenceCopy')::integer::text end) then\n   return false;\n  end if;\n  return expected-array['number','createdAt','createdBy','approvedAt','referenceCopy'] is not distinct from p_contract-array['number','createdAt','createdBy','approvedAt','referenceCopy'] and not(p_contract ? 'approvedAt');\n end if;\n return expected-array['number','createdAt','createdBy','approvedAt'] is not distinct from p_contract-array['number','createdAt','createdBy','approvedAt']"
  }
]$shared_reference_patches$::jsonb;
 source text; definition text; original_source text; change jsonb;
begin
 select prosrc,pg_get_functiondef(oid) into source,definition from pg_proc where oid=to_regprocedure(signature);
 if md5(source)=next_md5 then return; end if;
 if source is null or md5(source)<>previous_md5 then raise exception 'Unreviewed shared-reference function: %',signature; end if;
 original_source:=source;
 for change in select value from jsonb_array_elements(patches) loop
  if cardinality(string_to_array(source,change->>'before'))<>2 then raise exception 'Ambiguous shared-reference patch: %',signature; end if;
  source:=replace(source,change->>'before',change->>'after');
 end loop;
 if md5(source)<>next_md5 then raise exception 'Unexpected shared-reference patch digest: %',signature; end if;
 if cardinality(string_to_array(definition,original_source))<>2 then raise exception 'Ambiguous shared-reference definition: %',signature; end if;
 execute replace(definition,original_source,source);
end;
$shared_reference_patch$;
-- end-shared-reference-patch

-- shared-reference-patch: public.contract_document_content_valid(jsonb,jsonb,text) 5900a75a9894a05aa9c162e358a48af1 82c0f2658b2a515609fc623061742d42
do $shared_reference_patch$
declare signature text:='public.contract_document_content_valid(jsonb,jsonb,text)'; previous_md5 text:='5900a75a9894a05aa9c162e358a48af1'; next_md5 text:='82c0f2658b2a515609fc623061742d42';
 patches jsonb := $shared_reference_patches$[
  {
    "before": " if p_contract is distinct from public.clear_contract_document_signatures(p_contract) then return false; end if;",
    "after": " if p_contract is distinct from public.clear_contract_document_signatures(p_contract) then return false; end if;\n if p_source#>>'{project,reference_scheme}'='shared-v1' then\n  begin\n   if jsonb_typeof(p_source#>'{project,number}') is distinct from 'string'\n    or p_source#>>'{project,number}' !~ '^(KH|RA|NAJ)-[0-9]{4}(0[1-9]|1[0-2])-[0-9]{4,}$'\n    or p_contract#>>'{project,reference_scheme}' is distinct from 'shared-v1'\n    or p_contract#>>'{project,number}' is distinct from p_source#>>'{project,number}'\n    or jsonb_typeof(p_source->'referenceCopy') is distinct from 'number'\n    or jsonb_typeof(p_contract->'referenceCopy') is distinct from 'number'\n    or (p_source->>'referenceCopy')::numeric not between 1 and 2147483647\n    or (p_contract->>'referenceCopy')::numeric not between 1 and 2147483647\n    or (p_source->>'referenceCopy')::numeric<>trunc((p_source->>'referenceCopy')::numeric)\n    or (p_contract->>'referenceCopy')::numeric<>trunc((p_contract->>'referenceCopy')::numeric)\n    or (p_contract->>'referenceCopy')::numeric<(p_source->>'referenceCopy')::numeric\n    or p_source->>'number' is distinct from ((p_source#>>'{project,number}')||case when (p_source->>'referenceCopy')::integer=1 then '' else '-R'||(p_source->>'referenceCopy')::integer::text end)\n    or p_contract->>'number' is distinct from ((p_source#>>'{project,number}')||case when (p_contract->>'referenceCopy')::integer=1 then '' else '-R'||(p_contract->>'referenceCopy')::integer::text end) then\n    return false;\n   end if;\n   original:=original-'referenceCopy';\n   revised:=revised-'referenceCopy';\n  exception when others then return false; end;\n end if;"
  }
]$shared_reference_patches$::jsonb;
 source text; definition text; original_source text; change jsonb;
begin
 select prosrc,pg_get_functiondef(oid) into source,definition from pg_proc where oid=to_regprocedure(signature);
 if md5(source)=next_md5 then return; end if;
 if source is null or md5(source)<>previous_md5 then raise exception 'Unreviewed shared-reference function: %',signature; end if;
 original_source:=source;
 for change in select value from jsonb_array_elements(patches) loop
  if cardinality(string_to_array(source,change->>'before'))<>2 then raise exception 'Ambiguous shared-reference patch: %',signature; end if;
  source:=replace(source,change->>'before',change->>'after');
 end loop;
 if md5(source)<>next_md5 then raise exception 'Unexpected shared-reference patch digest: %',signature; end if;
 if cardinality(string_to_array(definition,original_source))<>2 then raise exception 'Ambiguous shared-reference definition: %',signature; end if;
 execute replace(definition,original_source,source);
end;
$shared_reference_patch$;
-- end-shared-reference-patch

create or replace trigger projects_guard_shared_reference before insert or update of project_number,reference_scheme,created_by on public.projects
for each row execute function public.protect_shared_project_reference();
create or replace trigger skylight_calculations_guard_reference_copy before insert or update of reference_copy on public.skylight_calculations
for each row execute function public.protect_skylight_reference_copy();
create or replace trigger skylight_calculation_versions_guard_reference_copy before insert or update of reference_copy on public.skylight_calculation_versions
for each row execute function public.protect_skylight_reference_copy();

revoke all on function public.shared_project_references_enabled() from public,anon,authenticated;
grant execute on function public.shared_project_references_enabled() to service_role;

revoke all on function public.allocate_shared_project_reference(uuid,uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.allocate_shared_project_reference(uuid,uuid,text,text,text) to service_role;

revoke all on function public.protect_shared_project_reference() from public,anon,authenticated;
grant execute on function public.protect_shared_project_reference() to service_role;

revoke all on function public.protect_skylight_reference_copy() from public,anon,authenticated;
grant execute on function public.protect_skylight_reference_copy() to service_role;

revoke all on function public.claim_shared_project_reference_copy(uuid) from public,anon,authenticated;
grant execute on function public.claim_shared_project_reference_copy(uuid) to service_role;

revoke all on function public.shared_project_document_number(uuid,integer) from public,anon,authenticated;
grant execute on function public.shared_project_document_number(uuid,integer) to service_role;

revoke all on function public.with_next_shared_reference_copy(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.with_next_shared_reference_copy(uuid,jsonb) to service_role;

revoke all on function public.shared_project_reference_ready() from public,anon,authenticated;
grant execute on function public.shared_project_reference_ready() to service_role;

notify pgrst,'reload schema';

commit;

