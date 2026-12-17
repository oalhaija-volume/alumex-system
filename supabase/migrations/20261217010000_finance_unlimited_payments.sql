begin;

-- Actual receipts may exceed the signed value. Preserve the installed access,
-- signature, authorizer, revision, audit, ledger and immutable-history checks.
do $finance_unlimited_receipts$
declare item record; definition text;
  exception_cap text:=$cap$  if actual_amount>contract_total then
    raise exception using errcode='22023',message='The payment cannot exceed the signed contract amount.';
  end if;
$cap$;
begin
  for item in select * from (values
    ('public.confirm_finance_first_payment(uuid,integer,numeric,uuid)',
      'if contract_total<=0 or p_amount>contract_total then', 'if contract_total<=0 then'),
    ('public.record_finance_project_payment(uuid,integer,numeric,uuid,uuid,text)',
      'if contract_total<=0 or p_amount>contract_total-paid then', 'if contract_total<=0 then'),
    ('public.confirm_finance_final_payment(uuid,integer,uuid)',
      'if paid<>contract_total then', 'if paid<contract_total then')
  ) changes(signature,previous,replacement) loop
    select pg_get_functiondef(p.oid) into definition from pg_proc p
      where p.oid=to_regprocedure(item.signature) and p.prosecdef
        and p.proconfig @> array['search_path=public']::text[];
    if definition is null or cardinality(string_to_array(definition,item.previous))<>2 then
      raise exception 'Finance payment routine differs from the reviewed baseline: %',item.signature;
    end if;
    definition:=replace(definition,item.previous,item.replacement);
    if item.signature like '%confirm_finance_first_payment%' then
      definition:=replace(definition,'The first payment cannot exceed the signed contract amount.','The signed contract amount is invalid.');
    elsif item.signature like '%record_finance_project_payment%' then
      definition:=replace(definition,'The payment cannot exceed the remaining contract balance.','The signed contract amount is invalid.');
    end if;
    execute definition;
  end loop;

  for item in select signature from (values
    ('public.record_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric)'),
    ('public.request_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric)'),
    ('public.apply_approved_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric)')
  ) routines(signature) loop
    select pg_get_functiondef(p.oid) into definition from pg_proc p
      where p.oid=to_regprocedure(item.signature) and p.prosecdef
        and p.proconfig @> array['search_path=public']::text[];
    if definition is null or cardinality(string_to_array(definition,exception_cap))<>2 then
      raise exception 'Finance exception routine differs from the reviewed baseline: %',item.signature;
    end if;
    execute replace(definition,exception_cap,'  -- Finance records actual receipts without a contract-value ceiling.'||chr(10));
  end loop;
end;
$finance_unlimited_receipts$;

-- Keep existing constraint names and every validation unrelated to the ceiling.
do $finance_unlimited_constraints$
declare constraint_name text; matches integer;
begin
  select count(*),min(conname) into matches,constraint_name from pg_constraint
    where conrelid='public.finance_payment_exception_requests'::regclass and contype='c' and convalidated
      and position('amount <= contract_total' in pg_get_constraintdef(oid))>0
      and position('contract_total >' in pg_get_constraintdef(oid))>0
      and position('Infinity' in pg_get_constraintdef(oid))>0;
  if matches<>1 then raise exception 'The Finance request amount constraint differs from review.'; end if;
  execute format('alter table public.finance_payment_exception_requests drop constraint %I',constraint_name);
  execute format('alter table public.finance_payment_exception_requests add constraint %I check(contract_total>0 and contract_total<''Infinity''::numeric)',constraint_name);

  select count(*),min(conname) into matches,constraint_name from pg_constraint
    where conrelid='public.finance_final_payment_confirmations'::regclass and contype='c' and convalidated
      and pg_get_constraintdef(oid)='CHECK ((total_paid = contract_total))';
  if matches<>1 then raise exception 'The Finance final paid-total constraint differs from review.'; end if;
  execute format('alter table public.finance_final_payment_confirmations drop constraint %I',constraint_name);
  execute format('alter table public.finance_final_payment_confirmations add constraint %I check(total_paid>=contract_total and total_paid<''Infinity''::numeric)',constraint_name);
end;
$finance_unlimited_constraints$;

-- Older readiness checks must recognize the updated policy while retaining all
-- their existing access, ledger, authorizer and handoff safeguards.
do $finance_unlimited_readiness$
declare item record; definition text;
  previous text:='and position(''if actual_amount>contract_total then'' in prosrc)>0';
  replacement text:='and position(''Finance records actual receipts without a contract-value ceiling.'' in prosrc)>0';
begin
  for item in select signature from (values
    ('public.finance_exception_payments_ready()'),
    ('public.finance_direct_exceptions_ready()')
  ) routines(signature) loop
    select pg_get_functiondef(to_regprocedure(item.signature)) into definition;
    if definition is null or cardinality(string_to_array(definition,previous))<>2 then
      raise exception 'Finance payment readiness differs from review: %',item.signature;
    end if;
    execute replace(definition,previous,replacement);
  end loop;
end;
$finance_unlimited_readiness$;

create function public.finance_unlimited_payments_ready() returns boolean
language sql stable security definer set search_path=public as $$
  select public.operations_final_payment_ready()
    and not exists(select 1 from (values
      ('public.confirm_finance_first_payment(uuid,integer,numeric,uuid)'),
      ('public.record_finance_project_payment(uuid,integer,numeric,uuid,uuid,text)'),
      ('public.record_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric)'),
      ('public.request_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric)'),
      ('public.apply_approved_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric)'),
      ('public.confirm_finance_final_payment(uuid,integer,uuid)')
    ) routines(signature) where not exists(select 1 from pg_proc p where p.oid=to_regprocedure(signature)
      and p.prosecdef and p.proconfig @> array['search_path=public']::text[]
      and position('p_amount>contract_total' in p.prosrc)=0
      and position('actual_amount>contract_total' in p.prosrc)=0
      and position('paid<>contract_total' in p.prosrc)=0))
    and exists(select 1 from pg_proc where oid='public.confirm_finance_final_payment(uuid,integer,uuid)'::regprocedure
      and position('if paid<contract_total then' in prosrc)>0)
    and not exists(select 1 from pg_constraint where conrelid='public.finance_payment_exception_requests'::regclass
      and contype='c' and position('amount <= contract_total' in pg_get_constraintdef(oid))>0)
    and exists(select 1 from pg_constraint where conrelid='public.finance_final_payment_confirmations'::regclass
      and contype='c' and convalidated and position('total_paid >= contract_total' in pg_get_constraintdef(oid))>0
      and position('Infinity' in pg_get_constraintdef(oid))>0)
$$;
revoke all on function public.finance_unlimited_payments_ready() from public,anon,authenticated;
grant execute on function public.finance_unlimited_payments_ready() to service_role;

notify pgrst,'reload schema';
commit;
