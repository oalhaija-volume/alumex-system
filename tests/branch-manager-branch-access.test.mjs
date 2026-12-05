import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture, project, projectId, otherId, reportId, actorId } from './project-overview-fixture.mjs';

for (const branch of ['Rasafa', 'Karkh']) {
 test(`${branch} Branch Manager dashboard returns only that branch's projects and names`, async () => {
  const own = project({ branch });
  const foreign = ['Rasafa', 'Karkh', 'Governorates', 'Najaf', null].filter(value => value !== branch)
   .map((value, index) => project({ id: `foreign-${index}`, branch: value, created_by: `foreign-creator-${index}` }));
  const x = fixture({ branch, tables: { projects: [own, ...foreign] } });
  const response = await x.load('src/app/api/dashboard/route').GET();
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).projects.map(row => row.id), [projectId]);
  assert.deepEqual(x.reads.find(read => read.table === 'projects').rows.map(row => row.id), [projectId]);
  assert.deepEqual(x.reads.find(read => read.table === 'profiles').rows.map(row => row.id), ['creator']);
 });

 test(`${branch} Branch Manager can open its own project progress`, async () => {
  const x = fixture({ branch, row: project({ branch }) });
  const response = await x.get('?section=overview');
  assert.equal(response.status, 200);
  assert.equal((await response.json()).project.branch, branch);
 });

 for (const foreign of ['Rasafa', 'Karkh', 'Governorates', 'Najaf', null].filter(value => value !== branch)) {
  for (const query of ['?section=overview', '?section=measurements', '?section=follow-ups', `?opening=${otherId}`, `?report=${reportId}`, '?download=signed']) {
   test(`${branch} Branch Manager cannot open ${foreign ?? 'unassigned'} project ${query}`, async () => {
    const x = fixture({ branch, row: project({ branch: foreign, governorate_office: 'Karkh', created_by: actorId, measurement_branch: branch }) });
    const before = structuredClone(x.tables);
    const response = await x.get(query);
    assert.equal(response.status, 404);
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
    assert.deepEqual(await response.json(), { error: 'Project not found.' });
    assert.deepEqual(x.reads.map(read => read.table), ['projects']);
    assert.deepEqual(x.downloads, []);
    assert.deepEqual(x.tables, before);
   });
  }
 }
}

for (const branch of [null, '', 'Governorates', 'Other']) test(`Branch Manager with invalid branch ${JSON.stringify(branch)} sees no projects`, async () => {
 const x = fixture({ branch, row: project({ branch: 'Karkh' }) });
 const dashboard = await x.load('src/app/api/dashboard/route').GET();
 assert.equal(dashboard.status, 200);
 assert.deepEqual((await dashboard.json()).projects, []);
 assert.equal((await x.get('?section=overview')).status, 404);
 assert.deepEqual(x.downloads, []);
});

test('Karkh sales staff retain their existing Governorates access', () => {
 const x = fixture();
 const access = x.load('src/lib/auth/projectBranchAccess');
 for (const role of ['Indoor Sales', 'Sales Manager']) {
  assert.equal(access.canAccessProjectRow({ role, branch: 'Karkh' }, project({ branch: 'Governorates', governorate_office: 'Karkh' })), true);
 }
 for (const role of ['Admin', 'Sales Director', 'Company Owner']) {
  assert.equal(access.canAccessProjectRow({ role, branch: null }, project({ branch: 'Rasafa' })), true);
 }
});
