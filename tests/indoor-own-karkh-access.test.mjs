import assert from 'node:assert/strict';
import test from 'node:test';
import { typeScriptModules } from './helpers/load-typescript-module.mjs';

const load = typeScriptModules();
const {
  canAccessProjectBranch, canAccessProjectRow, canCreateOwnKarkhProjects,
  canOwnProjectFollowUp, projectBranchesForActor,
} = load('lib/auth/projectBranchAccess');
const { normalizeOutdoorProjectBranch, outdoorProjectBranches } = load('lib/intake/outdoorRotation');
const employeeId = '11111111-1111-4111-8111-111111111111';
const otherId = '22222222-2222-4222-8222-222222222222';
const employee = { id: employeeId, role: 'Indoor Sales', branch: 'Rasafa', indoorOwnKarkhProjects: true };
const project = (branch, createdBy = otherId, extra = {}) => ({ branch, created_by: createdBy, ...extra });

test('the permission permits Karkh registration while retaining the Rasafa branch', () => {
  assert.equal(canCreateOwnKarkhProjects(employee), true);
  assert.deepEqual(projectBranchesForActor(employee), ['Rasafa', 'Karkh']);
  assert.deepEqual(outdoorProjectBranches(employee), ['Rasafa', 'Karkh']);
  for (const branch of ['Rasafa', 'Karkh']) {
    assert.equal(normalizeOutdoorProjectBranch(employee, branch), branch);
  }
  for (const branch of ['Najaf', 'Governorates']) {
    assert.equal(canAccessProjectBranch(employee, branch), false);
    assert.throws(() => normalizeOutdoorProjectBranch(employee, branch), /from your branch/);
  }
});

test('all Rasafa projects remain visible, independent of creator or assignment', () => {
  for (const createdBy of [employeeId, otherId, null, undefined]) {
    assert.equal(canAccessProjectRow(employee, project('Rasafa', createdBy)), true);
  }
  assert.equal(canAccessProjectRow(employee, project('Rasafa', otherId, { assigned_outdoor_sales_id: otherId })), true);
});

test('Karkh visibility requires the immutable creator rather than assignment or follow-up ownership', () => {
  assert.equal(canAccessProjectRow(employee, project('Karkh', employeeId)), true);
  for (const createdBy of [otherId, null, undefined]) {
    assert.equal(canAccessProjectRow(employee, project('Karkh', createdBy, {
      assigned_outdoor_sales_id: employeeId, follow_up_owner_id: employeeId,
      owner_id: employeeId, sales_engineer_id: employeeId,
    })), false);
  }
  assert.equal(canAccessProjectRow(employee, project('Karkh', employeeId, { archived_at: '2026-12-14T09:00:00Z' })), false);
});

test('query and registration branch capability never substitutes for Karkh row authorization', () => {
  assert.equal(canAccessProjectBranch(employee, 'Karkh'), true);
  assert.equal(canAccessProjectRow(employee, { branch: 'Karkh' }), false);
  assert.equal(canAccessProjectRow(employee, null), false);
  assert.equal(canAccessProjectRow(employee, project('Governorates', employeeId, { governorate: 'النجف', governorate_office: 'Karkh' })), false);
  assert.equal(canAccessProjectRow(employee, project('Najaf', employeeId)), false);
  assert.equal(canAccessProjectRow(employee, project(null, employeeId)), false);
});

test('a missing or non-boolean capability never changes an ordinary Rasafa employee', () => {
  for (const flag of [undefined, null, false, 'true', 1]) {
    const actor = { ...employee, indoorOwnKarkhProjects: flag };
    assert.equal(canCreateOwnKarkhProjects(actor), false);
    assert.deepEqual(projectBranchesForActor(actor), ['Rasafa']);
    assert.equal(canAccessProjectRow(actor, project('Karkh', employeeId)), false);
    assert.equal(canAccessProjectRow(actor, project('Rasafa')), true);
  }
  for (const id of [undefined, null, '']) {
    const actor = { ...employee, id };
    assert.equal(canCreateOwnKarkhProjects(actor), false);
    assert.equal(canAccessProjectRow(actor, project('Karkh', employeeId)), false);
  }
});

test('a stale capability cannot grant access to a different job or home branch', () => {
  for (const role of ['Sales Manager', 'Branch Manager', 'Project Engineer']) {
    const actor = { ...employee, role };
    assert.equal(canCreateOwnKarkhProjects(actor), false);
    assert.equal(canAccessProjectRow(actor, project('Karkh', employeeId)), false);
  }
  for (const branch of ['Najaf', null, undefined]) {
    const actor = { ...employee, branch };
    assert.equal(canCreateOwnKarkhProjects(actor), false);
    assert.equal(canAccessProjectRow(actor, project('Karkh', employeeId)), false);
  }
});

test('follow-up ownership accepts every Rasafa project and only personally created Karkh projects', () => {
  assert.equal(canOwnProjectFollowUp(employee, 'Rasafa', otherId), true);
  assert.equal(canOwnProjectFollowUp(employee, 'Karkh', employeeId), true);
  for (const createdBy of [otherId, null, undefined]) {
    assert.equal(canOwnProjectFollowUp(employee, 'Karkh', createdBy), false);
  }
  assert.equal(canOwnProjectFollowUp({ ...employee, indoorOwnKarkhProjects: false }, 'Karkh', employeeId), false);
  assert.equal(canOwnProjectFollowUp({ ...employee, role: 'Sales Manager' }, 'Karkh', employeeId), false);
  assert.equal(canOwnProjectFollowUp(employee, 'Governorates', employeeId), false);
});

test('normal Karkh, Rasafa and Najaf staff and leadership retain their existing scopes', () => {
  const karkh = { id: otherId, role: 'Indoor Sales', branch: 'Karkh' };
  assert.deepEqual(projectBranchesForActor(karkh), ['Karkh', 'Governorates']);
  assert.equal(canAccessProjectRow(karkh, project('Karkh', employeeId)), true);
  assert.equal(canOwnProjectFollowUp(karkh, 'Karkh', employeeId), true);
  assert.equal(canOwnProjectFollowUp(karkh, 'Governorates', employeeId), true);
  const najaf = { id: otherId, role: 'Indoor Sales', branch: 'Najaf' };
  assert.deepEqual(projectBranchesForActor(najaf), ['Najaf']);
  assert.equal(canAccessProjectRow(najaf, project('Najaf', employeeId)), true);
  assert.equal(canAccessProjectRow(najaf, project('Karkh', employeeId)), false);
  for (const role of ['Admin', 'Company Owner', 'Sales Director']) {
    const actor = { ...employee, role };
    assert.equal(projectBranchesForActor(actor), null);
    assert.equal(canAccessProjectRow(actor, project('Karkh', otherId)), true);
  }
});
