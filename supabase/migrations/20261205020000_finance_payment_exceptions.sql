begin;

-- An exception releases Operations without claiming that any money was paid.
-- Receipts remain positive-only and immutable in finance_first_payments.
create table public.finance_first_payment_exceptions (
  project_id uuid primary key references public.projects(id),
  authorized_by uuid not null references public.profiles(id),
  authorized_by_name text not null check (length(btrim(authorized_by_name))>0),
  authorized_by_role text not null check (authorized_by_role in ('Sales Director','CFO','Company Owner')),
  recorded_by uuid not null references public.profiles(id),
  recorded_at timestamptz not null default now(),
  note text check (note is null or (char_length(note) between 1 and 2000 and note=btrim(note))),
  contract_number text not null check (length(btrim(contract_number)) between 1 and 200),
  source_workflow_revision integer not null check (source_workflow_revision>0)
);
alter table public.finance_first_payment_exceptions enable row level security;
revoke all on public.finance_first_payment_exceptions from public,anon,authenticated,service_role;
grant select on public.finance_first_payment_exceptions to service_role;
create policy finance_page_only on public.finance_first_payment_exceptions
as restrictive for all to authenticated
using (public.current_user_role()::text not in ('Finance Manager','Accountant','CFO','Finance / Accountant','Finance'))
with check (public.current_user_role()::text not in ('Finance Manager','Accountant','CFO','Finance / Accountant','Finance'));

create function public.protect_finance_payment_exception() returns trigger
language plpgsql security definer set search_path=public as $$
begin
  raise exception using errcode='42501',message='A recorded first-payment exception is immutable.';
end;
$$;
create trigger finance_first_payment_exceptions_immutable before update or delete on public.finance_first_payment_exceptions
for each row execute function public.protect_finance_payment_exception();
revoke all on function public.protect_finance_payment_exception() from public,anon,authenticated,service_role;

-- Preserve all historical Operations safeguards, permitting exactly either an
-- immutable positive receipt or an immutable authorized exception for new work.
do $finance_exception_operations_gate$
declare definition text;
  previous text:=E'    select 1 from public.finance_first_payments where project_id=target\n  ) then';
  updated text:=E'    select 1 from public.finance_first_payments where project_id=target\n  ) and not exists(\n    select 1 from public.finance_first_payment_exceptions where project_id=target\n  ) then';
begin
  select pg_get_functiondef('public.require_finance_payment_for_operations()'::regprocedure) into definition;
  if cardinality(string_to_array(definition,previous))<>2
    or position('requires_payment and not already_operations and not exists(' in definition)=0 then
    raise exception 'Unexpected Operations Finance gate; payment exceptions were not installed.';
  end if;
  definition:=replace(definition,previous,updated);
  execute replace(definition,'Finance must confirm the first payment before Operations handoff.',
    'Finance must confirm the first payment or record an authorized exception before Operations handoff.');
end;
$finance_exception_operations_gate$;

-- Both release paths take the same project/workflow row locks. An already
-- excepted project cannot later gain a fictitious first-payment receipt.
do $finance_receipt_exception_exclusion$
declare definition text;
  previous text:='  if exists(select 1 from public.finance_first_payments where project_id=p_project) then';
  updated text:=E'  if exists(select 1 from public.finance_first_payments where project_id=p_project)\n    or exists(select 1 from public.finance_first_payment_exceptions where project_id=p_project) then';
begin
  select pg_get_functiondef('public.confirm_finance_first_payment(uuid,integer,numeric,uuid)'::regprocedure) into definition;
  if cardinality(string_to_array(definition,previous))<>2
    or position('Accountants can only confirm contracts for their assigned branch.' in definition)=0 then
    raise exception 'Unexpected Finance confirmation definition; payment exceptions were not installed.';
  end if;
  definition:=replace(definition,previous,updated);
  execute replace(definition,'The first payment was already confirmed. Reload Finance.',
    'Finance already released this contract. Reload Finance.');
end;
$finance_receipt_exception_exclusion$;

create function public.release_finance_payment_exception(p_project uuid,p_revision integer,p_authorized_by uuid,p_actor uuid,p_note text default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare employee public.profiles; authorizer public.profiles; project public.projects; flow public.sales_workflows;
  exception_record public.finance_first_payment_exceptions; contract_total numeric; contract_currency text; number text; authorizer_name text;
  normalized_note text:=nullif(btrim(p_note),'');
begin
  perform public.set_audit_actor(p_actor);
  select * into employee from public.profiles where id=p_actor and is_active and status='Active' for share;
  if employee.id is null or employee.role::text not in ('Admin','Finance Manager','Accountant','CFO','Finance / Accountant','Finance') then
    raise exception using errcode='42501',message='Finance access is required to record a payment exception.';
  end if;
  if char_length(normalized_note)>2000 then
    raise exception using errcode='22023',message='The exception note must be 2000 characters or fewer.';
  end if;
  select * into project from public.projects where id=p_project for update;
  if not found or project.archived_at is not null or project.sales_status in ('cancelled','lost','closed') then
    raise exception using errcode='P0002',message='Project not found.';
  end if;
  select * into flow from public.sales_workflows where project_id=p_project for update;
  if employee.role::text='Accountant' and (
    employee.branch is null or employee.branch not in ('Karkh','Rasafa','Najaf')
    or coalesce(nullif(btrim(flow.contract->>'branch'),''),project.branch) is distinct from employee.branch
  ) then
    raise exception using errcode='42501',message='Accountants can only release contracts for their assigned branch.';
  end if;
  if exists(select 1 from public.finance_first_payments where project_id=p_project)
    or exists(select 1 from public.finance_first_payment_exceptions where project_id=p_project) then
    raise exception using errcode='40001',message='Finance already released this contract. Reload Finance.';
  end if;
  if flow.project_id is null or flow.stage is distinct from 'signed' or flow.signed_at is null
    or jsonb_typeof(flow.contract) is distinct from 'object' or jsonb_typeof(flow.evidence) is distinct from 'object'
    or coalesce(flow.evidence->>'method','') not in ('digital','upload','hard_copy')
    or nullif(btrim(flow.evidence->>'signer'),'') is null
    or flow.accepted_at is not null or flow.accepted_by is not null or project.status::text='Production' then
    raise exception using errcode='22023',message='A signed contract awaiting first payment is required.';
  end if;
  if p_revision is null or p_revision<1 or flow.revision<>p_revision then
    raise exception using errcode='40001',message='The contract changed. Reload Finance before recording an exception.';
  end if;
  if jsonb_typeof(flow.contract#>'{quotation,total}') is distinct from 'number'
    or (flow.contract#>>'{quotation,total}') !~ '^[0-9]+([.][0-9]{1,2})?$' then
    raise exception using errcode='22023',message='The signed contract amount is invalid.';
  end if;
  contract_total:=(flow.contract#>>'{quotation,total}')::numeric;
  contract_currency:=flow.contract#>>'{quotation,currency}';
  number:=btrim(flow.contract->>'number');
  if contract_total<=0 or contract_currency is null or contract_currency !~ '^[A-Z]{3}$'
    or number is null or length(number) not between 1 and 200 then
    raise exception using errcode='22023',message='The signed contract amount, currency or number is invalid.';
  end if;
  select * into authorizer from public.profiles where id=p_authorized_by and is_active and status='Active' for share;
  authorizer_name:=coalesce(nullif(btrim(authorizer.full_name),''),nullif(btrim(authorizer.username),''));
  if authorizer.id is null or authorizer.role::text not in ('Sales Director','CFO','Company Owner') or authorizer_name is null then
    raise exception using errcode='22023',message='Choose an active Sales Director, CFO or Company Owner who authorized the exception.';
  end if;
  insert into public.finance_first_payment_exceptions(project_id,authorized_by,authorized_by_name,authorized_by_role,
    recorded_by,recorded_at,note,contract_number,source_workflow_revision)
  values(p_project,p_authorized_by,authorizer_name,authorizer.role::text,p_actor,now(),normalized_note,number,flow.revision)
  returning * into exception_record;
  update public.sales_workflows set stage='operations',revision=revision+1,accepted_at=exception_record.recorded_at,
    accepted_by=p_actor,updated_at=now() where project_id=p_project;
  update public.projects set sales_status='transferred_to_operations',status='Production',responsible_department='operations',
    last_updated_by=p_actor,updated_at=now() where id=p_project;
  insert into public.audit_events(actor_id,actor_role,action,entity_type,entity_id,new_value)
  values(p_actor,employee.role,'finance_first_payment_exception_recorded','project',p_project,
    jsonb_build_object('authorized_by',exception_record.authorized_by,'authorized_by_name',exception_record.authorized_by_name,
      'authorized_by_role',exception_record.authorized_by_role,'recorded_at',exception_record.recorded_at,'contract_number',exception_record.contract_number,
      'source_workflow_revision',exception_record.source_workflow_revision,'note',exception_record.note,'payment_received',false));
  return to_jsonb(exception_record)||jsonb_build_object('workflow_revision',flow.revision+1);
end;
$$;
revoke all on function public.release_finance_payment_exception(uuid,integer,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.release_finance_payment_exception(uuid,integer,uuid,uuid,text) to service_role;

create function public.finance_payment_exceptions_ready() returns boolean
language sql stable security definer set search_path=public as $$
  select public.accountant_branch_access_ready()
    and exists(select 1 from pg_class where oid='public.finance_first_payment_exceptions'::regclass and relrowsecurity)
    and exists(select 1 from pg_trigger where tgrelid='public.finance_first_payment_exceptions'::regclass
      and tgname='finance_first_payment_exceptions_immutable'
      and tgfoid='public.protect_finance_payment_exception()'::regprocedure and tgenabled='O')
    and exists(select 1 from pg_policy where polrelid='public.finance_first_payment_exceptions'::regclass
      and polname='finance_page_only' and not polpermissive)
    and has_table_privilege('service_role','public.finance_first_payment_exceptions','SELECT')
    and not has_table_privilege('service_role','public.finance_first_payment_exceptions','INSERT,UPDATE,DELETE,TRUNCATE')
    and not has_table_privilege('authenticated','public.finance_first_payment_exceptions','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
    and not has_table_privilege('anon','public.finance_first_payment_exceptions','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
    and not has_function_privilege('authenticated','public.release_finance_payment_exception(uuid,integer,uuid,uuid,text)','EXECUTE')
    and not has_function_privilege('anon','public.release_finance_payment_exception(uuid,integer,uuid,uuid,text)','EXECUTE')
    and has_function_privilege('service_role','public.release_finance_payment_exception(uuid,integer,uuid,uuid,text)','EXECUTE')
    and position('public.finance_first_payment_exceptions'
      in pg_get_functiondef('public.require_finance_payment_for_operations()'::regprocedure))>0
    and position('public.finance_first_payment_exceptions'
      in pg_get_functiondef('public.confirm_finance_first_payment(uuid,integer,numeric,uuid)'::regprocedure))>0
$$;
revoke all on function public.finance_payment_exceptions_ready() from public,anon,authenticated;
grant execute on function public.finance_payment_exceptions_ready() to service_role;

notify pgrst,'reload schema';
commit;
