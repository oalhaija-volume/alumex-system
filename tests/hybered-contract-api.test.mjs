import assert from 'node:assert/strict';
import test from 'node:test';
import { typeScriptModules } from './helpers/load-typescript-module.mjs';

const models = typeScriptModules();
const { buildAgreement2027Snapshot, emptyAgreement2027Fields, normalizeAgreement2027Fields } = models('lib/contracts/agreement2027');
const { agreement2027Terms } = models('lib/contracts/agreement2027Content');
const { hyberedPaymentSchedules, hyberedPaymentStages } = models('lib/contracts/hybered');
const projectId = '11111111-1111-4111-8111-111111111111';
const actorId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const createdAt = '2026-12-01T08:00:00Z';
const signedAt = '2026-12-02T08:00:00Z';

function line(id, type, total) {
 return { opening: { id, floor: 'F1', room: 'Office', width: 200, height: 100, quantity: 1,
  opening_type: type, opening_direction: type === 'Window' ? 'Sliding' : null },
  system: { id: `${id}-system`, name: type === 'Curtain Wall' ? 'Curtain Wall' : 'Alumex System',
   unit: 'sqm', rate: total / 2, quantity: 2, total }, glass: null, extras: [], area: 2, total };
}
function quotation(residential = 2_000_000, commercial = 1_000_000) {
 return { lines: [...(residential ? [line('sliding-opening', 'Window', residential)] : []),
  ...(commercial ? [line('curtain-opening', 'Curtain Wall', commercial)] : [])], additionalItems: [],
  version: 2, total: residential + commercial, currency: 'IQD', createdAt, preparedBy: 'original-sales' };
}
function contract(quote = quotation(), template = 'hybered') {
 const fields = emptyAgreement2027Fields();
 fields.clientLegalName = 'Trusted Fixture Client'; fields.ownerName = 'Manual owner'; fields.directPhone = '';
 fields.specialInstructions = 'Retain manually reviewed instructions';
 const agreement = buildAgreement2027Snapshot(quote, template, fields);
 return { template, number: 'RS-PRJ-FIXTURE-3', branch: 'Rasafa', createdAt, createdBy: 'original-sales',
  quotation: structuredClone(quote), terms: agreement2027Terms(template, 45), agreement2027: agreement,
  project: { name: 'Saved project', number: 'PRJ-FIXTURE', branch: 'Rasafa', address: 'Baghdad' },
  client: { name: fields.clientLegalName, mobile: null, client_type: 'individual' } };
}
const valueAt = (row, expression) => expression.includes('->')
 ? expression.replaceAll('->>', '->').split('->').reduce((value, key) => value?.[key], row)
 : expression.split('.').reduce((value, key) => value?.[key], row);
function columnList(columns) {
 const fields = []; let depth = 0, start = 0;
 for (let index = 0; index < columns.length; index++) {
  if (columns[index] === '(') depth++;
  if (columns[index] === ')') depth--;
  if (columns[index] === ',' && !depth) { fields.push(columns.slice(start, index)); start = index + 1; }
 }
 fields.push(columns.slice(start)); return fields;
}
function projectColumns(row, columns) {
 if (!columns || columns === '*') return structuredClone(row);
 return Object.fromEntries(columnList(columns).map(field => {
  const colon = field.indexOf(':'), name = colon < 0 ? field : field.slice(0, colon);
  const expression = colon < 0 ? field : field.slice(colon + 1);
  return [name, structuredClone(expression.includes('!inner(') ? row[name] : valueAt(row, expression))];
 }));
}

function transport(tables, calls = []) {
 const reads = [];
 const admin = { from(table) {
  assert.ok(Object.hasOwn(tables, table), `Unexpected database table ${table}`);
  const predicates = [], orders = []; let columns = '*', start = 0, end = Infinity, single = false;
  const query = {
   select(value) { columns = value; return this; },
   eq(key, value) { predicates.push(row => valueAt(row, key) === value); return this; },
   is(key, value) { predicates.push(row => valueAt(row, key) === value); return this; },
   in(key, values) { predicates.push(row => values.includes(valueAt(row, key))); return this; },
   not(key, operation, value) { assert.equal(operation, 'is'); assert.equal(value, null); predicates.push(row => valueAt(row, key) != null); return this; },
   neq(key, value) { predicates.push(row => valueAt(row, key) !== (value === 'null' ? null : value)); return this; },
   lte(key, value) { predicates.push(row => valueAt(row, key) <= value); return this; },
   order(key, options = {}) { orders.push([key, options.ascending !== false]); return this; },
   range(from, to) { start = from; end = to; return this; },
   maybeSingle() { single = true; return this; },
   single() { single = true; return this; },
   then(resolve, reject) {
    const rows = tables[table].filter(row => predicates.every(predicate => predicate(row))).sort((a, b) => {
     for (const [key, ascending] of orders) { const result = String(valueAt(a, key)).localeCompare(String(valueAt(b, key))); if (result) return result * (ascending ? 1 : -1); }
     return 0;
    }).slice(start, end + 1).map(row => projectColumns(row, columns));
    reads.push({ table, columns, start, end, count: rows.length });
    return Promise.resolve({ data: single ? rows[0] ?? null : rows, error: null }).then(resolve, reject);
   },
  };
  return query;
 }, async rpc(name, args) {
  calls.push({ name, args: structuredClone(args) });
  return { data: { ...structuredClone(tables.sales_workflows[0]), revision: args.p_revision + 1 }, error: null };
 } };
 return { admin, reads };
}

function apiFixture({ kind = 'residential', stage = 'approved', quote = quotation(), flowPatch = {}, sitePatch = {} } = {}) {
 const flow = { project_id: projectId, revision: 4, stage, quotation: structuredClone(quote),
  contract: stage === 'contract' ? contract(quote, kind) : null, evidence: null, signed_at: null,
  accepted_at: null, accepted_by: null, ...flowPatch };
 const site = { id: projectId, client_id: 'fixture-client', project_number: 'PRJ-FIXTURE', project_name: 'Saved project',
  address: 'Baghdad', branch: 'Rasafa', governorate: null, sales_status: stage === 'contract' ? 'contract_generated' : 'quotation_approved',
  additional_openings_state: null, ...sitePatch };
 const calls = [], sourceReads = [];
 const { admin, reads } = transport({ sales_workflows: [flow], profiles: [{ id: actorId, branch: 'Rasafa' }] }, calls);
 const load = typeScriptModules({
  'next/server': { NextResponse: { json: (body, options) => ({ body, status: options?.status ?? 200 }) } },
  '@/lib/workflow/access': { salesProject: async () => ({ admin, auth: { role: 'Indoor Sales', user: { id: actorId } }, project: site }) },
  '@/lib/contracts/uploadedTerms': { uploadedContractTerms: () => { throw new Error('A 2027 fixture must use its saved terms.'); } },
  '@/lib/contracts/numbering': { formatWorkflowContractNumber: (branch, number, revision) => `${branch}-${number}-${revision}` },
  '@/lib/auth/projectBranchAccess': { effectiveProjectBranch: project => project.branch },
  '@/lib/contracts/agreement2027Server': { normalizeAgreement2027Fields, agreement2027Terms,
   loadAgreement2027Snapshot: async (_admin, id, trustedQuote, requestedKind, actor) => {
    assert.equal(_admin, admin); assert.equal(id, projectId); assert.equal(actor, actorId);
    sourceReads.push({ quotation: structuredClone(trustedQuote), kind: requestedKind });
    const fields = emptyAgreement2027Fields(); fields.clientLegalName = 'Trusted Fixture Client'; fields.directPhone = 'fixture-phone'; fields.clientClassification = 'فرد';
    return buildAgreement2027Snapshot(trustedQuote, requestedKind, fields);
   } },
 });
 const route = load('app/api/sales-flow/[projectId]/route');
 return { flow, site, calls, sourceReads, reads,
  submit: body => route.POST(new Request(`http://localhost:3003/api/sales-flow/${projectId}`, {
   method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision: 4, ...body }),
  }), { params: Promise.resolve({ projectId }) }) };
}

test('Hybered generation uses only the trusted approved quote and server source facts', async () => {
 const x = apiFixture(), original = structuredClone(x.flow);
 const result = await x.submit({ action: 'contract', template: 'hybered', total: 1, actor: 'FORGED',
  quotation: { total: 1, lines: [] }, terms: [{ title: 'FORGED', text: 'FORGED' }],
  client: { name: 'FORGED' }, paymentSchedules: [], agreement2027: { total: 1, paymentSchedules: [] } });
 assert.equal(result.status, 200); assert.equal(x.calls.length, 1);
 assert.deepEqual(x.sourceReads, [{ quotation: original.quotation, kind: 'hybered' }]);
 const { name, args } = x.calls[0], payload = args.p_payload;
 assert.equal(name, 'advance_sales_flow'); assert.equal(args.p_action, 'contract'); assert.equal(args.p_actor, actorId); assert.equal(args.p_revision, 4);
 assert.equal(payload.template, 'hybered'); assert.equal(payload.agreement2027.total, 3_000_000);
 assert.deepEqual(payload.agreement2027.paymentSchedules, hyberedPaymentSchedules(original.quotation));
 assert.deepEqual(payload.agreement2027.paymentSchedules.map(group => group.stages.map(stage => stage.amount)), [[1_000_000, 1_000_000], [300_000, 300_000, 350_000, 50_000]]);
 assert.deepEqual(payload.agreement2027.paymentSchedule, []); assert.equal(payload.client.name, 'Trusted Fixture Client');
 assert.equal(payload.branch, 'Rasafa'); assert.equal(payload.createdBy, actorId); assert.equal(payload.terms.length, 19);
 assert.deepEqual(payload.terms, agreement2027Terms('hybered')); assert.deepEqual(x.flow, original);
 assert.equal(x.reads.some(read => read.table === 'product_price_settings'), false);
});

test('an unsigned 2027 contract can change into Hybered without replacing its reviewed facts or other clauses', async () => {
 const x = apiFixture({ stage: 'contract' });
 x.flow.contract.terms[14].text = 'مدة تنفيذ المشروع للمراحل الجاهزة هي (45) خمسة وأربعون يوم عمل وفق الشروط المحفوظة.';
 x.flow.contract.terms[5].text = 'Previously reviewed special clause.';
 const before = structuredClone(x.flow);
 const result = await x.submit({ action: 'change-contract-template', template: 'hybered', confirmed: true,
  quotation: { total: 1 }, agreement2027: { total: 1, fields: { ownerName: 'FORGED' } } });
 assert.equal(result.status, 200); assert.equal(x.calls.length, 1);
 const { name, args } = x.calls[0]; assert.equal(name, 'update_agreement_contract'); assert.equal(args.p_template, 'hybered');
 assert.deepEqual(args.p_agreement, { ...before.contract.agreement2027, paymentSchedule: [], paymentSchedules: hyberedPaymentSchedules(before.quotation) });
 assert.deepEqual(args.p_terms.filter((_, index) => index !== 2), before.contract.terms.filter((_, index) => index !== 2));
 assert.deepEqual(args.p_terms[2], agreement2027Terms('hybered')[2]);
 assert.deepEqual(args.p_agreement.fields, before.contract.agreement2027.fields); assert.deepEqual(x.flow, before);
});

for (const target of ['residential', 'commercial']) test(`changing Hybered to ${target} removes split schedules and applies one current policy`, async () => {
 const x = apiFixture({ stage: 'contract', kind: 'hybered', quote: quotation(0, 2) });
 const before = structuredClone(x.flow);
 const result = await x.submit({ action: 'change-contract-template', template: target, confirmed: true });
 assert.equal(result.status, 200);
 const args = x.calls[0].args; assert.equal(args.p_template, target); assert.equal(Object.hasOwn(args.p_agreement, 'paymentSchedules'), false);
 assert.deepEqual(args.p_agreement.paymentSchedule, hyberedPaymentStages(2, target));
 assert.ok(args.p_agreement.paymentSchedule.every(stage => stage.amount >= 0));
 assert.equal(args.p_agreement.paymentSchedule.reduce((sum, stage) => sum + stage.amount, 0), 2);
 assert.deepEqual(args.p_terms.filter((_, index) => index !== 2), before.contract.terms.filter((_, index) => index !== 2));
 assert.deepEqual(args.p_agreement.fields, before.contract.agreement2027.fields); assert.deepEqual(x.flow, before);
});

test('Hybered supplementary details preserve both scoped payment schedules and all issued terms', async () => {
 const x = apiFixture({ stage: 'contract', kind: 'hybered' }), before = structuredClone(x.flow);
 const details = { ...emptyAgreement2027Fields(), ownerName: 'Updated manual owner', directPhone: '' };
 const result = await x.submit({ action: 'save-contract-details', confirmed: true, details, paymentSchedules: [] });
 assert.equal(result.status, 200);
 const args = x.calls[0].args; assert.equal(args.p_template, 'hybered'); assert.equal(args.p_agreement.fields.ownerName, details.ownerName);
 assert.deepEqual({ ...args.p_agreement, fields: before.contract.agreement2027.fields }, before.contract.agreement2027);
 assert.deepEqual(args.p_terms, before.contract.terms); assert.deepEqual(x.flow, before);
});

for (const action of ['change-contract-template', 'save-contract-details']) {
 for (const field of ['signed_at', 'evidence', 'accepted_at', 'accepted_by']) test(`${action} rejects immutable Hybered state ${field}`, async () => {
  const x = apiFixture({ stage: 'contract', kind: 'hybered', flowPatch: { [field]: field === 'evidence' ? { method: 'hard_copy' } : 'saved-value' } });
  const result = await x.submit({ action, template: 'commercial', confirmed: true, details: emptyAgreement2027Fields() });
  assert.equal(result.status, 409); assert.match(result.body.error, /Signed contracts cannot be changed/); assert.deepEqual(x.calls, []);
 });
 test(`${action} requires a current workflow revision and explicit confirmation`, async () => {
  const x = apiFixture({ stage: 'contract', kind: 'hybered' });
  const body = { action, template: 'commercial', confirmed: true, details: emptyAgreement2027Fields() };
  assert.equal((await x.submit({ ...body, revision: 3 })).status, 409);
  const unconfirmed = await x.submit({ ...body, confirmed: false });
  assert.equal(unconfirmed.status, 400); assert.match(unconfirmed.body.error, /Confirm/); assert.deepEqual(x.calls, []);
 });
}

function financeFixture(originalContract = contract(), revisions = []) {
 const workflow = { project_id: projectId, revision: 5, stage: 'operations', signed_at: signedAt, accepted_at: signedAt,
  quotation: structuredClone(originalContract.quotation), contract: structuredClone(originalContract), evidence: { method: 'digital', signer: 'Fixture signer' },
  project: { id: projectId, project_number: 'PRJ-FIXTURE', project_name: 'Saved project', branch: 'Rasafa',
   archived_at: null, sales_status: 'transferred_to_operations', status: 'Operations' } };
 const tables = { sales_workflows: [workflow], contract_document_revisions: revisions,
  finance_first_payments: [], finance_first_payment_exceptions: [], finance_payment_exception_requests: [], finance_project_payments: [], profiles: [] };
 const { admin } = transport(tables);
 const load = typeScriptModules({ 'server-only': {}, 'next/server': { NextResponse: { json: () => { throw new Error('No response transport is needed.'); } } },
  '@/lib/auth/adminServer': { requireRole: () => { throw new Error('No employee authentication is needed in this fixture.'); } },
  '@/lib/supabase/admin': { createAdminClient: () => { throw new Error('Use the isolated fixture transport.'); } },
  '@/lib/supabase/config': { hasSupabaseServiceRoleKey: () => false } });
 const finance = load('lib/finance/server');
 const actor = { id: actorId, role: 'CFO', name: 'Fixture finance employee', branch: null };
 return { workflow, tables, queue: () => finance.loadFinanceQueue(admin, actor), detail: () => finance.loadFinanceProject(admin, actor, projectId) };
}

for (const [residential, commercial, count] of [[2_000_000, 1_000_000, 6], [3_000_000, 0, 2], [0, 3_000_000, 4]]) {
 test(`Finance reads ${count} installments from actual Hybered groups in queue and project detail`, async () => {
  const x = financeFixture(contract(quotation(residential, commercial))), before = structuredClone(x.tables);
  const queue = await x.queue(), detail = await x.detail();
  assert.equal(queue.projects[0].balance.installmentCount, count); assert.equal(detail.project.balance.installmentCount, count);
  assert.equal(queue.projects[0].contractTotal, 3_000_000); assert.deepEqual(detail.contract.agreement2027.paymentSchedules, hyberedPaymentSchedules(quotation(residential, commercial)));
  assert.deepEqual(x.tables, before, 'Finance must not rewrite the saved signed agreement.');
 });
}

test('Finance overlays signed Hybered scope groups and installment counts while keeping pending additions separate', async () => {
 const original = contract(quotation(2_000_000, 0));
 const signed = contract(quotation(2_000_000, 1_000_000)); signed.number = `${original.number}-R1`;
 const pendingQuote = structuredClone(signed.quotation);
 pendingQuote.lines.push(line('additional-curtain-opening', 'Curtain Wall', 1_000_000)); pendingQuote.total += 1_000_000;
 const pending = contract(pendingQuote); pending.number = `${original.number}-R2`;
 const revisions = [
  { project_id: projectId, document_revision: 1, revision_reason: 'scope_addition', status: 'signed', superseded_at: null,
   signed_at: signedAt, evidence: { method: 'digital', signer: 'Fixture signer' }, contract: signed },
  { project_id: projectId, document_revision: 2, revision_reason: 'scope_addition', status: 'approved', superseded_at: null,
   signed_at: null, evidence: null, contract: pending },
 ];
 const x = financeFixture(original, revisions), before = structuredClone(x.tables);
 const queue = await x.queue(), detail = await x.detail();
 assert.equal(queue.projects[0].balance.installmentCount, 6); assert.equal(queue.projects[0].contractTotal, 3_000_000);
 assert.equal(queue.projects[0].balance.originalTotal, 2_000_000); assert.equal(queue.projects[0].balance.addedCost, 1_000_000);
 assert.equal(queue.projects[0].balance.pendingAddedCost, 1_000_000);
 assert.equal(detail.project.balance.installmentCount, 6); assert.equal(detail.documentRevision, 1); assert.equal(detail.contract.number, signed.number);
 assert.deepEqual(detail.contract.agreement2027.paymentSchedules, signed.agreement2027.paymentSchedules);
 assert.deepEqual(x.tables, before);
});
