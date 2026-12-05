import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const modules = new Map();
function load(path) {
 const url = path instanceof URL ? path : new URL(`../src/${path}.ts`, import.meta.url);
 if (modules.has(url.href)) return modules.get(url.href);
 const exports = {}; modules.set(url.href, exports);
 const source = ts.transpileModule(readFileSync(url, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
 new Function('require', 'exports', source)(name => load(name.startsWith('@/') ? new URL(`../src/${name.slice(2)}.ts`, import.meta.url) : new URL(`${name}.ts`, url)), exports);
 return exports;
}
const { priceQuotation, repriceQuotation, quotationAdditionalChoices, quotationChargeTotal, quotationChargeRate, CURTAIN_WALL_ARCH_ID } = load('lib/workflow/pricing');
const catalog = [
 ['system', 'Another Brand System', 'aluminum_system', 'sqm', 240000],
 ['alumex', 'Alumex System', 'aluminum_system', 'sqm', 280000],
 ['louver', 'Louver', 'opening_product', 'sqm', 100000],
 ['glass', 'Saint-Gobain Glass', 'glass_option', 'sqm', 40000],
 ['bars', 'Georgian bars', 'addon', 'meter', 5000],
 ['handle', 'Handle', 'addon', 'item', 10000],
 ['shutter', 'Roller Shutter - Foam', 'addon', 'sqm', 30000],
 ['door', 'A Swing Door', 'standalone_product', 'item', 200000],
 ['frontek', 'Frontek', 'facade_service', 'sqm', 150000],
 ['curtain', 'Curtain Wall', 'facade_service', 'sqm', 250000],
 ['film', 'Glass film shades', 'addon', 'sqm', 10000],
 ['pushout', 'Curtain Wall Pushout', 'standalone_product', 'item', 25000],
].map(([id, name, category, unit, unit_price]) => ({ id, name, category, unit, unit_price, is_active: true }));
const opening = { id: 'opening', floor: 'GF', room: 'Office', width: 50, height: 50, quantity: 3, opening_type: 'Window', opening_direction: 'Sliding' };
const choose = (systemId = 'system', patch = {}) => ({ openingId: opening.id, systemId, extras: [], ...patch });
const chargeBy = (snapshot, id) => [...snapshot.lines.flatMap(line => [line.system, ...(line.glass ? [line.glass] : []), ...line.extras]), ...snapshot.additionalItems.flatMap(item => [item, ...(item.extras ?? [])])].find(charge => charge.id === id);

test('any system brand, glass and add-on can use a 1 IQD unit rate without changing quantities or catalog prices', () => {
 const before = structuredClone({ opening, catalog });
 const quote = priceQuotation([opening], [choose('system', { systemRate: 1, glassId: 'glass', glassRate: 2, extras: [{ id: 'bars', quantity: 0.01, unitRate: 1 }, { id: 'handle', quantity: 2, unitRate: 3 }, { id: 'shutter', quantity: 99, unitRate: 1, motorPrice: 1 }] })], catalog, 'indoor');
 assert.deepEqual(quote.lines[0].system, { id: 'system', name: 'Another Brand System', unit: 'sqm', quantity: 3, rate: 1, total: 3, rateSource: 'quotation' });
 assert.equal(quote.lines[0].glass.rate, 2);
 assert.equal(quote.lines[0].glass.total, 6);
 assert.equal(chargeBy(quote, 'bars').quantity, 0.03);
 assert.equal(chargeBy(quote, 'bars').total, 1, 'A positive sub-IQD charge rounds to the smallest whole IQD amount');
 assert.equal(chargeBy(quote, 'handle').total, 18);
 assert.equal(chargeBy(quote, 'shutter').quantity, 0.75);
 assert.equal(chargeBy(quote, 'shutter').total, 1);
 assert.equal(chargeBy(quote, 'roller-shutter-motor:shutter').total, 3);
 assert.deepEqual({ opening, catalog }, before);
});

test('standalone doors, facade materials, nested facade extras and project arches accept independent unit prices', () => {
 const quote = priceQuotation([], [], catalog, 'indoor', [
  { id: 'door', quantity: 2, unitRate: 1 },
  { id: 'frontek', areaInput: 'total', quantity: 0.1, unitRate: 1 },
  { id: 'curtain', quantity: 1, unitRate: 2, measurements: [{ label: 'North', width: 0.1, height: 0.1, quantity: 1 }], extras: [{ id: 'film', quantity: 1, unitRate: 1 }], hasCurtainWallArch: true, curtainWallArchRate: 3 },
  { id: CURTAIN_WALL_ARCH_ID, quantity: 2, unitRate: 1 },
 ]);
 assert.equal(chargeBy(quote, 'door').total, 2);
 assert.equal(chargeBy(quote, 'frontek').total, 1);
 assert.equal(chargeBy(quote, 'curtain').total, 1);
 assert.equal(chargeBy(quote, 'film').total, 1);
 assert.equal(quote.additionalItems[2].extras.find(charge => charge.id === CURTAIN_WALL_ARCH_ID).rate, 3);
 assert.equal(quote.additionalItems[3].rate, 1);
 assert.equal(quote.total, 10);
});

test('subframe and opening arch rates are editable while their length and repetition basis stay server-derived', () => {
 const windowQuote = priceQuotation([opening], [choose('alumex', { systemModel: 'A16 Pro', systemRate: 1, hasSubframe: true, subframeRate: 2 })], catalog, 'indoor');
 const frame = chargeBy(windowQuote, `opening-subframe:${opening.id}`);
 assert.equal(frame.quantity, 6);
 assert.equal(frame.rate, 2);
 assert.equal(frame.total, 12);
 const wall = { ...opening, opening_type: 'Curtain Wall', opening_direction: null };
 const wallQuote = priceQuotation([wall], [choose('curtain', { systemRate: 1, hasCurtainWallArch: true, curtainWallArchRate: 1 })], catalog, 'indoor');
 assert.equal(chargeBy(wallQuote, CURTAIN_WALL_ARCH_ID).quantity, 3);
 assert.equal(chargeBy(wallQuote, CURTAIN_WALL_ARCH_ID).total, 3);
 assert.equal(repriceQuotation(windowQuote, catalog, 'refresh').lines[0].extras[0].rate, 2);
 assert.equal(repriceQuotation(wallQuote, catalog, 'refresh').lines[0].extras[0].rate, 1);
});

test('manual prices are retained through refresh and additional-item edit reconstruction, even when catalog defaults are missing', () => {
 const quote = priceQuotation([opening], [choose('system', { systemRate: 1, glassId: 'glass', glassRate: 2, extras: [{ id: 'handle', quantity: 1, unitRate: 3 }] })], catalog, 'indoor', [{ id: 'door', quantity: 1, unitRate: 4 }, { id: 'curtain', quantity: 1, unitRate: 5, measurements: [{ label: 'Front', width: 1, height: 1, quantity: 1 }], extras: [{ id: 'film', quantity: 1, unitRate: 6 }] }]);
 const before = structuredClone(quote);
 const missingPrices = catalog.map(item => ({ ...item, unit_price: 0 }));
 const refresh = repriceQuotation(quote, missingPrices, 'another-author');
 assert.equal(refresh.total, quote.total);
 assert.equal(chargeBy(refresh, 'glass').rate, 2);
 assert.equal(chargeBy(refresh, 'handle').rate, 3);
 assert.equal(chargeBy(refresh, 'film').rate, 6);
 const choices = quotationAdditionalChoices(quote);
 assert.equal(choices[0].unitRate, 4);
 assert.equal(choices[1].unitRate, 5);
 assert.equal(choices[1].extras[0].unitRate, 6);
 assert.deepEqual(quote, before);
});

test('whole positive IQD, safe amounts, active selections and product compatibility remain required', () => {
 for (const unitRate of [0, -1, 0.1, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, '1', null]) {
  assert.throws(() => priceQuotation([opening], [choose('system', { systemRate: unitRate })], catalog, 'indoor'));
  assert.throws(() => priceQuotation([opening], [choose('system', { glassId: 'glass', glassRate: unitRate })], catalog, 'indoor'));
  assert.throws(() => priceQuotation([opening], [choose('system', { extras: [{ id: 'handle', quantity: 1, unitRate }] })], catalog, 'indoor'));
  assert.throws(() => priceQuotation([], [], catalog, 'indoor', [{ id: 'door', quantity: 1, unitRate }]));
 }
 assert.throws(() => priceQuotation([opening], [choose('system', { glassRate: 1 })], catalog, 'indoor'), /Choose a glass option/);
 assert.throws(() => priceQuotation([opening], [choose('system', { subframeRate: 1 })], catalog, 'indoor'), /Select a subframe/);
 assert.throws(() => priceQuotation([opening], [choose('system', { curtainWallArchRate: 1 })], catalog, 'indoor'), /Select a curtain wall arch/);
 assert.throws(() => priceQuotation([opening], [choose('system', { systemRate: 1 })], catalog.map(item => item.id === 'system' ? { ...item, is_active: false } : item), 'indoor'));
 assert.throws(() => quotationChargeRate({ id: 'x', name: 'x', unit: 'item', quantity: 2, rate: 1, total: 2 }, Number.MAX_SAFE_INTEGER), /supported limit/);
 assert.equal(quotationChargeTotal(0.0001, 1), 1);
 assert.equal(quotationChargeTotal(3, 1), 3);
});

test('editing and refresh preserve different explicit arch and pushout prices at every saved placement', () => {
 const wall = { ...opening, opening_type: 'Curtain Wall', opening_direction: null, width: 100, height: 100, quantity: 2 };
 const choice = choose('curtain', { systemRate: 1, hasCurtainWallArch: true, curtainWallArchRate: 2, extras: [{ id: 'pushout', quantity: 3, unitRate: 3 }] });
 const additional = [
  { id: 'curtain', quantity: 1, unitRate: 4, measurements: [{ label: 'Front', width: 1, height: 2, quantity: 1 }], hasCurtainWallArch: true, curtainWallArchRate: 5, extras: [{ id: 'pushout', quantity: 4, unitRate: 6 }] },
  { id: CURTAIN_WALL_ARCH_ID, quantity: 3, unitRate: 7 },
  { id: 'pushout', quantity: 5, unitRate: 8 },
 ];
 const saved = priceQuotation([wall], [choice], catalog, 'indoor', additional);
 const before = structuredClone(saved);
 const reconstructed = quotationAdditionalChoices(saved);
 assert.equal(reconstructed[0].hasCurtainWallArch, true);
 assert.equal(reconstructed[0].curtainWallArchRate, 5);
 assert.equal(reconstructed[0].extras[0].unitRate, 6);
 assert.equal(reconstructed[1].quantity, 3);
 assert.equal(reconstructed[1].unitRate, 7);
 assert.equal(reconstructed[2].quantity, 5);
 assert.equal(reconstructed[2].unitRate, 8);
 const edited = priceQuotation([wall], [choice], catalog, 'indoor', reconstructed);
 assert.deepEqual(edited.lines, saved.lines);
 assert.deepEqual(edited.additionalItems, saved.additionalItems);
 assert.equal(edited.total, saved.total);
 const refreshed = repriceQuotation(saved, catalog.map(item => ({ ...item, unit_price: item.unit_price * 2 })), 'refresh');
 assert.deepEqual(refreshed.lines, saved.lines);
 assert.deepEqual(refreshed.additionalItems, saved.additionalItems);
 assert.deepEqual(saved, before);
 for (const opening_type of ['Window', 'Door']) assert.throws(() => priceQuotation([{ ...wall, opening_type }], [choose('system', { extras: [{ id: 'pushout', quantity: 1, unitRate: 1 }] })], catalog, 'indoor'), /compatible/);
});

test('an explicit shared motor price marker survives refresh without relaxing its shutter link', () => {
 const saved = priceQuotation([opening], [choose('system', { systemRate: 1, extras: [{ id: 'shutter', quantity: 1, unitRate: 1, motorPrice: 1 }] })], catalog, 'indoor');
 const motor = chargeBy(saved, 'roller-shutter-motor:shutter');
 motor.rateSource = 'quotation';
 const refreshed = repriceQuotation(saved, catalog, 'refresh');
 assert.equal(chargeBy(refreshed, motor.id).rate, 1);
 assert.equal(chargeBy(refreshed, motor.id).rateSource, 'quotation');
 const invalid = structuredClone(saved);
 chargeBy(invalid, motor.id).rateSource = 'unknown';
 assert.throws(() => repriceQuotation(invalid, catalog, 'refresh'), /Review the roller shutter motor/);
});

test('currency rounding matches PostgreSQL decimal half-up rules including exponent notation and tiny quantities', () => {
 for (const [quantity, rate, expected] of [[1.005,100,101],[0.145,100,15],[1.0049,100,100],[1.0051,100,101],[1e-6,1,1],[2.5e-6,1e6,3],[1e-7,2.5e7,3],[1,Number.MAX_SAFE_INTEGER,Number.MAX_SAFE_INTEGER],[0.1,1e6,100000],[1.005,10.5,11]]) {
  assert.equal(quotationChargeTotal(quantity,rate),expected,`${quantity} × ${rate}`);
 }
 assert.throws(() => quotationChargeTotal(Number.MAX_SAFE_INTEGER,2), /supported limit/);
 assert.throws(() => quotationChargeTotal(1e100,1e100), /supported limit/);
 const door = { ...opening, opening_type: 'Door', width: 100, height: 100.5, quantity: 1 };
 const quote = priceQuotation([door], [choose('system', { systemRate: 100 })], catalog, 'indoor');
 assert.equal(quote.lines[0].system.quantity,1.005);
 assert.equal(quote.lines[0].system.total,101);
 assert.equal(repriceQuotation(quote,catalog,'refresh').lines[0].system.total,101);
});
