import 'server-only';
import { NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth/adminServer';
import { financeAccessRoles } from '@/lib/auth/roles';
import { createAdminClient } from '@/lib/supabase/admin';
import { hasSupabaseServiceRoleKey } from '@/lib/supabase/config';
import type { ContractSnapshot, SignedEvidence } from '@/lib/workflow/types';
import type { FinanceActor, FinanceProjectData, FinanceProjectSummary, FinanceQueueData, FinanceReceipt, FinanceReceiptRow } from './types';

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
  };
};
type DatabaseError = { code?: string; message?: string };

export const financeHeaders = { 'Cache-Control': 'private, no-store' };
export const financeUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const pageSize = 200;
const summaryColumns = 'project_id,revision,stage,signed_at,accepted_at,contract_number:contract->>number,contract_total:contract->quotation->>total,contract_currency:contract->quotation->>currency,contract_branch:contract->>branch,contract_project_name:contract->project->>name,contract_project_number:contract->project->>number,contract_client_name:contract->client->>name,project:projects!inner(id,branch,project_number,project_name,archived_at,sales_status,status)';
const receiptColumns = 'project_id,amount,currency,confirmed_by,confirmed_at,contract_number,source_workflow_revision';
const missingDatabaseObject = (error: DatabaseError) => ['42P01', '42703', '42883', 'PGRST202', 'PGRST204', 'PGRST205'].includes(error.code ?? '');

export class FinanceLoadError extends Error {
  constructor(message: string, public status = 500) { super(message); }
}

export async function financeAccess() {
  const auth = await requireRole(financeAccessRoles, { allowFinance: true });
  if (!auth.ok) return { response: NextResponse.json({ error: auth.error }, { status: auth.status, headers: financeHeaders }) };
  if (!hasSupabaseServiceRoleKey()) return { response: NextResponse.json({ error: 'Finance is unavailable.' }, { status: 503, headers: financeHeaders }) };
  const actor: FinanceActor = { id: auth.user.id, role: auth.role, name: auth.profile?.full_name ?? auth.profile?.username ?? 'Employee' };
  return { auth, actor, admin: createAdminClient(auth.user.id) };
}

function databaseFailure(error: DatabaseError | null, message: string): void {
  if (error) throw new FinanceLoadError(missingDatabaseObject(error) ? 'The Finance database update is required.' : message, missingDatabaseObject(error) ? 503 : 500);
}

function visible(row: FinanceRow | null): row is FinanceRow {
  return !!row?.project && !!row.signed_at && ['signed', 'operations'].includes(row.stage)
    && !row.project.archived_at && !['cancelled', 'lost', 'closed'].includes(row.project.sales_status);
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
  const names = new Map<string, string>();
  const people = [...new Set(rows.map(row => row.confirmed_by))];
  for (let start = 0; start < people.length; start += pageSize) {
    for (let offset = 0; ;) {
      const result = await admin.from('profiles').select('id,full_name,username').in('id', people.slice(start, start + pageSize))
        .order('id').range(offset, offset + pageSize - 1);
      databaseFailure(result.error, 'Unable to load payment confirmation names.');
      const page = (result.data ?? []) as { id: string; full_name: string | null; username: string | null }[];
      for (const person of page) names.set(person.id, person.full_name ?? person.username ?? 'Employee');
      if (!page.length) break;
      offset += page.length;
    }
  }
  return new Map(rows.map(row => [row.project_id, publicFinanceReceipt(row, names)]));
}

function projectSummary(row: FinanceRow, receipt: FinanceReceipt | null): FinanceProjectSummary {
  const rawTotal = typeof row.contract_total === 'number' || typeof row.contract_total === 'string' && row.contract_total.trim() !== '' ? Number(row.contract_total) : NaN;
  return {
    id: row.project_id,
    project_number: text(row.contract_project_number, row.project.project_number),
    project_name: text(row.contract_project_name, row.project.project_name),
    branch: text(row.contract_branch, row.project.branch ?? '') || null,
    clientName: text(row.contract_client_name, 'Not recorded'),
    contractNumber: text(row.contract_number),
    contractTotal: Number.isFinite(rawTotal) && rawTotal > 0 && rawTotal <= Number.MAX_SAFE_INTEGER ? rawTotal : null,
    currency: text(row.contract_currency) || null,
    revision: row.revision, signedAt: row.signed_at!, acceptedAt: row.accepted_at,
    status: receipt ? 'received' : row.stage === 'operations' ? 'already_in_operations' : 'awaiting_payment', receipt,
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
    for (const row of page) if (visible(row)) records.set(row.project_id, row);
    if (!page.length) break;
    offset += page.length;
  }
  const receipts = await receiptsFor(admin, [...records.keys()]);
  return { actor, projects: [...records.values()].map(row => projectSummary(row, receipts.get(row.project_id) ?? null)), canConfirm: true };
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

export async function financeProject(admin: Admin, projectId: string): Promise<FinanceRow> {
  const result = await admin.from('sales_workflows').select(`${summaryColumns},contract,evidence`).eq('project_id', projectId)
    .is('project.archived_at', null).in('stage', ['signed', 'operations']).not('signed_at', 'is', null)
    .not('contract', 'is', null).neq('contract', 'null').maybeSingle();
  databaseFailure(result.error, 'Unable to load the Finance contract.');
  const row = result.data as unknown as FinanceRow | null;
  if (!visible(row) || !row.contract || !Array.isArray(row.contract.quotation?.lines)) throw new FinanceLoadError('Finance contract not found.', 404);
  return row;
}

export async function loadFinanceProject(admin: Admin, actor: FinanceActor, projectId: string): Promise<FinanceProjectData> {
  const row = await financeProject(admin, projectId);
  const receipt = (await receiptsFor(admin, [projectId])).get(projectId) ?? null;
  return {
    actor, project: projectSummary(row, receipt), contract: withoutStoragePaths(row.contract!), receipt,
    signedEvidence: withoutStoragePaths(row.evidence ?? null), signedCopyAvailable: !!financeSignedPath(row),
    canConfirm: row.stage === 'signed' && !receipt,
  };
}

export function financeFailure(error: DatabaseError): { status: number; error: string } {
  if (missingDatabaseObject(error)) return { status: 503, error: 'The Finance database update is required.' };
  if (['40001', '23505', 'PT409'].includes(error.code ?? '')) return { status: 409, error: 'The contract or payment receipt changed. Refresh Finance before continuing.' };
  if (error.code === '42501') return { status: 403, error: 'You do not have permission to confirm this payment.' };
  if (error.code === 'P0002') return { status: 404, error: 'Finance contract not found.' };
  if (['22023', '23514', 'P0001'].includes(error.code ?? '')) return { status: 400, error: 'Check the payment amount and that the signed contract is still awaiting its first payment.' };
  return { status: 500, error: 'Unable to confirm the first payment. Refresh Finance before trying again.' };
}
