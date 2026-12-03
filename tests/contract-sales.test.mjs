import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

function modules(dependencies = {}, clock = Date) {
  const cache = new Map();
  return function load(path) {
    const url = path instanceof URL ? path : new URL(`../${path}.ts`, import.meta.url);
    if (cache.has(url.href)) return cache.get(url.href);
    const exports = {};
    cache.set(url.href, exports);
    const source = ts.transpileModule(readFileSync(url, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    new Function('require', 'exports', 'Date', source)(name => {
      if (Object.hasOwn(dependencies, name)) return dependencies[name];
      if (name.startsWith('@/')) return load(`src/${name.slice(2)}`);
      if (name.startsWith('.')) return load(new URL(`${name}.ts`, url));
      throw new Error(`Unexpected dependency: ${name}`);
    }, exports, clock);
    return exports;
  };
}

const domain = modules()('src/lib/reports/contractSales');
const { appRoles } = modules()('src/lib/auth/roles');
const reportRoles = ['Admin', 'Company Owner', 'Sales Director'];
const deniedReportRoles = [...appRoles.filter(role => !reportRoles.includes(role)), 'Sales User', 'admin', '', null, undefined];
const all = domain.parseContractSalesQuery(new URLSearchParams());
const signedAt = '2026-12-01T09:15:00.000Z';
function row(id, branch = 'Rasafa', patch = {}) {
  return {
    project_id: `project-${id}`, signed_at: signedAt,
    contract_number: `CT-${id}`, contract_branch: branch, project_branch: branch,
    project_number: `PRJ-${id}`, project_name: `Saved project ${id}`, client_name: `Saved client ${id}`,
    contract_total: '1250000', contract_currency: 'IQD',
    contract: { private: 'PRIVATE_CONTRACT', quotation: { total: 1250000, currency: 'IQD' }, agreement2027: { total: 1250000 } },
    quotation: { total: 99000000 }, project: { branch: branch === 'Rasafa' ? 'Karkh' : 'Rasafa', name: 'CURRENT_PROJECT_NAME' },
    evidence: { signature: 'PRIVATE_SIGNATURE', path: 'PRIVATE_STORAGE_PATH' }, stage: 'signed',
    ...patch,
  };
}

function freeze(value) {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}

test('raw access accepts only active Admin, Company Owner and Sales Director profiles', () => {
  assert.deepEqual(domain.contractSalesRoles, reportRoles);
  for (const role of reportRoles) {
    assert.equal(domain.canViewContractSalesRole(role), true);
    assert.equal(domain.canViewContractSales({ role, is_active: true, status: 'Active' }), true);
  }
  for (const role of deniedReportRoles) {
    assert.equal(domain.canViewContractSalesRole(role), false);
    assert.equal(domain.canViewContractSales({ role, is_active: true, status: 'Active' }), false);
  }
  for (const profile of [null, undefined]) assert.equal(domain.canViewContractSales(profile), false);
  for (const role of reportRoles) {
    for (const profile of [{ role }, { role, is_active: false, status: 'Active' }, { role, is_active: null, status: 'Active' }, ...['Inactive', 'Disabled', 'active', null, undefined].map(status => ({ role, is_active: true, status }))]) {
      assert.equal(domain.canViewContractSales(profile), false, `${role}: ${JSON.stringify(profile)}`);
    }
  }
});

test('query defaults are all time, both branches and fifty records', () => {
  assert.deepEqual(all, { from: null, to: null, branch: 'all', page: 1, pageSize: 50 });
  assert.deepEqual(domain.contractSalesDateBounds(all), { fromInclusive: null, toExclusive: null });
  assert.deepEqual(domain.parseContractSalesQuery(new URLSearchParams('from=2028-02-29&to=2028-03-01&branch=Karkh&page=3&pageSize=100')), {
    from: '2028-02-29', to: '2028-03-01', branch: 'Karkh', page: 3, pageSize: 100,
  });
});

for (const query of [
  'from=2026-02-29', 'to=2026-11-31', 'from=2026-1-1', 'from=2026-12-01T00:00:00Z', 'from=0000-01-01',
  'from=2026-12-02&to=2026-12-01', 'branch=Najaf', 'branch=karkh', 'page=0', 'page=-1', 'page=1.5',
  'page=1000001', 'pageSize=101', 'pageSize=0', 'pageSize=1e2', 'page=1&page=2', 'from=2026-12-01&from=2026-12-01',
]) test(`invalid report query is rejected: ${query}`, () => {
  assert.throws(() => domain.parseContractSalesQuery(new URLSearchParams(query)), domain.ContractSalesQueryError);
});

test('signed-date filters include the full Baghdad calendar day with exclusive next midnight', () => {
  const query = domain.parseContractSalesQuery(new URLSearchParams('from=2026-12-01&to=2026-12-01'));
  assert.deepEqual(domain.contractSalesDateBounds(query), {
    fromInclusive: '2026-11-30T21:00:00.000Z', toExclusive: '2026-12-01T21:00:00.000Z',
  });
  const data = domain.buildContractSalesData([
    row('before', 'Rasafa', { signed_at: '2026-11-30T20:59:59.999Z' }),
    row('first', 'Rasafa', { signed_at: '2026-11-30T21:00:00.000Z' }),
    row('last', 'Karkh', { signed_at: '2026-12-01T20:59:59.999Z' }),
    row('after', 'Karkh', { signed_at: '2026-12-01T21:00:00.000Z' }),
    row('missing', 'Rasafa', { signed_at: null }), row('invalid', 'Karkh', { signed_at: 'bad-date' }),
  ], query);
  assert.deepEqual(data.records.map(record => record.contractNumber), ['CT-last', 'CT-first']);
  assert.equal(data.combined.count, 2);
});

test('totals, averages and record names use frozen contract fields and never live quotation or project data', () => {
  const rows = freeze([
    row('a', 'Rasafa', { contract_total: '100000' }), row('b', 'Rasafa', { contract_total: 300000 }),
    row('c', 'Karkh', { contract_total: '800000' }), row('zero', 'Karkh', { contract_total: 0 }),
  ]);
  const before = structuredClone(rows);
  const data = domain.buildContractSalesData(rows, all);
  assert.deepEqual(data.branches, [
    { branch: 'Rasafa', currency: 'IQD', count: 2, total: 400000, average: 200000 },
    { branch: 'Karkh', currency: 'IQD', count: 2, total: 800000, average: 400000 },
  ]);
  assert.deepEqual(data.combined, { currency: 'IQD', count: 4, total: 1200000, average: 300000 });
  assert.equal(data.records[0].projectName, 'Saved project a');
  assert.equal(data.records[0].clientName, 'Saved client a');
  assert.deepEqual(rows, before);
  assert.doesNotMatch(JSON.stringify(data), /PRIVATE_|CURRENT_PROJECT|99000000|quotation|agreement2027|evidence/);
});

test('saved issuing branch wins, older contracts use their own saved project branch, and known other offices are simply out of scope', () => {
  const data = domain.buildContractSalesData([
    row('issuing-wins', 'Rasafa', { project_branch: 'Karkh' }),
    row('legacy', null, { project_branch: 'Karkh' }),
    row('legacy-empty', '', { project_branch: 'Rasafa' }),
    row('najaf', 'Najaf', { project_branch: 'Rasafa' }),
    row('governorates', 'Governorates', { project_branch: 'Karkh' }),
    row('missing', null, { project_branch: null }),
    row('invalid', 'unknown', { project_branch: 'Rasafa' }),
  ], all);
  assert.equal(data.combined.count, 3);
  assert.deepEqual(data.records.map(record => [record.contractNumber, record.branch]), [
    ['CT-issuing-wins', 'Rasafa'], ['CT-legacy', 'Karkh'], ['CT-legacy-empty', 'Rasafa'],
  ]);
  assert.equal(data.excluded.unassignedBranch, 2);
});

test('foreign currencies and malformed amounts remain visible as exclusions without mixing currencies or producing NaN', () => {
  const invalid = ['', null, undefined, NaN, Infinity, -1, true, {}, 'invalid', Number.MAX_SAFE_INTEGER + 1];
  const data = domain.buildContractSalesData([
    row('iqd'), row('lower-case', 'Karkh', { contract_currency: ' iqd ' }),
    row('dollars', 'Karkh', { contract_currency: 'USD' }), row('missing-currency', 'Rasafa', { contract_currency: null }),
    ...invalid.map((contract_total, index) => row(`bad-${index}`, 'Rasafa', { contract_total })),
  ], all);
  assert.deepEqual(data.excluded, { unassignedBranch: 0, invalidAmount: invalid.length, unsupportedCurrency: 2 });
  assert.deepEqual(data.combined, { currency: 'IQD', count: 2, total: 2500000, average: 1250000 });
  assert.equal(Number.isFinite(data.combined.total), true);
});

test('branch and page filters change only the record list while both branch cards and combined totals retain the date period', () => {
  const rows = [row('a'), row('b', 'Karkh'), row('c', 'Karkh')];
  const query = domain.parseContractSalesQuery(new URLSearchParams('branch=Karkh&page=2&pageSize=1'));
  const filtered = domain.buildContractSalesData(rows, query);
  const unfiltered = domain.buildContractSalesData(rows, all);
  assert.deepEqual(filtered.combined, unfiltered.combined);
  assert.deepEqual(filtered.branches, unfiltered.branches);
  assert.deepEqual(filtered.records.map(record => record.contractNumber), ['CT-c']);
  assert.deepEqual(filtered.pagination, { page: 2, pageSize: 1, total: 2, pageCount: 2 });
  const stalePage = domain.buildContractSalesData(rows, { ...query, page: 3 });
  assert.deepEqual(stalePage.records.map(record => record.contractNumber), ['CT-c']);
  assert.equal(stalePage.pagination.page, 2, 'A shrinking list clamps the response to the last valid page');
});

test('one workflow contributes once even if a repeated page row is encountered, and empty periods have explicit zero metrics', () => {
  const data = domain.buildContractSalesData([row('same'), row('same'), row('other', 'Karkh')], all);
  assert.equal(data.combined.count, 2);
  assert.equal(data.combined.total, 2500000);
  const empty = domain.buildContractSalesData([], all);
  assert.deepEqual(empty.combined, { currency: 'IQD', count: 0, total: 0, average: 0 });
  assert.ok(empty.branches.every(branch => branch.count === 0 && branch.total === 0 && branch.average === 0));
  assert.deepEqual(empty.pagination, { page: 1, pageSize: 50, total: 0, pageCount: 0 });
  assert.equal(domain.buildContractSalesData([], { ...all, page: 999 }).pagination.page, 1);
});

test('unsafe combined totals fail instead of returning rounded or non-finite financial aggregates', () => {
  assert.throws(() => domain.buildContractSalesData([
    row('rasafa-max', 'Rasafa', { contract_total: Number.MAX_SAFE_INTEGER }),
    row('karkh-extra', 'Karkh', { contract_total: 1 }),
  ], all), /totals exceed the supported range/);
});

function fixture({
  role = 'Admin', profile = { role, is_active: true, status: 'Active' }, authFailure,
  serviceAvailable = true, rows = [row('a'), row('b', 'Karkh')], errorAt, cap = Infinity, now = '2026-12-03T00:00:00Z',
} = {}) {
  const reads = [], allowedRoles = [];
  const admin = {
    from(table) {
      assert.equal(table, 'sales_workflows', 'Do not aggregate quotation history or current projects/clients');
      const predicates = [], order = [], upperBounds = [];
      let start = 0, end = Infinity, fields;
      return {
        select(value) { fields = value; return this; },
        is(key,value) { predicates.push(row => { const actual=key.split('.').reduce((item,part)=>item?.[part],row); return value===null?actual==null:actual===value; });return this; },
        not(key, operator, value) { assert.equal(operator, 'is'); assert.equal(value, null); predicates.push(row => row[key] !== null && row[key] !== undefined); return this; },
        neq(key, value) { predicates.push(row => row[key] !== value); return this; },
        gte(key, value) { predicates.push(row => Date.parse(row[key]) >= Date.parse(value)); return this; },
        lt(key, value) { predicates.push(row => Date.parse(row[key]) < Date.parse(value)); return this; },
        lte(key, value) { upperBounds.push([key, value]); predicates.push(row => Date.parse(row[key]) <= Date.parse(value)); return this; },
        order(key, options) { order.push([key, options?.ascending !== false]); return this; },
        range(from, to) { start = from; end = to; return this; },
        then(resolve, reject) {
          const data = rows.filter(row => predicates.every(predicate => predicate(row))).sort((a, b) => {
            for (const [key, ascending] of order) {
              const difference = String(a[key]).localeCompare(String(b[key]));
              if (difference) return difference * (ascending ? 1 : -1);
            }
            return 0;
          }).slice(start, end + 1).slice(0, cap);
          reads.push({ table, start, end, fields, upperBounds, count: data.length });
          return Promise.resolve({ data, error: start === errorAt ? { message: 'PRIVATE_DATABASE_DETAIL' } : null }).then(resolve, reject);
        },
      };
    },
  };
  class ReportClock extends Date {
    constructor(value) { super(value === undefined ? now : value); }
    static now() { return Date.parse(now); }
  }
  const load = modules({
    'server-only': {},
    'next/server': { NextResponse: { json: (body, options) => ({ body, status: options?.status ?? 200, headers: options?.headers }) } },
    '@/lib/auth/adminServer': { requireRole: async roles => {
      allowedRoles.push([...roles]);
      return authFailure ?? { ok: true, role, user: { id: 'actor' }, profile };
    } },
    '@/lib/supabase/admin': { createAdminClient: () => admin },
    '@/lib/supabase/config': { hasSupabaseServiceRoleKey: () => serviceAvailable },
  }, ReportClock);
  return { reads, allowedRoles, load, head: () => load('src/app/api/contract-sales/route').HEAD(), get: (query = '') => load('src/app/api/contract-sales/route').GET(new Request(`http://localhost:3003/api/contract-sales${query ? `?${query}` : ''}`)) };
}

test('API permits only the three raw roles and never relies on normalized/seed-account Admin privilege', async () => {
  for (const role of reportRoles) {
    const x = fixture({ role });
    const response = await x.get();
    assert.equal(response.status, 200);
    assert.deepEqual(x.allowedRoles, [reportRoles]);
    assert.equal(response.headers['Cache-Control'], 'private, no-store');
  }
  for (const role of deniedReportRoles) {
    const x = fixture({ role: 'Admin', profile: { role, is_active: true, status: 'Active' } });
    const response = await x.get();
    assert.equal(response.status, 403, `Raw ${role} must not inherit normalized Admin access`);
    assert.equal(response.headers['Cache-Control'], 'private, no-store');
    assert.doesNotMatch(JSON.stringify(response.body), /PRIVATE_|1250000|"records"|"combined"/);
    assert.equal(x.reads.length, 0);
  }
});

test('API fails closed on missing/inactive profiles and authentication errors before any workflow reads', async () => {
  for (const profile of [null, ...reportRoles.flatMap(role => [
    { role, is_active: false, status: 'Active' }, { role, is_active: null, status: 'Active' },
    ...['Inactive', null, undefined, 'Unknown'].map(status => ({ role, is_active: true, status })),
  ])]) {
    const x = fixture({ profile });
    assert.equal((await x.get()).status, 403);
    assert.equal(x.reads.length, 0);
  }
  for (const status of [401, 403, 500]) {
    const x = fixture({ authFailure: { ok: false, status, error: 'Access denied.' } });
    assert.equal((await x.get()).status, status);
    assert.equal(x.reads.length, 0);
  }
});

test('API counts signed and Operations-accepted workflows, excluding unsigned approvals, quotations and absent contracts', async () => {
  const x = fixture({ rows: [
    row('signed'), row('accepted', 'Karkh', { stage: 'operations', accepted_at: signedAt }),
    row('quotation', 'Rasafa', { stage: 'quotation', signed_at: null }),
    row('approved', 'Karkh', { stage: 'approved', signed_at: null }),
    row('unsigned-contract', 'Rasafa', { stage: 'contract', signed_at: null }),
    row('missing-contract', 'Karkh', { contract: null }), row('json-null-contract', 'Rasafa', { contract: 'null' }),
  ] });
  const response = await x.get();
  assert.equal(response.status, 200);
  assert.deepEqual(response.body.records.map(record => record.contractNumber), ['CT-accepted', 'CT-signed']);
  assert.equal(response.body.combined.count, 2);
  const fields = x.reads[0].fields;
  assert.match(fields, /contract_total:contract->quotation->>total/);
  assert.match(fields, /contract_branch:contract->>branch/);
  assert.match(fields, /project_branch:contract->project->>branch/);
  assert.doesNotMatch(fields.replace(',project:projects!inner(id)', ''), /projects|clients!|\*|revision|evidence|signature|path/);
  assert.ok(fields.endsWith(',project:projects!inner(id)'), 'Live project data is joined only to exclude archived records');
  assert.doesNotMatch(JSON.stringify(response.body), /PRIVATE_|CURRENT_PROJECT|99000000/);
});

test('API applies inclusive Baghdad signed-date bounds before pagination and retains both branch summaries', async () => {
  const response = await fixture({ rows: [
    row('before', 'Rasafa', { signed_at: '2026-11-30T20:59:59.999Z' }),
    row('first', 'Rasafa', { signed_at: '2026-11-30T21:00:00Z' }),
    row('last', 'Karkh', { signed_at: '2026-12-01T20:59:59.999Z' }),
    row('after', 'Karkh', { signed_at: '2026-12-01T21:00:00Z' }),
  ] }).get('from=2026-12-01&to=2026-12-01&branch=Karkh');
  assert.equal(response.body.combined.count, 2);
  assert.deepEqual(response.body.branches.map(branch => branch.count), [1, 1]);
  assert.deepEqual(response.body.records.map(record => record.contractNumber), ['CT-last']);
});

test('API walks beyond a thousand contracts and honors a smaller installation response cap without truncating summaries', async () => {
  const rows = Array.from({ length: 1203 }, (_, index) => row(String(index).padStart(4, '0'), index % 2 ? 'Karkh' : 'Rasafa', { contract_total: 1000 }));
  for (const cap of [Infinity, 37]) {
    const x = fixture({ rows, cap });
    const response = await x.get('page=13&pageSize=100&branch=all');
    assert.equal(response.status, 200);
    assert.equal(response.body.combined.count, 1203);
    assert.equal(response.body.combined.total, 1203000);
    assert.deepEqual(response.body.branches.map(branch => branch.count), [602, 601]);
    assert.equal(response.body.records.length, 3);
    assert.deepEqual(response.body.pagination, { page: 13, pageSize: 100, total: 1203, pageCount: 13 });
    assert.equal(x.reads.at(-1).count, 0, 'Continue until an empty page, even when a short page reflects a server cap');
    assert.ok(x.reads.every(read => read.end - read.start === 199));
    assert.ok(x.reads.at(-1).start > 1000);
  }
});

test('one captured signed-at upper bound holds every database page stable against later signings', async () => {
  const future = '2026-12-03T00:01:00.000Z';
  const rows = [...Array.from({ length: 250 }, (_, index) => row(String(index))), row('later-signing', 'Rasafa', { signed_at: future })];
  const x = fixture({ rows });
  const response = await x.get();
  assert.equal(response.body.combined.count, 250);
  assert.equal(x.reads.length, 3);
  const anchors = x.reads.map(read => read.upperBounds[0]);
  assert.ok(anchors.every(([key, value]) => key === 'signed_at' && value === anchors[0][1] && Date.parse(value) < Date.parse(future)));
});

test('HEAD exposes only strict report eligibility without loading any workflow or aggregate data', async () => {
  for (const role of reportRoles) {
    const x = fixture({ role });
    const response = await x.head();
    assert.equal(response.status, 204);
    assert.deepEqual(x.allowedRoles, [reportRoles]);
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
    assert.equal(await response.text(), '');
    assert.equal(x.reads.length, 0);
  }
  for (const role of deniedReportRoles) {
    const x = fixture({ role: 'Admin', profile: { role, is_active: true, status: 'Active' } });
    const response = await x.head();
    assert.equal(response.status, 403);
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
    assert.equal(await response.text(), '');
    assert.equal(x.reads.length, 0);
  }
  for (const profile of [null, ...reportRoles.flatMap(role => [
    { role, is_active: false, status: 'Active' }, { role, is_active: true }, { role, is_active: true, status: 'Inactive' },
  ])]) {
    const x = fixture({ profile });
    assert.equal((await x.head()).status, 403);
    assert.equal(x.reads.length, 0);
  }
  const unavailable = fixture({ serviceAvailable: false });
  assert.equal((await unavailable.head()).status, 503);
  assert.equal(unavailable.reads.length, 0);
  for (const [status, expected] of [[401, 401], [403, 403], [500, 503]]) {
    const x = fixture({ authFailure: { ok: false, status, error: 'Authentication unavailable.' } });
    const response = await x.head();
    assert.equal(response.status, expected);
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
    assert.equal(await response.text(), '');
    assert.equal(x.reads.length, 0);
  }
});

test('API rejects invalid filters and service configuration before reading, and discards partial results on later database failures', async () => {
  const invalid = fixture();
  assert.equal((await invalid.get('from=2026-11-31')).status, 400);
  assert.equal(invalid.reads.length, 0);
  const unavailable = fixture({ serviceAvailable: false });
  assert.equal((await unavailable.get()).status, 503);
  assert.equal(unavailable.reads.length, 0);
  const failure = fixture({ rows: Array.from({ length: 250 }, (_, index) => row(String(index))), errorAt: 200 });
  const response = await failure.get();
  assert.equal(response.status, 500);
  assert.deepEqual(response.body, { error: 'Unable to load contract sales.' });
  assert.equal(response.headers['Cache-Control'], 'private, no-store');
  assert.equal(failure.reads.length, 2);
  const overflow = await fixture({ rows: [row('max', 'Rasafa', { contract_total: Number.MAX_SAFE_INTEGER }), row('extra', 'Karkh', { contract_total: 1 })] }).get();
  assert.equal(overflow.status, 500);
  assert.deepEqual(overflow.body, { error: 'Unable to load contract sales.' });
});


test('archived projects do not contribute signed contract sales or branch totals', async () => {
  const active=row('active'), deleted={...row('archived','Karkh'),project:{archived_at:'2026-12-01T10:00:00Z'}};
  const f=fixture({rows:[active,deleted]}); const response=await f.get();
  assert.equal(response.status,200);assert.equal(response.body.combined.count,1);
  assert.ok(f.reads.every(read=>read.fields.includes('project:projects!inner(id)')));
});
