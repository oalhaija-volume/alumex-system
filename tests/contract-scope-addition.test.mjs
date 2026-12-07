import assert from 'node:assert/strict';
import test from 'node:test';
import { typeScriptModules } from './helpers/load-typescript-module.mjs';
const load = typeScriptModules();
const { appendContractScope, buildScopeAdditionContract } = load('lib/contracts/scopeAddition');
const { buildAgreement2027Snapshot, emptyAgreement2027Fields } = load('lib/contracts/agreement2027');
const time = '2026-12-07T09:00:00Z';
const charge = (id, total) => ({ id, name: id, rate: total, quantity: 1, total, unit: 'item' });
const opening = (id, total) => ({ opening: { id, opening_type: 'Window', opening_direction: 'Sliding', floor: 'Ground', room: 'Office', width: 100, height: 100, quantity: 1 }, system: charge(id, total), glass: null, extras: [], area: 1, total });
const quote = (lines, products = []) => ({ lines, additionalItems: products, total: lines.reduce((sum, row) => sum + row.total, 0) + products.reduce((sum, row) => sum + row.total, 0), currency: 'IQD', createdAt: time, preparedBy: 'old-sales', version: 2 });
const source = () => quote([opening('original-opening', 1000000)], [charge('original-product', 250000)]);
const extra = () => quote([opening('added-opening', 400000)], [charge('original-product', 150000)]);

test('signed scope additions preserve old opening and product prices and calculate finance delta', () => {
 const before = source(), snapshot = structuredClone(before), additions = extra();
 const revised = appendContractScope(before, additions, 'indoor-sales', time);
 assert.equal(revised.total, 1800000); assert.equal(revised.total - before.total, 550000);
 assert.deepEqual(revised.lines[0], snapshot.lines[0]); assert.deepEqual(revised.additionalItems[0], snapshot.additionalItems[0]);
 assert.equal(revised.additionalItems[1].id, 'original-product', 'Clients may order more of an existing product as a separate saved-price line');
 assert.equal(revised.version, 3); assert.equal(revised.preparedBy, 'indoor-sales');
 revised.lines[0].system.rate = 1; revised.additionalItems[0].total = 2;
 assert.deepEqual(before, snapshot, 'Signed source remains immutable');
});

test('a scope amendment recalculates the saved payment policy and clears old approvals/signatures', () => {
 const quotation = source(), fields = emptyAgreement2027Fields(); fields.clientLegalName = 'Client'; fields.projectApprovalDate = '2026-12-01';
 const agreement = buildAgreement2027Snapshot(quotation, 'commercial', fields, [{ openingId: 'original-opening', aluminumColor: 'Black', glassColor: 'Clear', bottomFrame: '', notes: 'Retain this specification' }]);
 agreement.fields.companyRepresentativeSignature = 'previous-signature'; agreement.fields.approvals.salesEngineer.signature = 'old-signature';
 const original = { quotation, template: 'commercial', number: 'CONTRACT', createdAt: time, createdBy: 'old-sales', approvedAt: time, client: { name: 'Client', mobile: null, client_type: 'individual' }, project: { name: 'Project', number: 'P1', address: '' }, terms: [{ title: 'Delivery', text: 'Keep agreed delivery' }], agreement2027: agreement };
 const snapshot = structuredClone(original), revised = buildScopeAdditionContract(original, extra(), 'indoor-sales', time, 'CONTRACT-R1');
 assert.equal(revised.number, 'CONTRACT-R1'); assert.equal(revised.agreement2027.total, revised.quotation.total);
 assert.equal(revised.agreement2027.paymentSchedule.reduce((sum, stage) => sum + stage.amount, 0), revised.quotation.total);
 assert.deepEqual(revised.agreement2027.paymentSchedule.map(({ amount, ...policy }) => policy), original.agreement2027.paymentSchedule.map(({ amount, ...policy }) => policy));
 assert.equal(revised.agreement2027.fields.companyRepresentativeSignature, ''); assert.equal(revised.agreement2027.fields.approvals.salesEngineer.signature, '');
 assert.equal(revised.agreement2027.fields.projectApprovalDate, ''); assert.equal(revised.approvedAt, undefined);
 assert.deepEqual(revised.terms, original.terms); assert.deepEqual(revised.agreement2027.openingSpecifications[0], original.agreement2027.openingSpecifications[0]);
 assert.equal(revised.agreement2027.openingSpecifications[1].openingId, 'added-opening'); assert.deepEqual(original, snapshot);
});

test('sequential additions build on latest signed scope and preserve saved discounts', () => {
 const old = source(); old.discount = { percent: 5, subtotal: old.total, amount: old.total / 20 }; old.total -= old.discount.amount;
 const first = appendContractScope(old, extra(), 'sales', time);
 assert.equal(first.total, 1710000); assert.equal(first.discount.amount, 90000);
 const second = appendContractScope(first, quote([opening('third-opening', 100000)]), 'sales', time);
 assert.equal(second.total, 1805000); assert.equal(second.version, 4); assert.equal(second.lines.length, 3);
});

test('reject duplicate openings, incorrect saved totals, malformed extras and TBD additions', () => {
 assert.throws(() => appendContractScope(source(), quote([opening('original-opening', 1)]), 'sales', time), /new openings/);
 const wrong = source(); wrong.total += 1; assert.throws(() => appendContractScope(wrong, extra(), 'sales', time), /saved contract total/);
 const invalid = extra(); invalid.total += 1; assert.throws(() => appendContractScope(source(), invalid, 'sales', time), /added scope total/);
 const pending = extra(); pending.lines[0].opening.opening_type = 'Skylight'; pending.lines[0].system.pricePending = true;
 assert.throws(() => appendContractScope(source(), pending, 'sales', time), /skylight prices|Invalid quotation amount/);
});
