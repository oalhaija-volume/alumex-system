begin;

-- Preserve the deployed authorization, branch, signature and revision guards.
-- The distinct RPC name avoids PostgREST overload ambiguity for existing clients.
do $exception_amount_rpc$
declare routine record; body text;
  declaration_anchor text:='  normalized_note text:=nullif(btrim(p_note),'''');';
  project_anchor text:='  select * into project from public.projects where id=p_project for update;';
  authorizer_anchor text:='  select * into authorizer from public.profiles where id=p_authorized_by and is_active and status=''Active'' for share;';
  exception_anchor text:='  insert into public.finance_first_payment_exceptions(project_id,authorized_by,authorized_by_name,authorized_by_role,';
  audit_anchor text:='  insert into public.audit_events(actor_id,actor_role,action,entity_type,entity_id,new_value)';
  audit_fields_anchor text:='''source_workflow_revision'',exception_record.source_workflow_revision,''note'',exception_record.note,''payment_received'',false)';
  return_anchor text:='  return to_jsonb(exception_record)||jsonb_build_object(''workflow_revision'',flow.revision+1);';
  amount_guard text:=$guard$  if actual_amount::text in ('NaN','Infinity','-Infinity') or actual_amount<0
    or actual_amount>=10000000000000000 or actual_amount<>round(actual_amount,2) then
    raise exception using errcode='22023',message='Enter an amount of zero or more with up to two decimal places.';
  end if;
$guard$;
  total_guard text:=$guard$  if actual_amount>contract_total then
    raise exception using errcode='22023',message='The payment cannot exceed the signed contract amount.';
  end if;
$guard$;
  receipt_insert text:=$receipt$  if actual_amount>0 then
    insert into public.finance_first_payments(project_id,amount,currency,confirmed_by,confirmed_at,contract_number,source_workflow_revision)
    values(p_project,actual_amount,contract_currency,p_actor,now(),number,flow.revision) returning * into receipt;
  end if;
$receipt$;
  receipt_audit text:=$audit$  if actual_amount>0 then
    insert into public.audit_events(actor_id,actor_role,action,entity_type,entity_id,new_value)
    values(p_actor,employee.role,'finance_first_payment_confirmed','project',p_project,
      jsonb_build_object('amount',receipt.amount,'currency',receipt.currency,'contract_number',receipt.contract_number,
        'source_workflow_revision',receipt.source_workflow_revision,'confirmed_at',receipt.confirmed_at,
        'with_exception',true));
  end if;
$audit$;
begin
  select prosrc,prosecdef,proconfig into routine from pg_proc
    where oid='public.release_finance_payment_exception(uuid,integer,uuid,uuid,text)'::regprocedure;
  body:=routine.prosrc;
  if not routine.prosecdef or not coalesce(routine.proconfig @> array['search_path=public']::text[],false)
    or cardinality(string_to_array(body,declaration_anchor))<>2
    or cardinality(string_to_array(body,project_anchor))<>2
    or cardinality(string_to_array(body,authorizer_anchor))<>2
    or cardinality(string_to_array(body,exception_anchor))<>2
    or cardinality(string_to_array(body,audit_anchor))<>2
    or cardinality(string_to_array(body,audit_fields_anchor))<>2
    or cardinality(string_to_array(body,return_anchor))<>2
    or position('effective_authorizer_role:=public.finance_exception_authorizer_role(p_authorized_by);' in body)=0
    or position('Accountants can only release contracts for their assigned branch.' in body)=0
    or position('or exists(select 1 from public.finance_first_payment_exceptions where project_id=p_project)' in body)=0 then
    raise exception 'Unexpected Finance exception definition; optional exception payments were not installed.';
  end if;
  body:=replace(body,declaration_anchor,declaration_anchor||E'\n  receipt public.finance_first_payments; actual_amount numeric:=coalesce(p_amount,0);');
  body:=replace(body,project_anchor,amount_guard||project_anchor);
  body:=replace(body,authorizer_anchor,total_guard||authorizer_anchor);
  body:=replace(body,exception_anchor,receipt_insert||exception_anchor);
  body:=replace(body,audit_anchor,receipt_audit||audit_anchor);
  body:=replace(body,audit_fields_anchor,
    '''source_workflow_revision'',exception_record.source_workflow_revision,''note'',exception_record.note,''payment_received'',actual_amount>0,''amount'',actual_amount,''currency'',contract_currency)');
  body:=replace(body,return_anchor,
    '  return to_jsonb(exception_record)||jsonb_build_object(''workflow_revision'',flow.revision+1,''receipt'',case when actual_amount>0 then to_jsonb(receipt) else null end);');
  execute format('create function public.release_finance_payment_exception_with_amount(p_project uuid,p_revision integer,p_authorized_by uuid,p_actor uuid,p_note text default null,p_amount numeric default null)
    returns jsonb language plpgsql security definer set search_path=public as %L',body);
end;
$exception_amount_rpc$;
revoke all on function public.release_finance_payment_exception_with_amount(uuid,integer,uuid,uuid,text,numeric) from public,anon,authenticated;
grant execute on function public.release_finance_payment_exception_with_amount(uuid,integer,uuid,uuid,text,numeric) to service_role;

-- Existing clients continue to create a zero-payment exception through the same
-- guarded transaction, with their unchanged five-argument signature and grants.
create or replace function public.release_finance_payment_exception(p_project uuid,p_revision integer,p_authorized_by uuid,p_actor uuid,p_note text default null)
returns jsonb language plpgsql security definer set search_path=public as $$
begin
  return public.release_finance_payment_exception_with_amount(p_project,p_revision,p_authorized_by,p_actor,p_note,null);
end;
$$;

-- The existing title checks now live in the shared amount-aware transaction.
do $authorizer_amount_readiness$
declare definition text;
  previous text:='''public.release_finance_payment_exception(uuid,integer,uuid,uuid,text)''::regprocedure';
  updated text:='''public.release_finance_payment_exception_with_amount(uuid,integer,uuid,uuid,text,numeric)''::regprocedure';
begin
  select pg_get_functiondef('public.finance_exception_authorizers_ready()'::regprocedure) into definition;
  if cardinality(string_to_array(definition,previous))<>3 then
    raise exception 'Unexpected Finance authorizer readiness definition; optional exception payments were not installed.';
  end if;
  execute replace(definition,previous,updated);
end;
$authorizer_amount_readiness$;

create function public.finance_exception_payments_ready() returns boolean
language sql stable security definer set search_path=public as $$
  select public.accountant_branch_access_ready() and public.finance_exception_authorizers_ready()
    and has_function_privilege('service_role','public.release_finance_payment_exception_with_amount(uuid,integer,uuid,uuid,text,numeric)','EXECUTE')
    and not has_function_privilege('authenticated','public.release_finance_payment_exception_with_amount(uuid,integer,uuid,uuid,text,numeric)','EXECUTE')
    and not has_function_privilege('anon','public.release_finance_payment_exception_with_amount(uuid,integer,uuid,uuid,text,numeric)','EXECUTE')
    and exists(select 1 from pg_proc where oid='public.release_finance_payment_exception_with_amount(uuid,integer,uuid,uuid,text,numeric)'::regprocedure
      and prosecdef and proconfig @> array['search_path=public']::text[]
      and position('actual_amount numeric:=coalesce(p_amount,0);' in prosrc)>0
      and position('if actual_amount>contract_total then' in prosrc)>0
      and position('insert into public.finance_first_payments(' in prosrc)>0
      and position('insert into public.finance_first_payment_exceptions(' in prosrc)>0
      and position('''payment_received'',actual_amount>0' in prosrc)>0)
    and position('return public.release_finance_payment_exception_with_amount(p_project,p_revision,p_authorized_by,p_actor,p_note,null);'
      in pg_get_functiondef('public.release_finance_payment_exception(uuid,integer,uuid,uuid,text)'::regprocedure))>0
$$;
revoke all on function public.finance_exception_payments_ready() from public,anon,authenticated;
grant execute on function public.finance_exception_payments_ready() to service_role;

do $exception_amount_readiness$
declare definition text;
  anchor text:='select public.accountant_branch_access_ready()';
begin
  select pg_get_functiondef('public.finance_payment_exceptions_ready()'::regprocedure) into definition;
  if cardinality(string_to_array(definition,anchor))<>2 then
    raise exception 'Unexpected Finance readiness definition; optional exception payments were not installed.';
  end if;
  execute replace(definition,anchor,anchor||' and public.finance_exception_payments_ready()');
end;
$exception_amount_readiness$;

notify pgrst,'reload schema';
commit;
