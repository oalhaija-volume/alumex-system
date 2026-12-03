import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const actor = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', role: 'Sales Manager', name: 'Sales Manager', branch: 'Karkh' };
const projectId = '11111111-1111-4111-8111-111111111111';
const payload = {
  registrationActorId: actor.id,
  client: { clientType: 'individual', clientName: 'Imported project client', mobile: '07701234567' },
  project: { branch: 'Karkh', structureReadiness: 'ready', assignedOutdoorSalesId: actor.id,
    locationLatitude: 33.3, locationLongitude: 44.4, isOldProject: true, projectDate: '2024-02-29' },
};

function fixture({ online = true, beforeRead } = {}) {
  const browser = new EventTarget();
  browser.location = { pathname: '/intake' };
  Object.defineProperty(globalThis, 'window', { configurable: true, value: browser });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine: online } });
  let active = actor.id;
  let state = { actor, projects: [{ id: 'retained-project', client_id: 'retained-client', branch: 'Karkh',
    project_name: 'Retained title', phone: '07709999999', updated_at: '2026-10-01T09:00:00Z' }],
    openings: [{ id: 'retained-opening', projectId: 'retained-project', width: 120 }],
    queue: [{ id: 'retained-operation', projectId: 'retained-project', userId: actor.id, action: 'opening', payload: { width: 120 } }], syncedAt: null };
  const initial = structuredClone(state), writes = [], requests = [];
  const store = {
    activeFieldUser: () => active,
    setFieldUser: id => { active = id; },
    readStoredFieldState: async () => structuredClone(state),
    readFieldState: async () => { beforeRead?.(id => { active = id; }); return structuredClone(state); },
    updateFieldState: async (id, change) => {
      assert.equal(id, actor.id);
      const updated = change(structuredClone(state));
      state = updated; writes.push(structuredClone(state));
      return structuredClone(state);
    },
  };
  const cache = new Map();
  function load(url) {
    if (cache.has(url.href)) return cache.get(url.href);
    const exports = {}; cache.set(url.href, exports);
    const source = ts.transpileModule(readFileSync(url, 'utf8'), { compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
    } }).outputText;
    new Function('require', 'exports', source)(name => {
      if (name === './store') return store;
      if (name === './device') return { isOfflineDevice: () => true };
      if (name === './policy') return { isIndoorOnlineUser: () => false, canUseOfflineWorkspace: role => !['Indoor Sales', 'Admin'].includes(role), indoorOnlineRequiredMessage: 'This account requires an internet connection. Reconnect to continue.' };
      if (name.startsWith('@/')) return load(new URL(`../src/${name.slice(2)}.ts`, import.meta.url));
      if (name.startsWith('.')) return load(new URL(`${name}.ts`, url));
      throw new Error(`Unexpected dependency: ${name}`);
    }, exports);
    return exports;
  }
  let network = () => Response.json({ projectId, projectDate: payload.project.projectDate, pending: false }, { status: 201 });
  globalThis.fetch = async (url, init = {}) => { requests.push({ url, init }); return network(url, init); };
  const client = load(new URL('../src/lib/offline/client.ts', import.meta.url));
  return { client, initial, writes, requests, get state() { return structuredClone(state); },
    network: handler => { network = handler; },
    post: body => client.fieldFetch('/api/sales-intake', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  };
}

test('Sales Manager desktop imports use the live versioned server path and leave retained work untouched', async () => {
  const x = fixture();
  const response = await x.post(payload);
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { projectId, projectDate: '2024-02-29', pending: false });
  assert.equal(x.requests.length, 1);
  assert.equal(x.requests[0].url, '/api/sales-intake');
  assert.equal(x.requests[0].init.cache, 'no-store');
  assert.deepEqual(JSON.parse(x.requests[0].init.body), payload);
  assert.deepEqual(x.state, x.initial); assert.deepEqual(x.writes, []);
});

test('historical import without a connection never becomes queued work', async () => {
  for (const failFetch of [false, true]) {
    const x = fixture({ online: failFetch });
    if (failFetch) x.network(() => { throw new TypeError('Network unavailable'); });
    const response = await x.post(payload);
    assert.equal(response.status, 503);
    assert.match((await response.json()).error, /Connect to the internet before registering an old project/);
    assert.equal(x.requests.length, failFetch ? 1 : 0);
    assert.deepEqual(x.state, x.initial); assert.deepEqual(x.writes, []);
  }
});

test('server migration, authorization and validation errors cannot fall back to a dated local registration', async () => {
  for (const status of [400, 403, 503]) {
    const x = fixture();
    x.network(() => Response.json({ error: 'Server refused the historical registration.' }, { status }));
    const response = await x.post(payload);
    assert.equal(response.status, status);
    assert.equal(x.requests.length, 1);
    assert.deepEqual(x.state, x.initial); assert.deepEqual(x.writes, []);
  }
});

test('historical registration preserves the form employee when an account changes', async () => {
  const other = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  for (const options of [{ body: { ...payload, registrationActorId: other } },
    { body: payload, beforeRead: change => change(other) }]) {
    const x = fixture({ beforeRead: options.beforeRead });
    const response = await x.post(options.body);
    assert.ok([400, 409].includes(response.status));
    assert.match((await response.json()).error, /employee who opened|account changed/i);
    assert.deepEqual(x.requests, []);
    assert.deepEqual(x.state, x.initial); assert.deepEqual(x.writes, []);
  }
});

test('the durable registration API explicitly rejects old imports before creating a local project', async () => {
  const x = fixture({ online: false });
  await assert.rejects(x.client.saveFieldChange('register', projectId, payload, actor.id), /Register old projects through the online system/);
  assert.deepEqual(x.state, x.initial); assert.deepEqual(x.writes, []); assert.deepEqual(x.requests, []);
});

test('normal desktop registrations keep their existing durable workflow and payload', async () => {
  const x = fixture({ online: false });
  const normal = { ...payload, project: { branch: 'Karkh', structureReadiness: 'ready', assignedOutdoorSalesId: actor.id, locationLatitude: 33.3, locationLongitude: 44.4 } };
  const response = await x.post(normal);
  assert.equal(response.status, 201);
  assert.equal((await response.json()).pending, true);
  assert.equal(x.state.projects.length, x.initial.projects.length + 1);
  assert.equal(x.state.queue.length, x.initial.queue.length + 1);
  assert.deepEqual(x.state.queue[1].payload, normal);
  assert.deepEqual(x.state.projects[0], x.initial.projects[0]);
  assert.deepEqual(x.state.queue[0], x.initial.queue[0]);
  assert.deepEqual(x.requests, []);
});
