import { calculateSnapshotSellingPrice, SkylightIncompletePricingError, validateSkylightSnapshot } from '@/lib/skylight-engine/snapshot';
import type { Json } from '@/lib/supabase/database.types';
import {
  loadSkylightContext, loadSkylightDashboard, loadSkylightProjectQuotation, loadSkylightQueue, requireSkylightSession, skylightFailure,
  skylightJson, skylightProjectAccess,
} from '@/lib/skylight-workflow/server';
import { isSkylightId, isSkylightRevision, record, requestMatchesOrigin } from '@/lib/skylight-workflow/validation';

const maximumBodyBytes = 2_000_000;

async function boundedCalculationBody(request: Request): Promise<{ text: string } | { response: ReturnType<typeof skylightJson> }> {
  if (!request.body) return { text: '' };
  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const chunks: string[] = [];
  let bytes = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      bytes += next.value.byteLength;
      if (bytes > maximumBodyBytes) {
        await reader.cancel();
        return { response: skylightJson({ error: 'The calculation is too large to save.' }, 413) };
      }
      chunks.push(decoder.decode(next.value, { stream: true }));
    }
    chunks.push(decoder.decode());
    return { text: chunks.join('') };
  } catch {
    await reader.cancel().catch(() => undefined);
    return { response: skylightJson({ error: 'Unable to read the calculation. Try again.' }, 400) };
  } finally {
    reader.releaseLock();
  }
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const projectId = params.get('projectId'), openingId = params.get('openingId');
  if (params.get('view') === 'quotation') {
    if (!isSkylightId(projectId) || openingId) return skylightJson({ error: 'Choose a valid project skylight.' }, 400);
    const access = await skylightProjectAccess(projectId);
    if ('response' in access) return access.response;
    const quotation = await loadSkylightProjectQuotation(access);
    return 'response' in quotation ? quotation.response : skylightJson(quotation, 200, access.auth.user.id);
  }
  if (!projectId && !openingId) {
    const session = await requireSkylightSession();
    if ('response' in session) return session.response;
    const queue = params.get('view') === 'dashboard' ? await loadSkylightDashboard(session) : await loadSkylightQueue(session);
    return 'response' in queue ? queue.response : skylightJson(queue, 200, session.auth.user.id);
  }
  if (!isSkylightId(projectId) || !isSkylightId(openingId)) return skylightJson({ error: 'Choose a valid project skylight.' }, 400);
  const access = await skylightProjectAccess(projectId);
  if ('response' in access) return access.response;
  const context = await loadSkylightContext(access, openingId);
  return 'response' in context ? context.response : skylightJson(context, 200, access.auth.user.id);
}

export async function POST(request: Request) {
  if (!requestMatchesOrigin(request)) return skylightJson({ error: 'Open the calculator from Alumex before saving.' }, 403);
  if (!request.headers.get('content-type')?.includes('application/json')) return skylightJson({ error: 'A JSON calculation is required.' }, 415);
  if (Number(request.headers.get('content-length')) > maximumBodyBytes) return skylightJson({ error: 'The calculation is too large to save.' }, 413);
  const session = await requireSkylightSession();
  if ('response' in session) return session.response;
  if (!['Project Engineer', 'Admin', 'Sales Director', 'Company Owner'].includes(session.auth.role)) {
    return skylightJson({ error: 'The assigned Project Engineer completes skylight calculations.' }, 403);
  }
  const received = await boundedCalculationBody(request);
  if ('response' in received) return received.response;
  let body: Record<string, unknown> | null;
  try { body = record(JSON.parse(received.text)); } catch { body = null; }
  if (!body || !['save', 'complete'].includes(String(body.action)) || !isSkylightId(body.projectId)
    || !isSkylightId(body.openingId) || !isSkylightRevision(body.calculationRevision) || !isSkylightRevision(body.quotationRevision)) {
    return skylightJson({ error: 'Choose a valid skylight and reload its current calculation.' }, 400);
  }
  const access = await skylightProjectAccess(body.projectId, session);
  if ('response' in access) return access.response;
  if (!access.canCalculate) return skylightJson({ error: 'The assigned Project Engineer completes skylight calculations.' }, 403);
  const context = await loadSkylightContext(access, body.openingId);
  if ('response' in context) return context.response;
  if (context.readOnly) return skylightJson({ error: 'This skylight is read-only. Reload the quotation before continuing.' }, 409);
  if (body.quotationRevision !== context.quotationRevision || body.calculationRevision !== context.calculation?.revision) {
    return skylightJson({ error: 'The project or calculation changed. Reload before continuing.' }, 409);
  }
  try {
    const shared = {
      p_project: body.projectId,
      p_opening: body.openingId,
      p_calculation_revision: body.calculationRevision,
      p_workflow_revision: body.quotationRevision,
      p_actor: access.auth.user.id,
    };
    if (body.action === 'save') {
      const snapshot = validateSkylightSnapshot(body.snapshot);
      const saved = await access.admin.rpc('save_skylight_calculation', { ...shared, p_snapshot: snapshot as unknown as Json });
      if (saved.error) return skylightFailure(saved.error);
      return skylightJson({ calculation: saved.data, quotationRevision: context.quotationRevision }, 200, access.auth.user.id);
    }
    // Ignore any client-supplied total. Recompute the selected total from the
    // portable engine and the validated design/rates before the atomic write.
    const trusted = calculateSnapshotSellingPrice(body.snapshot);
    const result = await access.admin.rpc('complete_skylight_calculation', {
      ...shared, p_snapshot: trusted.snapshot as unknown as Json,
      p_selling_price_iqd: trusted.sellingPriceIqd, p_engine_version: trusted.engineVersion,
    });
    if (result.error) return skylightFailure(result.error);
    return skylightJson({ calculation: result.data, quotationRevision: context.quotationRevision,
      sellingPriceIqd: trusted.sellingPriceIqd }, 200, access.auth.user.id);
  } catch (cause) {
    if (cause instanceof SkylightIncompletePricingError) {
      return skylightJson({ error: cause.message, missingInputs: cause.missingInputs }, 400);
    }
    return skylightJson({ error: cause instanceof Error ? cause.message : 'Unable to validate the skylight calculation.' }, 400);
  }
}
