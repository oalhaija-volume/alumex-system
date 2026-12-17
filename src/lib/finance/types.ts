import type { ContractSnapshot, SignedEvidence } from '@/lib/workflow/types';

export type FinanceActor = { id: string; role: string; name: string; branch?: string | null };

export function financeContractBranch(contractBranch: unknown, projectBranch: string | null): string | null {
  if (contractBranch === null || contractBranch === undefined) return projectBranch;
  if (typeof contractBranch !== 'string') return null;
  // Match PostgreSQL btrim: malformed non-space whitespace stays unsupported.
  return contractBranch.replace(/^ +| +$/g, '') || projectBranch;
}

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

export type FinancePaymentEdit = {
  id: string; previousAmount: number; amount: number; previousNote: string | null; note: string | null;
  editedByName: string | null; editedAt: string; finalPaymentReopened?: boolean;
};
export type FinancePaymentEditRow = {
  id: string; payment_id: string; project_id: string; previous_amount: number | string; amount: number | string;
  previous_note: string | null; note: string | null; edited_by: string; edited_at: string;
  source_workflow_revision: number; previous_edit_revision: number; edit_revision: number; final_payment_reopened: boolean;
};
export type FinancePayment = FinanceReceipt & {
  id: string; note: string | null; firstPayment: boolean; editRevision?: number;
  editedAt?: string | null; editedByName?: string | null; edits?: FinancePaymentEdit[];
};
export type FinancePaymentRow = FinanceReceiptRow & { id: string; note: string | null; first_payment: boolean; edit_revision?: number };
export type FinanceContractValue = {
  id: string;
  projectId: string;
  amount: number;
  previousAmount: number | null;
  currency: string;
  contractNumber: string;
  recordedBy: string;
  recordedByName: string | null;
  recordedAt: string;
  note: string | null;
  revision: number;
};
export type FinanceContractValueRow = {
  id: string;
  project_id: string;
  amount: number | string;
  previous_amount: number | string | null;
  currency: string;
  contract_number: string;
  recorded_by: string;
  recorded_at: string;
  note: string | null;
  source_workflow_revision: number;
};
export type FinanceBalance = {
  originalTotal: number | null;
  actualTotal?: number | null;
  addedCost: number;
  pendingAddedCost: number;
  totalPaid: number;
  remainingAmount: number | null;
  installmentCount: number;
};

export type FinanceOperationsCompletion = {
  projectId: string;
  contractNumber: string;
  completedBy: string;
  completedByName: string | null;
  completedAt: string;
  revision: number;
};
export type FinanceOperationsCompletionRow = {
  project_id: string;
  contract_number: string;
  completed_by: string;
  completed_at: string;
  source_workflow_revision: number;
};
export type FinanceFinalPaymentConfirmation = {
  projectId: string;
  contractNumber: string;
  confirmedBy: string;
  confirmedByName: string | null;
  confirmedAt: string;
  revision: number;
  contractTotal: number;
  totalPaid: number;
  currency: string;
};
export type FinanceFinalPaymentConfirmationRow = {
  project_id: string;
  contract_number: string;
  confirmed_by: string;
  confirmed_at: string;
  source_workflow_revision: number;
  contract_total: number | string;
  total_paid: number | string;
  currency: string;
};

export const financeExceptionAuthorizerRoles = ['Sales Director', 'CFO', 'Company Owner'] as const;
export type FinanceExceptionAuthorizerRole = typeof financeExceptionAuthorizerRoles[number];
export type FinanceExceptionApprover = { id: string; name: string; role: FinanceExceptionAuthorizerRole };

export type FinancePaymentException = {
  projectId: string;
  authorizedBy: string;
  authorizedByName: string;
  authorizedByRole: FinanceExceptionAuthorizerRole;
  recordedBy: string;
  recordedByName: string | null;
  recordedAt: string;
  note: string | null;
  contractNumber: string;
  revision: number;
};

export type FinancePaymentExceptionRow = {
  project_id: string;
  authorized_by: string;
  authorized_by_name: string;
  authorized_by_role: string;
  recorded_by: string;
  recorded_at: string;
  note: string | null;
  contract_number: string;
  source_workflow_revision: number;
};

export type FinanceExceptionRequest = {
  id: string;
  projectId: string;
  projectNumber: string;
  projectName: string;
  clientName: string;
  branch: string | null;
  contractNumber: string;
  contractTotal: number;
  amount: number;
  currency: string;
  authorizedBy: string;
  authorizedByName: string;
  authorizedByRole: FinanceExceptionAuthorizerRole;
  recordedBy: string;
  recordedByName: string | null;
  recordedAt: string;
  note: string | null;
  revision: number;
  status: 'pending' | 'approved' | 'rejected';
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
};

export type FinanceExceptionRequestRow = {
  id: string;
  project_id: string;
  assigned_to: string;
  assigned_to_name: string;
  assigned_to_role: string;
  requested_by: string;
  requested_at: string;
  note: string | null;
  amount: number | string;
  currency: string;
  contract_number: string;
  contract_total: number | string;
  source_workflow_revision: number;
  status: 'pending' | 'approved' | 'rejected';
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string | null;
};

export type ExceptionsQueueData = { actor: FinanceActor; requests: FinanceExceptionRequest[] };

export type FinanceProjectSummary = {
  id: string;
  project_number: string;
  project_name: string;
  branch: string | null;
  clientName: string;
  contractNumber: string;
  contractTotal: number | null;
  actualContractValue?: FinanceContractValue | null;
  currency: string | null;
  revision: number;
  signedAt: string;
  acceptedAt: string | null;
  status: 'awaiting_payment' | 'exception_pending' | 'received' | 'payment_deferred' | 'already_in_operations' | 'awaiting_final_payment' | 'final_payment_confirmed';
  receipt: FinanceReceipt | null;
  exception: FinancePaymentException | null;
  exceptionRequest?: FinanceExceptionRequest | null;
  balance?: FinanceBalance;
  finalReview?: FinanceOperationsCompletion | null;
  finalConfirmation?: FinanceFinalPaymentConfirmation | null;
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
  exception: FinancePaymentException | null;
  exceptionRequest?: FinanceExceptionRequest | null;
  approvers: FinanceExceptionApprover[];
  signedEvidence: SignedEvidence | null;
  signedCopyAvailable: boolean;
  canConfirm: boolean;
  payments?: FinancePayment[];
  contractValues?: FinanceContractValue[];
  canSetContractValue?: boolean;
  canRecordPayment?: boolean;
  canEditPayments?: boolean;
  canPrint?: boolean;
  documentRevision?: number | null;
  finalReview?: FinanceOperationsCompletion | null;
  finalConfirmation?: FinanceFinalPaymentConfirmation | null;
  canConfirmFinalPayment?: boolean;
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
// The database validates the receipt against the signed contract and branch.
export function financePaymentAmount(value: unknown): string | null {
  const input = typeof value === 'string' ? value.trim() : typeof value === 'number' && Number.isFinite(value) ? String(value) : '';
  if (!/^(?:0|[1-9][0-9]{0,12})(?:\.[0-9]{1,2})?$/.test(input)) return null;
  const amount = Number(input);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 9_999_999_999_999.99) return null;
  return input;
}

// An exception may include a real partial payment. Empty and zero inputs
// normalize to zero without creating a received-payment receipt.
export function financeExceptionPaymentAmount(value: unknown): string | null {
  if (value == null || value === 0) return '0';
  if (typeof value === 'string') {
    const input = value.trim();
    if (!input || /^0(?:\.0{1,2})?$/.test(input)) return '0';
  }
  return financePaymentAmount(value);
}
