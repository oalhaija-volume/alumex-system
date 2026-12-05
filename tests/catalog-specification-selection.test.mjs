import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const exports = {};
const source = ts.transpileModule(readFileSync(new URL('../src/lib/quotations/catalogSpecificationSelection.ts', import.meta.url), 'utf8'), {
 compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
new Function('require', 'exports', source)(name => { throw new Error(`Unexpected runtime dependency: ${name}`); }, exports);
const { selectedCatalogSpecifications } = exports;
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

test('every selectable catalog identity has a source page and deployed local images', () => {
 const catalog = JSON.parse(readFileSync(new URL('../src/data/catalogSpecifications.json', import.meta.url), 'utf8'));
 const names = ['ALU 16 Pro', 'ALU 4500', 'ALU CW', 'AS 15', 'AS 18', 'AH 650', 'ACW 1200',
  'Reynaers CW 50', 'Reynaers CP 130', 'Reynaers ES 50', 'Skylight', 'Beck+Heun Shutters',
  'Swisspearl', 'Frontek', 'Portuguese Limestone', 'Porcelain', 'Saint-Gobain Glass', 'Solar Gard Film',
  'Alumex Security Entry Doors', 'Alumex External Gates', 'STAC Accessories', 'DOMUS Accessories', 'LAVAAL Accessories'];
 const selected = selectedCatalogSpecifications({ lines: [], additionalItems: names.map(name => charge(name, 1, { projectAddon: true })) });
 assert.equal(selected.length, names.length, 'Each exact supported identity must remain reachable');
 assert.equal(new Set(catalog.map(spec => spec.id)).size, catalog.length, 'Catalog IDs must be unique');
 assert.deepEqual(selected.map(spec => spec.id).sort(), catalog.map(spec => spec.id).sort(), 'Every resolver identity must correspond to exactly one source catalog entry');
 for (const spec of catalog) {
  assert.ok(Number.isInteger(spec.sourcePage) && spec.sourcePage > 0, `${spec.id}: positive source page required`);
  assert.ok(spec.images.length > 0, `${spec.id}: source imagery required`);
  for (const image of spec.images) {
   assert.match(image.file, /^[a-z0-9-]+\.webp$/, `${spec.id}: image must be an explicit local asset`);
   assert.ok(existsSync(new URL(`../public/catalog/specifications/${image.file}`, import.meta.url)), `${spec.id}: missing deployed image ${image.file}`);
   assert.ok(image.width > 0 && image.height > 0, `${spec.id}: positive image dimensions required`);
  }
 }
});
