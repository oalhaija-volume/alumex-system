import assert from 'node:assert/strict';
import test from 'node:test';
import {
  engineerAuthAttributes, engineerProvisionArguments, existingEngineerMatches,
  validateEngineerIdentity, validateEngineerPassword,
} from '../scripts/provision-project-engineer.mjs';

const identity = () => ({ fullName: 'Fixture Engineer', username: 'fixture.engineer', role: 'Project Engineer', branch: null, requestScope: 'all' });

test('engineer provisioning requires an explicit identity plan and reviewed apply authorization', () => {
  assert.throws(() => engineerProvisionArguments([]), /identity manifest/);
  assert.throws(() => engineerProvisionArguments(['--apply', '--manifest=artifacts/fixture.json']), /reviewed identity hash/);
  assert.throws(() => engineerProvisionArguments(['--manifest=artifacts/fixture.json', '--password=not-a-real-secret']), /stdin/);
  assert.throws(() => engineerProvisionArguments(['--manifest=artifacts/fixture.json', '--actor=not-an-id']), /administrator identity/);
  const options = engineerProvisionArguments(['--apply', '--manifest=artifacts/fixture.json', `--sha=${'a'.repeat(64)}`, '--actor=11111111-1111-4111-8111-111111111111']);
  assert.equal(options.apply, true);
  assert.equal(options.manifest, 'artifacts/fixture.json');
});

test('one central engineer is an explicit assignment scope, never an expanded application role', () => {
  assert.deepEqual(validateEngineerIdentity({ ...identity(), fullName: ' Fixture Engineer ', username: ' Fixture.Engineer ' }), {
    ...identity(), email: 'fixture.engineer@auth.alumex.local',
  });
  for (const role of ['Admin', 'Company Owner', 'Indoor Sales', undefined]) assert.throws(() => validateEngineerIdentity({ ...identity(), role }), /only Project Engineer/);
  for (const value of [{ ...identity(), requestScope: undefined }, { ...identity(), requestScope: 'branch' }, { ...identity(), branch: 'Governorates' }]) assert.throws(() => validateEngineerIdentity(value));
  assert.equal(validateEngineerIdentity({ ...identity(), requestScope: 'branch', branch: 'Najaf' }).branch, 'Najaf');
});

test('identity manifests cannot contain credentials and usernames cannot alter a query', () => {
  assert.throws(() => validateEngineerIdentity({ ...identity(), password: 'fixture-only-password' }), /Never store a password/);
  assert.throws(() => validateEngineerIdentity({ ...identity(), username: 'engineer,role.eq.Admin' }), /valid 3–64/);
  assert.throws(() => validateEngineerIdentity({ ...identity(), fullName: '' }), /exact full name/);
  assert.throws(() => validateEngineerIdentity({ ...identity(), fullName: 'x'.repeat(151) }), /exact full name/);
});

test('retries reuse only the exact active engineer and never convert an existing employee account', () => {
  const normalized = validateEngineerIdentity(identity());
  const profile = { id: 'employee', email: normalized.email, username: normalized.username, full_name: normalized.fullName, role: normalized.role, branch: null, status: 'Active', is_active: true };
  assert.equal(existingEngineerMatches(profile, normalized), true);
  for (const patch of [{ role: 'Indoor Sales' }, { full_name: 'Another Employee' }, { username: 'another.employee' }, { email: 'another@auth.alumex.local' }, { branch: 'Karkh' }, { status: 'Inactive' }, { is_active: false }]) {
    assert.equal(existingEngineerMatches({ ...profile, ...patch }, normalized), false);
  }
});

test('password validation preserves an explicit supplied value and rejects unsupported lengths', () => {
  assert.equal(validateEngineerPassword('Fixture-only-password'), 'Fixture-only-password');
  for (const value of [undefined, null, '', 'short', 'x'.repeat(129)]) assert.throws(() => validateEngineerPassword(value), /8–128/);
});

test('Employees password setup omits every usable password and sends no invitation', () => {
  const options = engineerProvisionArguments(['--manifest=artifacts/fixture.json', '--without-password']);
  assert.equal(options.withoutPassword, true);
  assert.throws(() => engineerProvisionArguments(['--manifest=artifacts/fixture.json', '--without-password', '--without-password']), /Duplicate/);
  const attributes = engineerAuthAttributes(validateEngineerIdentity(identity()), options, 'must-not-be-used');
  assert.equal(Object.hasOwn(attributes, 'password'), false);
  assert.equal(Object.hasOwn(attributes, 'invite'), false);
  assert.equal(attributes.email_confirm, true);
  assert.equal(attributes.user_metadata.role, 'Project Engineer');
  assert.equal(engineerAuthAttributes(validateEngineerIdentity(identity()), {}, 'Fixture-only-password').password, 'Fixture-only-password');
});
