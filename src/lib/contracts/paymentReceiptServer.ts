import 'server-only';
import type { createAdminClient } from '@/lib/supabase/admin';
import type { SalesFlow } from '@/lib/workflow/types';
import type { ContractPaymentStatus } from './paymentReceipt';

type Admin = ReturnType<typeof createAdminClient>;

// Call only after full commercial access has been checked for this project.
// The saved schedule describes amounts due; only Finance can confirm receipt.
export async function loadContractPayment(admin: Admin, projectId: string, flow: SalesFlow | null): Promise<ContractPaymentStatus> {
  const unconfirmed: ContractPaymentStatus = { status: 'unconfirmed', receipt: null };
  const unavailable: ContractPaymentStatus = { status: 'unavailable', receipt: null };
  if (!flow?.contract || !flow.signed_at || !['signed', 'operations'].includes(flow.stage)) return unconfirmed;

  const contractNumber = typeof flow.contract.number === 'string' ? flow.contract.number.trim() : '';
  const total = flow.contract.quotation?.total;
  const currency = flow.contract.quotation?.currency;
  if (flow.project_id !== projectId || !contractNumber || !Number.isSafeInteger(flow.revision) || flow.revision < 1
    || !Number.isFinite(Date.parse(flow.signed_at)) || typeof total !== 'number' || !Number.isFinite(total)
    || total <= 0 || total > Number.MAX_SAFE_INTEGER || typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) return unavailable;

  try {
    const result = await admin.from('finance_first_payments')
      .select('project_id,amount,currency,confirmed_at,contract_number,source_workflow_revision')
      .eq('project_id', projectId).eq('contract_number', contractNumber).maybeSingle();
    if (result.error) return unavailable;
    const ledger: Record<string, unknown>[] = [];
    for (let offset = 0; ;) {
      const history = await admin.from('finance_project_payments').select('project_id,amount,currency,confirmed_at,contract_number,source_workflow_revision')
        .eq('project_id', projectId).eq('contract_number', contractNumber).order('confirmed_at').order('id').range(offset, offset + 199);
      if (history.error) return unavailable;
      const rows = (history.data ?? []) as Record<string, unknown>[];
      ledger.push(...rows);
      if (rows.length < 200) break;
      offset += rows.length;
    }
    if (!result.data && !ledger.length) return unconfirmed;
    const row = (result.data ?? ledger[0]) as Record<string, unknown>;
    const amount = typeof row.amount === 'number' || typeof row.amount === 'string' && /^\d+(?:\.\d{1,2})?$/.test(row.amount) ? Number(row.amount) : NaN;
    // Confirmation advances the workflow revision, so a receipt belongs to an
    // earlier or equal revision rather than requiring an exact revision match.
    if (row.project_id !== projectId || row.contract_number !== contractNumber || row.currency !== currency
      || !Number.isFinite(amount) || amount <= 0 || amount > total
      || typeof row.confirmed_at !== 'string' || !Number.isFinite(Date.parse(row.confirmed_at))
      || typeof row.source_workflow_revision !== 'number' || !Number.isSafeInteger(row.source_workflow_revision)
      || row.source_workflow_revision < 1 || row.source_workflow_revision > flow.revision) return unavailable;
    let totalPaid = 0;
    for (const payment of ledger) {
      const received = typeof payment.amount === 'number' || typeof payment.amount === 'string' && /^\d+(?:\.\d{1,2})?$/.test(payment.amount) ? Number(payment.amount) : NaN;
      if (payment.project_id !== projectId || payment.contract_number !== contractNumber || payment.currency !== currency || !Number.isFinite(received) || received <= 0
        || typeof payment.confirmed_at !== 'string' || !Number.isFinite(Date.parse(payment.confirmed_at))
        || typeof payment.source_workflow_revision !== 'number' || !Number.isSafeInteger(payment.source_workflow_revision)
        || payment.source_workflow_revision < 1 || payment.source_workflow_revision > flow.revision) return unavailable;
      totalPaid += received;
    }
    if (!ledger.length || totalPaid < amount) return unavailable;
    return { status: 'confirmed', receipt: { amount, currency, confirmedAt: row.confirmed_at, contractNumber },
      ...(ledger.length > 1 ? { totalPaid: Math.round(totalPaid * 100) / 100, paymentCount: ledger.length } : {}) };
  } catch {
    // Older installations and temporary Finance failures must not turn a
    // scheduled amount into an assertion that money was received.
    return unavailable;
  }
}
