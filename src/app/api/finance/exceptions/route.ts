import { NextResponse } from 'next/server';
import type { FinanceExceptionRequestRow } from '@/lib/finance/types';
import { assignedExceptionRequest, exceptionsAccess, financeExceptionDecisionFailure, financeHeaders, financeUuid, FinanceLoadError, loadExceptionsQueue, publicFinanceRequest, requireExceptionApprovalsReady } from '@/lib/finance/server';

export async function HEAD() {
  const access = await exceptionsAccess();
  if (access.response) return new Response(null, { status: access.response.status, headers: financeHeaders });
  try {
    await requireExceptionApprovalsReady(access.admin);
    return new Response(null, { headers: financeHeaders });
  } catch {
    return new Response(null, { status: 503, headers: financeHeaders });
  }
}

export async function GET(request: Request) {
  const access = await exceptionsAccess();
  if (access.response) return access.response;
  const headers = { ...financeHeaders, 'X-Alumex-Actor': access.actor.id };
  if (new URL(request.url).search) return NextResponse.json({ error: 'Choose a valid Exceptions inbox.' }, { status: 400, headers });
  try {
    return NextResponse.json(await loadExceptionsQueue(access.admin, access.actor), { headers });
  } catch (error) {
    return NextResponse.json({ error: error instanceof FinanceLoadError ? error.message : 'Unable to load payment exception requests.' },
      { status: error instanceof FinanceLoadError ? error.status : 500, headers });
  }
}

export async function POST(request: Request) {
  const access = await exceptionsAccess();
  if (access.response) return access.response;
  const headers = { ...financeHeaders, 'X-Alumex-Actor': access.actor.id };
  const body: unknown = await request.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({ error: 'Choose a valid exception request and decision.' }, { status: 400, headers });
  const input = body as Record<string, unknown>;
  if (Object.keys(input).some(key => !['requestId', 'action', 'note'].includes(key))
    || typeof input.requestId !== 'string' || !financeUuid.test(input.requestId)
    || !['approve', 'reject'].includes(String(input.action)) || typeof input.action !== 'string'
    || input.note != null && typeof input.note !== 'string' || typeof input.note === 'string' && [...input.note].length > 2000) {
    return NextResponse.json({ error: 'Choose a valid decision and enter a note of no more than 2000 characters.' }, { status: 400, headers });
  }
  let mutationAttempted = false;
  try {
    await requireExceptionApprovalsReady(access.admin);
    const before = await assignedExceptionRequest(access.admin, access.actor, input.requestId);
    if (before.status !== 'pending') return NextResponse.json({ error: 'This exception request has already been decided. Refresh Exceptions.' }, { status: 409, headers });
    mutationAttempted = true;
    const result = await access.admin.rpc('decide_finance_payment_exception', {
      p_request: input.requestId, p_actor: access.actor.id, p_decision: input.action,
      p_note: typeof input.note === 'string' ? input.note.trim() || null : null,
    });
    if (result.error) {
      const failure = financeExceptionDecisionFailure(result.error);
      return NextResponse.json({ error: failure.error }, { status: failure.status, headers });
    }
    const saved = publicFinanceRequest(result.data as unknown as FinanceExceptionRequestRow);
    if (saved.id !== before.id || saved.projectId !== before.project_id || saved.authorizedBy !== access.actor.id
      || saved.recordedBy !== before.requested_by || saved.amount !== Number(before.amount) || saved.contractTotal !== Number(before.contract_total)
      || saved.contractNumber !== before.contract_number || saved.currency !== before.currency || saved.revision !== before.source_workflow_revision
      || saved.status !== (input.action === 'approve' ? 'approved' : 'rejected') || saved.decidedBy !== access.actor.id) {
      throw new Error('Invalid exception decision result.');
    }
    return NextResponse.json({ ok: true, request: saved }, { headers });
  } catch (error) {
    return NextResponse.json({ error: error instanceof FinanceLoadError && !mutationAttempted ? error.message : 'The exception decision could not be verified. Refresh Exceptions before trying again.' },
      { status: error instanceof FinanceLoadError && !mutationAttempted ? error.status : 500, headers });
  }
}
