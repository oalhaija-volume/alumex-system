import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

// Keep unrelated workflow fixtures in the first half of Baghdad's month.
test.beforeEach(context => {
  context.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-14T08:00:00Z') });
});


const actorId = '11111111-1111-4111-8111-111111111111';
const otherId = '22222222-2222-4222-8222-222222222222';
const operationId = '33333333-3333-4333-8333-333333333333';
const projects = ['Karkh', 'Rasafa', null, 'Governorates', 'Najaf'].map((branch, index) => ({
  id: `${index + 4}${'4'.repeat(7)}-4444-4444-8444-444444444444`,
  branch, governorate: branch === 'Governorates' ? 'البصرة' : null, project_name: `${branch ?? 'Unassigned'} project`, project_number: `PRJ-${index}`,
  client_id: `client-${index}`, created_by: otherId, assigned_outdoor_sales_id: actorId,
  follow_up_owner_id: actorId, structure_readiness: 'ready', sales_status: 'new_lead',
  archived_at: null, created_at: '2026-10-20T08:00:00Z', updated_at: '2026-10-20T08:00:00Z',
}));

// Execute the real TypeScript route and shared access modules; only replace
// authentication, HTTP serialization and the database transport.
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
      if (name.startsWith('./') && name.endsWith('.json')) {
        return JSON.parse(readFileSync(new URL(name, new URL(`../${path}.ts`, import.meta.url)), 'utf8'));
      }
      if (name.startsWith('./')) return load(`${path.slice(0, path.lastIndexOf('/'))}/${name.slice(2)}`);
      assert.ok(name.startsWith('@/'), `Unexpected external dependency: ${name}`);
      return load(`src/${name.slice(2)}`);
    }, exports);
    return exports;
  };
}

function fixture({ role = 'Indoor Sales', branch = 'Karkh', profileBranch = branch,
  projectRows = projects, rpcError = null, projectError = null, deletedBranch, outdoorRotationStartBranch, directoryRows = [] } = {}) {
  const reads = [], writes = [], rpcCalls = [], authorizationChecks = [];
  const tables = {
    projects: structuredClone(projectRows),
    field_sync_receipts: [],
    profiles: [
      { id: actorId, full_name: 'Employee', role, branch: profileBranch, outdoor_rotation_start_branch: outdoorRotationStartBranch, is_active: true, status: 'Active' },
      { id: otherId, full_name: 'Creator', role: 'Outdoor Sales', branch: profileBranch, is_active: true, status: 'Active' },
      ...directoryRows,
    ],
    clients: projects.map(p => ({ id: p.client_id, mobile: `phone-${p.branch}` })),
    openings: projects.map(p => ({ id: `opening-${p.id}`, project_id: p.id,
      floor: 'Ground', room: 'Kitchen', width: 120, height: 150, quantity: 1 })),
    measurement_completion_reports: projects.map(p => ({ id: `report-${p.id}`, project_id: p.id, note: p.project_name })),
    audit_events: deletedBranch === undefined ? [] : [{ id: 'deletion', action: 'project_deleted',
      entity_type: 'project', entity_id: projects[0].id, previous_value: { branch: deletedBranch } }],
  };
  function value(row, key) {
    const [column, property] = key.split('->>');
    return property ? row[column]?.[property] : row[column];
  }
  const admin = {
    from(table) {
      assert.ok(table in tables, `Unexpected table: ${table}`);
      const predicates = [];
      let mutation, fields, max = Infinity;
      const query = {
        select(selected) { fields = selected; return this; },
        eq(key, expected) { predicates.push(row => value(row, key) === expected); return this; },
        is(key, expected) { predicates.push(row => value(row, key) === expected); return this; },
        in(key, expected) { predicates.push(row => expected.includes(value(row, key))); return this; },
        or(expression) {
          const alternatives = expression.split(',').map(part => part.split('.eq.'));
          predicates.push(row => alternatives.some(([key, expected]) => value(row, key) === expected));
          return this;
        },
        order() { return this; },
        range() { return this; },
        limit(count) { max = count; return this; },
        insert(payload) { mutation = { action: 'insert', payload }; return this; },
        update(payload) { mutation = { action: 'update', payload }; return this; },
        then(resolve, reject) { return Promise.resolve(result(false)).then(resolve, reject); },
        single() { return Promise.resolve(result(true)); },
        maybeSingle() { return Promise.resolve(result(true)); },
      };
      function result(single) {
        const rows = tables[table].filter(row => predicates.every(predicate => predicate(row))).slice(0, max);
        if (mutation) writes.push({ table, ...mutation, ids: rows.map(row => row.id) });
        else reads.push({ table, fields, rows });
        return { data: single ? rows[0] ?? null : rows, error: table === 'projects' ? projectError : null };
      }
      return query;
    },
    async rpc(name, args) {
      if (name === 'employee_has_quotation_price_access') {
        // This fixture has no shared grants. Permission reads cannot become
        // business mutations or authorize a cross-branch quotation write.
        assert.equal(args.p_employee, actorId);
        authorizationChecks.push({ name, args });
        return { data: false, error: null };
      }
      rpcCalls.push({ name, args });
      return { data: tables.projects.find(p => p.id === args.p_project) ?? null, error: rpcError };
    },
  };
  const load = moduleLoader({
    'next/server': { NextResponse: { json: (body, options) => ({ body, status: options?.status ?? 200, headers: options?.headers }) } },
    '@/lib/auth/adminServer': { requireRole: async allowed => {
      assert.ok(allowed.includes(role), role);
      return { ok: true, role, user: { id: actorId }, profile: { branch, outdoor_rotation_start_branch: outdoorRotationStartBranch } };
    } },
    '@/lib/supabase/admin': { createAdminClient: () => admin },
    '@/lib/supabase/config': { hasSupabaseServiceRoleKey: () => true },
  });
  return { load, reads, writes, rpcCalls, authorizationChecks };
}

const context = projectId => ({ params: Promise.resolve({ projectId, openingId: operationId }) });
const request = (body, search = '') => ({ url: `http://localhost:3003/api/offline${search}`, json: async () => body });
const offlineChange = (projectId, action = 'finish') => ({
  id: operationId, userId: actorId, projectId, action, recordedAt: '2026-10-20T08:00:00Z',
  payload: action === 'register'
    ? { client: { clientName: 'Example', mobile: '07700000000', clientType: 'individual' },
      project: { address: 'Baghdad', locationLatitude: 33.3, locationLongitude: 44.4,
        structureReadiness: 'ready', assignedOutdoorSalesId: actorId } }
    : {},
});
const assertHidden = response => {
  assert.equal(response.status, 404);
  assert.deepEqual(response.body, { error: 'Project not found.' });
};

for (const branch of ['Karkh', 'Rasafa', 'Najaf', null, 'unknown']) {
  for (const path of ['dashboard', 'workspace', 'offline']) {
    test(`${path}${path === 'offline' ? ' recovery' : ''}: Indoor Sales ${branch ?? 'unassigned'} sees only its branch and related data`, async () => {
      const x = fixture({ branch });
      const response = await x.load(`src/app/api/${path}/route`).GET(request(undefined, path === 'offline' ? '?recovery=1' : ''));
      assert.equal(response.status, 200);
      const allowed = projects.filter(p => ['Karkh', 'Rasafa', 'Najaf'].includes(branch) && (p.branch === branch || branch === 'Karkh' && p.branch === 'Governorates'));
      assert.deepEqual(response.body.projects.map(p => p.id), allowed.map(p => p.id));
      for (const read of x.reads) {
        if (['openings', 'measurement_completion_reports'].includes(read.table)) {
          assert.ok(read.rows.every(row => allowed.some(p => p.id === row.project_id)));
        }
        if (read.table === 'clients') assert.ok(read.rows.every(row => allowed.some(p => p.client_id === row.id)));
      }
      assert.match(response.headers['Cache-Control'], /no-store/);
    });
  }
}

for (const branch of ['Karkh', 'Rasafa', 'Najaf', null, 'unknown']) {
  test(`Indoor Sales ${branch ?? 'unassigned'} cannot download a new offline workspace`, async () => {
    const x = fixture({ branch });
    const response = await x.load('src/app/api/offline/route').GET(request());
    assert.equal(response.status,403);
    assert.equal(response.body.code,'INDOOR_ONLINE_REQUIRED');
    assert.match(response.body.error,/requires an internet connection/i);
    assert.match(response.headers['Cache-Control'],/no-store/);
    assert.deepEqual(x.reads,[],'Denied offline preparation must not load business data');
    assert.deepEqual(x.writes,[]);
    assert.deepEqual(x.rpcCalls,[]);
  });
}

for (const role of ['Admin', 'Sales Director', 'Company Owner']) {
  test(`${role} keeps existing project visibility across branches`, async () => {
    for (const path of ['dashboard', 'workspace', 'offline']) {
      const response = await fixture({ role }).load(`src/app/api/${path}/route`).GET(request(undefined, path === 'offline' ? '?recovery=1' : ''));
      assert.equal(response.status, 200);
      assert.deepEqual(response.body.projects.map(p => p.id), projects.map(p => p.id));
    }
    for (const project of projects) {
      const x = fixture({ role });
      assert.equal((await x.load('src/lib/workflow/access').salesProject(project.id)).response, undefined);
      assert.equal((await x.load('src/app/api/initial-measurements/[projectId]/route').GET(request(), context(project.id))).status, 200);
    }
  });
}

for (const role of ['CEO', 'Sales Manager', 'Outdoor Sales']) {
  test(`${role} sees its office projects while foreign offices stay hidden even for current assignments`, async () => {
    const allowed = projects.filter(project => project.branch === 'Karkh' || project.branch === 'Governorates');
    for (const path of ['dashboard', 'workspace', 'offline']) {
      const response = await fixture({ role }).load(`src/app/api/${path}/route`).GET(request(undefined, path === 'offline' ? '?recovery=1' : ''));
      assert.equal(response.status, 200);
      assert.deepEqual(response.body.projects.map(project => project.id), allowed.map(project => project.id));
    }
    for (const project of projects) {
      const x = fixture({ role });
      const access = await x.load('src/lib/workflow/access').salesProject(project.id);
      const measured = await x.load('src/app/api/initial-measurements/[projectId]/route').GET(request(), context(project.id));
      if (allowed.some(row => row.id === project.id)) {
        assert.equal(access.response, undefined);
        assert.equal(measured.status, 200);
      } else {
        assertHidden(access.response);
        assertHidden(measured);
      }
    }
  });
}

for (const branch of ['Karkh', 'Rasafa', 'Najaf', null]) {
  test(`shared project access and measurements enforce ${branch ?? 'unassigned'} branch even for creator or assignee`, async () => {
    for (const project of projects) {
      const own = branch !== null && (project.branch === branch || branch === 'Karkh' && project.branch === 'Governorates');
      for (const scope of [false, true, 'commercial']) {
        const x = fixture({ branch, projectRows: [{ ...project, created_by: actorId }] });
        const result = await x.load('src/lib/workflow/access').salesProject(project.id, scope);
        if (own) assert.equal(result.project.id, project.id);
        else assertHidden(result.response);
      }
      for (const method of ['GET', 'POST', 'PATCH']) {
        const x = fixture({ branch, projectRows: [{ ...project, created_by: actorId }] });
        const route = x.load('src/app/api/initial-measurements/[projectId]/route');
        const body = method === 'PATCH' ? { action: 'reopen' } : {
          id: operationId, floor: 'Ground', room: 'Kitchen', width: 120, height: 150,
          structuralType: 'Window', openingType: 'Sliding',
        };
        const response = await route[method](request(body), context(project.id));
        if (own) assert.equal(response.status, method === 'POST' ? 201 : 200);
        else {
          assertHidden(response);
          assert.deepEqual(x.reads.map(read => read.table), ['projects']);
          assert.equal(x.writes.length + x.rpcCalls.length, 0);
        }
      }
    }
  });
}

for (const path of [
  'sales-flow/[projectId]',
  'measurement-reports/[projectId]',
  'skylight-capture/[projectId]/[openingId]',
  'curtain-wall-capture/[projectId]/[openingId]',
  'projects/[projectId]/follow-ups',
]) {
  test(`${path} refuses cross-branch reads before loading sensitive records`, async () => {
    const x = fixture();
    const response = await x.load(`src/app/api/${path}/route`).GET(request(), context(projects[1].id));
    assertHidden(response);
    assert.deepEqual(x.reads.map(read => read.table), ['projects']);
  });
}

test('workspace and quotation mutations cannot bypass branch access', async () => {
  for (const branch of ['Karkh', 'Rasafa', 'Najaf']) {
    const otherProject = projects.find(project => project.branch !== branch && project.branch !== null);
    const x = fixture({ branch });
    for (const action of ['ready', 'follow-up', 'cancel-project', 'reactivate-project']) {
      assertHidden(await x.load('src/app/api/workspace/route').PATCH(request({ projectId: otherProject.id, action })));
    }
    assertHidden(await x.load('src/app/api/sales-flow/[projectId]/route').POST(request({ action: 'save' }), context(otherProject.id)));
    assert.equal(x.writes.length + x.rpcCalls.length, 0);
    assert.ok(x.reads.every(read => read.table === 'projects'));
    assert.deepEqual(x.authorizationChecks.map(check => check.args.p_project), [otherProject.id]);
  }
});

test('Rasafa cannot read or mutate Governorates projects even as creator, assignee and follow-up owner',async()=>{
  const governorate={...projects[3],created_by:actorId,assigned_outdoor_sales_id:actorId,follow_up_owner_id:actorId};
  const x=fixture({branch:'Rasafa',projectRows:[governorate]});
  for(const path of ['sales-flow/[projectId]','measurement-reports/[projectId]','projects/[projectId]/follow-ups']){
    assertHidden(await x.load(`src/app/api/${path}/route`).GET(request(),context(governorate.id)));
  }
  for(const action of ['ready','follow-up','cancel-project','reactivate-project']){
    assertHidden(await x.load('src/app/api/workspace/route').PATCH(request({projectId:governorate.id,action})));
  }
  assertHidden(await x.load('src/app/api/sales-flow/[projectId]/route').POST(request({action:'save'}),context(governorate.id)));
  assertHidden(await x.load('src/app/api/projects/[projectId]/client/route').PATCH(request({clientName:'Changed',expectedClientName:'Original'}),context(governorate.id)));
  assert.equal(x.writes.length+x.rpcCalls.length,0);
  assert.ok(x.reads.every(read=>read.table==='projects'));
  assert.deepEqual(x.authorizationChecks.map(check=>check.args.p_project),[governorate.id,governorate.id]);
});

test('Outdoor Sales still needs project creation or assignment regardless of branch', async () => {
  const projectRows = projects.map(project => ({ ...project, assigned_outdoor_sales_id: otherId }));
  for (const path of ['dashboard', 'workspace', 'offline']) {
    const response = await fixture({ role: 'Outdoor Sales', projectRows }).load(`src/app/api/${path}/route`).GET(request(undefined, path === 'offline' ? '?recovery=1' : ''));
    assert.deepEqual(response.body.projects, []);
  }
  const x = fixture({ role: 'Outdoor Sales', projectRows });
  assertHidden((await x.load('src/lib/workflow/access').salesProject(projects[0].id)).response);
  assertHidden(await x.load('src/app/api/initial-measurements/[projectId]/route').GET(request(), context(projects[0].id)));
});

for (const action of ['finish', 'register']) {
  for (const branch of ['Karkh', 'Rasafa', 'Najaf', null]) {
    test(`offline ${action} rejects cross-branch changes and replayed registrations for ${branch ?? 'unassigned'} employee`, async () => {
      for (const project of projects) {
        const x = fixture({ branch });
        const response = await x.load('src/app/api/offline/route').POST(request(offlineChange(project.id, action)));
        if (action === 'register' && branch === null) {
          assert.equal(response.status, 400);
          assert.equal(x.rpcCalls.length, 0);
        } else if (branch !== null && (project.branch === branch || branch === 'Karkh' && project.branch === 'Governorates')) {
          assert.equal(response.status, 200);
          assert.equal(x.rpcCalls.length, 1);
        } else {
          assertHidden(response);
          assert.equal(x.rpcCalls.length, 0);
        }
      }
    });
  }
}

test('offline preflight database failures do not send writes or disclose project information', async () => {
  const x = fixture({ projectError: { message: 'Private database details' } });
  const response = await x.load('src/app/api/offline/route').POST(request(offlineChange(projects[0].id)));
  assert.equal(response.status, 503);
  assert.equal(x.rpcCalls.length, 0);
  assert.equal(JSON.stringify(response.body).includes('Private database details'), false);
});

for (const branch of ['Karkh','Rasafa','Najaf']) for (const deletedBranch of ['Karkh', 'Rasafa', 'Najaf', 'Governorates', null]) {
  test(`deleted project disclosure for ${branch} respects the access scope of ${deletedBranch ?? 'unassigned'} projects`, async () => {
    const x = fixture({ branch, projectRows: [], deletedBranch, rpcError: { message: 'Project is not available to this employee' } });
    const response = await x.load('src/app/api/offline/route').POST(request(offlineChange(projects[0].id)));
    const allowed=deletedBranch===branch||branch==='Karkh'&&deletedBranch==='Governorates';
    assert.equal(response.status, allowed ? 410 : 409);
    assert.equal(response.body.code, allowed ? 'project_deleted' : undefined);
  });
}

test('a branch transfer during explicit Indoor recovery cannot return projects from the former branch', async () => {
  const x = fixture({ branch: 'Karkh', profileBranch: 'Rasafa', directoryRows: [
    { id: operationId, full_name: 'Former office Outdoor employee', role: 'Outdoor Sales', branch: 'Karkh', is_active: true, status: 'Active' },
    { id: 'former-indoor', full_name: 'Former office Indoor employee', role: 'Indoor Sales', branch: 'Karkh', is_active: true, status: 'Active' },
  ] });
  const response = await x.load('src/app/api/offline/route').GET(request(undefined,'?recovery=1'));
  assert.equal(response.status, 200);
  assert.equal(response.body.actor.branch, 'Rasafa');
  assert.ok(response.body.projects.every(project => project.branch === 'Rasafa'));
  assert.deepEqual(response.body.openings, []);
  assert.deepEqual(response.body.measurementReports, []);
  assert.deepEqual(response.body.outdoorSales.map(employee => employee.id), [otherId, operationId], 'Both Baghdad Outdoor employees remain available across area changes');
  assert.deepEqual(response.body.indoorSales.map(employee => employee.id), [actorId], 'The latest verified office controls Indoor assignment choices');
});

for(const [path,session] of [['workspace',false],['offline',false],['offline',true]]) {
  for(const starter of ['Karkh','Rasafa',null,undefined]) {
    test(`${path}${session?' session':''} carries the current Outdoor monthly rotation seed ${String(starter)}`,async()=>{
      const x=fixture({role:'Outdoor Sales',branch:'Karkh',outdoorRotationStartBranch:starter});
      const response=await x.load(`src/app/api/${path}/route`).GET({...request(),url:`http://localhost:3003/api/${path}${session?'?session=1':path==='offline'?'?recovery=1':''}`});
      assert.equal(response.status,200);
      assert.equal(response.body.actor.outdoorRotationStartBranch,starter??null);
      assert.equal(response.body.actor.branch,'Karkh','Employee office access stays fixed independently of legacy rotation seeds');
      assert.ok(x.reads.some(read=>read.table==='profiles'&&read.fields.includes('outdoor_rotation_start_branch')));
      const currentArea=starter==='Rasafa'?'Rasafa':'Karkh';
      if(!session)assert.deepEqual(response.body.projects.map(project=>project.id),projects.filter(project=>[currentArea,'Governorates'].includes(project.branch)).map(project=>project.id),'Only the current Baghdad area and Governorates remain readable while Najaf stays isolated');
    });
  }
}

test('Indoor live and explicit recovery snapshots do not apply an unrelated Outdoor rotation field',async()=>{
  for(const path of ['workspace','offline']){
    const x=fixture({branch:'Karkh',outdoorRotationStartBranch:'Rasafa'});
    const response=await x.load(`src/app/api/${path}/route`).GET(request(undefined,path==='offline'?'?recovery=1':''));
    assert.equal(response.status,200);
    assert.equal(response.body.actor.branch,'Karkh');
    assert.equal(response.body.actor.outdoorRotationStartBranch,null);
  }
});
