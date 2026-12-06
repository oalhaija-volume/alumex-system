import { selectedCatalogSpecifications } from './catalogSpecificationSelection';
import type { Charge, CurtainWallGlassType, QuoteSnapshot } from '../workflow/pricing';

export type SavedQuotationSpecification = {
 id: string;
 name: string;
 model?: string;
 openingTypes: string[];
 openingDirections: string[];
 glass: string[];
 glazingTypes: CurtainWallGlassType[];
 extras: string[];
};

const selected = (charge: Charge): boolean => Number.isFinite(charge.quantity) && charge.quantity > 0;
const service = (name: string): boolean => /push[\s-]*out|\barch(?:es|ed)?\b|\barcs?\b|\bcurv(?:e[sd]?|ing)\b|تقويس|مقوس|منحني|منحنى|أقواس|اقواس|قوس/i.test(name.normalize('NFKC'));

function addText(values: string[], value: string | null | undefined): void {
 const text = value?.trim();
 if (text && !values.includes(text)) values.push(text);
}

/** Describe unmatched selected products only with details saved in the quote. */
export function savedQuotationSpecifications(
 quotation: Pick<QuoteSnapshot, 'lines' | 'additionalItems'>,
): SavedQuotationSpecification[] {
 const specifications = new Map<string, SavedQuotationSpecification>();

 function add(charge: Charge, model?: string): SavedQuotationSpecification | undefined {
  if (!selected(charge) || !charge.name.trim() || service(charge.name)) return;
  // A tuple avoids collisions between different product IDs, labels or models.
  const id = JSON.stringify([charge.id, charge.name, model ?? null]);
  let specification = specifications.get(id);
  if (!specification) {
   specification = {
    id, name: charge.name.trim(), ...(model?.trim() ? { model: model.trim() } : {}),
    openingTypes: [], openingDirections: [], glass: [], glazingTypes: [], extras: [],
   };
   specifications.set(id, specification);
  }
  return specification;
 }

 function details(specification: SavedQuotationSpecification, glass: Charge | null | undefined,
  glazingType: CurtainWallGlassType | undefined, extras: Charge[]): void {
  if (glass && selected(glass)) addText(specification.glass, glass.name);
  if ((glazingType === 'single' || glazingType === 'double') && !specification.glazingTypes.includes(glazingType)) {
   specification.glazingTypes.push(glazingType);
  }
  for (const extra of extras) if (selected(extra)) addText(specification.extras, extra.name);
 }

 for (const line of quotation.lines) {
  // Matching only the base system prevents a glass/accessory sheet from hiding
  // an unmatched generic system, and prevents duplicate catalog/system pages.
  if (selectedCatalogSpecifications({ lines: [{ ...line, glass: null, extras: [] }] }).length) continue;
  const specification = add(line.system, line.systemModel);
  if (!specification) continue;
  addText(specification.openingTypes, line.opening.opening_type);
  addText(specification.openingDirections, line.opening.opening_direction);
  details(specification, line.glass, line.curtainWallGlassType, line.extras);
 }
 for (const item of quotation.additionalItems ?? []) {
  if (item.projectAddon || selectedCatalogSpecifications({ lines: [], additionalItems: [{ ...item, extras: [] }] }).length) continue;
  const specification = add(item);
  if (specification) details(specification, null, item.curtainWallGlassType, item.extras ?? []);
 }
 return [...specifications.values()];
}
