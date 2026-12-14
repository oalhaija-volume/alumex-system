import assert from 'node:assert/strict';
import test from 'node:test';
import { typeScriptModules } from './helpers/load-typescript-module.mjs';

const load = typeScriptModules();
const { hasPendingContractValues } = load('lib/contracts/pendingValues');
const { selectedAgreement2027Products } = load('lib/contracts/agreement2027Products');
const { hyberedPaymentSubtotals, hyberedPaymentSchedules } = load('lib/contracts/hybered');
const { buildAgreement2027Snapshot, emptyAgreement2027Fields } = load('lib/contracts/agreement2027');
const { applyQuotationDiscount, priceQuotation, repriceQuotation, skylightCharge } = load('lib/workflow/pricing');
const { priceQuotationWithSizeChanges } = load('lib/workflow/openingSizeChanges');
const { pendingQuantityItemsForQuote } = load('lib/quotations/pendingQuantities');
const { buildScopeAdditionContract } = load('lib/contracts/scopeAddition');
const { buildSkylightRemovalContract } = load('lib/contracts/skylightRemoval');
const at = '2026-12-14T09:00:00Z', revisedAt = '2026-12-15T09:00:00Z';
const serviceId = '3b0deb11-c9fe-4c2b-874f-e6af96408508';
const pending = () => ({ id: serviceId, name: 'اعمال هيكل وتركيب', unit: 'sqm', rate: 70_000,
 quantity: null, total: null, quantityPending: true });
const charge = (id, name, total) => ({ id, name, unit: 'item', rate: total, quantity: 1, total });
const opening = (id, type = 'Window') => ({ id, opening_type: type, opening_direction: type === 'Window' ? 'Sliding' : null,
 floor: 'GF', room: 'Office', width: 200, height: 150, quantity: 1 });
const line = (id, type, total) => ({ opening: opening(id, type), system: charge(`${id}-system`, type, total),
 glass: null, extras: [], area: 3, total });
const sky = () => {
 const measured = opening('22222222-2222-4222-8222-222222222222', 'Skylight');
 return { opening: measured, system: skylightCharge(measured), glass: null, extras: [], area: 3, total: 0 };
};
const quote = (lines = [], additionalItems = [], pendingQuantityItems = [pending()]) => ({ lines, additionalItems,
 pendingQuantityItems, total: lines.reduce((sum, row) => sum + row.total, 0) + additionalItems.reduce((sum, row) => sum + row.total, 0),
 currency: 'IQD', version: 2, createdAt: at, preparedBy: 'sales' });
const catalog = [{ id: serviceId, name: 'اعمال هيكل وتركيب', category: 'service', unit: 'sqm', unit_price: 70_000, is_active: true }];
const contract = (quotation, template = 'hybered') => ({ template, quotation, number: 'KH-202612-4052',
 createdAt: at, createdBy: 'sales', approvedAt: at, terms: [],
 agreement2027: buildAgreement2027Snapshot(quotation, template, emptyAgreement2027Fields()),
 client: { name: 'Fixture client', mobile: null, client_type: 'individual' },
 project: { number: 'KH-202612-4052', name: 'Fixture project', address: '' } });
const scheduleTotal = stages => stages.reduce((sum, stage) => sum + stage.amount, 0);

test('contract pending values include canonical quantity and price TBD while accepted Skylight coverage remains final', () => {
 assert.equal(hasPendingContractValues(null), false);
 assert.equal(hasPendingContractValues(undefined), false);
 assert.equal(hasPendingContractValues(quote([], [], [])), false);
 assert.equal(hasPendingContractValues(quote()), true);
 const quotation = quote([sky()], [], []), measured = quotation.lines[0].opening;
 assert.equal(hasPendingContractValues(quotation), true);
 const calculationId = '44444444-4444-4444-8444-444444444444';
 quotation.additionalItems.push({ id: `skylight-quotation:${calculationId}:1`, name: 'Accepted Skylight price',
  unit: 'item', rate: 100_000, quantity: 1, total: 100_000, rateSource: 'quotation', projectAddon: true,
  skylightQuotationOpening: structuredClone(measured), skylightQuotationAcceptance: {
   calculationId, requestCycle: 1, calculationRevision: 0, method: 'hard_copy', confirmed: true,
   signer: 'Client signer', recordedBy: 'sales', recordedAt: at, quotationReference: 'SQ-FIXTURE',
  } });
 quotation.total = 100_000;
 const before = structuredClone(quotation);
 assert.equal(hasPendingContractValues(quotation), false);
 quotation.pendingQuantityItems = [pending()];
 assert.equal(hasPendingContractValues(quotation), true);
 delete quotation.pendingQuantityItems;
 quotation.additionalItems[0].skylightQuotationAcceptance.confirmed = false;
 assert.equal(hasPendingContractValues(quotation), true);
 assert.equal(before.lines[0].system.pricePending, true);
});

test('selected contract products retain the installation rate and explicit quantity TBD without manufacturing a charge', () => {
 const quotation = quote([line('window', 'Window', 100_000)]), before = structuredClone(quotation);
 const products = selectedAgreement2027Products(quotation), installation = products.find(product => product.name === pending().name);
 assert.ok(installation);
 assert.equal(installation.quantityPending, true);
 assert.deepEqual(installation.rates, [70_000]);
 assert.equal(installation.unit, 'sqm');
 assert.deepEqual(installation.openingIds, []);
 assert.equal(Object.hasOwn(installation, 'quantity'), false);
 assert.equal(Object.hasOwn(installation, 'total'), false);
 assert.equal(Object.hasOwn(installation, 'pricePending'), false);
 assert.deepEqual(quotation, before);
});

test('known subtotals and backing payment schedules stay numeric and canonical for every contract template', () => {
 const quotation = applyQuotationDiscount(quote([line('window', 'Window', 12_000), line('curtain', 'Curtain Wall', 10_000)]), 5);
 const before = structuredClone(quotation);
 assert.deepEqual(hyberedPaymentSubtotals(quotation), { residential: 11_400, commercial: 9_500,
  rawResidential: 12_000, rawCommercial: 10_000, total: 20_900 });
 for (const template of ['residential', 'commercial', 'unified', 'hybered']) {
  const agreement = buildAgreement2027Snapshot(quotation, template, emptyAgreement2027Fields());
  assert.equal(agreement.total, 20_900);
  if (template === 'hybered') {
   assert.deepEqual(agreement.paymentSchedule, []);
   assert.deepEqual(agreement.paymentSchedules.map(group => [group.id, group.subtotal, scheduleTotal(group.stages)]), [
    ['residential', 11_400, 11_400], ['commercial', 9_500, 9_500],
   ]);
  } else if (template === 'unified') {
   assert.ok(agreement.paymentSchedules.every(group => scheduleTotal(group.stages) === quotation.total));
  } else assert.equal(scheduleTotal(agreement.paymentSchedule), quotation.total);
 }
 assert.equal(hasPendingContractValues(quotation), true);
 assert.deepEqual(quotation, before);
});

test('pending-only quotations support discounts, catalog refreshes, ordinary saves and every contract template at known subtotal zero', () => {
 const saved = quote(), before = structuredClone(saved);
 const discounted = applyQuotationDiscount(saved, 5);
 assert.deepEqual(discounted.discount, { percent: 5, subtotal: 0, amount: 0 });
 assert.equal(discounted.total, 0);
 assert.deepEqual(discounted.pendingQuantityItems, [pending()]);
 const refreshed = repriceQuotation(discounted, catalog.map(item => ({ ...item, unit_price: 95_000 })), 'engineer');
 assert.equal(refreshed.total, 0);
 assert.deepEqual(refreshed.pendingQuantityItems, [pending()]);
 const savedAgain = priceQuotationWithSizeChanges([], [], catalog, 'engineer', [], 0, saved);
 assert.equal(savedAgain.total, 0);
 assert.deepEqual(savedAgain.pendingQuantityItems, [pending()]);
 assert.deepEqual(priceQuotation([], [], catalog, 'engineer', [], 0, undefined, [pending()]).pendingQuantityItems, [pending()]);
 for (const template of ['residential', 'commercial', 'unified', 'hybered']) {
  const agreement = buildAgreement2027Snapshot(savedAgain, template, emptyAgreement2027Fields());
  assert.equal(agreement.total, 0);
  if (template === 'hybered') assert.deepEqual(agreement.paymentSchedules, []);
  assert.equal(hasPendingContractValues(savedAgain), true);
 }
 assert.deepEqual(saved, before);
});

test('entering a real pending-service quantity resolves metadata before duplicate checks and creates one known billable item', () => {
 const saved = quote(), before = structuredClone(saved);
 const revised = priceQuotationWithSizeChanges([], [], catalog, 'engineer', [{ id: serviceId, quantity: 2.5 }], 0, saved);
 assert.equal(revised.total, 175_000);
 assert.equal(Object.hasOwn(revised, 'pendingQuantityItems'), false);
 assert.deepEqual(revised.additionalItems, [{ id: serviceId, name: 'اعمال هيكل وتركيب', unit: 'sqm', rate: 70_000, quantity: 2.5, total: 175_000 }]);
 assert.equal(hasPendingContractValues(revised), false);
 assert.deepEqual(hyberedPaymentSubtotals(revised), { residential: 175_000, commercial: 0,
  rawResidential: 175_000, rawCommercial: 0, total: 175_000 });
 assert.deepEqual(saved, before);
});

test('malformed or duplicated pending metadata fails closed in contracts, products, pricing and Hybered allocation', () => {
 const mutations = [
  value => { value.pendingQuantityItems = null; },
  value => { value.pendingQuantityItems[0].quantity = 0; },
  value => { value.pendingQuantityItems[0].total = 0; },
  value => { value.pendingQuantityItems[0].rate = 0; },
  value => { value.pendingQuantityItems[0].rate = '70000'; },
  value => { value.pendingQuantityItems[0].pricePending = true; },
  value => { value.pendingQuantityItems.push({ ...pending(), id: serviceId.toUpperCase() }); },
  value => { value.additionalItems.push({ ...charge(serviceId.toUpperCase(), pending().name, 70_000), unit: 'sqm' }); value.total += 70_000; },
 ];
 for (const mutate of mutations) {
  const quotation = quote([line('window', 'Window', 100_000)]); mutate(quotation);
  const before = structuredClone(quotation);
  for (const operation of [pendingQuantityItemsForQuote, hasPendingContractValues, selectedAgreement2027Products,
   applyQuotationDiscount, hyberedPaymentSchedules]) assert.throws(() => operation(quotation));
  assert.throws(() => repriceQuotation(quotation, catalog, 'engineer'));
  assert.deepEqual(quotation, before);
 }
});

test('quantity TBD cannot legitimize empty unselected quotations, ordinary zero charges or unsupported generic price TBD', () => {
 assert.throws(() => priceQuotation([], [], catalog, 'engineer'), /before quoting/);
 assert.throws(() => applyQuotationDiscount(quote([], [], [])), /before quoting/);
 for (const extra of [{}, { pricePending: true }]) {
  const quotation = quote([], [{ ...charge('bad', 'Unpriced ordinary service', 0), ...extra }]);
  assert.throws(() => applyQuotationDiscount(quotation), /Invalid quotation amount/);
  assert.throws(() => hyberedPaymentSchedules(quotation), /whole-IQD/);
 }
 const combined = quote([sky()]);
 assert.equal(applyQuotationDiscount(combined).total, 0);
 assert.deepEqual(hyberedPaymentSchedules(combined), []);
 assert.equal(hasPendingContractValues(combined), true);
});

test('adding known scope or removing the last known Skylight preserves pending service terms and recalculates known Hybered amounts', () => {
 const source = contract(quote([line('window', 'Window', 10_000), line('curtain', 'Curtain Wall', 20_000)]));
 const before = structuredClone(source);
 const revised = buildScopeAdditionContract(source, quote([line('new-curtain', 'Curtain Wall', 5_000)], [], []), 'engineer', revisedAt, 'KH-202612-4052-C2');
 assert.deepEqual(revised.quotation.pendingQuantityItems, [pending()]);
 assert.deepEqual(revised.agreement2027.paymentSchedules.map(group => [group.id, group.subtotal]), [['residential', 10_000], ['commercial', 25_000]]);
 assert.equal(hasPendingContractValues(revised.quotation), true);
 assert.deepEqual(source, before);
 const pricedSky = sky(); pricedSky.system = skylightCharge(pricedSky.opening, 50_000); pricedSky.total = 50_000;
 const onlySkyAndPending = contract(quote([pricedSky]));
 const removed = buildSkylightRemovalContract(onlySkyAndPending, [pricedSky.opening.id], 'engineer', revisedAt, 'KH-202612-4052-C2');
 assert.equal(removed.quotation.total, 0);
 assert.deepEqual(removed.quotation.pendingQuantityItems, [pending()]);
 assert.deepEqual(removed.agreement2027.paymentSchedules, []);
 assert.equal(hasPendingContractValues(removed.quotation), true);
});

test('amendments validate original pending metadata and never silently discard newly supplied pending services', () => {
 const source = contract(quote([line('window', 'Window', 10_000)]));
 const additions = quote([line('new-curtain', 'Curtain Wall', 5_000)]);
 assert.throws(() => buildScopeAdditionContract(source, additions, 'engineer', revisedAt, 'KH-202612-4052-C2'), /Enter quantities for added services/);
 const invalidSource = contract(quote([sky()]));
 invalidSource.quotation.pendingQuantityItems[0].total = 0;
 assert.throws(() => buildScopeAdditionContract(invalidSource, quote([line('new', 'Window', 5_000)], [], []), 'engineer', revisedAt, 'KH-202612-4052-C2'));
 assert.throws(() => buildSkylightRemovalContract(invalidSource, [invalidSource.quotation.lines[0].opening.id], 'engineer', revisedAt, 'KH-202612-4052-C2'));
});
