import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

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
      return load(name.startsWith('@/') ? new URL(`../src/${name.slice(2)}.ts`, import.meta.url) : new URL(`${name}.ts`, url));
    }, exports);
    return exports;
  }
  return path => load(new URL(`../src/${path}.ts`, import.meta.url));
}

const pricing = modules()('lib/workflow/pricing');
const projectId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const actorId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ids = [1, 2, 3, 4, 5, 6].map(value => `${value}${'1'.repeat(7)}-1111-4111-8111-111111111111`);
const catalog = [
  { id: 'system', name: 'Alumex System', category: 'aluminum_system', unit: 'sqm', unit_price: 270000, is_active: true },
  { id: 'glass', name: 'Low-E Glass', category: 'addon', unit: 'sqm', unit_price: 30000, is_active: true },
  { id: 'closer', name: 'Closer', category: 'addon', unit: 'item', unit_price: 10000, is_active: true },
  { id: 'standalone', name: 'A Swing Door', category: 'product', unit: 'item', unit_price: 100000, is_active: true },
];
const openings = ids.slice(0, 3).map((id, index) => ({
  id, project_id: projectId, floor: 'GF', room: 'Bedroom', width: 100 + index * 50, height: 100,
  quantity: index === 1 ? 2 : 1, opening_type: 'Window', opening_direction: 'Sliding',
}));
const choices = openings.map((opening, index) => ({
  openingId: opening.id, systemId: 'system', systemRate: [265000, 300000, 470000][index], glassId: 'glass',
  extras: [{ id: 'closer', quantity: index === 1 ? 2 : 1 }],
}));
const original = () => pricing.priceQuotation(openings, choices, catalog, 'original-author');

function fixture({ role = 'Indoor Sales', stage = 'quotation', signed = false, status = 'quotation_in_progress', excluded = [], additionalState = null, missingFlow = false, measured = openings, selected = choices, priceCatalog = catalog } = {}) {
  const calls = [], reads = [];
  const project = {
    id: projectId, branch: 'Karkh', building_type: 'commercial_building', project_name: 'Removal fixture',
    project_number: 'PRJ-REMOVE', created_by: 'outdoor', sales_status: status, additional_openings_state: additionalState,
  };
  const snapshot = pricing.priceQuotation(measured, selected, priceCatalog, 'original-author');
  if (excluded.length) {
    snapshot.lines = snapshot.lines.filter(line => !excluded.includes(line.opening.id));
    snapshot.excludedOpeningIds = [...excluded];
    snapshot.total = snapshot.lines.reduce((sum, line) => sum + line.total, 0);
  }
  const stored = {
    project_id: projectId, revision: 4, stage, quotation: snapshot,
    contract: stage === 'contract' ? { quotation: structuredClone(snapshot) } : null,
    signed_at: signed ? '2026-11-04T08:00:00Z' : null,
  };
  const tables = { projects: [project], openings: structuredClone(measured), sales_workflows: missingFlow ? [] : [stored], product_price_settings: structuredClone(priceCatalog) };
  const admin = {
    from(table) {
      const filters = [];
      const result = single => {
        const rows = tables[table].filter(row => filters.every(predicate => predicate(row)));
        reads.push({ table, ids: rows.map(row => row.id) });
        return { data: single ? rows[0] ?? null : rows, error: null };
      };
      return {
        select() { return this; },
        eq(key, value) { filters.push(row => row[key] === value); return this; },
        order() { return this; }, maybeSingle: async () => result(true),
        then(resolve, reject) { return Promise.resolve(result(false)).then(resolve, reject); },
        delete() { throw new Error('Quotation removal must not delete measured rows'); },
        update() { throw new Error('Quotation removal must use the atomic revision transaction'); },
      };
    },
    async rpc(name, args) {
      calls.push({ name, args });
      return { data: { ...stored, stage: 'quotation', revision: 5, quotation: args.p_payload }, error: null };
    },
  };
  const load = modules({
    'next/server': { NextResponse: { json: (body, options) => ({ body, status: options?.status ?? 200 }) } },
    '@/lib/auth/adminServer': { requireRole: async roles => roles.includes(role)
      ? { ok: true, role, profile: { branch: 'Karkh' }, user: { id: actorId } }
      : { ok: false, status: 403, error: 'Forbidden' } },
    '@/lib/supabase/config': { hasSupabaseServiceRoleKey: () => true },
    '@/lib/supabase/admin': { createAdminClient: () => admin },
    '@/lib/contracts/uploadedTerms': {},
  });
  const route = load('app/api/sales-flow/[projectId]/route');
  const post = body => route.POST(new Request(`http://localhost:3003/api/sales-flow/${projectId}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }), { params: Promise.resolve({ projectId }) });
  return { calls, reads, tables, stored, post };
}

const removal = { action: 'save', revision: 4, excludedOpeningIds: [ids[1]], choices: [choices[0], choices[2]], additionalItems: [] };

test('quotation exclusions accept only unique IDs of current quotable measurements', () => {
  const { normalizeExcludedOpeningIds } = modules()('lib/workflow/quotationOpenings');
  const existing = [...openings, { ...openings[0], id: ids[3], opening_type: 'Facade' }, { ...openings[0], id: ids[4], opening_type: 'Skylight' }];
  assert.deepEqual(normalizeExcludedOpeningIds(existing), []);
  assert.deepEqual(normalizeExcludedOpeningIds(existing, [ids[2], ids[0]]), [ids[2], ids[0]]);
  assert.deepEqual(normalizeExcludedOpeningIds(existing, [ids[4], ids[0]]), [ids[4], ids[0]]);
  for (const invalid of [null, {}, '', [null], [ids[0], ids[0]], [ids[3]], [ids[5]]]) {
    assert.throws(() => normalizeExcludedOpeningIds(existing, invalid));
  }
});

test('Indoor Sales removes a middle opening from the quotation without changing surviving prices or measured rows', async () => {
  const x = fixture();
  const before = structuredClone(x.tables);
  const result = await x.post({ ...removal, total: 1, preparedBy: 'forged' });
  assert.equal(result.status, 200);
  assert.equal(x.calls.length, 1);
  const { name, args } = x.calls[0];
  assert.equal(name, 'advance_sales_flow');
  assert.equal(args.p_actor, actorId);
  assert.equal(args.p_revision, 4);
  assert.deepEqual(args.p_payload.excludedOpeningIds, [ids[1]]);
  assert.deepEqual(args.p_payload.lines, before.sales_workflows[0].quotation.lines.filter(line => line.opening.id !== ids[1]));
  assert.equal(args.p_payload.total, args.p_payload.lines.reduce((sum, line) => sum + line.total, 0));
  assert.deepEqual(x.tables, before, 'Original measurements and saved snapshot must not be mutated by preparing the revision');
});

test('removing the first opening preserves the remaining opening-specific rates and accessory quantities', async () => {
  const x = fixture();
  assert.equal((await x.post({ ...removal, excludedOpeningIds: [ids[0]], choices: choices.slice(1) })).status, 200);
  assert.deepEqual(x.calls[0].args.p_payload.lines, original().lines.slice(1));
});

function curtainWallFixture(excluded = []) {
  const measured = openings.map((opening, index) => index === 1 ? {
    ...opening, opening_type: 'Curtain Wall', opening_direction: null, width: 300, height: 200,
    has_arch: true, curtain_wall_capture: { note: 'Keep the site drawing and photo', photo: 'original-photo' },
  } : opening);
  const selected = choices.map((choice, index) => index === 1 ? {
    openingId: choice.openingId, systemId: 'curtain', systemRate: 275000, glassId: 'glass',
    curtainWallGlassType: 'double', hasCurtainWallArch: true, curtainWallArchRate: 175000,
    extras: [{ id: 'pushout', quantity: 2, unitRate: 85000 }],
  } : choice);
  const priceCatalog = [...catalog,
    { id: 'curtain', name: 'Curtain Wall', category: 'facade_service', unit: 'sqm', unit_price: 250000, is_active: true },
    { id: 'pushout', name: 'Curtain Wall Pushout', category: 'standalone_product', unit: 'item', unit_price: 90000, is_active: true },
  ];
  return { ...fixture({ measured, selected, priceCatalog, excluded }), selected, measured, priceCatalog };
}

test('Indoor Sales removes a measured Curtain Wall together with its glass, pushouts and arch without changing other openings or the saved snapshot', async () => {
  const x = curtainWallFixture();
  const before = structuredClone(x.tables);
  const previous = before.sales_workflows[0].quotation;
  const wall = previous.lines.find(line => line.opening.id === ids[1]);
  assert.equal(wall.system.rate, 275000);
  assert.equal(wall.curtainWallGlassType, 'double');
  assert.deepEqual(wall.extras.map(extra => extra.id), ['pushout', pricing.CURTAIN_WALL_ARCH_ID]);

  assert.equal((await x.post(removal)).status, 200);
  assert.equal(x.calls.length, 1);
  const { name, args } = x.calls[0];
  assert.equal(name, 'advance_sales_flow', 'Removal must use the transaction that archives the preceding quotation revision');
  assert.equal(args.p_actor, actorId);
  assert.equal(args.p_revision, 4);
  assert.deepEqual(args.p_payload.excludedOpeningIds, [ids[1]]);
  assert.deepEqual(args.p_payload.lines, previous.lines.filter(line => line.opening.id !== ids[1]));
  assert.equal(args.p_payload.total, previous.total - wall.total);
  assert.deepEqual(args.p_payload.additionalItems, []);
  assert.deepEqual(x.tables, before, 'Measurements, site captures and the previous quotation snapshot must remain intact');
});

test('Indoor Sales restores a removed measured Curtain Wall with its chosen rate, glass type, pushouts and arch', async () => {
  const x = curtainWallFixture([ids[1]]);
  const before = structuredClone(x.tables);
  assert.equal((await x.post({ ...removal, excludedOpeningIds: [], choices: x.selected })).status, 200);
  assert.equal(x.calls.length, 1);
  const restored = x.calls[0].args.p_payload;
  const expected = pricing.priceQuotation(x.measured, x.selected, x.priceCatalog, 'original-author');
  assert.deepEqual(restored.excludedOpeningIds ?? [], []);
  assert.deepEqual(restored.lines, expected.lines);
  assert.equal(restored.total, expected.total);
  const wall = restored.lines.find(line => line.opening.id === ids[1]);
  assert.equal(wall.system.rate, 275000);
  assert.equal(wall.curtainWallGlassType, 'double');
  assert.deepEqual(wall.extras.map(extra => [extra.id, extra.rate, extra.quantity]), [
    ['pushout', 85000, 4], [pricing.CURTAIN_WALL_ARCH_ID, 175000, 2],
  ]);
  assert.deepEqual(restored.lines.filter(line => line.opening.id !== ids[1]), before.sales_workflows[0].quotation.lines);
  assert.deepEqual(x.tables, before, 'Restoring must preserve measurements and the preceding removed-opening snapshot');
});

for (const invalid of [null, '', {}, [null], [3], [ids[0], ids[0]], [ids[5]], ['not-an-opening']]) {
  test(`invalid quotation exclusions fail before the save transaction: ${JSON.stringify(invalid)}`, async () => {
    const x = fixture();
    assert.equal((await x.post({ ...removal, excludedOpeningIds: invalid })).status, 400);
    assert.equal(x.calls.length, 0);
  });
}

test('excluded IDs cannot refer to a new unsaved draft opening or a recorded facade', async () => {
  for (const row of [
    { ...openings[0], id: ids[3], opening_type: 'Facade', work_area: 'facade', facade_number: 1 },
  ]) {
    const x = fixture();
    x.tables.openings.push(row);
    assert.equal((await x.post({ ...removal, choices, excludedOpeningIds: [row.id] })).status, 400);
    assert.equal(x.calls.length, 0);
  }
  const x = fixture();
  const draft = { id: ids[3], floor: 'GF', room: 'Kitchen', width: 120, height: 100, structuralType: 'Window', openingType: 'Sliding' };
  assert.equal((await x.post({ ...removal, excludedOpeningIds: [draft.id], newOpenings: [draft] })).status, 400);
  assert.equal(x.calls.length, 0);
});

test('a removed opening cannot also be quoted, and retained openings cannot disappear silently', async () => {
  for (const selected of [choices, [choices[0]], [choices[0], choices[0]]]) {
    const x = fixture();
    assert.equal((await x.post({ ...removal, choices: selected })).status, 400);
    assert.equal(x.calls.length, 0);
  }
});

test('removing every opening requires another billable product or facade service', async () => {
  const x = fixture();
  const body = { ...removal, excludedOpeningIds: openings.map(opening => opening.id), choices: [] };
  assert.equal((await x.post(body)).status, 400);
  assert.equal(x.calls.length, 0);
  assert.equal((await x.post({ ...body, additionalItems: [{ id: 'standalone', quantity: 2 }] })).status, 200);
  assert.deepEqual(x.calls[0].args.p_payload.lines, []);
  assert.equal(x.calls[0].args.p_payload.total, 200000);
});

test('a new quotation opening can be saved alongside an excluded measured opening', async () => {
  const x = fixture();
  const draft = { id: ids[3], floor: 'GF', room: 'Kitchen', width: 120, height: 100, structuralType: 'Window', openingType: 'Sliding' };
  assert.equal((await x.post({ ...removal, newOpenings: [draft], choices: [...removal.choices, { openingId: draft.id, systemId: 'system', systemModel: 'A16', extras: [] }] })).status, 200);
  assert.deepEqual(x.calls[0].args.p_payload.lines.map(line => line.opening.id), [ids[0], ids[2], draft.id]);
  assert.deepEqual(x.calls[0].args.p_payload.excludedOpeningIds, [ids[1]]);
});

test('explicitly restoring a removed opening saves it with its own chosen pricing', async () => {
  const x = fixture({ excluded: [ids[1]] });
  const restoredChoices = choices.map(choice => choice.openingId === ids[1] ? { ...choice, systemModel: 'A16' } : choice);
  assert.equal((await x.post({ ...removal, excludedOpeningIds: [], choices: restoredChoices })).status, 200);
  assert.deepEqual(x.calls[0].args.p_payload.lines, pricing.priceQuotation(openings, restoredChoices, catalog, 'original-author').lines);
  assert.deepEqual(x.calls[0].args.p_payload.excludedOpeningIds ?? [], []);
});

test('an older client omitting exclusions keeps the current removal instead of silently restoring the opening', async () => {
  const x = fixture({ excluded: [ids[1]] });
  const { excludedOpeningIds: omitted, ...body } = removal;
  assert.equal(omitted.length, 1);
  assert.equal((await x.post(body)).status, 200);
  assert.deepEqual(x.calls[0].args.p_payload.excludedOpeningIds, [ids[1]]);
  assert.deepEqual(x.calls[0].args.p_payload.lines.map(line => line.opening.id), [ids[0], ids[2]]);
});

test('a first quotation can exclude a measured opening without deleting it', async () => {
  const x = fixture({ missingFlow: true, status: 'ready_for_quotation' });
  assert.equal((await x.post({ ...removal, revision: 0, choices: removal.choices.map(choice => ({ ...choice, systemModel: 'A16' })) })).status, 200);
  assert.deepEqual(x.calls[0].args.p_payload.excludedOpeningIds, [ids[1]]);
  assert.equal(x.tables.openings.length, 3);
});

test('removal retains recorded facade metadata and includes the entered skylight price', async () => {
  const x = fixture();
  const facade = { ...openings[0], id: ids[3], opening_type: 'Facade', work_area: 'facade', facade_number: 1 };
  x.tables.openings.push(facade, { ...openings[0], id: ids[4], opening_type: 'Skylight' });
  assert.equal((await x.post({ ...removal, choices: [...removal.choices, { openingId: ids[4], systemId: '', skylightUnitPrice: 1_250_000, extras: [] }] })).status, 200);
  assert.deepEqual(x.calls[0].args.p_payload.facadeMeasurements, [facade]);
  const skylight = x.calls[0].args.p_payload.lines.find(line => line.opening.id === ids[4]);
  assert.equal(skylight.system.rate, 1_250_000);
  assert.equal(skylight.total, 1_250_000);
  assert.equal(x.calls[0].args.p_payload.skylightsPricedSeparately, undefined);
});

function skylightFixture({ priced = false, excluded = [], stage = 'quotation', status = 'quotation_in_progress' } = {}) {
  const skylights = [ids[3], ids[4]].map((id, index) => ({
    ...openings[0], id, width: 202 + index * 170, height: 142 + index * 56,
    opening_type: 'Skylight', opening_direction: null,
    skylight_capture: { drawing: `original-drawing-${index}`, photo: `original-photo-${index}` },
  }));
  const selected = [...choices, ...skylights.map((opening, index) => ({
    openingId: opening.id, systemId: '', extras: [], ...(priced ? { skylightUnitPrice: 5610000 - index * 178000 } : {}),
  }))];
  return { ...fixture({ measured: [...openings, ...skylights], selected, excluded, stage, status }), skylights, selected };
}

for (const priced of [false, true]) {
  test(`Indoor Sales removes two saved ${priced ? 'priced' : 'TBD'} Skylights without deleting measurements, media or other opening prices`, async () => {
    const x = skylightFixture({ priced, stage: 'approved', status: 'quotation_approved' });
    const before = structuredClone(x.tables);
    const quotation = before.sales_workflows[0].quotation;
    const excluded = x.skylights.map(opening => opening.id);
    const result = await x.post({ action: 'save', revision: 4, choices, excludedOpeningIds: excluded, additionalItems: [] });
    assert.equal(result.status, 200);
    assert.equal(x.calls.length, 1);
    const { name, args } = x.calls[0];
    assert.equal(name, 'advance_sales_flow');
    assert.equal(args.p_actor, actorId);
    assert.equal(args.p_revision, 4);
    assert.deepEqual(args.p_payload.excludedOpeningIds, excluded);
    assert.deepEqual(args.p_payload.lines, quotation.lines.filter(line => !excluded.includes(line.opening.id)));
    assert.equal(args.p_payload.total, quotation.total - quotation.lines.filter(line => excluded.includes(line.opening.id)).reduce((sum, line) => sum + line.total, 0));
    assert.equal(pricing.hasPendingSkylightPrices(args.p_payload), false);
    assert.deepEqual(x.tables, before, 'The previous quotation and original Skylight measurements, photos and drawings remain intact');
  });

  test(`Indoor Sales restores a removed ${priced ? 'priced' : 'TBD'} Skylight and preserves its entered price state`, async () => {
    const x = skylightFixture({ priced, excluded: [ids[3], ids[4]] });
    const before = structuredClone(x.tables);
    const result = await x.post({ action: 'save', revision: 4, choices: x.selected, excludedOpeningIds: [], additionalItems: [] });
    assert.equal(result.status, 200);
    assert.equal(x.calls.length, 1);
    const quotation = x.calls[0].args.p_payload;
    assert.deepEqual(quotation.excludedOpeningIds ?? [], []);
    assert.deepEqual(quotation.lines, pricing.priceQuotation([...openings, ...x.skylights], x.selected, catalog, 'original-author').lines);
    assert.equal(pricing.hasPendingSkylightPrices(quotation), !priced);
    assert.deepEqual(x.tables, before);
  });
}

test('an older client preserves saved Skylight exclusions instead of restoring removed TBD lines', async () => {
  const x = skylightFixture({ excluded: [ids[3], ids[4]] });
  assert.equal((await x.post({ action: 'save', revision: 4, choices, additionalItems: [] })).status, 200);
  assert.deepEqual(x.calls[0].args.p_payload.excludedOpeningIds, [ids[3], ids[4]]);
  assert.deepEqual(x.calls[0].args.p_payload.lines, x.stored.quotation.lines);
});

test('Skylight exclusions reject foreign projects, duplicate IDs and overlap with quoted lines', async () => {
  for (const exclusions of [[ids[5]], [ids[3], ids[3]], [ids[3]]]) {
    const x = skylightFixture();
    x.tables.openings.push({ ...x.skylights[0], id: ids[5], project_id: 'ffffffff-ffff-4fff-8fff-ffffffffffff' });
    assert.equal((await x.post({ action: 'save', revision: 4, choices: x.selected, excludedOpeningIds: exclusions, additionalItems: [] })).status, 400);
    assert.equal(x.calls.length, 0);
  }
});

test('saved Skylight removal patches only exclusion eligibility and preserves the legacy measured-set exemption', () => {
  const migration = readFileSync(new URL('../supabase/migrations/20261206030000_saved_skylight_quotation_removal.sql', import.meta.url), 'utf8');
  const reviewed = readFileSync(new URL('./fixtures/history-aware-quotation-workflow.sql', import.meta.url), 'utf8');
  const predecessor = migration.match(/predecessor text := \$previous\$([\s\S]*?)\$previous\$;/)?.[1];
  const replacement = migration.match(/replacement text := \$replacement\$([\s\S]*?)\$replacement\$;/)?.[1];
  assert.ok(predecessor && replacement);
  assert.equal(reviewed.split(predecessor).length, 2, 'Only the exclusion lookup is eligible for replacement');
  assert.equal(reviewed.split(replacement).length, 1);
  assert.equal(replacement, predecessor.replace("o.opening_type is distinct from 'Skylight' and ", ''));
  const patched = reviewed.replace(predecessor, replacement);
  assert.equal(patched.replace(replacement, predecessor), reviewed);
  for (const guard of migration.matchAll(/\$guard\$([\s\S]*?)\$guard\$/g)) assert.ok(patched.includes(guard[1]), guard[1]);
  assert.match(migration, /cardinality\(string_to_array\(definition,predecessor\)\)=1\s+and cardinality\(string_to_array\(definition,replacement\)\)=2 then\s+return;/);
  assert.match(migration, /cardinality\(string_to_array\(definition,predecessor\)\)<>2\s+or cardinality\(string_to_array\(definition,replacement\)\)<>1 then/);
  assert.equal((migration.match(/^\s*execute\s/gm) ?? []).length, 1);
  assert.match(migration, /execute replace\(definition,predecessor,replacement\);/);
  assert.doesNotMatch(migration, /\b(?:drop|alter|create)\s+table\b|\b(?:grant|revoke)\b/i);
});

for (const role of ['Outdoor Sales', 'HR', 'Operations Manager']) test(`${role} cannot remove a quotation opening`, async () => {
  const x = fixture({ role });
  assert.equal((await x.post(removal)).status, 403);
  assert.equal(x.calls.length, 0);
  assert.equal(x.reads.length, 0);
});

test('stale revisions and signed contracts remain protected from quotation opening removal', async () => {
  const stale = fixture();
  assert.equal((await stale.post({ ...removal, revision: 3 })).status, 409);
  assert.equal(stale.calls.length, 0);
  for (const options of [{ signed: true }, { stage: 'signed', status: 'contract_signed' }, { stage: 'operations', status: 'transferred_to_operations' }]) {
    const x = fixture(options);
    assert.notEqual((await x.post(removal)).status, 200);
    assert.equal(x.calls.length, 0);
  }
});

test('revising an unsigned contract still requires explicit replacement confirmation', async () => {
  const x = fixture({ stage: 'contract', status: 'contract_generated' });
  assert.equal((await x.post(removal)).status, 400);
  assert.equal(x.calls.length, 0);
  assert.equal((await x.post({ ...removal, replaceUnsignedContract: true })).status, 200);
  assert.deepEqual(x.calls[0].args.p_payload.excludedOpeningIds, [ids[1]]);
});

test('catalog repricing and discount edits preserve removed openings without mutating older snapshots', () => {
  const snapshot = { ...pricing.priceQuotation(openings.filter(opening => opening.id !== ids[1]), removal.choices, catalog, actorId), excludedOpeningIds: [ids[1]] };
  const before = structuredClone(snapshot);
  const discounted = pricing.applyQuotationDiscount(snapshot, 5);
  assert.deepEqual(discounted.excludedOpeningIds, [ids[1]]);
  assert.deepEqual(discounted.lines.map(line => line.opening.id), [ids[0], ids[2]]);
  const repriced = pricing.repriceQuotation(discounted, catalog.map(product => product.id === 'glass' ? { ...product, unit_price: 35000 } : product), 'new-author');
  assert.deepEqual(repriced.excludedOpeningIds, [ids[1]]);
  assert.deepEqual(repriced.lines.map(line => line.opening.id), [ids[0], ids[2]]);
  assert.equal(repriced.discount.percent, 5);
  assert.deepEqual(snapshot, before);
});

test('price-update and discount API actions keep saved exclusions even when a request tries to restore them', async () => {
  const x = fixture({ excluded: [ids[1]] });
  const before = structuredClone(x.stored);
  const preview = await x.post({ action: 'preview-prices', revision: 4, excludedOpeningIds: [] });
  assert.equal(preview.status, 200);
  assert.deepEqual(preview.body.quotation.excludedOpeningIds, [ids[1]]);
  assert.equal(x.calls.length, 0);
  assert.equal((await x.post({ action: 'update-prices', revision: 4, priceKey: preview.body.priceKey, confirmed: true, excludedOpeningIds: [] })).status, 200);
  assert.deepEqual(x.calls[0].args.p_payload.excludedOpeningIds, [ids[1]]);
  assert.equal((await x.post({ action: 'set-discount', revision: 4, discountPercent: 5, excludedOpeningIds: [] })).status, 403);
  assert.equal(x.calls.length, 1, 'A blocked discount must not write a new revision or change excluded openings');
  assert.deepEqual(x.calls[0].args.p_payload.lines.map(line => line.opening.id), [ids[0], ids[2]]);
  assert.deepEqual(x.stored, before);
});
