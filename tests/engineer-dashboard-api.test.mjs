import assert from 'node:assert/strict';
import test from 'node:test';
import { typeScriptModules } from './helpers/load-typescript-module.mjs';

const actor = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const projectId = '33333333-3333-4333-8333-333333333333';
const openingIds = ['44444444-4444-4444-8444-444444444444', '55555555-5555-4555-8555-555555555555', '66666666-6666-4666-8666-666666666666'];

function harness({ role = 'Project Engineer', authenticated = true, assignedTo = actor, archived = null, stage = 'quotation', errorTable = '' } = {}) {
  const queries = [], calls = [];
  const project = { id: projectId, project_name: 'Atrium', project_number: 'AL-0042', branch: 'Karkh',
    project_engineer_id: assignedTo, archived_at: archived, sales_status: 'quotation_in_progress', additional_openings_state: null };
  const lines = openingIds.map((id, index) => {
    const opening = { id, floor: 'Roof', room: `Atrium ${index + 1}`, width: 400, height: 300, quantity: 1, opening_type: 'Skylight', opening_direction: null };
    return { opening, glass: null, extras: [], total: index === 2 ? 100 : 0, system: {
      id: `skylight:${id}`, name: 'Skylight', unit: 'item', quantity: 1, rate: index === 2 ? 100 : 0,
      total: index === 2 ? 100 : 0, ...(index === 2 ? {} : { pricePending: true }),
    } };
  });
  const jobs = lines.map((line, index) => ({ id: `${index}-job`, project_id: projectId, opening_id: line.opening.id,
    opening_snapshot: structuredClone(line.opening), status: ['pending', 'draft', 'completed'][index], revision: 1, request_cycle: 1,
    source_workflow_revision: 3, assigned_to: assignedTo, requested_by: other, requested_at: '2026-12-07',
    snapshot: { privateDesign: true }, selling_price_iqd: index === 2 ? 100 : null, engine_version: '53',
    completed_by: index === 2 ? actor : null, completed_at: index === 2 ? '2026-12-07' : null, updated_at: '2026-12-07' }));
  const flow = { project_id: projectId, stage, quotation: { lines, secretCommercialTerms: 'private sales contract' }, signed_at: stage === 'signed' ? '2026-12-07' : null, contract: null, evidence: null, accepted_at: null, accepted_by: null };
  const tables = { projects: [project], sales_workflows: [flow], skylight_calculations: jobs,
    profiles: [{ id: other, full_name: 'Project Engineer', username: 'engineer', branch: null, role: 'Project Engineer', is_active: true, status: 'Active', email: 'private@example.invalid' }],
    skylight_engineer_routing: [{ scope_key: 'all', engineer_id: other, updated_at: '2026-12-07T12:00:00Z', updated_by: actor }],
  };
  const admin = {
    from(table) {
      const filters = [], details = { table, filters: [] }; let columns = '*', maximum = Infinity;
      queries.push(details);
      const query = {
        select(value) { columns = value; details.columns = value; return this; },
        eq(key, value) { details.filters.push(['eq', key, value]); filters.push(row => row[key] === value); return this; },
        in(key, values) { details.filters.push(['in', key, values]); filters.push(row => values.includes(row[key])); return this; },
        order() { return this; }, limit(value) { maximum = value; return this; },
        then(resolve, reject) {
          const selected = (tables[table] ?? []).filter(row => filters.every(filter => filter(row))).slice(0, maximum)
            .map(row => columns === '*' ? structuredClone(row) : Object.fromEntries(columns.split(',').map(key => [key, structuredClone(row[key])])));
          return Promise.resolve({ data: errorTable === table ? null : selected, error: errorTable === table ? { code: 'PGRST205', message: 'missing' } : null }).then(resolve, reject);
        },
      };
      return query;
    },
    async rpc(name, args) { calls.push({ name, args }); return { data: { routing: { scope_key: args.p_scope, engineer_id: args.p_engineer }, assignedProjects: 11 }, error: null }; },
  };
  const load = typeScriptModules({
    'server-only': {},
    'next/server': { NextResponse: { json: (body, options) => ({ body, status: options?.status ?? 200, headers: options?.headers }) } },
    '@/lib/auth/adminServer': { requireRole: async allowed => {
      assert.ok(allowed.includes('Project Engineer'));
      return authenticated ? { ok: true, role, profile: { branch: null }, user: { id: actor } } : { ok: false, status: 401, error: 'Sign in.' };
    } },
    '@/lib/supabase/admin': { createAdminClient: () => admin },
    '@/lib/supabase/config': { hasSupabaseServiceRoleKey: () => true },
    '@/lib/auth/projectBranchAccess': { canAccessProjectRow: () => true },
  });
  const route = load('app/api/skylight-calculations/route');
  const assignments = load('app/api/skylight-calculations/assignments/route');
  return { tables, queries, calls, route, assignments,
    get: () => route.GET(new Request('http://localhost:3003/api/skylight-calculations?view=dashboard')),
    assign: (patch = {}, headers = {}) => assignments.POST(new Request('http://localhost:3003/api/skylight-calculations/assignments', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({ engineerId: other, scope: 'all', expectedUpdatedAt: null, ...patch }),
    })),
  };
}

test('engineer dashboard summarizes assigned skylights and omits sales documents and saved design payloads', async () => {
  const x = harness(); const result = await x.get();
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.summary, { pending: 1, draft: 1, completed: 1, projects: 1 });
  assert.equal(result.body.canAssign, false);
  assert.equal(result.body.calculations[0].projectNumber, 'AL-0042');
  assert.equal(result.body.calculations[0].branch, 'Karkh');
  assert.ok(x.queries.filter(query => query.table === 'skylight_calculations').every(query => query.filters.some(filter => filter[1] === 'assigned_to' && filter[2] === actor)));
  const serialized = JSON.stringify(result.body);
  for (const secret of ['secretCommercialTerms', 'private sales contract', 'privateDesign', '"snapshot":', 'email']) assert.ok(!serialized.includes(secret), secret);
  assert.equal(result.headers['Cache-Control'], 'private, no-store');
});

test('unauthenticated, sales and finance accounts cannot read the engineer workload', async () => {
  const anonymous = harness({ authenticated: false }); assert.equal((await anonymous.get()).status, 401); assert.equal(anonymous.queries.length, 0);
  for (const role of ['Indoor Sales', 'Sales Manager', 'CFO']) {
    const x = harness({ role }); assert.equal((await x.get()).status, 403); assert.equal(x.queries.length, 0);
  }
});

test('dashboard excludes unassigned, reassigned, archived, removed and changed openings', async () => {
  for (const assignedTo of [other, null]) assert.equal((await harness({ assignedTo }).get()).body.calculations.length, 0);
  assert.equal((await harness({ archived: '2026-12-07' }).get()).body.calculations.length, 0);
  const reassign = harness(); reassign.tables.projects[0].project_engineer_id = other;
  assert.equal((await reassign.get()).body.calculations.length, 0);
  const removed = harness(); removed.tables.sales_workflows[0].quotation.lines = [];
  assert.equal((await removed.get()).body.calculations.length, 0);
  const changed = harness(); changed.tables.sales_workflows[0].quotation.lines[0].opening.width = 500;
  assert.deepEqual((await changed.get()).body.summary, { pending: 0, draft: 1, completed: 1, projects: 1 });
});

test('independent pending and completed skylights remain available after the main contract is signed', async () => {
  const x = harness({ stage: 'signed' });
  const result = await x.get();
  assert.deepEqual(result.body.summary, { pending: 1, draft: 1, completed: 1, projects: 1 });
  assert.ok(result.body.calculations.some(item => item.status === 'completed'));
});

test('manager workload permits configuration without relaxing engineer project ownership', async () => {
  const x = harness({ role: 'Admin', assignedTo: other });
  const result = await x.get(); assert.equal(result.status, 200); assert.equal(result.body.canAssign, true); assert.equal(result.body.calculations.length, 3);
});

test('dashboard returns a stable empty state and reports migration failures without data', async () => {
  const x = harness(); x.tables.skylight_calculations = [];
  assert.deepEqual((await x.get()).body.summary, { pending: 0, draft: 0, completed: 0, projects: 0 });
  const unavailable = harness({ errorTable: 'skylight_calculations' });
  assert.equal((await unavailable.get()).status, 503);
});

test('only managers can read routing settings and directory output omits employee email', async () => {
  const engineer = harness(); assert.equal((await engineer.assignments.GET()).status, 403); assert.equal(engineer.queries.length, 0);
  const manager = harness({ role: 'Admin' }); const result = await manager.assignments.GET();
  assert.equal(result.status, 200); assert.equal(result.body.engineers[0].username, 'engineer');
  assert.ok(!JSON.stringify(result.body).includes('private@example.invalid'));
  assert.deepEqual(result.body.routes, [{ scope: 'all', engineerId: other, updatedAt: '2026-12-07T12:00:00Z' }]);
});

test('routing writes validate scope and expected timestamp, reject CSRF, and use the authenticated manager actor', async () => {
  const engineer = harness(); assert.equal((await engineer.assign()).status, 403); assert.equal(engineer.calls.length, 0);
  const x = harness({ role: 'Admin' });
  for (const patch of [{ engineerId: 'bad' }, { scope: 'Governorates' }, { expectedUpdatedAt: 'bad' }]) assert.equal((await x.assign(patch)).status, 400);
  assert.equal((await x.assign({}, { Origin: 'https://attacker.example' })).status, 403);
  assert.equal(x.calls.length, 0);
  assert.equal((await x.assign({ actorId: other })).status, 200);
  assert.deepEqual(x.calls, [{ name: 'configure_skylight_engineer_routing', args: { p_scope: 'all', p_engineer: other, p_expected_updated_at: null, p_actor: actor } }]);
});
