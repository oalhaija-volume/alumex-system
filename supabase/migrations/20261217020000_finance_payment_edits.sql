begin;

alter table public.finance_project_payments add column edit_revision integer not null default 0 check(edit_revision>=0);

create table public.finance_payment_edits (
  id uuid primary key,
  payment_id uuid not null references public.finance_project_payments(id),
  project_id uuid not null references public.projects(id),
  previous_amount numeric(18,2) not null check(previous_amount>0 and previous_amount<'Infinity'::numeric),
  amount numeric(18,2) not null check(amount>0 and amount<'Infinity'::numeric),
  previous_note text,
  note text check(note is null or char_length(note) between 1 and 2000),
  edited_by uuid not null references public.profiles(id),
  edited_at timestamptz not null default now() check(isfinite(edited_at)),
  source_workflow_revision integer not null check(source_workflow_revision>0),
  previous_edit_revision integer not null check(previous_edit_revision>=0),
  edit_revision integer not null check(edit_revision=previous_edit_revision+1),
  final_payment_reopened boolean not null default false,
  unique(payment_id,edit_revision)
);
create index finance_payment_edits_project_history on public.finance_payment_edits(project_id,edited_at,id);

-- Original final confirmations remain untouched when a correction reopens a
-- balance. Later signoffs are additional immutable snapshots.
create table public.finance_final_payment_reconfirmations (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.operations_project_completions(project_id),
  contract_number text not null check(length(btrim(contract_number)) between 1 and 200),
  confirmed_by uuid not null references public.profiles(id),
  confirmed_at timestamptz not null default now() check(isfinite(confirmed_at)),
  source_workflow_revision integer not null check(source_workflow_revision>0),
  contract_total numeric(18,2) not null check(contract_total>0 and contract_total<'Infinity'::numeric),
  total_paid numeric(18,2) not null check(total_paid>=contract_total and total_paid<'Infinity'::numeric),
  currency text not null check(currency~'^[A-Z]{3}$'),
  unique(project_id,source_workflow_revision)
);
create index finance_final_payment_reconfirmations_history on public.finance_final_payment_reconfirmations(project_id,confirmed_at,id);
alter table public.finance_payment_edits enable row level security;
alter table public.finance_final_payment_reconfirmations enable row level security;
revoke all on public.finance_payment_edits,public.finance_final_payment_reconfirmations from public,anon,authenticated,service_role;
grant select on public.finance_payment_edits,public.finance_final_payment_reconfirmations to service_role;
create policy finance_payment_edits_server_only on public.finance_payment_edits as restrictive for all to authenticated using(false) with check(false);
create policy finance_payment_reconfirmations_server_only on public.finance_final_payment_reconfirmations as restrictive for all to authenticated using(false) with check(false);

create function public.protect_finance_payment_edit() returns trigger
language plpgsql security definer set search_path=public as $$
begin
  raise exception using errcode='42501',message='Payment correction history is immutable.';
end;
$$;
revoke all on function public.protect_finance_payment_edit() from public,anon,authenticated,service_role;
create trigger finance_payment_edits_immutable before update or delete on public.finance_payment_edits
for each row execute function public.protect_finance_payment_edit();
create trigger finance_payment_reconfirmations_immutable before update or delete on public.finance_final_payment_reconfirmations
for each row execute function public.protect_operations_final_payment_record();

-- An audit row created by the private edit transaction is the only permitted
-- route through these triggers. Receipt identity and confirmation metadata stay
-- fixed; arbitrary direct updates and all deletes remain rejected.
create or replace function public.protect_finance_first_payment() returns trigger
language plpgsql security definer set search_path=public as $$
declare correction public.finance_payment_edits; edit_key text:=current_setting('app.finance_payment_edit',true);
begin
  if tg_op='UPDATE' and edit_key ~ '^[0-9a-fA-F-]{36}$' then
    select * into correction from public.finance_payment_edits where id=edit_key::uuid and edited_by=public.audit_actor_id();
    if found and correction.project_id=old.project_id and correction.previous_amount=old.amount and correction.amount=new.amount then
      if tg_table_name='finance_project_payments' then
        if correction.payment_id=old.id
          and correction.previous_note is not distinct from old.note and correction.note is not distinct from new.note
          and correction.previous_edit_revision=old.edit_revision and correction.edit_revision=new.edit_revision
          and (to_jsonb(new)-array['amount','note','edit_revision'])=(to_jsonb(old)-array['amount','note','edit_revision']) then
          return new;
        end if;
      elsif tg_table_name='finance_first_payments' then
        if (to_jsonb(new)-'amount')=(to_jsonb(old)-'amount')
          and exists(select 1 from public.finance_project_payments where id=correction.payment_id and project_id=old.project_id
            and first_payment and amount=new.amount and edit_revision=correction.edit_revision) then
          return new;
        end if;
      end if;
    end if;
  end if;
  raise exception using errcode='42501',message='Use the audited Finance payment correction to edit a recorded payment.';
end;
$$;

create function public.edit_finance_project_payment(p_project uuid,p_revision integer,p_payment uuid,p_edit_revision integer,
  p_edit uuid,p_amount numeric,p_actor uuid,p_note text default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare employee public.profiles; site public.projects; flow public.sales_workflows; payment public.finance_project_payments;
  correction public.finance_payment_edits; normalized_note text:=nullif(btrim(p_note),''); effective_contract jsonb;
  paid numeric; contract_total numeric; reopen boolean:=false;
begin
  perform public.set_audit_actor(p_actor);
  select * into employee from public.profiles where id=p_actor and is_active and status='Active' for share;
  if employee.id is null or employee.role::text not in ('Admin','Finance Manager','Accountant','CFO','Finance / Accountant','Finance') then
    raise exception using errcode='42501',message='Finance access is required to edit payments.';
  end if;
  if p_payment is null or p_edit is null or p_edit_revision is null or p_edit_revision<0
    or p_amount is null or p_amount::text in ('NaN','Infinity','-Infinity') or p_amount<=0
    or p_amount>=10000000000000000 or p_amount<>round(p_amount,2) or char_length(normalized_note)>2000 then
    raise exception using errcode='22023',message='Enter a positive payment amount with up to two decimal places and a valid note.';
  end if;
  select * into site from public.projects where id=p_project for update;
  select * into flow from public.sales_workflows where project_id=p_project for update;
  if site.id is null or site.archived_at is not null or site.sales_status in ('cancelled','lost','closed')
    or flow.project_id is null or flow.stage is distinct from 'operations' or flow.signed_at is null then
    raise exception using errcode='P0002',message='A signed Operations project is required.';
  end if;
  if employee.role::text='Accountant' and (employee.branch is null or employee.branch not in ('Karkh','Rasafa','Najaf')
    or coalesce(nullif(btrim(flow.contract->>'branch'),''),site.branch) is distinct from employee.branch) then
    raise exception using errcode='42501',message='Accountants can only edit payments for their assigned branch.';
  end if;
  select * into payment from public.finance_project_payments where id=p_payment and project_id=p_project for update;
  if not found then raise exception using errcode='P0002',message='Recorded payment not found.'; end if;
  select * into correction from public.finance_payment_edits where id=p_edit;
  if found then
    if correction.payment_id=p_payment and correction.project_id=p_project and correction.edited_by=p_actor
      and correction.amount=p_amount and correction.note is not distinct from normalized_note
      and correction.previous_edit_revision=p_edit_revision and correction.source_workflow_revision=p_revision
      and payment.edit_revision=correction.edit_revision then
      return to_jsonb(payment)||jsonb_build_object('workflow_revision',flow.revision);
    end if;
    raise exception using errcode='40001',message='This payment correction was already recorded. Refresh Finance.';
  end if;
  if p_revision is null or flow.revision<>p_revision or payment.edit_revision<>p_edit_revision then
    raise exception using errcode='40001',message='The payment changed. Refresh Finance before editing it.';
  end if;
  if payment.amount=p_amount and payment.note is not distinct from normalized_note then
    raise exception using errcode='22023',message='Change the payment amount or note before saving.';
  end if;
  select contract into effective_contract from public.contract_document_revisions
    where project_id=p_project and status='signed' and superseded_at is null order by document_revision desc limit 1 for share;
  effective_contract:=coalesce(effective_contract,flow.contract);
  if jsonb_typeof(effective_contract#>'{quotation,total}') is distinct from 'number' then
    raise exception using errcode='22023',message='The signed contract amount is invalid.';
  end if;
  contract_total:=(effective_contract#>>'{quotation,total}')::numeric;
  select coalesce(sum(amount),0)-payment.amount+p_amount into paid from public.finance_project_payments where project_id=p_project;
  reopen:=site.workflow_status::text='final_payment_received' and paid<contract_total;
  insert into public.finance_payment_edits(id,payment_id,project_id,previous_amount,amount,previous_note,note,edited_by,
    source_workflow_revision,previous_edit_revision,edit_revision,final_payment_reopened)
  values(p_edit,p_payment,p_project,payment.amount,p_amount,payment.note,normalized_note,p_actor,
    flow.revision,payment.edit_revision,payment.edit_revision+1,reopen) returning * into correction;
  perform set_config('app.finance_payment_edit',p_edit::text,true);
  update public.finance_project_payments set amount=p_amount,note=normalized_note,edit_revision=correction.edit_revision
    where id=p_payment returning * into payment;
  if payment.first_payment then
    update public.finance_first_payments set amount=p_amount where project_id=p_project;
    if not found then raise exception using errcode='22023',message='The first payment receipt is missing.'; end if;
  end if;
  perform set_config('app.finance_payment_edit','',true);
  update public.sales_workflows set revision=revision+1,updated_at=now() where project_id=p_project;
  if reopen then
    update public.projects set workflow_status='final_payment_requested',responsible_department='finance',last_updated_by=p_actor,updated_at=now()
      where id=p_project;
  end if;
  insert into public.audit_events(actor_id,actor_role,action,entity_type,entity_id,new_value)
  values(p_actor,employee.role,'finance_project_payment_edited','project',p_project,
    jsonb_build_object('edit_id',p_edit,'payment_id',p_payment,'previous_amount',correction.previous_amount,'amount',p_amount,
      'previous_note',correction.previous_note,'note',normalized_note,'edit_revision',correction.edit_revision,
      'edited_at',correction.edited_at,'final_payment_reopened',reopen,'remaining_amount',contract_total-paid));
  return to_jsonb(payment)||jsonb_build_object('workflow_revision',flow.revision+1);
end;
$$;
revoke all on function public.edit_finance_project_payment(uuid,integer,uuid,integer,uuid,numeric,uuid,text) from public,anon,authenticated;
grant execute on function public.edit_finance_project_payment(uuid,integer,uuid,integer,uuid,numeric,uuid,text) to service_role;

do $finance_reconfirmation$
declare definition text;
  previous_guard text:='if exists(select 1 from public.finance_final_payment_confirmations where project_id=p_project) then';
  replacement_guard text:='if exists(select 1 from public.finance_final_payment_confirmations where project_id=p_project) and site.workflow_status::text is distinct from ''final_payment_requested'' then';
  previous_insert text:=$insert$  insert into public.finance_final_payment_confirmations(project_id,contract_number,confirmed_by,source_workflow_revision,contract_total,total_paid,currency)
  values(p_project,number,p_actor,flow.revision,contract_total,paid,contract_currency) returning * into saved;$insert$;
  replacement_insert text:=$insert$  if exists(select 1 from public.finance_final_payment_confirmations where project_id=p_project) then
    insert into public.finance_final_payment_reconfirmations(project_id,contract_number,confirmed_by,source_workflow_revision,contract_total,total_paid,currency)
    values(p_project,number,p_actor,flow.revision,contract_total,paid,contract_currency);
    select r.project_id,r.contract_number,r.confirmed_by,r.confirmed_at,r.source_workflow_revision,r.contract_total,r.total_paid,r.currency into saved
      from public.finance_final_payment_reconfirmations r where r.project_id=p_project and r.source_workflow_revision=flow.revision;
  else
    insert into public.finance_final_payment_confirmations(project_id,contract_number,confirmed_by,source_workflow_revision,contract_total,total_paid,currency)
    values(p_project,number,p_actor,flow.revision,contract_total,paid,contract_currency) returning * into saved;
  end if;$insert$;
begin
  select pg_get_functiondef('public.confirm_finance_final_payment(uuid,integer,uuid)'::regprocedure) into definition;
  if cardinality(string_to_array(definition,previous_guard))<>2 or cardinality(string_to_array(definition,previous_insert))<>2
    or position('if paid<contract_total then' in definition)=0 then raise exception 'Final Finance confirmation differs from review.'; end if;
  execute replace(replace(definition,previous_guard,replacement_guard),previous_insert,replacement_insert);
end;
$finance_reconfirmation$;

create or replace function public.require_operations_final_payment_evidence() returns trigger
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
    select 1 from (
      select project_id,contract_number,source_workflow_revision from public.finance_final_payment_confirmations
      union all select project_id,contract_number,source_workflow_revision from public.finance_final_payment_reconfirmations
    ) confirmation where confirmation.project_id=new.id and confirmation.contract_number=number
      and confirmation.source_workflow_revision>coalesce((select max(source_workflow_revision)
        from public.finance_payment_edits where project_id=new.id and final_payment_reopened),0)) then
    raise exception using errcode='42501',message='Finance must confirm final payment before the project is ready for delivery.';
  end if;
  return new;
end;
$$;

create function public.finance_payment_edits_ready() returns boolean
language sql stable security definer set search_path=public as $$
  select public.finance_unlimited_payments_ready()
    and exists(select 1 from pg_attribute where attrelid='public.finance_project_payments'::regclass
      and attname='edit_revision' and attnotnull and not attisdropped)
    and has_function_privilege('service_role','public.edit_finance_project_payment(uuid,integer,uuid,integer,uuid,numeric,uuid,text)','EXECUTE')
    and not has_function_privilege('authenticated','public.edit_finance_project_payment(uuid,integer,uuid,integer,uuid,numeric,uuid,text)','EXECUTE')
    and not has_function_privilege('anon','public.edit_finance_project_payment(uuid,integer,uuid,integer,uuid,numeric,uuid,text)','EXECUTE')
    and not exists(select 1 from (values ('public.finance_payment_edits'::regclass),('public.finance_final_payment_reconfirmations'::regclass)) tables(id)
      where not exists(select 1 from pg_class where oid=id and relrowsecurity)
        or not has_table_privilege('service_role',id,'SELECT') or has_table_privilege('service_role',id,'INSERT,UPDATE,DELETE,TRUNCATE')
        or has_table_privilege('authenticated',id,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
        or has_table_privilege('anon',id,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE'))
    and exists(select 1 from pg_trigger where tgrelid='public.finance_payment_edits'::regclass and tgname='finance_payment_edits_immutable' and tgenabled='O')
    and exists(select 1 from pg_trigger where tgrelid='public.finance_final_payment_reconfirmations'::regclass and tgname='finance_payment_reconfirmations_immutable' and tgenabled='O')
    and position('public.finance_payment_edits' in pg_get_functiondef('public.protect_finance_first_payment()'::regprocedure))>0
    and position('public.finance_final_payment_reconfirmations' in pg_get_functiondef('public.confirm_finance_final_payment(uuid,integer,uuid)'::regprocedure))>0
    and position('final_payment_reopened' in pg_get_functiondef('public.require_operations_final_payment_evidence()'::regprocedure))>0
$$;
revoke all on function public.finance_payment_edits_ready() from public,anon,authenticated;
grant execute on function public.finance_payment_edits_ready() to service_role;

notify pgrst,'reload schema';
commit;
