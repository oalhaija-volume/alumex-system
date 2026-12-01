import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { projectListFixture, uuid } from './helpers/project-list-fixture.mjs';

const projectId = uuid(1), actorId = uuid(9000);
function fixture({ role = 'Admin', signedIn = true, error = null, rows = [] } = {}) {
  const calls = [], filters = [];
  const admin = {
    rpc: async (name, args) => { calls.push({ name, args }); return { data: {}, error }; },
    from: table => {
      calls.push({ table });
      const chain = Object.fromEntries(['select', 'order', 'range', 'eq', 'not', 'or'].map(method => [method, (...args) => { filters.push({ method, args }); return chain; }]));
      chain.then = (resolve, reject) => Promise.resolve({ data: rows, error }).then(resolve, reject);
      return chain;
    },
  };
  const permitted = allowed => !signedIn ? { ok: false, status: 401, error: 'Sign in.' } : allowed.includes(role) ? { ok: true, role, user: { id: actorId } } : { ok: false, status: 403, error: 'Forbidden.' };
  const dependencies = {
    'next/server': { NextResponse: { json: (body, options = {}) => ({ body, status: options.status ?? 200, headers: options.headers }) } },
    '@/lib/auth/adminServer': { requireRole: async allowed => permitted(allowed), requireAdminUser: async () => permitted(['Admin']) },
    '@/lib/supabase/admin': { createAdminClient: actor => { assert.equal(actor, actorId); return admin; } },
    '@/lib/supabase/config': { hasSupabaseServiceRoleKey: () => true },
  };
  const load = name => {
    const api = {};
    const code = ts.transpileModule(readFileSync(new URL(`../src/app/api/${name}/route.ts`, import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    new Function('require', 'exports', code)(name => dependencies[name] ?? {}, api);
    return api;
  };
  return { workspace: load('workspace'), activity: load('admin/activity-log'), calls, filters };
}
const body = value => ({ json: async () => value });
for (const role of ['Admin', 'Indoor Sales', 'Sales Manager', 'Outdoor Sales', 'CEO', 'Sales Director', 'Company Owner', 'HR']) {
  test(`${role}: archive authorization and server-supplied actor`, async () => {
    const f = fixture({ role });
    const result = await f.workspace.DELETE(body({ projectId, confirmed: true, actor: uuid(99) }));
    const allowed = role === 'Admin' || role === 'Indoor Sales';
    assert.equal(result.status, allowed ? 200 : 403);
    assert.deepEqual(f.calls, allowed ? [{ name: 'archive_projects', args: { p_project_ids: [projectId], p_actor: actorId } }] : []);
    if (allowed) assert.deepEqual(result.body, { ok: true, archived: true });
  });
  test(`${role}: activity and restore are admin-only`, async () => {
    const f = fixture({ role });
    assert.equal((await f.activity.GET(new Request('http://localhost:3003/api/admin/activity-log'))).status, role === 'Admin' ? 200 : 403);
    const response = await f.activity.POST(body({ projectId, confirmed: true, actor: uuid(99) }));
    assert.equal(response.status, role === 'Admin' ? 200 : 403);
    if (role === 'Admin') assert.deepEqual(f.calls.at(-1), { name: 'restore_project', args: { p_project: projectId, p_actor: actorId } });
    else assert.deepEqual(f.calls, []);
  });
}
test('unsigned requests never query business data', async () => {
  const f = fixture({ signedIn: false });
  assert.equal((await f.workspace.DELETE(body({ projectId, confirmed: true }))).status, 401);
  assert.equal((await f.activity.GET(new Request('http://localhost:3003/api/admin/activity-log'))).status, 401);
  assert.equal((await f.activity.POST(body({ projectId, confirmed: true }))).status, 401);
  assert.deepEqual(f.calls, []);
});
test('archive/restore require valid IDs and explicit confirmation', async () => {
  for (const payload of [null, {}, { projectId }, { projectId, confirmed: 'true' }, { projectId: 'invalid', confirmed: true }]) {
    const f = fixture();
    assert.equal((await f.workspace.DELETE(body(payload))).status, 400);
    assert.equal((await f.activity.POST(body(payload))).status, 400);
    assert.deepEqual(f.calls, []);
  }
});
test('failed archive/restore report failure without deleting files or returning success', async () => {
  for (const code of ['PGRST202', 'P0001']) {
    const f = fixture({ error: { code } });
    assert.equal((await f.workspace.DELETE(body({ projectId, confirmed: true }))).status, code === 'PGRST202' ? 503 : 409);
    assert.equal((await f.activity.POST(body({ projectId, confirmed: true }))).status, code === 'PGRST202' ? 503 : 409);
    assert.equal(f.calls.every(call => call.name === 'archive_projects' || call.name === 'restore_project'), true);
  }
});
test('activity pagination and deleted filter use current project archival state', async () => {
  const f = fixture({ rows: [{ id: 3 }, { id: 2 }, { id: 1 }] });
  const response = await f.activity.GET(new Request('http://localhost:3003/api/admin/activity-log?offset=10&limit=2&archived=true&action=project_deleted&q=Ali,(x).%'));
  assert.deepEqual(response.body, { events: [{ id: 3 }, { id: 2 }], hasMore: true });
  assert.equal(response.headers['Cache-Control'], 'private, no-store');
  assert.ok(f.filters.some(f => f.method === 'range' && f.args[0] === 10 && f.args[1] === 12));
  assert.ok(f.filters.some(f => f.method === 'not' && f.args[0] === 'project_archived_at'));
  assert.ok(f.filters.find(f => f.method === 'or').args[0].includes('Ali  x'));
  assert.ok(!f.filters.find(f => f.method === 'or').args[0].includes('('));
});
test('invalid activity filters cannot query data', async () => {
  for (const query of ['offset=-1', 'offset=1.5', 'limit=0', 'limit=101', 'archived=yes', 'action=x,or(y)']) {
    const f = fixture();
    assert.equal((await f.activity.GET(new Request(`http://localhost:3003/api/admin/activity-log?${query}`))).status, 400);
    assert.deepEqual(f.calls, []);
  }
});
test('archived projects disappear from lists, dashboard counts, and scoped detail', async () => {
  for (const query of ['', '?view=projects', '?view=dashboard', `?projectId=${uuid(1)}`]) {
    const f = projectListFixture({ count: 4 });
    f.tables.projects[0].archived_at = '2026-12-01T12:00:00Z';
    const response = await f.get(query);
    assert.equal(response.status, 200);
    assert.ok(response.body.projects.every(project => project.id !== uuid(1)));
    if (response.body.pagination) assert.equal(response.body.pagination.totalProjects, 3);
  }
});

test('saved work reports deletion only to employees who had project access', async () => {
  for (const [role, allowed] of [['Indoor Sales', true], ['Indoor Sales', false], ['Outdoor Sales', true], ['Outdoor Sales', false]]) {
    const f = projectListFixture({ count: 4, role, branch: 'Karkh' });
    const project = f.tables.projects[3];
    Object.assign(project, { archived_at: '2026-12-01T12:00:00Z', branch: allowed || role === 'Outdoor Sales' ? 'Governorates' : 'Rasafa', created_by: allowed ? actorId : uuid(30), assigned_outdoor_sales_id: uuid(31) });
    const response = await f.load('src/app/api/offline/route').POST(body({ id: uuid(25), userId: actorId, projectId: project.id, action: role === 'Outdoor Sales' ? 'finish' : 'ready', payload: {}, recordedAt: '2026-12-01T12:00:00Z' }));
    assert.equal(response.status, allowed ? 410 : 404);
    assert.equal(response.body.code, allowed ? 'project_deleted' : undefined);
    assert.equal(f.reads.some(read => read.table === 'audit_events'), false, 'Deletion feedback does not expose the Admin log');
  }
});
