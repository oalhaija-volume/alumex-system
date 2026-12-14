export type PendingQuantityItem = {
 id: string;
 name: string;
 unit: 'sqm';
 rate: number;
 quantity: null;
 total: null;
 quantityPending: true;
};

type PendingQuantityQuote = { pendingQuantityItems?: unknown; additionalItems?: unknown };
type NextQuantityQuote = { pendingQuantityItems?: PendingQuantityItem[]; additionalItems?: readonly unknown[] };
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const fields = ['id', 'name', 'unit', 'rate', 'quantity', 'total', 'quantityPending'];
const invalid = () => new Error('Invalid quotation item with a pending quantity.');

/** Unknown quantities and amounts remain null; they never become billable zeros. */
export function normalizePendingQuantityItems(input: unknown): PendingQuantityItem[] {
 if (input === undefined) return [];
 if (!Array.isArray(input) || input.length > 100) throw invalid();
 const seen = new Set<string>();
 return input.map(value => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid();
  const row = value as Record<string, unknown>;
  if (Object.keys(row).length !== fields.length || fields.some(field => !Object.hasOwn(row, field))
    || typeof row.id !== 'string' || !uuid.test(row.id)
    || typeof row.name !== 'string' || !row.name.trim() || row.name.trim().length > 100
    || row.unit !== 'sqm' || typeof row.rate !== 'number' || !Number.isSafeInteger(row.rate)
    || row.rate <= 0 || row.rate > 10_000_000_000
    || row.quantity !== null || row.total !== null || row.quantityPending !== true) throw invalid();
  const id = row.id.toLowerCase();
  if (seen.has(id)) throw new Error('Choose each pending-quantity service only once.');
  seen.add(id);
  return { id, name: row.name.trim().replace(/\s+/g, ' '), unit: 'sqm', rate: row.rate,
   quantity: null, total: null, quantityPending: true };
 });
}

export function hasPendingQuantityItems(quote: PendingQuantityQuote | null | undefined): boolean {
 return normalizePendingQuantityItems(quote?.pendingQuantityItems).length > 0;
}

/** A final snapshot cannot price a service and also leave its quantity pending. */
export function pendingQuantityItemsForQuote(quote: PendingQuantityQuote | null | undefined): PendingQuantityItem[] {
 const pending = normalizePendingQuantityItems(quote?.pendingQuantityItems);
 if (quote?.additionalItems !== undefined && !Array.isArray(quote.additionalItems)) throw invalid();
 const additional: unknown[] = Array.isArray(quote?.additionalItems) ? quote.additionalItems : [];
 if (pending.some(item => additional.some(value => value && typeof value === 'object' && !Array.isArray(value)
   && typeof (value as Record<string, unknown>).id === 'string'
   && ((value as Record<string, unknown>).id as string).toLowerCase() === item.id))) {
  throw new Error('Enter each service either with a priced quantity or with a pending quantity.');
 }
 return pending;
}

function resolvesQuantity(value: unknown, id: string): boolean {
 if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
 const row = value as Record<string, unknown>;
 if (typeof row.id !== 'string' || row.id.toLowerCase() !== id || row.unit !== 'sqm'
   || typeof row.name !== 'string' || !row.name.trim()
   || typeof row.rate !== 'number' || !Number.isFinite(row.rate) || row.rate <= 0
   || typeof row.quantity !== 'number' || !Number.isFinite(row.quantity) || row.quantity <= 0 || row.quantity > 1_000_000
   || typeof row.total !== 'number' || !Number.isSafeInteger(row.total) || row.total <= 0
   || row.quantityPending !== undefined || row.pricePending !== undefined) return false;
 // Match the quotation engine's decimal half-up rounding, including fractional m².
 const decimal = (value: number) => {
  const [coefficient, exponent = '0'] = String(value).toLowerCase().split('e');
  const [whole, fraction = ''] = coefficient.split('.');
  const scale = fraction.length - Number(exponent);
  const digits = BigInt(whole + fraction);
  return scale < 0 ? { digits: digits * BigInt(10) ** BigInt(-scale), scale: 0 } : { digits, scale };
 };
 const quantity = decimal(row.quantity), rate = decimal(row.rate);
 const divisor = BigInt(10) ** BigInt(quantity.scale + rate.scale);
 const rounded = (quantity.digits * rate.digits + divisor / BigInt(2)) / divisor;
 return BigInt(row.total) === (rounded < BigInt(1) ? BigInt(1) : rounded);
}

/** Ordinary saves keep the agreed pending rate until a real quantity is priced. */
export function preservePendingQuantityItems<T extends NextQuantityQuote>(
 saved: PendingQuantityQuote | null | undefined, next: T,
): T {
 const original = normalizePendingQuantityItems(saved?.pendingQuantityItems);
 const incoming = normalizePendingQuantityItems(next.pendingQuantityItems);
 const pending = new Map(original.map(item => [item.id, item]));
 for (const item of incoming) {
  const previous = pending.get(item.id);
  if (previous && (previous.name !== item.name || previous.unit !== item.unit || previous.rate !== item.rate)) {
   throw new Error('Preserve the saved service and rate until its quantity is entered.');
  }
  if (!previous) pending.set(item.id, item);
 }
 if (next.additionalItems !== undefined && !Array.isArray(next.additionalItems)) throw invalid();
 const additional = next.additionalItems ?? [];
 const retained = [...pending.values()].filter(item => {
  const matches = additional.filter(value => value && typeof value === 'object' && !Array.isArray(value)
   && typeof (value as Record<string, unknown>).id === 'string'
   && ((value as Record<string, unknown>).id as string).toLowerCase() === item.id);
  if (matches.length > 1) throw new Error('Choose each standalone product or service only once.');
  return matches.length !== 1 || !resolvesQuantity(matches[0], item.id);
 });
 const quotation = structuredClone(next);
 if (retained.length) quotation.pendingQuantityItems = retained;
 else delete quotation.pendingQuantityItems;
 return quotation;
}
