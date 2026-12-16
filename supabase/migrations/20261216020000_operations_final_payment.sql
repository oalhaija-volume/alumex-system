begin;

-- Retain the exact existing department rule and permit the Finance handback.
do $finance_department$
declare previous text; department_attribute smallint;
begin
  select attnum into department_attribute from pg_attribute
    where attrelid='public.projects'::regclass and attname='responsible_department' and not attisdropped;
  select pg_get_expr(conbin,conrelid) into previous from pg_constraint
    where conrelid='public.projects'::regclass and conname='projects_responsible_department_check'
      and contype='c' and conkey=array[department_attribute] and convalidated;
  if previous is null or position('operations' in previous)=0 or position('unassigned' in previous)=0 then
    raise exception 'The project department rule differs from the reviewed Finance handback baseline.';
  end if;
  alter table public.projects drop constraint projects_responsible_department_check;
  execute 'alter table public.projects add constraint projects_responsible_department_check check (('||previous||') or responsible_department=''finance'')';
end;
$finance_department$;

create table public.operations_project_completions (
  project_id uuid primary key references public.projects(id),
  contract_number text not null check(length(btrim(contract_number)) between 1 and 200),
  completed_by uuid not null references public.profiles(id),
  completed_at timestamptz not null default now() check(isfinite(completed_at)),
  source_workflow_revision integer not null check(source_workflow_revision>0)
);
create table public.finance_final_payment_confirmations (
  project_id uuid primary key references public.operations_project_completions(project_id),
  contract_number text not null check(length(btrim(contract_number)) between 1 and 200),
  confirmed_by uuid not null references public.profiles(id),
  confirmed_at timestamptz not null default now() check(isfinite(confirmed_at)),
  source_workflow_revision integer not null check(source_workflow_revision>0),
  contract_total numeric(18,2) not null check(contract_total>0 and contract_total<'Infinity'::numeric),
  total_paid numeric(18,2) not null check(total_paid=contract_total),
  currency text not null check(currency~'^[A-Z]{3}$')
);
alter table public.operations_project_completions enable row level security;
alter table public.finance_final_payment_confirmations enable row level security;
revoke all on public.operations_project_completions,public.finance_final_payment_confirmations from public,anon,authenticated,service_role;
grant select on public.operations_project_completions,public.finance_final_payment_confirmations to service_role;
create policy operations_completion_server_only on public.operations_project_completions
as restrictive for all to authenticated using(false) with check(false);
create policy final_payment_confirmation_server_only on public.finance_final_payment_confirmations
as restrictive for all to authenticated using(false) with check(false);

create function public.protect_operations_final_payment_record() returns trigger
language plpgsql security definer set search_path=public as $$
begin
  raise exception using errcode='42501',message='Operations completion and final-payment confirmation records are immutable.';
end;
$$;
revoke all on function public.protect_operations_final_payment_record() from public,anon,authenticated,service_role;
create trigger operations_project_completions_immutable before update or delete on public.operations_project_completions
for each row execute function public.protect_operations_final_payment_record();
create trigger finance_final_payment_confirmations_immutable before update or delete on public.finance_final_payment_confirmations
for each row execute function public.protect_operations_final_payment_record();

create function public.complete_operations_project(p_project uuid,p_revision integer,p_actor uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare employee public.profiles; site public.projects; flow public.sales_workflows;
  saved public.operations_project_completions; project_branch text; number text;
begin
  perform public.set_audit_actor(p_actor);
  select * into employee from public.profiles where id=p_actor and is_active and status='Active' for share;
  if employee.id is null or employee.role::text not in ('Admin','CEO','Company Owner','Operations Manager') then
    raise exception using errcode='42501',message='Operations completion access is required.';
  end if;
  select * into site from public.projects where id=p_project for update;
  if not found or site.archived_at is not null or site.sales_status in ('cancelled','lost','closed') then
    raise exception using errcode='P0002',message='Active Operations project not found.';
  end if;
  project_branch:=public.effective_project_branch(site.branch,site.governorate,site.governorate_office);
  if employee.role::text not in ('Admin','Company Owner') and not coalesce(
    (employee.branch='Karkh' and project_branch in ('Karkh','Governorates'))
    or (employee.branch in ('Rasafa','Najaf') and project_branch=employee.branch),false) then
    raise exception using errcode='42501',message='Operations employees can only complete projects in their permitted branch.';
  end if;
  select * into flow from public.sales_workflows where project_id=p_project for update;
  if exists(select 1 from public.operations_project_completions where project_id=p_project) then
    raise exception using errcode='40001',message='Operations already completed this project. Refresh Operations.';
  end if;
  if flow.project_id is null or flow.stage is distinct from 'operations' or flow.signed_at is null
    or jsonb_typeof(flow.contract) is distinct from 'object' or jsonb_typeof(flow.evidence) is distinct from 'object'
    or coalesce(flow.evidence->>'method','') not in ('digital','upload','hard_copy')
    or nullif(btrim(flow.evidence->>'signer'),'') is null then
    raise exception using errcode='22023',message='A signed project released to Operations is required.';
  end if;
  if p_revision is null or p_revision<1 or flow.revision<>p_revision then
    raise exception using errcode='40001',message='The Operations project changed. Refresh before completing it.';
  end if;
  number:=btrim(flow.contract->>'number');
  if number is null or length(number) not between 1 and 200 then
    raise exception using errcode='22023',message='The signed contract number is invalid.';
  end if;
  if exists(select 1 from public.finance_payment_exception_requests where project_id=p_project and status='pending') then
    raise exception using errcode='40001',message='A payment exception is awaiting approval.';
  end if;
  if not exists(select 1 from public.finance_project_payments where project_id=p_project and contract_number=number and amount>0)
    and not exists(select 1 from public.finance_first_payment_exceptions where project_id=p_project and contract_number=number) then
    raise exception using errcode='42501',message='Finance must release the signed contract before Operations completion.';
  end if;
  insert into public.operations_project_completions(project_id,contract_number,completed_by,source_workflow_revision)
  values(p_project,number,p_actor,flow.revision) returning * into saved;
  update public.sales_workflows set revision=revision+1,updated_at=now() where project_id=p_project;
  update public.projects set workflow_status='final_payment_requested',responsible_department='finance',last_updated_by=p_actor,updated_at=now()
    where id=p_project;
  insert into public.audit_events(actor_id,actor_role,action,entity_type,entity_id,new_value)
  values(p_actor,employee.role,'operations_project_completed','project',p_project,
    jsonb_build_object('contract_number',saved.contract_number,'completed_by',saved.completed_by,'completed_at',saved.completed_at,
      'source_workflow_revision',saved.source_workflow_revision,'workflow_revision',flow.revision+1,'workflow_status','final_payment_requested'));
  return to_jsonb(saved)||jsonb_build_object('workflow_revision',flow.revision+1);
end;
$$;
revoke all on function public.complete_operations_project(uuid,integer,uuid) from public,anon,authenticated;
grant execute on function public.complete_operations_project(uuid,integer,uuid) to service_role;

create function public.confirm_finance_final_payment(p_project uuid,p_revision integer,p_actor uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare employee public.profiles; site public.projects; flow public.sales_workflows;
  completion public.operations_project_completions; saved public.finance_final_payment_confirmations;
  effective_contract jsonb; contract_total numeric; paid numeric; contract_currency text; number text;
begin
  perform public.set_audit_actor(p_actor);
  select * into employee from public.profiles where id=p_actor and is_active and status='Active' for share;
  if employee.id is null or employee.role::text not in ('Admin','Finance Manager','Accountant','CFO','Finance / Accountant','Finance') then
    raise exception using errcode='42501',message='Finance access is required to confirm final payment.';
  end if;
  select * into site from public.projects where id=p_project for update;
  if not found or site.archived_at is not null or site.sales_status in ('cancelled','lost','closed') then
    raise exception using errcode='P0002',message='Active Finance project not found.';
  end if;
  select * into flow from public.sales_workflows where project_id=p_project for update;
  if employee.role::text='Accountant' and (employee.branch is null or employee.branch not in ('Karkh','Rasafa','Najaf')
    or coalesce(nullif(btrim(flow.contract->>'branch'),''),site.branch) is distinct from employee.branch) then
    raise exception using errcode='42501',message='Accountants can only confirm final payment for their assigned branch.';
  end if;
  if exists(select 1 from public.finance_final_payment_confirmations where project_id=p_project) then
    raise exception using errcode='40001',message='Final payment was already confirmed. Refresh Finance.';
  end if;
  select * into completion from public.operations_project_completions where project_id=p_project for share;
  if not found or flow.project_id is null or flow.stage is distinct from 'operations' or flow.signed_at is null
    or jsonb_typeof(flow.contract) is distinct from 'object' or completion.contract_number is distinct from btrim(flow.contract->>'number')
    or site.workflow_status::text is distinct from 'final_payment_requested' then
    raise exception using errcode='22023',message='Operations must complete this project before final-payment confirmation.';
  end if;
  if p_revision is null or p_revision<1 or flow.revision<>p_revision then
    raise exception using errcode='40001',message='The Finance project changed. Refresh before confirming final payment.';
  end if;
  if exists(select 1 from public.finance_payment_exception_requests where project_id=p_project and status='pending') then
    raise exception using errcode='40001',message='A payment exception is awaiting approval.';
  end if;
  -- Match existing payment RPCs: the latest signed amendment determines the
  -- payable total while the original signed contract keeps receipt identity.
  perform 1 from public.contract_document_revisions where project_id=p_project and superseded_at is null for share;
  select contract into effective_contract from public.contract_document_revisions
    where project_id=p_project and status='signed' and superseded_at is null order by document_revision desc limit 1;
  effective_contract:=coalesce(effective_contract,flow.contract);
  if exists(select 1 from public.contract_document_revisions where project_id=p_project and superseded_at is null
    and status in ('pending_approval','approved') and (revision_reason in ('scope_addition','skylight_removal')
      or contract#>'{quotation,total}' is distinct from effective_contract#>'{quotation,total}'
      or contract#>'{quotation,currency}' is distinct from effective_contract#>'{quotation,currency}')) then
    raise exception using errcode='40001',message='Finish the pending monetary contract revision before confirming final payment.';
  end if;
  if jsonb_typeof(effective_contract#>'{quotation,total}') is distinct from 'number'
    or (effective_contract#>>'{quotation,total}') !~ '^[0-9]+([.][0-9]{1,2})?$' then
    raise exception using errcode='22023',message='The signed contract total is invalid.';
  end if;
  contract_total:=(effective_contract#>>'{quotation,total}')::numeric;
  contract_currency:=effective_contract#>>'{quotation,currency}'; number:=btrim(flow.contract->>'number');
  if contract_total<=0 or contract_total>9007199254740991 or contract_currency is null or contract_currency!~'^[A-Z]{3}$' then
    raise exception using errcode='22023',message='The signed contract total or currency is invalid.';
  end if;
  if exists(select 1 from public.finance_project_payments where project_id=p_project
    and (currency is distinct from contract_currency or contract_number is distinct from number)) then
    raise exception using errcode='22023',message='Project receipts must match the signed contract currency and identity.';
  end if;
  select coalesce(sum(amount),0) into paid from public.finance_project_payments where project_id=p_project;
  if paid<>contract_total then
    raise exception using errcode='22023',message='Record the full remaining contract balance before confirming final payment.';
  end if;
  insert into public.finance_final_payment_confirmations(project_id,contract_number,confirmed_by,source_workflow_revision,contract_total,total_paid,currency)
  values(p_project,number,p_actor,flow.revision,contract_total,paid,contract_currency) returning * into saved;
  update public.sales_workflows set revision=revision+1,updated_at=now() where project_id=p_project;
  update public.projects set workflow_status='final_payment_received',responsible_department='unassigned',last_updated_by=p_actor,updated_at=now()
    where id=p_project;
  insert into public.audit_events(actor_id,actor_role,action,entity_type,entity_id,new_value)
  values(p_actor,employee.role,'finance_final_payment_confirmed','project',p_project,
    jsonb_build_object('contract_number',saved.contract_number,'confirmed_by',saved.confirmed_by,'confirmed_at',saved.confirmed_at,
      'source_workflow_revision',saved.source_workflow_revision,'workflow_revision',flow.revision+1,
      'contract_total',saved.contract_total,'total_paid',saved.total_paid,'currency',saved.currency,'new_receipt_created',false));
  return to_jsonb(saved)||jsonb_build_object('workflow_revision',flow.revision+1);
end;
$$;
revoke all on function public.confirm_finance_final_payment(uuid,integer,uuid) from public,anon,authenticated;
grant execute on function public.confirm_finance_final_payment(uuid,integer,uuid) to service_role;

-- Existing historical lifecycle values remain valid. A new transition into
-- either handback state requires its corresponding immutable server record.
create function public.require_operations_final_payment_evidence() returns trigger
language plpgsql security definer set search_path=public as $$
declare number text;
begin
  if tg_op='UPDATE' and new.workflow_status is not distinct from old.workflow_status then return new; end if;
  if new.workflow_status::text not in ('final_payment_requested','final_payment_received') then return new; end if;
  select btrim(contract->>'number') into number from public.sales_workflows where project_id=new.id;
  if new.workflow_status::text='final_payment_requested' and not exists(
    select 1 from public.operations_project_completions where project_id=new.id and contract_number=number) then
    raise exception using errcode='42501',message='Record Operations completion before requesting final payment.';
  end if;
  if new.workflow_status::text='final_payment_received' and not exists(
    select 1 from public.finance_final_payment_confirmations where project_id=new.id and contract_number=number) then
    raise exception using errcode='42501',message='Finance must confirm final payment before the project is ready for delivery.';
  end if;
  return new;
end;
$$;
revoke all on function public.require_operations_final_payment_evidence() from public,anon,authenticated,service_role;
create trigger projects_require_final_payment_evidence before insert or update of workflow_status on public.projects
for each row execute function public.require_operations_final_payment_evidence();

create function public.operations_final_payment_ready() returns boolean
language sql stable security definer set search_path=public as $$
  select public.finance_direct_exceptions_ready()
    and exists(select 1 from pg_constraint where conrelid='public.projects'::regclass and conname='projects_responsible_department_check'
      and convalidated and position('finance' in pg_get_constraintdef(oid))>0)
    and exists(select 1 from pg_trigger where tgrelid='public.projects'::regclass and tgname='projects_require_final_payment_evidence'
      and tgfoid='public.require_operations_final_payment_evidence()'::regprocedure and tgenabled='O')
    and not exists(select 1 from (values
      ('public.operations_project_completions'::regclass,'operations_project_completions_immutable'),
      ('public.finance_final_payment_confirmations'::regclass,'finance_final_payment_confirmations_immutable')
    ) protected(table_id,trigger_name) where not exists(select 1 from pg_class where oid=table_id and relrowsecurity)
      or not exists(select 1 from pg_trigger where tgrelid=table_id and tgname=trigger_name and tgenabled='O'
        and tgfoid='public.protect_operations_final_payment_record()'::regprocedure)
      or not has_table_privilege('service_role',table_id,'SELECT')
      or has_table_privilege('service_role',table_id,'INSERT,UPDATE,DELETE,TRUNCATE')
      or has_table_privilege('authenticated',table_id,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
      or has_table_privilege('anon',table_id,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE'))
    and not exists(select 1 from (values
      ('public.complete_operations_project(uuid,integer,uuid)'::regprocedure),
      ('public.confirm_finance_final_payment(uuid,integer,uuid)'::regprocedure)
    ) routines(routine_id) where not has_function_privilege('service_role',routine_id,'EXECUTE')
      or has_function_privilege('authenticated',routine_id,'EXECUTE') or has_function_privilege('anon',routine_id,'EXECUTE')
      or not exists(select 1 from pg_proc where oid=routine_id and prosecdef and proconfig @> array['search_path=public']::text[]))
$$;
revoke all on function public.operations_final_payment_ready() from public,anon,authenticated;
grant execute on function public.operations_final_payment_ready() to service_role;

notify pgrst,'reload schema';
commit;
