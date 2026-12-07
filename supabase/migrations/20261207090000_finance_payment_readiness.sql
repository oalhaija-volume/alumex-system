begin;

-- The older readiness predicate expected the now-removed unpaid exception
-- bypass. Preserve every other branch, authorizer, receipt and ACL check while
-- checking the actual-payment gate and the immutable payment ledger instead.
do $finance_actual_payment_readiness$
declare definition text;
  previous text:=$old$    and position('public.finance_first_payment_exceptions'
      in pg_get_functiondef('public.require_finance_payment_for_operations()'::regprocedure))>0$old$;
  replacement text:=$new$    and position('public.finance_first_payments'
      in pg_get_functiondef('public.require_finance_payment_for_operations()'::regprocedure))>0
    and position('public.finance_first_payment_exceptions'
      in pg_get_functiondef('public.require_finance_payment_for_operations()'::regprocedure))=0
    and exists(select 1 from pg_class where oid='public.finance_project_payments'::regclass and relrowsecurity)
    and exists(select 1 from pg_trigger where tgrelid='public.finance_project_payments'::regclass
      and tgname='finance_project_payments_immutable' and tgenabled='O'
      and tgfoid='public.protect_finance_first_payment()'::regprocedure)
    and exists(select 1 from pg_trigger where tgrelid='public.finance_first_payments'::regclass
      and tgname='finance_first_payment_ledger' and tgenabled='O'
      and tgfoid='public.record_first_payment_in_ledger()'::regprocedure)
    and has_table_privilege('service_role','public.finance_project_payments','SELECT')
    and not has_table_privilege('service_role','public.finance_project_payments','INSERT,UPDATE,DELETE,TRUNCATE')
    and not has_table_privilege('authenticated','public.finance_project_payments','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
    and not has_table_privilege('anon','public.finance_project_payments','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
    and has_function_privilege('service_role','public.record_finance_project_payment(uuid,integer,numeric,uuid,uuid,text)','EXECUTE')
    and not has_function_privilege('authenticated','public.record_finance_project_payment(uuid,integer,numeric,uuid,uuid,text)','EXECUTE')
    and not has_function_privilege('anon','public.record_finance_project_payment(uuid,integer,numeric,uuid,uuid,text)','EXECUTE')$new$;
begin
  select pg_get_functiondef('public.finance_payment_exceptions_ready()'::regprocedure) into definition;
  if cardinality(string_to_array(definition,previous))<>2 then
    raise exception 'Unexpected Finance readiness predicate; the payment readiness update was not installed.';
  end if;
  execute replace(definition,previous,replacement);
end;
$finance_actual_payment_readiness$;

notify pgrst,'reload schema';
commit;
