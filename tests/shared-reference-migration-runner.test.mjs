import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { transactionBody } from '../scripts/apply-project-archive-migration.mjs';
import {
  sharedReferenceMigrationArguments, sharedReferenceMigrationDefinitions, sharedReferenceMigrationPlan,
  sharedReferencePatchedSource, sharedReferenceLedgerState, verifySharedReferenceFunctions,
} from '../scripts/apply-shared-project-document-references-migration.mjs';

const hash = (algorithm, value) => createHash(algorithm).update(value).digest('hex');
const migrationPath = 'supabase/migrations/20261214030000_shared_project_document_references.sql';
const source = readFileSync(new URL(`../${migrationPath}`, import.meta.url), 'utf8');
const inventory = sharedReferenceMigrationDefinitions(source);
const plan = { ...inventory, name: 'shared_project_document_references', body: transactionBody(source), sha256: hash('sha256', source) };
const reviewedHash = `--sha=${plan.sha256}`;
const evidencePath = 'artifacts/shared-reference-release-20261214/live-verification.json';
const evidenceArg = `--deployment-evidence=${evidencePath}`;

test('read-only modes and rollback rehearsal are default; inactive install and activation are distinct operations', () => {
  assert.deepEqual(sharedReferenceMigrationArguments([]), { apply: false, activate: false, inspect: false });
  assert.deepEqual(sharedReferenceMigrationArguments(['--inspect']), { apply: false, activate: false, inspect: true });
  assert.deepEqual(sharedReferenceMigrationArguments(['--apply', reviewedHash]), { apply: true, activate: false, inspect: false, sha: plan.sha256 });
  assert.deepEqual(sharedReferenceMigrationArguments(['--activate', reviewedHash, evidenceArg]), {
    apply: false, activate: true, inspect: false, sha: plan.sha256, deploymentEvidence: evidencePath,
  });
});

test('every write needs the reviewed checksum; activation additionally needs deployment evidence', () => {
  for (const args of [
    ['--apply'], ['--activate'], ['--activate', reviewedHash], ['--activate', evidenceArg],
    ['--apply', reviewedHash, evidenceArg], ['--inspect', evidenceArg], [evidenceArg],
    ['--apply', '--activate', reviewedHash, evidenceArg], ['--apply', '--inspect', reviewedHash],
    ['--activate', '--inspect', reviewedHash, evidenceArg],
  ]) assert.throws(() => sharedReferenceMigrationArguments(args), JSON.stringify(args));
});

test('duplicate, malformed and unknown flags fail before any database connection', () => {
  for (const args of [
    ['--apply', '--apply', reviewedHash], ['--inspect', '--inspect'], ['--activate', '--activate', reviewedHash, evidenceArg],
    [reviewedHash, reviewedHash], ['--activate', reviewedHash, evidenceArg, evidenceArg],
    ['--force'], ['--sha=invalid'], ['--sha=' + 'A'.repeat(64)],
    ['--activate', reviewedHash, '--deployment-evidence=src/report.json'],
    ['--activate', reviewedHash, '--deployment-evidence=artifacts/../report.json'],
    ['--activate', reviewedHash, '--deployment-evidence=artifacts/report.txt'],
  ]) assert.throws(() => sharedReferenceMigrationArguments(args), JSON.stringify(args));
});

test('the SQL inventory binds exactly eight private helpers and fourteen existing routine patches', () => {
  assert.equal(inventory.definitions.length, 8);
  assert.equal(inventory.patches.length, 14);
  assert.equal(new Set([...inventory.definitions, ...inventory.patches].map(row => row.signature)).size, 22);
  assert.deepEqual(inventory.patches.map(row => row.signature).sort(), [
    'public.assign_indoor_project_branch()',
    'public.advance_sales_flow(uuid,text,integer,jsonb,uuid)',
    'public.update_agreement_contract(uuid,integer,jsonb,jsonb,text,uuid)',
    'public.create_contract_document_revision(uuid,integer,uuid)',
    'public.create_contract_scope_addition(uuid,integer,uuid,jsonb,uuid)',
    'public.create_skylight_removal_revision(uuid,integer,uuid,uuid[],jsonb,uuid)',
    'public.rename_project_client(uuid,uuid,text,text)',
    'public.save_skylight_calculation(uuid,uuid,integer,integer,jsonb,uuid)',
    'public.complete_skylight_calculation(uuid,uuid,integer,integer,jsonb,uuid,numeric,text)',
    'public.sync_field_change(uuid,uuid,uuid,text,jsonb,timestamp with time zone,timestamp with time zone)',
    'public.register_sales_project(uuid,jsonb)',
    'public.contract_scope_addition_valid(jsonb,jsonb)',
    'public.skylight_removal_contract_valid(jsonb,jsonb)',
    'public.contract_document_content_valid(jsonb,jsonb,text)',
  ].sort());
  for (const definition of inventory.definitions) {
    assert.equal(hash('md5', definition.body), definition.bodyMd5);
    assert(source.includes(`revoke all on function ${definition.signature} from public,anon,authenticated;`));
    assert(source.includes(`grant execute on function ${definition.signature} to service_role;`));
  }
});

test('altered helper bodies, baseline pins, patch shapes or inventories are rejected', () => {
  const helper = inventory.definitions[0], patch = inventory.patches[0];
  for (const altered of [
    source.replace(helper.body, helper.body + '\n-- altered'),
    source.replace(`('${patch.signature}','${patch.previousMd5}','${patch.nextMd5}')`, '(null,null,null)'),
    source.replace('-- shared-reference-definition:', '-- ignored-definition:'),
    source.replace('-- shared-reference-patch:', '-- ignored-patch:'),
    source.replace('"before":', '"unsupported":'),
  ]) assert.throws(() => sharedReferenceMigrationDefinitions(altered));
});

test('literal source splices preserve dollar expressions and every unrelated byte', () => {
  const original = 'BEGIN\nleft $$ $1\nmiddle\nright\nEND';
  const expected = 'BEGIN\nchanged $& $$ $1\ncenter $2\nright\nEND';
  const patch = { previousMd5: hash('md5', original), nextMd5: hash('md5', expected),
    changes: [{ before: 'left $$ $1', after: 'changed $& $$ $1' }, { before: 'middle', after: 'center $2' }] };
  assert.equal(sharedReferencePatchedSource(original, patch), expected);
  assert.equal(sharedReferencePatchedSource(expected, patch), expected, 'The installed next body must remain idempotent.');
});

test('missing, changed or ambiguous installed sources cannot be patched', () => {
  const original = 'same same', expected = 'changed same';
  const patch = { previousMd5: hash('md5', original), nextMd5: hash('md5', expected), changes: [{ before: 'same', after: 'changed' }] };
  assert.throws(() => sharedReferencePatchedSource(undefined, patch));
  assert.throws(() => sharedReferencePatchedSource('unreviewed source', patch));
  assert.throws(() => sharedReferencePatchedSource(original, patch));
  assert.throws(() => sharedReferencePatchedSource(original, { ...patch, changes: [{ before: original, after: 'wrong final body' }] }));
});

test('an existing ledger entry must contain only the exact reviewed migration body', () => {
  assert.equal(sharedReferenceLedgerState(undefined, plan), false);
  assert.equal(sharedReferenceLedgerState({ name: plan.name, statements: [plan.body] }, plan), true);
  for (const ledger of [
    { name: 'another_migration', statements: [plan.body] },
    { name: plan.name, statements: [plan.body + '\n'] },
    { name: plan.name, statements: [plan.body, plan.body] },
    { name: plan.name, statements: [] },
  ]) assert.throws(() => sharedReferenceLedgerState(ledger, plan));
});

test('function read-back protects existing ownership/grants and service-only helper access', () => {
  const original = 'original body', next = 'patched body';
  const patch = { signature: 'existing()', previousMd5: hash('md5', original), nextMd5: hash('md5', next), changes: [{ before: original, after: next }] };
  const helper = { signature: 'private_helper()', body: 'private body', bodyMd5: hash('md5', 'private body') };
  const before = [{ signature: patch.signature, prosrc: original, metadata_md5: 'owner-and-grants' }];
  const after = [{ signature: patch.signature, prosrc: next, body_md5: patch.nextMd5, metadata_md5: 'owner-and-grants' },
    { signature: helper.signature, prosrc: helper.body, body_md5: helper.bodyMd5,
      service: true, anonymous: false, authenticated: false, proconfig: ['search_path=public'] }];
  const fixturePlan = { patches: [patch], definitions: [helper] };
  verifySharedReferenceFunctions(before, after, fixturePlan);
  for (const mutation of [
    [{ ...after[0], metadata_md5: 'changed owner' }, after[1]],
    [{ ...after[0], prosrc: 'unreviewed body' }, after[1]],
    [after[0], { ...after[1], anonymous: true }], [after[0], { ...after[1], authenticated: true }],
    [after[0], { ...after[1], service: false }], [after[0], { ...after[1], proconfig: ['search_path=public,unsafe'] }],
    [after[0], { ...after[1], prosrc: 'unreviewed helper' }],
    [...after, { ...after[1], signature: 'unrequested_helper()' }], [after[1]],
  ]) assert.throws(() => verifySharedReferenceFunctions(before, mutation, fixturePlan));
});

test('schema installation initializes a disabled 4051 counter and never rewrites historical project numbers', () => {
  assert.match(source, /values\('shared-v1',4051,false\) on conflict\(reference_scheme\) do nothing/);
  assert.match(source, /current_copy integer not null default 0/);
  assert.match(source, /enabled boolean not null default false/);
  assert.doesNotMatch(source, /update\s+public\.projects\s+set\s+project_number\s*=/i);
  assert(!/^begin;|^commit;/m.test(plan.body));
});

test('plan loads the exact SQL and rollback-only synthetic fixture without changing transaction boundaries', () => {
  const loaded = sharedReferenceMigrationPlan();
  assert.equal(loaded.path, migrationPath);
  assert.equal(loaded.source, source);
  assert.equal(loaded.sha256, plan.sha256);
  assert.equal(loaded.fixturePath, 'tests/database/shared-project-document-references.sql');
  assert.equal(loaded.fixtureSha256, hash('sha256', readFileSync(new URL(`../${loaded.fixturePath}`, import.meta.url))));
  assert(!/^begin;|^rollback;|^commit;/m.test(loaded.fixtureBody));
  assert.match(loaded.fixtureBody, /synthetic|fixture/i);
});

test('runner preservation excludes new objects by owner and separately hashes allocation metadata for activation', () => {
  const runner = readFileSync(new URL('../scripts/apply-shared-project-document-references-migration.mjs', import.meta.url), 'utf8');
  for (const marker of [
    "c.conrelid='public.projects'::regclass and c.conname='projects_reference_scheme_valid'",
    "c.conrelid='public.skylight_calculations'::regclass and c.conname='skylight_calculations_reference_copy_valid'",
    "c.relname='projects' and t.tgname='projects_guard_shared_reference'",
    'owner_table.oid=fk.conrelid', "owner_table.relname='shared_project_references'", 'i.indexrelid',
    'async function referenceState(tx)', 'referencesBefore = await referenceState(tx)',
    "same(await referenceState(tx), referencesBefore, 'Activation changed an allocation",
    "row.definition.replace(/[()\\s]/g, '').toLowerCase()",
    "checkreference_schemeisnullorreference_scheme='shared-v1'::text",
    "'checkreference_copyisnullorreference_copy>=1'",
    "t.tgfoid='public.protect_shared_project_reference()'::regprocedure",
    "t.tgfoid='public.protect_skylight_reference_copy()'::regprocedure",
    "row.tgenabled === 'O' && row.tgtype === 23 && row.expected_function",
  ]) assert(runner.includes(marker), marker);
});

test('activation is pinned to the deployed commit/tree and exact installed SQL before connecting to the database', () => {
  const runner = readFileSync(new URL('../scripts/apply-shared-project-document-references-migration.mjs', import.meta.url), 'utf8');
  for (const marker of [
    'verifyDeployment(options.deploymentEvidence, plan)', "git(['ls-remote', 'origin', 'refs/heads/main'])",
    '`${report.commit}^{tree}`', '`${report.commit}:${plan.path}`', '=== plan.sha256',
    'actor.uid === null && actor.audit === null', "'System maintenance'", "'shared_project_reference_series_enabled'",
    "enabled=false and last_sequence=4051", 'same(installedControl, { ...beforeControl, enabled: true }',
  ]) assert(runner.includes(marker), marker);
  assert(runner.indexOf('verifyDeployment(options.deploymentEvidence, plan)') < runner.indexOf('const { default: postgres }'));
});

test('fixtures always roll back and normal install stays inactive with unchanged environment and historical data', () => {
  const runner = readFileSync(new URL('../scripts/apply-shared-project-document-references-migration.mjs', import.meta.url), 'utf8');
  for (const marker of [
    "sql.begin('isolation level repeatable read'", 'throw fixtureRollback', 'if (!options.apply) throw rollback',
    'await verifyStructure(tx, true)', 'Synthetic fixture data escaped rollback.', 'Rehearsed reference schema did not roll back.',
    'envFile.equals(readFileSync', 'fingerprint(process.env)', 'existingNumbersAndBusinessHistoryUnchanged: true',
  ]) assert(runner.includes(marker), marker);
  assert(!/process\.env(?:\.[A-Za-z_]+|\[[^\]]+\])\s*=/.test(runner));
});
