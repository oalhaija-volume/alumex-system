import 'server-only';
import { NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth/adminServer';
import { financeAccessRoles, financeExceptionAccessRoles, isBranchAccountant } from '@/lib/auth/roles';
import { employeeBranches } from '@/lib/intake/projectBranch';
import { createAdminClient } from '@/lib/supabase/admin';
import { hasSupabaseServiceRoleKey } from '@/lib/supabase/config';
import type { ContractSnapshot, SignedEvidence } from '@/lib/workflow/types';
import type { ExceptionsQueueData, FinanceActor, FinanceExceptionApprover, FinanceExceptionRequest, FinanceExceptionRequestRow, FinancePayment, FinancePaymentRow, FinancePaymentException, FinancePaymentExceptionRow, FinanceProjectData, FinanceProjectSummary, FinanceQueueData, FinanceReceipt, FinanceReceiptRow, FinanceOperationsCompletion, FinanceOperationsCompletionRow, FinanceFinalPaymentConfirmation, FinanceFinalPaymentConfirmationRow } from './types';
import { financeContractBranch, financeExceptionAuthorizerRoles } from './types';
import type { FinanceContractValue, FinanceContractValueRow, FinancePaymentEditRow } from './types';
import { financePaymentAmount } from './types';

type Admin = ReturnType<typeof createAdminClient>;
type FinanceRow = {
  project_id: string;
  revision: number;
  stage: string;
  signed_at: string | null;
  accepted_at: string | null;
  contract_number: unknown;
  contract_total: unknown;
  contract_currency: unknown;
  contract_branch: unknown;
  contract_project_name: unknown;
  contract_project_number: unknown;
  contract_client_name: unknown;
  contract_template?: unknown;
  contract_payment_schedule?: unknown;
  contract_payment_schedules?: unknown;
  original_total?: unknown;
  original_contract_number?: unknown;
  pending_added_cost?: number;
  pending_monetary_revision?: boolean;
  document_revision?: number | null;
  contract_values?: FinanceContractValue[];
  contract?: ContractSnapshot | null;
  evidence?: SignedEvidence | null;
  project: {
    id: string;
    project_number: string;
    project_name: string;
    branch: string | null;
    archived_at: string | null;
    sales_status: string;
    status: string | null;
    workflow_status?: string | null;
  };
};
type DatabaseError = { code?: string; message?: string };

export const financeHeaders = { 'Cache-Control': 'private, no-store' };
export const financeUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const pageSize = 200;
const summaryColumns = 'project_id,revision,stage,signed_at,accepted_at,contract_number:contract->>number,contract_total:contract->quotation->>total,contract_currency:contract->quotation->>currency,contract_branch:contract->>branch,contract_project_name:contract->project->>name,contract_project_number:contract->project->>number,contract_client_name:contract->client->>name,contract_template:contract->>template,contract_payment_schedule:contract->agreement2027->paymentSchedule,contract_payment_schedules:contract->agreement2027->paymentSchedules,project:projects!inner(id,branch,project_number,project_name,archived_at,sales_status,status,workflow_status)';
const receiptColumns = 'project_id,amount,currency,confirmed_by,confirmed_at,contract_number,source_workflow_revision';
const exceptionColumns = 'project_id,authorized_by,authorized_by_name,authorized_by_role,recorded_by,recorded_at,note,contract_number,source_workflow_revision';
const requestColumns = 'id,project_id,assigned_to,assigned_to_name,assigned_to_role,requested_by,requested_at,note,amount,currency,contract_number,contract_total,source_workflow_revision,status,decided_by,decided_at,decision_note';
const contractValueColumns = 'id,project_id,amount,previous_amount,currency,contract_number,recorded_by,recorded_at,note,source_workflow_revision';
const missingDatabaseObject = (error: DatabaseError) => ['42P01', '42703', '42883', 'PGRST202', 'PGRST204', 'PGRST205'].includes(error.code ?? '');

export class FinanceLoadError extends Error {
  constructor(message: string, public status = 500) { super(message); }
}

export async function financeAccess() {
  const auth = await requireRole(financeAccessRoles, { allowFinance: true });
  if (!auth.ok) return { response: NextResponse.json({ error: auth.error }, { status: auth.status, headers: financeHeaders }) };
  if (!hasSupabaseServiceRoleKey()) return { response: NextResponse.json({ error: 'Finance is unavailable.' }, { status: 503, headers: financeHeaders }) };
  const branch = employeeBranches.find(value => value === auth.profile?.branch) ?? null;
  if (isBranchAccountant(auth.role) && !branch) return { response: NextResponse.json({ error: 'Ask Admin to assign your accountant branch before opening Finance.' }, { status: 403, headers: financeHeaders }) };
  const actor: FinanceActor = { id: auth.user.id, role: auth.role, name: auth.profile?.full_name ?? auth.profile?.username ?? 'Employee', branch };
  const admin = createAdminClient(auth.user.id);
  if (isBranchAccountant(actor.role)) {
    let ready = false;
    try {
      const readiness = await admin.rpc('accountant_branch_access_ready', {});
      ready = !readiness.error && readiness.data === true;
    } catch { /* An unavailable readiness check must not enable payments. */ }
    if (!ready) return { response: NextResponse.json({ error: 'The accountant branch database update is required.' }, { status: 503, headers: financeHeaders }) };
  }
  return { auth, actor, admin };
}

// Access to this inbox does not grant access to Finance. Even an Admin must be
// an active designated authorizer; individual requests are still recipient-only.
export async function exceptionsAccess() {
  const auth = await requireRole(financeExceptionAccessRoles, { allowFinance: true });
  if (!auth.ok) return { response: NextResponse.json({ error: auth.error }, { status: auth.status, headers: financeHeaders }) };
  if (!hasSupabaseServiceRoleKey()) return { response: NextResponse.json({ error: 'Exceptions are unavailable.' }, { status: 503, headers: financeHeaders }) };
  const admin = createAdminClient(auth.user.id);
  try {
    const role = await admin.rpc('finance_exception_authorizer_role', { p_profile: auth.user.id });
    if (role.error) return { response: NextResponse.json({ error: 'Unable to verify exception access.' }, { status: 503, headers: financeHeaders }) };
    if (!financeExceptionAuthorizerRoles.some(value => value === role.data)) {
      return { response: NextResponse.json({ error: 'Payment exception approval access is required.' }, { status: 403, headers: financeHeaders }) };
    }
  } catch {
    return { response: NextResponse.json({ error: 'Unable to verify exception access.' }, { status: 503, headers: financeHeaders }) };
  }
  const actor: FinanceActor = { id: auth.user.id, role: auth.role, name: auth.profile?.full_name ?? auth.profile?.username ?? 'Employee', branch: auth.profile?.branch ?? null };
  return { auth, actor, admin };
}

export async function requireExceptionApprovalsReady(admin: Admin): Promise<void> {
  try {
    const readiness = await admin.rpc('finance_exception_approvals_ready', {});
    if (!readiness.error && readiness.data === true) return;
  } catch { /* A missing response cannot enable a payment exception. */ }
  throw new FinanceLoadError('The Finance exception approval database update is required.', 503);
}

export async function requireDirectFinanceExceptionsReady(admin: Admin): Promise<void> {
  try {
    const readiness = await admin.rpc('finance_direct_exceptions_ready', {});
    if (!readiness.error && readiness.data === true) return;
  } catch { /* An unavailable release check must not enable an exception. */ }
  throw new FinanceLoadError('The Finance exception database update is required.', 503);
}

export async function requireFinalPaymentReady(admin: Admin): Promise<void> {
  try {
    const readiness = await admin.rpc('operations_final_payment_ready', {});
    if (!readiness.error && readiness.data === true) return;
  } catch { /* An unavailable completion check cannot confirm a final payment. */ }
  throw new FinanceLoadError('The final payment database update is required.', 503);
}

function databaseFailure(error: DatabaseError | null, message: string): void {
  if (error) throw new FinanceLoadError(missingDatabaseObject(error) ? 'The Finance database update is required.' : message, missingDatabaseObject(error) ? 503 : 500);
}

function accountantCanRead(actor: FinanceActor, row: FinanceRow): boolean {
  // The signed contract records the issuing office, which can differ from the
  // project's territory. Only old snapshots without an office use the project.
  return !isBranchAccountant(actor.role) || !!actor.branch
    && employeeBranches.some(branch => branch === actor.branch)
    && financeContractBranch(row.contract_branch, row.project.branch) === actor.branch;
}

function visible(row: FinanceRow | null, actor: FinanceActor): row is FinanceRow {
  return !!row?.project && !!row.signed_at && ['signed', 'operations'].includes(row.stage)
    && !row.project.archived_at && !['cancelled', 'lost', 'closed'].includes(row.project.sales_status)
    && accountantCanRead(actor, row);
}

function text(value: unknown, fallback = '') { return typeof value === 'string' && value.trim() ? value : fallback; }

export function publicFinanceReceipt(row: FinanceReceiptRow, names: ReadonlyMap<string, string> = new Map()): FinanceReceipt {
  const amount = Number(row.amount);
  if (!Number.isFinite(amount) || amount <= 0) throw new FinanceLoadError('The saved payment receipt is invalid.');
  return {
    projectId: row.project_id, amount, currency: row.currency, confirmedAt: row.confirmed_at,
    confirmedBy: row.confirmed_by, confirmedByName: names.get(row.confirmed_by) ?? null,
    contractNumber: row.contract_number, revision: row.source_workflow_revision,
  };
}

export function publicFinancePayment(row: FinancePaymentRow, names: ReadonlyMap<string, string> = new Map()): FinancePayment {
  const editRevision = row.edit_revision ?? 0;
  if (!financeUuid.test(row.id) || typeof row.first_payment !== 'boolean' || (row.note != null && typeof row.note !== 'string')
    || !Number.isSafeInteger(editRevision) || editRevision < 0) throw new FinanceLoadError('The saved payment record is invalid.');
  return { ...publicFinanceReceipt(row, names), id: row.id, note: row.note ?? null, firstPayment: row.first_payment, editRevision };
}

export async function requireFinancePaymentEditsReady(admin: Admin): Promise<void> {
  try {
    const result = await admin.rpc('finance_payment_edits_ready', {});
    if (!result.error && result.data === true) return;
  } catch { /* Editing requires the audited database transaction. */ }
  throw new FinanceLoadError('The Finance payment editing database update is required.', 503);
}

export async function requireFinanceContractValuesReady(admin: Admin): Promise<void> {
  try {
    const result = await admin.rpc('finance_contract_values_ready', {});
    if (!result.error && result.data === true) return;
  } catch { /* Recording a value requires the audited database transaction. */ }
  throw new FinanceLoadError('The Finance actual contract value database update is required.', 503);
}

export function publicFinanceContractValue(row: FinanceContractValueRow, names: ReadonlyMap<string, string> = new Map()): FinanceContractValue {
  if (!row || !financeUuid.test(row.id) || !financeUuid.test(row.project_id) || !financeUuid.test(row.recorded_by)
    || !financePaymentAmount(row.amount) || row.previous_amount !== null && !financePaymentAmount(row.previous_amount)
    || !/^[A-Z]{3}$/.test(row.currency) || !text(row.contract_number) || !Number.isFinite(Date.parse(row.recorded_at))
    || !Number.isSafeInteger(row.source_workflow_revision) || row.source_workflow_revision < 1
    || row.note !== null && (typeof row.note !== 'string' || [...row.note].length > 2000)) {
    throw new FinanceLoadError('The saved actual contract value is invalid.');
  }
  return { id: row.id, projectId: row.project_id, amount: Number(row.amount),
    previousAmount: row.previous_amount === null ? null : Number(row.previous_amount),
    currency: row.currency, contractNumber: row.contract_number, recordedBy: row.recorded_by,
    recordedByName: names.get(row.recorded_by) ?? null, recordedAt: row.recorded_at,
    note: row.note, revision: row.source_workflow_revision };
}

async function applyFinanceContractValues(admin: Admin, records: ReadonlyMap<string, FinanceRow>): Promise<void> {
  const ids = [...records.keys()];
  const rows: FinanceContractValueRow[] = [];
  for (let start = 0; start < ids.length; start += pageSize) {
    for (let offset = 0; ;) {
      const result = await admin.from('finance_contract_values').select(contractValueColumns)
        .in('project_id', ids.slice(start, start + pageSize)).order('source_workflow_revision', { ascending: false })
        .order('id').range(offset, offset + pageSize - 1);
      databaseFailure(result.error, 'Unable to load actual contract value history.');
      const page = (result.data ?? []) as unknown as FinanceContractValueRow[];
      rows.push(...page);
      if (!page.length) break;
      offset += page.length;
    }
  }
  const names = await employeeNames(admin, [...new Set(rows.map(row => row.recorded_by))]);
  for (const row of records.values()) row.contract_values = [];
  for (const row of rows) {
    const value = publicFinanceContractValue(row, names), context = records.get(value.projectId);
    if (!context || value.contractNumber !== (context.original_contract_number ?? context.contract_number)
      || value.currency !== context.contract_currency || value.revision >= context.revision) {
      throw new FinanceLoadError('The saved actual contract value does not match this contract.');
    }
    context.contract_values!.push(value);
  }
  for (const row of records.values()) {
    const history = row.contract_values!.sort((a, b) => b.revision - a.revision);
    if (history.some((value, index) => value.previousAmount !== (history[index + 1]?.amount ?? null)
      || index > 0 && value.revision >= history[index - 1].revision)) {
      throw new FinanceLoadError('The saved actual contract value history is invalid.');
    }
  }
}

export async function requireSavedFinanceContractValue(admin: Admin, row: FinanceRow): Promise<FinanceContractValue> {
  await applyFinanceContractValues(admin, new Map([[row.project_id, row]]));
  const value = row.contract_values?.[0];
  if (!value) throw new FinanceLoadError('Save the actual contract value before recording a payment.', 409);
  return value;
}

export function publicFinanceCompletion(row: FinanceOperationsCompletionRow, names: ReadonlyMap<string, string> = new Map()): FinanceOperationsCompletion {
  if (!row || !financeUuid.test(row.project_id) || !financeUuid.test(row.completed_by) || !text(row.contract_number)
    || !Number.isFinite(Date.parse(row.completed_at)) || !Number.isSafeInteger(row.source_workflow_revision) || row.source_workflow_revision < 1) {
    throw new FinanceLoadError('The saved Operations completion is invalid.');
  }
  return { projectId: row.project_id, contractNumber: row.contract_number, completedBy: row.completed_by,
    completedByName: names.get(row.completed_by) ?? null, completedAt: row.completed_at, revision: row.source_workflow_revision };
}

export function publicFinanceFinalConfirmation(row: FinanceFinalPaymentConfirmationRow, names: ReadonlyMap<string, string> = new Map()): FinanceFinalPaymentConfirmation {
  const total = Number(row?.contract_total), paid = Number(row?.total_paid);
  if (!row || !financeUuid.test(row.project_id) || !financeUuid.test(row.confirmed_by) || !text(row.contract_number)
    || !Number.isFinite(Date.parse(row.confirmed_at)) || !Number.isSafeInteger(row.source_workflow_revision) || row.source_workflow_revision < 1
    || !Number.isFinite(total) || total <= 0 || total > Number.MAX_SAFE_INTEGER || !Number.isFinite(paid) || paid < total || !/^[A-Z]{3}$/.test(row.currency)) {
    throw new FinanceLoadError('The saved final payment confirmation is invalid.');
  }
  return { projectId: row.project_id, contractNumber: row.contract_number, confirmedBy: row.confirmed_by,
    confirmedByName: names.get(row.confirmed_by) ?? null, confirmedAt: row.confirmed_at, revision: row.source_workflow_revision,
    contractTotal: total, totalPaid: paid, currency: row.currency };
}

async function finalReviewsFor(admin: Admin, records: ReadonlyMap<string, FinanceRow>) {
  const ids = [...records.values()].filter(row => row.stage === 'operations').map(row => row.project_id);
  const completions: FinanceOperationsCompletionRow[] = [], confirmations: FinanceFinalPaymentConfirmationRow[] = [];
  for (let start = 0; start < ids.length; start += pageSize) {
    for (const kind of ['completion', 'confirmation'] as const) {
      for (let offset = 0; ;) {
        const result = kind === 'completion'
          ? await admin.from('operations_project_completions').select('project_id,contract_number,completed_by,completed_at,source_workflow_revision')
            .in('project_id', ids.slice(start, start + pageSize)).order('project_id').range(offset, offset + pageSize - 1)
          : await admin.from('finance_final_payment_confirmations').select('project_id,contract_number,confirmed_by,confirmed_at,source_workflow_revision,contract_total,total_paid,currency')
            .in('project_id', ids.slice(start, start + pageSize)).order('project_id').range(offset, offset + pageSize - 1);
        databaseFailure(result.error, 'Unable to load final payment reviews.');
        const page = result.data ?? [];
        if (kind === 'completion') completions.push(...page as unknown as FinanceOperationsCompletionRow[]);
        else confirmations.push(...page as unknown as FinanceFinalPaymentConfirmationRow[]);
        if (!page.length) break;
        offset += page.length;
      }
    }
  }
  const reconfirmedIds = ids.filter(id => records.get(id)?.project.workflow_status === 'final_payment_received');
  for (let start = 0; start < reconfirmedIds.length; start += pageSize) {
    for (let offset = 0; ;) {
      const result = await admin.from('finance_final_payment_reconfirmations')
        .select('project_id,contract_number,confirmed_by,confirmed_at,source_workflow_revision,contract_total,total_paid,currency')
        .in('project_id', reconfirmedIds.slice(start, start + pageSize)).order('source_workflow_revision').order('project_id').range(offset, offset + pageSize - 1);
      databaseFailure(result.error, 'Unable to load final payment reviews.');
      const page = (result.data ?? []) as unknown as FinanceFinalPaymentConfirmationRow[];
      confirmations.push(...page);
      if (!page.length) break;
      offset += page.length;
    }
  }
  const names = await employeeNames(admin, [...new Set([...completions.map(row => row.completed_by), ...confirmations.map(row => row.confirmed_by)])]);
  const reviews = new Map<string, FinanceOperationsCompletion>(), confirmed = new Map<string, FinanceFinalPaymentConfirmation>();
  for (const row of completions) {
    const completion = publicFinanceCompletion(row, names), context = records.get(completion.projectId);
    // Effective signed amendments can use another printed number. The immutable
    // handoff belongs to the original workflow's contract and its source revision.
    const number = context?.contract?.number ?? context?.contract_number;
    if (!context || completion.contractNumber !== (context.original_contract_number ?? number) || completion.revision >= context.revision) {
      throw new FinanceLoadError('The saved Operations completion does not match this contract.');
    }
    reviews.set(completion.projectId, completion);
  }
  for (const row of confirmations) {
    const confirmation = publicFinanceFinalConfirmation(row, names), completion = reviews.get(confirmation.projectId), context = records.get(confirmation.projectId);
    if (!completion || !context || confirmation.contractNumber !== completion.contractNumber
      || confirmation.revision <= completion.revision || confirmation.revision >= context.revision) {
      throw new FinanceLoadError('The saved final payment confirmation does not match this contract.');
    }
    if (context.project.workflow_status !== 'final_payment_requested'
      && (confirmed.get(confirmation.projectId)?.revision ?? 0) < confirmation.revision) confirmed.set(confirmation.projectId, confirmation);
  }
  return { reviews, confirmed };
}

async function paymentsFor(admin: Admin, projectIds: string[]): Promise<Map<string, FinancePayment[]>> {
  const rows: FinancePaymentRow[] = [];
  for (let start = 0; start < projectIds.length; start += pageSize) {
    for (let offset = 0; ;) {
      const result = await admin.from('finance_project_payments').select(`id,${receiptColumns},note,first_payment,edit_revision`)
        .in('project_id', projectIds.slice(start, start + pageSize)).order('confirmed_at').order('id').range(offset, offset + pageSize - 1);
      databaseFailure(result.error, 'Unable to load project payment history.');
      const page = (result.data ?? []) as unknown as FinancePaymentRow[];
      rows.push(...page);
      if (!page.length) break;
      offset += page.length;
    }
  }
  const editedIds = rows.filter(row => (row.edit_revision ?? 0) > 0).map(row => row.id);
  const edits: FinancePaymentEditRow[] = [];
  for (let start = 0; start < editedIds.length; start += pageSize) {
    for (let offset = 0; ;) {
      const result = await admin.from('finance_payment_edits')
        .select('id,payment_id,project_id,previous_amount,amount,previous_note,note,edited_by,edited_at,source_workflow_revision,previous_edit_revision,edit_revision,final_payment_reopened')
        .in('payment_id', editedIds.slice(start, start + pageSize)).order('edit_revision').order('id').range(offset, offset + pageSize - 1);
      databaseFailure(result.error, 'Unable to load payment correction history.');
      const page = (result.data ?? []) as unknown as FinancePaymentEditRow[];
      edits.push(...page);
      if (!page.length) break;
      offset += page.length;
    }
  }
  const names = await employeeNames(admin, [...new Set([...rows.map(row => row.confirmed_by), ...edits.map(edit => edit.edited_by)])]);
  const payments = new Map<string, FinancePayment[]>();
  for (const row of rows) {
    const history = edits.filter(edit => edit.payment_id === row.id).sort((a, b) => a.edit_revision - b.edit_revision);
    if (history.length !== (row.edit_revision ?? 0) || history.some((edit, index) => edit.project_id !== row.project_id
      || !financeUuid.test(edit.id) || !financeUuid.test(edit.edited_by) || !Number.isFinite(Date.parse(edit.edited_at))
      || !Number.isFinite(Number(edit.previous_amount)) || Number(edit.previous_amount) <= 0 || !Number.isFinite(Number(edit.amount)) || Number(edit.amount) <= 0
      || edit.previous_edit_revision !== index || edit.edit_revision !== index + 1)) throw new FinanceLoadError('The saved payment correction history is invalid.');
    const latest = history.at(-1);
    if (latest && (Number(latest.amount) !== Number(row.amount) || latest.note !== row.note)) throw new FinanceLoadError('The saved payment correction history is invalid.');
    const payment: FinancePayment = { ...publicFinancePayment(row, names), editedAt: latest?.edited_at ?? null,
      editedByName: latest ? names.get(latest.edited_by) ?? null : null,
      edits: history.map(edit => ({ id: edit.id, previousAmount: Number(edit.previous_amount), amount: Number(edit.amount),
        previousNote: edit.previous_note, note: edit.note, editedByName: names.get(edit.edited_by) ?? null,
        editedAt: edit.edited_at, finalPaymentReopened: edit.final_payment_reopened })) };
    payments.set(row.project_id, [...(payments.get(row.project_id) ?? []), payment]);
  }
  return payments;
}

// Signed revisions affect the displayed signed total. Finance records its actual
// project value separately, preserving the original workflow and signed evidence.
async function applyEffectiveContracts(admin: Admin, records: ReadonlyMap<string, FinanceRow>): Promise<void> {
  type Revision = { project_id: string; document_revision: number; status: string; revision_reason: string; contract: ContractSnapshot; signed_at: string | null; evidence: SignedEvidence | null };
  const ids = [...records.keys()];
  const revisions = new Map<string, Revision[]>();
  for (let start = 0; start < ids.length; start += pageSize) {
    for (let offset = 0; ;) {
      const result = await admin.from('contract_document_revisions').select('project_id,document_revision,status,revision_reason,contract,signed_at,evidence')
        .in('project_id', ids.slice(start, start + pageSize)).is('superseded_at', null).order('document_revision', { ascending: false }).range(offset, offset + pageSize - 1);
      databaseFailure(result.error, 'Unable to load revised contract amounts.');
      const page = (result.data ?? []) as unknown as Revision[];
      for (const revision of page) revisions.set(revision.project_id, [...(revisions.get(revision.project_id) ?? []), revision]);
      if (!page.length) break;
      offset += page.length;
    }
  }
  for (const [id, row] of records) {
    row.original_contract_number = row.contract_number;
    row.original_total = row.contract_total;
    const history = revisions.get(id) ?? [];
    const signed = history.find(revision => revision.status === 'signed');
    if (signed) {
      const contract = signed.contract;
      if (!contract || !Number.isFinite(contract.quotation?.total) || contract.quotation.total <= 0 || contract.quotation.currency !== row.contract_currency || !contract.number) throw new FinanceLoadError('The revised contract amount is invalid.');
      row.contract_total = contract.quotation.total;
      row.contract_payment_schedule = contract.agreement2027?.paymentSchedule;
      row.contract_payment_schedules = contract.agreement2027?.paymentSchedules;
      row.contract_template = contract.template;
      row.document_revision = signed.document_revision;
      if (row.contract) { row.contract = contract; row.evidence = signed.evidence; row.signed_at = signed.signed_at ?? row.signed_at; }
    }
    row.pending_monetary_revision = history.some(revision => ['scope_addition', 'skylight_removal'].includes(revision.revision_reason) && ['pending_approval', 'approved'].includes(revision.status));
    const pending = history.find(revision => revision.revision_reason === 'scope_addition' && ['pending_approval', 'approved'].includes(revision.status));
    row.pending_added_cost = pending && Number.isFinite(pending.contract?.quotation?.total) ? Math.max(0, Math.round((pending.contract.quotation.total - Number(row.contract_total)) * 100) / 100) : 0;
  }
}

export function publicFinanceException(row: FinancePaymentExceptionRow, names: ReadonlyMap<string, string> = new Map()): FinancePaymentException {
  const role = financeExceptionAuthorizerRoles.find(role => role === row.authorized_by_role);
  if (!role || !financeUuid.test(row.project_id) || !financeUuid.test(row.authorized_by) || !financeUuid.test(row.recorded_by)
    || !text(row.authorized_by_name) || !text(row.contract_number) || !Number.isFinite(Date.parse(row.recorded_at))
    || !Number.isSafeInteger(row.source_workflow_revision) || row.source_workflow_revision < 1) throw new FinanceLoadError('The saved payment exception is invalid.');
  return {
    projectId: row.project_id, authorizedBy: row.authorized_by, authorizedByName: row.authorized_by_name,
    authorizedByRole: role, recordedBy: row.recorded_by, recordedByName: names.get(row.recorded_by) ?? null,
    recordedAt: row.recorded_at, note: row.note ?? null, contractNumber: row.contract_number, revision: row.source_workflow_revision,
  };
}

export function publicFinanceRequest(row: FinanceExceptionRequestRow, names: ReadonlyMap<string, string> = new Map(), context?: FinanceRow): FinanceExceptionRequest {
  const role = financeExceptionAuthorizerRoles.find(role => role === row.assigned_to_role);
  const amount = Number(row.amount), total = Number(row.contract_total);
  const pending = row.status === 'pending';
  if (!role || ![row.id, row.project_id, row.assigned_to, row.requested_by].every(value => typeof value === 'string' && financeUuid.test(value))
    || !text(row.assigned_to_name) || !text(row.contract_number) || !text(row.currency)
    || !Number.isFinite(Date.parse(row.requested_at)) || !Number.isSafeInteger(row.source_workflow_revision) || row.source_workflow_revision < 1
    || !Number.isFinite(amount) || amount < 0 || !Number.isFinite(total) || total <= 0 || total > Number.MAX_SAFE_INTEGER
    || !['pending', 'approved', 'rejected'].includes(row.status)
    || (pending ? row.decided_by != null || row.decided_at != null || row.decision_note != null
      : row.decided_by !== row.assigned_to || !row.decided_at || !Number.isFinite(Date.parse(row.decided_at)))) {
    throw new FinanceLoadError('The saved payment exception request is invalid.');
  }
  return {
    id: row.id, projectId: row.project_id,
    projectNumber: context ? text(context.contract_project_number, context.project.project_number) : '',
    projectName: context ? text(context.contract_project_name, context.project.project_name) : '',
    clientName: context ? text(context.contract_client_name, 'Not recorded') : '',
    branch: context ? financeContractBranch(context.contract_branch, context.project.branch) : null,
    contractNumber: row.contract_number, contractTotal: total, amount, currency: row.currency,
    authorizedBy: row.assigned_to, authorizedByName: row.assigned_to_name, authorizedByRole: role,
    recordedBy: row.requested_by, recordedByName: names.get(row.requested_by) ?? null, recordedAt: row.requested_at,
    note: row.note ?? null, revision: row.source_workflow_revision, status: row.status,
    decidedBy: row.decided_by ?? null, decidedAt: row.decided_at ?? null, decisionNote: row.decision_note ?? null,
  };
}

async function employeeNames(admin: Admin, people: string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  for (let start = 0; start < people.length; start += pageSize) {
    for (let offset = 0; ;) {
      const result = await admin.from('profiles').select('id,full_name,username').in('id', people.slice(start, start + pageSize))
        .order('id').range(offset, offset + pageSize - 1);
      databaseFailure(result.error, 'Unable to load Finance employee names.');
      const page = (result.data ?? []) as { id: string; full_name: string | null; username: string | null }[];
      for (const person of page) names.set(person.id, person.full_name ?? person.username ?? 'Employee');
      if (!page.length) break;
      offset += page.length;
    }
  }
  return names;
}

async function receiptsFor(admin: Admin, projectIds: string[]): Promise<Map<string, FinanceReceipt>> {
  const rows: FinanceReceiptRow[] = [];
  for (let start = 0; start < projectIds.length; start += pageSize) {
    for (let offset = 0; ;) {
      const result = await admin.from('finance_first_payments').select(receiptColumns).in('project_id', projectIds.slice(start, start + pageSize))
        .order('project_id').range(offset, offset + pageSize - 1);
      databaseFailure(result.error, 'Unable to load payment receipts.');
      const page = (result.data ?? []) as unknown as FinanceReceiptRow[];
      rows.push(...page);
      if (!page.length) break;
      offset += page.length;
    }
  }
  const names = await employeeNames(admin, [...new Set(rows.map(row => row.confirmed_by))]);
  return new Map(rows.map(row => [row.project_id, publicFinanceReceipt(row, names)]));
}

async function exceptionsFor(admin: Admin, projectIds: string[]): Promise<Map<string, FinancePaymentException>> {
  const rows: FinancePaymentExceptionRow[] = [];
  for (let start = 0; start < projectIds.length; start += pageSize) {
    for (let offset = 0; ;) {
      const result = await admin.from('finance_first_payment_exceptions').select(exceptionColumns).in('project_id', projectIds.slice(start, start + pageSize))
        .order('project_id').range(offset, offset + pageSize - 1);
      databaseFailure(result.error, 'Unable to load payment exceptions.');
      const page = (result.data ?? []) as unknown as FinancePaymentExceptionRow[];
      rows.push(...page);
      if (!page.length) break;
      offset += page.length;
    }
  }
  const names = await employeeNames(admin, [...new Set(rows.map(row => row.recorded_by))]);
  return new Map(rows.map(row => [row.project_id, publicFinanceException(row, names)]));
}

async function exceptionRequestsFor(admin: Admin, records: ReadonlyMap<string, FinanceRow>): Promise<Map<string, FinanceExceptionRequest>> {
  const ids = [...records.keys()], rows: FinanceExceptionRequestRow[] = [];
  for (let start = 0; start < ids.length; start += pageSize) {
    for (let offset = 0; ;) {
      const result = await admin.from('finance_payment_exception_requests').select(requestColumns)
        .in('project_id', ids.slice(start, start + pageSize)).order('requested_at', { ascending: false }).order('id', { ascending: false })
        .range(offset, offset + pageSize - 1);
      databaseFailure(result.error, 'Unable to load payment exception requests.');
      const page = (result.data ?? []) as FinanceExceptionRequestRow[];
      rows.push(...page);
      if (!page.length) break;
      offset += page.length;
    }
  }
  const names = await employeeNames(admin, [...new Set(rows.map(row => row.requested_by))]);
  const requests = new Map<string, FinanceExceptionRequest>();
  for (const row of rows) {
    const context = records.get(row.project_id);
    if (context && (!requests.has(row.project_id) || row.status === 'pending')) requests.set(row.project_id, publicFinanceRequest(row, names, context));
  }
  return requests;
}

export async function loadExceptionsQueue(admin: Admin, actor: FinanceActor): Promise<ExceptionsQueueData> {
  await requireExceptionApprovalsReady(admin);
  const rows: FinanceExceptionRequestRow[] = [];
  const capturedAt = new Date().toISOString();
  for (let offset = 0; ;) {
    const result = await admin.from('finance_payment_exception_requests').select(requestColumns)
      .eq('assigned_to', actor.id).lte('requested_at', capturedAt).order('requested_at', { ascending: false }).order('id')
      .range(offset, offset + pageSize - 1);
    databaseFailure(result.error, 'Unable to load payment exception requests.');
    const page = (result.data ?? []) as FinanceExceptionRequestRow[];
    if (page.some(row => row.assigned_to !== actor.id)) throw new FinanceLoadError('Unable to verify exception recipients.');
    rows.push(...page);
    if (!page.length) break;
    offset += page.length;
  }
  const ids = [...new Set(rows.map(row => row.project_id))], records = new Map<string, FinanceRow>();
  for (let start = 0; start < ids.length; start += pageSize) {
    for (let offset = 0; ;) {
      // The signed context is loaded only for projects assigned to this inbox.
      // This intentionally does not grant general Finance or project access.
      const result = await admin.from('sales_workflows').select(summaryColumns).in('project_id', ids.slice(start, start + pageSize))
        .order('project_id').range(offset, offset + pageSize - 1);
      databaseFailure(result.error, 'Unable to load exception contract details.');
      const page = (result.data ?? []) as unknown as FinanceRow[];
      for (const row of page) if (row.project && ids.includes(row.project_id)) records.set(row.project_id, row);
      if (!page.length) break;
      offset += page.length;
    }
  }
  const names = await employeeNames(admin, [...new Set(rows.map(row => row.requested_by))]);
  return { actor, requests: rows.filter(row => records.has(row.project_id)).map(row => publicFinanceRequest(row, names, records.get(row.project_id))) };
}

export async function assignedExceptionRequest(admin: Admin, actor: FinanceActor, id: string): Promise<FinanceExceptionRequestRow> {
  const result = await admin.from('finance_payment_exception_requests').select(requestColumns).eq('id', id).eq('assigned_to', actor.id).maybeSingle();
  databaseFailure(result.error, 'Unable to load the payment exception request.');
  const row = result.data as FinanceExceptionRequestRow | null;
  if (!row || row.id !== id || row.assigned_to !== actor.id) throw new FinanceLoadError('Payment exception request not found.', 404);
  publicFinanceRequest(row);
  return row;
}

export async function hasPendingFinanceException(admin: Admin, projectId: string): Promise<boolean> {
  const result = await admin.from('finance_payment_exception_requests').select('id').eq('project_id', projectId).eq('status', 'pending').maybeSingle();
  databaseFailure(result.error, 'Unable to verify pending payment exceptions.');
  return !!result.data;
}

async function exceptionApprovers(admin: Admin): Promise<FinanceExceptionApprover[]> {
  const designations = new Map<string, FinanceExceptionApprover['role']>();
  for (let offset = 0; ;) {
    const result = await admin.from('finance_exception_authorizers').select('profile_id,authorizer_role')
      .order('profile_id').range(offset, offset + pageSize - 1);
    databaseFailure(result.error, 'Unable to load exception authorizers.');
    const page = result.data ?? [];
    for (const designation of page) {
      const role = financeExceptionAuthorizerRoles.find(role => role === designation.authorizer_role);
      if (!role || !financeUuid.test(designation.profile_id)) throw new FinanceLoadError('Unable to load exception authorizers.');
      designations.set(designation.profile_id, role);
    }
    if (!page.length) break;
    offset += page.length;
  }
  const approvers = new Map<string, FinanceExceptionApprover>();
  function include(person: { id: string; full_name: string | null; username: string | null; role: string | null }) {
    const role = designations.get(person.id) ?? financeExceptionAuthorizerRoles.find(role => role === person.role);
    const name = financeContractBranch(person.full_name, null) || financeContractBranch(person.username, null);
    if (role && name && name.trim()) approvers.set(person.id, { id: person.id, name, role });
  }
  for (let offset = 0; ;) {
    const result = await admin.from('profiles').select('id,full_name,username,role').in('role', [...financeExceptionAuthorizerRoles])
      .eq('is_active', true).eq('status', 'Active').order('full_name').order('id').range(offset, offset + pageSize - 1);
    databaseFailure(result.error, 'Unable to load exception authorizers.');
    const page = result.data ?? [];
    for (const person of page) include(person);
    if (!page.length) break;
    offset += page.length;
  }
  // Business approval authority can coexist with a technical Admin account.
  // The server-managed designation never changes that account's system role.
  const assignedIds = [...designations.keys()];
  for (let start = 0; start < assignedIds.length; start += pageSize) {
    for (let offset = 0; ;) {
      const result = await admin.from('profiles').select('id,full_name,username,role').in('id', assignedIds.slice(start, start + pageSize))
        .eq('is_active', true).eq('status', 'Active').order('full_name').order('id').range(offset, offset + pageSize - 1);
      databaseFailure(result.error, 'Unable to load exception authorizers.');
      const page = result.data ?? [];
      for (const person of page) include(person);
      if (!page.length) break;
      offset += page.length;
    }
  }
  return [...approvers.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

function projectSummary(row: FinanceRow, receipt: FinanceReceipt | null, exception: FinancePaymentException | null, request: FinanceExceptionRequest | null = null, payments: FinancePayment[] = [], finalReview: FinanceOperationsCompletion | null = null, finalConfirmation: FinanceFinalPaymentConfirmation | null = null): FinanceProjectSummary {
  if (receipt && exception && (receipt.contractNumber !== exception.contractNumber || receipt.revision !== exception.revision
    || receipt.confirmedBy !== exception.recordedBy || receipt.confirmedAt !== exception.recordedAt)) {
    throw new FinanceLoadError('The saved Finance release is invalid.');
  }
  const rawTotal = typeof row.contract_total === 'number' || typeof row.contract_total === 'string' && row.contract_total.trim() !== '' ? Number(row.contract_total) : NaN;
  const total = Number.isFinite(rawTotal) && rawTotal > 0 && rawTotal <= Number.MAX_SAFE_INTEGER ? rawTotal : null;
  const original = Number(row.original_total ?? row.contract_total);
  const actualContractValue = row.contract_values?.[0] ?? null;
  const payableTotal = actualContractValue?.amount ?? total;
  const totalPaid = Math.round(payments.reduce((sum, payment) => sum + payment.amount, 0) * 100) / 100;
  return {
    id: row.project_id,
    project_number: text(row.contract_project_number, row.project.project_number),
    project_name: text(row.contract_project_name, row.project.project_name),
    branch: financeContractBranch(row.contract_branch, row.project.branch),
    clientName: text(row.contract_client_name, 'Not recorded'),
    contractNumber: text(row.contract_number),
    contractTotal: total,
    actualContractValue,
    currency: text(row.contract_currency) || null,
    revision: row.revision, signedAt: row.signed_at!, acceptedAt: row.accepted_at,
    status: request?.status === 'pending' ? 'exception_pending' : finalConfirmation ? 'final_payment_confirmed' : finalReview ? 'awaiting_final_payment' : receipt ? 'received' : exception ? 'payment_deferred' : row.stage === 'operations' ? 'already_in_operations' : 'awaiting_payment', receipt, exception, exceptionRequest: request,
    finalReview, finalConfirmation,
    balance: { originalTotal: Number.isFinite(original) && original > 0 ? original : null, actualTotal: actualContractValue?.amount ?? null, addedCost: total !== null && Number.isFinite(original) ? Math.round((total - original) * 100) / 100 : 0,
      pendingAddedCost: row.pending_added_cost ?? 0, totalPaid, remainingAmount: payableTotal === null ? null : Math.round((payableTotal - totalPaid) * 100) / 100,
      installmentCount: row.contract_template === 'hybered' && Array.isArray(row.contract_payment_schedules)
        ? row.contract_payment_schedules.reduce((count: number, schedule: unknown) => count + (schedule && typeof schedule === 'object' && 'stages' in schedule && Array.isArray(schedule.stages) ? schedule.stages.length : 0), 0)
        : Array.isArray(row.contract_payment_schedule) && row.contract_payment_schedule.length ? row.contract_payment_schedule.length : row.contract_template === 'commercial' ? 4 : 2 },
  };
}

export async function loadFinanceQueue(admin: Admin, actor: FinanceActor): Promise<FinanceQueueData> {
  const records = new Map<string, FinanceRow>();
  const capturedAt = new Date().toISOString();
  for (let offset = 0; ;) {
    const result = await admin.from('sales_workflows').select(summaryColumns)
      .is('project.archived_at', null).in('stage', ['signed', 'operations'])
      .not('signed_at', 'is', null).lte('signed_at', capturedAt).not('contract', 'is', null).neq('contract', 'null')
      .order('signed_at', { ascending: false }).order('project_id').range(offset, offset + pageSize - 1);
    databaseFailure(result.error, 'Unable to load Finance contracts.');
    const page = (result.data ?? []) as unknown as FinanceRow[];
    for (const row of page) if (visible(row, actor)) records.set(row.project_id, row);
    if (!page.length) break;
    offset += page.length;
  }
  await applyEffectiveContracts(admin, records);
  await applyFinanceContractValues(admin, records);
  const [receipts, exceptions, requests, payments, final] = await Promise.all([receiptsFor(admin, [...records.keys()]), exceptionsFor(admin, [...records.keys()]), exceptionRequestsFor(admin, records), paymentsFor(admin, [...records.keys()]), finalReviewsFor(admin, records)]);
  return { actor, projects: [...records.values()].map(row => projectSummary(row, receipts.get(row.project_id) ?? null, exceptions.get(row.project_id) ?? null, requests.get(row.project_id) ?? null, payments.get(row.project_id) ?? [], final.reviews.get(row.project_id) ?? null, final.confirmed.get(row.project_id) ?? null)), canConfirm: true };
}

function withoutStoragePaths<T>(value: T): T {
  if (Array.isArray(value)) return value.map(withoutStoragePaths) as T;
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !['path', 'storagePath'].includes(key)).map(([key, item]) => [key, withoutStoragePaths(item)])) as T;
  return value;
}

export function financeSignedPath(row: Pick<FinanceRow, 'project_id' | 'evidence' | 'signed_at' | 'contract'>): string | null {
  const path = row.evidence?.path;
  if (!row.contract || !row.signed_at || row.evidence?.method !== 'upload' || typeof path !== 'string' || !path.startsWith(`${row.project_id}/`)) return null;
  const filename = path.slice(row.project_id.length + 1);
  return /^[A-Za-z0-9._-]+$/.test(filename) && filename !== '.' && filename !== '..' ? path : null;
}

export async function financeProject(admin: Admin, actor: FinanceActor, projectId: string): Promise<FinanceRow> {
  const result = await admin.from('sales_workflows').select(`${summaryColumns},contract,evidence`).eq('project_id', projectId)
    .is('project.archived_at', null).in('stage', ['signed', 'operations']).not('signed_at', 'is', null)
    .not('contract', 'is', null).neq('contract', 'null').maybeSingle();
  databaseFailure(result.error, 'Unable to load the Finance contract.');
  const row = result.data as unknown as FinanceRow | null;
  if (!visible(row, actor) || !row.contract || !Array.isArray(row.contract.quotation?.lines)) throw new FinanceLoadError('Finance contract not found.', 404);
  return row;
}

export async function loadFinanceProject(admin: Admin, actor: FinanceActor, projectId: string): Promise<FinanceProjectData> {
  const row = await financeProject(admin, actor, projectId);
  await applyEffectiveContracts(admin, new Map([[projectId, row]]));
  await applyFinanceContractValues(admin, new Map([[projectId, row]]));
  const [receipts, exceptions, requests, paymentRecords, final] = await Promise.all([receiptsFor(admin, [projectId]), exceptionsFor(admin, [projectId]), exceptionRequestsFor(admin, new Map([[projectId, row]])), paymentsFor(admin, [projectId]), finalReviewsFor(admin, new Map([[projectId, row]]))]);
  const receipt = receipts.get(projectId) ?? null;
  const exception = exceptions.get(projectId) ?? null;
  const exceptionRequest = requests.get(projectId) ?? null;
  const canSetContractValue = exceptionRequest?.status !== 'pending';
  const hasActualValue = !!row.contract_values?.length;
  const canConfirm = hasActualValue && row.stage === 'signed' && !receipt && !exception && canSetContractValue;
  const payments = paymentRecords.get(projectId) ?? [];
  const finalReview = final.reviews.get(projectId) ?? null, finalConfirmation = final.confirmed.get(projectId) ?? null;
  const summary = projectSummary(row, receipt, exception, exceptionRequest, payments, finalReview, finalConfirmation);
  return {
    actor, project: summary, contract: withoutStoragePaths(row.contract!), receipt, exception, exceptionRequest,
    approvers: canConfirm ? await exceptionApprovers(admin) : [],
    signedEvidence: withoutStoragePaths(row.evidence ?? null), signedCopyAvailable: !!financeSignedPath(row) && payments.some(payment => payment.amount > 0),
    canConfirm, payments, contractValues: row.contract_values, canSetContractValue,
    canRecordPayment: hasActualValue && row.stage === 'operations' && exceptionRequest?.status !== 'pending',
    canEditPayments: row.stage === 'operations' && payments.length > 0,
    canPrint: payments.some(payment => payment.amount > 0), documentRevision: row.document_revision ?? null,
    finalReview, finalConfirmation,
    canConfirmFinalPayment: hasActualValue && !!finalReview && !finalConfirmation && (summary.balance?.remainingAmount ?? Infinity) <= 0
      && !row.pending_monetary_revision && exceptionRequest?.status !== 'pending',
  };
}

export function financeExceptionDecisionFailure(error: DatabaseError): { status: number; error: string } {
  if (missingDatabaseObject(error)) return { status: 503, error: 'The Finance exception approval database update is required.' };
  if (error.code === '22023' && error.message === 'Save the actual contract value before recording a payment.') {
    return { status: 400, error: 'Reject this request so Finance can save the actual contract value and record the payment exception again.' };
  }
  if (['40001', '23505', 'PT409'].includes(error.code ?? '')) return { status: 409, error: 'The request or signed contract changed. Refresh Exceptions before continuing.' };
  if (error.code === '42501') return { status: 403, error: 'Only the selected exception approver can decide this request.' };
  if (error.code === 'P0002') return { status: 404, error: 'Payment exception request not found.' };
  if (['22023', '23514', 'P0001'].includes(error.code ?? '')) return { status: 400, error: 'This exception cannot be approved. Check the request and signed contract.' };
  return { status: 500, error: 'The exception decision could not be verified. Refresh Exceptions before trying again.' };
}

export function financeFailure(error: DatabaseError, exception = false): { status: number; error: string } {
  if (missingDatabaseObject(error)) return { status: 503, error: 'The Finance database update is required.' };
  if (exception) {
    if (['40001', '23505', 'PT409'].includes(error.code ?? '')) return { status: 409, error: 'The contract or Finance release changed. Refresh Finance before continuing.' };
    if (error.code === '42501') return { status: 403, error: 'You do not have permission to record this exception.' };
    if (error.code === 'P0002') return { status: 404, error: 'Finance contract not found.' };
    if (['22023', '23514', 'P0001'].includes(error.code ?? '')) return { status: 400, error: 'Check the payment amount, exception authorizer and that the signed contract is still awaiting Finance release.' };
    return { status: 500, error: 'Unable to record the exception. Refresh Finance to check the saved record before trying again.' };
  }
  if (['40001', '23505', 'PT409'].includes(error.code ?? '')) return { status: 409, error: 'The contract or payment receipt changed. Refresh Finance before continuing.' };
  if (error.code === '42501') return { status: 403, error: 'You do not have permission to confirm this payment.' };
  if (error.code === 'P0002') return { status: 404, error: 'Finance contract not found.' };
  if (['22023', '23514', 'P0001'].includes(error.code ?? '')) return { status: 400, error: 'Check the payment amount and actual contract value.' };
  return { status: 500, error: 'Unable to confirm the first payment. Refresh Finance before trying again.' };
}
