import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

function load(relative) {
 const exports = {};
 const source = ts.transpileModule(readFileSync(new URL(relative, import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
 }).outputText;
 new Function('require', 'exports', source)(name => {
  if (name === './catalogSpecificationSelection') return load('../src/lib/quotations/catalogSpecificationSelection.ts');
  throw new Error(`Unexpected runtime dependency: ${name}`);
 }, exports);
 return exports;
}
const { savedQuotationSpecifications } = load('../src/lib/quotations/savedSpecificationSelection.ts');
const charge = (name, patch = {}) => ({ id: name, name, unit: 'sqm', quantity: 1, rate: 280000, total: 280000, ...patch });
const line = (name, patch = {}) => ({
 opening: { id: name, floor: 'GF', room: 'Office', width: 100, height: 100, quantity: 1, opening_type: 'Window', opening_direction: 'Sliding' },
 system: charge(name), glass: null, extras: [], area: 1, total: 280000, ...patch,
});
function freeze(value) {
 if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
 return value;
}

test('generic curtain walls receive one page of their saved glass and accessories without inferred catalog claims', () => {
 const base = line('Curtain Wall', {
  opening: { opening_type: 'Curtain Wall', opening_direction: null },
  curtainWallGlassType: 'double', glass: charge('Low-E Glass'), extras: [charge('Curtain Wall Pushout')],
 });
 const second = { ...base, glass: charge('Tempered Glass'), extras: [charge('Curtain Wall Pushout'), charge('Curtain Wall Arch')] };
 assert.deepEqual(savedQuotationSpecifications({ lines: [base, second] }), [{
  id: JSON.stringify(['Curtain Wall', 'Curtain Wall', null]), name: 'Curtain Wall',
  openingTypes: ['Curtain Wall'], openingDirections: [], glass: ['Low-E Glass', 'Tempered Glass'], glazingTypes: ['double'],
  extras: ['Curtain Wall Pushout', 'Curtain Wall Arch'],
 }]);
});

test('legacy sliding, hinged and louver systems each retain their selected identity while known skylights use catalog pages', () => {
 const quote = { lines: [
  line('Alumex System'), line('Alumex System'),
  line('Alumex Hinged Window', { opening: { opening_type: 'Window', opening_direction: 'Hinged' } }),
  line('Alumex Hinged Door', { opening: { opening_type: 'Door', opening_direction: 'Hinged' } }),
  line('Louver', { opening: { opening_type: 'Louver', opening_direction: 'Hinged' } }),
  line('Skylight', { opening: { opening_type: 'Skylight', opening_direction: null } }),
 ] };
 const result = savedQuotationSpecifications(quote);
 assert.deepEqual(result.map(specification => specification.name), ['Alumex System', 'Alumex Hinged Window', 'Alumex Hinged Door', 'Louver']);
 assert.deepEqual(result.map(specification => specification.openingTypes), [['Window'], ['Window'], ['Door'], ['Louver']]);
 assert.ok(result.every(specification => specification.model === undefined));
});

test('exact catalog systems are not duplicated and unsupported saved models are described without substituting related models', () => {
 const quote = { lines: [
  line('Alumex System', { systemModel: 'A16 Pro' }),
  line('Alumex Hinged Window', { systemModel: '4500' }),
  line('Alumex System', { systemModel: 'A16 Pro+' }),
  line('Alumex Hinged Door', { systemModel: '4500 Pro' }),
  line('Alumex System', { systemModel: 'A16' }),
 ] };
 const result = savedQuotationSpecifications(quote);
 assert.deepEqual(result.map(specification => specification.model), ['A16 Pro+', '4500 Pro', 'A16']);
 assert.equal(new Set(result.map(specification => specification.id)).size, 3);
 assert.ok(result.every(specification => !('sourcePage' in specification) && !('technicalDescription' in specification)));
});

test('unmatched standalone products retain saved details and catalog-matched extras do not hide their base product', () => {
 const quote = { lines: [line('Custom System', { glass: charge('Saint-Gobain Glass'), extras: [charge('Solar Gard Film')] })], additionalItems: [
  charge('Custom Facade', { curtainWallGlassType: 'single', extras: [charge('STAC Accessories')] }),
  charge('Swisspearl'),
 ] };
 assert.deepEqual(savedQuotationSpecifications(quote).map(({ name, openingTypes, glass, glazingTypes, extras }) => ({ name, openingTypes, glass, glazingTypes, extras })), [
  { name: 'Custom System', openingTypes: ['Window'], glass: ['Saint-Gobain Glass'], glazingTypes: [], extras: ['Solar Gard Film'] },
  { name: 'Custom Facade', openingTypes: [], glass: [], glazingTypes: ['single'], extras: ['STAC Accessories'] },
 ]);
});

test('removing or replacing selected products removes their appendix pages and does not pull in catalog-only products', () => {
 const quote = { lines: [line('Custom System')], additionalItems: [charge('Custom Facade')] };
 assert.deepEqual(savedQuotationSpecifications(quote).map(specification => specification.name), ['Custom System', 'Custom Facade']);
 assert.deepEqual(savedQuotationSpecifications({ ...quote, lines: [] }).map(specification => specification.name), ['Custom Facade']);
 assert.deepEqual(savedQuotationSpecifications({ lines: [line('ALU 16 Pro')], additionalItems: [] }), []);
 assert.deepEqual(savedQuotationSpecifications({ lines: [], additionalItems: [] }), []);
});

test('arch, pushout and curve service charges or project add-ons never become standalone specification pages', () => {
 const services = ['Curtain Wall Pushout', 'Alumex Push Out', 'Alumex Push-out', 'Curtain Wall Arch', 'Alumex Arches', 'Alumex Arc', 'Alumex Curved System', 'Curve', 'تقويس'];
 assert.deepEqual(savedQuotationSpecifications({ lines: services.map(name => line(name, { systemModel: 'A16 Pro' })), additionalItems: [
  ...services.map(name => charge(name)), charge('Sub Frame', { projectAddon: true }), charge('Unknown Glass Add-on', { projectAddon: true }),
 ] }), []);
});

test('only finite positive product, glass and accessory quantities contribute saved details, including free selections', () => {
 const quote = { lines: [
  ...[0, -1, NaN, Infinity].map(quantity => line('Ignored System', { system: charge('Ignored System', { quantity }) })),
  line('Selected System', { system: charge('Selected System', { rate: 0, total: 0 }), glass: charge('Ignored Glass', { quantity: 0 }), extras: [
   charge('Ignored Extra', { quantity: Infinity }), charge('Included Extra', { rate: 0, total: 0 }),
  ] }),
 ], additionalItems: [charge('Ignored Facade', { quantity: 0 })] };
 const result = savedQuotationSpecifications(quote);
 assert.equal(result.length, 1);
 assert.equal(result[0].name, 'Selected System');
 assert.deepEqual(result[0].glass, []);
 assert.deepEqual(result[0].extras, ['Included Extra']);
});

test('tuple identities do not merge different source IDs, names or models', () => {
 const quote = { lines: [
  line('Custom System', { system: charge('Custom System', { id: 'first' }) }),
  line('Custom System', { system: charge('Custom System', { id: 'second' }) }),
  line('Custom System', { system: charge('Other System', { id: 'first' }) }),
  line('Custom System', { system: charge('Custom System', { id: 'first' }), systemModel: 'A16 Pro+' }),
 ] };
 const result = savedQuotationSpecifications(quote);
 assert.equal(result.length, 4);
 assert.equal(new Set(result.map(specification => specification.id)).size, 4);
});

test('frozen quote snapshots stay unchanged and detail arrays returned by separate calls are independent', () => {
 const quote = { lines: [line('Custom System', {
  opening: { opening_type: 'Window', opening_direction: 'Sliding' },
  glass: charge('  Recorded Glass  '), extras: [charge('Recorded Extra'), charge('Recorded Extra')],
 })] };
 const before = structuredClone(quote);
 freeze(quote);
 const result = savedQuotationSpecifications(quote);
 assert.deepEqual(result[0].glass, ['Recorded Glass']);
 assert.deepEqual(result[0].extras, ['Recorded Extra']);
 result[0].extras.push('Changed result only');
 assert.deepEqual(savedQuotationSpecifications(quote)[0].extras, ['Recorded Extra']);
 assert.deepEqual(quote, before);
});
