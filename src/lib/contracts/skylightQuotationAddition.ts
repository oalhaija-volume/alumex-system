import { applyQuotationDiscount, type QuoteSnapshot, type StandaloneCharge } from '@/lib/workflow/pricing';
import type { ContractSnapshot } from '../workflow/types';
import { isSkylightId, isSkylightRevision, quotationSkylight, record, sameSkylightOpening } from '@/lib/skylight-workflow/validation';
import { buildScopeAdditionContract } from './scopeAddition';
import { matchingSkylightReferenceCalculations, skylightQuotationReference } from '@/lib/skylight-workflow/reference';

export type SkylightQuotationVersion = { id: string; revision: number; requestCycle: number };
export type SkylightAttachmentCalculation = {
 reference_copy?: number | null;
 id: string; project_id: string; opening_id: string; status: string; revision: number; request_cycle: number;
 opening_snapshot: unknown; selling_price_iqd: number | null; completed_at: string | null;
};

export function skylightQuotationChargeId(id: string, requestCycle: number): string {
 return `skylight-quotation:${id}:${requestCycle}`;
}

export function hasAttachedSkylightQuotation(source: Pick<QuoteSnapshot, 'additionalItems'>, calculationId: string, openingId: string): boolean {
 return (source.additionalItems ?? []).some(item => item.id.startsWith(`skylight-quotation:${calculationId}:`)
  || record(record(item)?.skylightQuotationOpening)?.id === openingId);
}

/** Append accepted engineering prices without changing any signed source line. */
export function buildSkylightQuotationAddition(options: {
 source: ContractSnapshot; currentQuotation: QuoteSnapshot; calculations: readonly SkylightAttachmentCalculation[];
 expectedVersions: readonly SkylightQuotationVersion[]; projectId: string; signerName: string; confirmed: boolean;
 reference: string; actorId: string; createdAt: string; number: string;
}): ContractSnapshot {
 const { source, currentQuotation, calculations, expectedVersions, projectId, reference, actorId, createdAt, number } = options;
 const signer = options.signerName.trim();
 if (!options.confirmed || signer.length < 2 || signer.length > 150) throw new Error('Enter the client signer and confirm the complete skylight quotation was signed.');
 if (source.quotation.discount) throw new Error('This older contract has a percentage discount. Review its pricing before attaching a separately signed quotation.');
 const numbering = skylightQuotationReference({ project_number: source.project.number, reference_scheme: source.project.reference_scheme },
  matchingSkylightReferenceCalculations(currentQuotation, calculations.filter(job => job.project_id === projectId)),
  currentQuotation.referenceCopy ?? 1);
 if (!isSkylightId(projectId) || !actorId || !Number.isFinite(Date.parse(createdAt))
  || reference !== numbering.reference) throw new Error('Reload the skylight quotation before adding it to the contract.');
 const skylights = currentQuotation.lines.filter(line => line.opening.opening_type === 'Skylight');
 if (!skylights.length || skylights.length > 100 || expectedVersions.length !== skylights.length
  || new Set(expectedVersions.map(value => value.id)).size !== expectedVersions.length
  || expectedVersions.some(value => !isSkylightId(value.id) || !isSkylightRevision(value.revision)
   || !Number.isSafeInteger(value.requestCycle) || value.requestCycle < 1)) {
  throw new Error('Reload the complete skylight quotation before adding it to the contract.');
 }
 const items: StandaloneCharge[] = skylights.map(line => {
  const target = quotationSkylight(currentQuotation, line.opening.id);
  const matches = calculations.filter(job => job.opening_id === line.opening.id && job.project_id === projectId);
  if (!target || matches.length !== 1 || !sameSkylightOpening(matches[0].opening_snapshot, target.openingSnapshot)) {
   throw new Error('The skylight measurements changed. Reload before adding the quotation.');
  }
  const job = matches[0], version = expectedVersions.find(value => value.id === job.id);
  if (!version || version.revision !== job.revision || version.requestCycle !== job.request_cycle) {
   throw new Error('The skylight quotation changed. Reload before adding it to the contract.');
  }
  if (job.status !== 'completed' || !job.completed_at || !Number.isFinite(Date.parse(job.completed_at))
   || job.selling_price_iqd === null || !Number.isSafeInteger(job.selling_price_iqd) || job.selling_price_iqd <= 0) {
   throw new Error('Complete all skylight calculations before adding the quotation to the contract.');
  }
  const id = skylightQuotationChargeId(job.id, job.request_cycle);
  if (hasAttachedSkylightQuotation(source.quotation, job.id, line.opening.id)) throw new Error('This skylight quotation is already included in the signed contract.');
  if (source.quotation.lines.some(saved => saved.opening.id === line.opening.id && saved.total > 0)) {
   throw new Error('This skylight is already priced in the signed contract.');
  }
  const quantity = target.opening.quantity ?? 1, total = job.selling_price_iqd * quantity;
  if (!Number.isSafeInteger(total) || total <= 0) throw new Error('Invalid skylight quotation total.');
  const acceptance = { method: 'hard_copy', signer, confirmed: true, recordedAt: createdAt, recordedBy: actorId,
   ...(numbering.referenceCopy ? { referenceScheme: source.project.reference_scheme, referenceBase: source.project.number, referenceCopy: numbering.referenceCopy } : {}),
   quotationReference: reference, calculationId: job.id, calculationRevision: job.revision, requestCycle: job.request_cycle };
  const item = { id, name: `Skylight quotation ${reference} · ${target.opening.floor ?? ''} · ${target.opening.room ?? ''} · ${target.opening.width} × ${target.opening.height} cm`,
   unit: 'item', quantity, rate: job.selling_price_iqd, total, rateSource: 'quotation' as const, projectAddon: true as const,
   skylightQuotationAcceptance: acceptance, skylightQuotationOpening: structuredClone(target.openingSnapshot) };
  return item;
 });
 const additions = applyQuotationDiscount({ lines: [], additionalItems: items, total: 0, currency: 'IQD',
  preparedBy: actorId, createdAt }, 0);
 return buildScopeAdditionContract(source, additions, actorId, createdAt, number);
}
