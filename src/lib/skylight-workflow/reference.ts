import { referenceCopyNumber, sharedProjectReference, type SharedReferenceProject } from '@/lib/projects/sharedReference';
import { quotationSkylight, sameSkylightOpening } from './validation';

export function matchingSkylightReferenceCalculations<T extends { opening_id: string; opening_snapshot: unknown }>(
  quotation: unknown,
  calculations: readonly T[],
): T[] {
  return calculations.filter(job => {
    const target = quotationSkylight(quotation, job.opening_id);
    return !!target && sameSkylightOpening(job.opening_snapshot, target.openingSnapshot);
  });
}

/** Reading or printing a quotation never allocates a reference copy. */
export function skylightQuotationReference(
  project: SharedReferenceProject,
  calculations: readonly { reference_copy?: number | null }[],
  initialCopy: unknown = 1,
): { reference: string; referenceCopy?: number } {
  const base = sharedProjectReference(project);
  if (base === null) return { reference: `SQ-${project.project_number}` };
  const saved = calculations.flatMap(row => row.reference_copy === null || row.reference_copy === undefined ? [] : [row.reference_copy]);
  if (saved.some(copy => !Number.isSafeInteger(copy) || copy < 1)) {
    throw new Error('The saved skylight quotation reference is invalid.');
  }
  referenceCopyNumber(base, initialCopy);
  // A new saved main quotation can reset an existing calculation to pending.
  // Its retained older job copy must never decrease the current reference.
  const copy = Math.max(initialCopy as number, ...saved);
  const reference = referenceCopyNumber(base, copy);
  return { reference, referenceCopy: copy as number };
}
