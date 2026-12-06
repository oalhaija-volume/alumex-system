import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { parseEnv } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { errorMetadata, fingerprint, validateTarget } from './revise-contract-opening-schedules.mjs';
import { transactionBody } from './apply-project-archive-migration.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const diecutMigrationVersion = '20261206040000';
export const diecutMigrationName = 'diecut_quotation_service';
const migrationPath = `supabase/migrations/${diecutMigrationVersion}_${diecutMigrationName}.sql`;
const businessTables = ['projects', 'openings', 'sales_workflows', 'quotation_revisions', 'quotations', 'quotation_items', 'contracts', 'contract_document_revisions', 'contract_template_corrections', 'project_finance', 'finance_first_payments', 'finance_first_payment_exceptions', 'operations_handoffs'];
class DiecutMigrationError extends Error {}
const ensure = (condition, message) => { if (!condition) throw new DiecutMigrationError(message); };
const plain = value => JSON.parse(JSON.stringify(value));
const same = (actual, expected, message) => ensure(fingerprint(actual) === fingerprint(expected), message);
const sha256 = value => createHash('sha256').update(value).digest('hex');
function localFile(path) {
 const file = realpathSync(resolve(root, path));
 ensure(file.startsWith(root + sep), 'Migration files must remain inside this repository.');
 return file;
}

export function diecutMigrationArguments(args) {
 const options = { apply: false };
 for (const argument of args) {
  if (argument === '--apply') { ensure(!options.apply, 'Duplicate apply flag.'); options.apply = true; }
  else if (/^--sha=[a-f0-9]{64}$/.test(argument)) { ensure(!options.sha, 'Duplicate reviewed migration hash.'); options.sha = argument.slice(6); }
  else throw new DiecutMigrationError('Use no arguments for rollback rehearsal, or --apply --sha=<reviewed SHA-256>.');
 }
 ensure(!options.apply || options.sha, 'Apply requires the exact migration SHA-256 from a successful rehearsal.');
 return options;
}

export function diecutMigrationPlan() {
 const source = readFileSync(localFile(migrationPath), 'utf8');
 return { version: diecutMigrationVersion, name: diecutMigrationName, path: migrationPath, sha256: sha256(source), body: transactionBody(source) };
}

export function isDiecutCatalogName(value) {
 return typeof value === 'string' && ['diecut', 'طبعة'].includes(value.trim().toLowerCase().replace(/[\s-]/g, ''));
}

export function verifyDiecutCatalogRows(rows) {
 ensure(Array.isArray(rows), 'Catalog inspection must return an array.');
 const matches = rows.filter(row => isDiecutCatalogName(row.product_name));
 ensure(matches.length <= 1, 'Multiple Diecut catalog entries exist. Review them before applying the migration.');
 if (!matches.length) return null;
 const row = matches[0];
 ensure(row.product_name === 'Diecut' && row.category === 'service' && row.unit === 'item'
  && typeof row.unit_price !== 'boolean' && ['number', 'string'].includes(typeof row.unit_price) && Number(row.unit_price) === 150000
  && row.is_active === true, 'The existing Diecut catalog entry differs. Review it instead of overwriting it.');
 return row;
}

export function verifyDiecutCatalogChange(before, after) {
 const previous = verifyDiecutCatalogRows(before), current = verifyDiecutCatalogRows(after);
 ensure(current, 'The Diecut service was not created.');
 if (previous) same(after, before, 'A repeated migration changed catalog data.');
 else {
  ensure(after.length === before.length + 1 && !before.some(row => row.id === current.id) && current.created_by === null,
   'The migration must add exactly one system-maintained catalog item.');
  same(after.filter(row => row.id !== current.id), before, 'An existing catalog item changed.');
 }
 return current;
}

export function verifyDiecutLedger(entry, body) {
 ensure(!entry || entry.name === diecutMigrationName && entry.statements?.length === 1 && entry.statements[0] === body,
  'The existing migration ledger differs from the reviewed migration.');
 return Boolean(entry);
}

async function protectedState(tx) {
 const [functions, schema, tables, ledger, audit] = await Promise.all([
  tx`select p.oid::text,md5(to_jsonb(p)::text) as digest from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' order by p.oid`,
  tx`select 'relation' as kind,c.oid::text,md5(to_jsonb(c)::text) as digest from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public'
    union all select 'constraint',c.oid::text,md5(to_jsonb(c)::text) from pg_constraint c join pg_namespace n on n.oid=c.connamespace where n.nspname='public'
    union all select 'policy',p.oid::text,md5(to_jsonb(p)::text) from pg_policy p join pg_class c on c.oid=p.polrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' order by kind,oid`,
  tx`select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p') and c.relname=any(${businessTables}::text[]) order by c.relname`,
  tx`select version,name,md5(coalesce(statements::text,'')) as digest from supabase_migrations.schema_migrations where version<>${diecutMigrationVersion} order by version`,
  tx`select id::text,md5(to_jsonb(a)::text) as digest from public.audit_events a order by id`,
 ]);
 ensure(tables.length > 0 && tables.every(row => businessTables.includes(row.relname)), 'Expected quotation tables are unavailable.');
 const records = await tx.unsafe(tables.map(({ relname }) => `select '${relname}' as "table",count(*)::text as count,md5(coalesce(string_agg(md5(to_jsonb(t)::text),',' order by md5(to_jsonb(t)::text)),'')) as digest from public."${relname}" t`).join(' union all ') + ' order by "table"');
 return { functions: fingerprint(functions), schema: fingerprint(schema), business: fingerprint(records), ledger: fingerprint(ledger), audit: plain(audit) };
}

function verifyProtectedState(before, after) {
 for (const key of ['functions', 'schema', 'business', 'ledger']) same(after[key], before[key], `Unrelated database ${key} changed.`);
 const oldIds = new Set(before.audit.map(row => row.id));
 same(after.audit.filter(row => oldIds.has(row.id)), before.audit, 'An existing audit record changed.');
 return after.audit.filter(row => !oldIds.has(row.id)).map(row => row.id);
}

export async function runDiecutServiceMigration(args = process.argv.slice(2)) {
 const options = diecutMigrationArguments(args), plan = diecutMigrationPlan();
 ensure(process.cwd() === root, 'Run this migration from the repository root.');
 ensure(!options.sha || options.sha === plan.sha256, 'The migration changed after review.');
 const environmentBefore = JSON.stringify(process.env), environmentFile = readFileSync(localFile('.env.local'));
 const config = parseEnv(environmentFile.toString('utf8')); validateTarget(config);
 const { default: postgres } = await import(pathToFileURL(localFile('artifacts/sql-tools/node_modules/postgres/src/index.js')).href);
 const sql = postgres(config.DATABASE_URL, { ssl: 'require', max: 1, connect_timeout: 15, onnotice() {} });
 const directory = resolve(root, `artifacts/diecut-service-migration-${Date.now()}`); mkdirSync(directory, { mode: 0o700 });
 const write = (name, value) => writeFileSync(resolve(directory, name), JSON.stringify(value, null, 2), { flag: 'wx', mode: 0o600 });
 const rollback = new Error('Expected Diecut migration rehearsal rollback');
 let committed = false, catalogBefore, target, ledgerBefore, newAuditIds = [], mode;
 try {
  try { await sql.begin('isolation level repeatable read', async tx => {
   await tx`set local lock_timeout='10s'`; await tx`set local statement_timeout='90s'`;
   await tx`select pg_advisory_xact_lock(hashtextextended('alumex-migration-deployment',0))`;
   await tx`lock table public.product_price_settings in share row exclusive mode`;
   catalogBefore = plain(await tx`select * from public.product_price_settings order by id`);
   const existing = verifyDiecutCatalogRows(catalogBefore);
   [ledgerBefore] = plain(await tx`select name,statements from supabase_migrations.schema_migrations where version=${plan.version}`);
   const recorded = verifyDiecutLedger(ledgerBefore, plan.body);
   ensure(!recorded || existing, 'The recorded migration is missing its exact Diecut service.');
   const before = await protectedState(tx);
   write('before-catalog.json', catalogBefore); write('before-fingerprints.json', before);
   await tx.unsafe(plan.body);
   const once = plain(await tx`select * from public.product_price_settings order by id`);
   target = verifyDiecutCatalogChange(catalogBefore, once);
   const firstState = await protectedState(tx);
   newAuditIds = verifyProtectedState(before, firstState);
   if (!existing) {
    const created = plain(await tx`select actor_id,actor_role,actor_name,action,entity_type,entity_id from public.audit_events where id=any(${newAuditIds}::uuid[])`);
    ensure(created.every(row => row.entity_type === 'catalog_item' && row.entity_id === target.id
     && ['catalog_item_created', 'diecut_quotation_service_added'].includes(row.action)), 'The migration created an unrelated audit event.');
    ensure(created.filter(row => row.action === 'diecut_quotation_service_added' && row.actor_id === null && row.actor_role === null && row.actor_name === 'System maintenance').length === 1,
     'The catalog addition must have an explicit system-maintenance audit.');
   } else ensure(newAuditIds.length === 0, 'A repeated migration created an audit event.');
   await tx.unsafe(plan.body);
   same(plain(await tx`select * from public.product_price_settings order by id`), once, 'The catalog migration is not idempotent.');
   same(await protectedState(tx), firstState, 'Repeating the migration changed data, audits or schema.');
   if (!recorded) await tx`insert into supabase_migrations.schema_migrations(version,name,statements) values(${plan.version},${plan.name},array[${plan.body}]::text[])`;
   mode = recorded ? 'already-applied' : options.apply ? 'apply' : 'rollback-rehearsal';
   if (!options.apply) throw rollback;
  }); } catch (error) { if (error !== rollback) throw error; }
  committed = options.apply;
  const currentRows = plain(await sql`select * from public.product_price_settings where lower(regexp_replace(btrim(product_name),'[[:space:]-]','','g')) in ('diecut','طبعة') order by id`);
  const [currentLedger] = plain(await sql`select name,statements from supabase_migrations.schema_migrations where version=${plan.version}`);
  if (options.apply) { same(verifyDiecutCatalogRows(currentRows), target, 'Committed Diecut catalog item differs.'); ensure(verifyDiecutLedger(currentLedger, plan.body), 'Committed migration ledger is missing.'); }
  else {
   const oldTarget = verifyDiecutCatalogRows(catalogBefore); same(verifyDiecutCatalogRows(currentRows), oldTarget, 'Rehearsed Diecut catalog changes did not roll back.');
   same(currentLedger ?? null, ledgerBefore ?? null, 'Rehearsed migration ledger did not roll back.');
   if (newAuditIds.length) ensure((await sql`select id from public.audit_events where id=any(${newAuditIds}::uuid[])`).length === 0, 'Rehearsed audit changes did not roll back.');
  }
  ensure(JSON.stringify(process.env) === environmentBefore && environmentFile.equals(readFileSync(localFile('.env.local'))), 'Environment configuration changed.');
  const report = { passed: true, mode, committed, rolledBack: !options.apply, migrationVersion: plan.version, migrationSha256: plan.sha256,
   service: { id: target.id, name: target.product_name, arabicName: 'طبعة', category: target.category, unit: target.unit, unitPrice: Number(target.unit_price), active: target.is_active },
   existingCatalogUnchanged: true, existingQuotationsAndContractsUnchanged: true, schemaAndPermissionsUnchanged: true, idempotenceVerified: true, environmentUnchanged: true,
   directory: directory.slice(root.length + 1) };
  write('after-target.json', options.apply ? target : verifyDiecutCatalogRows(catalogBefore)); write('report.json', report); console.log(JSON.stringify(report)); return report;
 } catch (error) {
  const report = { passed: false, committed, error: error instanceof DiecutMigrationError ? error.message : 'Guarded Diecut catalog migration failed; no credentials are printed.', ...errorMetadata(error), directory: directory.slice(root.length + 1) };
  write('failure.json', report); console.error(JSON.stringify(report)); throw new DiecutMigrationError(report.error);
 } finally { await sql.end({ timeout: 5 }); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) runDiecutServiceMigration().catch(() => { process.exitCode = 1; });
