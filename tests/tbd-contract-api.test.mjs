import assert from 'node:assert/strict';
import test from 'node:test';
import { typeScriptModules } from './helpers/load-typescript-module.mjs';

const models = typeScriptModules();
const { buildAgreement2027Snapshot, emptyAgreement2027Fields } = models('lib/contracts/agreement2027');
const { agreement2027Terms } = models('lib/contracts/agreement2027Content');
const { hyberedPaymentSchedules } = models('lib/contracts/hybered');
const { skylightCharge } = models('lib/workflow/pricing');
const projectId = '11111111-1111-4111-8111-111111111111';
const actorId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const serviceId = '3b0deb11-c9fe-4c2b-874f-e6af96408508';
const pending = () => ({ id: serviceId, name: 'اعمال هيكل وتركيب', unit: 'sqm', rate: 70000,
 quantity: null, total: null, quantityPending: true });
const at = '2026-12-14T09:00:00Z';

function quotation({ quantity = true, sky = false, known = true } = {}) {
 const lines = known ? ['Window', 'Curtain Wall'].map((type, index) => ({
  opening: { id: `known-${index}`, opening_type: type, opening_direction: type === 'Window' ? 'Sliding' : null,
   floor: 'GF', room: 'Office', width: 200, height: 100, quantity: 1 }, area: 2,
  system: { id: `system-${index}`, name: type, unit: 'sqm', rate: 50000, quantity: 2, total: 100000 },
  glass: null, extras: [], total: 100000,
 })) : [];
 if (sky) {
  const opening = { id: '22222222-2222-4222-8222-222222222222', opening_type: 'Skylight',
   opening_direction: null, floor: 'Roof', room: 'Roof', width: 200, height: 100, quantity: 1 };
  lines.push({ opening, system: skylightCharge(opening), glass: null, extras: [], area: 2, total: 0 });
 }
 return { lines, additionalItems: [], ...(quantity ? { pendingQuantityItems: [pending()] } : {}),
  version: 2, referenceCopy: 3, total: known ? 200000 : 0, currency: 'IQD', createdAt: at, preparedBy: actorId };
}

function fixture({ quote = quotation(), stage = 'approved', role = 'Indoor Sales', quotationAccess,
 flowPatch = {}, projectPatch = {}, response = null, rpcError = null } = {}) {
 const project = { id: projectId, project_number: 'KH-202612-4052', reference_scheme: 'shared-v1',
  project_name: 'Contract fixture', address: 'Baghdad', branch: 'Karkh', governorate: null,
  sales_status: 'quotation_approved', additional_openings_state: null, ...projectPatch };
 const flow = { project_id: projectId, revision: 4, stage, quotation: quote, contract: null,
  signed_at: null, evidence: null, accepted_at: null, accepted_by: null, ...flowPatch };
 const calls = [], reads = [], snapshots = [];
 const admin = {
  from(table) {
   reads.push(table);
   assert.equal(table, 'sales_workflows', 'Frozen office and quote require no employee/catalog lookup.');
   return { select() { return this; }, eq() { return this; }, async maybeSingle() { return { data: flow, error: null }; } };
  },
  async rpc(name, args) {
   calls.push({ name, args: structuredClone(args) });
   return { data: { ...structuredClone(flow), stage: 'contract', contract: { ...args.p_payload, quotation: structuredClone(flow.quotation) } }, error: rpcError };
  },
 };
 const load = typeScriptModules({
  'next/server': { NextResponse: { json: (body, options) => ({ body, status: options?.status ?? 200 }) } },
  '@/lib/workflow/access': { salesProject: async () => response ? { response } : {
   admin, auth: { role, user: { id: actorId } }, project, quotationAccess,
  } },
  '@/lib/contracts/uploadedTerms': {},
  '@/lib/contracts/agreement2027Server': { agreement2027Terms,
   async loadAgreement2027Snapshot(_admin, id, trustedQuote, template, actor) {
    assert.equal(_admin, admin); assert.equal(id, projectId); assert.equal(actor, actorId);
    snapshots.push(structuredClone(trustedQuote));
    const fields = emptyAgreement2027Fields(); fields.clientLegalName = 'Trusted client'; fields.clientClassification = 'فرد';
    return buildAgreement2027Snapshot(trustedQuote, template, fields);
   },
  },
 });
 const route = load('app/api/sales-flow/[projectId]/route');
 return { flow, project, calls, reads, snapshots,
  submit: (body = {}) => route.POST(new Request(`http://localhost:3003/api/sales-flow/${projectId}`, {
   method: 'POST', headers: { 'Content-Type': 'application/json' },
   body: JSON.stringify({ action: 'contract', revision: 4, template: 'residential', ...body }),
  }), { params: Promise.resolve({ projectId }) }),
 };
}

for (const template of ['residential', 'commercial', 'hybered']) {
 for (const [label, options] of [
  ['known work and quantity TBD', {}], ['quantity TBD only', { known: false }],
  ['known work and price TBD', { quantity: false, sky: true }],
  ['price TBD only', { quantity: false, sky: true, known: false }],
  ['both quantity and price TBD', { sky: true }],
 ]) {
  test(`${template}: creates a contract for ${label} using trusted terms and shared copy`, async () => {
   const x = fixture({ quote: quotation(options) }), before = structuredClone(x.flow);
   const result = await x.submit({ template, number: 'FORGED', referenceCopy: 99, total: 1,
    quotation: { total: 1, lines: [] }, agreement2027: { total: 1 }, terms: [], actor: 'FORGED' });
   assert.equal(result.status, 200, result.body.error);
   assert.equal(x.calls.length, 1);
   const { name, args } = x.calls[0], contract = args.p_payload;
   assert.equal(name, 'advance_sales_flow'); assert.equal(args.p_action, 'contract');
   assert.equal(args.p_actor, actorId); assert.equal(args.p_revision, 4);
   assert.equal(contract.number, 'KH-202612-4052-R3'); assert.equal(contract.referenceCopy, 3);
   assert.equal(contract.branch, 'Karkh'); assert.equal(contract.createdBy, actorId);
   assert.equal(contract.project.reference_scheme, 'shared-v1');
   assert.equal(contract.agreement2027.total, before.quotation.total);
   assert.deepEqual(contract.terms, agreement2027Terms(template));
   assert.deepEqual(x.snapshots, [before.quotation]);
   assert.deepEqual(result.body.flow.contract.quotation, before.quotation);
   if (template === 'hybered') assert.deepEqual(contract.agreement2027.paymentSchedules, hyberedPaymentSchedules(before.quotation));
   else assert.equal(contract.agreement2027.paymentSchedule.reduce((sum, row) => sum + row.amount, 0), before.quotation.total);
   assert.deepEqual(x.flow, before);
  });
 }
}

test('malformed and duplicate pending rows are rejected before document preparation or RPC', async () => {
 const changes = [
  quote => { quote.pendingQuantityItems = null; },
  quote => { quote.pendingQuantityItems[0].quantity = 0; },
  quote => { quote.pendingQuantityItems[0].total = 0; },
  quote => { quote.pendingQuantityItems[0].rate = 0; },
  quote => { quote.pendingQuantityItems.push(pending()); },
  quote => { quote.additionalItems.push({ ...pending(), quantity: 1, total: 70000 }); },
 ];
 for (const change of changes) {
  const quote = quotation(); change(quote);
  const x = fixture({ quote }), before = structuredClone(x.flow), result = await x.submit();
  assert.equal(result.status, 400); assert.equal(x.calls.length, 0); assert.equal(x.snapshots.length, 0);
  assert.deepEqual(x.flow, before);
 }
});

test('TBD does not bypass authentication, shared-price-only access, approval, stale revisions or measurement gates', async () => {
 const cases = [
  [{ response: { status: 401, body: { error: 'Sign in' } } }, {}, 401],
  [{ response: { status: 403, body: { error: 'No project access' } } }, {}, 403],
  [{ quotationAccess: 'prices' }, {}, 403],
  [{ stage: 'quotation' }, {}, 400],
  [{ flowPatch: { signed_at: at } }, {}, 400],
  [{ projectPatch: { sales_status: 'closed' } }, {}, 409],
  [{}, { revision: 3 }, 409],
  [{ projectPatch: { additional_openings_state: 'requested' } }, {}, 409],
 ];
 for (const [options, body, status] of cases) {
  const x = fixture(options), before = structuredClone(x.flow), result = await x.submit(body);
  assert.equal(result.status, status, result.body?.error);
  assert.equal(x.calls.length, 0); assert.equal(x.snapshots.length, 0); assert.deepEqual(x.flow, before);
 }
});

test('native contract rejection is surfaced without changing the saved quotation', async () => {
 const x = fixture({ rpcError: { message: 'Saved contract reference does not match the project.' } });
 const before = structuredClone(x.flow), result = await x.submit();
 assert.equal(result.status, 400); assert.match(result.body.error, /reference/);
 assert.equal(x.calls.length, 1); assert.deepEqual(x.flow, before);
});
