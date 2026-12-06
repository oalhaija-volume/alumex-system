import assert from 'node:assert/strict';
import test from 'node:test';
import { typeScriptModules } from './helpers/load-typescript-module.mjs';

const load = typeScriptModules();
const { revisedSkylightQuotation, buildSkylightRemovalContract } = load('lib/contracts/skylightRemoval');
const { buildAgreement2027Snapshot, emptyAgreement2027Fields } = load('lib/contracts/agreement2027');
const { arabicDinarAmount } = load('lib/contracts/agreement2027Content');
const originalTime = '2026-12-01T09:00:00Z';
const revisionTime = '2026-12-06T09:00:00Z';
const charge = (id, total, extra = {}) => ({ id, name: id, unit: 'item', rate: total, quantity: 1, total, ...extra });
const paymentPolicy = stage => Object.fromEntries(Object.entries(stage).filter(([key]) => key !== 'amount'));
const line = (id, openingType, total) => ({
 opening: { id, opening_type: openingType, opening_direction: null, width: 200, height: 150, quantity: 2, floor: 'First', room: 'Office' },
 system: charge(`system-${id}`, total, { rateSource: 'quotation' }), glass: null, extras: [], area: 6, total,
});

function freeze(value) {
 if (value && typeof value === 'object' && !Object.isFrozen(value)) {
  Object.values(value).forEach(freeze);
  Object.freeze(value);
 }
 return value;
}

function quotation() {
 const window = line('window', 'Window', 1_005_011);
 window.system = charge('saved-system', 1_000_000, { name: 'ALUMEX 4500', rate: 500_000, quantity: 2, rateSource: 'quotation' });
 window.glass = charge('saved-glass', 5_000);
 window.extras = [charge('saved-extra', 11)];
 return {
  lines: [line('sky-a', 'Skylight', 1_000_000), window, line('sky-b', 'Skylight', 2_000_000)],
  additionalItems: [charge('diecut', 450_000, { name: 'Diecut / طبعة', rate: 150_000, quantity: 3, extras: [charge('standalone-extra', 7)] })],
  total: 4_455_018, currency: 'IQD', version: 7, createdAt: originalTime, preparedBy: 'original-sales',
  excludedOpeningIds: ['earlier-removal'], branch: 'Karkh', governorate: 'Baghdad', skylightsPricedSeparately: true,
  pricingPolicy: { curtainWallMinimumRate: 200_000 },
  catalogSpecificationSelections: [{ productKey: 'saved-product', specificationId: 'alu-4500' }],
  openingSizeChanges: [{ openingId: 'window', previousWidth: 190, previousHeight: 150, previousQuantity: 2, width: 200, height: 150, quantity: 2, reason: 'Saved dimension correction' }],
  facadeMeasurements: [{ ...line('facade', 'Facade', 0).opening, work_area: 'facade' }],
 };
}

function contract(quote = quotation()) {
 const fields = emptyAgreement2027Fields();
 fields.clientLegalName = 'Saved client';
 fields.companyRepresentativeName = 'Saved representative';
 fields.companyRepresentativeTitle = 'Manager';
 fields.companyRepresentativeDate = '2026-12-01';
 fields.companyRepresentativeSignature = '';
 fields.projectApprovalDate = '2026-12-01';
 fields.handoverDate = '2027-01-15';
 fields.advancePaidDate = '2026-12-02';
 fields.approvals.salesManager = { name: 'Saved manager', date: '2026-12-01', signature: '' };
 const agreement = buildAgreement2027Snapshot(quote, 'commercial', fields, [
  { openingId: 'sky-a', aluminumColor: 'White', glassColor: 'Clear', bottomFrame: '', notes: 'Saved skylight A' },
  { openingId: 'window', aluminumColor: 'Black', glassColor: 'Blue', bottomFrame: 'Saved frame', notes: 'Saved window', technicalDescription: 'Saved specifications' },
  { openingId: 'sky-b', aluminumColor: 'Grey', glassColor: 'Clear', bottomFrame: '', notes: 'Saved skylight B' },
 ]);
 // Signatures belong to the old document and must never be copied to a revision.
 agreement.fields.companyRepresentativeSignature = 'saved-company-signature';
 agreement.fields.approvals.salesManager.signature = 'saved-manager-signature';
 return {
  number: 'CT-SAVED', createdAt: originalTime, createdBy: 'original-sales', approvedAt: originalTime,
  template: 'commercial', branch: 'Karkh', quotation: quote,
  client: { name: 'Saved client', mobile: '07700000000', client_type: 'company' },
  project: { name: 'Saved project', number: 'PRJ-SAVED', address: 'Saved address', branch: 'Karkh' },
  terms: [{ title: 'Saved special agreement', text: 'Retain these signed payment and delivery terms.' }],
  agreement2027: agreement,
 };
}

test('removal preserves exact remaining prices, services and metadata without mutating signed evidence', () => {
 const source = freeze(quotation()), before = structuredClone(source);
 const revised = revisedSkylightQuotation(source, ['sky-a'], 'indoor-sales', revisionTime);
 assert.deepEqual(revised.lines, [before.lines[1], before.lines[2]]);
 assert.deepEqual(revised.additionalItems, before.additionalItems);
 assert.equal(revised.total, 3_455_018);
 assert.equal(revised.version, 8);
 assert.equal(revised.preparedBy, 'indoor-sales');
 assert.equal(revised.createdAt, revisionTime);
 assert.deepEqual(revised.excludedOpeningIds, ['earlier-removal', 'sky-a']);
 for (const key of ['currency', 'branch', 'governorate', 'skylightsPricedSeparately', 'pricingPolicy', 'catalogSpecificationSelections', 'openingSizeChanges', 'facadeMeasurements']) {
  assert.deepEqual(revised[key], before[key], key);
 }
 assert.deepEqual(source, before);
 revised.lines[0].system.rate = 1;
 revised.additionalItems[0].quantity = 1;
 assert.deepEqual(source, before, 'The revision must not share mutable product objects with signed evidence');
});

test('sequential revisions retain previous removals and increment saved quotation versions', () => {
 const first = revisedSkylightQuotation(quotation(), ['sky-a'], 'first', revisionTime);
 const second = revisedSkylightQuotation(freeze(first), ['sky-b'], 'second', '2026-12-07T09:00:00Z');
 assert.deepEqual(second.lines.map(item => item.opening.id), ['window']);
 assert.deepEqual(second.excludedOpeningIds, ['earlier-removal', 'sky-a', 'sky-b']);
 assert.equal(second.total, 1_455_018);
 assert.equal(second.version, 9);
 assert.throws(() => revisedSkylightQuotation(second, ['sky-a'], 'third', revisionTime), /Only skylights/);
});

test('removal rejects empty requests, duplicate IDs, unknown IDs and non-skylight scope', () => {
 for (const ids of [[], ['sky-a', 'sky-a'], ['missing'], ['window'], ['sky-a', 'window'], [null]]) {
  const source = freeze(quotation()), before = structuredClone(source);
  assert.throws(() => revisedSkylightQuotation(source, ids, 'sales', revisionTime));
  assert.deepEqual(source, before);
 }
 const duplicateSource = quotation();
 duplicateSource.lines.push(structuredClone(duplicateSource.lines[0]));
 assert.throws(() => revisedSkylightQuotation(duplicateSource, ['sky-a'], 'sales', revisionTime), /duplicate openings/);
});

test('the saved 5% discount is recalculated once with whole-IQD rounding after removal', () => {
 const source = quotation();
 source.discount = { percent: 5, subtotal: source.total, amount: Math.round(source.total / 20) };
 source.total -= source.discount.amount;
 const revised = revisedSkylightQuotation(freeze(source), ['sky-a'], 'sales', revisionTime);
 assert.deepEqual(revised.discount, { percent: 5, subtotal: 3_455_018, amount: 172_751 });
 assert.equal(revised.total, 3_282_267);
 const second = revisedSkylightQuotation(revised, ['sky-b'], 'sales', revisionTime);
 assert.deepEqual(second.discount, { percent: 5, subtotal: 1_455_018, amount: 72_751 });
 assert.equal(second.total, 1_382_267);
});

test('legacy quotations without versions start a second version and preserve exclusion order', () => {
 const source = quotation();
 delete source.version;
 const revised = revisedSkylightQuotation(source, ['sky-b', 'sky-a'], 'preview', revisionTime);
 assert.equal(revised.version, 2);
 assert.deepEqual(revised.excludedOpeningIds, ['earlier-removal', 'sky-b', 'sky-a']);
});

test('malformed saved exclusions fail clearly without silently repairing the signed source', () => {
 for (const excludedOpeningIds of [null, 'earlier-removal', ['earlier-removal', 'earlier-removal'], [null], [12]]) {
  const source = freeze({ ...quotation(), excludedOpeningIds }), before = structuredClone(source);
  assert.throws(() => revisedSkylightQuotation(source, ['sky-a'], 'preview', revisionTime), /saved quotation contains invalid removed opening IDs/);
  assert.deepEqual(source, before);
 }
});

test('a final skylight removal can explicitly close scope at zero without changing ordinary quotation rules', () => {
 const source = quotation();
 source.lines = [source.lines[0]];
 delete source.additionalItems;
 source.discount = { percent: 5, subtotal: 1_000_000, amount: 50_000 };
 source.total = 950_000;
 const revised = buildSkylightRemovalContract(freeze(contract(source)), ['sky-a'], 'sales', revisionTime, 'CT-SAVED-R1');
 assert.deepEqual(revised.quotation.lines, []);
 assert.equal(revised.quotation.total, 0);
 assert.deepEqual(revised.quotation.discount, { percent: 5, subtotal: 0, amount: 0 });
 assert.equal(revised.agreement2027.total, 0);
 assert.equal(revised.agreement2027.amountInWords, 'فقط صفر دينار عراقي لا غير');
 assert.ok(revised.agreement2027.paymentSchedule.every(stage => stage.amount === 0));
});

test('invalid or inconsistent historical saved amounts cannot become a new signed snapshot', () => {
 for (const invalid of [-1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1]) {
  const source = quotation();
  source.lines[0].system.total = invalid;
  assert.throws(() => revisedSkylightQuotation(source, ['sky-a'], 'sales', revisionTime));
 }
 const mismatched = quotation();
 mismatched.lines[0].total += 1;
 assert.throws(() => revisedSkylightQuotation(mismatched, ['sky-a'], 'sales', revisionTime), /does not match/);
 const overflow = quotation();
 overflow.additionalItems[0].total = Number.MAX_SAFE_INTEGER;
 assert.throws(() => revisedSkylightQuotation(overflow, ['sky-a'], 'sales', revisionTime), /invalid amount/);
 for (const corrupt of [
  source => { source.total += 1; },
  source => { source.discount = { percent: 5, subtotal: source.total + 1, amount: 0 }; },
  source => { source.discount = { percent: 5, subtotal: source.total, amount: 1 }; source.total -= 1; },
  source => { source.additionalItems[0].extras[0].total = -1; },
 ]) {
  const source = quotation();
  corrupt(source);
  assert.throws(() => revisedSkylightQuotation(source, ['sky-a'], 'sales', revisionTime));
 }
});

test('revised contracts retain factual content, clear approvals and signatures, and prune only removed specifications', () => {
 const source = freeze(contract()), before = structuredClone(source);
 const revised = buildSkylightRemovalContract(source, ['sky-a'], 'indoor-sales', revisionTime, 'CT-SAVED-R1');
 assert.equal(revised.number, 'CT-SAVED-R1');
 assert.equal(revised.createdAt, revisionTime);
 assert.equal(revised.createdBy, 'indoor-sales');
 assert.equal(Object.hasOwn(revised, 'approvedAt'), false);
 for (const key of ['template', 'branch', 'client', 'project', 'terms']) assert.deepEqual(revised[key], before[key]);
 const agreement = revised.agreement2027;
 assert.equal(agreement.total, revised.quotation.total);
 assert.equal(agreement.amountInWords, arabicDinarAmount(revised.quotation.total));
 assert.deepEqual(agreement.openingSpecifications, before.agreement2027.openingSpecifications.slice(1));
 assert.equal(agreement.fields.projectApprovalDate, '');
 assert.equal(agreement.fields.companyRepresentativeDate, '');
 assert.equal(agreement.fields.companyRepresentativeSignature, '');
 assert.equal(agreement.fields.companyRepresentativeName, 'Saved representative');
 assert.equal(agreement.fields.handoverDate, '2027-01-15');
 assert.equal(agreement.fields.advancePaidDate, '2026-12-02');
 assert.equal(agreement.fields.approvals.salesManager.name, 'Saved manager');
 assert.ok(Object.values(agreement.fields.approvals).every(approval => approval.date === '' && approval.signature === ''));
 for (const key of ['readiness', 'specificationNotes', 'sourceDocument', 'documentLayout', 'selectedProductsOnly', 'compactLayout']) assert.deepEqual(agreement[key], before.agreement2027[key]);
 assert.deepEqual(source, before);
});

test('payment schedules retain saved commercial policy when removal crosses the 15M threshold', () => {
 const quote = quotation();
 quote.lines = [line('sky-a', 'Skylight', 20_000_000), line('window', 'Window', 2_000_001)];
 delete quote.additionalItems;
 quote.total = 22_000_001;
 const source = contract(quote);
 source.agreement2027.paymentSchedule[0].label = 'Saved negotiated label';
 source.agreement2027.paymentSchedule[0].trigger = 'Saved negotiated trigger';
 const revised = buildSkylightRemovalContract(freeze(source), ['sky-a'], 'sales', revisionTime, 'CT-SAVED-R1');
 const stages = revised.agreement2027.paymentSchedule;
 assert.deepEqual(stages.map(paymentPolicy), source.agreement2027.paymentSchedule.map(paymentPolicy));
 assert.deepEqual(stages.map(stage => stage.amount), [600_000, 400_000, 200_000, 400_000, 300_000, 100_001]);
 assert.equal(stages.reduce((sum, stage) => sum + stage.amount, 0), revised.quotation.total);
});

test('unified agreements retain both alternative saved schedules and allocate every IQD', () => {
 const source = contract();
 source.template = 'unified';
 source.agreement2027.paymentSchedule = [];
 source.agreement2027.paymentSchedules = [
  { id: 'residential', label: 'Saved residential policy', stages: [
   { id: 'first', label: 'First', trigger: 'Saved trigger', percent: 50, amount: 1 },
   { id: 'last', label: 'Last', trigger: 'Saved completion', percent: 50, amount: 1 },
  ] },
  { id: 'commercial', label: 'Saved commercial policy', stages: [
   { id: 'first', label: 'First', trigger: 'Saved trigger', percent: 30, amount: 1 },
   { id: 'last', label: 'Last', trigger: 'Saved completion', percent: 70, amount: 1 },
  ] },
 ];
 const revised = buildSkylightRemovalContract(freeze(source), ['sky-a', 'sky-b'], 'sales', revisionTime, 'CT-SAVED-R1');
 assert.deepEqual(revised.agreement2027.paymentSchedule, []);
 for (let index = 0; index < source.agreement2027.paymentSchedules.length; index++) {
  const original = source.agreement2027.paymentSchedules[index], schedule = revised.agreement2027.paymentSchedules[index];
  assert.equal(schedule.label, original.label);
  assert.deepEqual(schedule.stages.map(paymentPolicy), original.stages.map(paymentPolicy));
  assert.equal(schedule.stages.reduce((sum, stage) => sum + stage.amount, 0), revised.quotation.total);
 }
});

test('legacy contracts without agreement2027 can be revised without adding a new template or policy', () => {
 const source = contract();
 delete source.agreement2027;
 delete source.template;
 const revised = buildSkylightRemovalContract(freeze(source), ['sky-a'], 'sales', revisionTime, 'CT-SAVED-R1');
 assert.equal(Object.hasOwn(revised, 'agreement2027'), false);
 assert.equal(Object.hasOwn(revised, 'template'), false);
 assert.deepEqual(revised.terms, source.terms);
 assert.equal(revised.quotation.total, 3_455_018);
});

test('saved payment policies with invalid percentages are rejected rather than silently replaced', () => {
 for (const percent of [-1, 101, Number.NaN, 90]) {
  const source = contract();
  source.agreement2027.paymentSchedule[0].percent = percent;
  assert.throws(() => buildSkylightRemovalContract(source, ['sky-a'], 'sales', revisionTime, 'CT-SAVED-R1'));
 }
});
