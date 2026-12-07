import assert from 'node:assert/strict';
import test from 'node:test';
import {
  skylightEngineerArguments, skylightEngineerPlan, verifySkylightEngineerLedger,
  verifySkylightEngineerProtectedState,
} from '../scripts/apply-skylight-engineer-calculations-migration.mjs';

test('skylight migration planning never reads secrets or changes the environment', () => {
  const environment = JSON.stringify(process.env), plan = skylightEngineerPlan();
  assert.equal(plan.version, '20261207010000');
  assert.equal(plan.name, 'skylight_engineer_calculations');
  assert.match(plan.sha256, /^[a-f0-9]{64}$/);
  assert.deepEqual(plan, skylightEngineerPlan());
  assert.doesNotMatch(plan.body, /^\s*(begin|commit|rollback)\s*;/im);
  assert.equal(JSON.stringify(process.env), environment);
});

test('permanent application requires exact reviewed source and rejects ambiguous options', () => {
  const sha = skylightEngineerPlan().sha256;
  assert.deepEqual(skylightEngineerArguments([]), { apply: false, inspect: false });
  assert.deepEqual(skylightEngineerArguments(['--inspect']), { apply: false, inspect: true });
  assert.deepEqual(skylightEngineerArguments(['--apply', `--sha=${sha}`]), { apply: true, inspect: false, sha });
  for (const args of [['--apply'], ['--inspect', '--apply', `--sha=${sha}`], ['--apply', '--apply'], ['--inspect', '--inspect'], ['--sha=bad'], ['--force'], [`--sha=${sha}`, `--sha=${sha}`]]) assert.throws(() => skylightEngineerArguments(args));
});

test('an already applied first-application migration is accepted only for its exact ledger source', () => {
  const plan = skylightEngineerPlan();
  assert.equal(verifySkylightEngineerLedger(undefined, plan), false);
  assert.equal(verifySkylightEngineerLedger({ name: plan.name, statements: [plan.body] }, plan), true);
  for (const entry of [{ name: 'other', statements: [plan.body] }, { name: plan.name, statements: [] }, { name: plan.name, statements: [plan.body, plan.body] }, { name: plan.name, statements: [plan.body + '\n-- changed'] }]) assert.throws(() => verifySkylightEngineerLedger(entry, plan));
});

test('backfill may add only skylight requests while all existing business and notification rows remain exact', () => {
  const anchor = "when 'opening' then select project_id into target from public.openings where id=parent;";
  const mapping = "when 'skylight_calculation' then select project_id into target from public.skylight_calculations where id=parent;";
  const before = { records: [{ name: 'sales_workflows', digest: 'saved' }], functions: ['same'], schema: ['same'], ledger: ['same'], notifications: [{ id: 'old', digest: 'saved', event_type: 'information', entity_type: 'project' }], audit: [{ id: 'old-audit', digest: 'saved' }], activity: { definition: anchor, grants: 'unchanged', prosecdef: true } };
  const after = structuredClone(before);
  after.activity.definition = anchor + '\n      ' + mapping;
  after.notifications.push({ id: 'new', digest: 'new', event_type: 'skylight_calculation_requested', entity_type: 'skylight_calculation' });
  assert.equal(verifySkylightEngineerProtectedState(before, after).newSkylightNotifications, 1);
  for (const key of ['records', 'functions', 'schema', 'ledger']) {
    const changed = structuredClone(after); changed[key].push('unexpected');
    assert.throws(() => verifySkylightEngineerProtectedState(before, changed));
  }
  const lost = structuredClone(after); lost.notifications.shift();
  assert.throws(() => verifySkylightEngineerProtectedState(before, lost));
  const rewritten = structuredClone(after); rewritten.notifications[0].digest = 'changed';
  assert.throws(() => verifySkylightEngineerProtectedState(before, rewritten));
  const unrelated = structuredClone(after); unrelated.notifications[1].event_type = 'other_event';
  assert.throws(() => verifySkylightEngineerProtectedState(before, unrelated));
  const permissions = structuredClone(after); permissions.activity.grants = 'expanded';
  assert.throws(() => verifySkylightEngineerProtectedState(before, permissions));
});
