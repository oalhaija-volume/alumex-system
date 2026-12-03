import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const actorId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const projectId = '11111111-1111-4111-8111-111111111111';
class RegistrationDate extends Date {
  constructor(...args) { super(...(args.length ? args : ['2026-12-03T08:00:00Z'])); }
}

function modules(dependencies = {}) {
  const cache = new Map();
  function load(url) {
    if (cache.has(url.href)) return cache.get(url.href);
    const exports = {};
    cache.set(url.href, exports);
    const source = ts.transpileModule(readFileSync(url, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    new Function('require', 'exports', 'Date', source)(name => {
      if (Object.hasOwn(dependencies, name)) return dependencies[name];
      if (name.startsWith('@/')) return load(new URL(`../src/${name.slice(2)}.ts`, import.meta.url));
      if (name.startsWith('.')) return load(new URL(`${name}.ts`, url));
      throw new Error(`Unexpected dependency: ${name}`);
    }, exports, RegistrationDate);
    return exports;
  }
  return path => load(new URL(`../src/${path}.ts`, import.meta.url));
}

test('older project dates remain optional and normal registrations keep their existing payload shape', () => {
  const { normalizeOldProjectDate } = modules()('lib/intake/projectDate');
  for (const role of ['Indoor Sales', 'Sales Manager', 'Admin', 'Outdoor Sales']) {
    for (const input of [undefined, null, {}, { isOldProject: false }, { isOldProject: false, projectDate: '' }, { projectDate: null }]) {
      assert.equal(normalizeOldProjectDate(input, role), null);
    }
  }
});

test('Indoor Sales, Sales Managers and Admin can enter canonical original dates without replacing audit metadata', () => {
  const { canRegisterOldProject, normalizeOldProjectDate } = modules()('lib/intake/projectDate');
  for (const role of ['Indoor Sales', 'Sales Manager', 'Admin']) {
    assert.equal(canRegisterOldProject(role), true);
    assert.deepEqual(normalizeOldProjectDate({ isOldProject: true, projectDate: '  2024-02-29  ', created_at: '1900-01-01', created_by: 'forged' }, role), {
      isOldProject: true, projectDate: '2024-02-29',
    });
    assert.deepEqual(normalizeOldProjectDate({ isOldProject: true, projectDate: '0001-01-01' }, role), { isOldProject: true, projectDate: '0001-01-01' });
  }
  for (const role of ['Outdoor Sales', 'CEO', 'Sales Director', 'Company Owner', 'Branch Manager', '', undefined]) {
    assert.equal(canRegisterOldProject(role), false);
    assert.throws(() => normalizeOldProjectDate({ isOldProject: true, projectDate: '2024-02-29' }, role), /Only Indoor Sales/);
  }
});

test('original dates use the Baghdad calendar day even near the UTC midnight boundary', () => {
  const { normalizeOldProjectDate } = modules()('lib/intake/projectDate');
  const value = { isOldProject: true, projectDate: '2026-12-03' };
  assert.throws(() => normalizeOldProjectDate(value, 'Indoor Sales', new Date('2026-12-02T20:59:59Z')), /cannot be in the future/);
  assert.deepEqual(normalizeOldProjectDate(value, 'Indoor Sales', new Date('2026-12-02T21:00:00Z')), value);
  assert.throws(() => normalizeOldProjectDate({ ...value, projectDate: '2026-12-04' }, 'Indoor Sales', new Date('2026-12-03T20:59:59Z')), /cannot be in the future/);
});

test('checkbox values, contradictory dates, impossible dates and future dates cannot register a project', () => {
  const { normalizeOldProjectDate } = modules()('lib/intake/projectDate');
  for (const isOldProject of ['true', 'false', 1, 0, null, [], {}]) {
    assert.throws(() => normalizeOldProjectDate({ isOldProject, projectDate: '2024-02-29' }, 'Indoor Sales'), /Choose whether/);
  }
  for (const projectDate of ['2024-02-29', ' ', 20240229, {}]) {
    for (const isOldProject of [undefined, false]) {
      assert.throws(() => normalizeOldProjectDate({ isOldProject, projectDate }, 'Indoor Sales'), /Select Old project/);
    }
  }
  for (const projectDate of [undefined, null, '', ' ', 20240229, {}, '0000-01-01', '2023-02-29', '1900-02-29', '2026-11-31', '2026-00-01', '2026-13-01', '2026-12-00', '2026-12-32', '2026-2-01', '03/12/2026', '2026-12-03T00:00:00Z']) {
    assert.throws(() => normalizeOldProjectDate({ isOldProject: true, projectDate }, 'Indoor Sales'), /valid original project date/, String(projectDate));
  }
  assert.throws(() => normalizeOldProjectDate({ isOldProject: true, projectDate: '2026-12-04' }, 'Indoor Sales'), /cannot be in the future/);
});

function endpoint({ role = 'Indoor Sales', rpcError = null, authStatus, malformedJson = false, registrationActorId } = {}) {
  const calls = [], lookups = [];
  const route = modules({
    'next/server': { NextResponse: { json: (body, options) => ({ body, status: options?.status ?? 200 }) } },
    '@/lib/auth/adminServer': { requireRole: async () => authStatus ? { ok: false, status: authStatus, error: 'Access denied' } : {
      ok: true, role, profile: { branch: 'Karkh', outdoor_rotation_start_branch: 'Karkh' }, user: { id: actorId },
    } },
    '@/lib/supabase/config': { hasSupabaseServiceRoleKey: () => true },
    '@/lib/supabase/admin': { createAdminClient: id => {
      assert.equal(id, actorId);
      return {
        rpc: async (name, args) => {
          calls.push({ name, args });
          return { data: { projectId, clientId: 'client', projectNumber: 'PRJ-OLDER' }, error: rpcError };
        },
        from: table => {
          lookups.push(table);
          return { select() { return this; }, eq() { return this; }, maybeSingle: async () => ({ data: { id: actorId, branch: 'Karkh' }, error: null }) };
        },
      };
    } },
  })('app/api/sales-intake/route');
  return { calls, lookups, post: projectFields => route.POST({ json: async () => {
    if (malformedJson) throw new SyntaxError('Invalid JSON');
    return {
      client: { clientType: 'individual', clientName: 'Historical client', mobile: '07701234567' },
      project: { structureReadiness: 'ready', assignedOutdoorSalesId: ['Indoor Sales', 'Sales Manager'].includes(role) ? actorId : null,
        locationLatitude: 33.3, locationLongitude: 44.4, ...projectFields },
      ...(registrationActorId === undefined ? {} : { registrationActorId }),
      created_at: '1900-01-01', created_by: 'forged', actorId: 'forged',
    };
  } }) };
}

test('normal API registrations preserve the original registration RPC and omit optional historical fields', async () => {
  for (const projectFields of [{}, { isOldProject: false }, { isOldProject: false, projectDate: '' }]) {
    const x = endpoint();
    assert.equal((await x.post(projectFields)).status, 201);
    assert.equal(x.calls.length, 1);
    assert.equal(x.calls[0].name, 'register_sales_project');
    assert.equal(Object.hasOwn(x.calls[0].args.p_payload.project, 'isOldProject'), false);
    assert.equal(Object.hasOwn(x.calls[0].args.p_payload.project, 'projectDate'), false);
  }
});

test('historical registration sends only the normalized original date with the authenticated employee', async () => {
  for (const role of ['Indoor Sales', 'Sales Manager', 'Admin']) {
    const x = endpoint({ role });
    const response = await x.post({ isOldProject: true, projectDate: '  2024-02-29  ', created_at: '1900-01-01', created_by: 'forged', project_date: '2099-01-01', role: 'Admin' });
    assert.equal(response.status, 201, role);
    assert.equal(x.calls.length, 1);
    const { name, args } = x.calls[0];
    assert.equal(name, 'register_old_sales_project');
    assert.equal(args.p_actor, actorId);
    assert.equal(args.p_payload.project.isOldProject, true);
    assert.equal(args.p_payload.project.projectDate, '2024-02-29');
    for (const field of ['created_at', 'created_by', 'project_date', 'role', 'actorId']) {
      assert.equal(Object.hasOwn(args.p_payload, field), false, field);
      assert.equal(Object.hasOwn(args.p_payload.project, field), false, field);
    }
  }
});

test('invalid original dates never reach employee lookups or project writes', async () => {
  for (const projectFields of [{ isOldProject: 'true', projectDate: '2024-02-29' }, { isOldProject: true },
    { isOldProject: true, projectDate: null }, { isOldProject: true, projectDate: '2023-02-29' },
    { isOldProject: true, projectDate: '2026-12-04' }, { projectDate: '2024-02-29' },
    { isOldProject: false, projectDate: '2024-02-29' }]) {
    const x = endpoint();
    assert.equal((await x.post(projectFields)).status, 400, JSON.stringify(projectFields));
    assert.deepEqual(x.calls, []); assert.deepEqual(x.lookups, []);
  }
});

test('other roles cannot submit historical dates and authentication failures perform no registration', async () => {
  for (const role of ['Outdoor Sales', 'CEO', 'Sales Director', 'Company Owner']) {
    const x = endpoint({ role });
    const response = await x.post({ isOldProject: true, projectDate: '2024-02-29' });
    assert.equal(response.status, 403, role);
    assert.match(response.body.error, /Only Indoor Sales/);
    assert.deepEqual(x.calls, []); assert.deepEqual(x.lookups, []);
  }
  for (const authStatus of [401, 403]) {
    const x = endpoint({ authStatus });
    assert.equal((await x.post({ isOldProject: true, projectDate: '2024-02-29' })).status, authStatus);
    assert.deepEqual(x.calls, []);
  }
  const invalidJson = endpoint({ malformedJson: true });
  assert.equal((await invalidJson.post({})).status, 400);
  assert.deepEqual(invalidJson.calls, []);
});

test('a missing historical registration migration cannot silently save a project with today’s date', async () => {
  for (const code of ['PGRST202', '42883']) {
    const x = endpoint({ rpcError: { code, message: 'Missing historical registration function' } });
    const response = await x.post({ isOldProject: true, projectDate: '2024-02-29' });
    assert.equal(response.status, 503);
    assert.match(response.body.error, /Old project registration is not available/);
    assert.equal(x.calls.length, 1);
    assert.equal(x.calls[0].name, 'register_old_sales_project');
  }
});

test('historical registration rejects a stale form when the authenticated employee changed', async () => {
  const mismatch = endpoint({ registrationActorId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' });
  const response = await mismatch.post({ isOldProject: true, projectDate: '2024-02-29' });
  assert.equal(response.status, 409);
  assert.equal(response.body.error, 'Sign in with the employee who opened this registration form.');
  assert.deepEqual(mismatch.calls, []); assert.deepEqual(mismatch.lookups, []);
  const match = endpoint({ registrationActorId: actorId });
  assert.equal((await match.post({ isOldProject: true, projectDate: '2024-02-29' })).status, 201);
  assert.equal(match.calls[0].args.p_actor, actorId);
  assert.equal(Object.hasOwn(match.calls[0].args.p_payload, 'registrationActorId'), false);
});
