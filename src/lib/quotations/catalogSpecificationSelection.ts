import type { Charge, QuoteSnapshot } from '../workflow/pricing';

export type SelectedCatalogSpecification = {
 id: string;
 quotedNames: string[];
};

export type CatalogSpecificationSelection = {
 productKey: string;
 specificationId: string | null;
};

export type CatalogSpecificationProduct = {
 productKey: string;
 name: string;
 systemModel?: string;
 openingType?: string;
 openingDirection?: string;
 specificationId?: string;
};

// Keep '+' significant: the catalog's 16 Pro is not the quoted A16 Pro+.
function key(value: string): string {
 return value.normalize('NFKC').toLowerCase().replace(/[^a-z0-9+\u0600-\u06ff]/g, '');
}

const catalogAliases: ReadonlyArray<readonly [string, readonly string[]]> = [
 ['alu-16-pro', ['ALU 16 Pro', 'ALUMEX 16 Pro', 'ALUMEX A16 Pro']],
 ['alu-4500', ['ALU 4500', 'ALUMEX 4500']],
 ['alu-cw', ['ALU CW', 'ALUMEX CW', 'ALUMEX Curtain Wall']],
 ['turkish-curtain-wall', ['Turkish Curtain Wall']],
 ['as-15', ['AS 15', 'AS A15', 'Address AS 15', 'Address AS A15', 'The Address AS 15', 'The Address AS A15']],
 ['as-18', ['AS 18', 'AS A18', 'Address AS 18', 'Address AS A18', 'The Address AS 18', 'The Address AS A18']],
 ['ah-650-660-688', [
  'AH 650', 'AH 660', 'AH 688', 'AH 650 660 688',
  'Address AH 650', 'Address AH 660', 'Address AH 688', 'Address AH 650 660 688',
  'The Address AH 650', 'The Address AH 660', 'The Address AH 688', 'The Address AH 650 660 688',
 ]],
 ['acw-1200-1500-2800', [
  'ACW 1200', 'ACW 1500', 'ACW 2800', 'ACW 1200 1500 2800',
  'Address ACW 1200', 'Address ACW 1500', 'Address ACW 2800', 'Address ACW 1200 1500 2800',
  'The Address ACW 1200', 'The Address ACW 1500', 'The Address ACW 2800', 'The Address ACW 1200 1500 2800',
 ]],
 ['reynaers-cw-50', ['Reynaers CW 50', 'Reynaers ConceptWall 50', 'ConceptWall 50']],
 ['reynaers-cp-130', ['Reynaers CP 130', 'Reynaers Concept Patio 130', 'CP 130', 'Concept Patio 130']],
 ['reynaers-es-50', ['Reynaers ES 50', 'ES 50']],
 ['skylight', ['Skylight', 'Sky Light', 'Alumex Skylight', 'سكاي لايت']],
 ['shutters', [
  'Beck+Heun Shutters', 'Beck Heun Shutters', 'Beck+Heun Roller Shutters', 'Beck Heun Roller Shutters',
 ]],
 ['swisspearl', ['Swisspearl', 'Swiss Pearl']],
 ['frontek', ['Frontek']],
 ['portuguese-stone', ['Portuguese Limestone', 'Portuguese Stone', 'Portuguese Natural Stone']],
 ['porcelain', ['Porcelain', 'Porcelain Cladding']],
 ['saint-gobain-glass', ['Saint-Gobain Glass', 'Saint-Gobain Glazing']],
 ['solar-gard', ['Solar Gard', 'Solar Gard Film', 'Solar Gard Films', 'Solar Gard Window Film', 'Solar Gard Window Films', 'Solar Gard Glass Film Shading']],
 ['entry-doors', [
  'Aluminum Security Entry Door', 'Aluminum Security Entry Doors', 'Aluminium Security Entry Door', 'Aluminium Security Entry Doors',
  'Aluminum Entrance Security Door', 'Aluminum Entrance Security Doors', 'Aluminium Entrance Security Door', 'Aluminium Entrance Security Doors',
  'Alumex Security Entry Door', 'Alumex Security Entry Doors', 'Alumex Entrance Security Door', 'Alumex Entrance Security Doors',
 ]],
 ['external-gates', [
  'Aluminum External Gate', 'Aluminum External Gates', 'Aluminium External Gate', 'Aluminium External Gates',
  'Aluminum Garage Gate', 'Aluminum Garage Gates', 'Aluminium Garage Gate', 'Aluminium Garage Gates',
  'Alumex External Gate', 'Alumex External Gates', 'Alumex Garage Gate', 'Alumex Garage Gates',
 ]],
 ['stac-accessories', ['STAC Accessories']],
 ['domus-accessories', ['DOMUS Accessories']],
 ['lavaal-accessories', ['LAVAAL Accessories', 'LAAVAL Accessories']],
];
const catalogByName = new Map(catalogAliases.flatMap(([id, aliases]) => aliases.map(alias => [key(alias), id] as const)));
const exactModels: ReadonlyMap<string, string> = new Map([['A16 Pro', 'alu-16-pro'], ['4500', 'alu-4500']]);
export const catalogSpecificationIds: readonly string[] = Object.freeze(catalogAliases.map(([id]) => id));
const supportedSpecifications = new Set(catalogSpecificationIds);

function excluded(name: string): boolean {
 return /push[\s-]*out|\barch(?:es|ed)?\b|\barcs?\b|\bcurv(?:e[sd]?|ing)\b|^\s*(?:louver|louvers|louvres|die[\s-]*cut|طبعة)\s*$|تقويس|مقوس|منحني|منحنى|أقواس|اقواس|قوس/i.test(name.normalize('NFKC'));
}

type SpecificationQuote = Pick<QuoteSnapshot, 'lines' | 'additionalItems'>;
const positive = (charge: Charge): boolean => Number.isFinite(charge.quantity) && charge.quantity > 0;

function automaticSpecification(charge: Charge, model?: string, addon = false): string | undefined {
 if (!positive(charge) || excluded(charge.name)) return;
 // A saved model takes precedence over the generic product's display name.
 // Only Alumex charges can carry one; an unrelated system cannot acquire it.
 const branded = /^(?:alumex|alu)\b/i.test(charge.name.trim());
 const id = model === undefined ? catalogByName.get(key(charge.name)) : branded ? exactModels.get(model) : undefined;
 // Standard glazing belongs to the system. Saint-Gobain gets a separate
 // sheet only for an explicitly selected glass upgrade or add-on charge.
 return id === 'saint-gobain-glass' && !addon ? undefined : id;
}

function productKey(role: 'system' | 'standalone', charge: Charge, model?: string,
 openingType?: string | null, openingDirection?: string | null): string {
 // Dimensions, quantities, prices and opening IDs are intentionally absent:
 // identical openings and size splits share a choice, different systems do not.
 return JSON.stringify([role, charge.id, charge.name, model ?? null, openingType ?? null, openingDirection ?? null]);
}

/** The actual selected primary products, before any manual catalog choices. */
export function catalogSpecificationProducts(quotation: SpecificationQuote): CatalogSpecificationProduct[] {
 const products = new Map<string, CatalogSpecificationProduct>();
 function add(role: 'system' | 'standalone', charge: Charge, model?: string,
  openingType?: string | null, openingDirection?: string | null): void {
  if (!positive(charge) || !charge.name.trim() || excluded(charge.name) || openingType === 'Louver') return;
  const identity = productKey(role, charge, model, openingType, openingDirection);
  if (products.has(identity)) return;
  const specificationId = automaticSpecification(charge, model);
  products.set(identity, {
   productKey: identity, name: charge.name.trim(),
   ...(model !== undefined ? { systemModel: model } : {}),
   ...(openingType ? { openingType } : {}),
   ...(openingDirection ? { openingDirection } : {}),
   ...(specificationId ? { specificationId } : {}),
  });
 }
 for (const line of quotation.lines) {
  add('system', line.system, line.systemModel, line.opening.opening_type, line.opening.opening_direction);
 }
 for (const item of quotation.additionalItems ?? []) if (!item.projectAddon) add('standalone', item);
 return [...products.values()];
}

function selectionRecord(value: unknown): value is CatalogSpecificationSelection {
 if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
 const record = value as Record<string, unknown>;
 return Object.keys(record).length === 2 && Object.hasOwn(record, 'productKey') && Object.hasOwn(record, 'specificationId')
  && typeof record.productKey === 'string' && record.productKey.length > 0
  && (record.specificationId === null || typeof record.specificationId === 'string');
}

/** Validate employee choices without changing products, models or prices. */
export function normalizeCatalogSpecificationSelections(quotation: SpecificationQuote, input: unknown,
 options: { prune?: boolean; requireComplete?: boolean } = {}): CatalogSpecificationSelection[] {
 if (input === undefined) input = [];
 if (!Array.isArray(input)) throw new Error('Invalid catalog specification selections.');
 const products = catalogSpecificationProducts(quotation);
 const byKey = new Map(products.map(product => [product.productKey, product]));
 const seen = new Set<string>();
 const selections = new Map<string, CatalogSpecificationSelection>();
 for (const value of input) {
  if (!selectionRecord(value)) throw new Error('Invalid catalog specification selection.');
  if (value.specificationId !== null && !supportedSpecifications.has(value.specificationId)) {
   throw new Error('Choose a supported catalog specification.');
  }
  if (seen.has(value.productKey)) throw new Error('Choose one catalog specification per selected product or system.');
  seen.add(value.productKey);
  const product = byKey.get(value.productKey);
  if (!product || product.specificationId) {
   if (options.prune) continue;
   throw new Error(product ? 'The selected model already determines its catalog specification.'
    : 'A catalog specification must belong to a selected product or system.');
  }
  if (product.systemModel !== undefined && value.specificationId !== null) {
   throw new Error('The selected model has no matching catalog specification. Do not substitute another model.');
  }
  selections.set(value.productKey, { productKey: value.productKey, specificationId: value.specificationId });
 }
 if (options.requireComplete && products.some(product => !product.specificationId && !selections.has(product.productKey))) {
  throw new Error('Choose a catalog specification for every selected product or system.');
 }
 // Return in product order so serialized choices do not depend on UI edit order.
 return products.flatMap(product => selections.has(product.productKey) ? [{ ...selections.get(product.productKey)! }] : []);
}

function savedSelections(quotation: SpecificationQuote, input: unknown): Map<string, string> {
 const result = new Map<string, string>();
 if (!Array.isArray(input)) return result;
 const products = new Set(catalogSpecificationProducts(quotation).filter(product => !product.specificationId && product.systemModel === undefined).map(product => product.productKey));
 const counts = new Map<string, number>();
 for (const value of input) {
  if (value && typeof value === 'object' && !Array.isArray(value) && typeof value.productKey === 'string') {
   counts.set(value.productKey, (counts.get(value.productKey) ?? 0) + 1);
  }
 }
 // Saved documents must still render if old metadata is malformed or stale.
 // An ambiguous duplicate never chooses one of two potentially different sheets.
 for (const value of input) {
  if (selectionRecord(value) && counts.get(value.productKey) === 1 && products.has(value.productKey)
   && value.specificationId !== null && supportedSpecifications.has(value.specificationId)) {
   result.set(value.productKey, value.specificationId);
  }
 }
 return result;
}

/** Match only identities present in the catalog; never infer a related model. */
export function selectedCatalogSpecifications(
 quotation: SpecificationQuote & { catalogSpecificationSelections?: unknown },
): SelectedCatalogSpecification[] {
 const selected = new Map<string, SelectedCatalogSpecification>();
 const manual = savedSelections(quotation, quotation.catalogSpecificationSelections);

 function add(charge: Charge, model?: string, addon = false, identity?: string): void {
  if (!positive(charge) || excluded(charge.name)) return;
  const automatic = automaticSpecification(charge, model, addon);
  const id = automatic ?? (identity ? manual.get(identity) : undefined);
  if (!id) return;
  const name = model === undefined ? charge.name.trim() : automatic ? `ALUMEX ${model}` : `${charge.name.trim()} · ${model}`;
  const product = selected.get(id);
  if (product) {
   if (!product.quotedNames.includes(name)) product.quotedNames.push(name);
  } else selected.set(id, { id, quotedNames: [name] });
 }

 for (const line of quotation.lines) {
  if (line.opening.opening_type !== 'Louver') add(line.system, line.systemModel, false,
   productKey('system', line.system, line.systemModel, line.opening.opening_type, line.opening.opening_direction));
  if (line.glass) add(line.glass, undefined, true);
  for (const extra of line.extras) add(extra, undefined, true);
 }
 for (const item of quotation.additionalItems ?? []) {
  add(item, undefined, item.projectAddon === true, item.projectAddon ? undefined : productKey('standalone', item));
  for (const extra of item.extras ?? []) add(extra, undefined, true);
 }
 return [...selected.values()];
}
