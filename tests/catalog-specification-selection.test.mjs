import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const exports = {};
const source = ts.transpileModule(readFileSync(new URL('../src/lib/quotations/catalogSpecificationSelection.ts', import.meta.url), 'utf8'), {
 compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
new Function('require', 'exports', source)(name => { throw new Error(`Unexpected runtime dependency: ${name}`); }, exports);
const { catalogSpecificationIds, catalogSpecificationProducts, normalizeCatalogSpecificationSelections, selectedCatalogSpecifications } = exports;
const charge = (name, quantity = 1, patch = {}) => ({ id: name, name, quantity, unit: 'sqm', rate: 280000, total: quantity * 280000, ...patch });
const line = (name, patch = {}) => ({
 opening: { id: name, floor: 'GF', room: 'Office', width: 100, height: 100, quantity: 1, opening_type: 'Window', opening_direction: 'Sliding' },
 system: charge(name), glass: null, extras: [], area: 1, total: 280000, ...patch,
});
const ids = quote => selectedCatalogSpecifications(quote).map(row => row.id);
function freeze(value) {
 if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
 return value;
}

test('saved Alumex models select only the exact catalog identities, regardless of prices or opening dimensions', () => {
 const quote = { lines: [
  line('Alumex System', { systemModel: 'A16 Pro' }),
  line('Alumex Hinged Window', { systemModel: '4500' }),
  line('Alumex System', { systemModel: 'A16' }),
  line('Alumex System', { systemModel: 'A16 Pro+' }),
  line('Alumex Hinged Door', { systemModel: '4500 Pro' }),
 ] };
 assert.deepEqual(selectedCatalogSpecifications(quote), [
  { id: 'alu-16-pro', quotedNames: ['ALUMEX A16 Pro'] },
  { id: 'alu-4500', quotedNames: ['ALUMEX 4500'] },
 ]);
});

test('an explicit model overrides a conflicting product name without falling back to a related sheet', () => {
 assert.deepEqual(ids({ lines: [line('ALUMEX 4500', { systemModel: 'A16 Pro' })] }), ['alu-16-pro']);
 assert.deepEqual(ids({ lines: [line('ALUMEX 4500', { systemModel: '4500 Pro' })] }), []);
 assert.deepEqual(ids({ lines: [line('The Address System', { systemModel: 'A16 Pro' })] }), []);
 for (const model of ['A16 Pro Max', 'constructor', '__proto__']) assert.deepEqual(ids({ lines: [line('Alumex System', { systemModel: model })] }), [], model);
});

test('precise saved aliases normalize whitespace and punctuation while preserving the Pro+ distinction', () => {
 assert.deepEqual(ids({ lines: [line('  ALU–16   Pro  '), line('ALUMEX A16 Pro'), line('ALUMEX A16 Pro+'), line('ALUMEX 4500')] }), ['alu-16-pro', 'alu-4500']);
 for (const name of ['ALUMEX A16', 'ALU 16', 'ALU 16 Pro Plus', 'ALU 4500 Pro', 'Alumex System', 'Alumex Hinged Window', 'Other System', 'Lift & Slide']) {
  assert.deepEqual(ids({ lines: [line(name)] }), [], name);
 }
});

test('only explicit Address and Reynaers model identities select their catalog sheets', () => {
 const quote = { lines: ['The Address AS A15', 'THE ADDRESS AS A18', 'The Address AH 650 – 660 - 688', 'ACW 1500', 'Reynaers ConceptWall 50', 'CP 130', 'Reynaers ES 50'].map(name => line(name)) };
 assert.deepEqual(ids(quote), ['as-15', 'as-18', 'ah-650-660-688', 'acw-1200-1500-2800', 'reynaers-cw-50', 'reynaers-cp-130', 'reynaers-es-50']);
 for (const name of ['The Address System', 'The Address Curtain Wall', 'Reynaers System', 'The Address AS A18 Premium', 'Reynaers CP 155']) assert.deepEqual(ids({ lines: [line(name)] }), [], name);
});

test('glass, add-ons, standalone products and nested extras are selected in quote order and deduplicated', () => {
 const quote = { lines: [
  line('Alumex System', { systemModel: 'A16 Pro', glass: charge('Saint-Gobain Glass'), extras: [charge('Solar Gard Window Film')] }),
  line('ALU 16 Pro', { glass: charge('Saint Gobain Glass'), extras: [charge('Solar Gard Window Film')] }),
 ], additionalItems: [
  { ...charge('Swiss Pearl'), extras: [charge('STAC Accessories')] },
  charge('Swisspearl'), charge('Frontek'), charge('Porcelain'),
 ] };
 assert.deepEqual(selectedCatalogSpecifications(quote), [
  { id: 'alu-16-pro', quotedNames: ['ALUMEX A16 Pro', 'ALU 16 Pro'] },
  { id: 'saint-gobain-glass', quotedNames: ['Saint-Gobain Glass', 'Saint Gobain Glass'] },
  { id: 'solar-gard', quotedNames: ['Solar Gard Window Film'] },
  { id: 'swisspearl', quotedNames: ['Swiss Pearl', 'Swisspearl'] },
  { id: 'stac-accessories', quotedNames: ['STAC Accessories'] },
  { id: 'frontek', quotedNames: ['Frontek'] },
  { id: 'porcelain', quotedNames: ['Porcelain'] },
 ]);
});

test('a generic family never implies an unselected brand, material origin or model', () => {
 const names = ['Curtain Wall', 'Curtain Wall Ex', 'Low-E Glass', 'Glass Film Shading', 'Glass film shades', 'Natural Stone', 'Roller Shutters', 'Roller Shutter - Foam', 'Roller Shutter - Extruded', 'Shutter Box', 'A Swing Door', 'Entry Door', 'Handle', 'Tilt & Turn'];
 assert.deepEqual(ids({ lines: names.map(name => line(name)) }), []);
 assert.deepEqual(ids({ lines: [], additionalItems: [charge('Beck+Heun Roller Shutters'), charge('Portuguese Limestone'), charge('Alumex Skylight'), charge('Alumex Curtain Wall')] }), ['shutters', 'portuguese-stone', 'skylight', 'alu-cw']);
});

test('Saint-Gobain requires a selected glass upgrade or explicit add-on, never standard glazing or a base product', () => {
 assert.deepEqual(ids({ lines: [line('ALU 16 Pro'), line('Saint-Gobain Glass')], additionalItems: [charge('Saint Gobain Glass')] }), ['alu-16-pro']);
 assert.deepEqual(ids({ lines: [line('ALU 16 Pro', { glass: charge('Standard glass') }), line('ALU 4500', { glass: charge('Low-E Glass') })] }), ['alu-16-pro', 'alu-4500']);
 for (const quote of [
  { lines: [line('ALU 16 Pro', { glass: charge('Saint-Gobain Glass') })] },
  { lines: [line('ALU 16 Pro', { extras: [charge('Saint Gobain Glass')] })] },
  { lines: [], additionalItems: [{ ...charge('Frontek'), extras: [charge('Saint-Gobain Glazing')] }] },
  { lines: [], additionalItems: [charge('Saint-Gobain Glass', 1, { projectAddon: true })] },
 ]) assert.ok(ids(quote).includes('saint-gobain-glass'));
 assert.deepEqual(ids({ lines: [line('ALU 16 Pro', { glass: charge('Saint-Gobain Glass', 0) })] }), ['alu-16-pro']);
});

test('repeated Saint-Gobain add-ons share one sheet across openings and project extras', () => {
 const quote = { lines: [
  line('Alumex System', { systemModel: 'A16 Pro', glass: charge('Saint-Gobain Glass') }),
  line('Alumex System', { systemModel: 'A16 Pro', glass: charge('Saint-Gobain Glass', 4) }),
  line('ALU 4500', { extras: [charge('Saint-Gobain Glass')] }),
 ], additionalItems: [{ ...charge('Swisspearl'), extras: [charge('Saint-Gobain Glass')] }, charge('Saint-Gobain Glass', 2, { projectAddon: true })] };
 const before = structuredClone(quote);
 freeze(quote);
 assert.deepEqual(selectedCatalogSpecifications(quote).filter(spec => spec.id === 'saint-gobain-glass'), [{ id: 'saint-gobain-glass', quotedNames: ['Saint-Gobain Glass'] }]);
 assert.deepEqual(quote, before);
});

test('security doors and external gates require an explicit aluminum material or Alumex identity', () => {
 for (const name of ['Security Entry Door', 'Security Entry Doors', 'Entrance Security Door', 'External Gate', 'External Gates', 'Garage Gate', 'Garage Gates', 'Steel Security Entry Door', 'Timber Garage Gates']) {
  assert.deepEqual(ids({ lines: [], additionalItems: [charge(name)] }), [], name);
 }
 for (const name of ['Aluminum Security Entry Door', 'Aluminium Security Entry Doors', 'Alumex Entrance Security Door']) {
  assert.deepEqual(ids({ lines: [], additionalItems: [charge(name)] }), ['entry-doors'], name);
 }
 for (const name of ['Aluminum External Gate', 'Aluminium Garage Gates', 'Alumex External Gates']) {
  assert.deepEqual(ids({ lines: [], additionalItems: [charge(name)] }), ['external-gates'], name);
 }
});

test('pushouts, arches and curves cannot select a parent system sheet even when carrying a model', () => {
 const names = ['Curtain Wall Pushout', 'Alumex Push Out', 'Alumex Push-out', 'Curtain Wall Arch', 'Alumex Arches', 'Alumex Curved System', 'Alumex Curves', 'Alumex Arc', 'Alumex تقويس'];
 for (const name of names) {
  assert.deepEqual(ids({ lines: [line(name, { systemModel: 'A16 Pro' })], additionalItems: [charge(name)] }), [], name);
 }
});

test('only finite positive selected quantities attach sheets, including free selected products', () => {
 const quote = { lines: [line('ALU 16 Pro', { system: charge('ALU 16 Pro', 0) }), line('ALUMEX 4500', { glass: charge('Saint Gobain Glass', -1), extras: [charge('Swiss Pearl', Infinity)] })],
  additionalItems: [charge('Porcelain', NaN), charge('Frontek', -1), charge('Solar Gard Film', 0), charge('Swisspearl', 2, { rate: 0, total: 0 })] };
 assert.deepEqual(ids(quote), ['alu-4500', 'swisspearl']);
});

test('frozen snapshots stay unchanged and returned quoted-name lists are independent', () => {
 const quote = { lines: [line('Alumex System', { systemModel: '4500', glass: charge('Saint-Gobain Glass') })], additionalItems: [{ ...charge('Frontek'), extras: [charge('DOMUS Accessories')] }] };
 const before = structuredClone(quote);
 freeze(quote);
 const result = selectedCatalogSpecifications(quote);
 assert.deepEqual(quote, before);
 result[0].quotedNames.push('Changed result only');
 assert.deepEqual(selectedCatalogSpecifications(quote)[0], { id: 'alu-4500', quotedNames: ['ALUMEX 4500'] });
 assert.deepEqual(quote, before);
});

test('empty quotations produce no appendix pages', () => {
 assert.deepEqual(selectedCatalogSpecifications({ lines: [] }), []);
 assert.deepEqual(selectedCatalogSpecifications({ lines: [], additionalItems: [] }), []);
});

test('every selectable catalog identity has a source reference and deployed local images', () => {
 const catalog = JSON.parse(readFileSync(new URL('../src/data/catalogSpecifications.json', import.meta.url), 'utf8'));
 const names = ['ALU 16 Pro', 'ALU 4500', 'ALU CW', 'AS 15', 'AS 18', 'AH 650', 'ACW 1200',
  'Reynaers CW 50', 'Reynaers CP 130', 'Reynaers ES 50', 'Skylight', 'Beck+Heun Shutters',
  'Swisspearl', 'Frontek', 'Portuguese Limestone', 'Porcelain', 'Saint-Gobain Glass', 'Solar Gard Film',
  'Alumex Security Entry Doors', 'Alumex External Gates', 'STAC Accessories', 'DOMUS Accessories', 'LAVAAL Accessories', 'Turkish Curtain Wall'];
 const selected = selectedCatalogSpecifications({ lines: [], additionalItems: names.map(name => charge(name, 1, { projectAddon: true })) });
 assert.equal(selected.length, names.length, 'Each exact supported identity must remain reachable');
 assert.equal(new Set(catalog.map(spec => spec.id)).size, catalog.length, 'Catalog IDs must be unique');
 assert.deepEqual(selected.map(spec => spec.id).sort(), catalog.map(spec => spec.id).sort(), 'Every resolver identity must correspond to exactly one source catalog entry');
 assert.deepEqual([...catalogSpecificationIds].sort(), catalog.map(spec => spec.id).sort());
 for (const spec of catalog) {
  const sourcePage = Number.isInteger(spec.sourcePage) && spec.sourcePage > 0;
  const customSource = !!spec.sourceLabel && ['en', 'ar'].every(locale => typeof spec.sourceLabel[locale] === 'string' && spec.sourceLabel[locale].trim());
  assert.ok(sourcePage || customSource, `${spec.id}: positive source page or bilingual custom source required`);
  if (spec.sourcePage !== undefined) assert.ok(sourcePage, `${spec.id}: supplied source page must be positive`);
  if (spec.sourceLabel !== undefined) assert.ok(customSource, `${spec.id}: custom source must be bilingual`);
  assert.ok(spec.images.length > 0, `${spec.id}: source imagery required`);
  for (const image of spec.images) {
   assert.match(image.file, /^[a-z0-9-]+\.webp$/, `${spec.id}: image must be an explicit local asset`);
   assert.ok(existsSync(new URL(`../public/catalog/specifications/${image.file}`, import.meta.url)), `${spec.id}: missing deployed image ${image.file}`);
   assert.ok(image.width > 0 && image.height > 0, `${spec.id}: positive image dimensions required`);
  }
 }
});

test('an employee can attach an actual catalog sheet to a selected generic system without changing its identity', () => {
 const quote = { lines: [line('Curtain Wall'), line('Curtain Wall', { opening: { ...line('Curtain Wall').opening, id: 'repeated-curtain' } })] };
 const [product] = catalogSpecificationProducts(quote);
 assert.equal(catalogSpecificationProducts(quote).length, 1);
 assert.equal(product.name, 'Curtain Wall');
 assert.equal(product.specificationId, undefined, 'Generic names never infer a catalog model');
 const choices = [{ productKey: product.productKey, specificationId: 'alu-cw' }];
 assert.deepEqual(normalizeCatalogSpecificationSelections(quote, choices, { requireComplete: true }), choices);
 assert.deepEqual(selectedCatalogSpecifications({ ...quote, catalogSpecificationSelections: choices }), [{ id: 'alu-cw', quotedNames: ['Curtain Wall'] }]);
 assert.deepEqual(ids(quote), [], 'The explicit selection never rewrites or upgrades the base quote');
});

test('product keys distinguish operating families and remain stable across price, size and opening-ID changes', () => {
 const sliding = line('Alumex System');
 const hinged = { ...structuredClone(sliding), opening: { ...sliding.opening, id: 'hinged', opening_direction: 'Hinged' } };
 const door = { ...structuredClone(hinged), opening: { ...hinged.opening, id: 'door', opening_type: 'Door' } };
 const quote = { lines: [sliding, hinged, door, { ...structuredClone(sliding), opening: { ...sliding.opening, id: 'second-sliding' } }] };
 const products = catalogSpecificationProducts(quote);
 assert.equal(products.length, 3);
 assert.equal(new Set(products.map(product => product.productKey)).size, 3);
 assert.deepEqual(products.map(product => [product.openingType, product.openingDirection]), [['Window', 'Sliding'], ['Window', 'Hinged'], ['Door', 'Hinged']]);
 const resized = structuredClone(quote);
 resized.lines.forEach((row, index) => {
  row.opening = { ...row.opening, id: `split-${index}`, width: 375, height: 425, quantity: 4 };
  row.system = { ...row.system, rate: 1, quantity: 50, total: 50 };
 });
 assert.deepEqual(catalogSpecificationProducts(resized).map(product => product.productKey), products.map(product => product.productKey));
});

test('catalog candidates include only selected primary systems and non-service standalone products', () => {
 const quote = { lines: [line('Alumex System', { extras: [charge('Other accessory')] }), line('ALU 4500'), line('Curtain Wall Arch')],
  additionalItems: [charge('Natural Stone'), charge('Curtain Wall Pushout'), charge('Curve'), charge('Other add-on', 1, { projectAddon: true }), charge('Not selected', 0)] };
 const products = catalogSpecificationProducts(quote);
 assert.deepEqual(products.map(product => [product.name, product.specificationId]), [['Alumex System', undefined], ['ALU 4500', 'alu-4500'], ['Natural Stone', undefined]]);
 assert.equal(products[0].systemModel, undefined);
 assert.equal(products[2].openingType, undefined);
 assert.equal(products[2].openingDirection, undefined);
});

test('manual catalog choices are bound to selected products and catalog pages deduplicate across roles', () => {
 const quote = { lines: [line('Curtain Wall', { glass: charge('Saint-Gobain Glass') })], additionalItems: [charge('Curtain Wall')] };
 const choices = catalogSpecificationProducts(quote).map(product => ({ productKey: product.productKey, specificationId: 'alu-cw' }));
 assert.equal(choices.length, 2, 'Opening systems and standalone products have distinct selection keys');
 assert.deepEqual(selectedCatalogSpecifications({ ...quote, catalogSpecificationSelections: choices }), [
  { id: 'alu-cw', quotedNames: ['Curtain Wall'] },
  { id: 'saint-gobain-glass', quotedNames: ['Saint-Gobain Glass'] },
 ]);
 const extra = { ...choices[0], productKey: 'unselected-product' };
 assert.throws(() => normalizeCatalogSpecificationSelections(quote, [...choices, extra]), /selected product or system/);
 assert.deepEqual(ids({ ...quote, lines: [], additionalItems: [], catalogSpecificationSelections: choices }), []);
});

test('explicitly recording that no matching catalog sheet exists remains unresolved and produces no fabricated page', () => {
 const quote = { lines: [line('Custom facade system')] };
 const [product] = catalogSpecificationProducts(quote);
 const choices = [{ productKey: product.productKey, specificationId: null }];
 assert.deepEqual(normalizeCatalogSpecificationSelections(quote, choices, { requireComplete: true }), choices);
 assert.deepEqual(ids({ ...quote, catalogSpecificationSelections: choices }), []);
 assert.throws(() => normalizeCatalogSpecificationSelections(quote, [], { requireComplete: true }), /every selected product or system/);
});

test('automatic exact-model selections cannot be replaced by manual choices', () => {
 const quote = { lines: [line('Alumex System', { systemModel: 'A16 Pro' })] };
 const [product] = catalogSpecificationProducts(quote);
 assert.equal(product.specificationId, 'alu-16-pro');
 const choices = [{ productKey: product.productKey, specificationId: 'alu-4500' }];
 assert.throws(() => normalizeCatalogSpecificationSelections(quote, choices), /already determines/);
 assert.deepEqual(normalizeCatalogSpecificationSelections(quote, choices, { prune: true, requireComplete: true }), []);
 assert.deepEqual(ids({ ...quote, catalogSpecificationSelections: choices }), ['alu-16-pro']);
});

test('removed products and changed model choices prune their old mapping without guessing a replacement', () => {
 const quote = { lines: [line('Alumex System')] };
 const [product] = catalogSpecificationProducts(quote);
 const choices = [{ productKey: product.productKey, specificationId: 'alu-16-pro' }];
 const changed = { lines: [line('Alumex System', { systemModel: 'A16 Pro+' })] };
 assert.notEqual(catalogSpecificationProducts(changed)[0].productKey, product.productKey);
 assert.deepEqual(normalizeCatalogSpecificationSelections(changed, choices, { prune: true }), []);
 assert.deepEqual(ids({ ...changed, catalogSpecificationSelections: choices }), []);
 assert.throws(() => normalizeCatalogSpecificationSelections(changed, choices, { prune: true, requireComplete: true }), /every selected product or system/);
 assert.deepEqual(normalizeCatalogSpecificationSelections({ lines: [] }, choices, { prune: true, requireComplete: true }), []);
 const nowAutomatic = { lines: [line('Alumex System', { systemModel: 'A16 Pro' })] };
 assert.deepEqual(normalizeCatalogSpecificationSelections(nowAutomatic, choices, { prune: true, requireComplete: true }), []);
 assert.deepEqual(ids({ ...nowAutomatic, catalogSpecificationSelections: choices }), ['alu-16-pro']);
});

test('normalization rejects malformed, duplicate and unsupported selections even while pruning', () => {
 const quote = { lines: [line('Curtain Wall')] };
 const [product] = catalogSpecificationProducts(quote);
 const valid = { productKey: product.productKey, specificationId: 'alu-cw' };
 for (const input of [null, {}, '', [null], [[]], [{}], [{ productKey: product.productKey }], [{ ...valid, extra: true }], [{ ...valid, specificationId: 42 }], [{ ...valid, productKey: '' }]]) {
  assert.throws(() => normalizeCatalogSpecificationSelections(quote, input), /Invalid catalog specification/);
 }
 for (const specificationId of ['not-a-catalog-sheet', 'constructor', '__proto__', '']) {
  assert.throws(() => normalizeCatalogSpecificationSelections(quote, [{ ...valid, specificationId }], { prune: true }), /supported catalog specification/);
 }
 assert.throws(() => normalizeCatalogSpecificationSelections(quote, [valid, valid], { prune: true }), /one catalog specification/);
 assert.throws(() => normalizeCatalogSpecificationSelections({ lines: [] }, [{ ...valid, specificationId: 'unknown' }], { prune: true }), /supported catalog specification/);
 assert.deepEqual(normalizeCatalogSpecificationSelections(quote, undefined), []);
});

test('saved document rendering ignores invalid and ambiguous metadata while retaining independent valid choices', () => {
 const quote = { lines: [line('Curtain Wall'), line('Natural Stone')] };
 const [curtain, stone] = catalogSpecificationProducts(quote);
 const valid = { productKey: curtain.productKey, specificationId: 'alu-cw' };
 assert.deepEqual(ids({ ...quote, catalogSpecificationSelections: 'bad metadata' }), []);
 assert.deepEqual(ids({ ...quote, catalogSpecificationSelections: [null, valid, { productKey: stone.productKey, specificationId: 'missing' }, { productKey: 'stale', specificationId: 'frontek' }] }), ['alu-cw']);
 assert.deepEqual(ids({ ...quote, catalogSpecificationSelections: [valid, { ...valid, specificationId: 'frontek' }] }), []);
 assert.deepEqual(ids({ ...quote, catalogSpecificationSelections: [{ ...valid, extra: true }] }), []);
});

test('normalizing and rendering choices do not mutate frozen quotations or metadata', () => {
 const quote = { lines: [line('Curtain Wall')] };
 const [product] = catalogSpecificationProducts(quote);
 quote.catalogSpecificationSelections = [{ productKey: product.productKey, specificationId: 'alu-cw' }];
 const before = structuredClone(quote);
 freeze(quote);
 const normalized = normalizeCatalogSpecificationSelections(quote, quote.catalogSpecificationSelections, { requireComplete: true });
 normalized[0].specificationId = 'frontek';
 const pages = selectedCatalogSpecifications(quote);
 pages[0].quotedNames.push('Changed result only');
 assert.deepEqual(quote, before);
 assert.deepEqual(selectedCatalogSpecifications(quote), [{ id: 'alu-cw', quotedNames: ['Curtain Wall'] }]);
});

test('a named model missing from the catalog cannot borrow another model specification or image', () => {
 for (const model of ['A16', 'A16 Pro+', '4500 Pro']) {
  const quote = { lines: [line('Alumex System', { systemModel: model })] };
  const [product] = catalogSpecificationProducts(quote);
  const choice = { productKey: product.productKey, specificationId: model === '4500 Pro' ? 'alu-4500' : 'alu-16-pro' };
  assert.throws(() => normalizeCatalogSpecificationSelections(quote, [choice]), /Do not substitute another model/);
  assert.deepEqual(ids({ ...quote, catalogSpecificationSelections: [choice] }), []);
  assert.deepEqual(normalizeCatalogSpecificationSelections(quote, [{ ...choice, specificationId: null }], { requireComplete: true }), [{ ...choice, specificationId: null }]);
 }
});

test('louver specifications are omitted without requiring a sheet selection or changing the quotation', () => {
 const quote = { lines: [line('Louver'), line('Alumex System', { systemModel: '4500', opening: { opening_type: 'Louver', opening_direction: 'Hinged' } })], additionalItems: [charge('Louver')] };
 const before = structuredClone(quote);
 assert.deepEqual(catalogSpecificationProducts(quote), []);
 assert.deepEqual(normalizeCatalogSpecificationSelections(quote, [], { requireComplete: true }), []);
 assert.deepEqual(ids(quote), []);
 assert.deepEqual(quote, before);
});
