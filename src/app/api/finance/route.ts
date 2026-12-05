import { NextResponse } from 'next/server';
import { financeExceptionPaymentAmount, financePaymentAmount, type FinancePaymentExceptionRow, type FinanceReceiptRow } from '@/lib/finance/types';
import { isBranchAccountant } from '@/lib/auth/roles';
import { financeAccess, financeFailure, financeHeaders, financeProject, financeSignedPath, financeUuid, FinanceLoadError, loadFinanceProject, loadFinanceQueue, publicFinanceException, publicFinanceReceipt } from '@/lib/finance/server';

export async function GET(request: Request) {
  const access = await financeAccess();
  if (access.response) return access.response;
  const headers = { ...financeHeaders, 'X-Alumex-Actor': access.actor.id };
  const query = new URL(request.url).searchParams;
  const projectId = query.get('projectId');
  if ([...query.keys()].some(key => !['projectId', 'download'].includes(key)) || query.getAll('projectId').length > 1
    || query.getAll('download').length > 1 || (projectId !== null && !financeUuid.test(projectId)) || (query.has('download') && (!projectId || query.get('download') !== 'signed'))) {
    return NextResponse.json({ error: 'Choose a valid Finance contract.' }, { status: 400, headers });
  }
  try {
    if (projectId && query.has('download')) {
      const project = await financeProject(access.admin, access.actor, projectId);
      const path = financeSignedPath(project);
      if (!path) return NextResponse.json({ error: 'Signed file not found.' }, { status: 404, headers });
      const file = await access.admin.storage.from('signed-contracts-private').download(path);
      if (file.error || !file.data) return NextResponse.json({ error: 'Unable to retrieve the signed contract.' }, { status: 500, headers });
      return new Response(file.data, { headers: { ...headers, 'Content-Type': file.data.type || 'application/octet-stream',
        'Content-Disposition': 'attachment; filename="signed-contract"', 'X-Content-Type-Options': 'nosniff' } });
    }
    return NextResponse.json(projectId
      ? await loadFinanceProject(access.admin, access.actor, projectId)
      : await loadFinanceQueue(access.admin, access.actor), { headers });
  } catch (error) {
    return NextResponse.json({ error: error instanceof FinanceLoadError ? error.message : 'Unable to load Finance.' }, { status: error instanceof FinanceLoadError ? error.status : 500, headers });
  }
}

export async function POST(request: Request) {
  const access = await financeAccess();
  if (access.response) return access.response;
  const headers = { ...financeHeaders, 'X-Alumex-Actor': access.actor.id };
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const exception = body?.exception === true;
  const amount = financePaymentAmount(body?.amount);
  const exceptionAmount = financeExceptionPaymentAmount(body?.amount);
  if (!body || typeof body.projectId !== 'string' || !financeUuid.test(body.projectId) || !Number.isInteger(body.revision) || Number(body.revision) < 1 || body.confirmed !== true
    || (Object.hasOwn(body, 'exception') && typeof body.exception !== 'boolean')
    || (!exception && !amount)) {
    return NextResponse.json({ error: 'Enter the first payment amount and confirm that it was received.' }, { status: 400, headers });
  }
  if (exception && exceptionAmount === null) return NextResponse.json({ error: 'Enter a valid amount received, or leave it blank when no payment was received.' }, { status: 400, headers });
  if (exception && (typeof body.authorizedBy !== 'string' || !financeUuid.test(body.authorizedBy)
    || (body.note != null && typeof body.note !== 'string')
    || typeof body.note === 'string' && [...body.note].length > 2000)) {
    return NextResponse.json({ error: 'Choose who authorized the exception and enter a note of no more than 2000 characters.' }, { status: 400, headers });
  }
  // The locked database transaction checks the signed snapshot, receipt and
  // revision again before recording money and transferring the project.
  try {
    if (exception || isBranchAccountant(access.actor.role)) await financeProject(access.admin, access.actor, body.projectId);
    if (exception) {
      let ready = false;
      try {
        // The outer marker includes amount-aware support plus the existing
        // table permissions, immutable history and authorizer safeguards.
        const readiness = await access.admin.rpc('finance_payment_exceptions_ready', {});
        ready = !readiness.error && readiness.data === true;
      } catch { /* A missing readiness response cannot authorize a release. */ }
      if (!ready) return NextResponse.json({ error: 'The Finance exception database update is required.' }, { status: 503, headers });
      const result = await access.admin.rpc('release_finance_payment_exception_with_amount', {
        p_project: body.projectId, p_revision: body.revision as number, p_authorized_by: body.authorizedBy as string,
        p_actor: access.actor.id, p_note: typeof body.note === 'string' ? body.note.trim() || null : null,
        p_amount: exceptionAmount === '0' ? null : exceptionAmount,
      });
      if (result.error) {
        const failure = financeFailure(result.error, true);
        return NextResponse.json({ error: failure.error }, { status: failure.status, headers });
      }
      const raw = result.data as unknown as FinancePaymentExceptionRow & { receipt?: FinanceReceiptRow | null };
      const names = new Map([[access.actor.id, access.actor.name]]);
      const saved = publicFinanceException(raw, names);
      const receipt = raw.receipt ? publicFinanceReceipt(raw.receipt, names) : null;
      if (exceptionAmount !== '0' && (!receipt || receipt.amount !== Number(exceptionAmount))
        || exceptionAmount === '0' && receipt
        || receipt && (receipt.projectId !== saved.projectId || receipt.contractNumber !== saved.contractNumber
          || receipt.revision !== saved.revision || receipt.confirmedBy !== saved.recordedBy || receipt.confirmedAt !== saved.recordedAt)) {
        throw new Error('Invalid exception payment result.');
      }
      return NextResponse.json({ ok: true, exception: saved, receipt }, { headers });
    }
    const result = await access.admin.rpc('confirm_finance_first_payment', {
      p_project: body.projectId, p_revision: body.revision as number, p_amount: amount, p_actor: access.actor.id,
    });
    if (result.error) {
      const failure = financeFailure(result.error);
      return NextResponse.json({ error: failure.error }, { status: failure.status, headers });
    }
    const receipt = publicFinanceReceipt(result.data as unknown as FinanceReceiptRow, new Map([[access.actor.id, access.actor.name]]));
    return NextResponse.json({ ok: true, receipt }, { headers });
  } catch (error) {
    if (error instanceof FinanceLoadError) return NextResponse.json({ error: error.message }, { status: error.status, headers });
    // Do not suggest retrying a possibly committed payment confirmation.
    return NextResponse.json({ error: exception ? 'Exception recording could not be verified. Refresh Finance to check the saved record before trying again.'
      : 'Payment confirmation could not be verified. Refresh Finance to check the saved receipt before trying again.' }, { status: 500, headers });
  }
}
