begin;

-- Finance records an authorization already given by the selected leader. Keep
-- the separate approval inbox and its pending requests intact for older work.
-- Copy the installed transaction so newer branch, signature and audit guards
-- survive; remove only the approval-context and mandatory-payment conditions.
do $direct_finance_exception$
declare original text; direct_body text;
  approval_gate text:=$gate$
  if not exists(select 1 from public.finance_payment_exception_requests request
    where request.project_id=p_project and request.status='approved' and request.assigned_to=p_authorized_by
      and request.requested_by=p_actor and request.decided_by=p_authorized_by
      and request.source_workflow_revision=p_revision and request.amount=coalesce(p_amount,0)
      and public.audit_actor_id()=p_authorized_by) then
    raise exception using errcode='42501',message='The selected authorizer must approve this payment exception first.';
  end if;
$gate$;
  positive_gate text:=$gate$  if coalesce(p_amount,0)<=0 then
    raise exception using errcode='22023',message='An actual first payment is required before Operations handoff.';
  end if;
$gate$;
  exclusion_anchor text:='    or exists(select 1 from public.finance_first_payment_exceptions where project_id=p_project) then';
  total_anchor text:='  if jsonb_typeof(flow.contract#>''{quotation,total}'') is distinct from ''number''';
begin
  select prosrc into original from pg_proc
    where oid='public.apply_approved_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric)'::regprocedure
      and prosecdef and proconfig @> array['search_path=public']::text[];
  if original is null or cardinality(string_to_array(original,approval_gate))<>2
    or cardinality(string_to_array(original,positive_gate))<>2
    or cardinality(string_to_array(original,exclusion_anchor))<>2
    or cardinality(string_to_array(original,total_anchor))<>2
    or cardinality(string_to_array(original,'contract_total numeric;'))<>2
    or position('Accountants can only release contracts for their assigned branch.' in original)=0
    or position('effective_authorizer_role:=public.finance_exception_authorizer_role(p_authorized_by);' in original)=0
    or position('actual_amount numeric:=coalesce(p_amount,0);' in original)=0
    or position('if actual_amount>contract_total then' in original)=0
    or position('flow.revision<>p_revision' in original)=0
    or position('select * into project from public.projects where id=p_project for update;' in original)=0
    or position('select * into flow from public.sales_workflows where project_id=p_project for update;' in original)=0
    or position('if actual_amount>0 then' in original)=0
    or position('insert into public.finance_first_payment_exceptions(' in original)=0 then
    raise exception 'Unexpected Finance exception transaction; direct recording was not installed.';
  end if;
  direct_body:=replace(replace(original,approval_gate,''),positive_gate,'');
  direct_body:=replace(direct_body,exclusion_anchor,
    E'    or exists(select 1 from public.finance_first_payment_exceptions where project_id=p_project)\n    or exists(select 1 from public.finance_payment_exception_requests where project_id=p_project and status=''pending'') then');
  direct_body:=replace(direct_body,'contract_total numeric;','contract_total numeric; effective_contract jsonb;');
  direct_body:=replace(direct_body,total_anchor,
    E'  select contract into effective_contract from public.contract_document_revisions\n    where project_id=p_project and status=''signed'' and superseded_at is null order by document_revision desc limit 1 for share;\n  effective_contract:=coalesce(effective_contract,flow.contract);\n'||total_anchor);
  direct_body:=replace(replace(direct_body,'flow.contract#>','effective_contract#>'),'flow.contract#>>','effective_contract#>>');
  execute format('create function public.record_finance_payment_exception(p_project uuid,p_revision integer,p_authorized_by uuid,p_actor uuid,p_note text default null,p_amount numeric default null)
    returns jsonb language plpgsql security definer set search_path=public as %L',direct_body);
end;
$direct_finance_exception$;
revoke all on function public.record_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric) from public,anon,authenticated;
grant execute on function public.record_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric) to service_role;

-- An immutable authorized exception is sufficient for handoff, including when
-- no money was received. Pending approval requests still block every handoff.
do $direct_finance_operations_gate$
declare definition text;
  declaration_anchor text:='declare target uuid; already_operations boolean:=false; requires_payment boolean:=false;';
  previous text:=E'    select 1 from public.finance_first_payments where project_id=target\n  ) then';
  updated text:=E'    select 1 from public.finance_first_payments where project_id=target\n  ) and not exists(\n    select 1 from public.finance_first_payment_exceptions payment_exception\n    where payment_exception.project_id=target and payment_exception.contract_number=release_contract_number\n  ) then';
  payment_anchor text:='  if requires_payment and not already_operations and not exists(';
  contract_lookup text:=$lookup$  if tg_table_name='sales_workflows' then
    release_contract_number:=btrim(new.contract->>'number');
  else
    select btrim(contract->>'number') into release_contract_number from public.sales_workflows where project_id=target;
  end if;
$lookup$;
begin
  select pg_get_functiondef('public.require_finance_payment_for_operations()'::regprocedure) into definition;
  if cardinality(string_to_array(definition,previous))<>2
    or cardinality(string_to_array(definition,declaration_anchor))<>2
    or cardinality(string_to_array(definition,payment_anchor))<>2
    or position('public.finance_payment_exception_requests' in definition)=0 then
    raise exception 'Unexpected Finance Operations gate; direct recording was not installed.';
  end if;
  definition:=replace(definition,declaration_anchor,declaration_anchor||E'\n  release_contract_number text;');
  definition:=replace(definition,payment_anchor,contract_lookup||payment_anchor);
  execute replace(definition,previous,updated);
end;
$direct_finance_operations_gate$;

-- Keep all existing receipt/ledger/branch/authorizer checks, updating only the
-- old assertion that unpaid exceptions were absent from the handoff trigger.
do $direct_finance_readiness$
declare definition text;
  previous text:=$old$    and position('public.finance_first_payment_exceptions'
      in pg_get_functiondef('public.require_finance_payment_for_operations()'::regprocedure))=0$old$;
  updated text:=$new$    and position('public.finance_first_payment_exceptions'
      in pg_get_functiondef('public.require_finance_payment_for_operations()'::regprocedure))>0$new$;
begin
  select pg_get_functiondef('public.finance_payment_exceptions_ready()'::regprocedure) into definition;
  if cardinality(string_to_array(definition,previous))<>2 then
    raise exception 'Unexpected Finance readiness predicate; direct recording was not installed.';
  end if;
  execute replace(definition,previous,updated);
end;
$direct_finance_readiness$;

create function public.finance_direct_exceptions_ready() returns boolean
language sql stable security definer set search_path=public as $$
  select public.finance_exception_approvals_ready()
    and has_function_privilege('service_role','public.record_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric)','EXECUTE')
    and not has_function_privilege('authenticated','public.record_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric)','EXECUTE')
    and not has_function_privilege('anon','public.record_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric)','EXECUTE')
    and exists(select 1 from pg_proc where oid='public.record_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric)'::regprocedure
      and prosecdef and proconfig @> array['search_path=public']::text[]
      and position('actual_amount numeric:=coalesce(p_amount,0);' in prosrc)>0
      and position('if actual_amount>contract_total then' in prosrc)>0
      and position('effective_contract:=coalesce(effective_contract,flow.contract);' in prosrc)>0
      and position('effective_authorizer_role:=public.finance_exception_authorizer_role(p_authorized_by);' in prosrc)>0
      and position('insert into public.finance_first_payments(' in prosrc)>0
      and position('insert into public.finance_first_payment_exceptions(' in prosrc)>0
      and position('update public.sales_workflows set stage=''operations''' in prosrc)>0
      and position('coalesce(p_amount,0)<=0' in prosrc)=0
      and position('request.status=''approved''' in prosrc)=0)
    and position('public.finance_first_payment_exceptions'
      in pg_get_functiondef('public.require_finance_payment_for_operations()'::regprocedure))>0
$$;
revoke all on function public.finance_direct_exceptions_ready() from public,anon,authenticated;
grant execute on function public.finance_direct_exceptions_ready() to service_role;

notify pgrst,'reload schema';
commit;
