import { arabicDinarAmount, productTechnicalDescription } from './agreement2027Content';
import { revisedPaymentStages } from './skylightRemoval';
import { alumexSystemLabel, applyQuotationDiscount, hasPendingSkylightPrices, type QuoteSnapshot } from '@/lib/workflow/pricing';
import type { ContractSnapshot } from '../workflow/types';
import { hyberedPaymentSchedules } from './hybered';
import { pendingQuantityItemsForQuote } from '../quotations/pendingQuantities';

/** Append independently priced scope; executed lines and their agreed prices stay intact. */
export function appendContractScope(source: QuoteSnapshot, additions: QuoteSnapshot, actor: string, createdAt: string): QuoteSnapshot {
 if (!actor || !Number.isFinite(Date.parse(createdAt))) throw new Error('Enter valid revision preparation details.');
 pendingQuantityItemsForQuote(source);
 if (pendingQuantityItemsForQuote(additions).length) throw new Error('Enter quantities for added services before creating the contract revision.');
 if (hasPendingSkylightPrices(additions)) throw new Error('Complete all added skylight prices before creating the contract revision.');
 const existingIds = new Set(source.lines.map(line => line.opening.id));
 if (existingIds.size !== source.lines.length || additions.lines.some(line => existingIds.has(line.opening.id))
  || new Set(additions.lines.map(line => line.opening.id)).size !== additions.lines.length) throw new Error('Add new openings without changing the signed opening list.');
 if (!Number.isSafeInteger(additions.total) || additions.total <= 0 || additions.discount) throw new Error('Add priced openings or products before creating the revision.');
 // Validate both snapshots, retaining a saved discount policy on the combined scope.
 const emptySource = source.lines.length === 0 && !(source.additionalItems?.length) && source.total === 0 && !source.discount;
 const checkedSource = emptySource ? source : applyQuotationDiscount(source, source.discount?.percent ?? 0);
 if (checkedSource.total !== source.total || JSON.stringify(checkedSource.discount) !== JSON.stringify(source.discount)) throw new Error('The saved contract total does not match its charges.');
 const checkedAdditions = applyQuotationDiscount(additions, 0);
 if (checkedAdditions.total !== additions.total) throw new Error('The added scope total does not match its charges.');
 const version = source.version ?? 1;
 if (!Number.isSafeInteger(version) || version < 1 || !Number.isSafeInteger(version + 1)) throw new Error('The saved quotation version is invalid.');
 const quotation = structuredClone(source);
 quotation.lines.push(...structuredClone(additions.lines));
 quotation.additionalItems = [...(quotation.additionalItems ?? []), ...structuredClone(additions.additionalItems ?? [])];
 if (additions.facadeMeasurements?.length) quotation.facadeMeasurements = [...(quotation.facadeMeasurements ?? []), ...structuredClone(additions.facadeMeasurements)];
 quotation.version = version + 1;
 quotation.createdAt = createdAt;
 quotation.preparedBy = actor;
 return applyQuotationDiscount(quotation, source.discount?.percent ?? 0);
}

export function buildScopeAdditionContract(source: ContractSnapshot, additions: QuoteSnapshot, actor: string, createdAt: string, number: string): ContractSnapshot {
 if (!number.trim()) throw new Error('Enter a contract revision number.');
 const contract: ContractSnapshot & { approvedAt?: unknown } = structuredClone(source);
 contract.number = number; contract.createdAt = createdAt; contract.createdBy = actor;
 contract.quotation = appendContractScope(source.quotation, additions, actor, createdAt);
 delete contract.approvedAt;
 if (contract.agreement2027) {
  const agreement = contract.agreement2027;
  agreement.total = contract.quotation.total;
  agreement.amountInWords = arabicDinarAmount(agreement.total);
  if (contract.template === 'hybered') {
   agreement.paymentSchedule = [];
   agreement.paymentSchedules = hyberedPaymentSchedules(contract.quotation);
  } else {
   agreement.paymentSchedule = revisedPaymentStages(agreement.paymentSchedule, agreement.total);
   if (agreement.paymentSchedules) agreement.paymentSchedules = agreement.paymentSchedules.map(schedule => ({ ...schedule, stages: revisedPaymentStages(schedule.stages, agreement.total) }));
  }
  agreement.openingSpecifications.push(...additions.lines.map(line => {
   const technicalDescription = productTechnicalDescription(alumexSystemLabel(line.system.name, line.systemModel));
   return { openingId: line.opening.id, aluminumColor: '', glassColor: '', bottomFrame: '', notes: '', ...(technicalDescription ? { technicalDescription } : {}) };
  }));
  agreement.fields.projectApprovalDate = '';
  agreement.fields.companyRepresentativeDate = '';
  agreement.fields.companyRepresentativeSignature = '';
  for (const approval of Object.values(agreement.fields.approvals)) { approval.date = ''; approval.signature = ''; }
 }
 return contract;
}
