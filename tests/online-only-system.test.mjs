import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import { typeScriptModules } from './helpers/load-typescript-module.mjs';

const employee = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const projectId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const operationId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const freshProject = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const loadPure = typeScriptModules();
const { appRoles } = loadPure('lib/auth/roles');
const policy = loadPure('lib/offline/policy');

function route(path, dependencies) {
  const output = {};
  const source = ts.transpileModule(readFileSync(path, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  new Function('require', 'exports', source)(name => dependencies[name] ?? {}, output);
  return output;
}

test('every system role, unknown role and absent account requires a live connection', () => {
  for (const role of [...appRoles, 'Finance', 'Sales User', 'Unknown role', null, undefined]) {
    assert.equal(policy.canUseOfflineWorkspace(role), false, String(role));
  }
});

for (const role of appRoles) test(`${role} can verify an active online session without business data`, async () => {
  let checked = false;
  const api = route('src/app/api/auth/session/route.ts', {
    'next/server': { NextResponse: Response },
    '@/lib/auth/roles': { appRoles },
    '@/lib/auth/adminServer': { requireRole: async (roles, options) => {
      assert.deepEqual(roles, appRoles);
      assert.equal(options.allowFinance, true);
      checked = true;
      return { ok: true, user: { id: employee }, role, profile: { full_name: 'Online employee', username: 'employee', branch: 'Rasafa', outdoor_rotation_start_branch: 'Rasafa' }, outdoorTeamMemberIds: [employee] };
    } },
  });
  const response = await api.GET();
  assert.equal(checked, true); assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.actor.id, employee); assert.equal(data.actor.role, role);
  assert.equal(data.actor.name, 'Online employee'); assert.equal(data.actor.branch, 'Rasafa');
  assert.match(response.headers.get('Cache-Control'), /no-store/);
  assert.equal('projects' in data, false); assert.equal('user' in data, false);
});

for (const status of [401, 403, 500]) test(`online identity preserves authentication failure ${status}`, async () => {
  const api = route('src/app/api/auth/session/route.ts', {
    'next/server': { NextResponse: Response }, '@/lib/auth/roles': { appRoles },
    '@/lib/auth/adminServer': { requireRole: async () => ({ ok: false, status, error: 'Session cannot be verified.' }) },
  });
  const response = await api.GET();
  assert.equal(response.status, status);
  assert.deepEqual(await response.json(), { error: 'Session cannot be verified.' });
});

for (const role of ['Admin', 'Indoor Sales', 'Outdoor Sales', 'Sales Manager', 'Sales Director', 'CEO', 'Company Owner']) test(`${role} cannot download a new offline workspace or quotation snapshot`, async () => {
  for (const path of ['src/app/api/offline/route.ts', 'src/app/api/offline/quotations/route.ts']) {
    const api = route(path, {
      'next/server': { NextResponse: Response }, '@/lib/offline/policy': policy,
      '@/lib/auth/adminServer': { requireRole: async () => ({ ok: true, user: { id: employee }, role }) },
      '@/lib/supabase/admin': { createAdminClient: () => { throw new Error('Denied download queried business data'); } },
    });
    const response = await api.GET(new Request('https://example.test/api/offline'));
    assert.equal(response.status, 403); assert.equal((await response.json()).error, policy.indoorOnlineRequiredMessage);
    assert.match(response.headers.get('Cache-Control'), /no-store/);
  }
});

function transport(t, { online = true, role = 'Outdoor Sales', retained = false, storageError = false, deferStorage = false, device = true } = {}) {
  const descriptors = new Map(['window', 'navigator', 'fetch'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  t.after(() => { for (const [key, descriptor] of descriptors) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key); } });
  const actor = { id: employee, name: 'Online employee', role, branch: 'Rasafa', outdoorRotationStartBranch: 'Rasafa' };
  const branch = role === 'Outdoor Sales' ? loadPure('lib/intake/outdoorRotation').outdoorSalesBranch(actor) : 'Rasafa';
  let state = { actor, projects: [{ id: projectId, project_number: 'PRJ-RETAINED', project_name: 'Old device project', branch, structure_readiness: 'ready', sales_status: 'new_lead', created_by: employee, assigned_outdoor_sales_id: employee, updated_at: '2026-12-03T08:00:00Z' }], openings: [], queue: retained ? [{ id: operationId, userId: employee, projectId, action: 'reopen', payload: {}, recordedAt: '2026-12-03T08:00:00Z' }] : [], syncedAt: null };
  let writes = 0, reads = 0, active = employee;
  const calls = [];
  globalThis.window = { location: { pathname: '/projects' }, addEventListener() {}, dispatchEvent() {} };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine: online } });
  globalThis.fetch = async (url, init) => { calls.push({ url, init }); return Response.json({ projectId: freshProject, fromServer: true }); };
  const read = async () => { reads++; if (deferStorage) return new Promise(() => {}); if (storageError) throw new Error('Device storage unavailable'); return structuredClone(state); };
  const store = { activeFieldUser: () => active, setFieldUser: value => { active = value; }, readFieldState: read, readStoredFieldState: read,
    updateFieldState: async (id, update) => { assert.equal(id, employee); writes++; state = update(structuredClone(state)); return structuredClone(state); } };
  const load = typeScriptModules({ './store': store, '@/lib/offline/store': store, './device': { isOfflineDevice: () => device } });
  return { client: load('lib/offline/client'), quotations: load('lib/offline/quotations'), calls, get writes() { return writes; }, get reads() { return reads; }, get state() { return structuredClone(state); } };
}

for (const role of ['Outdoor Sales', 'Indoor Sales', 'Admin', 'Branch Manager', 'Operations Manager', 'HR', 'Finance Manager']) test(`${role} cannot read cached projects or create changes while disconnected`, async t => {
  const x = transport(t, { online: false, role });
  const before = x.state;
  for (const [url, init] of [['/api/workspace'], ['/api/sales-intake', { method: 'POST', body: JSON.stringify({ registrationActorId: employee, client: { clientName: 'New project' }, project: {} }) }]]) {
    const response = await x.client.fieldFetch(url, init);
    assert.equal(response.status, 503); assert.equal((await response.json()).error, policy.indoorOnlineRequiredMessage);
  }
  assert.equal(x.calls.length, 0); assert.equal(x.writes, 0); assert.deepEqual(x.state, before);
});

test('network failure never falls back to a cached project or an offline registration', async t => {
  const x = transport(t);
  globalThis.fetch = async () => { throw new TypeError('Network unavailable'); };
  for (const [url, init] of [['/api/workspace'], ['/api/sales-intake', { method: 'POST', body: '{}' }]]) {
    const response = await x.client.fieldFetch(url, init);
    assert.equal(response.status, 503); assert.equal((await response.json()).error, policy.indoorOnlineRequiredMessage);
  }
  assert.equal(x.writes, 0); assert.equal(x.state.queue.length, 0);
});

test('Outdoor registration waits for the server response and never queues a new project', async t => {
  const x = transport(t);
  let acknowledge;
  globalThis.fetch = () => new Promise(resolve => { acknowledge = resolve; });
  let settled = false;
  const pending = x.client.fieldFetch('/api/sales-intake', { method: 'POST', body: JSON.stringify({ registrationActorId: employee, client: { clientName: 'New server project' }, project: { structureReadiness: 'not_ready' } }) }).then(response => { settled = true; return response; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(settled, false, 'A local pending:true result must not report a completed registration');
  assert.equal(x.writes, 0);
  acknowledge(Response.json({ projectId: freshProject }, { status: 201 }));
  const response = await pending;
  assert.equal(response.status, 201); assert.deepEqual(await response.json(), { projectId: freshProject });
  assert.equal(x.writes, 0); assert.equal(x.state.queue.length, 0);
});

test('new online work remains usable when browser device storage is unavailable', async t => {
  const x = transport(t, { storageError: true });
  const response = await x.client.fieldFetch('/api/sales-intake', { method: 'POST', body: '{}' });
  assert.equal(response.status, 200); assert.equal((await response.json()).fromServer, true); assert.equal(x.writes, 0);
});

test('live project reads do not wait for blocked device storage', async t => {
  const x = transport(t, { deferStorage: true });
  const pending = x.client.fieldFetch('/api/workspace');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(x.calls.length, 1, 'The live project request must start independently of IndexedDB');
  const response = await pending;
  assert.equal((await response.json()).fromServer, true); assert.equal(x.reads, 0); assert.equal(x.writes, 0);
});

test('live quotation reads do not wait for blocked device storage', async t => {
  const x = transport(t, { deferStorage: true, role: 'Sales Manager' });
  const pending = x.quotations.quotationFetch(`/api/sales-flow/${projectId}`);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(x.calls.length, 1, 'The live quotation request must start independently of IndexedDB');
  const response = await pending;
  assert.equal((await response.json()).fromServer, true); assert.equal(x.reads, 0); assert.equal(x.writes, 0);
});

test('unsupported browsers also require a live connection', async t => {
  const x = transport(t, { online: false, device: false });
  const response = await x.client.fieldFetch('/api/workspace');
  assert.equal(response.status, 503); assert.equal(x.calls.length, 0);
});

test('server validation errors remain failures and do not create queued retries', async t => {
  const x = transport(t);
  globalThis.fetch = async () => Response.json({ error: 'Choose the project branch.' }, { status: 400 });
  const response = await x.client.fieldFetch('/api/sales-intake', { method: 'POST', body: '{}' });
  assert.equal(response.status, 400); assert.deepEqual(await response.json(), { error: 'Choose the project branch.' });
  assert.equal(x.writes, 0); assert.equal(x.state.queue.length, 0);
});

test('retained work prevents overwriting its project but is preserved while disconnected', async t => {
  const x = transport(t, { retained: true });
  const before = x.state;
  const response = await x.client.fieldFetch('/api/workspace', { method: 'PATCH', body: JSON.stringify({ projectId, action: 'rename-project', projectName: 'New title' }) });
  assert.equal(response.status, 409); assert.equal(x.calls.length, 0); assert.deepEqual(x.state, before);
  navigator.onLine = false;
  await x.client.syncFieldChanges();
  assert.equal(x.calls.length, 0); assert.deepEqual(x.state, before);
});

test('the original employee can still synchronize a retained operation while online', async t => {
  const x = transport(t, { retained: true });
  const requests = [];
  globalThis.fetch = async (url, init) => {
    requests.push({ url, init });
    if (url === '/api/offline?session=1') return Response.json({ actor: x.state.actor });
    assert.equal(url, '/api/offline'); assert.equal(init.method, 'POST');
    const body = JSON.parse(init.body); assert.equal(body.id, operationId); assert.equal(body.userId, employee);
    return Response.json({ project: { ...x.state.projects[0], updated_at: '2026-12-03T09:00:00Z' } });
  };
  await x.client.syncFieldChanges();
  assert.equal(requests.length, 2); assert.equal(x.state.queue.length, 0);
  assert.equal(x.state.projects[0].project_name, 'Old device project');
});

for (const online of [false, true]) test(`quotation reads and saves cannot create offline drafts when online=${online}`, async t => {
  const x = transport(t, { online, role: 'Sales Manager' });
  if (online) globalThis.fetch = async () => { throw new TypeError('Network unavailable'); };
  const before = x.state;
  for (const init of [undefined, { method: 'POST', body: JSON.stringify({ action: 'save' }) }]) {
    const response = await x.quotations.quotationFetch(`/api/sales-flow/${projectId}`, init);
    assert.equal(response.status, 503); assert.equal((await response.json()).error, policy.indoorOnlineRequiredMessage);
  }
  assert.equal(x.writes, 0); assert.deepEqual(x.state, before);
});

test('verified online identity survives storage quota errors without retaining another account marker', () => {
  const previousWindow = globalThis.window, previousStorage = globalThis.localStorage;
  let stored = null, writable = false;
  globalThis.window = { dispatchEvent() {} };
  globalThis.localStorage = {
    getItem() { return stored; },
    setItem(_key, value) { if (!writable) throw new Error('Quota exceeded'); stored = value; },
    removeItem() { if (!writable) throw new Error('Quota exceeded'); stored = null; },
  };
  try {
    const current = route('src/lib/offline/store.ts', { './projectAccess': { visibleFieldState: value => value } });
    current.setFieldUser('verified-employee');
    assert.equal(current.activeFieldUser(), 'verified-employee');
    stored = 'another-tab-account';
    assert.equal(current.activeFieldUser(), 'another-tab-account', 'A real account switch supersedes the memory fallback');
    current.setFieldUser('verified-new-employee');
    assert.equal(current.activeFieldUser(), 'verified-new-employee');
    current.setFieldUser(null);
    assert.equal(current.activeFieldUser(), null, 'Signing out cannot restore the previous persistent marker');
    writable = true;
    current.setFieldUser('storage-recovered');
    assert.equal(current.activeFieldUser(), 'storage-recovered');
    assert.equal(stored, 'storage-recovered');
  } finally { globalThis.window = previousWindow; globalThis.localStorage = previousStorage; }
});
