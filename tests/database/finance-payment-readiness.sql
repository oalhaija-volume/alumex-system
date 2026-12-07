-- Schema-only readiness checks; all changes are rolled back by this fixture.
begin;
set local plpgsql.check_asserts=on;

do $readiness$
begin
 assert public.finance_workflow_ready(),'Base Finance workflow readiness regressed';
 assert public.accountant_branch_access_ready(),'Accountant branch readiness regressed';
 assert public.finance_exception_authorizers_ready(),'Finance authorizer readiness regressed';
 assert public.finance_payment_exceptions_ready(),'Finance actual-payment readiness regressed';
 assert public.finance_exception_approvals_ready(),'Finance approval queue readiness regressed';
 assert position('public.finance_first_payment_exceptions' in pg_get_functiondef('public.require_finance_payment_for_operations()'::regprocedure))=0,
  'Readiness restored the unpaid exception bypass';
end;
$readiness$;

-- Fail closed when either immutable money history or automatic first-receipt
-- capture is disabled. Restoring the schema restores all composed predicates.
alter table public.finance_project_payments disable trigger finance_project_payments_immutable;
do $$ begin
 assert not public.finance_payment_exceptions_ready(),'Readiness ignored a disabled immutable payment-history trigger';
 assert not public.finance_exception_approvals_ready(),'Approval readiness bypassed a missing payment-history safeguard';
end $$;
alter table public.finance_project_payments enable trigger finance_project_payments_immutable;
alter table public.finance_first_payments disable trigger finance_first_payment_ledger;
do $$ begin
 assert not public.finance_payment_exceptions_ready(),'Readiness ignored a disabled first-payment ledger trigger';
end $$;
alter table public.finance_first_payments enable trigger finance_first_payment_ledger;
do $$ begin
 assert public.finance_payment_exceptions_ready() and public.finance_exception_approvals_ready(),'Finance readiness did not recover when safeguards were restored';
end $$;
rollback;
