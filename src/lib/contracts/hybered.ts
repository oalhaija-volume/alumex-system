import type { Charge, QuoteSnapshot } from '../workflow/pricing';
import { isCurtainWallArch, isPushout } from '../workflow/catalogRules';
import { agreement2027PaymentSchedule } from './agreement2027Content';
import { pendingQuantityItemsForQuote } from '../quotations/pendingQuantities';
import type { AgreementPaymentSchedule, AgreementPaymentStage } from './agreement2027Types';

export type HyberedPaymentSubtotals = {
 residential: number;
 commercial: number;
 rawResidential: number;
 rawCommercial: number;
 total: number;
};

const maximum = BigInt(Number.MAX_SAFE_INTEGER);
const invalid = () => new Error('Hybered payment subtotals require valid whole-IQD quotation amounts.');
// Curtain Wall Ex is an issued quotation alias even on installations whose
// general catalog classification predates that name.
const curtainWall = (product: Pick<Charge, 'name'>) => ['curtain wall', 'curtain wall ex', 'turkish curtain wall'].includes(
 product.name.trim().toLowerCase().replace(/[&-]/g, ' ').replace(/\s+/g, ' '),
);
function amount(value: unknown): bigint {
 if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw invalid();
 return BigInt(value);
}
function chargeAmount(charge: Charge, pending = false): bigint {
 if (!charge || typeof charge !== 'object' || typeof charge.name !== 'string' || !charge.name.trim()) throw invalid();
 const total = amount(charge.total);
 if (pending) {
  if (charge.pricePending !== true || charge.rate !== 0 || total !== BigInt(0)) throw invalid();
 } else if (total === BigInt(0) || charge.pricePending !== undefined) throw invalid();
 return total;
}

/** The entire curtain-wall line includes its glass and accessories exactly once. */
export function hyberedPaymentSubtotals(quotation: QuoteSnapshot): HyberedPaymentSubtotals {
 if (!quotation || typeof quotation !== 'object' || quotation.currency !== 'IQD' || !Array.isArray(quotation.lines)
   || quotation.additionalItems !== undefined && !Array.isArray(quotation.additionalItems)) {
  throw invalid();
 }
 // Unknown service quantities have no known amount to allocate to either scope.
 // Validate their canonical metadata before calculating the saved known subtotal.
 try { pendingQuantityItemsForQuote(quotation); } catch { throw invalid(); }
 const total = amount(quotation.total);
 let residential = BigInt(0), commercial = BigInt(0);
 for (const line of quotation.lines) {
  if (!line || typeof line !== 'object' || !line.opening || !line.system || !Array.isArray(line.extras)
    || line.glass !== null && (!line.glass || typeof line.glass !== 'object')) throw invalid();
  const pending = line.opening.opening_type === 'Skylight' && line.system.pricePending === true;
  if (pending && (line.system.id !== `skylight:${line.opening.id}` || line.system.unit !== 'item'
    || line.system.quantity !== (line.opening.quantity ?? 1) || line.glass !== null || line.extras.length !== 0)) throw invalid();
  const charges = chargeAmount(line.system, pending) + (line.glass ? chargeAmount(line.glass) : BigInt(0))
   + line.extras.reduce((sum, extra) => sum + chargeAmount(extra), BigInt(0));
  if (amount(line.total) !== charges) throw invalid();
  if (line.opening.opening_type === 'Curtain Wall' || curtainWall(line.system)) commercial += charges;
  else residential += charges;
 }
 for (const item of quotation.additionalItems ?? []) {
  if (!item || item.extras !== undefined && !Array.isArray(item.extras)) throw invalid();
  const charges = chargeAmount(item) + (item.extras ?? []).reduce((sum, extra) => sum + chargeAmount(extra), BigInt(0));
  if (curtainWall(item) || isCurtainWallArch(item) || isPushout(item)) commercial += charges;
  else residential += charges;
 }
 const rawTotal = residential + commercial;
 if (rawTotal > maximum) throw invalid();
 if (quotation.discount !== undefined) {
  const discount = quotation.discount;
  const expectedDiscount = (rawTotal + BigInt(10)) / BigInt(20);
  if (!discount || discount.percent !== 5 || amount(discount.subtotal) !== rawTotal
    || amount(discount.amount) !== expectedDiscount || total !== rawTotal - expectedDiscount) throw invalid();
 } else if (total !== rawTotal) throw invalid();
 // Allocate the saved discounted value once. Half-up rounding goes to curtain
 // wall; the residential remainder makes the two portions equal the exact IQD total.
 const commercialTotal = rawTotal === BigInt(0) ? BigInt(0)
  : (total * commercial + rawTotal / BigInt(2)) / rawTotal;
 return { residential: Number(total - commercialTotal), commercial: Number(commercialTotal),
  rawResidential: Number(residential), rawCommercial: Number(commercial), total: Number(total) };
}

export function hyberedPaymentStages(subtotal: number, kind: 'residential' | 'commercial'): AgreementPaymentStage[] {
 const stages = agreement2027PaymentSchedule(subtotal, kind);
 let remaining = BigInt(subtotal);
 return stages.map((stage, index) => {
  // Tiny subtotals must never produce a negative final installment after rounding.
  const rounded = (BigInt(subtotal) * BigInt(stage.percent) + BigInt(50)) / BigInt(100);
  const allocated = index === stages.length - 1 || rounded > remaining ? remaining : rounded;
  remaining -= allocated;
  return { ...stage, amount: Number(allocated) };
 });
}

export function hyberedPaymentSchedules(quotation: QuoteSnapshot): AgreementPaymentSchedule[] {
 const portions = hyberedPaymentSubtotals(quotation);
 const schedules: AgreementPaymentSchedule[] = [];
 if (portions.residential > 0) schedules.push({ id: 'residential', label: 'الأعمال غير الكيرتن وول — الدفعات السكنية',
  subtotal: portions.residential, stages: hyberedPaymentStages(portions.residential, 'residential') });
 if (portions.commercial > 0) schedules.push({ id: 'commercial', label: 'أعمال الكيرتن وول — الدفعات التجارية',
  subtotal: portions.commercial, stages: hyberedPaymentStages(portions.commercial, 'commercial') });
 return schedules;
}
