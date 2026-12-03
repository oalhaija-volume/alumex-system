import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const projectId = '11111111-1111-4111-8111-111111111111';
const actorId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const project = { id: projectId, client_id: 'shared-client', branch: 'Karkh' };
const edit = { mobile: '  +964 (770) 123-4567  ', expectedMobile: '07701234566' };

function modules(dependencies = {}) {
  const cache = new Map();
  function load(url) {
    if (cache.has(url.href)) return cache.get(url.href);
    const exports = {};
    cache.set(url.href, exports);
    const source = ts.transpileModule(readFileSync(url, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    new Function('require', 'exports', source)(name => {
      if (Object.hasOwn(dependencies, name)) return dependencies[name];
      if (name.startsWith('@/')) return load(new URL(`../src/${name.slice(2)}.ts`, import.meta.url));
      if (name.startsWith('.')) return load(new URL(`${name}.ts`, url));
      throw new Error(`Unexpected dependency: ${name}`);
    }, exports);
    return exports;
  }
  return path => load(new URL(`../src/${path}.ts`, import.meta.url));
}

test('Indoor Sales can edit saved client phones only in their accessible branch', () => {
  const { canEditClientPhone } = modules()('lib/clients/phone');
  for (const branch of ['Karkh', 'Rasafa', 'Najaf']) {
    const actor = { role: 'Indoor Sales', branch };
    assert.equal(canEditClientPhone({ ...project, branch }, actor), true);
    assert.equal(canEditClientPhone({ ...project, branch: 'Governorates' }, actor), branch === 'Karkh');
    assert.equal(canEditClientPhone({ ...project, branch: branch === 'Karkh' ? 'Rasafa' : 'Karkh' }, actor), false);
    for (const patch of [{ branch: null }, { project_log_only: true }, { pending: true }, { archived_at: '2026-12-03' }, { client_id: undefined }, { client_id: '' }]) {
      assert.equal(canEditClientPhone({ ...project, branch, ...patch }, actor), false);
    }
  }
  assert.equal(canEditClientPhone(project, { role: 'Indoor Sales', branch: null }), false);
  assert.equal(canEditClientPhone({ ...project, branch: 'Governorates', governorate: 'النجف' }, { role: 'Indoor Sales', branch: 'Karkh' }), false);
  assert.equal(canEditClientPhone({ ...project, branch: 'Governorates', governorate: 'النجف', governorate_office: 'Karkh' }, { role: 'Indoor Sales', branch: 'Karkh' }), true);
});

test('phone editing keeps the existing Admin and branch Sales Manager capability without enabling other roles', () => {
  const { canEditClientPhone } = modules()('lib/clients/phone');
  for (const branch of ['Karkh', 'Rasafa', 'Najaf', 'Governorates', null]) {
    assert.equal(canEditClientPhone({ ...project, branch }, { role: 'Admin' }), true);
  }
  assert.equal(canEditClientPhone(project, { role: 'Sales Manager', branch: 'Karkh' }), true);
  assert.equal(canEditClientPhone(project, { role: 'Sales Manager', branch: 'Rasafa' }), false);
  for (const role of ['Outdoor Sales', 'CEO', 'Sales Director', 'Company Owner', 'HR', 'Operation']) {
    assert.equal(canEditClientPhone(project, { role, branch: 'Karkh' }), false, role);
  }
});

test('phone validation supports local and formatted international numbers and preserves Arabic and Persian digits', () => {
  const { normalizeClientPhone } = modules()('lib/clients/phone');
  for (const mobile of ['  07701234567  ', '+964 (770) 123-4567', '٠٧٧٠١٢٣٤٥٦٧', '+۹۶۴ ۷۷۰ ۱۲۳ ۴۵۶۷', '1234567', '123456789012345']) {
    assert.deepEqual(normalizeClientPhone({ mobile, client_id: 'forged', role: 'Admin' }), { mobile: mobile.trim() });
  }
  for (const body of [null, [], {}, '07701234567', { mobile: null }, { mobile: 7701234567 }, { mobile: '' }, { mobile: '   ' },
    { mobile: '123456' }, { mobile: '1234567890123456' }, { mobile: 'Call 07701234567' }, { mobile: '07701234567<script>' },
    { mobile: `0770${' '.repeat(45)}1234567` }]) {
    assert.throws(() => normalizeClientPhone(body), /valid phone number/, JSON.stringify(body));
  }
});

test('confirmed phone updates refresh every linked project and preserve unrelated client and project fields', () => {
  const { normalizeClientPhoneUpdate, applyClientPhoneUpdate } = modules()('lib/clients/phone');
  const update = normalizeClientPhoneUpdate({ client: { id: 'shared-client', mobile: '07701234567', privateNotes: 'hidden' }, role: 'hidden' });
  assert.deepEqual(update, { client: { id: 'shared-client', mobile: '07701234567' } });
  const first = { ...project, phone: 'old', client_name: 'Client', project_name: 'Custom title', pending: true, serverUpdatedAt: 'keep-version' };
  const second = { ...first, id: 'second-project' };
  const unrelated = { ...first, client_id: 'other-client' };
  for (const row of [first, second]) assert.deepEqual(applyClientPhoneUpdate(row, update), { ...row, phone: '07701234567' });
  assert.equal(applyClientPhoneUpdate(unrelated, update), unrelated);
  for (const body of [null, [], {}, { id: 'legacy', mobile: '07701234567' }, { client: { id: '', mobile: '07701234567' } },
    { client: { id: 'client', mobile: null } }, { client: { id: 'client', mobile: 'invalid' } }]) {
    assert.throws(() => normalizeClientPhoneUpdate(body), /editing is not available/);
  }
});

function endpoint({ role = 'Indoor Sales', branch = 'Karkh', currentProject = project, accessStatus, rpcError = null, rpcData, malformedJson = false } = {}) {
  const calls = [], scopes = [];
  const result = rpcData === undefined ? { client: { id: 'shared-client', mobile: '+964 (770) 123-4567' } } : rpcData;
  const route = modules({
    'next/server': { NextResponse: { json: (body, options) => ({ body, status: options?.status ?? 200, headers: options?.headers }) } },
    '@/lib/workflow/access': {
      salesProject: async (id, scope) => {
        assert.equal(id, projectId);
        scopes.push(scope);
        if (accessStatus) return { response: { status: accessStatus, body: { error: 'Access denied' } } };
        return {
          auth: { role, user: { id: actorId }, profile: { branch } }, project: currentProject,
          admin: { rpc: async (name, args) => { calls.push({ name, args }); return { data: result, error: rpcError }; } },
        };
      },
    },
  })('app/api/projects/[projectId]/client-phone/route');
  return { calls, scopes, result, patch: body => route.PATCH({ json: async () => {
    if (malformedJson) throw new SyntaxError('Malformed JSON');
    return body;
  } }, { params: Promise.resolve({ projectId }) }) };
}

test('phone saves use the authenticated actor and ignore forged client, project, role and name changes', async () => {
  const x = endpoint();
  const response = await x.patch({ ...edit, p_actor: 'forged', actorId: 'forged', client_id: 'forged', projectId: 'forged', role: 'Admin', clientName: 'Forged', projectName: 'Forged' });
  assert.equal(response.status, 200);
  assert.deepEqual(response.body, { ok: true, ...x.result });
  assert.equal(response.headers['Cache-Control'], 'private, no-store');
  assert.deepEqual(x.scopes, [true]);
  assert.deepEqual(x.calls, [{ name: 'update_project_client_phone', args: {
    p_project: projectId, p_actor: actorId, p_mobile: '+964 (770) 123-4567', p_expected_mobile: edit.expectedMobile,
  } }]);
});

test('phone saves preserve an explicitly null previous phone for clients without a phone', async () => {
  const x = endpoint();
  assert.equal((await x.patch({ ...edit, expectedMobile: null })).status, 200);
  assert.equal(x.calls[0].args.p_expected_mobile, null);
});

test('phone saves deny unauthorized roles and inaccessible or unsaved projects before writing', async () => {
  for (const options of [{ role: 'Outdoor Sales' }, { role: 'CEO' }, { role: 'Company Owner' }, { role: 'Sales Director' },
    { currentProject: { ...project, branch: 'Rasafa' } }, { branch: null }, { currentProject: { ...project, branch: null } },
    { currentProject: { ...project, pending: true } }, { currentProject: { ...project, project_log_only: true } },
    { currentProject: { ...project, archived_at: '2026-12-03' } }, { currentProject: { ...project, client_id: null } }]) {
    const x = endpoint(options);
    const response = await x.patch(edit);
    assert.equal(response.status, 403, JSON.stringify(options));
    assert.deepEqual(x.calls, []);
  }
});

test('phone saves allow branch Sales Managers, Karkh Governorates and Admin', async () => {
  for (const options of [{ role: 'Sales Manager' }, { currentProject: { ...project, branch: 'Governorates' } },
    { role: 'Admin', branch: null, currentProject: { ...project, branch: 'Najaf' } }]) {
    const x = endpoint(options);
    assert.equal((await x.patch(edit)).status, 200);
    assert.equal(x.calls.length, 1);
  }
});

test('phone saves propagate authentication and project visibility errors without writing', async () => {
  for (const accessStatus of [401, 403, 404, 503]) {
    const x = endpoint({ accessStatus });
    assert.equal((await x.patch(edit)).status, accessStatus);
    assert.deepEqual(x.calls, []);
  }
});

test('invalid phones, malformed JSON and missing previous values cannot write', async () => {
  for (const body of [null, [], {}, { ...edit, mobile: 'bad-phone' }, { ...edit, mobile: 123 }, { ...edit, mobile: '' },
    { mobile: edit.mobile }, { ...edit, expectedMobile: 123 }, { ...edit, expectedMobile: {} }]) {
    const x = endpoint();
    assert.equal((await x.patch(body)).status, 400, JSON.stringify(body));
    assert.deepEqual(x.calls, []);
  }
  const malformed = endpoint({ malformedJson: true });
  assert.equal((await malformed.patch(edit)).status, 400);
  assert.deepEqual(malformed.calls, []);
});

test('phone conflicts are recoverable and database errors use appropriate failure responses', async () => {
  for (const [code, status] of [['40001', 409], ['42501', 403], ['22023', 400], ['P0002', 404], ['PGRST202', 503], ['42883', 503], ['XX000', 500]]) {
    const x = endpoint({ rpcError: { code, message: 'Database rejected this change.' } });
    const response = await x.patch(edit);
    assert.equal(response.status, status, code);
    assert.equal(response.headers['Cache-Control'], 'private, no-store');
    assert.equal(x.calls.length, 1);
    if (status === 500) assert.doesNotMatch(response.body.error, /Database rejected/);
  }
});

test('an incompatible database response cannot be reported as a successful phone save', async () => {
  for (const rpcData of [null, {}, { client: { id: 'shared-client' } }, { client: { id: 'shared-client', mobile: 'invalid' } }]) {
    const x = endpoint({ rpcData });
    const response = await x.patch(edit);
    assert.equal(response.status, 503);
    assert.match(response.body.error, /editing is not available/);
  }
});
