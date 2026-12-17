begin;

-- Finance records the complete payable value independently of signed sales
-- documents, including sections or openings agreed after the quotation.
create table public.finance_contract_values (
  id uuid primary key,
  project_id uuid not null references public.projects(id),
  amount numeric(18,2) not null check(amount>0 and amount<=9999999999999.99),
  previous_amount numeric(18,2) check(previous_amount>0 and previous_amount<=9999999999999.99),
  currency text not null check(currency~'^[A-Z]{3}$'),
  contract_number text not null check(length(btrim(contract_number)) between 1 and 200),
  recorded_by uuid not null references public.profiles(id),
  recorded_at timestamptz not null default now() check(isfinite(recorded_at)),
  note text check(note is null or char_length(note) between 1 and 2000),
  source_workflow_revision integer not null check(source_workflow_revision>0),
  final_payment_reopened boolean not null default false,
  unique(project_id,source_workflow_revision)
);
create index finance_contract_values_project_history on public.finance_contract_values(project_id,source_workflow_revision desc);
alter table public.finance_contract_values enable row level security;
revoke all on public.finance_contract_values from public,anon,authenticated,service_role;
grant select on public.finance_contract_values to service_role;
create policy finance_contract_values_server_only on public.finance_contract_values as restrictive for all to authenticated using(false) with check(false);
create trigger finance_contract_values_immutable before update or delete on public.finance_contract_values
for each row execute function public.protect_finance_payment_edit();

-- This private resolver is called only after the caller's project/branch and
-- workflow locks have been checked. A missing historical value may fall back
-- only when correcting an existing receipt; new receipts require a saved value.
create function public.finance_actual_contract_total(p_project uuid,p_currency text,p_number text,p_required boolean default true)
returns numeric language plpgsql stable security definer set search_path=public as $$
declare saved public.finance_contract_values;
begin
  select * into saved from public.finance_contract_values where project_id=p_project
    order by source_workflow_revision desc limit 1;
  if not found then
    if p_required then
      raise exception using errcode='22023',message='Save the actual contract value before recording a payment.';
    end if;
    return null;
  end if;
  if saved.currency is distinct from p_currency or saved.contract_number is distinct from btrim(p_number) then
    raise exception using errcode='22023',message='The actual contract value does not match this contract.';
  end if;
  return saved.amount;
end;
$$;
revoke all on function public.finance_actual_contract_total(uuid,text,text,boolean) from public,anon,authenticated,service_role;

create function public.record_finance_contract_value(p_project uuid,p_revision integer,p_value uuid,p_amount numeric,p_actor uuid,p_note text default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare employee public.profiles; site public.projects; flow public.sales_workflows;
  saved public.finance_contract_values; previous public.finance_contract_values;
  normalized_note text:=nullif(btrim(p_note),''); number text; contract_currency text; paid numeric; reopen boolean:=false;
begin
  perform public.set_audit_actor(p_actor);
  select * into employee from public.profiles where id=p_actor and is_active and status='Active' for share;
  if employee.id is null or employee.role::text not in ('Admin','Finance Manager','Accountant','CFO','Finance / Accountant','Finance') then
    raise exception using errcode='42501',message='Finance access is required to record the actual contract value.';
  end if;
  if p_value is null or p_amount is null or p_amount::text in ('NaN','Infinity','-Infinity') or p_amount<=0
    or p_amount>9999999999999.99 or p_amount<>round(p_amount,2) or char_length(normalized_note)>2000 then
    raise exception using errcode='22023',message='Enter a positive actual contract value with up to two decimal places and a valid note.';
  end if;
  select * into site from public.projects where id=p_project for update;
  select * into flow from public.sales_workflows where project_id=p_project for update;
  if site.id is null or site.archived_at is not null or site.sales_status in ('cancelled','lost','closed')
    or flow.project_id is null or flow.stage not in ('signed','operations') or flow.signed_at is null
    or jsonb_typeof(flow.contract) is distinct from 'object' then
    raise exception using errcode='P0002',message='An active signed Finance contract is required.';
  end if;
  if employee.role::text='Accountant' and (employee.branch is null or employee.branch not in ('Karkh','Rasafa','Najaf')
    or coalesce(nullif(btrim(flow.contract->>'branch'),''),site.branch) is distinct from employee.branch) then
    raise exception using errcode='42501',message='Accountants can only record the actual value for their assigned branch.';
  end if;
  number:=btrim(flow.contract->>'number'); contract_currency:=flow.contract#>>'{quotation,currency}';
  if number is null or length(number) not between 1 and 200 or contract_currency is null or contract_currency!~'^[A-Z]{3}$' then
    raise exception using errcode='22023',message='The signed contract currency or number is invalid.';
  end if;
  select * into saved from public.finance_contract_values where id=p_value;
  if found then
    if saved.project_id=p_project and saved.source_workflow_revision=p_revision and saved.recorded_by=p_actor
      and saved.amount=p_amount and saved.note is not distinct from normalized_note
      and saved.currency=contract_currency and saved.contract_number=number then
      return to_jsonb(saved)||jsonb_build_object('workflow_revision',saved.source_workflow_revision+1);
    end if;
    raise exception using errcode='40001',message='This actual contract value reference was already recorded. Refresh Finance.';
  end if;
  if p_revision is null or p_revision<1 or flow.revision<>p_revision then
    raise exception using errcode='40001',message='The Finance contract changed. Refresh before saving the actual value.';
  end if;
  if exists(select 1 from public.finance_payment_exception_requests where project_id=p_project and status='pending') then
    raise exception using errcode='40001',message='A payment exception is awaiting approval.';
  end if;
  if exists(select 1 from public.finance_project_payments where project_id=p_project
    and (currency is distinct from contract_currency or contract_number is distinct from number)) then
    raise exception using errcode='22023',message='Project receipts must match the signed contract currency and identity.';
  end if;
  select * into previous from public.finance_contract_values where project_id=p_project
    order by source_workflow_revision desc limit 1;
  if previous.id is not null and (previous.currency is distinct from contract_currency or previous.contract_number is distinct from number) then
    raise exception using errcode='22023',message='The previous actual contract value does not match this contract.';
  end if;
  if previous.id is not null and previous.amount=p_amount and previous.note is not distinct from normalized_note then
    raise exception using errcode='22023',message='Change the actual contract value or note before saving.';
  end if;
  select coalesce(sum(amount),0) into paid from public.finance_project_payments where project_id=p_project;
  reopen:=site.workflow_status::text='final_payment_received' and paid<p_amount;
  insert into public.finance_contract_values(id,project_id,amount,previous_amount,currency,contract_number,recorded_by,note,source_workflow_revision,final_payment_reopened)
  values(p_value,p_project,p_amount,previous.amount,contract_currency,number,p_actor,normalized_note,flow.revision,reopen) returning * into saved;
  update public.sales_workflows set revision=revision+1,updated_at=now() where project_id=p_project;
  if reopen then
    update public.projects set workflow_status='final_payment_requested',responsible_department='finance',last_updated_by=p_actor,updated_at=now()
      where id=p_project;
  end if;
  insert into public.audit_events(actor_id,actor_role,action,entity_type,entity_id,new_value)
  values(p_actor,employee.role,'finance_actual_contract_value_recorded','project',p_project,
    jsonb_build_object('value_id',saved.id,'previous_amount',saved.previous_amount,'amount',saved.amount,'currency',saved.currency,
      'contract_number',saved.contract_number,'recorded_at',saved.recorded_at,'note',saved.note,
      'source_workflow_revision',saved.source_workflow_revision,'workflow_revision',flow.revision+1,
      'remaining_amount',p_amount-paid,'final_payment_reopened',reopen));
  return to_jsonb(saved)||jsonb_build_object('workflow_revision',flow.revision+1);
end;
$$;
revoke all on function public.record_finance_contract_value(uuid,integer,uuid,numeric,uuid,text) from public,anon,authenticated;
grant execute on function public.record_finance_contract_value(uuid,integer,uuid,numeric,uuid,text) to service_role;

-- Patch only the reviewed total assignment in existing transactions. All
-- signature, branch, receipt, handoff, amendment and replay safeguards survive.
do $finance_actual_totals$
declare item record; definition text; previous text; replacement text;
begin
  for item in select * from (values
    ('public.confirm_finance_first_payment(uuid,integer,numeric,uuid)',true,'effective_contract'),
    ('public.record_finance_project_payment(uuid,integer,numeric,uuid,uuid,text)',true,'effective_contract'),
    ('public.record_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric)',true,'effective_contract'),
    ('public.request_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric)',true,'flow.contract'),
    ('public.apply_approved_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric)',true,'flow.contract'),
    ('public.confirm_finance_final_payment(uuid,integer,uuid)',true,'effective_contract'),
    ('public.edit_finance_project_payment(uuid,integer,uuid,integer,uuid,numeric,uuid,text)',false,'effective_contract')
  ) routines(signature,required,contract_expression) loop
    previous:=format('  contract_total:=(%s#>>''{quotation,total}'')::numeric;',item.contract_expression);
    replacement:=previous||chr(10)||format('  contract_total:=coalesce(public.finance_actual_contract_total(p_project,%s#>>''{quotation,currency}'',flow.contract->>''number'',%s),contract_total);',
      item.contract_expression,case when item.required then 'true' else 'false' end);
    select pg_get_functiondef(p.oid) into definition from pg_proc p where p.oid=to_regprocedure(item.signature)
      and p.prosecdef and p.proconfig @> array['search_path=public']::text[];
    if definition is null or cardinality(string_to_array(definition,previous))<>2
      or position('where id=p_project for update;' in definition)=0
      or position('flow.revision<>p_revision' in definition)=0 then
      raise exception 'Finance actual-value predecessor differs from review: %',item.signature;
    end if;
    execute replace(definition,previous,replacement);
  end loop;
end;
$finance_actual_totals$;

-- A value increase can reopen an already confirmed project. Both receipt edits
-- and value adjustments invalidate older signoffs without overwriting them.
do $finance_actual_final_evidence$
declare definition text;
  previous text:=$previous$        from public.finance_payment_edits where project_id=new.id and final_payment_reopened),0)) then$previous$;
  replacement text:=$replacement$        from (
          select project_id,source_workflow_revision,final_payment_reopened from public.finance_payment_edits
          union all select project_id,source_workflow_revision,final_payment_reopened from public.finance_contract_values
        ) reopened where project_id=new.id and final_payment_reopened),0)) then$replacement$;
begin
  select pg_get_functiondef('public.require_operations_final_payment_evidence()'::regprocedure) into definition;
  if cardinality(string_to_array(definition,previous))<>2 then raise exception 'Finance final evidence predecessor differs from review.'; end if;
  execute replace(definition,previous,replacement);
end;
$finance_actual_final_evidence$;

create function public.finance_contract_values_ready() returns boolean
language sql stable security definer set search_path=public as $$
  select public.finance_payment_edits_ready()
    and exists(select 1 from pg_class where oid='public.finance_contract_values'::regclass and relrowsecurity)
    and has_table_privilege('service_role','public.finance_contract_values','SELECT')
    and not has_table_privilege('service_role','public.finance_contract_values','INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
    and not has_table_privilege('authenticated','public.finance_contract_values','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
    and not has_table_privilege('anon','public.finance_contract_values','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
    and exists(select 1 from pg_trigger where tgrelid='public.finance_contract_values'::regclass and tgname='finance_contract_values_immutable'
      and tgfoid='public.protect_finance_payment_edit()'::regprocedure and tgenabled='O')
    and has_function_privilege('service_role','public.record_finance_contract_value(uuid,integer,uuid,numeric,uuid,text)','EXECUTE')
    and not has_function_privilege('authenticated','public.record_finance_contract_value(uuid,integer,uuid,numeric,uuid,text)','EXECUTE')
    and not has_function_privilege('anon','public.record_finance_contract_value(uuid,integer,uuid,numeric,uuid,text)','EXECUTE')
    and exists(select 1 from pg_proc where oid='public.record_finance_contract_value(uuid,integer,uuid,numeric,uuid,text)'::regprocedure
      and prosecdef and proconfig @> array['search_path=public']::text[])
    and exists(select 1 from pg_proc where oid='public.finance_actual_contract_total(uuid,text,text,boolean)'::regprocedure
      and prosecdef and provolatile='s' and proconfig @> array['search_path=public']::text[])
    and not has_function_privilege('service_role','public.finance_actual_contract_total(uuid,text,text,boolean)','EXECUTE')
    and not has_function_privilege('authenticated','public.finance_actual_contract_total(uuid,text,text,boolean)','EXECUTE')
    and not has_function_privilege('anon','public.finance_actual_contract_total(uuid,text,text,boolean)','EXECUTE')
    and not exists(select 1 from (values
      ('public.confirm_finance_first_payment(uuid,integer,numeric,uuid)'),
      ('public.record_finance_project_payment(uuid,integer,numeric,uuid,uuid,text)'),
      ('public.record_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric)'),
      ('public.request_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric)'),
      ('public.apply_approved_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric)'),
      ('public.confirm_finance_final_payment(uuid,integer,uuid)'),
      ('public.edit_finance_project_payment(uuid,integer,uuid,integer,uuid,numeric,uuid,text)')
    ) routines(signature) where not exists(select 1 from pg_proc p where p.oid=to_regprocedure(signature)
      and p.prosecdef and p.proconfig @> array['search_path=public']::text[]
      and position('public.finance_actual_contract_total(' in p.prosrc)>0))
    and position('public.finance_contract_values' in pg_get_functiondef('public.require_operations_final_payment_evidence()'::regprocedure))>0
$$;
revoke all on function public.finance_contract_values_ready() from public,anon,authenticated;
grant execute on function public.finance_contract_values_ready() to service_role;

notify pgrst,'reload schema';
commit;
