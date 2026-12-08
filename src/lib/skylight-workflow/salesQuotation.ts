import { applyQuotationDiscount, isPendingSkylightCharge, skylightCharge, type QuoteSnapshot } from '../workflow/pricing';

/** Keep engineer pricing outside every newly saved sales quotation. */
export function separateSkylightSalesQuotation(quote: QuoteSnapshot): QuoteSnapshot {
  if (!quote.lines.some(line => line.opening.opening_type === 'Skylight')) return quote;
  const quotation = structuredClone(quote);
  quotation.lines = quotation.lines.map(line => {
    if (line.opening.opening_type !== 'Skylight') return line;
    const { systemModel: _model, curtainWallGlassType: _glassType, ...rest } = line;
    void _model; void _glassType;
    return { ...rest, system: skylightCharge(line.opening, undefined), glass: null, extras: [], total: 0 };
  });
  quotation.skylightsPricedSeparately = true;
  return applyQuotationDiscount(quotation, quote.discount?.percent ?? 0);
}

/** A document projection only; its saved source retains the TBD request lines. */
export function otherSystemsQuotation(quote: QuoteSnapshot): QuoteSnapshot {
  const skylights = quote.lines.filter(line => line.opening.opening_type === 'Skylight');
  if (!skylights.length || skylights.some(line => !isPendingSkylightCharge(line.system, line.opening)
    || line.glass !== null || line.extras.length > 0 || line.total !== 0)) return quote;
  return { ...quote, lines: quote.lines.filter(line => line.opening.opening_type !== 'Skylight'), skylightsPricedSeparately: true };
}
