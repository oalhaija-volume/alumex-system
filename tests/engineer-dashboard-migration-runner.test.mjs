import assert from 'node:assert/strict';
import test from 'node:test';
import { projectEngineerDashboardPlan, expectedEngineerAccountChanges } from '../scripts/apply-project-engineer-dashboard-migration.mjs';
import { skylightEngineerArguments, verifySkylightEngineerLedger } from '../scripts/apply-skylight-engineer-calculations-migration.mjs';

test('dashboard migration planning reads only the reviewed SQL and requires a pinned hash for application', () => {
  const before = JSON.stringify(process.env), plan = projectEngineerDashboardPlan();
  assert.equal(plan.version, '20261207020000');
  assert.equal(plan.name, 'project_engineer_skylight_dashboard');
  assert.match(plan.sha256, /^[a-f0-9]{64}$/);
  assert.equal(JSON.stringify(process.env), before);
  assert.throws(() => skylightEngineerArguments(['--apply']), /reviewed/);
  assert.deepEqual(skylightEngineerArguments([`--sha=${plan.sha256}`, '--apply']), { apply: true, inspect: false, sha: plan.sha256 });
  assert.throws(() => skylightEngineerArguments(['--apply', '--inspect', `--sha=${plan.sha256}`]), /cannot apply/);
});

test('recorded migrations are accepted only for the exact reviewed routing source', () => {
  const plan = projectEngineerDashboardPlan();
  assert.equal(verifySkylightEngineerLedger(undefined, plan), false);
  assert.equal(verifySkylightEngineerLedger({ name: plan.name, statements: [plan.body] }, plan), true);
  assert.throws(() => verifySkylightEngineerLedger({ name: plan.name, statements: [plan.body + '\nselect 1;'] }, plan), /differs/);
});

test('account and branch guards preserve installed permission metadata and change only explicit engineer cases', () => {
  const plan = projectEngineerDashboardPlan();
  const metadata = { prosecdef: true, proconfig: ['search_path=public'], grants: '{postgres=X/postgres,service_role=X/postgres}' };
  const before = [
    { ...metadata, proname: 'update_employee_profile', definition: "prefix 'Project Manager','Branch Manager' suffix" },
    { ...metadata, proname: 'update_employee_profile_with_branch', definition: "prefix p_role not in ('Admin','Sales Director','Company Owner','Finance Manager','CFO','Finance / Accountant','Finance') and p_branch is null suffix" },
    { ...metadata, proname: 'require_project_employee_branch', definition: 'prefix\n    if not public.employee_can_access_project_branch(employee_id,project_branch) then\nsuffix' },
    { ...metadata, proname: 'notify_skylight_quotation_change', definition: 'prefix\n  perform public.sync_pending_skylight_requests(new.project_id);\nsuffix' },
  ];
  const expected = expectedEngineerAccountChanges(before, plan.source);
  assert.match(expected[0].definition, /'Project Manager','Project Engineer','Branch Manager'/);
  assert.match(expected[1].definition, /'Company Owner','Project Engineer','Finance Manager'/);
  assert.match(expected[2].definition, /column_name='project_engineer_id'/);
  assert.match(expected[2].definition, /routing\.scope_key in \('all',project_branch\)/);
  assert.match(expected[2].definition, /quotation_has_pending_skylights/);
  assert.match(expected[3].definition, /apply_skylight_engineer_routing/);
  for (const row of expected) assert.deepEqual({ prosecdef: row.prosecdef, proconfig: row.proconfig, grants: row.grants }, metadata);
  assert.deepEqual(expectedEngineerAccountChanges(expected, plan.source), expected);
  assert.deepEqual(before[0], { ...metadata, proname: 'update_employee_profile', definition: "prefix 'Project Manager','Branch Manager' suffix" });
});
