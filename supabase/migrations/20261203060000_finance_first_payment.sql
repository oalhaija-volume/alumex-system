begin;

-- One immutable first-payment receipt authorizes one project handoff. Historical
-- Operations projects retain their state; no amount or receipt is invented.
create table public.finance_first_payments (
  project_id uuid primary key references public.projects(id),
  amount numeric(18,2) not null check (amount>0 and amount<'Infinity'::numeric),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  confirmed_by uuid not null references public.profiles(id),
  confirmed_at timestamptz not null default now(),
  contract_number text not null check (length(btrim(contract_number)) between 1 and 200),
  source_workflow_revision integer not null check (source_workflow_revision>0)
);
alter table public.finance_first_payments enable row level security;
revoke all on public.finance_first_payments from public,anon,authenticated,service_role;
grant select on public.finance_first_payments to service_role;

create function public.protect_finance_first_payment() returns trigger
language plpgsql security definer set search_path=public as $$
begin
  raise exception using errcode='42501',message='A confirmed first payment is immutable.';
end;
$$;
create trigger finance_first_payments_immutable before update or delete on public.finance_first_payments
for each row execute function public.protect_finance_first_payment();

create function public.require_finance_payment_for_operations() returns trigger
language plpgsql security definer set search_path=public as $$
declare target uuid; already_operations boolean:=false; requires_payment boolean:=false;
begin
  if tg_table_name='sales_workflows' then
    target:=new.project_id;
    if tg_op='UPDATE' then already_operations:=old.project_id=new.project_id and old.stage='operations'; end if;
    requires_payment:=new.stage='operations' or new.accepted_at is not null or new.accepted_by is not null;
    if not already_operations then
      select exists(select 1 from public.projects where id=target and status::text='Production') into already_operations;
    end if;
  elsif tg_table_name='projects' then
    target:=new.id;
    if tg_op='UPDATE' then
      already_operations:=old.id=new.id and old.status::text='Production';
      requires_payment:=(new.status::text='Production' and old.status::text is distinct from 'Production')
        or (new.sales_status='transferred_to_operations' and old.sales_status is distinct from 'transferred_to_operations')
        or (new.responsible_department='operations' and old.responsible_department is distinct from 'operations')
        or (new.id is distinct from old.id and (new.status::text='Production'
          or new.sales_status='transferred_to_operations' or new.responsible_department='operations'));
    else
      requires_payment:=new.status::text='Production' or new.sales_status='transferred_to_operations'
        or new.responsible_department='operations';
    end if;
    if not already_operations then
      select exists(select 1 from public.sales_workflows where project_id=target and stage='operations') into already_operations;
    end if;
  else
    target:=new.project_id;
    if tg_op='UPDATE' then already_operations:=old.project_id=new.project_id and old.status='accepted' and old.accepted_at is not null; end if;
    requires_payment:=true;
    if not already_operations then
      select exists(select 1 from public.projects where id=target and status::text='Production') into already_operations;
    end if;
  end if;
  if requires_payment and not already_operations and not exists(
    select 1 from public.finance_first_payments where project_id=target
  ) then
    raise exception using errcode='42501',message='Finance must confirm the first payment before Operations handoff.';
  end if;
  return new;
end;
$$;
create trigger sales_workflows_require_finance_payment before insert or update on public.sales_workflows
for each row execute function public.require_finance_payment_for_operations();
create trigger projects_require_finance_payment before insert or update on public.projects
for each row execute function public.require_finance_payment_for_operations();
create trigger operations_handoffs_require_finance_payment before insert or update on public.operations_handoffs
for each row execute function public.require_finance_payment_for_operations();

create function public.confirm_finance_first_payment(p_project uuid,p_revision integer,p_amount numeric,p_actor uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare employee public.profiles; project public.projects; flow public.sales_workflows;
  receipt public.finance_first_payments; contract_total numeric; contract_currency text; number text;
begin
  perform public.set_audit_actor(p_actor);
  select * into employee from public.profiles where id=p_actor and is_active and status='Active' for share;
  if employee.id is null or employee.role::text not in ('Admin','Finance Manager','Accountant','CFO','Finance / Accountant','Finance') then
    raise exception using errcode='42501',message='Finance access is required to confirm the first payment.';
  end if;
  if p_amount is null or p_amount::text in ('NaN','Infinity','-Infinity') or p_amount<=0
    or p_amount>=10000000000000000 or p_amount<>round(p_amount,2) then
    raise exception using errcode='22023',message='Enter a positive payment amount with up to two decimal places.';
  end if;
  select * into project from public.projects where id=p_project for update;
  if not found or project.archived_at is not null or project.sales_status in ('cancelled','lost','closed') then
    raise exception using errcode='P0002',message='Project not found.';
  end if;
  select * into flow from public.sales_workflows where project_id=p_project for update;
  if exists(select 1 from public.finance_first_payments where project_id=p_project) then
    raise exception using errcode='40001',message='The first payment was already confirmed. Reload Finance.';
  end if;
  if flow.project_id is null or flow.stage is distinct from 'signed' or flow.signed_at is null
    or jsonb_typeof(flow.contract) is distinct from 'object' or jsonb_typeof(flow.evidence) is distinct from 'object'
    or coalesce(flow.evidence->>'method','') not in ('digital','upload','hard_copy')
    or nullif(btrim(flow.evidence->>'signer'),'') is null
    or flow.accepted_at is not null or flow.accepted_by is not null or project.status::text='Production' then
    raise exception using errcode='22023',message='A signed contract awaiting first payment is required.';
  end if;
  if p_revision is null or p_revision<1 or flow.revision<>p_revision then
    raise exception using errcode='40001',message='The contract changed. Reload Finance before confirming payment.';
  end if;
  if jsonb_typeof(flow.contract#>'{quotation,total}') is distinct from 'number'
    or (flow.contract#>>'{quotation,total}') !~ '^[0-9]+([.][0-9]{1,2})?$' then
    raise exception using errcode='22023',message='The signed contract amount is invalid.';
  end if;
  contract_total:=(flow.contract#>>'{quotation,total}')::numeric;
  contract_currency:=flow.contract#>>'{quotation,currency}';
  number:=btrim(flow.contract->>'number');
  if contract_total<=0 or p_amount>contract_total then
    raise exception using errcode='22023',message='The first payment cannot exceed the signed contract amount.';
  end if;
  if contract_currency is null or contract_currency !~ '^[A-Z]{3}$' or number is null or length(number) not between 1 and 200 then
    raise exception using errcode='22023',message='The signed contract currency or number is invalid.';
  end if;
  insert into public.finance_first_payments(project_id,amount,currency,confirmed_by,confirmed_at,contract_number,source_workflow_revision)
  values(p_project,p_amount,contract_currency,p_actor,now(),number,flow.revision) returning * into receipt;
  update public.sales_workflows set stage='operations',revision=revision+1,accepted_at=receipt.confirmed_at,
    accepted_by=p_actor,updated_at=now() where project_id=p_project;
  update public.projects set sales_status='transferred_to_operations',status='Production',responsible_department='operations',
    last_updated_by=p_actor,updated_at=now() where id=p_project;
  insert into public.audit_events(actor_id,actor_role,action,entity_type,entity_id,new_value)
  values(p_actor,employee.role,'finance_first_payment_confirmed','project',p_project,
    jsonb_build_object('amount',receipt.amount,'currency',receipt.currency,'contract_number',receipt.contract_number,
      'source_workflow_revision',receipt.source_workflow_revision,'confirmed_at',receipt.confirmed_at));
  return to_jsonb(receipt)||jsonb_build_object('workflow_revision',flow.revision+1);
end;
$$;
revoke all on function public.confirm_finance_first_payment(uuid,integer,numeric,uuid) from public,anon,authenticated;
grant execute on function public.confirm_finance_first_payment(uuid,integer,numeric,uuid) to service_role;

-- Update only the existing signed-state assignment; retain every newer pricing,
-- archive, branch, signature and quotation guard in the installed function.
do $signed_waits_for_finance$
declare definition text; previous text:='update projects set sales_status=''transferred_to_operations'',status=''Contract'' where id=p_project;';
begin
  select pg_get_functiondef('public.advance_sales_flow(uuid,text,integer,jsonb,uuid)'::regprocedure) into definition;
  if cardinality(string_to_array(definition,previous))<>2 then
    raise exception 'Unexpected signing workflow; Finance transition was not installed.';
  end if;
  execute replace(definition,previous,'update projects set sales_status=''contract_signed'',status=''Contract'' where id=p_project;');
end;
$signed_waits_for_finance$;

-- Keep all existing edit protections, and make department-wide finance accounts
-- Admin-managed. Finance roles do not grant project/workspace access.
do $finance_employee_roles$
declare definition text;
  previous text:='(''Admin'',''HR'',''Sales Director'',''CEO'',''Company Owner'',''Sales Manager'',''Indoor Sales'',''Outdoor Sales'',''Operations Manager'',''Project Manager'',''Branch Manager'')';
  expanded text:='(''Admin'',''HR'',''Sales Director'',''CEO'',''Company Owner'',''Sales Manager'',''Indoor Sales'',''Outdoor Sales'',''Operations Manager'',''Project Manager'',''Branch Manager'',''Finance Manager'',''Accountant'',''CFO'',''Finance / Accountant'',''Finance'')';
  anchor text:='  if p_expected_updated_at is null or employee.updated_at is distinct from p_expected_updated_at then';
begin
  select pg_get_functiondef('public.update_employee_profile(uuid,uuid,timestamptz,text,text,text,boolean)'::regprocedure) into definition;
  if cardinality(string_to_array(definition,previous))<>2 or cardinality(string_to_array(definition,anchor))<>2
    or position('You cannot change your own role or deactivate your account.' in definition)=0 then
    raise exception 'Unexpected employee role update; Finance roles were not installed.';
  end if;
  definition:=replace(definition,previous,expanded);
  definition:=replace(definition,anchor,E'  if not actor_is_admin and (employee.role::text in (''Finance Manager'',''Accountant'',''CFO'',''Finance / Accountant'',''Finance'') or p_role in (''Finance Manager'',''Accountant'',''CFO'',''Finance / Accountant'',''Finance'')) then\n    raise exception using errcode=''42501'',message=''Only Admin can manage Finance accounts.'';\n  end if;\n'||anchor);
  execute definition;
  select pg_get_functiondef('public.update_employee_profile_with_branch(uuid,uuid,timestamptz,text,text,text,boolean,text)'::regprocedure) into definition;
  previous:='p_role not in (''Admin'',''Sales Director'',''Company Owner'') and p_branch is null';
  if cardinality(string_to_array(definition,previous))<>2 then raise exception 'Unexpected employee branch update; Finance roles were not installed.'; end if;
  execute replace(definition,previous,'p_role not in (''Admin'',''Sales Director'',''Company Owner'',''Finance Manager'',''Accountant'',''CFO'',''Finance / Accountant'',''Finance'') and p_branch is null');
end;
$finance_employee_roles$;

-- Finance-only accounts use /api/finance, whose service-role projection is
-- deliberately limited to signed contracts and receipts. Own profile remains
-- readable for authentication; arbitrary PostgREST/storage access is denied.
do $finance_page_only$
declare relation record; guard text:='public.current_user_role()::text not in (''Finance Manager'',''Accountant'',''CFO'',''Finance / Accountant'',''Finance'')';
begin
  for relation in select c.relname,c.relrowsecurity from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relkind in ('r','p') loop
    if not relation.relrowsecurity then raise exception 'A public table requires a reviewed row-security policy before Finance accounts can be enabled.'; end if;
    if relation.relname='profiles' then
      execute format('create policy finance_page_only on public.profiles as restrictive for all to authenticated using ((%s) or id=auth.uid()) with check (%s)',guard,guard);
    else
      execute format('create policy finance_page_only on public.%I as restrictive for all to authenticated using (%s) with check (%s)',relation.relname,guard,guard);
    end if;
  end loop;
  execute format('create policy finance_page_only on storage.objects as restrictive for all to authenticated using (%s) with check (%s)',guard,guard);
end;
$finance_page_only$;

-- Legacy authenticated SECURITY DEFINER actions return operational rows and
-- bypass table RLS. Retain those actions for their existing callers, while
-- finance-only sessions must use the Finance API and its server-only RPC.
do $finance_legacy_rpc_isolation$
declare routine record; definition text; guarded text; patched integer:=0;
begin
  for routine in select p.oid,p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    join pg_language language on language.oid=p.prolang
    where n.nspname='public' and p.prosecdef and language.lanname='plpgsql'
      and has_function_privilege('authenticated',p.oid,'EXECUTE')
      and p.proname in ('advance_measurement_workflow','assign_measurement_request','claim_sales_follow_up_task',
        'create_measurement_request','create_sales_follow_up_task','reassign_sales_project_owner',
        'record_sales_follow_up_activity','transition_project_sales_status') loop
    definition:=pg_get_functiondef(routine.oid);
    guarded:=regexp_replace(definition,E'(^|\\n)([ \\t]*)begin([ \\t]*\\n)',
      E'\\1\\2begin\\3  if public.current_user_role()::text in (''Finance Manager'',''Accountant'',''CFO'',''Finance / Accountant'',''Finance'') then\n    raise exception using errcode=''42501'',message=''Finance accounts can only use the Finance page.'';\n  end if;\n','i');
    if guarded=definition then raise exception 'A legacy Finance isolation guard could not be installed.'; end if;
    execute guarded;
    patched:=patched+1;
  end loop;
  if patched<>8 then raise exception 'Unexpected legacy authenticated workflow RPC inventory.'; end if;
end;
$finance_legacy_rpc_isolation$;

create function public.finance_workflow_ready() returns boolean language sql stable security definer set search_path=public as $$ select true $$;
revoke all on function public.finance_workflow_ready() from public,anon,authenticated;
grant execute on function public.finance_workflow_ready() to service_role;
revoke all on function public.protect_finance_first_payment(),public.require_finance_payment_for_operations() from public,anon,authenticated;
notify pgrst,'reload schema';
commit;
