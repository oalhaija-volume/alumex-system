import assert from 'node:assert/strict';
import test from 'node:test';
import { typeScriptModules } from './helpers/load-typescript-module.mjs';

const load = typeScriptModules();
const { sharedProjectReference, sharedReferenceOffice, referenceCopyNumber, projectDocumentReference, documentReferenceCopy, contractReferenceCopy } = load('lib/projects/sharedReference');
const { formatWorkflowContractNumber, formatContractRevisionCandidate } = load('lib/contracts/numbering');
const { matchingSkylightReferenceCalculations, skylightQuotationReference } = load('lib/skylight-workflow/reference');
const base = 'KH-202612-4052';
const marked = { project_number: base, reference_scheme: 'shared-v1' };

test('the database marker is required to select shared numbering', () => {
  assert.equal(sharedProjectReference(marked), base);
  for (const reference_scheme of [null, undefined]) {
    const project = { project_number: base, reference_scheme };
    assert.equal(sharedProjectReference(project), null);
    assert.equal(projectDocumentReference(project, 8, 'SAVED-LEGACY-REFERENCE'), 'SAVED-LEGACY-REFERENCE');
  }
  assert.throws(() => sharedProjectReference({ ...marked, reference_scheme: 'unreviewed-scheme' }));
});

for (const [prefix, office] of [['KH', 'Karkh'], ['RA', 'Rasafa'], ['NAJ', 'Najaf']]) {
  test(`${prefix} freezes its office and shares the same base across document kinds`, () => {
    const project = { ...marked, project_number: `${prefix}-202612-4052` };
    assert.equal(sharedReferenceOffice(project), office);
    assert.equal(projectDocumentReference(project, 1, 'QT-LEGACY'), project.project_number);
    assert.equal(formatWorkflowContractNumber('Other current handler', project.project_number, 970,
      { scheme: project.reference_scheme, copy: 1 }), project.project_number);
    assert.equal(projectDocumentReference(project, 2, 'QT-LEGACY'), `${project.project_number}-R2`);
    assert.equal(formatWorkflowContractNumber('Other current handler', project.project_number, 971,
      { scheme: project.reference_scheme, copy: 2 }), `${project.project_number}-R2`);
  });
}

test('invalid marked bases and copy values fail closed', () => {
  for (const project_number of ['PRJ-202612-4052', 'KH-PRJ-202612-4052-1', 'KH-202600-4052',
    'KH-202613-4052', 'KH-202612-4051', 'KH-202612-04052', 'KH-202612-4052-R2', 'KH-202612-9007199254740992']) {
    assert.throws(() => sharedProjectReference({ ...marked, project_number }), project_number);
  }
  for (const copy of [undefined, null, 0, -1, 1.5, '2', 2_147_483_648, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => referenceCopyNumber(base, copy));
  }
});

test('copies use the persisted copy counter rather than a workflow or document revision', () => {
  assert.equal(referenceCopyNumber(base, 1), base);
  assert.equal(referenceCopyNumber(base, 2), `${base}-R2`);
  assert.equal(referenceCopyNumber(base, 45), `${base}-R45`);
  assert.equal(referenceCopyNumber(base, 2_147_483_647), `${base}-R2147483647`);
  const original = { number: `${base}-R4`, referenceCopy: 4, project: { number: base, reference_scheme: 'shared-v1' } };
  const source = { ...original, number: `${base}-R8`, referenceCopy: 8 };
  assert.equal(formatContractRevisionCandidate(original, 1, source), source.number,
    'Only the native successful write may claim the next copy.');
  assert.throws(() => formatContractRevisionCandidate(original, 1, { ...source, number: `${base}-R7` }));
  assert.equal(documentReferenceCopy(marked, 8, 3), 8);
  assert.equal(contractReferenceCopy(source, 1), 8);
  assert.equal(contractReferenceCopy({ number: 'CT-LEGACY', project: { number: 'PRJ-1' } }, 1), 1);
  assert.throws(() => contractReferenceCopy({ ...source, referenceCopy: undefined }, 1));
});

test('legacy contract and quotation formats remain byte-for-byte compatible', () => {
  assert.equal(formatWorkflowContractNumber('Karkh', 'PRJ-202612-4052', 9), 'KH-PRJ-202612-4052-9');
  assert.equal(formatWorkflowContractNumber('Rasafa', 'PRJ-202612-4053', 7), 'RA-PRJ-202612-4053-7');
  assert.equal(formatWorkflowContractNumber('Najaf', 'PRJ-202612-4054', 4), 'NAJ-PRJ-202612-4054-4');
  const legacy = { number: 'CT-PRJ-202611-0038-9', project: { number: 'PRJ-202611-0038' } };
  assert.equal(formatContractRevisionCandidate(legacy, 2), 'CT-PRJ-202611-0038-9-R2');
  for (const reference of ['QT-PRJ-202611-0038-R1', 'QT-PRJ-202611-0038-1', 'QT-PRJ-202611-0038-R2-A1']) {
    assert.equal(projectDocumentReference({ project_number: 'PRJ-202611-0038' }, 3, reference), reference);
  }
});

test('independent skylight quotations reuse saved calculation copies without allocating on read', () => {
  const jobs = [{ reference_copy: 2 }, { reference_copy: 8 }, { reference_copy: null }];
  const before = structuredClone(jobs);
  assert.deepEqual(skylightQuotationReference(marked, jobs, 4), { reference: `${base}-R8`, referenceCopy: 8 });
  assert.deepEqual(skylightQuotationReference(marked, [{ reference_copy: 3 }], 4), { reference: `${base}-R4`, referenceCopy: 4 });
  assert.deepEqual(skylightQuotationReference(marked, [], 1), { reference: base, referenceCopy: 1 });
  assert.deepEqual(skylightQuotationReference(marked, [], 4), { reference: `${base}-R4`, referenceCopy: 4 });
  assert.deepEqual(skylightQuotationReference({ project_number: 'PRJ-202612-4052' }, jobs), { reference: 'SQ-PRJ-202612-4052' });
  assert.deepEqual(jobs, before);
  assert.throws(() => skylightQuotationReference(marked, [{ reference_copy: -1 }]));
  assert.throws(() => skylightQuotationReference(marked, jobs, 0));
  assert.throws(() => skylightQuotationReference(marked, jobs, '99'));
});

test('removed or changed skylight calculations cannot change the current quotation reference', () => {
  const { skylightCharge } = load('lib/workflow/pricing');
  const opening = { id: '33333333-3333-4333-8333-333333333333', floor: 'Roof', room: 'Atrium',
    width: 400, height: 300, quantity: 2, opening_type: 'Skylight', opening_direction: null };
  const quotation = { lines: [{ opening, system: skylightCharge(opening, undefined), glass: null, extras: [], total: 0 }] };
  const jobs = [{ opening_id: opening.id, opening_snapshot: structuredClone(opening), reference_copy: 8 },
    { opening_id: '44444444-4444-4444-8444-444444444444', opening_snapshot: opening, reference_copy: 99 },
    { opening_id: opening.id, opening_snapshot: { ...opening, width: 500 }, reference_copy: 100 }];
  const matching = matchingSkylightReferenceCalculations(quotation, jobs);
  assert.equal(matching.length, 1);
  assert.deepEqual(skylightQuotationReference(marked, matching), { reference: `${base}-R8`, referenceCopy: 8 });
});

function contractFixture({ scheme = 'shared-v1', projectNumber = 'RA-202612-4053', copy = 3, handlerBranch = 'Karkh' } = {}) {
  const calls = [], reads = [];
  const project = { id: '11111111-1111-4111-8111-111111111111', project_number: projectNumber,
    reference_scheme: scheme, project_name: 'Synthetic reference project', branch: 'Karkh', governorate: null,
    sales_status: 'quotation_approved', address: 'Synthetic address', additional_openings_state: null };
  const quotation = { referenceCopy: copy, version: 2, lines: [], total: 500000, currency: 'IQD',
    createdAt: '2026-12-14T09:00:00Z', preparedBy: 'original-author' };
  const flow = { project_id: project.id, revision: 97, stage: 'approved', quotation, contract: null,
    evidence: null, signed_at: null, accepted_at: null, accepted_by: null };
  const before = structuredClone({ project, flow });
  const admin = {
    from(table) {
      reads.push(table);
      return { select() { return this; }, eq() { return this; },
        maybeSingle: async () => ({ data: flow, error: null }),
        single: async () => ({ data: { branch: handlerBranch }, error: null }) };
    },
    rpc: async (name, input) => { calls.push({ name, input }); return { data: flow, error: null }; },
  };
  const route = typeScriptModules({
    'next/server': { NextResponse: { json: (body, options) => Response.json(body, options) } },
    '@/lib/workflow/access': { salesProject: async () => ({ admin, project, quotationAccess: 'full',
      auth: { role: 'Indoor Sales', user: { id: '22222222-2222-4222-8222-222222222222' }, profile: { branch: handlerBranch } } }) },
    '@/lib/contracts/uploadedTerms': {}, '@/lib/workflow/pricing': {},
    '@/lib/workflow/quotationOpenings': {}, '@/lib/workflow/projectPricing': {},
    '@/lib/quotations/catalogSpecificationSelection': {}, '@/lib/workflow/openingSizeChanges': {},
    '@/lib/contracts/agreement2027Server': {
      loadAgreement2027Snapshot: async () => ({ fields: { clientLegalName: 'Synthetic client', directPhone: '', clientClassification: 'فرد' } }),
      agreement2027Terms: () => [{ title: 'Synthetic clause', text: 'Synthetic clause' }],
    },
  })('app/api/sales-flow/[projectId]/route');
  const submit = body => route.POST(new Request(`http://localhost:3003/api/sales-flow/${project.id}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'contract', template: 'residential', revision: 97, ...body }),
  }), { params: Promise.resolve({ projectId: project.id }) });
  return { submit, calls, reads, project, flow, before };
}

test('the contract API inherits the approved quote copy and frozen office, ignoring forged numbering hints', async () => {
  const x = contractFixture();
  const response = await x.submit({ number: 'FORGED', referenceCopy: 800, reference_scheme: null, branch: 'Najaf' });
  assert.equal(response.status, 200);
  assert.equal(x.calls.length, 1);
  assert.equal(x.calls[0].name, 'advance_sales_flow');
  const saved = x.calls[0].input.p_payload;
  assert.equal(saved.number, 'RA-202612-4053-R3');
  assert.equal(saved.referenceCopy, 3);
  assert.equal(saved.branch, 'Rasafa');
  assert.equal(saved.project.number, 'RA-202612-4053');
  assert.equal(saved.project.reference_scheme, 'shared-v1');
  assert.equal(x.reads.includes('profiles'), false, 'Another handler cannot relabel the frozen issuing office.');
  assert.deepEqual({ project: x.project, flow: x.flow }, x.before);
});

test('the original contract has the exact project base without an R1 or document prefix', async () => {
  const x = contractFixture({ copy: 1 });
  assert.equal((await x.submit()).status, 200);
  assert.equal(x.calls[0].input.p_payload.number, 'RA-202612-4053');
});

test('unmarked historical projects retain employee-office and workflow-revision numbering', async () => {
  const x = contractFixture({ scheme: null, projectNumber: 'PRJ-202612-4053' });
  assert.equal((await x.submit()).status, 200);
  assert.equal(x.calls[0].input.p_payload.number, 'KH-PRJ-202612-4053-97');
  assert.equal(x.calls[0].input.p_payload.referenceCopy, undefined);
  assert.equal(x.calls[0].input.p_payload.project.reference_scheme, undefined);
  assert.equal(x.reads.includes('profiles'), true);
});

test('a shared contract cannot use client input to repair missing or corrupt saved copy metadata', async () => {
  const x = contractFixture({ copy: null });
  const response = await x.submit({ referenceCopy: 1 });
  assert.equal(response.status, 400);
  assert.deepEqual(x.calls, []);
});

test('a shared engineer quotation remains a verifiable accepted price when appended to signed scope', () => {
  const { buildSkylightQuotationAddition } = load('lib/contracts/skylightQuotationAddition');
  const { skylightCharge, acceptedSkylightQuotationCharge, hasPendingSkylightPrices } = load('lib/workflow/pricing');
  const opening = { id: '33333333-3333-4333-8333-333333333333', floor: 'Roof', room: 'Atrium',
    width: 400, height: 300, quantity: 2, opening_type: 'Skylight', opening_direction: null };
  const quotation = { referenceCopy: 2, version: 2, currency: 'IQD', total: 600000,
    createdAt: '2026-12-14T09:00:00Z', preparedBy: 'original-author', skylightsPricedSeparately: true,
    lines: [{ opening, system: skylightCharge(opening, undefined), glass: null, extras: [], area: 24, total: 0 }],
    additionalItems: [{ id: 'window', name: 'Alumex', unit: 'sqm', quantity: 12, rate: 50000, total: 600000 }] };
  const source = { number: `${base}-R2`, referenceCopy: 2, quotation, createdAt: quotation.createdAt,
    project: { number: base, reference_scheme: 'shared-v1', name: 'Synthetic project', address: '' },
    client: { name: 'Synthetic client', mobile: null }, terms: [{ title: 'Delivery', text: 'Saved clause' }] };
  const calculations = [{ id: '44444444-4444-4444-8444-444444444444', project_id: '11111111-1111-4111-8111-111111111111',
    opening_id: opening.id, reference_copy: 8, status: 'completed', revision: 2, request_cycle: 1,
    opening_snapshot: structuredClone(opening), selling_price_iqd: 100000, completed_at: quotation.createdAt }];
  const input = { source, currentQuotation: quotation, calculations,
    expectedVersions: [{ id: calculations[0].id, revision: 2, requestCycle: 1 }], projectId: calculations[0].project_id,
    signerName: 'Synthetic signer', confirmed: true, reference: `${base}-R8`, actorId: 'author',
    createdAt: quotation.createdAt, number: source.number };
  const before = structuredClone(input);
  const result = buildSkylightQuotationAddition(input);
  const accepted = acceptedSkylightQuotationCharge(result.quotation, opening);
  assert.equal(accepted.total, 200000);
  assert.equal(accepted.skylightQuotationAcceptance.quotationReference, `${base}-R8`);
  assert.equal(accepted.skylightQuotationAcceptance.referenceScheme, 'shared-v1');
  assert.equal(accepted.skylightQuotationAcceptance.referenceBase, base);
  assert.equal(hasPendingSkylightPrices(result.quotation), false);
  assert.deepEqual(input, before);
  const forged = structuredClone(result.quotation);
  forged.additionalItems.find(item => item.id.startsWith('skylight-quotation:')).skylightQuotationAcceptance.referenceCopy = 9;
  assert.equal(acceptedSkylightQuotationCharge(forged, opening), undefined);
  assert.throws(() => buildSkylightQuotationAddition({ ...input, reference: `SQ-${base}` }), /Reload the skylight quotation/);
});
