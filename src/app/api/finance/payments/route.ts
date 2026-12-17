import { NextResponse } from 'next/server';
import { financePaymentAmount, type FinancePaymentRow } from '@/lib/finance/types';
import { financeAccess, financeFailure, financeHeaders, financeProject, financeUuid, FinanceLoadError, publicFinancePayment, requireFinancePaymentEditsReady, requireSavedFinanceContractValue } from '@/lib/finance/server';

export async function POST(request: Request) {
  const access = await financeAccess();
  if (access.response) return access.response;
  const headers = { ...financeHeaders, 'X-Alumex-Actor': access.actor.id };
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const amount = financePaymentAmount(body?.amount);
  if (!body || typeof body.projectId !== 'string' || !financeUuid.test(body.projectId)
    || typeof body.paymentId !== 'string' || !financeUuid.test(body.paymentId)
    || !Number.isInteger(body.revision) || Number(body.revision) < 1 || body.confirmed !== true || !amount
    || (body.note != null && typeof body.note !== 'string') || typeof body.note === 'string' && [...body.note].length > 2000) {
    return NextResponse.json({ error: 'Enter a valid payment amount and confirm that it was received.' }, { status: 400, headers });
  }
  let attempted = false;
  try {
    const context = await financeProject(access.admin, access.actor, body.projectId);
    await requireSavedFinanceContractValue(access.admin, context);
    attempted = true;
    const result = await access.admin.rpc('record_finance_project_payment', {
      p_project: body.projectId, p_revision: body.revision as number, p_amount: amount,
      p_actor: access.actor.id, p_payment: body.paymentId, p_note: typeof body.note === 'string' ? body.note.trim() || null : null,
    });
    if (result.error) {
      const failure = financeFailure(result.error);
      return NextResponse.json({ error: failure.error }, { status: failure.status, headers });
    }
    const payment = publicFinancePayment(result.data as unknown as FinancePaymentRow, new Map([[access.actor.id, access.actor.name]]));
    if (payment.projectId !== body.projectId || payment.id !== body.paymentId || payment.amount !== Number(amount) || payment.confirmedBy !== access.actor.id) throw new Error('Invalid payment result.');
    return NextResponse.json({ ok: true, payment }, { headers });
  } catch (error) {
    if (error instanceof FinanceLoadError && !attempted) return NextResponse.json({ error: error.message }, { status: error.status, headers });
    return NextResponse.json({ error: 'Payment confirmation could not be verified. Refresh Finance to check the saved receipt before trying again.' }, { status: 500, headers });
  }
}

export async function PATCH(request: Request) {
  const access = await financeAccess();
  if (access.response) return access.response;
  const headers = { ...financeHeaders, 'X-Alumex-Actor': access.actor.id };
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const amount = financePaymentAmount(body?.amount);
  if (!body || typeof body !== 'object' || Array.isArray(body)
    || Object.keys(body).some(key => !['projectId', 'paymentId', 'revision', 'editRevision', 'editId', 'amount', 'note', 'confirmed'].includes(key))
    || typeof body.projectId !== 'string' || !financeUuid.test(body.projectId)
    || typeof body.paymentId !== 'string' || !financeUuid.test(body.paymentId)
    || typeof body.editId !== 'string' || !financeUuid.test(body.editId)
    || !Number.isSafeInteger(body.revision) || Number(body.revision) < 1
    || !Number.isSafeInteger(body.editRevision) || Number(body.editRevision) < 0
    || body.confirmed !== true || !amount || (body.note != null && typeof body.note !== 'string')
    || typeof body.note === 'string' && [...body.note].length > 2000) {
    return NextResponse.json({ error: 'Enter a valid payment correction and confirm the corrected amount.' }, { status: 400, headers });
  }
  let attempted = false;
  try {
    const context = await financeProject(access.admin, access.actor, body.projectId);
    await requireFinancePaymentEditsReady(access.admin);
    attempted = true;
    const note = typeof body.note === 'string' ? body.note.trim() || null : null;
    const result = await access.admin.rpc('edit_finance_project_payment', {
      p_project: body.projectId, p_revision: body.revision as number, p_payment: body.paymentId,
      p_edit_revision: body.editRevision as number, p_edit: body.editId, p_amount: amount,
      p_actor: access.actor.id, p_note: note,
    });
    if (result.error) {
      const failure = financeFailure(result.error);
      return NextResponse.json({ error: failure.status === 400 ? 'Check the corrected payment amount and note.' : failure.error }, { status: failure.status, headers });
    }
    const raw = result.data as unknown as FinancePaymentRow & { workflow_revision: number };
    const payment = publicFinancePayment(raw, new Map([[access.actor.id, access.actor.name]]));
    if (payment.projectId !== body.projectId || payment.id !== body.paymentId || payment.amount !== Number(amount)
      || payment.note !== note || payment.editRevision !== Number(body.editRevision) + 1
      || payment.contractNumber !== context.contract_number || payment.currency !== context.contract_currency
      || !Number.isSafeInteger(raw.workflow_revision) || raw.workflow_revision <= Number(body.revision)) {
      throw new Error('Invalid payment correction result.');
    }
    return NextResponse.json({ ok: true, payment }, { headers });
  } catch (error) {
    if (error instanceof FinanceLoadError && !attempted) return NextResponse.json({ error: error.message }, { status: error.status, headers });
    return NextResponse.json({ error: 'Payment correction could not be verified. Refresh Finance to check the saved record before trying again.' }, { status: 500, headers });
  }
}
