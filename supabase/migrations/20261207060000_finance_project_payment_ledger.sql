begin;

-- The first-payment record continues to authorize handover. All actual receipts
-- are additionally recorded in one immutable project ledger, including partial
-- payments made after handover and after signed scope additions.
create table public.finance_project_payments (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id),
  amount numeric(18,2) not null check (amount>0 and amount<'Infinity'::numeric),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  confirmed_by uuid not null references public.profiles(id),
  confirmed_at timestamptz not null default now(),
  contract_number text not null check (length(btrim(contract_number)) between 1 and 200),
  source_workflow_revision integer not null check (source_workflow_revision>0),
  note text check (note is null or char_length(note) between 1 and 2000),
  first_payment boolean not null default false
);
create index finance_project_payment_history on public.finance_project_payments(project_id,confirmed_at,id);
create unique index finance_project_one_first_payment on public.finance_project_payments(project_id) where first_payment;
alter table public.finance_project_payments enable row level security;
revoke all on public.finance_project_payments from public,anon,authenticated,service_role;
grant select on public.finance_project_payments to service_role;
create policy finance_project_payments_server_only on public.finance_project_payments as restrictive for all to authenticated using(false) with check(false);
create trigger finance_project_payments_immutable before update or delete on public.finance_project_payments
for each row execute function public.protect_finance_first_payment();

insert into public.finance_project_payments(project_id,amount,currency,confirmed_by,confirmed_at,contract_number,source_workflow_revision,first_payment)
select project_id,amount,currency,confirmed_by,confirmed_at,contract_number,source_workflow_revision,true from public.finance_first_payments;

create function public.record_first_payment_in_ledger() returns trigger
language plpgsql security definer set search_path=public as $$
begin
  insert into public.finance_project_payments(project_id,amount,currency,confirmed_by,confirmed_at,contract_number,source_workflow_revision,first_payment)
  values(new.project_id,new.amount,new.currency,new.confirmed_by,new.confirmed_at,new.contract_number,new.source_workflow_revision,true);
  return new;
end;
$$;
revoke all on function public.record_first_payment_in_ledger() from public,anon,authenticated,service_role;
create trigger finance_first_payment_ledger after insert on public.finance_first_payments
for each row execute function public.record_first_payment_in_ledger();

-- Retain historical operations work, but a new unpaid exception cannot release
-- a project. An approver can still approve an exception with real partial money.
do $require_actual_payment$
declare definition text;
  old_gate text:=E'  ) and not exists(\n    select 1 from public.finance_first_payment_exceptions where project_id=target\n  ) then';
  anchor text:='  perform public.set_audit_actor(p_actor);';
begin
  select pg_get_functiondef('public.require_finance_payment_for_operations()'::regprocedure) into definition;
  if cardinality(string_to_array(definition,old_gate))<>2 then raise exception 'Unexpected Finance Operations gate.'; end if;
  execute replace(definition,old_gate,'  ) then');
  select pg_get_functiondef('public.apply_approved_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric)'::regprocedure) into definition;
  if cardinality(string_to_array(definition,anchor))<>2 then raise exception 'Unexpected Finance exception release.'; end if;
  execute replace(definition,anchor,E'  if coalesce(p_amount,0)<=0 then\n    raise exception using errcode=''22023'',message=''An actual first payment is required before Operations handoff.'';\n  end if;\n'||anchor);
  select pg_get_functiondef('public.request_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric)'::regprocedure) into definition;
  if cardinality(string_to_array(definition,anchor))<>2 then raise exception 'Unexpected Finance exception request.'; end if;
  execute replace(definition,anchor,E'  if coalesce(p_amount,0)<=0 then\n    raise exception using errcode=''22023'',message=''An actual first payment is required before Operations handoff.'';\n  end if;\n'||anchor);
end;
$require_actual_payment$;

-- A client can sign an addition while the first payment is still pending.
-- Validate the payable amount against that signed amendment while preserving
-- the original contract, evidence, branch and immutable receipt identity.
do $effective_first_payment_total$
declare definition text;
  anchor text:='  if jsonb_typeof(flow.contract#>''{quotation,total}'') is distinct from ''number''';
begin
  select pg_get_functiondef('public.confirm_finance_first_payment(uuid,integer,numeric,uuid)'::regprocedure) into definition;
  if cardinality(string_to_array(definition,anchor))<>2 or cardinality(string_to_array(definition,'contract_total numeric;'))<>2 then
    raise exception 'Unexpected first payment total validation.';
  end if;
  definition:=replace(definition,'contract_total numeric;','contract_total numeric; effective_contract jsonb;');
  definition:=replace(definition,anchor,E'  select contract into effective_contract from public.contract_document_revisions\n    where project_id=p_project and status=''signed'' and superseded_at is null order by document_revision desc limit 1 for share;\n  effective_contract:=coalesce(effective_contract,flow.contract);\n'||anchor);
  definition:=replace(replace(definition,'flow.contract#>','effective_contract#>'),'flow.contract#>>','effective_contract#>>');
  execute definition;
end;
$effective_first_payment_total$;

create function public.record_finance_project_payment(p_project uuid,p_revision integer,p_amount numeric,p_actor uuid,p_payment uuid,p_note text default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare employee public.profiles; project public.projects; flow public.sales_workflows;
  effective_contract jsonb; saved public.finance_project_payments; contract_total numeric; paid numeric;
  normalized_note text:=nullif(btrim(p_note),'');
begin
  perform public.set_audit_actor(p_actor);
  select * into employee from public.profiles where id=p_actor and is_active and status='Active' for share;
  if employee.id is null or employee.role::text not in ('Admin','Finance Manager','Accountant','CFO','Finance / Accountant','Finance') then
    raise exception using errcode='42501',message='Finance access is required to record project payments.';
  end if;
  if p_payment is null or p_amount is null or p_amount::text in ('NaN','Infinity','-Infinity') or p_amount<=0
    or p_amount>=10000000000000000 or p_amount<>round(p_amount,2) or char_length(normalized_note)>2000 then
    raise exception using errcode='22023',message='Enter a valid payment amount and note.';
  end if;
  select * into project from public.projects where id=p_project for update;
  select * into flow from public.sales_workflows where project_id=p_project for update;
  if project.id is null or project.archived_at is not null or project.sales_status in ('cancelled','lost','closed')
    or flow.project_id is null or flow.stage is distinct from 'operations' or flow.signed_at is null then
    raise exception using errcode='P0002',message='A signed Operations project is required.';
  end if;
  if employee.role::text='Accountant' and (employee.branch is null or employee.branch not in ('Karkh','Rasafa','Najaf')
    or coalesce(nullif(btrim(flow.contract->>'branch'),''),project.branch) is distinct from employee.branch) then
    raise exception using errcode='42501',message='Accountants can only record payments for their assigned branch.';
  end if;
  select * into saved from public.finance_project_payments where id=p_payment;
  if found then
    if saved.project_id=p_project and saved.confirmed_by=p_actor and saved.amount=p_amount and saved.note is not distinct from normalized_note then
      return to_jsonb(saved);
    end if;
    raise exception using errcode='40001',message='This payment reference is already recorded.';
  end if;
  if p_revision is null or flow.revision<>p_revision then raise exception using errcode='40001',message='The contract changed. Refresh Finance.'; end if;
  if exists(select 1 from public.finance_payment_exception_requests where project_id=p_project and status='pending') then
    raise exception using errcode='40001',message='A payment exception is awaiting approval.';
  end if;
  select contract into effective_contract from public.contract_document_revisions
    where project_id=p_project and status='signed' and superseded_at is null order by document_revision desc limit 1 for share;
  effective_contract:=coalesce(effective_contract,flow.contract);
  if jsonb_typeof(effective_contract#>'{quotation,total}') is distinct from 'number'
    or (effective_contract#>>'{quotation,total}') !~ '^[0-9]+([.][0-9]{1,2})?$'
    or effective_contract#>>'{quotation,currency}' !~ '^[A-Z]{3}$' then
    raise exception using errcode='22023',message='The signed contract value is invalid.';
  end if;
  contract_total:=(effective_contract#>>'{quotation,total}')::numeric;
  select coalesce(sum(amount),0) into paid from public.finance_project_payments where project_id=p_project;
  if contract_total<=0 or p_amount>contract_total-paid then
    raise exception using errcode='22023',message='The payment cannot exceed the remaining contract balance.';
  end if;
  if exists(select 1 from public.finance_project_payments where project_id=p_project and currency is distinct from effective_contract#>>'{quotation,currency}') then
    raise exception using errcode='22023',message='The payment currency must match the project receipts.';
  end if;
  insert into public.finance_project_payments(id,project_id,amount,currency,confirmed_by,contract_number,source_workflow_revision,note)
  values(p_payment,p_project,p_amount,effective_contract#>>'{quotation,currency}',p_actor,flow.contract->>'number',flow.revision,normalized_note) returning * into saved;
  insert into public.audit_events(actor_id,actor_role,action,entity_type,entity_id,new_value)
  values(p_actor,employee.role,'finance_project_payment_confirmed','project',p_project,
    jsonb_build_object('payment_id',saved.id,'amount',saved.amount,'currency',saved.currency,'contract_number',saved.contract_number,
      'source_workflow_revision',saved.source_workflow_revision,'confirmed_at',saved.confirmed_at,'remaining_amount',contract_total-paid-p_amount));
  return to_jsonb(saved);
end;
$$;
revoke all on function public.record_finance_project_payment(uuid,integer,numeric,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.record_finance_project_payment(uuid,integer,numeric,uuid,uuid,text) to service_role;

notify pgrst,'reload schema';
commit;
