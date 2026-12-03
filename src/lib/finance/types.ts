import type { ContractSnapshot, SignedEvidence } from '@/lib/workflow/types';

export type FinanceActor = { id: string; role: string; name: string };

export type FinanceReceipt = {
  projectId: string;
  amount: number;
  currency: string;
  confirmedAt: string;
  confirmedBy: string;
  confirmedByName: string | null;
  contractNumber: string;
  revision: number;
};

export type FinanceProjectSummary = {
  id: string;
  project_number: string;
  project_name: string;
  branch: string | null;
  clientName: string;
  contractNumber: string;
  contractTotal: number | null;
  currency: string | null;
  revision: number;
  signedAt: string;
  acceptedAt: string | null;
  status: 'awaiting_payment' | 'received' | 'already_in_operations';
  receipt: FinanceReceipt | null;
};

export type FinanceQueueData = {
  actor: FinanceActor;
  projects: FinanceProjectSummary[];
  canConfirm: boolean;
};

export type FinanceProjectData = {
  actor: FinanceActor;
  project: FinanceProjectSummary;
  contract: ContractSnapshot;
  receipt: FinanceReceipt | null;
  signedEvidence: SignedEvidence | null;
  signedCopyAvailable: boolean;
  canConfirm: boolean;
};

export type FinanceReceiptRow = {
  project_id: string;
  amount: number | string;
  currency: string;
  confirmed_by: string;
  confirmed_at: string;
  contract_number: string;
  source_workflow_revision: number;
};

// Decimal strings preserve entered cents and do not silently round money.
// The database performs the final comparison against the signed contract.
export function financePaymentAmount(value: unknown): string | null {
  const input = typeof value === 'string' ? value.trim() : typeof value === 'number' && Number.isFinite(value) ? String(value) : '';
  if (!/^(?:0|[1-9][0-9]{0,12})(?:\.[0-9]{1,2})?$/.test(input)) return null;
  const amount = Number(input);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 9_999_999_999_999.99) return null;
  return input;
}
