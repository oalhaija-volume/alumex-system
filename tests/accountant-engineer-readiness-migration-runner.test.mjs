import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { accountantEngineerReadinessPlan, accountantReadinessRewrite, expectedAccountantReadinessChanges } from '../scripts/apply-accountant-engineer-readiness-migration.mjs';
import { skylightEngineerArguments, verifySkylightEngineerLedger } from '../scripts/apply-skylight-engineer-calculations-migration.mjs';

function installedFixture() {
  const migration = readFileSync(new URL('../supabase/migrations/20261205010000_accountant_branch_access.sql', import.meta.url), 'utf8');
  const definition = migration.match(/create function public\.accountant_branch_access_ready\(\)[\s\S]*?\$\$;/)?.[0];
  assert.ok(definition);
  return [{ oid: '12345', proname: 'accountant_branch_access_ready', definition, prosecdef: true, provolatile: 's', proowner: '10',
    proconfig: ['search_path=public'], grants: '{postgres=X/postgres,service_role=X/postgres}' }];
}

test('readiness migration planning is pinned and does not access credentials or change the environment', () => {
  const environment = JSON.stringify(process.env), plan = accountantEngineerReadinessPlan();
  assert.equal(plan.version, '20261207040000');
  assert.equal(plan.name, 'accountant_engineer_readiness');
  assert.match(plan.sha256, /^[a-f0-9]{64}$/);
  assert.equal(JSON.stringify(process.env), environment);
  assert.throws(() => skylightEngineerArguments(['--apply']), /reviewed/);
  assert.deepEqual(skylightEngineerArguments(['--apply', `--sha=${plan.sha256}`]), { apply: true, inspect: false, sha: plan.sha256 });
  assert.equal(verifySkylightEngineerLedger({ name: plan.name, statements: [plan.body] }, plan), true);
  assert.throws(() => verifySkylightEngineerLedger({ name: plan.name, statements: [plan.body + '\nselect 1;'] }, plan), /differs/);
});

test('the installed Accountant marker receives only the Project Engineer compatibility normalization', () => {
  const plan = accountantEngineerReadinessPlan(), before = installedFixture();
  const { previous, replacement } = accountantReadinessRewrite(plan.source);
  const after = expectedAccountantReadinessChanges(before, plan.source);
  assert.equal(after[0].definition, before[0].definition.replace(previous, replacement));
  assert.match(after[0].definition, /'''Company Owner'',''Project Engineer'',''Finance Manager'''/);
  assert.match(after[0].definition, /'''Company Owner'',''Finance Manager'''/);
  assert.doesNotMatch(replacement, /'Accountant'/);
  assert.equal(after[0].definition.split(replacement).length, 2);
});

test('required Accountant branch, deferred trigger and scoped payment checks stay exact', () => {
  const plan = accountantEngineerReadinessPlan(), before = installedFixture(), after = expectedAccountantReadinessChanges(before, plan.source);
  const definition = after[0].definition;
  assert.match(definition, /tgname='profiles_accountant_branch_required'/);
  assert.match(definition, /tgdeferrable and tginitdeferred and tgenabled='O'/);
  assert.match(definition, /Accountants can only confirm contracts for their assigned branch\./);
  assert.match(definition, /p_role not in \(''Admin'',''Sales Director'',''Company Owner'',''Finance Manager'',''CFO'',''Finance \/ Accountant'',''Finance''\) and p_branch is null/);
  assert.equal(definition.includes("p_role not in (''Admin'',''Sales Director'',''Company Owner'',''Finance Manager'',''Accountant'"), false);
  assert.doesNotMatch(plan.body, /update public\.profiles|create.*trigger|alter table|grant |revoke /i);
});

test('function identity, security metadata and privileges are preserved and the rewrite is idempotent', () => {
  const plan = accountantEngineerReadinessPlan(), before = installedFixture(), after = expectedAccountantReadinessChanges(before, plan.source);
  const metadata = row => Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'definition'));
  assert.deepEqual(metadata(after[0]), metadata(before[0]));
  assert.deepEqual(expectedAccountantReadinessChanges(after, plan.source), after);
  assert.deepEqual(installedFixture(), before, 'The original fixture is not changed in place.');
});

test('unrecognized or ambiguous readiness definitions fail instead of changing another routine', () => {
  const plan = accountantEngineerReadinessPlan(), before = installedFixture();
  assert.throws(() => expectedAccountantReadinessChanges([], plan.source), /set differs/);
  assert.throws(() => expectedAccountantReadinessChanges([{ ...before[0], proname: 'other_function' }], plan.source), /set differs/);
  assert.throws(() => expectedAccountantReadinessChanges([{ ...before[0], definition: 'Unexpected function' }], plan.source), /differs/);
  assert.throws(() => expectedAccountantReadinessChanges([{ ...before[0], definition: before[0].definition.repeat(2) }], plan.source), /differs/);
  assert.throws(() => accountantReadinessRewrite(plan.source.replace('previous text :=', 'different text :=')), /missing/);
});
