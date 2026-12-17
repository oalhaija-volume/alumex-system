# Actual contract value in Finance

Before recording a first payment, later payment or payment exception, Finance saves the full actual contract value, including any added sections and openings. The field starts with the signed value and can be updated when the agreed work changes. Enter the complete contract total, not just the cost of additions.

The signed quotation and contract remain unchanged. Finance shows both values and uses the actual value for the remaining balance and final settlement. Every value save records the employee, time, previous value and optional note. Historical receipts remain available before an actual value is recorded.

Increasing a settled project's actual value above its payments returns it to final Finance review. Existing final confirmations remain stored; Finance records additional receipts and explicitly confirms settlement again.

Apply `supabase/migrations/20261217030000_finance_actual_contract_values.sql` after the Finance payment editing migration and before releasing the application changes. The runner `scripts/apply-finance-actual-contract-values-migration.mjs` defaults to a rollback rehearsal. An apply requires `--apply --sha=<reviewed migration SHA-256>`; the runner checks its predecessor routines and preserves business records. This change does not backfill actual values from signed quotations.

Existing pending exception requests also require a saved actual value before approval. If a request predates this step and no value is saved, the selected approver rejects the request; Finance then saves the actual value and records the authorized exception again. Pending requests cannot silently change their reviewed financial context.
