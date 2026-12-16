import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { posix } from 'node:path';
import test from 'node:test';
import ts from 'typescript';

// Keep unrelated workflow fixtures in the first half of Baghdad's month.
test.beforeEach(context => {
  context.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-14T08:00:00Z') });
});


const actorId = 'operations-manager';
const timestamp = '2026-10-20T08:00:00Z';
const privateContract = {number:'CT-SAFE',createdAt:timestamp,client:{name:'Client',mobile:'07700000000'},project:{name:'Project',number:'PRJ',address:'Baghdad'},quotation:{lines:[],total:99999,currency:'IQD'},privateTerms:'CONFIDENTIAL_CONTRACT',total:12345};

// Execute the real routes and shared modules; replace only authentication,
// response serialization and the Supabase transport.
function moduleLoader(dependencies) {
  const cache = new Map();
  return function load(path) {
    if (cache.has(path)) return cache.get(path);
    const exports = {};
    cache.set(path, exports);
    const source = ts.transpileModule(readFileSync(new URL(`../${path}.ts`, import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    new Function('require', 'exports', source)(name => {
      if (name in dependencies) return dependencies[name];
      if (name.startsWith('.')) return load(posix.normalize(`${path.slice(0, path.lastIndexOf('/'))}/${name}`));
      assert.ok(name.startsWith('@/'), `Unexpected external dependency: ${name}`);
      return load(`src/${name.slice(2)}`);
    }, exports);
    return exports;
  };
}

function project(id, overrides = {}) {
  return {
    id, project_number: `PRJ-${id}`, project_name: `Project ${id}`,
    created_by: `creator-${id}`, assigned_outdoor_sales_id: actorId, branch: 'Karkh',
    client_id: `client-${id}`, structure_readiness: 'ready', sales_status: 'new_lead',
    status: 'Draft', archived_at: null, created_at: timestamp, updated_at: timestamp,
    ...overrides,
  };
}

function workflow(projectId, stage, overrides = {}) {
  return {
    project_id: projectId, stage, revision: 1,
    signed_at: ['signed', 'operations'].includes(stage) ? timestamp : null,
    accepted_at: stage === 'operations' ? timestamp : null,
    contract: privateContract, quotation: { lines: [], total: 99999 },
    ...overrides,
  };
}

function fixture({ role = 'Operations Manager', projectRows = [], contractRows = [],
  workflowRows = [], paymentRows = [], ledgerRows = [], exceptionRows = [], pendingRows = [], completionRows = [], revisionRows = [], errors = {} } = {}) {
  const reads = [];
  const tables = {
    projects: projectRows,
    contracts: contractRows,
    sales_workflows: workflowRows,
    contract_document_revisions: revisionRows,
    finance_first_payments: paymentRows,
    finance_project_payments: ledgerRows,
    finance_first_payment_exceptions: exceptionRows,
    finance_payment_exception_requests: pendingRows,
    operations_project_completions: completionRows,
    profiles: projectRows.map(row => ({ id: row.created_by, full_name: `Creator ${row.id}` })),
    clients: projectRows.map(row => ({ id: row.client_id, client_name: `Client ${row.id}`, mobile: '07700000000' })),
    openings: projectRows.map(row => ({ id: `opening-${row.id}`, project_id: row.id, width: 100, height: 150 })),
  };
  const admin = {
    from(table) {
      assert.ok(table in tables, `Unexpected table: ${table}`);
      const predicates = [];
      let fields;
      const query = {
        select(selected) { fields = selected; return this; },
        eq(key, expected) { predicates.push(row => row[key] === expected); return this; },
        gt(key, expected) { predicates.push(row => Number(row[key]) > expected); return this; },
        is(key, expected) { predicates.push(row => row[key] === expected); return this; },
        in(key, expected) { predicates.push(row => expected.includes(row[key])); return this; },
        not(key, operator, expected) {
          assert.equal(operator, 'is');
          assert.equal(expected, null);
          // Missing contract fields represent SQL NULL; explicit null represents
          // JSON null, which requires the separate PostgREST neq filter.
          predicates.push(row => key === 'contract' ? row[key] !== undefined : row[key] != null);
          return this;
        },
        neq(key, expected) {
          predicates.push(row => row[key] !== undefined && row[key] !== (expected === 'null' ? null : expected));
          return this;
        },
        or(expression) {
          const alternatives = expression.split(',').map(part => part.split('.eq.'));
          predicates.push(row => alternatives.some(([key, expected]) => row[key] === expected));
          return this;
        },
        order() { return this; },
        then(resolve, reject) {
          const rows = tables[table].filter(row => predicates.every(predicate => predicate(row)));
          const selected = rows.map(row => Object.fromEntries(fields.split(',').map(field => {
            const [name, source = name] = field.trim().split(':');
            return [name, source.includes('->>') ? source.split('->>').reduce((value, key) => value?.[key], row) : row[source]];
          })));
          reads.push({ table, fields, rows: selected });
          return Promise.resolve({ data: errors[table] ? null : selected, error: errors[table] ?? null }).then(resolve, reject);
        },
      };
      return query;
    },
  };
  const load = moduleLoader({
    'next/server': { NextResponse: { json: (body, options) => ({ body, status: options?.status ?? 200, headers: options?.headers }) } },
    '@/lib/auth/adminServer': { requireRole: async allowed => {
      if (!allowed.includes(role)) return { ok: false, status: 403, error: 'Access denied.' };
      return { ok: true, role, user: { id: actorId }, profile: { branch: 'Karkh' } };
    } },
    '@/lib/supabase/admin': { createAdminClient: () => admin },
    '@/lib/supabase/config': { hasSupabaseServiceRoleKey: () => true },
    '@/lib/contracts/uploadedTerms': { uploadedContractTerms: () => { throw Error('Unexpected contract access'); } },
  });
  return { reads, load, tables, get: path => load(`src/app/api/${path}/route`).GET() };
}

function assertProjectIds(response, expected) {
  assert.equal(response.status, 200);
  assert.deepEqual(response.body.projects.map(row => row.id), expected);
}

test('dashboard hides projects without contracts regardless of status or early workflow records', async () => {
  const x = fixture({
    projectRows: [project('new'), project('misleading', { sales_status: 'contract_generated', status: 'Production' }),
      project('quotation'), project('approved'), project('sql-null'), project('json-null')],
    workflowRows: [workflow('quotation', 'quotation'), workflow('approved', 'approved'),
      workflow('sql-null', 'signed', { contract: undefined }), workflow('json-null', 'operations', { contract: null })],
  });
  assertProjectIds(await x.get('dashboard'), []);
  assert.equal(x.reads.some(read => read.table === 'profiles'), false);
});

for (const role of ['Operations Manager', 'Project Manager']) test(`${role} dashboard includes only paid signed Finance handovers`, async () => {
  const ids = ['generated', 'signed', 'operations', 'legacy', 'unpaid-exception', 'unsigned', 'zero', 'negative', 'invalid-amount', 'invalid-date', 'missing-date', 'archived'];
  const x = fixture({
    role, projectRows: ids.map(id => project(id, id === 'archived' ? { archived_at: timestamp } : {})),
    workflowRows: ids.filter(id => id !== 'legacy').map(id => workflow(id, id === 'generated' ? 'contract' : id === 'signed' ? 'signed' : 'operations', id === 'unsigned' ? { signed_at: null } : {})),
    contractRows: [{ project_id: 'legacy', status: 'Signed', privateTerms: 'CONFIDENTIAL_CONTRACT' }],
    paymentRows: ids.filter(id => id !== 'unpaid-exception').map(id => ({ project_id: id,
      amount: id === 'zero' ? 0 : id === 'negative' ? -10 : id === 'invalid-amount' ? 'invalid' : '150000.00',
      confirmed_at: id === 'invalid-date' ? 'not a timestamp' : id === 'missing-date' ? null : timestamp })),
  });
  const response = await x.get('dashboard');
  assertProjectIds(response, ['operations']);
  assert.match(response.headers['Cache-Control'], /no-store/);
  assert.equal(response.body.projects[0].registeredBy, 'Creator operations');
  assert.deepEqual(x.reads.find(read => read.table === 'profiles').rows.map(row => row.id), ['creator-operations']);
  assert.equal(x.reads.some(read => read.table === 'contracts'), false, 'Legacy contract rows cannot bypass Finance');
  assert.equal(x.reads.find(read => read.table === 'sales_workflows').fields, 'project_id,contract_number:contract->>number');
  assert.equal(JSON.stringify(response.body).includes('CONFIDENTIAL_CONTRACT'), false);
  assert.ok(response.body.projects.every(row => !('contract' in row) && !('quotation' in row) && !('amount' in row)));
  assert.ok(x.reads.filter(read => read.table === 'finance_first_payments').every(read => read.rows.every(row => row.project_id !== 'archived')));
});

test('dashboard skips Finance and creator lookups when no active projects exist', async () => {
  for (const projectRows of [[], [project('archived', { archived_at: timestamp })]]) {
    const x = fixture({ projectRows, errors: { finance_first_payments: { message: 'unavailable' }, sales_workflows: { message: 'unavailable' } } });
    assertProjectIds(await x.get('dashboard'), []);
    assert.deepEqual(x.reads.map(read => read.table), ['projects']);
  }
});

for (const table of ['finance_first_payments', 'finance_project_payments', 'finance_first_payment_exceptions', 'finance_payment_exception_requests', 'operations_project_completions', 'sales_workflows']) {
  test(`dashboard fails closed when the ${table} handover lookup fails`, async () => {
    const x = fixture({ projectRows: [project('known')],
      paymentRows: [{ project_id: 'known', amount: 100, confirmed_at: timestamp }],
      workflowRows: [workflow('known', 'operations')], errors: { [table]: { message: 'PRIVATE_DATABASE_DETAIL' } } });
    const response = await x.get('dashboard');
    assert.equal(response.status, 500);
    assert.equal(response.body.projects, undefined);
    assert.equal(JSON.stringify(response.body).includes('PRIVATE_DATABASE_DETAIL'), false);
    assert.equal(x.reads.some(read => read.table === 'profiles'), false);
  });
}

for (const role of ['Admin', 'CEO', 'Company Owner', 'Sales Director', 'Sales Manager', 'Indoor Sales', 'Outdoor Sales']) {
  test(`dashboard preserves ${role} visibility of projects without contracts`, async () => {
    const x = fixture({ role, projectRows: [project('new'), project('approved'), project('archived', { archived_at: timestamp })],
      errors: { finance_first_payments: { message: 'unavailable' }, sales_workflows: { message: 'unavailable' } } });
    assertProjectIds(await x.get('dashboard'), ['new', 'approved']);
    assert.equal(x.reads.some(read => ['finance_first_payments', 'contracts', 'sales_workflows'].includes(read.table)), false);
  });
}

test('operations excludes unpaid signed contracts and retains completed Finance handoffs', async () => {
  const ids = ['new', 'generated', 'unsigned-signed', 'unsigned-operations', 'sql-null', 'json-null', 'signed', 'operations', 'legacy'];
  const x = fixture({
    projectRows: ids.map(id => project(id)),
    contractRows: [{ project_id: 'legacy', status: 'Draft' }],
    paymentRows:[{project_id:'operations',contract_number:'CT-SAFE',amount:100,confirmed_at:timestamp}],
    workflowRows: [workflow('generated', 'contract'), workflow('unsigned-signed', 'signed', { signed_at: null }),
      workflow('unsigned-operations', 'operations', { signed_at: null }),
      workflow('sql-null', 'signed', { contract: undefined }), workflow('json-null', 'operations', { contract: null }),
      workflow('signed', 'signed'), workflow('operations', 'operations')],
  });
  const response = await x.get('operations');
  assertProjectIds(response, ['operations']);
  assert.equal(response.body.canAccept, false);
  assert.match(response.headers['Cache-Control'], /no-store/);
  for (const read of x.reads.filter(read => ['projects', 'openings', 'clients'].includes(read.table))) {
    const key = read.table === 'openings' ? 'project_id' : 'id';
    const allowed = read.table === 'clients' ? ['client-operations'] : ['operations'];
    if (read.table !== 'projects') assert.ok(read.rows.every(row => allowed.includes(row[key])));
  }
  const serialized = JSON.stringify(response.body);
  assert.equal(serialized.includes('CONFIDENTIAL_CONTRACT'), false);
  assert.equal(serialized.includes('99999'), false);
  assert.ok(response.body.projects.every(row => !('contract' in row.handoff) && !('quotation' in row.handoff)));
});

test('operations scopes projects before checking signed work and skips contact reads without a signed contract', async () => {
  const x = fixture({ projectRows: [project('generated'), project('missing')],
    workflowRows: [workflow('generated', 'contract'), workflow('missing', 'signed', { contract: null })] });
  assertProjectIds(await x.get('operations'), []);
  assert.deepEqual(x.reads.map(read => read.table), ['projects', 'sales_workflows']);
});

test('operations returns work requirements while stripping nested commercial and contract fields', async () => {
  const confidential = { rate: 123456, total: 987654, terms: 'PRIVATE_TERMS', signature: 'PRIVATE_SIGNATURE' };
  const x = fixture({
    projectRows: [project('requirements')],
    paymentRows:[{project_id:'requirements',contract_number:'CT-SAFE',amount:100,confirmed_at:timestamp}],
    workflowRows: [workflow('requirements', 'operations', {
      evidence: { path: 'PRIVATE_SIGNED_FILE', signer: 'PRIVATE_SIGNER' },
      quotation: {
        ...confidential,
        lines: [{
          ...confidential,
          opening: { id: 'opening-requirements', ...confidential },
          system: { name: 'Alumex Sliding Window', ...confidential },
          glass: { name: 'Low-E Glass', ...confidential },
          extras: [{ name: 'Roller shutter', quantity: 2, unit: 'item', ...confidential }],
        }],
        additionalItems: [{
          name: 'Facade panels', quantity: 12, unit: 'sqm', ...confidential,
          measurements: [{ label: 'Front', width: 2, height: 3, quantity: 2, ...confidential }],
          extras: [{ name: 'Bracket', quantity: 4, unit: 'item', ...confidential }],
        }],
      },
    })],
  });
  const flow=x.tables.sales_workflows[0];flow.contract={...privateContract,quotation:flow.quotation};
  const response = await x.get('operations');
  assertProjectIds(response, ['requirements']);
  assert.deepEqual(response.body.projects[0].handoff, {
    project_id: 'requirements', stage: 'operations', revision: 1, signed_at: timestamp, accepted_at: timestamp,
    specifications: [{ openingId: 'opening-requirements', system: 'Alumex Sliding Window', glass: 'Low-E Glass',
      extras: [{ name: 'Roller shutter', quantity: 2, unit: 'item' }] }],
    additionalItems: [{ name: 'Facade panels', quantity: 12, unit: 'sqm',
      measurements: [{ label: 'Front', width: 2, height: 3, quantity: 2 }],
      extras: [{ name: 'Bracket', quantity: 4, unit: 'item' }] }],
  });
  assert.doesNotMatch(JSON.stringify(response.body), /PRIVATE_|CONFIDENTIAL_CONTRACT|123456|987654/);
  assert.ok(x.reads.filter(read => read.table === 'sales_workflows')
    .every(read => !read.fields.split(',').some(field => ['evidence'].includes(field))));
});

test('Operations Manager cannot read contracts, download signed copies or modify the commercial workflow', async () => {
  const x = fixture();
  const route = x.load('src/app/api/sales-flow/[projectId]/route');
  const projectId = '11111111-1111-4111-8111-111111111111';
  const context = { params: Promise.resolve({ projectId }) };
  for (const query of ['', '?download=signed']) {
    const response = await route.GET(new Request(`http://localhost:3003/api/sales-flow/${projectId}${query}`), context);
    assert.equal(response.status, 403);
    assert.deepEqual(response.body, { error: 'Access denied.' });
  }
  const response = await route.POST(new Request(`http://localhost:3003/api/sales-flow/${projectId}`, { method: 'POST' }), context);
  assert.equal(response.status, 403);
  assert.deepEqual(x.reads, []);
  const permissions = x.load('src/lib/auth/permissions');
  assert.equal(permissions.canAccessRoute(`/contract/${projectId}`, 'Operations Manager'), false);
  assert.equal(permissions.canAccessRoute(`/quotation/${projectId}`, 'Operations Manager'), false);
});

test('operations publishes the latest signed addition and excludes an unsigned later draft',async()=>{
 const original={...privateContract,quotation:{lines:[],additionalItems:[{name:'Original product',quantity:1,unit:'item',rate:80000,total:80000}],total:80000}};
 const added={...privateContract,quotation:{lines:[],additionalItems:[{name:'Signed added product',quantity:2,unit:'item',rate:90000,total:180000}],total:180000}};
 const x=fixture({projectRows:[project('revision')],workflowRows:[workflow('revision','operations',{contract:original})],
  paymentRows:[{project_id:'revision',contract_number:'CT-SAFE',amount:100,confirmed_at:timestamp}],
  revisionRows:[{project_id:'revision',document_revision:3,contract:{...added,client:{name:'UNSIGNED_CLIENT'}},signed_at:null,status:'approved',superseded_at:null},
   {project_id:'revision',document_revision:2,contract:added,signed_at:timestamp,status:'signed',superseded_at:null}]});
 const response=await x.get('operations');assertProjectIds(response,['revision']);
 assert.equal(response.body.projects[0].contract.documentRevision,2);
 assert.equal(response.body.projects[0].contract.additionalItems[0].name,'Signed added product');
 assert.doesNotMatch(JSON.stringify(response.body),/UNSIGNED_CLIENT|90000|180000|80000|Original product/);
});

for(const receipt of [{amount:0,contract_number:'CT-SAFE'},{amount:100,contract_number:'OTHER-CONTRACT'},{amount:100,contract_number:'CT-SAFE',confirmed_at:null}])test(`operations requires a real receipt matching the signed contract ${JSON.stringify(receipt)}`,async()=>{
 const x=fixture({projectRows:[project('unpaid')],workflowRows:[workflow('unpaid','operations')],paymentRows:[{project_id:'unpaid',confirmed_at:timestamp,...receipt}]});
 assertProjectIds(await x.get('operations'),[]);assert.ok(!x.reads.some(row=>row.table==='clients'));
});

for(const table of ['finance_first_payments','finance_project_payments','finance_first_payment_exceptions','finance_payment_exception_requests','operations_project_completions','contract_document_revisions'])test(`operations fails closed if ${table} cannot be verified`,async()=>{
 const x=fixture({projectRows:[project('error')],workflowRows:[workflow('error','operations')],errors:{[table]:{message:'PRIVATE_ERROR'}}});
 const response=await x.get('operations');assert.equal(response.status,503);assert.doesNotMatch(JSON.stringify(response.body),/PRIVATE_ERROR/);
});

test('legacy operations projects become visible after Finance records an actual ledger payment',async()=>{
 const options={projectRows:[project('legacy-paid')],workflowRows:[workflow('legacy-paid','operations')],ledgerRows:[{project_id:'legacy-paid',contract_number:'CT-SAFE',amount:150,confirmed_at:timestamp}]};
 assertProjectIds(await fixture(options).get('dashboard'),['legacy-paid']);
 const response=await fixture(options).get('operations');assertProjectIds(response,['legacy-paid']);assert.doesNotMatch(JSON.stringify(response.body),/amount|payment|99999/);
});

for (const role of ['Operations Manager', 'Project Manager']) test(`${role} sees an authorized zero-payment exception in Operations and the dashboard`, async () => {
  const options = { role, projectRows: [project('excepted')], workflowRows: [workflow('excepted', 'operations')],
    exceptionRows: [{ project_id: 'excepted', contract_number: privateContract.number, recorded_at: timestamp,
      note: 'PRIVATE_FINANCE_NOTE', authorized_by_name: 'PRIVATE_AUTHORIZER' }] };
  for (const endpoint of ['operations', 'dashboard']) {
    const x = fixture(options), response = await x.get(endpoint);
    assertProjectIds(response, ['excepted']);
    assert.doesNotMatch(JSON.stringify(response.body), /PRIVATE_|CONFIDENTIAL_CONTRACT|authorized_by|recorded_at|amount/);
    assert.equal(x.reads.find(read => read.table === 'finance_first_payment_exceptions').fields, 'project_id,contract_number,recorded_at');
  }
});

for (const endpoint of ['operations', 'dashboard']) test(`${endpoint} excludes unmatched, invalid and unreleased exception records`, async () => {
  const ids = ['matching', 'other-contract', 'foreign-project', 'invalid-date', 'missing-date', 'still-signed', 'pending', 'archived'];
  const x = fixture({
    projectRows: ids.map(id => project(id, id === 'archived' ? { archived_at: timestamp } : {})),
    workflowRows: ids.map(id => workflow(id, id === 'still-signed' ? 'signed' : 'operations')),
    exceptionRows: ids.map(id => ({ project_id: id === 'foreign-project' ? 'foreign' : id,
      contract_number: id === 'other-contract' ? 'OTHER-CONTRACT' : privateContract.number,
      recorded_at: id === 'invalid-date' ? 'invalid' : id === 'missing-date' ? null : timestamp })),
    pendingRows: [{ project_id: 'pending', status: 'pending' }],
  });
  assertProjectIds(await x.get(endpoint), ['matching']);
});

for (const endpoint of ['operations', 'dashboard']) test(`${endpoint} does not release a pending approval through an old receipt`, async () => {
  const x = fixture({ projectRows: [project('pending')], workflowRows: [workflow('pending', 'operations')],
    paymentRows: [{ project_id: 'pending', contract_number: privateContract.number, amount: 100, confirmed_at: timestamp }],
    pendingRows: [{ project_id: 'pending', status: 'pending' }] });
  assertProjectIds(await x.get(endpoint), []);
});

for (const endpoint of ['operations', 'dashboard']) test(`${endpoint} removes completed work from active Operations without loading Finance details`, async () => {
  const ids = ['active', 'completed'];
  const x = fixture({ projectRows: ids.map(id => project(id)), workflowRows: ids.map(id => workflow(id, 'operations')),
    paymentRows: ids.map(id => ({ project_id: id, contract_number: privateContract.number, amount: 100, confirmed_at: timestamp })),
    completionRows: [{ project_id: 'completed', contract_number: privateContract.number, completed_at: timestamp,
      amount: 998877, private: 'PRIVATE_COMPLETION' }] });
  const response = await x.get(endpoint);
  assertProjectIds(response, ['active']);
  assert.doesNotMatch(JSON.stringify(response.body), /PRIVATE_COMPLETION|998877|completed_at/);
  assert.equal(x.reads.find(read => read.table === 'operations_project_completions').fields, 'project_id');
});

for (const role of ['Admin', 'CEO', 'Company Owner', 'Operations Manager', 'Sales Director', 'Project Manager']) test(`${role} receives an explicit Operations completion capability`, async () => {
  const x = fixture({ role, projectRows: [project('active')], workflowRows: [workflow('active', 'operations')],
    paymentRows: [{ project_id: 'active', contract_number: privateContract.number, amount: 100, confirmed_at: timestamp }] });
  const response = await x.get('operations');
  assertProjectIds(response, ['active']);
  assert.equal(response.body.canComplete, ['Admin', 'CEO', 'Company Owner', 'Operations Manager'].includes(role));
});
