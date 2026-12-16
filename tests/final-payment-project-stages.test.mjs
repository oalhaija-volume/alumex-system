import assert from 'node:assert/strict';
import test from 'node:test';
import { typeScriptModules } from './helpers/load-typescript-module.mjs';
import { projectListFixture, uuid } from './helpers/project-list-fixture.mjs';

const stages = typeScriptModules()('lib/workflow/stages');
const activeOperations = { id: uuid(1), structure_readiness: 'ready', sales_status: 'transferred_to_operations', status: 'Production' };

for (const [workflow_status, stage, label] of [
  ['final_payment_requested', 'final-payment', 'Awaiting final payment'],
  ['final_payment_received', 'delivery', 'Ready for delivery'],
]) test(`${workflow_status} supersedes the old Operations stage without creating a sales follow-up`, () => {
  const project = { ...activeOperations, workflow_status };
  assert.equal(stages.projectStage(project), stage);
  assert.equal(stages.stageDetails(project).label, label);
  assert.equal(stages.needsSalesFollowUp(project), false);
  assert.equal(stages.projectLink(project), `/contract/${project.id}`);
  for (const sales_status of ['cancelled', 'lost', 'closed']) {
    assert.equal(stages.projectStage({ ...project, sales_status }), 'closed');
  }
  assert.equal(stages.projectStage({ ...project, sales_status: 'cancelled', client_cancelled_at: '2026-12-16T00:00:00Z' }), 'client-cancelled');
});

test('older project records retain their Operations and first-payment stages', () => {
  for (const workflow_status of [undefined, null, 'sales_client_created']) {
    assert.equal(stages.projectStage({ ...activeOperations, workflow_status }), 'operations');
    assert.equal(stages.projectStage({ ...activeOperations, status: 'Contract', workflow_status }), 'handoff');
  }
});

function returnedProjects() {
  const fixture = projectListFixture({ count: 2 });
  fixture.tables.projects.forEach((row, index) => Object.assign(row, activeOperations, {
    id: uuid(index + 1), workflow_status: index === 0 ? 'final_payment_requested' : 'final_payment_received',
  }));
  return fixture;
}

for (const view of ['', '?view=dashboard', '?view=projects', `?projectId=${uuid(1)}`]) test(`workspace ${view || 'full'} preserves final-payment stage metadata in its real projection`, async () => {
  const fixture = returnedProjects();
  const response = await fixture.get(view);
  assert.equal(response.status, 200);
  const expected = view.startsWith('?projectId=') ? ['final-payment'] : ['final-payment', 'delivery'];
  assert.deepEqual(response.body.projects.map(stages.projectStage).sort(), expected.sort());
  assert.ok(fixture.reads.filter(read => read.table === 'projects' && read.columns.includes('sales_status'))
    .every(read => read.columns.split(',').includes('workflow_status')));
});

test('employee dashboard preserves final-payment stages using only project status metadata', async () => {
  const fixture = returnedProjects();
  const response = await fixture.load('src/app/api/dashboard/route').GET();
  assert.equal(response.status, 200);
  assert.deepEqual(response.body.projects.map(stages.projectStage).sort(), ['delivery', 'final-payment']);
  assert.deepEqual([...new Set(fixture.reads.map(read => read.table))].sort(), ['profiles', 'projects']);
  assert.ok(fixture.reads.find(read => read.table === 'projects').columns.split(',').includes('workflow_status'));
});
