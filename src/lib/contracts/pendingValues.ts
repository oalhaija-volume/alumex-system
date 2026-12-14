import { pendingQuantityItemsForQuote } from '../quotations/pendingQuantities';
import { hasPendingSkylightPrices, type QuoteSnapshot } from '../workflow/pricing';

type ContractValueQuotation = Pick<QuoteSnapshot, 'lines'>
 & Partial<Pick<QuoteSnapshot, 'additionalItems' | 'pendingQuantityItems'>>;

/** Accepted separate Skylight prices resolve their original TBD reference rows. */
export function hasPendingContractValues(quotation: ContractValueQuotation | null | undefined): boolean {
 const quantities = pendingQuantityItemsForQuote(quotation);
 return quantities.length > 0 || !!quotation && hasPendingSkylightPrices(quotation);
}
