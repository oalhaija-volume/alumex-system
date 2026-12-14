const optionalBasePriceRows = new Set(['curbConcrete', 'curbFrame', 'curbCapping', 'curbFlashing']);

/** Base work is excluded from the selling price unless the engineer supplies a rate. */
export function isOptionalBasePrice(id: string): boolean {
  return optionalBasePriceRows.has(id);
}
