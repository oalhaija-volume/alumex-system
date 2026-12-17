# Finance payment and exception release

Finance can record any positive amount actually received, including amounts
above the signed contract value or remaining balance. Excess receipts appear
as an overpayment. The installment schedule does not cap actual receipts.
Completed Operations work returns to Finance for explicit final confirmation;
confirmation is available when the total received covers or exceeds the contract.
Additional receipts remain available after full payment and final confirmation.

Finance can correct a recorded payment's amount or note from Payment history.
Every correction preserves the prior values, editor, time and revision in an
append-only history. The first-payment receipt and ledger stay synchronized.
Correcting a finalized project below its contract total reopens Finance review;
the original final confirmation remains saved and a later confirmation adds a
new historical snapshot. Concurrent or repeated submissions cannot overwrite a
newer correction.

An authorized exception recorded by Finance moves the signed project directly
to Operations. Its amount may be empty or zero. Only a positive actual amount
creates an immutable payment receipt and payment-ledger entry. The exception
retains the selected active authorizer, Finance recorder, note, contract number
and workflow revision. Existing pending approval requests still require their
selected recipient's decision.

## Database release order

For unrestricted receipts, apply
`supabase/migrations/20261217010000_finance_unlimited_payments.sql` after the
existing Finance and Operations final-payment migrations, before deploying the
updated application. It removes only payment ceilings, relaxes final-confirmation
totals to allow overpayment, and preserves existing receipts and access controls.
Verify `select public.finance_unlimited_payments_ready();` returns true.
Use `scripts/apply-finance-unlimited-payments-migration.mjs` for rollback rehearsal
and reviewed application with `--apply --sha=<reviewed SQL SHA-256>`.

Payment editing additionally requires
`supabase/migrations/20261217020000_finance_payment_edits.sql`. Apply it with
`scripts/apply-finance-payment-edits-migration.mjs` after the unrestricted-payment
migration, then verify `select public.finance_payment_edits_ready();` is true.

Apply `supabase/migrations/20261216010000_finance_direct_exception_release.sql`
to this repository's Alumex database before releasing the updated application.
It depends on the existing Finance migrations through
`20261207090000_finance_payment_readiness.sql` and the contract document revision
table. Do not edit or reapply earlier migration files to install this change.

The additive migration creates the service-role-only
`record_finance_payment_exception(uuid,integer,uuid,uuid,text,numeric)` RPC and
`finance_direct_exceptions_ready()` readiness check. The recording RPC returns
the exception row together with `workflow_revision` and `receipt` (a receipt row
or JSON null) in one atomic result. It preserves branch, role, signed-contract,
revision, immutable-history, audit and pending-request protections. It accepts
the latest signed amendment total while retaining the original contract number.

Check `select public.finance_direct_exceptions_ready();` after applying the
migration. The updated API refuses exception recording until this returns true.

The repository runner `scripts/apply-finance-direct-exception-migration.mjs`
performs a rollback rehearsal by default. Apply with
`node scripts/apply-finance-direct-exception-migration.mjs --apply --sha=<reviewed SQL SHA-256>`
after reviewing the exact migration. The runner validates the Alumex target,
checks exact function sources and private grants, verifies all existing
public/auth/storage data with before-and-after digests, rolls back its synthetic
fixture, and checks Finance readiness. It always rehearses before applying and
writes its verification report under `artifacts/finance-direct-exception-migration-*`.
Environment configuration remains unchanged.

## Verification

Run `node --test tests/finance-direct-exception-database.test.mjs`. It uses the
existing optional repository-local PGlite tool and real Finance SQL routines,
triggers and grants in a disposable database. The SQL fixture
`tests/database/finance-direct-exception-release.sql` can also run in a disposable
Supabase database after migration; its synthetic records are rolled back.

Historical coverage includes 75% and full first payments, zero and partial exceptions,
later payments above 50%, replay protection,
branch and role restrictions, invalid amounts, authorizer validation, legacy
pending approvals, contract identity and readiness when the immutable ledger
trigger is disabled. A signed-amendment case also verifies the current total
without changing the original contract or receipt identity.

`tests/database/finance-unlimited-payments.sql` additionally covers first and
later receipts exceeding the contract, overpaid exceptions, receipts after full
payment, and final confirmation with an overpayment in a disposable database.
