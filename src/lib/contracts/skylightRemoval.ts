import { arabicDinarAmount } from './agreement2027Content';
import type { AgreementPaymentStage } from './agreement2027Types';
import type { QuoteLine, QuoteSnapshot } from '../workflow/pricing';
import type { ContractSnapshot } from '../workflow/types';
import { hyberedPaymentSchedules } from './hybered';
import { pendingQuantityItemsForQuote } from '../quotations/pendingQuantities';

function amount(value: number): number {
 if (!Number.isSafeInteger(value) || value < 0) throw new Error('The saved quotation contains an invalid amount.');
 return value;
}

function savedLineSubtotal(line: QuoteLine): number {
 const subtotal = [line.system, ...(line.glass ? [line.glass] : []), ...line.extras]
  .reduce((sum, charge) => amount(sum + amount(charge.total)), 0);
 if (amount(line.total) !== subtotal) throw new Error('The saved opening total does not match its charges.');
 return subtotal;
}

function savedSubtotal(quotation: QuoteSnapshot): number {
 return [...quotation.lines.map(savedLineSubtotal),
  ...(quotation.additionalItems ?? []).flatMap(item => [item.total, ...(item.extras ?? []).map(extra => extra.total)]),
 ].reduce((sum, value) => amount(sum + amount(value)), 0);
}

function removalIds(source: QuoteSnapshot, removedIds: string[]): Set<string> {
 if (!Array.isArray(removedIds) || !removedIds.length || removedIds.some(id => typeof id !== 'string' || !id)
  || new Set(removedIds).size !== removedIds.length) throw new Error('Choose each skylight to remove once.');
 const openings = new Map<string, string | null>();
 for (const line of source.lines) {
  if (openings.has(line.opening.id)) throw new Error('The saved quotation contains duplicate openings. Reload before revising it.');
  openings.set(line.opening.id, line.opening.opening_type);
 }
 for (const id of removedIds) {
  if (openings.get(id) !== 'Skylight') throw new Error('Only skylights in this saved quotation can be removed through this revision.');
 }
 return new Set(removedIds);
}

/** Remove saved scope without applying current catalog prices or changing the measured baseline. */
export function revisedSkylightQuotation(source: QuoteSnapshot, removedIds: string[], actor: string, createdAt: string): QuoteSnapshot {
 pendingQuantityItemsForQuote(source);
 if (source.excludedOpeningIds !== undefined && (!Array.isArray(source.excludedOpeningIds)
  || source.excludedOpeningIds.some(id => typeof id !== 'string')
  || new Set(source.excludedOpeningIds).size !== source.excludedOpeningIds.length)) {
  throw new Error('The saved quotation contains invalid removed opening IDs. Reload before creating a revision.');
 }
 const removed = removalIds(source, removedIds);
 const version = source.version ?? 1;
 if (!Number.isSafeInteger(version) || version < 1 || !Number.isSafeInteger(version + 1)) throw new Error('The saved quotation version is invalid.');
 if (typeof actor !== 'string' || !actor || typeof createdAt !== 'string' || !Number.isFinite(Date.parse(createdAt))) throw new Error('Enter valid revision preparation details.');
 if (source.discount !== undefined && source.discount.percent !== 5) throw new Error('The saved quotation discount is unsupported.');
 // Check the entire signed source, including removed lines, before deriving a
 // revision. A malformed historical snapshot must not become signed evidence.
 const sourceSubtotal = savedSubtotal(source);
 const sourceDiscount = source.discount ? Math.round(sourceSubtotal / 20) : 0;
 if (source.total !== sourceSubtotal - sourceDiscount || source.discount
  && (source.discount.subtotal !== sourceSubtotal || source.discount.amount !== sourceDiscount)) {
  throw new Error('The saved quotation total does not match its charges and discount.');
 }

 const quotation = structuredClone(source);
 quotation.lines = quotation.lines.filter(line => !removed.has(line.opening.id));
 quotation.excludedOpeningIds = [...new Set([...(source.excludedOpeningIds ?? []), ...removedIds])];
 quotation.version = version + 1;
 quotation.createdAt = createdAt;
 quotation.preparedBy = actor;
 const subtotal = savedSubtotal(quotation);
 delete quotation.discount;
 quotation.total = subtotal;
 if (source.discount) {
  const discount = Math.round(subtotal / 20);
  quotation.discount = { percent: 5, subtotal, amount: discount };
  quotation.total = subtotal - discount;
 }
 // A scope-removal amendment can explicitly close the final item at zero.
 // Ordinary quotation creation keeps its existing non-empty-scope rule.
 return quotation;
}

function percentRatio(percent: number): { numerator: bigint; denominator: bigint } {
 if (!Number.isFinite(percent) || percent < 0 || percent > 100) throw new Error('The saved payment schedule contains an invalid percentage.');
 const [decimal, exponent = '0'] = String(percent).split('e');
 const [whole, fraction = ''] = decimal.split('.');
 const scale = fraction.length - Number(exponent);
 const numerator = BigInt(whole + fraction);
 return scale >= 0 ? { numerator, denominator: BigInt(10) ** BigInt(scale) }
  : { numerator: numerator * BigInt(10) ** BigInt(-scale), denominator: BigInt(1) };
}

export function revisedPaymentStages(stages: AgreementPaymentStage[], total: number): AgreementPaymentStage[] {
 if (!stages.length) return [];
 const ratios = stages.map(stage => percentRatio(stage.percent));
 if (Math.abs(stages.reduce((sum, stage) => sum + stage.percent, 0) - 100) > 1e-8) throw new Error('The saved payment percentages must total 100%.');
 let allocated = 0;
 return stages.map((stage, index) => {
  const { numerator, denominator } = ratios[index];
  const divisor = denominator * BigInt(100);
  const stageAmount = index === stages.length - 1 ? total - allocated
   : Number((BigInt(total) * numerator + divisor / BigInt(2)) / divisor);
  amount(stageAmount);
  allocated = amount(allocated + stageAmount);
  if (allocated > total) throw new Error('The saved payment schedule cannot be allocated to the revised amount.');
  return { ...stage, amount: stageAmount };
 });
}

/** Create an unsigned amendment while retaining the source contract's saved terms and payment policies. */
export function buildSkylightRemovalContract(source: ContractSnapshot, removedIds: string[], actor: string, createdAt: string, number: string): ContractSnapshot {
 if (typeof number !== 'string' || !number.trim()) throw new Error('Enter a contract revision number.');
 const contract: ContractSnapshot & { approvedAt?: unknown } = structuredClone(source);
 contract.number = number;
 contract.createdAt = createdAt;
 contract.createdBy = actor;
 contract.quotation = revisedSkylightQuotation(source.quotation, removedIds, actor, createdAt);
 delete contract.approvedAt;
 if (contract.agreement2027) {
  const agreement = contract.agreement2027;
  const removed = new Set(removedIds);
  agreement.total = contract.quotation.total;
  agreement.amountInWords = arabicDinarAmount(agreement.total);
  if (contract.template === 'hybered') {
   agreement.paymentSchedule = [];
   agreement.paymentSchedules = hyberedPaymentSchedules(contract.quotation);
  } else {
   agreement.paymentSchedule = revisedPaymentStages(agreement.paymentSchedule, agreement.total);
   if (agreement.paymentSchedules) agreement.paymentSchedules = agreement.paymentSchedules.map(schedule => ({
    ...schedule, stages: revisedPaymentStages(schedule.stages, agreement.total),
   }));
  }
  agreement.openingSpecifications = agreement.openingSpecifications.filter(specification => !removed.has(specification.openingId));
  agreement.fields.projectApprovalDate = '';
  agreement.fields.companyRepresentativeDate = '';
  agreement.fields.companyRepresentativeSignature = '';
  for (const approval of Object.values(agreement.fields.approvals)) {
   approval.date = '';
   approval.signature = '';
  }
 }
 return contract;
}
