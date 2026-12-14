import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  ownKarkhMigrationArguments, ownKarkhMigrationDefinitions, ownKarkhMigrationPlan,
  ownKarkhPatchedSource, ownKarkhLedgerState, verifyOwnKarkhFunctions, verifyOwnKarkhEmployee,
} from '../scripts/apply-indoor-own-karkh-projects-migration.mjs';
const hash = (kind, value) => createHash(kind).update(value).digest('hex');
const employeeId = '11111111-2222-4333-8444-555555555555';
const employeeArg = `--employee-id=${employeeId}`;
const plan = ownKarkhMigrationPlan();
const employee = { full_name: 'Duaa Ali', username: 'duaa', role: 'Indoor Sales', branch: 'Rasafa', is_active: true, status: 'Active' };

test('rollback rehearsal is default and apply requires a separately supplied reviewed identifier and hash', () => {
  assert.deepEqual(ownKarkhMigrationArguments([employeeArg]), { apply: false, inspect: false, employeeId });
  assert.equal(ownKarkhMigrationArguments([employeeArg, '--inspect']).inspect, true);
  assert.equal(ownKarkhMigrationArguments([employeeArg, '--apply', `--sha=${plan.sha256}`]).apply, true);
});
test('ambiguous, unknown and incomplete invocation is rejected before connecting', () => {
  for (const args of [[], ['--apply'], [employeeArg, '--apply'], [employeeArg, employeeArg],
    [employeeArg, '--inspect', '--apply', `--sha=${plan.sha256}`], [employeeArg, '--force'],
    ['--employee-id=not-a-uuid'], [employeeArg, '--sha=not-a-hash'], [employeeArg, '--inspect', '--inspect']]) {
    assert.throws(() => ownKarkhMigrationArguments(args));
  }
});
test('migration is schema-only with exact five access patches and three service helpers', () => {
  assert.equal(plan.patches.length, 5); assert.equal(plan.definitions.length, 3);
  assert.equal(plan.sha256, hash('sha256', plan.source));
  assert(!/^begin;|^commit;/m.test(plan.body));
  assert.match(plan.source, /add column if not exists indoor_own_karkh_projects boolean not null default false/);
  assert(!/update public\.profiles|insert into public\.(?:projects|profiles|audit_events)/i.test(plan.source));
  assert(!/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/.test(plan.source));
  assert(!plan.patches.some(patch => patch.signature === 'public.employee_can_access_project_branch(uuid,text)'));
});
test('own-Karkh helper checks creator, active Indoor role, Rasafa and an explicit grant', () => {
  const helper = plan.definitions.find(row => row.signature.includes('employee_can_access_own_karkh_project'));
  for (const marker of ["project_branch='Karkh'", 'project_creator=actor_user_id', "employee.role::text='Indoor Sales'",
    "employee.branch='Rasafa'", 'employee.is_active', "employee.status='Active'", 'employee.indoor_own_karkh_projects']) {
    assert(helper.body.includes(marker));
  }
  const guard = plan.definitions.find(row => row.signature.includes('protect_indoor_own_karkh_projects'));
  assert.match(guard.body, /tg_op='INSERT'/); assert.match(guard.body, /tg_op='UPDATE'/);
  assert.match(guard.body, /auth\.role\(\) is distinct from 'service_role'/);
  for (const definition of plan.definitions) {
    assert(plan.source.includes(`revoke all on function ${definition.signature} from public,anon,authenticated;`));
  }
});
test('literal patches preserve dollar text and are idempotent', () => {
  const source = 'before $1 $$ value';
  const next = 'after $1 $$ value';
  const patch = { previousMd5: hash('md5', source), nextMd5: hash('md5', next), changes: [{ before: 'before', after: 'after' }] };
  assert.equal(ownKarkhPatchedSource(source, patch), next);
  assert.equal(ownKarkhPatchedSource(next, patch), next);
  assert.throws(() => ownKarkhPatchedSource('unreviewed', patch));
  assert.throws(() => ownKarkhPatchedSource(source, { ...patch, changes: [{ before: '$', after: 'x' }] }));
});
test('definition and baseline pins reject altered helpers or malformed inventories', () => {
  assert.throws(() => ownKarkhMigrationDefinitions(plan.source.replace("project_branch='Karkh'", "project_branch='Rasafa'")));
  assert.throws(() => ownKarkhMigrationDefinitions(plan.source.replace('-- own-karkh-patch:', '-- ignored-patch:')));
});
test('migration ledger is accepted only for the exact reviewed SQL body', () => {
  assert.equal(ownKarkhLedgerState(undefined, plan), false);
  assert(ownKarkhLedgerState({ name: plan.name, statements: [plan.body] }, plan));
  assert.throws(() => ownKarkhLedgerState({ name: plan.name, statements: [plan.body + '\n'] }, plan));
});
test('function verification protects installed metadata and helper execute grants', () => {
  const source = 'original', next = 'changed';
  const patch = { signature: 'existing()', previousMd5: hash('md5', source), nextMd5: hash('md5', next), changes: [{ before: source, after: next }] };
  const before = [{ signature: patch.signature, prosrc: source, metadata_md5: 'same' }];
  const definition = { signature: 'helper()', body: 'helper', bodyMd5: hash('md5', 'helper') };
  const saved = { signature: definition.signature, prosrc: definition.body, body_md5: definition.bodyMd5, service: true,
    anonymous: false, authenticated: false, proconfig: ['search_path=public'] };
  const after = [{ signature: patch.signature, prosrc: next, body_md5: patch.nextMd5, metadata_md5: 'same' },
    ...Array.from({ length: 7 }, (_, index) => ({ ...saved, signature: index === 0 ? 'helper()' : `unused${index}()` }))];
  verifyOwnKarkhFunctions(before, after, { patches: [patch], definitions: [definition] });
  assert.throws(() => verifyOwnKarkhFunctions(before, [{ ...after[0], metadata_md5: 'different' }, ...after.slice(1)], { patches: [patch], definitions: [definition] }));
  assert.throws(() => verifyOwnKarkhFunctions(before, [after[0], { ...after[1], authenticated: true }, ...after.slice(2)], { patches: [patch], definitions: [definition] }));
});
test('employee grant is bound to the reviewed active Indoor Rasafa identity', () => {
  verifyOwnKarkhEmployee(employee);
  for (const delta of [{ full_name: 'Other employee' }, { username: 'other' }, { branch: 'Karkh' }, { role: 'Admin' }, { is_active: false }, { status: 'Inactive' }]) {
    assert.throws(() => verifyOwnKarkhEmployee({ ...employee, ...delta }));
  }
});
test('fixtures cover native creation, all Rasafa, own-only Karkh, spoofing and self-grant boundaries', () => {
  assert(!/^begin;|^rollback;/m.test(plan.fixtureBody));
  for (const marker of ['register_sales_project', 'sync_field_change', 'set local role authenticated',
    'Original creator was mutable', 'Authenticated insert spoofed another creator', 'Employee self-granted',
    'Employee inserted a protected', 'Linked client RLS', 'Notification RLS', 'deliver_due_follow_up_notifications',
    'Native RPC accepted an actor different', 'All Rasafa visibility was restricted']) assert(plan.fixtureBody.includes(marker), marker);
});
test('runner preserves business history and grants with truthful maintenance attribution', () => {
  const runner = readFileSync(new URL('../scripts/apply-indoor-own-karkh-projects-migration.mjs', import.meta.url), 'utf8');
  for (const marker of ["sql.begin('isolation level repeatable read'", 'throw fixtureRollback', 'if (!options.apply) throw rollback',
    'protectedState(tx, plan, options.employeeId', 'actor.uid === null && actor.audit === null', "'System maintenance'",
    "'indoor_own_karkh_projects_granted'", 'envFile.equals', 'metadata_md5', 'profile.indoor_own_karkh_projects']) {
    assert(runner.includes(marker), marker);
  }
  assert(!/process\.env\.[A-Za-z_]+\s*=/.test(runner));
});
