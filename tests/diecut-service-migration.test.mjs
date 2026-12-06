import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
 diecutMigrationArguments,
 diecutMigrationName,
 diecutMigrationPlan,
 diecutMigrationVersion,
 isDiecutCatalogName,
 verifyDiecutCatalogChange,
 verifyDiecutCatalogRows,
 verifyDiecutLedger,
} from '../scripts/apply-diecut-service-migration.mjs';

const service = () => ({ id: '11111111-1111-4111-8111-111111111111', product_name: 'Diecut', category: 'service', unit: 'item', unit_price: '150000.00', is_active: true, created_by: null });
const other = () => ({ id: '22222222-2222-4222-8222-222222222222', product_name: 'Existing project service', category: 'service', unit: 'item', unit_price: '250000.00', is_active: true, created_by: '33333333-3333-4333-8333-333333333333' });

test('catalog migration imports and deterministic planning never read secrets or mutate the environment', () => {
 const environment = JSON.stringify(process.env), plan = diecutMigrationPlan();
 assert.equal(plan.version, '20261206040000');
 assert.equal(plan.version, diecutMigrationVersion);
 assert.equal(plan.name, 'diecut_quotation_service');
 assert.equal(plan.name, diecutMigrationName);
 assert.match(plan.sha256, /^[a-f0-9]{64}$/);
 assert.deepEqual(plan, diecutMigrationPlan());
 assert.doesNotMatch(plan.body, /^\s*(?:begin|commit|rollback)\s*;/im);
 assert.equal(JSON.stringify(process.env), environment);
});

test('application requires an exact reviewed migration hash and rejects ambiguous flags', () => {
 assert.deepEqual(diecutMigrationArguments([]), { apply: false });
 const sha = diecutMigrationPlan().sha256;
 assert.deepEqual(diecutMigrationArguments(['--apply', `--sha=${sha}`]), { apply: true, sha });
 for (const args of [['--apply'], ['--sha=incorrect'], ['--apply=false'], ['--force'], ['--apply', '--apply'], [`--sha=${sha}`, `--sha=${sha}`]]) {
  assert.throws(() => diecutMigrationArguments(args));
 }
});

test('all requested English and Arabic spellings are recognized before creating a duplicate catalog entry', () => {
 for (const value of ['Diecut', 'diecut', ' DIECUT ', 'Die cut', 'die-cut', 'Die - Cut', 'طبعة', ' طبعة ']) assert.equal(isDiecutCatalogName(value), true, value);
 for (const value of [undefined, null, {}, 150000, 'Curtain Wall Arch', 'Diecut service', 'طبعة زجاج', 'Diecutting']) assert.equal(isDiecutCatalogName(value), false);
});

test('a missing service is eligible for creation, and the exact existing item remains untouched', () => {
 assert.equal(verifyDiecutCatalogRows([other()]), null);
 const rows = [service(), other()], before = structuredClone(rows);
 assert.equal(verifyDiecutCatalogRows(rows), rows[0]);
 assert.equal(verifyDiecutCatalogRows([{ ...service(), unit_price: 150000 }]).unit_price, 150000);
 assert.equal(verifyDiecutCatalogChange(rows, structuredClone(rows)).id, rows[0].id);
 assert.deepEqual(rows, before);
});

test('conflicting names, rates, units, activation and duplicate aliases fail closed instead of changing user data', () => {
 for (const patch of [
  { product_name: 'Die cut' }, { product_name: 'طبعة' }, { category: 'addon' }, { category: 'standalone_product' },
  { unit: 'sqm' }, { unit: 'project' }, { unit_price: 0 }, { unit_price: 149999 }, { unit_price: 150001 }, { unit_price: null },
  { is_active: false },
 ]) assert.throws(() => verifyDiecutCatalogRows([{ ...service(), ...patch }]), undefined, JSON.stringify(patch));
 assert.throws(() => verifyDiecutCatalogRows([service(), { ...service(), id: other().id, product_name: 'طبعة' }]));
 assert.throws(() => verifyDiecutCatalogRows([service(), { ...service(), id: other().id }]));
});

test('exactly one system-maintained service may be added without changing any previous catalog field', () => {
 const before = [other()], after = [service(), other()];
 assert.equal(verifyDiecutCatalogChange(before, after).product_name, 'Diecut');
 for (const rows of [
  [service()],
  [service(), { ...other(), unit_price: 1 }],
  [service(), { ...other(), is_active: false }],
  [{ ...service(), created_by: other().created_by }, other()],
  [service(), other(), { ...other(), id: '44444444-4444-4444-8444-444444444444' }],
 ]) assert.throws(() => verifyDiecutCatalogChange(before, rows));
 assert.throws(() => verifyDiecutCatalogChange([service(), other()], [service(), { ...other(), unit_price: 1 }]));
});

test('the migration ledger must contain the exact reviewed statement and identity', () => {
 const body = diecutMigrationPlan().body;
 assert.equal(verifyDiecutLedger(undefined, body), false);
 assert.equal(verifyDiecutLedger({ name: diecutMigrationName, statements: [body] }, body), true);
 for (const value of [{ name: 'other', statements: [body] }, { name: diecutMigrationName, statements: [] }, { name: diecutMigrationName, statements: [body, body] }, { name: diecutMigrationName, statements: [body + '\n-- changed'] }]) {
  assert.throws(() => verifyDiecutLedger(value, body));
 }
});

test('SQL adds an item service without modifying quotations, schema, grants or any existing price', () => {
 const plan = diecutMigrationPlan();
 assert.match(plan.body, /lock table public\.product_price_settings in share row exclusive mode/);
 assert.match(plan.body, /matching_count>1/);
 assert.match(plan.body, /if matching_count=1 then[\s\S]*return;/);
 assert.match(plan.body, /values\('Diecut','service','item',150000,true,null\)/);
 assert.match(plan.body, /values\(null,null,'System maintenance','diecut_quotation_service_added','catalog_item'/);
 assert.match(plan.body, /in \('diecut','طبعة'\)/);
 assert.doesNotMatch(plan.body, /\b(?:update|delete|alter|drop|grant|revoke|create)\s+(?:public\.|table|function|policy|trigger|on|from)/i);
 assert.equal((plan.body.match(/insert into public\./g) ?? []).length, 2, 'Only the catalog item and its explicit audit may be inserted');
 const runner = readFileSync(new URL('../scripts/apply-diecut-service-migration.mjs', import.meta.url), 'utf8');
 assert.match(runner, /if \(!options\.apply\) throw rollback/);
 assert.match(runner, /Migration files must remain inside this repository/);
 assert.match(runner, /existingQuotationsAndContractsUnchanged: true/);
 assert.doesNotMatch(runner, /process\.env\.[A-Za-z_]+\s*=|\.delete\(|delete from/i);
});
