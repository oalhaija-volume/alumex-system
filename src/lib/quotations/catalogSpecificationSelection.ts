import type { Charge, QuoteSnapshot } from '../workflow/pricing';

export type SelectedCatalogSpecification = {
 id: string;
 quotedNames: string[];
};

// Keep '+' significant: the catalog's 16 Pro is not the quoted A16 Pro+.
function key(value: string): string {
 return value.normalize('NFKC').toLowerCase().replace(/[^a-z0-9+\u0600-\u06ff]/g, '');
}

const catalogAliases: ReadonlyArray<readonly [string, readonly string[]]> = [
 ['alu-16-pro', ['ALU 16 Pro', 'ALUMEX 16 Pro', 'ALUMEX A16 Pro']],
 ['alu-4500', ['ALU 4500', 'ALUMEX 4500']],
 ['alu-cw', ['ALU CW', 'ALUMEX CW', 'ALUMEX Curtain Wall']],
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

function excluded(name: string): boolean {
 return /push[\s-]*out|\barch(?:es|ed)?\b|\barcs?\b|\bcurv(?:e[sd]?|ing)\b|تقويس|مقوس|منحني|منحنى|أقواس|اقواس|قوس/i.test(name.normalize('NFKC'));
}

/** Match only identities present in the catalog; never infer a related model. */
export function selectedCatalogSpecifications(
 quotation: Pick<QuoteSnapshot, 'lines' | 'additionalItems'>,
): SelectedCatalogSpecification[] {
 const selected = new Map<string, SelectedCatalogSpecification>();

 function add(charge: Charge, model?: string, addon = false): void {
  if (!Number.isFinite(charge.quantity) || charge.quantity <= 0 || excluded(charge.name)) return;
  // A saved model takes precedence over the generic product's display name.
  // Only Alumex charges can carry one; an unrelated system cannot acquire it.
  const branded = /^(?:alumex|alu)\b/i.test(charge.name.trim());
  const id = model === undefined ? catalogByName.get(key(charge.name)) : branded ? exactModels.get(model) : undefined;
  // Standard glazing belongs to the system. Saint-Gobain gets a separate
  // sheet only for an explicitly selected glass upgrade or add-on charge.
  if (!id || id === 'saint-gobain-glass' && !addon) return;
  const name = model === undefined ? charge.name.trim() : `ALUMEX ${model}`;
  const product = selected.get(id);
  if (product) {
   if (!product.quotedNames.includes(name)) product.quotedNames.push(name);
  } else selected.set(id, { id, quotedNames: [name] });
 }

 for (const line of quotation.lines) {
  add(line.system, line.systemModel);
  if (line.glass) add(line.glass, undefined, true);
  for (const extra of line.extras) add(extra, undefined, true);
 }
 for (const item of quotation.additionalItems ?? []) {
  add(item, undefined, item.projectAddon === true);
  for (const extra of item.extras ?? []) add(extra, undefined, true);
 }
 return [...selected.values()];
}
