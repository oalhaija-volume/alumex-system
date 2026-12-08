import type { MeasuredOpening } from '@/lib/workflow/pricing';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isSkylightId(value: unknown): value is string {
  return typeof value === 'string' && uuidPattern.test(value);
}

export function isSkylightRevision(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 2_147_483_647;
}

export function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

// The accepted quotation is authoritative. Newly quoted skylights may not yet
// have a corresponding physical-opening row when its transaction emits a job.
export function quotationSkylight(quotation: unknown, openingId: string): {
  opening: MeasuredOpening;
  openingSnapshot: Record<string, unknown>;
  pending: boolean;
} | null {
  const snapshot = record(quotation);
  if (!snapshot || !Array.isArray(snapshot.lines)) return null;
  const matches = snapshot.lines.map(record).filter(line => record(line?.opening)?.id === openingId);
  if (matches.length !== 1) return null;
  const line = matches[0];
  if (!line) return null;
  const opening = record(line?.opening);
  const system = record(line?.system);
  if (!opening || opening.opening_type !== 'Skylight' || !system
    || system.id !== `skylight:${openingId}` || system.unit !== 'item'
    || !Array.isArray(line?.extras) || line.extras.length !== 0 || line.glass !== null) return null;
  const quantity = opening.quantity ?? 1;
  if (typeof quantity !== 'number' || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 10_000
    || system.quantity !== quantity) return null;
  if (typeof opening.width !== 'number' || !Number.isFinite(opening.width) || opening.width <= 0
    || typeof opening.height !== 'number' || !Number.isFinite(opening.height) || opening.height <= 0) return null;
  const pending = system.pricePending === true;
  if (pending && (system.rate !== 0 || system.total !== 0 || line.total !== 0)) return null;
  return { opening: {
    id: openingId,
    floor: typeof opening.floor === 'string' ? opening.floor : null,
    room: typeof opening.room === 'string' ? opening.room : null,
    width: opening.width,
    height: opening.height,
    quantity,
    opening_type: 'Skylight',
    opening_direction: null,
  }, openingSnapshot: opening, pending };
}

export function sameSkylightOpening(first: unknown, second: unknown): boolean {
  if (first === second) return true;
  if (Array.isArray(first) || Array.isArray(second)) {
    return Array.isArray(first) && Array.isArray(second) && first.length === second.length
      && first.every((value, index) => sameSkylightOpening(value, second[index]));
  }
  const left = record(first), right = record(second);
  return !!left && !!right && Object.keys(left).length === Object.keys(right).length
    && Object.keys(left).every(key => Object.hasOwn(right, key) && sameSkylightOpening(left[key], right[key]));
}

export function skylightFlowIsReadOnly(flow: {
  stage: string;
  signed_at?: string | null;
  evidence?: unknown;
  accepted_at?: string | null;
  accepted_by?: string | null;
  contract?: unknown;
} | null, project: { sales_status: string; additional_openings_state?: string | null }): boolean {
  return !flow || !['quotation', 'approved', 'contract'].includes(flow.stage)
    || !!flow.signed_at || !!flow.evidence || !!flow.accepted_at || !!flow.accepted_by
    || !!flow.contract && flow.stage !== 'contract'
    || ['cancelled', 'lost', 'closed', 'contract_signed', 'transferred_to_operations'].includes(project.sales_status)
    || !!project.additional_openings_state;
}

/** Independent engineering prices never rewrite the signed sales document. */
export function skylightCalculationIsReadOnly(
  flow: Parameters<typeof skylightFlowIsReadOnly>[0],
  project: Parameters<typeof skylightFlowIsReadOnly>[1],
): boolean {
  if (flow && ['signed', 'operations'].includes(flow.stage)) {
    return ['cancelled', 'lost', 'closed'].includes(project.sales_status) || !!project.additional_openings_state;
  }
  return skylightFlowIsReadOnly(flow, project);
}

export function requestMatchesOrigin(request: Request): boolean {
  if (request.headers.get('sec-fetch-site') === 'cross-site') return false;
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try { return new URL(origin).origin === new URL(request.url).origin; }
  catch { return false; }
}
