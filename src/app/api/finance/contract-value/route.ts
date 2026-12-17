import { NextResponse } from 'next/server';
import { financePaymentAmount, type FinanceContractValueRow } from '@/lib/finance/types';
import { financeAccess, financeFailure, financeHeaders, financeProject, financeUuid, FinanceLoadError, hasPendingFinanceException, publicFinanceContractValue, requireFinanceContractValuesReady } from '@/lib/finance/server';

export async function POST(request: Request) {
  const access = await financeAccess();
  if (access.response) return access.response;
  const headers = { ...financeHeaders, 'X-Alumex-Actor': access.actor.id };
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const amount = financePaymentAmount(body?.amount);
  if (!body || typeof body !== 'object' || Array.isArray(body)
    || Object.keys(body).some(key => !['projectId', 'revision', 'valueId', 'amount', 'note', 'confirmed'].includes(key))
    || typeof body.projectId !== 'string' || !financeUuid.test(body.projectId)
    || typeof body.valueId !== 'string' || !financeUuid.test(body.valueId)
    || !Number.isSafeInteger(body.revision) || Number(body.revision) < 1 || body.confirmed !== true || !amount
    || body.note != null && typeof body.note !== 'string' || typeof body.note === 'string' && [...body.note].length > 2000) {
    return NextResponse.json({ error: 'Enter a valid actual contract value and confirm the total.' }, { status: 400, headers });
  }
  let attempted = false;
  try {
    const context = await financeProject(access.admin, access.actor, body.projectId);
    if (await hasPendingFinanceException(access.admin, body.projectId)) {
      return NextResponse.json({ error: 'Resolve the pending payment exception before changing the actual contract value.' }, { status: 409, headers });
    }
    await requireFinanceContractValuesReady(access.admin);
    const note = typeof body.note === 'string' ? body.note.trim() || null : null;
    attempted = true;
    const result = await access.admin.rpc('record_finance_contract_value', {
      p_project: body.projectId, p_revision: body.revision as number, p_value: body.valueId,
      p_amount: amount, p_actor: access.actor.id, p_note: note,
    });
    if (result.error) {
      const failure = financeFailure(result.error);
      return NextResponse.json({ error: failure.status === 400 ? 'Check the actual contract value and note.' : failure.error }, { status: failure.status, headers });
    }
    const raw = result.data as unknown as FinanceContractValueRow & { workflow_revision: number };
    const value = publicFinanceContractValue(raw, new Map([[access.actor.id, access.actor.name]]));
    if (value.id !== body.valueId || value.projectId !== body.projectId || value.amount !== Number(amount)
      || value.recordedBy !== access.actor.id || value.note !== note || value.revision !== body.revision
      || value.contractNumber !== context.contract_number || value.currency !== context.contract_currency
      || raw.workflow_revision !== Number(body.revision) + 1) throw new Error('Invalid actual contract value result.');
    return NextResponse.json({ ok: true, value }, { headers });
  } catch (error) {
    if (error instanceof FinanceLoadError && !attempted) return NextResponse.json({ error: error.message }, { status: error.status, headers });
    return NextResponse.json({ error: 'Actual contract value could not be verified. Refresh Finance to check the saved record before trying again.' }, { status: 500, headers });
  }
}
