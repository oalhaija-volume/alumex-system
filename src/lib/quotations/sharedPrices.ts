import {
  applyQuotationDiscount,
  isCurtainWallArchCharge,
  isOpeningSubframeCharge,
  isQuotationProductRateEditable,
  isRollerShutterMotor,
  isSkylightCharge,
  isUnpricedSkylightPrice,
  QUOTATION_DISCOUNTS_ENABLED,
  QUOTATION_SYSTEM_RATE_MIN,
  quotationChargeRate,
  skylightCharge,
  type CatalogItem,
  type Charge,
  type MeasuredOpening,
  type QuoteSnapshot,
} from '@/lib/workflow/pricing';
import { normalizeCatalogItem } from '@/lib/workflow/catalogRules';

function ratesById(input: unknown, expectedIds: string[], key: 'openingId' | 'id', pendingIds: ReadonlySet<string> = new Set(), savedRates: ReadonlyMap<string, number> = new Map()) {
  if (!Array.isArray(input) || input.length !== expectedIds.length) {
    throw new Error('Reload the quotation before editing its prices.');
  }
  const expected = new Set(expectedIds);
  const rates = new Map<string, number | null>();
  for (const value of input) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid quotation prices.');
    const row = value as Record<string, unknown>;
    const id = row[key];
    const rate = row.rate;
    const pendingRate = typeof id === 'string' && pendingIds.has(id) && isUnpricedSkylightPrice(rate);
    // Old catalog prices can have decimal rates. Carry them through unchanged;
    // only a new negotiated price needs to satisfy whole-IQD input rules.
    const unchangedRate = typeof id === 'string' && typeof rate === 'number' && Number.isFinite(rate) && rate > 0 && rate === savedRates.get(id);
    if (typeof id !== 'string' || !expected.has(id) || rates.has(id)
      || !pendingRate && !unchangedRate && (typeof rate !== 'number' || !Number.isSafeInteger(rate) || rate < QUOTATION_SYSTEM_RATE_MIN)) {
      throw new Error('Enter valid prices in whole IQD for the saved quotation items.');
    }
    rates.set(id, pendingRate ? null : rate as number);
  }
  return rates;
}

type ChargePosition = { openingId?: string; additionalItemId?: string; id: string };
const positionKey = ({ openingId, additionalItemId, id }: ChargePosition) => JSON.stringify([openingId ?? null, additionalItemId ?? null, id]);

function additionalChargeRates(input: unknown, snapshot: QuoteSnapshot) {
  if (input === undefined) return null;
  const positions = [
    ...snapshot.lines.flatMap(line => [...(line.glass ? [line.glass] : []), ...line.extras].map(charge => ({ openingId: line.opening.id, id: charge.id, rate: charge.rate }))),
    ...(snapshot.additionalItems ?? []).flatMap(item => (item.extras ?? []).map(charge => ({ additionalItemId: item.id, id: charge.id, rate: charge.rate }))),
  ];
  const expected = positions.map(positionKey);
  if (new Set(expected).size !== expected.length || !Array.isArray(input) || input.length !== expected.length) {
    throw new Error('Reload the quotation before editing its prices.');
  }
  const rows = input.map(value => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid quotation prices.');
    const row = value as Record<string, unknown>;
    const opening = typeof row.openingId === 'string' && row.openingId.length > 0;
    const additional = typeof row.additionalItemId === 'string' && row.additionalItemId.length > 0;
    if (opening === additional || typeof row.id !== 'string'
      || opening && row.additionalItemId !== undefined || additional && row.openingId !== undefined) {
      throw new Error('Invalid quotation prices.');
    }
    return { id: positionKey({ ...(opening ? { openingId: row.openingId as string } : { additionalItemId: row.additionalItemId as string }), id: row.id }), rate: row.rate };
  });
  return ratesById(rows, expected, 'id', new Set(), new Map(positions.map(position => [positionKey(position), position.rate])));
}

// A shared employee edits prices on the saved specification. No request field
// can replace a product, measurement, quantity, policy, branch or attribution.
export function reviseSharedQuotationPrices(
  snapshot: QuoteSnapshot,
  input: { systemRates?: unknown; additionalRates?: unknown; chargeRates?: unknown },
  rawCatalog: CatalogItem[],
  actorId: string,
): QuoteSnapshot {
  const pendingIds = new Set(snapshot.lines.filter(line => isSkylightCharge(line.system, line.opening)).map(line => line.opening.id));
  const systemRates = ratesById(input.systemRates, snapshot.lines.map(line => line.opening.id), 'openingId', pendingIds, new Map(snapshot.lines.map(line => [line.opening.id, line.system.rate])));
  const additionalRates = ratesById(input.additionalRates, (snapshot.additionalItems ?? []).map(item => item.id), 'id', new Set(), new Map((snapshot.additionalItems ?? []).map(item => [item.id, item.rate])));
  const chargeRates = additionalChargeRates(input.chargeRates, snapshot);
  const catalog = rawCatalog.map(normalizeCatalogItem);
  const quotation = structuredClone(snapshot);
  let changed = false;
  function revise<T extends Charge>(charge: T, rate: number | null, opening?: MeasuredOpening): T {
    if (opening?.opening_type === 'Skylight') {
      if (!isSkylightCharge(charge, opening)) throw new Error('This product does not allow a quotation-specific price.');
      if ((snapshot.skylightsPricedSeparately || charge.pricePending === true) && rate !== null) {
        throw new Error('Skylights are priced in a separate quotation and remain TBD here.');
      }
      const revised = skylightCharge(opening, rate === null ? undefined : rate);
      if (revised.rate === charge.rate && revised.pricePending === charge.pricePending) return charge;
      changed = true;
      const result = { ...charge, ...revised };
      if (!revised.pricePending) delete result.pricePending;
      return result;
    }
    if (rate === null) throw new Error('Enter valid prices in whole IQD for the saved quotation items.');
    if (rate === charge.rate) return charge;
    const product = catalog.find(item => item.id === charge.id);
    const generated = isCurtainWallArchCharge(charge) && charge.unit === 'item'
      || isOpeningSubframeCharge(charge) && charge.unit === 'meter'
      || isRollerShutterMotor(charge) && charge.unit === 'item' && charge.id === `roller-shutter-motor:${charge.motorFor}`;
    if (!generated && (!isQuotationProductRateEditable(product) || product?.unit !== charge.unit)) {
      throw new Error('This product does not allow a quotation-specific price.');
    }
    if (!Number.isFinite(charge.quantity) || charge.quantity <= 0) throw new Error('Invalid quotation amount.');
    const revised = quotationChargeRate(charge, rate);
    changed = true;
    return { ...charge, ...revised };
  }
  const reviseExtra = <T extends Charge>(charge: T, parent: Omit<ChargePosition, 'id'>): T => chargeRates
    ? revise(charge, chargeRates.get(positionKey({ ...parent, id: charge.id }))!) : charge;
  quotation.lines = quotation.lines.map(line => {
    const system = revise(line.system, systemRates.get(line.opening.id)!, line.opening);
    const parent = { openingId: line.opening.id };
    const glass = line.glass ? reviseExtra(line.glass, parent) : null;
    const extras = line.extras.map(extra => reviseExtra(extra, parent));
    return { ...line, system, glass, extras, total: system.total + (glass?.total ?? 0) + extras.reduce((sum, extra) => sum + extra.total, 0) };
  });
  if (quotation.additionalItems) quotation.additionalItems = quotation.additionalItems.map(item => {
    const revised = revise(item, additionalRates.get(item.id)!);
    return item.extras ? { ...revised, extras: item.extras.map(extra => reviseExtra(extra, { additionalItemId: item.id })) } : revised;
  });
  if (!changed) throw new Error('Change a quotation price before saving.');
  const revised = applyQuotationDiscount(quotation, QUOTATION_DISCOUNTS_ENABLED ? snapshot.discount?.percent ?? 0 : 0);
  revised.createdAt = new Date().toISOString();
  revised.preparedBy = actorId;
  return revised;
}
