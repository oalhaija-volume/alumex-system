begin;

-- A named authorizer must make their own decision before Finance releases work.
-- Existing immutable receipts and already authorized historical exceptions stay
-- untouched. Pending amounts are reported by Finance, not payment receipts.
create table public.finance_payment_exception_requests (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id),
  assigned_to uuid not null references public.profiles(id),
  assigned_to_name text not null check (length(btrim(assigned_to_name))>0),
  assigned_to_role text not null check (assigned_to_role in ('Sales Director','CFO','Company Owner')),
  requested_by uuid not null references public.profiles(id),
  requested_at timestamptz not null default now(),
  note text check (note is null or (char_length(note) between 1 and 2000 and note=btrim(note))),
  amount numeric(18,2) not null check (amount>=0 and amount<'Infinity'::numeric),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  contract_number text not null check (length(btrim(contract_number)) between 1 and 200),
  contract_total numeric not null check (contract_total>0 and contract_total<'Infinity'::numeric and amount<=contract_total),
  source_workflow_revision integer not null check (source_workflow_revision>0),
  contract_fingerprint text not null check (contract_fingerprint ~ '^[0-9a-f]{32}$'),
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  decided_by uuid references public.profiles(id),
  decided_at timestamptz,
  decision_note text check (decision_note is null or (char_length(decision_note) between 1 and 2000 and decision_note=btrim(decision_note))),
  check ((status='pending' and decided_by is null and decided_at is null and decision_note is null)
    or (status in ('approved','rejected') and decided_by is not null and decided_by=assigned_to and decided_at is not null))
);
create unique index finance_exception_one_pending_project on public.finance_payment_exception_requests(project_id) where status='pending';
create index finance_exception_recipient_queue on public.finance_payment_exception_requests(assigned_to,status,requested_at desc,id);
create index finance_exception_project_history on public.finance_payment_exception_requests(project_id,requested_at desc,id);
alter table public.finance_payment_exception_requests enable row level security;
revoke all on public.finance_payment_exception_requests from public,anon,authenticated,service_role;
grant select on public.finance_payment_exception_requests to service_role;
create policy finance_exception_requests_server_only on public.finance_payment_exception_requests
as restrictive for all to authenticated using(false) with check(false);

create function public.finance_exception_contract_fingerprint(p_contract jsonb,p_evidence jsonb,p_signed_at timestamptz)
returns text language sql immutable set search_path=public as $$
  select md5(jsonb_build_object('contract',p_contract,'evidence',p_evidence,'signed_epoch',extract(epoch from p_signed_at))::text)
$$;
revoke all on function public.finance_exception_contract_fingerprint(jsonb,jsonb,timestamptz) from public,anon,authenticated,service_role;

create function public.protect_finance_exception_request() returns trigger
language plpgsql security definer set search_path=public as $$
begin
  if tg_op='DELETE' then
    raise exception using errcode='42501',message='Payment exception history cannot be deleted.';
  end if;
  if old.status<>'pending' or new.status not in ('approved','rejected')
    or (to_jsonb(new)-array['status','decided_by','decided_at','decision_note'])
      is distinct from (to_jsonb(old)-array['status','decided_by','decided_at','decision_note'])
    or new.decided_by is distinct from old.assigned_to or new.decided_at is null
    or public.audit_actor_id() is distinct from old.assigned_to
    or public.finance_exception_authorizer_role(old.assigned_to) is null then
    raise exception using errcode='42501',message='Only the selected authorizer may decide a pending payment exception.';
  end if;
  return new;
end;
$$;
revoke all on function public.protect_finance_exception_request() from public,anon,authenticated,service_role;
create trigger finance_exception_requests_immutable before update or delete on public.finance_payment_exception_requests
for each row execute function public.protect_finance_exception_request();

-- Preserve the installed release validation/body verbatim, adding a private
-- approval-context gate. The public legacy entry points below only request
-- approval. They cannot execute this private release function directly.
do $finance_exception_request_routines$
declare original text; request_body text; private_body text;
  declaration_anchor text:='  normalized_note text:=nullif(btrim(p_note),'''');';
  audit_actor_anchor text:='  perform public.set_audit_actor(p_actor);';
  receipt_anchor text:=E'  if actual_amount>0 then\n    insert into public.finance_first_payments(';
  exclusion_anchor text:='    or exists(select 1 from public.finance_first_payment_exceptions where project_id=p_project) then';
  request_tail text:=$tail$
  insert into public.finance_payment_exception_requests(project_id,assigned_to,assigned_to_name,assigned_to_role,
    requested_by,note,amount,currency,contract_number,contract_total,source_workflow_revision,contract_fingerprint)
  values(p_project,p_authorized_by,authorizer_name,effective_authorizer_role,p_actor,normalized_note,actual_amount,
    contract_currency,number,contract_total,flow.revision,
    public.finance_exception_contract_fingerprint(flow.contract,flow.evidence,flow.signed_at))
  returning * into request_record;
  insert into public.audit_events(actor_id,actor_role,action,entity_type,entity_id,new_value)
  values(p_actor,employee.role,'finance_payment_exception_requested','project',p_project,
    jsonb_build_object('request_id',request_record.id,'assigned_to',p_authorized_by,'assigned_to_name',authorizer_name,
      'assigned_to_role',effective_authorizer_role,'amount',actual_amount,'currency',contract_currency,
      'contract_number',number,'source_workflow_revision',flow.revision,'note',normalized_note,'status','pending'));
  insert into public.notifications(recipient_id,notification_kind,event_type,entity_type,entity_id,
    title_key,message_key,link_path,payload,deduplication_key)
  values(p_authorized_by,'action_required','finance_exception_requested','project',p_project,
    'paymentExceptionRequested','paymentExceptionRequested','/exceptions?requestId='||request_record.id::text,
    jsonb_build_object('request_id',request_record.id,'project_name',project.project_name,'project_number',project.project_number),
    'finance-exception:'||request_record.id::text||':requested');
  return to_jsonb(request_record);
end;
$tail$;
  private_gate text:=$gate$
  if not exists(select 1 from public.finance_payment_exception_requests request
    where request.project_id=p_project and request.status='approved' and request.assigned_to=p_authorized_by
      and request.requested_by=p_actor and request.decided_by=p_authorized_by
      and request.source_workflow_revision=p_revision and request.amount=coalesce(p_amount,0)
      and public.audit_actor_id()=p_authorized_by) then
    raise exception using errcode='42501',message='The selected authorizer must approve this payment exception first.';
  end if;
$gate$;
begin
  select prosrc into original from pg_proc
    where oid='public.release_finance_payment_exception_with_amount(uuid,integer,uuid,uuid,text,numeric)'::regprocedure
      and prosecdef and proconfig @> array['search_path=public']::text[];
  if original is null or cardinality(string_to_array(original,declaration_anchor))<>2
    or cardinality(string_to_array(original,audit_actor_anchor))<>2
    or cardinality(string_to_array(original,receipt_anchor))<>2
    or cardinality(string_to_array(original,exclusion_anchor))<>2
    or position('Accountants can only release contracts for their assigned branch.' in original)=0
    or position('effective_authorizer_role:=public.finance_exception_authorizer_role(p_authorized_by);' in original)=0
    or position('if actual_amount>contract_total then' in original)=0
    or position('flow.revision<>p_revision' in original)=0
    or position('insert into public.finance_first_payment_exceptions(' in original)=0 then
    raise exception 'Unexpected Finance exception release; the approval workflow was not installed.';
  end if;
  private_body:=replace(original,audit_actor_anchor,private_gate||audit_actor_anchor);
  execute format('create function public.apply_approved_finance_payment_exception(p_project uuid,p_revision integer,p_authorized_by uuid,p_actor uuid,p_note text default null,p_amount numeric default null)
    returns jsonb language plpgsql security definer set search_path=public as %L',private_body);
  request_body:=left(original,strpos(original,receipt_anchor)-1)||request_tail;
  request_body:=replace(request_body,declaration_anchor,declaration_anchor||E'\n  request_record public.finance_payment_exception_requests;');
  request_body:=replace(request_body,exclusion_anchor,
    E'    or exists(select 1 from public.finance_first_payment_exceptions where project_id=p_project)\n    or exists(select 1 from public.finance_payment_exception_requests where project_id=p_project and status=''pending'') then');
  execute format('create function public.request_finance_payment_exception(p_project uuid,p_revision integer,p_authorized_by uuid,p_actor uuid,p_note text default null,p_amount numeric default null)
    returns jsonb language plpgsql security definer set search_path=public as %L',request_body);
end;
$finance_exception_request_routines$;
revoke all on function public.apply_approved_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric) from public,anon,authenticated,service_role;
revoke all on function public.request_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric) from public,anon,authenticated;
grant execute on function public.request_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric) to service_role;

create or replace function public.release_finance_payment_exception_with_amount(p_project uuid,p_revision integer,p_authorized_by uuid,p_actor uuid,p_note text default null,p_amount numeric default null)
returns jsonb language plpgsql security definer set search_path=public as $$
begin
  return public.request_finance_payment_exception(p_project,p_revision,p_authorized_by,p_actor,p_note,p_amount);
end;
$$;

-- Existing RPC signatures remain, but their semantics now always stop at pending.
-- Keep the five-argument wrapper as it was: it delegates to this guarded wrapper.
create function public.decide_finance_payment_exception(p_request uuid,p_actor uuid,p_decision text,p_note text default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare request public.finance_payment_exception_requests; employee public.profiles; project public.projects;
  flow public.sales_workflows; released jsonb; normalized_note text:=nullif(btrim(p_note),'');
begin
  perform public.set_audit_actor(p_actor);
  select * into employee from public.profiles where id=p_actor and is_active and status='Active' for share;
  perform 1 from public.finance_exception_authorizers where profile_id=p_actor for share;
  if employee.id is null or public.finance_exception_authorizer_role(p_actor) is null then
    raise exception using errcode='42501',message='An active payment exception authorizer is required.';
  end if;
  if p_decision not in ('approve','reject') or p_decision is null or char_length(normalized_note)>2000 then
    raise exception using errcode='22023',message='Choose approve or reject and keep the decision note within 2000 characters.';
  end if;
  select * into request from public.finance_payment_exception_requests where id=p_request and assigned_to=p_actor;
  if not found then
    raise exception using errcode='P0002',message='Payment exception request not found.';
  end if;
  -- Match Finance's project -> workflow lock order before locking the request.
  select * into project from public.projects where id=request.project_id for update;
  select * into flow from public.sales_workflows where project_id=request.project_id for update;
  select * into request from public.finance_payment_exception_requests where id=p_request and assigned_to=p_actor for update;
  if request.status is distinct from 'pending' then
    raise exception using errcode='40001',message='This payment exception has already been decided. Reload Exceptions.';
  end if;
  if p_decision='approve' then
    if project.id is null or project.archived_at is not null or project.sales_status in ('cancelled','lost','closed') then
      raise exception using errcode='P0002',message='Project not found.';
    end if;
    if flow.project_id is null or flow.revision<>request.source_workflow_revision
      or public.finance_exception_contract_fingerprint(flow.contract,flow.evidence,flow.signed_at)
        is distinct from request.contract_fingerprint then
      raise exception using errcode='40001',message='The signed contract changed. Ask Finance to submit a new exception request.';
    end if;
  end if;
  update public.finance_payment_exception_requests
  set status=case when p_decision='approve' then 'approved' else 'rejected' end,
    decided_by=p_actor,decided_at=now(),decision_note=normalized_note
  where id=p_request returning * into request;
  if p_decision='approve' then
    released:=public.apply_approved_finance_payment_exception(request.project_id,request.source_workflow_revision,
      request.assigned_to,request.requested_by,request.note,request.amount);
    perform public.set_audit_actor(p_actor);
  end if;
  insert into public.audit_events(actor_id,actor_role,action,entity_type,entity_id,new_value)
  values(p_actor,employee.role,'finance_payment_exception_'||request.status,'project',request.project_id,
    jsonb_build_object('request_id',request.id,'requested_by',request.requested_by,'assigned_to',request.assigned_to,
      'status',request.status,'decided_by',p_actor,'decided_at',request.decided_at,'decision_note',normalized_note,
      'amount',request.amount,'currency',request.currency,'contract_number',request.contract_number,
      'source_workflow_revision',request.source_workflow_revision));
  update public.notifications set read_at=coalesce(read_at,now())
  where recipient_id=p_actor and deduplication_key='finance-exception:'||request.id::text||':requested';
  insert into public.notifications(recipient_id,notification_kind,event_type,entity_type,entity_id,
    title_key,message_key,link_path,payload,deduplication_key)
  values(request.requested_by,'information','finance_exception_'||request.status,'project',request.project_id,
    case when p_decision='approve' then 'paymentExceptionApproved' else 'paymentExceptionRejected' end,
    case when p_decision='approve' then 'paymentExceptionApproved' else 'paymentExceptionRejected' end,
    '/finance?projectId='||request.project_id::text,
    jsonb_build_object('request_id',request.id,'project_name',project.project_name,'project_number',project.project_number),
    'finance-exception:'||request.id::text||':'||request.status);
  return to_jsonb(request)||case when p_decision='approve' then jsonb_build_object('workflow_revision',released->'workflow_revision') else '{}'::jsonb end;
end;
$$;
revoke all on function public.decide_finance_payment_exception(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.decide_finance_payment_exception(uuid,uuid,text,text) to service_role;

-- A pending request blocks every Operations transition, even if a receipt is
-- present. Normal Finance confirmation cannot silently bypass that decision.
do $finance_pending_operations_gate$
declare definition text;
  operations_anchor text:='  if requires_payment and not already_operations and not exists(';
  pending_gate text:=$gate$  if requires_payment and exists(
    select 1 from public.finance_payment_exception_requests where project_id=target and status='pending'
  ) then
    raise exception using errcode='42501',message='The selected authorizer must approve the pending payment exception before Operations handoff.';
  end if;
$gate$;
  receipt_anchor text:='    or exists(select 1 from public.finance_first_payment_exceptions where project_id=p_project) then';
begin
  select pg_get_functiondef('public.require_finance_payment_for_operations()'::regprocedure) into definition;
  if cardinality(string_to_array(definition,operations_anchor))<>2
    or position('public.finance_first_payments' in definition)=0
    or position('public.finance_first_payment_exceptions' in definition)=0 then
    raise exception 'Unexpected Operations Finance gate; exception approvals were not installed.';
  end if;
  execute replace(definition,operations_anchor,pending_gate||operations_anchor);
  select pg_get_functiondef('public.confirm_finance_first_payment(uuid,integer,numeric,uuid)'::regprocedure) into definition;
  if cardinality(string_to_array(definition,receipt_anchor))<>2
    or position('Accountants can only confirm contracts for their assigned branch.' in definition)=0 then
    raise exception 'Unexpected Finance payment confirmation; exception approvals were not installed.';
  end if;
  execute replace(definition,receipt_anchor,
    E'    or exists(select 1 from public.finance_first_payment_exceptions where project_id=p_project)\n    or exists(select 1 from public.finance_payment_exception_requests where project_id=p_project and status=''pending'') then');
end;
$finance_pending_operations_gate$;

-- Ancestor readiness checks inspect the preserved private implementation. Their
-- legacy wrapper ACL checks remain intact, while the new readiness RPC also
-- requires that no API caller can execute the private release function.
do $finance_approval_readiness_sources$
declare definition text; old_signature text:='''public.release_finance_payment_exception_with_amount(uuid,integer,uuid,uuid,text,numeric)''::regprocedure';
  private_signature text:='''public.apply_approved_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric)''::regprocedure';
begin
  select pg_get_functiondef('public.finance_exception_authorizers_ready()'::regprocedure) into definition;
  if cardinality(string_to_array(definition,old_signature))<>3 then
    raise exception 'Unexpected Finance authorizer readiness; exception approvals were not installed.';
  end if;
  execute replace(definition,old_signature,private_signature);
  select pg_get_functiondef('public.finance_exception_payments_ready()'::regprocedure) into definition;
  if cardinality(string_to_array(definition,'where oid='||old_signature))<>2 then
    raise exception 'Unexpected Finance amount readiness; exception approvals were not installed.';
  end if;
  execute replace(definition,'where oid='||old_signature,'where oid='||private_signature);
end;
$finance_approval_readiness_sources$;

create function public.finance_exception_approvals_ready() returns boolean
language sql stable security definer set search_path=public as $$
  select public.finance_payment_exceptions_ready()
    and exists(select 1 from pg_class where oid='public.finance_payment_exception_requests'::regclass and relrowsecurity)
    and exists(select 1 from pg_trigger where tgrelid='public.finance_payment_exception_requests'::regclass
      and tgname='finance_exception_requests_immutable' and tgenabled='O'
      and tgfoid='public.protect_finance_exception_request()'::regprocedure)
    and exists(select 1 from pg_indexes where schemaname='public' and tablename='finance_payment_exception_requests'
      and indexname='finance_exception_one_pending_project' and indexdef like '%UNIQUE%' and indexdef like '%pending%')
    and has_table_privilege('service_role','public.finance_payment_exception_requests','SELECT')
    and not has_table_privilege('service_role','public.finance_payment_exception_requests','INSERT,UPDATE,DELETE,TRUNCATE')
    and not has_table_privilege('authenticated','public.finance_payment_exception_requests','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
    and not has_table_privilege('anon','public.finance_payment_exception_requests','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
    and has_function_privilege('service_role','public.request_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric)','EXECUTE')
    and has_function_privilege('service_role','public.decide_finance_payment_exception(uuid,uuid,text,text)','EXECUTE')
    and not has_function_privilege('authenticated','public.request_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric)','EXECUTE')
    and not has_function_privilege('anon','public.request_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric)','EXECUTE')
    and not has_function_privilege('authenticated','public.decide_finance_payment_exception(uuid,uuid,text,text)','EXECUTE')
    and not has_function_privilege('anon','public.decide_finance_payment_exception(uuid,uuid,text,text)','EXECUTE')
    and not has_function_privilege('service_role','public.apply_approved_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric)','EXECUTE')
    and not has_function_privilege('authenticated','public.apply_approved_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric)','EXECUTE')
    and not has_function_privilege('anon','public.apply_approved_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric)','EXECUTE')
    and position('return public.request_finance_payment_exception('
      in pg_get_functiondef('public.release_finance_payment_exception_with_amount(uuid,integer,uuid,uuid,text,numeric)'::regprocedure))>0
    and position('public.finance_payment_exception_requests'
      in pg_get_functiondef('public.confirm_finance_first_payment(uuid,integer,numeric,uuid)'::regprocedure))>0
    and position('public.finance_payment_exception_requests'
      in pg_get_functiondef('public.require_finance_payment_for_operations()'::regprocedure))>0
$$;
revoke all on function public.finance_exception_approvals_ready() from public,anon,authenticated;
grant execute on function public.finance_exception_approvals_ready() to service_role;

notify pgrst,'reload schema';
commit;
