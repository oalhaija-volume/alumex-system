import { NextResponse } from 'next/server';
import type { FinanceFinalPaymentConfirmationRow } from '@/lib/finance/types';
import { financeAccess, financeHeaders, financeUuid, FinanceLoadError, loadFinanceProject, publicFinanceFinalConfirmation, requireFinalPaymentReady } from '@/lib/finance/server';

export async function POST(request: Request) {
  const access = await financeAccess();
  if (access.response) return access.response;
  const headers = { ...financeHeaders, 'X-Alumex-Actor': access.actor.id };
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !['projectId', 'revision', 'confirmed'].includes(key))
    || typeof body.projectId !== 'string' || !financeUuid.test(body.projectId)
    || !Number.isSafeInteger(body.revision) || Number(body.revision) < 1 || body.confirmed !== true) {
    return NextResponse.json({ error: 'Choose a valid project and confirm that its final payment has been received.' }, { status: 400, headers });
  }
  let attempted = false;
  try {
    const detail = await loadFinanceProject(access.admin, access.actor, body.projectId);
    if (detail.project.revision !== body.revision || detail.finalConfirmation) {
      return NextResponse.json({ error: 'The project changed or its final payment was already confirmed. Refresh Finance before continuing.' }, { status: 409, headers });
    }
    if (!detail.finalReview) return NextResponse.json({ error: 'Operations must complete this project before Finance can confirm its final payment.' }, { status: 409, headers });
    if (!detail.project.actualContractValue) return NextResponse.json({ error: 'Save the actual contract value before recording a payment.' }, { status: 409, headers });
    if (detail.project.balance?.remainingAmount == null || detail.project.balance.remainingAmount > 0) return NextResponse.json({ error: 'Record the remaining balance before confirming the final payment.' }, { status: 400, headers });
    if (!detail.canConfirmFinalPayment) return NextResponse.json({ error: 'Resolve pending contract changes and payment exceptions before confirming the final payment.' }, { status: 409, headers });
    await requireFinalPaymentReady(access.admin);
    attempted = true;
    const result = await access.admin.rpc('confirm_finance_final_payment', {
      p_project: body.projectId, p_revision: body.revision as number, p_actor: access.actor.id,
    });
    if (result.error) {
      const code = result.error.code;
      const status = ['40001', '23505', 'PT409'].includes(code ?? '') ? 409 : code === '42501' ? 403 : code === 'P0002' ? 404
        : ['PGRST202', '42P01', '42883', 'PGRST205'].includes(code ?? '') ? 503 : ['22023', '23514', 'P0001'].includes(code ?? '') ? 400 : 500;
      const error = status === 409 ? 'The project changed or its final payment was already confirmed. Refresh Finance before continuing.'
        : status === 403 ? 'You do not have permission to confirm this final payment.' : status === 404 ? 'Finance contract not found.'
          : status === 503 ? 'The final payment database update is required.' : status === 400 ? 'Check the remaining balance and resolve any pending contract changes before confirming the final payment.'
            : 'Final payment confirmation could not be verified. Refresh Finance to check the saved record before trying again.';
      return NextResponse.json({ error }, { status, headers });
    }
    const raw = result.data as unknown as FinanceFinalPaymentConfirmationRow & { workflow_revision: number };
    const saved = publicFinanceFinalConfirmation(raw, new Map([[access.actor.id, access.actor.name]]));
    if (saved.projectId !== body.projectId || saved.contractNumber !== detail.finalReview.contractNumber
      || saved.confirmedBy !== access.actor.id || saved.revision !== body.revision || raw.workflow_revision !== Number(body.revision) + 1
      || saved.contractTotal !== detail.project.actualContractValue.amount || saved.totalPaid !== detail.project.balance.totalPaid || saved.currency !== detail.project.currency) {
      throw new Error('Invalid final payment confirmation result.');
    }
    return NextResponse.json({ ok: true, finalConfirmation: saved }, { headers });
  } catch (error) {
    if (error instanceof FinanceLoadError && !attempted) return NextResponse.json({ error: error.message }, { status: error.status, headers });
    return NextResponse.json({ error: 'Final payment confirmation could not be verified. Refresh Finance to check the saved record before trying again.' }, { status: 500, headers });
  }
}
