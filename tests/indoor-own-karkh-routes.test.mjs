import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import { typeScriptModules } from './helpers/load-typescript-module.mjs';

const employeeId = '11111111-1111-4111-8111-111111111111';
const otherId = '22222222-2222-4222-8222-222222222222';
const adminId = '33333333-3333-4333-8333-333333333333';
const timestamp = '2026-12-14T09:00:00Z';
const projectRows = [
  ['Rasafa', employeeId], ['Rasafa', otherId], ['Karkh', employeeId],
  ['Karkh', otherId], ['Karkh', null], ['Governorates', employeeId], ['Najaf', employeeId],
].map(([branch, created_by], index) => ({
  id: `${String(index + 4).repeat(8)}-4444-4444-8444-444444444444`,
  branch, created_by, client_id: `client-${index}`, project_number: `PRJ-FIXTURE-${index}`,
  project_name: `Synthetic ${branch} ${index}`, address: 'Synthetic test location', governorate: null,
  governorate_office: null, archived_at: null, created_at: timestamp, updated_at: timestamp,
  structure_readiness: 'not_ready', sales_status: 'new_lead', follow_up_owner_id: employeeId,
  assigned_outdoor_sales_id: employeeId, measurement_assignment_id: null, next_follow_up_at: null,
}));
const ownKarkh = projectRows[2], otherKarkh = projectRows[3];
const visibleIds = projectRows.slice(0, 3).map(row => row.id);
const responseJson = (body, options) => Response.json(body, options);

function fixture({ permission = true, role = 'Indoor Sales', rows = projectRows } = {}) {
  const reads = [], rpcCalls = [], writes = [];
  const userId = role === 'Admin' ? adminId : employeeId;
  const profile = { id: employeeId, full_name: 'Synthetic indoor employee', username: 'synthetic-indoor',
    role: 'Indoor Sales', branch: 'Rasafa', indoor_own_karkh_projects: permission,
    is_active: true, status: 'Active', outdoor_rotation_start_branch: null };
  const tables = {
    profiles: [profile, { ...profile, id: otherId, full_name: 'Synthetic other employee', indoor_own_karkh_projects: false },
      { ...profile, id: adminId, role: 'Admin', indoor_own_karkh_projects: false }],
    projects: structuredClone(rows), field_sync_receipts: [],
    clients: projectRows.map(row => ({ id: row.client_id, client_name: `Client ${row.id}`, mobile: '07000000000' })),
  };
  const admin = {
    from(table) {
      assert.ok(table in tables, `Unexpected table ${table}`);
      const predicates = [];
      let columns, mutation, offset = 0, last = Infinity;
      const query = {
        select(value) { columns = value; return this; },
        eq(key, value) { predicates.push(row => row[key] === value); return this; },
        is(key, value) { predicates.push(row => row[key] === value); return this; },
        in(key, values) { predicates.push(row => values.includes(row[key])); return this; },
        or(expression) {
          assert.equal(table, 'profiles');
          assert.equal(expression, 'branch.eq.Rasafa,and(role.eq."Outdoor Sales",branch.in.(Karkh,Rasafa))');
          predicates.push(row => row.branch === 'Rasafa' || row.role === 'Outdoor Sales' && ['Karkh', 'Rasafa'].includes(row.branch));
          return this;
        },
        order() { return this; },
        range(start, end) { offset = start; last = end; return this; },
        update(value) { mutation = value; return this; },
        then(resolve, reject) { return Promise.resolve(result(false)).then(resolve, reject); },
        single() { return Promise.resolve(result(true)); },
        maybeSingle() { return Promise.resolve(result(true)); },
      };
      function result(single) {
        const matched = tables[table].filter(row => predicates.every(predicate => predicate(row))).slice(offset, last + 1);
        if (mutation) writes.push({ table, ids: matched.map(row => row.id), mutation });
        else reads.push({ table, columns, ids: matched.map(row => row.id) });
        const data = mutation ? matched.map(row => ({ ...row, ...mutation })) : matched;
        return { data: single ? data[0] ?? null : data, error: null };
      }
      return query;
    },
    async rpc(name, input) { rpcCalls.push({ name, input }); return { data: { projectId: ownKarkh.id }, error: null }; },
  };
  const load = typeScriptModules({
    'server-only': {},
    'next/server': { NextResponse: { json: responseJson } },
    '@/lib/auth/adminServer': { requireRole: async allowed => {
      if (!allowed.includes(role)) return { ok: false, status: 403, error: 'You do not have permission to complete this action.' };
      return { ok: true, role, user: { id: userId }, profile: role === 'Admin' ? { ...profile, role } : profile };
    } },
    '@/lib/supabase/admin': { createAdminClient: () => admin },
    '@/lib/supabase/config': { hasSupabaseServiceRoleKey: () => true },
    react: { ...React, cache: callback => callback },
    'react/jsx-runtime': jsxRuntime,
    '@/components/i18n/I18nProvider': { useI18n: () => ({ term: value => value }) },
    './ui': { field: 'field' },
  });
  return { load, reads, rpcCalls, writes, profile, tables };
}
const request = (path, body) => new Request(`http://localhost:3003${path}`, body === undefined ? undefined
  : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const registration = extra => ({
  client: { clientName: 'Synthetic new client', mobile: '07000000000', clientType: 'individual' },
  project: { branch: 'Karkh', address: 'Synthetic site', assignedOutdoorSalesId: employeeId,
    structureReadiness: 'not_ready', locationLatitude: 33.3, locationLongitude: 44.4 },
  ...extra,
});

test('online registration permits Karkh from the trusted profile and preserves the authenticated creator', async () => {
  const x = fixture();
  const response = await x.load('app/api/sales-intake/route').POST(request('/api/sales-intake', registration({
    actor: { id: otherId }, createdBy: otherId, indoorOwnKarkhProjects: false,
  })));
  assert.equal(response.status, 201);
  assert.equal(x.rpcCalls.length, 1);
  assert.equal(x.rpcCalls[0].input.p_actor, employeeId);
  assert.equal(x.rpcCalls[0].input.p_payload.project.branch, 'Karkh');
  assert.equal(x.rpcCalls[0].input.p_payload.project.createdBy, undefined);
});

test('forging a registration capability cannot authorize an ordinary Rasafa employee', async () => {
  const x = fixture({ permission: false });
  const response = await x.load('app/api/sales-intake/route').POST(request('/api/sales-intake', registration({
    indoorOwnKarkhProjects: true, indoor_own_karkh_projects: true,
    actor: { id: employeeId, indoorOwnKarkhProjects: true },
  })));
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /from your branch/);
  assert.deepEqual(x.rpcCalls, []);
});

test('the server intake state loads the permission from the authenticated employee profile', async () => {
  const x = fixture();
  const state = await x.load('lib/intake/server').getIntakeEmployeeState({ ok: true, role: 'Indoor Sales',
    user: { id: employeeId }, profile: { full_name: 'Synthetic indoor employee', branch: 'Rasafa' } });
  assert.equal(state.actor.id, employeeId);
  assert.equal(state.actor.branch, 'Rasafa');
  assert.equal(state.actor.indoorOwnKarkhProjects, true);
  assert(x.reads.some(row => row.table === 'profiles' && row.columns.includes('indoor_own_karkh_projects')));
});

for (const view of ['', '?view=dashboard', '?view=projects']) {
  test(`workspace ${view || 'full'} returns all Rasafa and only personally created Karkh projects`, async () => {
    const x = fixture();
    const response = await x.load('app/api/workspace/route').GET(request(`/api/workspace${view}`));
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(body.projects.map(row => row.id).sort(), [...visibleIds].sort());
    assert.equal(body.actor.branch, 'Rasafa');
    assert.equal(body.actor.indoorOwnKarkhProjects, true);
    assert.equal(body.indoorSales.find(employee => employee.id === employeeId).indoorOwnKarkhProjects, true);
    const allowedClients = new Set(projectRows.slice(0, 3).map(row => row.client_id));
    assert(x.reads.filter(row => row.table === 'clients').every(row => row.ids.every(id => allowedClients.has(id))), 'Hidden projects must not cause client lookups.');
  });
}

test('the employee dashboard applies the same creator boundary', async () => {
  const response = await fixture().load('app/api/dashboard/route').GET();
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).projects.map(row => row.id).sort(), [...visibleIds].sort());
});

test('direct workspace and commercial access rejects Karkh projects attributed or assigned to the employee but created by someone else', async () => {
  for (const scope of [false, true, 'commercial']) {
    const x = fixture();
    assert.equal((await x.load('lib/workflow/access').salesProject(ownKarkh.id, scope)).project.id, ownKarkh.id);
    const hidden = await x.load('lib/workflow/access').salesProject(otherKarkh.id, scope);
    assert.equal(hidden.response.status, 404);
    assert.deepEqual(await hidden.response.json(), { error: 'Project not found.' });
  }
});

test('ordinary Rasafa employees remain unable to see personally created Karkh projects', async () => {
  const x = fixture({ permission: false });
  const response = await x.load('app/api/workspace/route').GET(request('/api/workspace?view=dashboard'));
  assert.deepEqual((await response.json()).projects.map(row => row.id).sort(), projectRows.slice(0, 2).map(row => row.id).sort());
  assert.equal((await x.load('lib/workflow/access').salesProject(ownKarkh.id, true)).response.status, 404);
});

for (const [module, method] of [
  ['lib/contracts/documentRevisionsServer', 'contractRevisionReadAccess'],
  ['lib/skylight-workflow/server', 'skylightProjectAccess'],
]) {
  test(`${method} uses the trusted capability and selects the immutable creator before document access`, async () => {
    const x = fixture();
    const access = x.load(module)[method];
    assert.equal((await access(ownKarkh.id)).response, undefined);
    assert.equal((await access(otherKarkh.id)).response.status, 404);
    assert(x.reads.filter(row => row.table === 'projects').every(row => row.columns.split(',').includes('created_by')));
    assert.equal(x.reads.some(row => row.table === 'clients'), false);
  });
}

test('the creator capability does not grant leadership-only project overview routes', async () => {
  const x = fixture();
  const access = await x.load('lib/workflow/projectOverviewServer').projectOverviewAccess(ownKarkh.id);
  assert.equal(access.response.status, 403);
  assert.deepEqual(x.reads, []);
});

for (const project of [ownKarkh, otherKarkh, projectRows[1]]) {
  test(`follow-up mutation ${project.id} uses the same project visibility and authenticated actor`, async () => {
    const x = fixture();
    const response = await x.load('app/api/workspace/route').PATCH(request('/api/workspace', {
      projectId: project.id, action: 'follow-up', followUpOwnerId: employeeId,
      nextFollowUp: '2026-12-15T09:00:00Z', followUpType: 'call', note: 'Synthetic follow-up',
    }));
    const visible = project.id !== otherKarkh.id;
    assert.equal(response.status, visible ? 200 : 404);
    assert.equal(x.rpcCalls.length, visible ? 1 : 0);
    if (visible) assert.equal(x.rpcCalls[0].input.p_actor, employeeId);
  });
}

test('follow-up owner choices include the permitted Rasafa creator only on her own Karkh projects', () => {
  const x = fixture();
  const { FollowUpFields } = x.load('components/workflow/FollowUpFields');
  const employee = { id: employeeId, name: 'Synthetic indoor employee', role: 'Indoor Sales', branch: 'Rasafa', indoorOwnKarkhProjects: true };
  const employees = [employee, { ...employee, id: otherId, name: 'Other Rasafa', indoorOwnKarkhProjects: false }];
  for (const project of [ownKarkh, otherKarkh, projectRows[1]]) {
    const html = renderToStaticMarkup(React.createElement(FollowUpFields, { project, actor: employee, indoorSales: employees }));
    assert.equal(html.includes(`value="${employeeId}"`), project.id !== otherKarkh.id);
    if (project.branch === 'Karkh') assert.equal(html.includes(`value="${otherId}"`), false);
  }
});

test('leadership can assign the employee only to personally created Karkh or any Rasafa project', async () => {
  for (const project of [ownKarkh, otherKarkh, projectRows[1]]) {
    const x = fixture({ role: 'Admin' });
    const response = await x.load('app/api/projects/[projectId]/indoor-sales/route').PATCH(
      request('/api/projects/fixture/indoor-sales', { followUpOwnerId: employeeId, expectedUpdatedAt: timestamp }),
      { params: Promise.resolve({ projectId: project.id }) },
    );
    const eligible = project.id !== otherKarkh.id;
    assert.equal(response.status, eligible ? 200 : 400);
    assert.equal(x.writes.length, eligible ? 1 : 0);
    if (eligible) assert.equal(x.writes[0].mutation.follow_up_owner_id, employeeId);
  }
});

test('client and project edit affordances require Karkh creator ownership as well as the profile permission', () => {
  const x = fixture();
  const actor = { id: employeeId, role: 'Indoor Sales', branch: 'Rasafa', indoorOwnKarkhProjects: true };
  const { canRenameClient } = x.load('lib/clients/name');
  const { canEditClientPhone } = x.load('lib/clients/phone');
  const { canRenameProject } = x.load('lib/workflow/projectName');
  for (const project of [ownKarkh, otherKarkh, projectRows[1]]) {
    const expected = project.id !== otherKarkh.id;
    assert.equal(canRenameClient(project, actor), expected);
    assert.equal(canEditClientPhone(project, actor), expected);
    assert.equal(canRenameProject(project, actor), expected);
  }
});
