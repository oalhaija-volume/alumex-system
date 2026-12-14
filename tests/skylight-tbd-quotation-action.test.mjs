import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setImmediate as nextTurn } from 'node:timers/promises';
import test from 'node:test';
import * as jsxRuntime from 'react/jsx-runtime';
import { typeScriptModules } from './helpers/load-typescript-module.mjs';

const model = typeScriptModules()('lib/skylight-engine/snapshot');
const projectId = '11111111-1111-4111-8111-111111111111';
const openingId = '22222222-2222-4222-8222-222222222222';
const actionLabel = 'Create quotation (TBD)';
const explanation = 'Create a quotation now with unfinished prices marked TBD. You can complete the missing values later.';
const unfinishedBasePrices = ['curbConcrete', 'curbCapping', 'curbFlashing'];
const Studio = () => null;

function elements(node) {
  if (!node || typeof node !== 'object') return [];
  if (Array.isArray(node)) return node.flatMap(elements);
  return [node, ...elements(node.props?.children)];
}

function fixture({ status = 200, error = 'Unable to save skylight calculation.', readOnly = false, canCalculate = true } = {}) {
  const snapshot = model.defaultSkylightSnapshot();
  const saved = { id: '33333333-3333-4333-8333-333333333333', status: 'draft', revision: 2, snapshot,
    selling_price_iqd: null, completed_by: null, completed_at: null };
  const context = { calculation: saved, quotationRevision: 7, projectLabel: 'Synthetic skylight project', canCalculate,
    canViewQuotation: false, readOnly,
    opening: { id: openingId, width: 400, height: 300, quantity: 1, floor: 'Roof', room: 'Atrium', opening_type: 'Skylight' } };
  const state = [], navigation = [], posts = [];
  const snapshotRef = { current: snapshot };
  let slot = 0;
  const load = typeScriptModules({
    react: {
      useState(initial) {
        const index = slot++;
        if (!Object.hasOwn(state, index)) state[index] = index === 0 ? context : index === 2 ? false : index === 9 ? true
          : typeof initial === 'function' ? initial() : initial;
        return [state[index], value => { state[index] = typeof value === 'function' ? value(state[index]) : value; }];
      },
      useEffect() {}, useCallback: callback => callback, useRef: () => snapshotRef,
    },
    'react/jsx-runtime': jsxRuntime,
    'next/link': { __esModule: true, default: () => null },
    'next/navigation': { useRouter: () => ({ push: path => navigation.push(path) }) },
    '@/components/i18n/I18nProvider': { useI18n: () => ({ locale: 'en', term: value => value,
      formatMoney: value => String(value), formatNumber: value => String(value), errorMessage: value => value }) },
    '@/components/notifications/NotificationCenter': { NotificationCenter: () => null },
    '@/components/projects/ProjectPdfAttachments': { ProjectPdfAttachments: () => null },
    '@/components/skylight-studio/SkylightStudio': { SkylightStudio: Studio },
    '@/lib/skylight-engine/snapshot': model,
  });
  const { SkylightProjectWorkspace } = load('components/skylight/SkylightProjectWorkspace');
  const render = () => { slot = 0; return SkylightProjectWorkspace({ projectId, openingId }); };
  const completion = () => elements(render()).find(element => element.type === Studio)?.props.completionSlot;
  const button = label => elements(completion()).find(element => element.type === 'button' && element.props.children === label);
  const fetch = async (url, init) => {
    assert.equal(url, '/api/skylight-calculations');
    assert.equal(init.method, 'POST');
    const body = JSON.parse(init.body); posts.push(body);
    if (status !== 200) return Response.json({ error }, { status });
    if (body.action === 'complete') {
      try { model.calculateSnapshotSellingPrice(body.snapshot); }
      catch (failure) { return Response.json({ error: failure.message, missingInputs: failure.missingInputs }, { status: 400 }); }
    }
    return Response.json({ calculation: { ...saved, snapshot: body.snapshot, revision: 3 }, quotationRevision: 7 });
  };
  return { snapshot, snapshotRef, saved, state, navigation, posts, fetch, button, completion };
}

async function click(button) {
  assert(button, 'The actual workspace action must be rendered.');
  button.props.onClick();
  for (let index = 0; index < 3; index++) await nextTurn();
}

test('the primary TBD action saves the unfinished base work with current revisions, then opens the printable quotation', async context => {
  const x = fixture();
  context.mock.method(globalThis, 'fetch', x.fetch);
  const before = structuredClone(x.snapshot);
  assert.equal(x.snapshot.currency.iqdPerUsd, '');
  for (const id of unfinishedBasePrices) assert.equal(x.snapshot.prices[id], undefined);
  assert.equal(x.snapshot.project.screwCount, undefined);
  assert.ok(model.validateSkylightSnapshot(x.snapshot));
  const completion = elements(x.completion());
  const actions = completion.filter(element => element.type === 'button');
  assert.deepEqual(actions.map(element => element.props.children), [actionLabel, 'Save calculation draft', 'Complete skylight quotation']);
  assert.equal(completion.find(element => element.type === 'p').props.children, explanation);
  await click(actions[0]);
  assert.deepEqual(x.posts, [{ action: 'save', projectId, openingId, calculationRevision: 2,
    quotationRevision: 7, snapshot: JSON.parse(JSON.stringify(before)) }]);
  assert.deepEqual(x.navigation, [`/skylight?projectId=${projectId}&view=quotation`]);
  assert.equal(x.state[0].calculation.status, 'draft');
  assert.equal(x.state[0].calculation.selling_price_iqd, null);
  assert.equal(x.state[0].calculation.completed_at, null);
  assert.equal(x.state[0].readOnly, false);
  assert.deepEqual(x.snapshot, before, 'Blank prices and exchange rate must not become zero-valued selling prices.');
});

for (const status of [400, 401, 403, 500]) {
  test(`failed draft save ${status} retains the calculation and never opens a quotation`, async context => {
    const x = fixture({ status });
    context.mock.method(globalThis, 'fetch', x.fetch);
    const before = structuredClone(x.snapshot);
    await click(x.button(actionLabel));
    assert.equal(x.posts[0].action, 'save');
    assert.deepEqual(x.navigation, []);
    assert.equal(x.state[3], 'Unable to save skylight calculation.');
    assert.deepEqual(x.snapshotRef.current, before);
    assert.equal(x.state[0].calculation.revision, 2);
    assert.equal(x.state[6], false);
  });
}

test('a stale revision blocks another TBD submission and preserves the working snapshot', async context => {
  const x = fixture({ status: 409, error: 'The project or calculation changed. Reload before continuing.' });
  context.mock.method(globalThis, 'fetch', x.fetch);
  const before = structuredClone(x.snapshot);
  await click(x.button(actionLabel));
  assert.equal(x.state[8], true);
  assert.equal(x.button(actionLabel).props.disabled, true);
  await click(x.button(actionLabel));
  assert.equal(x.posts.length, 1);
  assert.deepEqual(x.navigation, []);
  assert.deepEqual(x.snapshotRef.current, before);
});

test('final completion still requires core quantities and prices while blank base prices remain optional', async context => {
  for (const missing of ['quantity', 'price']) {
    const x = fixture();
    if (missing === 'price') {
      x.snapshot.project.screwCount = 0;
      delete x.snapshot.prices.mullion;
    }
    context.mock.method(globalThis, 'fetch', x.fetch);
    await click(x.button('Complete skylight quotation'));
    assert.equal(x.posts[0].action, 'complete');
    assert.match(x.state[3], /Complete all skylight quantities and prices/);
    assert.deepEqual(x.state[4].map(({ id, kind }) => ({ id, kind })), missing === 'quantity'
      ? [{ id: 'screws', kind: 'quantity' }]
      : [{ id: 'mullion', kind: 'price' }]);
    assert.deepEqual(x.navigation, []);
    assert.equal(x.state[0].calculation.status, 'draft');
  }
});

test('existing draft save stays on the calculator and does not complete or navigate', async context => {
  const x = fixture();
  context.mock.method(globalThis, 'fetch', x.fetch);
  await click(x.button('Save calculation draft'));
  assert.equal(x.posts[0].action, 'save');
  assert.deepEqual(x.navigation, []);
  assert.equal(x.state[0].readOnly, false);
});

for (const blocked of [{ readOnly: true }, { canCalculate: false }]) {
  test(`the TBD action inherits access and document locks ${JSON.stringify(blocked)}`, () => {
    const x = fixture(blocked);
    assert.equal(x.completion(), undefined);
    assert.deepEqual(x.posts, []);
  });
}

test('the new action and unfinished-price explanation are translated in English and Arabic', () => {
  for (const locale of ['en', 'ar']) {
    const terms = JSON.parse(readFileSync(new URL(`../messages/${locale}.json`, import.meta.url), 'utf8')).terms;
    assert.equal(typeof terms[actionLabel], 'string');
    assert.equal(typeof terms[explanation], 'string');
    assert(terms[actionLabel].includes('TBD'));
    assert(terms[explanation].includes('TBD'));
    if (locale === 'ar') {
      assert.match(terms[actionLabel], /[\u0600-\u06ff]/);
      assert.match(terms[explanation], /[\u0600-\u06ff]/);
    }
  }
});
