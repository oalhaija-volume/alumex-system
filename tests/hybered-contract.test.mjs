import assert from 'node:assert/strict';
import test from 'node:test';
import { typeScriptModules } from './helpers/load-typescript-module.mjs';

const load = typeScriptModules();
const { hyberedPaymentSchedules, hyberedPaymentSubtotals } = load('lib/contracts/hybered');
const { buildAgreement2027Snapshot, emptyAgreement2027Fields } = load('lib/contracts/agreement2027');
const { agreement2027Terms, agreement2027PaymentSchedule } = load('lib/contracts/agreement2027Content');
const { buildScopeAdditionContract } = load('lib/contracts/scopeAddition');
const { buildSkylightRemovalContract } = load('lib/contracts/skylightRemoval');
const createdAt = '2026-12-14T09:00:00Z';
const revisedAt = '2026-12-15T09:00:00Z';
const charge = (id, name, total, extra = {}) => ({ id, name, unit: 'item', rate: total, quantity: 1, total, ...extra });
const line = (id, type, total, name = type === 'Curtain Wall' ? 'Curtain Wall' : type === 'Skylight' ? 'Skylight' : 'Alumex System') => ({
 opening: { id, opening_type: type, opening_direction: type === 'Window' ? 'Sliding' : null,
  floor: 'F1', room: 'Office', width: 200, height: 150, quantity: 1 },
 system: charge(type === 'Skylight' ? `skylight:${id}` : `${id}-system`, name, total),
 glass: null, extras: [], area: 3, total,
});
const quote = (lines = [], additionalItems = []) => ({ lines, additionalItems,
 total: lines.reduce((sum, row) => sum + row.total, 0)
  + additionalItems.reduce((sum, row) => sum + row.total + (row.extras ?? []).reduce((extra, item) => extra + item.total, 0), 0),
 currency: 'IQD', createdAt, preparedBy: 'sales-fixture', version: 1 });
const sums = schedules => Object.fromEntries(schedules.map(schedule => [schedule.id, schedule.stages.reduce((sum, stage) => sum + stage.amount, 0)]));
function contract(quotation) {
 const fields = emptyAgreement2027Fields();
 fields.clientLegalName = 'Fixture client';
 const agreement = buildAgreement2027Snapshot(quotation, 'hybered', fields,
  quotation.lines.map(row => ({ openingId: row.opening.id, aluminumColor: 'Black', glassColor: 'Clear', bottomFrame: '', notes: 'Saved detail' })));
 agreement.fields.projectApprovalDate = '2026-12-14';
 agreement.fields.companyRepresentativeSignature = 'old-company-signature';
 agreement.fields.approvals.salesEngineer.signature = 'old-staff-signature';
 return { template: 'hybered', number: 'CT-FIXTURE', createdAt, createdBy: 'saved-sales', approvedAt: createdAt,
  quotation, agreement2027: agreement, terms: agreement2027Terms('hybered', 45),
  client: { name: 'Fixture client', mobile: null, client_type: 'individual' },
  project: { name: 'Fixture project', number: 'PRJ-FIXTURE', address: 'Baghdad' } };
}

test('mixed Hybered scope applies each policy to its own subtotal exactly once', () => {
 const quotation = quote([line('sliding', 'Window', 12_000_000), line('curtain', 'Curtain Wall', 10_000_000)]);
 const before = structuredClone(quotation), schedules = hyberedPaymentSchedules(quotation);
 assert.deepEqual(hyberedPaymentSubtotals(quotation), { residential: 12_000_000, commercial: 10_000_000,
  rawResidential: 12_000_000, rawCommercial: 10_000_000, total: 22_000_000 });
 assert.deepEqual(schedules.map(schedule => [schedule.id, schedule.subtotal, schedule.stages.map(stage => stage.percent)]), [
  ['residential', 12_000_000, [50, 50]], ['commercial', 10_000_000, [30, 30, 35, 5]],
 ]);
 assert.deepEqual(schedules[0].stages.map(stage => stage.amount), [6_000_000, 6_000_000]);
 assert.deepEqual(schedules[1].stages.map(stage => stage.amount), [3_000_000, 3_000_000, 3_500_000, 500_000]);
 assert.equal(schedules.flatMap(schedule => schedule.stages).reduce((sum, stage) => sum + stage.amount, 0), quotation.total);
 assert.deepEqual(quotation, before);
});

test('curtain-wall glass, accessories and standalone variants share the curtain subtotal; all other work uses residential terms', () => {
 const curtain = line('curtain', 'Curtain Wall', 10_000);
 curtain.system.total = 9_000; curtain.glass = charge('glass', 'Glass', 500); curtain.extras = [charge('extra', 'Generic accessory', 500)];
 const quotation = quote([
  line('sliding', 'Window', 10_000), line('hinged', 'Door', 5_000), line('sky', 'Skylight', 2_000), line('louver', 'Louver', 3_000), curtain,
 ], [
  charge('cw-ex', 'Curtain Wall Ex', 4_000, { extras: [charge('cw-extra', 'Accessory', 1_000)] }),
  charge('arch', 'Curtain Wall Arch', 1_000), charge('pushout', 'Curtain Wall Pushout', 2_000),
  charge('installation', 'Installation / اعمال هيكل وتركيب', 1_000, { extras: [charge('service-extra', 'Other service', 500)] }),
 ]);
 assert.deepEqual(hyberedPaymentSubtotals(quotation), { residential: 21_500, commercial: 18_000,
  rawResidential: 21_500, rawCommercial: 18_000, total: 39_500 });
 const systemClassified = quote([line('structural', 'Window', 1_000, 'Curtain Wall Ex')]);
 assert.equal(hyberedPaymentSubtotals(systemClassified).commercial, 1_000);
});

test('a saved five-percent discount is allocated once and every discounted IQD belongs to exactly one scope', () => {
 const quotation = quote([line('window', 'Window', 10), line('curtain', 'Curtain Wall', 10)]);
 quotation.discount = { percent: 5, subtotal: 20, amount: 1 }; quotation.total = 19;
 assert.deepEqual(hyberedPaymentSubtotals(quotation), { residential: 9, commercial: 10, rawResidential: 10, rawCommercial: 10, total: 19 });
 assert.deepEqual(sums(hyberedPaymentSchedules(quotation)), { residential: 9, commercial: 10 });
 const odd = quote([line('window', 'Window', 7), line('curtain', 'Curtain Wall', 24)]);
 odd.discount = { percent: 5, subtotal: 31, amount: 2 }; odd.total = 29;
 assert.deepEqual(sums(hyberedPaymentSchedules(odd)), { residential: 7, commercial: 22 });
});

test('near-maximum discounted allocation preserves the exact side of a half-IQD boundary', () => {
 const quotation = quote([line('window', 'Window', 7_005_599_420_354_103), line('curtain', 'Curtain Wall', 2_001_599_834_386_888)]);
 quotation.discount = { percent: 5, subtotal: Number.MAX_SAFE_INTEGER, amount: 450_359_962_737_050 };
 quotation.total = 8_556_839_292_003_941;
 const commercial = 1_901_519_842_667_543, residential = quotation.total - commercial;
 const portions = hyberedPaymentSubtotals(quotation), schedules = hyberedPaymentSchedules(quotation);
 assert.equal(portions.commercial, commercial);
 assert.equal(portions.residential, residential);
 assert.deepEqual(sums(schedules), { residential, commercial });
 assert.equal(schedules.reduce((sum, schedule) => sum + BigInt(schedule.subtotal), 0n), BigInt(quotation.total));
 assert.equal(schedules.flatMap(schedule => schedule.stages).reduce((sum, stage) => sum + BigInt(stage.amount), 0n), BigInt(quotation.total));
});

test('one-scope and zero-known-value quotations omit nonexistent payment obligations', () => {
 assert.deepEqual(hyberedPaymentSchedules(quote()).map(schedule => schedule.id), []);
 assert.deepEqual(hyberedPaymentSchedules(quote([line('window', 'Window', 1000)])).map(schedule => schedule.id), ['residential']);
 assert.deepEqual(hyberedPaymentSchedules(quote([line('curtain', 'Curtain Wall', 1000)])).map(schedule => schedule.id), ['commercial']);
});

test('tiny curtain subtotals never create negative final installments and large values retain exact IQD', () => {
 for (let total = 1; total <= 100; total++) {
  const [schedule] = hyberedPaymentSchedules(quote([line('curtain', 'Curtain Wall', total)]));
  assert.ok(schedule.stages.every(stage => Number.isSafeInteger(stage.amount) && stage.amount >= 0));
  assert.equal(schedule.stages.reduce((sum, stage) => sum + stage.amount, 0), total);
 }
 assert.deepEqual(hyberedPaymentSchedules(quote([line('curtain', 'Curtain Wall', 2)]))[0].stages.map(stage => stage.amount), [1, 1, 0, 0]);
 const maximum = Number.MAX_SAFE_INTEGER;
 const quotation = quote([line('window', 'Window', maximum - 1), line('curtain', 'Curtain Wall', 1)]);
 const schedules = hyberedPaymentSchedules(quotation);
 assert.equal(schedules.reduce((sum, schedule) => sum + BigInt(schedule.subtotal), 0n), BigInt(maximum));
 assert.equal(schedules.flatMap(schedule => schedule.stages).reduce((sum, stage) => sum + BigInt(stage.amount), 0n), BigInt(maximum));
});

test('valid TBD skylight reference prices contribute no invented amount to either known subtotal', () => {
 const pending = line('sky', 'Skylight', 0);
 pending.system.pricePending = true;
 const quotation = quote([line('window', 'Window', 1000), pending]);
 assert.deepEqual(sums(hyberedPaymentSchedules(quotation)), { residential: 1000 });
 assert.deepEqual(hyberedPaymentSchedules(quote([pending])), []);
});

test('invalid totals, inconsistent saved charges, unsupported discounts and pending service quantities are rejected', () => {
 const valid = () => quote([line('window', 'Window', 1000), line('curtain', 'Curtain Wall', 2000)]);
 const invalid = [
  value => { value.total++; }, value => { value.total = -1; }, value => { value.total = 0.5; },
  value => { value.total = Number.NaN; }, value => { value.currency = 'USD'; },
  value => { value.lines[0].total++; }, value => { value.lines[0].system.total = 0; },
  value => { value.lines[0].extras = [charge('extra', 'Extra', -1)]; },
  value => { value.discount = { percent: 10, subtotal: 3000, amount: 300 }; value.total = 2700; },
  value => { value.discount = { percent: 5, subtotal: 3001, amount: 150 }; value.total = 2850; },
  value => { value.discount = { percent: 5, subtotal: 3000, amount: 151 }; value.total = 2849; },
  value => { value.pendingQuantityItems = [{ quantity: null, total: null }]; },
 ];
 for (const mutate of invalid) { const quotation = valid(); mutate(quotation); assert.throws(() => hyberedPaymentSchedules(quotation), /whole-IQD/); }
 const overflow = valid(); overflow.lines = [line('window', 'Window', Number.MAX_SAFE_INTEGER), line('curtain', 'Curtain Wall', 1)];
 assert.throws(() => hyberedPaymentSubtotals(overflow), /whole-IQD/);
 assert.throws(() => buildAgreement2027Snapshot({ total: 1000 }, 'hybered', emptyAgreement2027Fields()), /whole-IQD/);
});

test('a new Hybered snapshot uses source layout with scoped schedules; historical unified and single templates retain their policies', () => {
 const quotation = quote([line('window', 'Window', 12_000), line('curtain', 'Curtain Wall', 10_000)]);
 const fields = emptyAgreement2027Fields(), before = structuredClone({ quotation, fields });
 const snapshot = buildAgreement2027Snapshot(quotation, 'hybered', fields);
 assert.equal(snapshot.documentLayout, 'source-pdf-2027'); assert.equal(snapshot.selectedProductsOnly, true); assert.equal(snapshot.compactLayout, true);
 assert.deepEqual(snapshot.paymentSchedule, []); assert.deepEqual(snapshot.paymentSchedules, hyberedPaymentSchedules(quotation));
 assert.deepEqual({ quotation, fields }, before);
 const unified = buildAgreement2027Snapshot({ total: quotation.total }, 'unified', fields);
 assert.ok(unified.paymentSchedules.every(schedule => !Object.hasOwn(schedule, 'subtotal') && schedule.stages.reduce((sum, stage) => sum + stage.amount, 0) === quotation.total));
 for (const kind of ['residential', 'commercial']) assert.deepEqual(buildAgreement2027Snapshot({ total: quotation.total }, kind, fields).paymentSchedule, agreement2027PaymentSchedule(quotation.total, kind));
});

test('Hybered changes only the payment clause while retaining all nineteen clauses and chosen delivery duration', () => {
 const residential = agreement2027Terms('residential', 45), hybered = agreement2027Terms('hybered', 45);
 assert.equal(hybered.length, 19);
 assert.deepEqual(hybered.filter((_, index) => index !== 2), residential.filter((_, index) => index !== 2));
 assert.match(hybered[2].text, /الأعمال غير الكيرتن وول/);
 assert.match(hybered[2].text, /السكاي لايت وسائر المنتجات والخدمات/);
 assert.match(hybered[2].text, /أعمال الكيرتن وول \(CURTAIN WALL\) وملحقاتها فقط/);
 assert.match(hybered[2].text, /على قيمة قسمه فقط/);
 assert.match(hybered[14].text, /\(45\)/);
});

test('scope additions recalculate the two scopes independently and clear prior signatures without mutating signed content', () => {
 const source = contract(quote([line('window', 'Window', 10_000), line('curtain', 'Curtain Wall', 20_000)], [charge('installation', 'Installation', 5_000)]));
 const original = structuredClone(source);
 const additions = quote([line('new-curtain', 'Curtain Wall', 10_000)], [charge('extra-installation', 'Installation', 3_000)]);
 const revised = buildScopeAdditionContract(source, additions, 'sales-fixture', revisedAt, 'CT-FIXTURE-R1');
 assert.equal(revised.quotation.total, 48_000); assert.deepEqual(sums(revised.agreement2027.paymentSchedules), { residential: 18_000, commercial: 30_000 });
 assert.deepEqual(revised.agreement2027.paymentSchedule, []);
 assert.deepEqual(revised.terms, original.terms); assert.deepEqual(revised.quotation.lines.slice(0, 2), original.quotation.lines);
 assert.equal(revised.agreement2027.fields.companyRepresentativeSignature, ''); assert.equal(revised.agreement2027.fields.approvals.salesEngineer.signature, '');
 assert.equal(revised.approvedAt, undefined); assert.deepEqual(source, original);
});

test('removing a skylight changes only its residential payment base while retaining curtain-wall payment amounts', () => {
 const source = contract(quote([line('window', 'Window', 10_000), line('curtain', 'Curtain Wall', 20_000), line('sky', 'Skylight', 5_000)], [charge('installation', 'Installation', 1_000)]));
 const original = structuredClone(source);
 const revised = buildSkylightRemovalContract(source, ['sky'], 'sales-fixture', revisedAt, 'CT-FIXTURE-R1');
 assert.equal(revised.quotation.total, 31_000); assert.deepEqual(sums(revised.agreement2027.paymentSchedules), { residential: 11_000, commercial: 20_000 });
 assert.deepEqual(revised.agreement2027.paymentSchedules.find(schedule => schedule.id === 'commercial'), source.agreement2027.paymentSchedules.find(schedule => schedule.id === 'commercial'));
 assert.deepEqual(revised.agreement2027.paymentSchedule, []); assert.deepEqual(revised.terms, source.terms);
 assert.equal(revised.agreement2027.fields.companyRepresentativeSignature, ''); assert.equal(revised.agreement2027.fields.approvals.salesEngineer.signature, '');
 assert.deepEqual(source, original);
});
