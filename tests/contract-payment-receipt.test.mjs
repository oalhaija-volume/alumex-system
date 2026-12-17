import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const projectId = '11111111-1111-4111-8111-111111111111';
const actorId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const timestamp = '2026-12-05T08:00:00Z';
const noReceipt = { status: 'unconfirmed', receipt: null };
const unavailable = { status: 'unavailable', receipt: null };

function fixture({ quotationAccess = 'full', denied = null, flowPatch = {}, receiptPatch = {}, receiptMissing = false, receiptError = null, receiptThrows = false, overviewRole = 'Admin', payments } = {}) {
  const reads = [];
  const flow = { project_id: projectId, revision: 9, stage: 'operations', signed_at: timestamp, evidence: { method: 'hard_copy', signer: 'Client' },
    quotation: { total: 8000000, currency: 'IQD', lines: [] },
    contract: { number: 'KAR-PRJ-1-2', quotation: { total: 8000000, currency: 'IQD', lines: [] },
      agreement2027: { paymentSchedule: [{ percent: 100, amount: 8000000 }], fields: { advancePaidDate: '2026-12-01' } } }, ...flowPatch };
  const receipt = { project_id: projectId, amount: '2500000.50', currency: 'IQD', confirmed_at: timestamp,
    contract_number: 'KAR-PRJ-1-2', source_workflow_revision: 8, confirmed_by: 'PRIVATE_FINANCE_EMPLOYEE', ...receiptPatch };
  const project = { id: projectId, client_id: 'client', project_number: 'PRJ-1', project_name: 'Project', sales_status: 'transferred_to_operations' };
  const admin = { from(table) {
    assert.ok(['sales_workflows', 'openings', 'product_price_settings', 'clients', 'quotation_revisions', 'opening_size_history', 'finance_first_payments', 'finance_project_payments', 'client_contacts', 'measurement_completion_reports', 'field_sync_receipts', 'profiles'].includes(table), table);
    const read = { table, columns: null, filters: [] }; reads.push(read);
    const query = {
      select(columns) { read.columns = columns; return this; },
      eq(key, value) { read.filters.push([key, value]); return this; },
      or() { return this; }, in() { return this; }, range() { return this; },
      order() { return this; }, single() { return this; }, maybeSingle() { return this; },
      then(resolve, reject) {
        if (table === 'finance_first_payments' && receiptThrows) return Promise.reject(Error('Finance unavailable')).then(resolve, reject);
        const data = table === 'sales_workflows' ? flow : table === 'clients' ? { name: 'Client', mobile: null, client_type: 'individual' }
          : table === 'finance_first_payments' ? receiptMissing ? null : receipt : table === 'finance_project_payments' ? payments ?? (receiptMissing ? [] : [receipt]) : [];
        return Promise.resolve({ data, error: table === 'finance_first_payments' ? receiptError : null }).then(resolve, reject);
      },
    };
    return query;
  } };
  const overrides = {
    'server-only': {},
    'next/server': { NextResponse: { json: (body, options) => Response.json(body, options) } },
    '@/lib/workflow/access': { salesProject: async (_id, scope, shared) => {
      assert.equal(_id, projectId); assert.equal(scope, 'commercial'); assert.equal(shared, true);
      return denied ? { response: Response.json({ error: 'Denied' }, { status: denied }) }
        : { admin, auth: { user: { id: actorId }, role: 'Indoor Sales' }, project, quotationAccess };
    } },
    '@/lib/contracts/uploadedTerms': {}, '@/lib/workflow/pricing': {}, '@/lib/workflow/quotationOpenings': {},
    '@/lib/workflow/projectPricing': { projectQuotationCatalog: (_project, catalog) => catalog }, '@/lib/workflow/openingSizeChanges': {},
    '@/lib/auth/adminServer': {}, '@/lib/supabase/admin': { createAdminClient: () => admin }, '@/lib/supabase/config': {},
    '@/lib/measurements/visitHistory': { loadMeasurementAttempts: async () => ({ data: new Map(), error: null }) },
    '@/lib/contracts/documentRevisionsServer': { loadContractDocumentRevisions: async () => [] },
  };
  const cache = new Map();
  function load(path) {
    if (cache.has(path)) return cache.get(path);
    const exports = {}; cache.set(path, exports);
    const source = ts.transpileModule(readFileSync(new URL(`../${path}.ts`, import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    new Function('require', 'exports', source)(name => {
      if (Object.hasOwn(overrides, name)) return overrides[name];
      if (name.startsWith('@/')) return load(`src/${name.slice(2)}`);
      if (name.startsWith('./')) return load(`${path.slice(0, path.lastIndexOf('/'))}/${name.slice(2)}`);
      throw Error(`Unexpected dependency ${name}`);
    }, exports);
    return exports;
  }
  return { reads, flow, receipt,
    get: () => load('src/app/api/sales-flow/[projectId]/route').GET(new Request(`http://localhost:3003/api/sales-flow/${projectId}`), { params: Promise.resolve({ projectId }) }),
    payment: () => load('src/lib/contracts/paymentReceiptServer').loadContractPayment(admin, projectId, flow),
    overview: (section = 'contract', legacyFull = false) => load('src/lib/workflow/projectOverviewServer').loadProjectOverview({ admin, project,
      auth: { user: { id: actorId }, role: overviewRole, profile: { branch: 'Karkh' } } }, section, legacyFull),
  };
}

test('contract GET separates actual Finance receipt from a scheduled 100% payment without changing the saved document', async () => {
  const x = fixture(), before = structuredClone(x.flow);
  const response = await x.get(), result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(result.contractPayment, { status: 'confirmed', receipt: {
    amount: 2500000.50, currency: 'IQD', confirmedAt: timestamp, contractNumber: 'KAR-PRJ-1-2',
  } });
  assert.equal(result.flow.contract.agreement2027.paymentSchedule[0].percent, 100);
  assert.deepEqual(x.flow, before);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE_FINANCE_EMPLOYEE|confirmed_by|source_workflow_revision/);
  const read = x.reads.find(row => row.table === 'finance_first_payments');
  assert.equal(read.columns, 'project_id,amount,currency,confirmed_at,contract_number,source_workflow_revision');
  assert.deepEqual(read.filters, [['project_id', projectId], ['contract_number', 'KAR-PRJ-1-2']]);
});

test('price-only shared quotation GET neither queries nor exposes Finance receipts', async () => {
  const x = fixture({ quotationAccess: 'prices' });
  const response = await x.get(), result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.quotationAccess, 'prices');
  assert.equal(Object.hasOwn(result, 'contractPayment'), false);
  assert.equal(result.flow.contract, null);
  assert.equal(x.reads.some(row => row.table === 'finance_first_payments'), false);
  assert.doesNotMatch(JSON.stringify(result), /2500000|PRIVATE_FINANCE_EMPLOYEE/);
});

for (const status of [401, 403, 404]) test(`contract GET does not query any records after ${status} access rejection`, async () => {
  const x = fixture({ denied: status });
  assert.equal((await x.get()).status, status);
  assert.deepEqual(x.reads, []);
});

test('missing receipt remains unconfirmed even when a full payment schedule and manually entered payment date exist', async () => {
  const x = fixture({ receiptMissing: true });
  const result = await (await x.get()).json();
  assert.deepEqual(result.contractPayment, noReceipt);
});

for (const flowPatch of [{ signed_at: null }, { stage: 'contract' }, { stage: 'approved' }, { contract: null }]) test(`unsigned or missing contract does not query receipts: ${JSON.stringify(flowPatch)}`, async () => {
  const x = fixture({ flowPatch });
  assert.deepEqual(await x.payment(), noReceipt);
  assert.deepEqual(x.reads, []);
});

for (const options of [{ receiptError: { code: '42P01' } }, { receiptError: { code: 'PGRST205' } }, { receiptError: { code: '42501' } }, { receiptThrows: true }]) test(`receipt lookup failures keep the contract available without claiming receipt: ${JSON.stringify(options)}`, async () => {
  const x = fixture(options);
  const response = await x.get();
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).contractPayment, unavailable);
});

for (const receiptPatch of [
  { amount: 0 }, { amount: -1 }, { amount: 'Infinity' }, { amount: 'NaN' }, { amount: '' }, { amount: true },
  { currency: 'USD' }, { contract_number: 'OTHER-CONTRACT' }, { project_id: 'other-project' }, { confirmed_at: 'invalid' },
  { source_workflow_revision: 0 }, { source_workflow_revision: 10 }, { source_workflow_revision: 8.5 },
]) test(`invalid or unrelated receipt never becomes confirmed: ${JSON.stringify(receiptPatch)}`, async () => {
  const x = fixture({ receiptPatch });
  assert.deepEqual(await x.payment(), unavailable);
});

test('a genuine full-payment receipt is supported, and the confirmation revision may precede the current workflow revision', async () => {
  const x = fixture({ receiptPatch: { amount: 8000000, source_workflow_revision: 8 } });
  const result = await x.payment();
  assert.equal(result.status, 'confirmed');
  assert.equal(result.receipt.amount, 8000000);
});

test('a receipt for additional work remains confirmed when it exceeds the original signed contract value', async () => {
  const x = fixture({ receiptPatch: { amount: '10000000.50' } }), before = structuredClone(x.flow);
  const result = await x.payment();
  assert.equal(result.status, 'confirmed');
  assert.equal(result.receipt.amount, 10000000.5);
  assert.equal(result.receipt.currency, 'IQD');
  assert.deepEqual(x.flow, before);
  assert.equal(x.flow.contract.quotation.total, 8000000);
});

for (const flowPatch of [{ revision: 0 }, { revision: 8.5 }, { project_id: 'other-project' }, { signed_at: 'invalid' }]) test(`invalid current workflow fails closed before reading receipts: ${JSON.stringify(flowPatch)}`, async () => {
  const x = fixture({ flowPatch });
  assert.deepEqual(await x.payment(), unavailable);
  assert.deepEqual(x.reads, []);
});

for (const overviewRole of ['Admin', 'Sales Director', 'Company Owner', 'CEO']) test(`${overviewRole} contract overview loads the minimal confirmed receipt`, async () => {
  const x = fixture({ overviewRole }), before = structuredClone(x.flow);
  const result = await x.overview('contract');
  assert.equal(result.contractPayment.status, 'confirmed');
  assert.deepEqual(result.contractPayment.receipt, { amount: 2500000.50, currency: 'IQD', confirmedAt: timestamp, contractNumber: 'KAR-PRJ-1-2' });
  assert.equal(x.reads.filter(row => row.table === 'finance_first_payments').length, 1);
  assert.deepEqual(x.flow, before);
  assert.doesNotMatch(JSON.stringify(result.contractPayment), /PRIVATE_FINANCE_EMPLOYEE|confirmed_by|source_workflow_revision/);
});

for (const section of ['overview', 'measurements', 'follow-ups', 'quotation']) test(`${section} overview neither loads nor exposes Finance receipt data`, async () => {
  const x = fixture();
  const result = await x.overview(section);
  assert.equal(Object.hasOwn(result, 'contractPayment'), false);
  assert.equal(x.reads.some(row => row.table === 'finance_first_payments'), false);
});

for (const legacyFull of [true, false]) for (const section of ['overview', 'contract', 'quotation']) test(`Branch Manager ${section} overview excludes commercial receipts, legacyFull=${legacyFull}`, async () => {
  const x = fixture({ overviewRole: 'Branch Manager' });
  const result = await x.overview(section, legacyFull);
  assert.equal(Object.hasOwn(result, 'contractPayment'), false);
  const commercial = legacyFull || section === 'contract' || section === 'quotation';
  assert.equal(!!result.flow, commercial);
  assert.equal(x.reads.some(row => row.table === 'sales_workflows'), commercial);
  assert.equal(x.reads.some(row => row.table === 'finance_first_payments'), false);
});

test('authorized legacy full overview includes contract receipt while unsigned contract overview stays unconfirmed without a receipt query', async () => {
  const legacy = fixture();
  assert.equal((await legacy.overview('overview', true)).contractPayment.status, 'confirmed');
  const unsigned = fixture({ flowPatch: { stage: 'contract', signed_at: null } });
  assert.deepEqual((await unsigned.overview('contract')).contractPayment, noReceipt);
  assert.equal(unsigned.reads.some(row => row.table === 'finance_first_payments'), false);
});

test('contract overview still opens when Finance is unavailable and never presents the scheduled payment as received', async () => {
  const x = fixture({ receiptError: { code: 'PGRST205' } });
  assert.deepEqual((await x.overview('contract')).contractPayment, unavailable);
});

test('contract payment summaries include every actual partial receipt without duplicating the first payment', async () => {
 const first = fixture().receipt;
 const second = { ...first, amount: '500000', confirmed_at: '2026-12-06T08:00:00Z', source_workflow_revision: 9 };
 const x = fixture({ payments: [first, second] });
 const result = await x.payment();
 assert.equal(result.status, 'confirmed'); assert.equal(result.receipt.amount, 2500000.5);
 assert.equal(result.totalPaid, 3000000.5); assert.equal(result.paymentCount, 2);
 assert.doesNotMatch(JSON.stringify(result), /PRIVATE_FINANCE_EMPLOYEE|confirmed_by|source_workflow_revision/);
});
