import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

function modules(dependencies) {
  const cache = new Map();
  const load = url => {
    if (cache.has(url.href)) return cache.get(url.href);
    const exports = {};
    cache.set(url.href, exports);
    const source = ts.transpileModule(readFileSync(url, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    new Function('require', 'exports', source)(name => {
      if (Object.hasOwn(dependencies, name)) return dependencies[name];
      return load(name.startsWith('@/') ? new URL(`../src/${name.slice(2)}.ts`, import.meta.url) : new URL(`${name}.ts`, url));
    }, exports);
    return exports;
  };
  return path => load(new URL(`../src/${path}.ts`, import.meta.url));
}

const projectId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const engineerId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const openingId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const otherId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const jobId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const snapshotEngine = modules({})('lib/skylight-engine/snapshot');
const legacySnapshotEngine = modules({})('lib/skylight-engine/legacy-53/snapshot');

function realSnapshot(version) {
  const snapshot = (version === '53' ? legacySnapshotEngine : snapshotEngine).defaultSkylightSnapshot();
  snapshot.project = { ...snapshot.project, length: 4, width: 3, screwCount: 0 };
  snapshot.prices = { ...snapshot.prices, curbConcrete: '0', curbCapping: '0', curbFlashing: '0' };
  snapshot.currency.iqdPerUsd = '1540';
  return snapshot;
}

function fixture({ role = 'Project Engineer', assigned = engineerId, authError = null, stage = 'quotation',
  signed = false, pricePending = true, rpcError = null, validateError = null, additional = null, archived = null, realEngine = false } = {}) {
  const calls = [], validationCalls = [], reads = [];
  const project = { id: projectId, project_name: 'Atrium', project_number: 'PRJ-SKYLIGHT',
    project_engineer_id: assigned, created_by: otherId, branch: 'Karkh', governorate: null, client_id: 'client', address: 'Project site',
    governorate_office: null, sales_status: 'quotation_in_progress', archived_at: archived, additional_openings_state: additional };
  const opening = { id: openingId, floor: 'Roof', room: 'Atrium', width: 400, height: 300, quantity: 2,
    opening_type: 'Skylight', opening_direction: null };
  const quotation = { lines: [{ opening, system: { id: `skylight:${openingId}`, unit: 'item',
    quantity: 2, rate: pricePending ? 0 : 100, total: pricePending ? 0 : 200, ...(pricePending ? { pricePending: true } : {}) },
    extras: [], glass: null, total: pricePending ? 0 : 200 }], currency: 'IQD', version: 2, total: 0,
    confidentialCommercialField: 'not for engineer' };
  const flow = { project_id: projectId, revision: 4, stage, quotation, signed_at: signed ? '2026-12-07' : null,
    contract: stage === 'contract' ? { quotation: structuredClone(quotation) } : null, evidence: null, accepted_at: null, accepted_by: null };
  const job = { id: jobId, project_id: projectId, opening_id: openingId, status: 'pending', revision: 1,
    opening_snapshot: structuredClone(opening),
    request_cycle: 1, source_workflow_revision: 4, assigned_to: assigned, requested_by: otherId,
    requested_at: '2026-12-07', snapshot: null, selling_price_iqd: null, engine_version: null,
    completed_by: null, completed_at: null, updated_at: '2026-12-07' };
  const tables = { projects: [project], sales_workflows: [flow], skylight_calculations: [job], clients: [{ id: 'client', client_name: 'Skylight customer', mobile: '07000000000' }] };
  const admin = {
    from(table) {
      const filters = [];
      let columns = '*';
      const result = single => {
        reads.push(table);
        const rows = tables[table].filter(row => filters.every(predicate => predicate(row))).map(row => {
          if (columns === '*') return structuredClone(row);
          return Object.fromEntries(columns.split(',').map(key => [key, structuredClone(row[key])]));
        });
        return { data: single ? rows[0] ?? null : rows, error: null };
      };
      return {
        select(value) { columns = value; return this; }, eq(key, value) { filters.push(row => row[key] === value); return this; },
        in(key, values) { filters.push(row => values.includes(row[key])); return this; },
        order() { return this; }, limit() { return this; },
        maybeSingle: async () => result(true),
        then(resolve, reject) { return Promise.resolve(result(false)).then(resolve, reject); },
        update() { throw new Error('Writes must go through an atomic RPC'); },
        insert() { throw new Error('Requests are created by the quotation transaction'); },
      };
    },
    async rpc(name, args) {
      calls.push({ name, args });
      if (name === 'sync_pending_skylight_requests') return { data: null, error: null };
      if (rpcError) return { data: null, error: rpcError };
      return { data: { ...job, status: name === 'complete_skylight_calculation' ? 'completed' : 'draft',
        revision: args.p_calculation_revision + 1, snapshot: args.p_snapshot,
        selling_price_iqd: args.p_selling_price_iqd ?? null }, error: null };
    },
  };
  const canonicalSnapshot = { engineVersion: '53', project: { length: 4, width: 3 }, trusted: true };
  const load = modules({
    'server-only': {},
    'next/server': { NextResponse: { json: (body, options) => ({ body, status: options?.status ?? 200, headers: options?.headers }) } },
    '@/lib/auth/adminServer': { requireRole: async () => authError ?? ({ ok: true, role, profile: { branch: 'Karkh' }, user: { id: engineerId } }) },
    '@/lib/supabase/config': { hasSupabaseServiceRoleKey: () => true },
    '@/lib/supabase/admin': { createAdminClient: () => admin },
    '@/lib/skylight-engine/snapshot': {
      SkylightIncompletePricingError: snapshotEngine.SkylightIncompletePricingError,
      validateSkylightSnapshot(value) {
        validationCalls.push({ kind: 'draft', value });
        if (validateError) throw new Error(validateError);
        return realEngine ? snapshotEngine.validateSkylightSnapshot(value) : canonicalSnapshot;
      },
      calculateSnapshotSellingPrice(value) {
        validationCalls.push({ kind: 'complete', value });
        if (validateError) throw new Error(validateError);
        return realEngine ? snapshotEngine.calculateSnapshotSellingPrice(value) : { snapshot: canonicalSnapshot, sellingPriceIqd: 2_400_000, engineVersion: '53' };
      },
    },
  });
  const route = load('app/api/skylight-calculations/route');
  const post = (patch = {}, headers = {}) => route.POST(new Request('http://localhost:3003/api/skylight-calculations', {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({
      action: 'complete', projectId, openingId, calculationRevision: 1, quotationRevision: 4,
      snapshot: { clientSnapshot: true }, ...patch,
    }),
  }));
  const get = (query = `?projectId=${projectId}&openingId=${openingId}`) => route.GET(new Request(`http://localhost:3003/api/skylight-calculations${query}`));
  return { tables, calls, validationCalls, reads, post, get, canonicalSnapshot, load };
}

test('a missing core price returns its corrective field while the same design remains saveable as a draft', async () => {
  const x = fixture({ realEngine: true });
  const snapshot = snapshotEngine.defaultSkylightSnapshot();
  snapshot.project.screwCount = 1;
  snapshot.currency.iqdPerUsd = '1700';
  delete snapshot.prices.mullion;
  const before = structuredClone(snapshot);
  const complete = await x.post({ snapshot });
  assert.equal(complete.status, 400);
  assert.equal(complete.body.error, 'Complete all skylight quantities and prices before updating the quotation.');
  assert.deepEqual(complete.body.missingInputs.map(({ id, kind }) => ({ id, kind })), [
    { id: 'mullion', kind: 'price' },
  ]);
  assert.equal(x.calls.some(call => call.name === 'complete_skylight_calculation'), false);
  const saved = await x.post({ action: 'save', snapshot });
  assert.equal(saved.status, 200);
  const write = x.calls.find(call => call.name === 'save_skylight_calculation');
  assert.deepEqual(write.args.p_snapshot, before);
  assert.deepEqual(snapshot, before);
});

for (const [version, expectedPrice] of [['53', 4_344_063], ['78', 4_575_063]]) {
  for (const price of [undefined, '', '   ']) {
    test(`engine ${version} completes with optional base prices ${JSON.stringify(price)} and preserves the draft values`, async () => {
      const x = fixture({ realEngine: true });
      const snapshot = realSnapshot(version);
      for (const id of ['curbConcrete', 'curbFrame', 'curbCapping', 'curbFlashing']) {
        if (price === undefined) delete snapshot.prices[id];
        else snapshot.prices[id] = price;
      }
      const before = structuredClone(snapshot);
      const response = await x.post({ snapshot, sellingPriceIqd: 1 });
      assert.equal(response.status, 200);
      assert.equal(response.body.sellingPriceIqd, expectedPrice);
      assert.equal(response.body.calculation.status, 'completed');
      const write = x.calls.find(call => call.name === 'complete_skylight_calculation');
      assert.equal(write.args.p_selling_price_iqd, expectedPrice);
      assert.equal(write.args.p_engine_version, version);
      assert.deepEqual(write.args.p_snapshot.prices, before.prices);
      assert.deepEqual(snapshot, before);
    });
  }

  test(`engine ${version} includes an entered base flashing price in its trusted completion total`, async () => {
    const x = fixture({ realEngine: true });
    const snapshot = realSnapshot(version);
    snapshot.prices.curbFlashing = '5';
    const response = await x.post({ snapshot });
    assert.equal(response.status, 200);
    // A 15.2 m outer perimeter × USD 5 × IQD 1,540 adds IQD 117,040.
    assert.equal(response.body.sellingPriceIqd, expectedPrice + 117_040);
    const write = x.calls.find(call => call.name === 'complete_skylight_calculation');
    assert.equal(write.args.p_selling_price_iqd, expectedPrice + 117_040);
    assert.equal(write.args.p_snapshot.prices.curbFlashing, '5');
  });

  test(`engine ${version} still rejects negative optional base prices before writing`, async () => {
    const x = fixture({ realEngine: true });
    const snapshot = realSnapshot(version);
    snapshot.prices.curbCapping = '-1';
    const response = await x.post({ snapshot });
    assert.equal(response.status, 400);
    assert.match(response.body.error, /nonnegative/);
    assert.equal(x.calls.some(call => call.name === 'complete_skylight_calculation'), false);
  });

  test(`real engine ${version} forwards its own trusted unit price and version to the completion transaction`, async () => {
    const x = fixture({ realEngine: true });
    const snapshot = realSnapshot(version);
    const before = structuredClone(snapshot);
    const recordsBefore = structuredClone(x.tables);
    const response = await x.post({ snapshot, total: 1, sellingPriceIqd: 1, engineVersion: 'forged' });
    assert.equal(response.status, 200);
    assert.equal(response.body.sellingPriceIqd, expectedPrice);
    const write = x.calls.find(call => call.name === 'complete_skylight_calculation');
    assert.equal(write.args.p_engine_version, version);
    assert.equal(write.args.p_snapshot.engineVersion, version);
    assert.equal(write.args.p_selling_price_iqd, expectedPrice);
    assert.notEqual(write.args.p_selling_price_iqd, expectedPrice * 2, 'The transaction applies the opening quantity once');
    assert.equal(write.args.p_actor, engineerId);
    assert.equal(write.args.p_workflow_revision, 4);
    assert.equal(write.args.p_calculation_revision, 1);
    assert.deepEqual(snapshot, before);
    assert.deepEqual(x.tables, recordsBefore, 'The API uses the guarded RPC instead of separate writes');
  });

  test(`an incomplete real engine ${version} draft retains its version without supplying a selling price`, async () => {
    const x = fixture({ realEngine: true });
    const snapshot = realSnapshot(version);
    snapshot.currency.iqdPerUsd = '';
    const before = structuredClone(snapshot);
    const response = await x.post({ action: 'save', snapshot, sellingPriceIqd: 1 });
    assert.equal(response.status, 200);
    const write = x.calls.find(call => call.name === 'save_skylight_calculation');
    assert.equal(write.args.p_snapshot.engineVersion, version);
    assert.deepEqual(write.args.p_snapshot, before);
    assert.equal(Object.hasOwn(write.args, 'p_selling_price_iqd'), false);
    assert.equal(x.calls.some(call => call.name === 'complete_skylight_calculation'), false);
  });
}

test('unknown real calculator versions cannot be saved or completed through the API', async () => {
  for (const action of ['save', 'complete']) {
    const x = fixture({ realEngine: true });
    const snapshot = { ...realSnapshot('78'), engineVersion: '79' };
    assert.equal((await x.post({ action, snapshot })).status, 400);
    assert.equal(x.calls.some(call => ['save_skylight_calculation', 'complete_skylight_calculation'].includes(call.name)), false);
  }
});

test('assigned engineer sees one skylight context without the commercial quotation', async () => {
  const x = fixture();
  const response = await x.get();
  assert.equal(response.status, 200);
  assert.equal(response.body.canCalculate, true);
  assert.equal(response.body.canViewQuotation, false);
  assert.equal(response.body.opening.quantity, 2);
  assert.equal(response.body.quotationRevision, 4);
  assert.equal(JSON.stringify(response.body).includes('confidentialCommercialField'), false);
  assert.equal(Object.hasOwn(response.body, 'quotation'), false);
  assert.equal(response.headers['Cache-Control'], 'private, no-store');
});

for (const role of ['Indoor Sales', 'CEO', 'Sales Manager']) test(`${role} can review a branch skylight but cannot complete the engineer task`, async () => {
  const x = fixture({ role });
  assert.equal((await x.get()).status, 200);
  const response = await x.post();
  assert.equal(response.status, 403);
  assert.equal(x.calls.filter(call => call.name !== 'sync_pending_skylight_requests').length, 0);
  assert.equal(x.validationCalls.length, 0);
});

test('another engineer cannot read or write a project assigned to somebody else', async () => {
  const x = fixture({ assigned: otherId });
  assert.equal((await x.get()).status, 404);
  assert.equal((await x.post()).status, 404);
  assert.deepEqual(x.calls, []);
});

test('inactive or anonymous callers cannot load request data', async () => {
  for (const status of [401, 403]) {
    const x = fixture({ authError: { ok: false, status, error: 'Not allowed' } });
    assert.equal((await x.get()).status, status);
    assert.equal((await x.post()).status, status);
    assert.deepEqual(x.reads, []);
  }
});

test('engine result is used as the unit selling price and forged client totals are ignored', async () => {
  const x = fixture();
  const response = await x.post({ total: 1, sellingPriceIqd: 1, engineerId: otherId });
  assert.equal(response.status, 200);
  assert.equal(response.body.sellingPriceIqd, 2_400_000);
  assert.equal(response.body.quotationRevision, 4);
  assert.equal(x.validationCalls[0].kind, 'complete');
  const write = x.calls.find(call => call.name === 'complete_skylight_calculation');
  assert.equal(write.args.p_selling_price_iqd, 2_400_000);
  assert.notEqual(write.args.p_selling_price_iqd, 4_800_000, 'API must not multiply the unit selling price before the database applies opening quantity');
  assert.equal(write.args.p_actor, engineerId);
  assert.deepEqual(write.args.p_snapshot, x.canonicalSnapshot);
  assert.equal(write.args.p_workflow_revision, 4);
  assert.equal(write.args.p_calculation_revision, 1);
});

test('draft saving stores validated inputs without changing quotation revision', async () => {
  const x = fixture();
  const response = await x.post({ action: 'save', sellingPriceIqd: 1 });
  assert.equal(response.status, 200);
  assert.equal(response.body.quotationRevision, 4);
  assert.equal(x.validationCalls[0].kind, 'draft');
  const write = x.calls.find(call => call.name === 'save_skylight_calculation');
  assert.deepEqual(write.args.p_snapshot, x.canonicalSnapshot);
  assert.equal(Object.hasOwn(write.args, 'p_selling_price_iqd'), false);
});

for (const patch of [{ quotationRevision: 3 }, { calculationRevision: 0 }]) test(`stale revisions cannot overwrite a current calculation: ${JSON.stringify(patch)}`, async () => {
  const x = fixture();
  assert.equal((await x.post(patch)).status, 409);
  assert.equal(x.validationCalls.length, 0);
  assert.equal(x.calls.some(call => call.name.includes('complete_')), false);
});

test('a revision changed during engine computation is rejected by the atomic RPC', async () => {
  const x = fixture({ rpcError: { code: '40001', message: 'The quotation changed. Reload before continuing.' } });
  const response = await x.post();
  assert.equal(response.status, 409);
  assert.match(response.body.error, /quotation changed/);
});

test('a measurement change between job sync and context reads cannot reuse the former design', async () => {
  const x = fixture();
  x.tables.sales_workflows[0].quotation.lines[0].opening.width = 450;
  assert.equal((await x.get()).status, 409);
  const response = await x.post();
  assert.equal(response.status, 409);
  assert.match(response.body.error, /measurements changed/);
  assert.equal(x.validationCalls.length, 0);
  assert.equal(x.calls.some(call => call.name === 'complete_skylight_calculation'), false);
});

test('assignment revoked during the request cannot pass the database permission guard', async () => {
  const x = fixture({ rpcError: { code: '42501', message: 'Only the assigned Project Engineer can complete this calculation.' } });
  assert.equal((await x.post()).status, 403);
});

for (const options of [{ signed: true }, { stage: 'contract', signed: true }, { additional: 'requested' }, { pricePending: false }]) {
  test(`locked or already priced quotation cannot be completed: ${JSON.stringify(options)}`, async () => {
    const x = fixture(options);
    assert.equal((await x.get()).body.readOnly, true);
    assert.equal((await x.post()).status, 409);
    assert.equal(x.validationCalls.length, 0);
  });
}

for (const stage of ['signed', 'operations']) test(`independent pricing continues after the main workflow reaches ${stage}`, async () => {
  const x = fixture({ stage, signed: true });
  x.tables.projects[0].sales_status = stage === 'signed' ? 'contract_signed' : 'transferred_to_operations';
  const original = structuredClone(x.tables);
  assert.equal((await x.get()).body.readOnly, false);
  const saved = await x.post();
  assert.equal(saved.status, 200);
  assert.equal(saved.body.quotationRevision, 4);
  assert.deepEqual(x.tables, original);
});

test('standalone skylight quotation includes only current customer-facing prices and multiplies quantities once', async () => {
  const x = fixture();
  const job = x.tables.skylight_calculations[0];
  Object.assign(job, { status: 'completed', selling_price_iqd: 2_400_000, completed_at: '2026-12-08T09:00:00Z', snapshot: { confidentialCosts: true } });
  const before = structuredClone(x.tables);
  const result = await x.get(`?view=quotation&projectId=${projectId}`);
  assert.equal(result.status, 200);
  assert.equal(result.body.reference, 'SQ-PRJ-SKYLIGHT');
  assert.equal(result.body.client.name, 'Skylight customer');
  assert.equal(result.body.items.length, 1);
  assert.equal(result.body.items[0].unitPriceIqd, 2_400_000);
  assert.equal(result.body.items[0].totalIqd, 4_800_000);
  assert.equal(result.body.items[0].calculationRevision, job.revision);
  assert.equal(result.body.pricedTotalIqd, 4_800_000);
  assert.equal(result.body.workflowRevision, 4);
  assert.equal(result.body.hasPendingPrices, false);
  assert.doesNotMatch(JSON.stringify(result.body), /confidentialCosts|confidentialCommercialField/);
  assert.deepEqual(x.tables, before);
});

test('reviewing a completed version 53 quote preserves its stored historical price and snapshot', async () => {
  const x = fixture({ realEngine: true });
  Object.assign(x.tables.skylight_calculations[0], {
    status: 'completed', engine_version: '53', snapshot: realSnapshot('53'),
    selling_price_iqd: 4_344_063, completed_at: '2026-12-08T09:00:00Z',
  });
  const before = structuredClone(x.tables);
  const response = await x.get(`?view=quotation&projectId=${projectId}`);
  assert.equal(response.status, 200);
  assert.equal(response.body.items[0].unitPriceIqd, 4_344_063);
  assert.equal(response.body.items[0].totalIqd, 8_688_126);
  assert.equal(response.body.pricedTotalIqd, 8_688_126);
  assert.deepEqual(x.validationCalls, [], 'Reading a historical quotation must not recalculate it using the new engine');
  assert.deepEqual(x.tables, before);
});

test('a completed design cannot price a changed opening in the standalone document', async () => {
  const x = fixture();
  const job = x.tables.skylight_calculations[0];
  job.status = 'completed'; job.selling_price_iqd = 2_400_000;
  job.opening_snapshot.width++;
  const result = await x.get(`?view=quotation&projectId=${projectId}`);
  assert.equal(result.status, 200);
  assert.equal(result.body.hasPendingPrices, true);
  assert.equal(result.body.pricedTotalIqd, 0);
  assert.equal(result.body.items[0].unitPriceIqd, null);
});

test('standalone quotation preserves project access and rejects invalid repeated quantities or totals', async () => {
  const denied = fixture({ assigned: otherId });
  assert.equal((await denied.get(`?view=quotation&projectId=${projectId}`)).status, 404);
  const x = fixture();
  const job = x.tables.skylight_calculations[0];
  job.status = 'completed'; job.selling_price_iqd = Number.MAX_SAFE_INTEGER;
  assert.equal((await x.get(`?view=quotation&projectId=${projectId}`)).status, 503);
});

test('an unsigned TBD contract stays in the engineer queue and supports draft saving and calculated pricing', async () => {
  const x = fixture({ stage: 'contract' });
  x.tables.projects[0].sales_status = 'contract_generated';
  const before = structuredClone(x.tables);
  const context = await x.get();
  assert.equal(context.status, 200);
  assert.equal(context.body.readOnly, false);
  assert.equal((await x.get('')).body.calculations.length, 1);
  assert.equal((await x.post({ action: 'save' })).status, 200);
  assert.equal((await x.post()).status, 200);
  assert.ok(x.calls.some(call => call.name === 'save_skylight_calculation'));
  assert.ok(x.calls.some(call => call.name === 'complete_skylight_calculation'));
  assert.deepEqual(x.tables, before, 'Only the atomic RPC may change the contract and quotation');
});

for (const patch of [{ evidence: { method: 'hard_copy' } }, { accepted_by: otherId }, { accepted_at: '2026-12-07' }]) test(`an unsigned-stage contract with signing/acceptance evidence remains locked (${Object.keys(patch)[0]})`, async () => {
  const x = fixture({ stage: 'contract' });
  Object.assign(x.tables.sales_workflows[0], patch);
  assert.equal((await x.get()).body.readOnly, true);
  assert.equal((await x.post()).status, 409);
});

test('archived projects are hidden from the calculator', async () => {
  const x = fixture({ archived: '2026-12-07' });
  assert.equal((await x.get()).status, 404);
  assert.equal((await x.post()).status, 404);
});

test('invalid snapshot cannot reach the database completion RPC', async () => {
  const x = fixture({ validateError: 'Enter a valid exchange rate.' });
  const response = await x.post();
  assert.equal(response.status, 400);
  assert.match(response.body.error, /exchange rate/);
  assert.equal(x.calls.some(call => call.name === 'complete_skylight_calculation'), false);
});

test('cross-site writes fail before authentication or data access', async () => {
  const x = fixture();
  assert.equal((await x.post({}, { Origin: 'https://another.invalid' })).status, 403);
  assert.equal((await x.post({}, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.deepEqual(x.reads, []);
  assert.deepEqual(x.calls, []);
});

test('anonymous requests are rejected before consuming a calculation body', async () => {
  const x = fixture({ authError: { ok: false, status: 401, error: 'Authentication required.' } });
  const route = x.load('app/api/skylight-calculations/route');
  const response = await route.POST({
    url: 'http://localhost:3003/api/skylight-calculations',
    headers: new Headers({ 'Content-Type': 'application/json' }),
    get body() { throw new Error('Authentication must happen before reading a body'); },
  });
  assert.equal(response.status, 401);
});

test('chunked oversized uploads are cancelled without relying on Content-Length', async () => {
  const x = fixture();
  let cancelled = false;
  const body = new ReadableStream({
    pull(controller) { controller.enqueue(new Uint8Array(1_100_000)); },
    cancel() { cancelled = true; },
  });
  const route = x.load('app/api/skylight-calculations/route');
  const request = new Request('http://localhost:3003/api/skylight-calculations', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body, duplex: 'half',
  });
  assert.equal(request.headers.has('Content-Length'), false);
  assert.equal((await route.POST(request)).status, 413);
  assert.equal(cancelled, true);
  assert.deepEqual(x.reads, []);
  assert.deepEqual(x.calls, []);
});

test('malformed identifiers and revisions fail before any project lookup', async () => {
  const x = fixture();
  assert.equal((await x.get('?projectId=bad&openingId=bad')).status, 400);
  for (const patch of [{ projectId: '../another' }, { openingId: 'bad' }, { calculationRevision: -1 }, { quotationRevision: 1.2 }]) {
    assert.equal((await x.post(patch)).status, 400);
  }
  assert.deepEqual(x.reads, []);
});

test('engineer queue contains only assigned pending projects and excludes saved snapshots', async () => {
  const x = fixture();
  const response = await x.get('');
  assert.equal(response.status, 200);
  assert.equal(response.body.calculations.length, 1);
  assert.equal(response.body.calculations[0].projectLabel, 'Atrium');
  assert.equal(Object.hasOwn(response.body.calculations[0], 'snapshot'), false);
  x.tables.projects[0].project_engineer_id = otherId;
  assert.deepEqual((await x.get('')).body.calculations, []);
});

test('quotation target validation rejects duplicated or malformed skylight lines', () => {
  const x = fixture();
  const { quotationSkylight } = x.load('lib/skylight-workflow/validation');
  const quote = x.tables.sales_workflows[0].quotation;
  assert.equal(quotationSkylight(quote, openingId).pending, true);
  assert.equal(quotationSkylight({ ...quote, lines: [...quote.lines, ...quote.lines] }, openingId), null);
  const malformed = structuredClone(quote);
  malformed.lines[0].system.total = 50;
  assert.equal(quotationSkylight(malformed, openingId), null);
  const wrongQuantity = structuredClone(quote);
  wrongQuantity.lines[0].system.quantity = 3;
  assert.equal(quotationSkylight(wrongQuantity, openingId), null);
});
