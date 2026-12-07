import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { parseEnv } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fingerprint, validateTarget } from './revise-contract-opening-schedules.mjs';
import { projectEngineerDashboardPlan } from './apply-project-engineer-dashboard-migration.mjs';
import { verifySkylightEngineerLedger } from './apply-skylight-engineer-calculations-migration.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const rollback = new Error('Expected engineer routing rehearsal rollback');
const ensure = (value, message) => { if (!value) throw new Error(message); };
const same = (actual, expected, message) => ensure(fingerprint(actual) === fingerprint(expected), message);
const plain = value => JSON.parse(JSON.stringify(value));
function local(path) { const requested = resolve(root, path); ensure(requested.startsWith(root + sep), 'Files must remain inside this repository.'); const actual = realpathSync(requested); ensure(actual.startsWith(root + sep), 'Files must remain inside this repository.'); return actual; }

export function routingSetupArguments(args) {
  const options = { apply: false, inspect: false };
  for (const value of args) {
    if (value === '--apply') { ensure(!options.apply, 'Duplicate apply flag.'); options.apply = true; }
    else if (value === '--inspect') { ensure(!options.inspect, 'Duplicate inspect flag.'); options.inspect = true; }
    else if (value.startsWith('--manifest=') && value.length > 11) { ensure(!options.manifest, 'Duplicate manifest.'); options.manifest = value.slice(11); }
    else if (/^--sha=[a-f0-9]{64}$/.test(value)) { ensure(!options.sha, 'Duplicate manifest SHA.'); options.sha = value.slice(6); }
    else throw new Error('Use --manifest=<repository JSON path>, optional --inspect, or --apply --sha=<reviewed manifest SHA-256>.');
  }
  ensure(options.manifest, 'A reviewed routing manifest is required.');
  ensure(!options.apply || options.sha, 'Apply requires the reviewed manifest SHA-256.');
  ensure(!(options.apply && options.inspect), 'Inspection cannot apply routing.');
  return options;
}

export function validateRoutingManifest(value) {
  ensure(value && typeof value === 'object' && !Array.isArray(value), 'Invalid routing manifest.');
  same(Object.keys(value).sort(), ['actorId', 'engineerId', 'expectedUpdatedAt', 'scope'], 'The manifest must contain only engineerId, actorId, scope and expectedUpdatedAt.');
  ensure(uuid.test(value.engineerId) && uuid.test(value.actorId) && value.engineerId !== value.actorId, 'Choose distinct valid engineer and Admin identifiers.');
  ensure(['all', 'Karkh', 'Rasafa', 'Najaf'].includes(value.scope), 'Choose all company skylights or one supported branch.');
  ensure(value.expectedUpdatedAt === null || typeof value.expectedUpdatedAt === 'string' && value.expectedUpdatedAt.length <= 80 && Number.isFinite(Date.parse(value.expectedUpdatedAt)), 'Choose the current routing timestamp or explicit null.');
  return { engineerId: value.engineerId, actorId: value.actorId, scope: value.scope, expectedUpdatedAt: value.expectedUpdatedAt };
}

async function preflight(tx, manifest, migration) {
  const [ledger] = await tx`select name,statements from supabase_migrations.schema_migrations where version=${migration.version}`;
  ensure(verifySkylightEngineerLedger(ledger, migration), 'The reviewed engineer dashboard migration must be applied first.');
  const [actor] = await tx`select role::text,is_active,status from public.profiles where id=${manifest.actorId}`;
  ensure(actor?.role === 'Admin' && actor.is_active && actor.status === 'Active', 'The intended actor must be an active Admin.');
  const [engineer] = await tx`select role::text,is_active,status,branch from public.profiles where id=${manifest.engineerId}`;
  ensure(engineer?.role === 'Project Engineer' && engineer.is_active && engineer.status === 'Active', 'The intended employee must be an active Project Engineer.');
  ensure(engineer.branch === null || manifest.scope === engineer.branch, 'All-company routing requires a central engineer; branch routing must match the employee branch.');
  const [current] = await tx`select updated_at is not distinct from ${manifest.expectedUpdatedAt}::timestamptz as matches from public.skylight_engineer_routing where scope_key=${manifest.scope}`;
  ensure(current ? current.matches : manifest.expectedUpdatedAt === null, 'Routing changed after the manifest was reviewed.');
  const [routine] = await tx`select p.prosrc,p.prosecdef,p.proconfig,has_function_privilege('anon',p.oid,'execute') as anon,has_function_privilege('authenticated',p.oid,'execute') as authenticated,has_function_privilege('service_role',p.oid,'execute') as service from pg_proc p where p.oid='public.configure_skylight_engineer_routing(text,uuid,uuid,timestamptz)'::regprocedure`;
  const body = migration.source.match(/create function public\.configure_skylight_engineer_routing\([\s\S]*?as \$\$([\s\S]*?)\$\$;/)?.[1];
  ensure(body && routine?.prosrc.trim() === body.trim() && routine.prosecdef && routine.proconfig?.some(value => value.replaceAll(' ', '') === 'search_path=public') && routine.service && !routine.anon && !routine.authenticated, 'The installed routing RPC differs from the reviewed service-only function.');
}

/** Direct PostgreSQL maintenance has no Supabase JWT until this local context. */
export async function establishRoutingServiceContext(tx) {
  await tx`select set_config('request.jwt.claims',${JSON.stringify({ role: 'service_role' })},true),set_config('request.jwt.claim.role','service_role',true)`;
  const [context] = await tx`select auth.role() as role,current_setting('request.jwt.claims',true)::jsonb->>'role' as claim_role`;
  ensure(context?.role === 'service_role' && context.claim_role === 'service_role', 'The transaction-local Supabase service context could not be verified.');
}

async function state(tx, manifest) {
  const excluded = ['projects', 'skylight_calculations', 'skylight_engineer_routing', 'notifications', 'audit_events', 'activity_logs'];
  const tables = await tx`select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p') and not(c.relname=any(${excluded}::text[])) order by c.relname`;
  ensure(tables.length && tables.every(row => /^[a-z_][a-z0-9_]*$/.test(row.relname)), 'Unexpected public table identifiers.');
  const records = await tx.unsafe(tables.map(({ relname }) => `select '${relname}' as name,count(*)::text as count,md5(coalesce(string_agg(md5(to_jsonb(t)::text),',' order by md5(to_jsonb(t)::text)),'')) as digest from public."${relname}" t`).join(' union all ') + ' order by name');
  const projects = await tx`select id::text,project_engineer_id::text,md5(to_jsonb(p)::text) as digest,md5((to_jsonb(p)-array['project_engineer_id','updated_at'])::text) as protected_digest from public.projects p order by id`;
  const jobs = await tx`select id::text,project_id::text,opening_id::text,assigned_to::text,status,revision,request_cycle,source_workflow_revision,requested_by::text,
    md5(to_jsonb(c)::text) as digest,md5((to_jsonb(c)-array['assigned_to','revision','request_cycle','source_workflow_revision','requested_by','requested_at','updated_at'])::text) as protected_digest,
    md5(opening_snapshot::text) as opening_digest,(snapshot is null and selling_price_iqd is null and completed_by is null and completed_at is null and engine_version is null) as uncalculated
    from public.skylight_calculations c order by id`;
  const notices = await tx`select id::text,recipient_id::text,entity_type,entity_id::text,event_type,notification_kind,deduplication_key,link_path,payload->>'opening_id' as opening_id,md5(to_jsonb(n)::text) as digest from public.notifications n order by id`;
  const audit = await tx`select 'audit_events' as source,id::text,actor_id::text,entity_type::text,entity_id::text,md5(to_jsonb(a)::text) as digest from public.audit_events a
    union all select 'activity_logs',id::text,actor_id::text,entity_type::text,entity_id::text,md5(to_jsonb(a)::text) from public.activity_logs a order by source,id`;
  const routes = await tx`select scope_key,engineer_id::text,updated_by::text,updated_at::text,md5(to_jsonb(r)::text) as digest from public.skylight_engineer_routing r order by scope_key`;
  const eligible = await tx`select project.id::text as project_id,flow.revision as workflow_revision,flow.quotation->>'preparedBy' as prepared_by,
    line#>>'{opening,id}' as opening_id,md5((line->'opening')::text) as opening_digest
    from public.projects project join public.sales_workflows flow on flow.project_id=project.id cross join lateral jsonb_array_elements(flow.quotation->'lines') line
    where project.project_engineer_id is null and project.archived_at is null
      and project.sales_status::text not in ('cancelled','lost','closed','contract_signed','transferred_to_operations')
      and flow.stage in ('quotation','approved') and flow.signed_at is null and flow.contract is null and flow.evidence is null and flow.accepted_at is null and flow.accepted_by is null
      and (${manifest.scope}='all' or public.effective_project_branch(project.branch,project.governorate,project.governorate_office)=${manifest.scope})
      and line#>>'{opening,opening_type}'='Skylight' and line#>'{system,pricePending}'='true'::jsonb order by project.id,opening_id`;
  const schema = await tx`select md5(string_agg(md5(to_jsonb(p)::text),',' order by p.oid)) as functions from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'`;
  const ledger = await tx`select version,name,md5(coalesce(statements::text,'')) as digest from supabase_migrations.schema_migrations order by version`;
  return plain({ records, projects, jobs, notices, audit, routes, eligible, schema, ledger });
}

function preservedRows(before, after, key, label) {
  const previous = new Map(before.map(row => [key(row), row])), next = new Map(after.map(row => [key(row), row]));
  for (const [id, row] of previous) same(next.get(id), row, `An existing ${label} row changed or disappeared.`);
  return after.filter(row => !previous.has(key(row)));
}

export function verifyRoutingEffects(before, after, manifest, result) {
  for (const key of ['records', 'schema', 'ledger']) same(after[key], before[key], 'Saved financial, business or schema state changed.');
  const eligibleProjects = new Set(before.eligible.map(row => row.project_id)), beforeProjects = new Map(before.projects.map(row => [row.id, row]));
  ensure(after.projects.length === before.projects.length, 'Projects were inserted or deleted.');
  const assigned = new Set();
  for (const next of after.projects) {
    const prior = beforeProjects.get(next.id); ensure(prior, 'An unexpected project was inserted.');
    if (prior.digest === next.digest) continue;
    ensure(prior.project_engineer_id === null && eligibleProjects.has(next.id) && next.project_engineer_id === manifest.engineerId && next.protected_digest === prior.protected_digest, 'A project changed beyond its approved new engineer assignment.');
    assigned.add(next.id);
  }
  ensure(result.assignedProjects === assigned.size, 'The routing RPC assignment count differs from the observed project changes.');
  const priorJobs = new Map(before.jobs.map(row => [row.id, row])), targetOpenings = new Map(before.eligible.map(row => [`${row.project_id}:${row.opening_id}`, row]));
  ensure(before.jobs.every(row => after.jobs.some(next => next.id === row.id)), 'A saved calculation disappeared.');
  const assignedJobs = [];
  for (const job of after.jobs) {
    const prior = priorJobs.get(job.id); if (prior?.digest === job.digest) continue;
    const opening = targetOpenings.get(`${job.project_id}:${job.opening_id}`);
    ensure(assigned.has(job.project_id) && opening && job.assigned_to === manifest.engineerId && ['pending','draft'].includes(job.status), 'An unrelated calculation changed.');
    if (prior) ensure(job.protected_digest === prior.protected_digest && job.revision === prior.revision + 1 && job.request_cycle === prior.request_cycle + 1, 'An engineer design, price, or calculation history was changed.');
    else ensure(job.status === 'pending' && job.revision === 0 && job.request_cycle === 1 && job.uncalculated && job.opening_digest === opening.opening_digest, 'An unexpected new calculation was created.');
    ensure(job.source_workflow_revision === opening.workflow_revision && (job.requested_by === prior?.requested_by || job.requested_by === opening.prepared_by || job.requested_by === null), 'Calculation request ownership or source differs from its saved quotation.');
    assignedJobs.push(job);
  }
  const newNotices = preservedRows(before.notices, after.notices, row => row.id, 'notification');
  const jobs = new Map(after.jobs.map(row => [row.id, row]));
  for (const notice of newNotices) {
    const job = jobs.get(notice.entity_id);
    ensure(notice.recipient_id === manifest.engineerId && notice.entity_type === 'skylight_calculation' && notice.event_type === 'skylight_calculation_requested'
      && notice.notification_kind === 'action_required' && job && assigned.has(job.project_id) && notice.opening_id === job.opening_id
      && notice.deduplication_key === `skylight:${job.id}:${job.request_cycle}:requested`
      && notice.link_path === `/skylight?projectId=${job.project_id}&openingId=${job.opening_id}`, 'An unexpected notification was created.');
  }
  const newAudit = preservedRows(before.audit, after.audit, row => `${row.source}:${row.id}`, 'audit');
  ensure(newAudit.every(row => assigned.has(row.entity_id) && ['project','projects'].includes(row.entity_type) && (row.actor_id === manifest.actorId || row.actor_id === null)), 'An unrelated audit event was appended.');
  same(after.routes.filter(row => row.scope_key !== manifest.scope), before.routes.filter(row => row.scope_key !== manifest.scope), 'Another routing scope changed.');
  const route = after.routes.find(row => row.scope_key === manifest.scope);
  ensure(route?.engineer_id === manifest.engineerId && route.updated_by === manifest.actorId, 'The intended routing scope was not configured.');
  for (const job of assignedJobs) ensure(after.notices.some(notice => notice.recipient_id === manifest.engineerId && notice.entity_id === job.id && notice.deduplication_key === `skylight:${job.id}:${job.request_cycle}:requested`), 'An assigned request has no matching engineer notification.');
  return { assignedProjects: assigned.size, assignedJobs: assignedJobs.length, newNotifications: newNotices.length, appendedAuditEvents: newAudit.length,
    quotationsContractsAndSavedBusinessUnchanged: true, explicitExistingAssignmentsPreserved: true, calculationDesignsAndPricesPreserved: true, existingNotificationsAndAuditPreserved: true };
}

export async function configureSkylightEngineerRouting(args = process.argv.slice(2)) {
  const options = routingSetupArguments(args), manifestFile = readFileSync(local(options.manifest)), manifestSha256 = createHash('sha256').update(manifestFile).digest('hex');
  ensure(!options.sha || options.sha === manifestSha256, 'The reviewed routing manifest SHA changed.');
  const manifest = validateRoutingManifest(JSON.parse(manifestFile.toString('utf8'))), migration = projectEngineerDashboardPlan();
  ensure(process.cwd() === root, 'Run routing setup from the repository root.');
  const environment = JSON.stringify(process.env), environmentFile = readFileSync(local('.env.local')), config = parseEnv(environmentFile.toString('utf8')); validateTarget(config);
  const { default: postgres } = await import(pathToFileURL(local('artifacts/sql-tools/node_modules/postgres/src/index.js')).href);
  const sql = postgres(config.DATABASE_URL, { ssl: 'require', max: 1, connect_timeout: 15, onnotice() {} });
  const directory = resolve(root, `artifacts/skylight-engineer-routing-${Date.now()}-${randomUUID()}`); mkdirSync(directory, { mode: 0o700 });
  const save = (name, value) => writeFileSync(resolve(directory, name), JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  let committed = false;
  try {
    async function execute(apply) {
      let verification, beforeState;
      try {
        await sql.begin('isolation level repeatable read', async tx => {
          await tx`set local lock_timeout='10s'`; await tx`set local statement_timeout='120s'`;
          await tx`select pg_advisory_xact_lock(hashtextextended('alumex-skylight-engineer-routing',0))`;
          await preflight(tx, manifest, migration);
          await establishRoutingServiceContext(tx);
          beforeState = await state(tx, manifest);
          save(`${apply ? 'apply' : 'rehearsal'}-before.json`, beforeState);
          const [row] = await tx`select public.configure_skylight_engineer_routing(${manifest.scope},${manifest.engineerId}::uuid,${manifest.actorId}::uuid,${manifest.expectedUpdatedAt}::timestamptz) as result`;
          const [auditActor] = await tx`select current_setting('alumex.audit_actor',true) as actor_id`;
          ensure(auditActor?.actor_id === manifest.actorId, 'The routing transaction audit actor differs from the reviewed Admin.');
          verification = verifyRoutingEffects(beforeState, await state(tx, manifest), manifest, row.result);
          verification.serviceRoleContextVerified = true;
          verification.auditActorVerified = true;
          save(`${apply ? 'apply' : 'rehearsal'}-verification.json`, verification);
          if (!apply) throw rollback;
        });
      } catch (cause) { if (cause !== rollback) throw cause; }
      if (apply) committed = true;
      if (!apply) same(await sql.begin('isolation level repeatable read read only', tx => state(tx, manifest)), beforeState, 'The rehearsal did not restore the full saved state.');
      return { ...verification, committed: apply, rollbackVerified: !apply };
    }
    if (options.inspect) {
      const inspection = await sql.begin('read only', async tx => { await tx`set local statement_timeout='60s'`; await preflight(tx, manifest, migration); const current = await state(tx, manifest); return { intendedProjects: new Set(current.eligible.map(row => row.project_id)).size, intendedSkylights: current.eligible.length }; });
      const report = { passed: true, mode: 'read-only-inspection', committed: false, manifestSha256, ...inspection, directory: directory.slice(root.length + 1) }; save('report.json', report); return report;
    }
    const rehearsal = await execute(false), applied = options.apply ? await execute(true) : undefined;
    ensure(environment === JSON.stringify(process.env) && environmentFile.equals(readFileSync(local('.env.local'))), 'Environment configuration changed.');
    const report = { passed: true, committed, manifestSha256, scope: manifest.scope, migrationSha256: migration.sha256, rehearsal, ...(applied ? { applied } : {}), environmentUnchanged: true, directory: directory.slice(root.length + 1) }; save('report.json', report); return report;
  } catch (cause) {
    save('private-diagnostic.json', { code: cause?.code, message: cause?.message, where: cause?.where, detail: cause?.detail });
    throw new Error(`Guarded engineer routing failed; see ${directory.slice(root.length + 1)}. No credentials or business records are printed.`);
  } finally { await sql.end({ timeout: 5 }); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(await configureSkylightEngineerRouting())); }
  catch (cause) { console.error(cause.message); process.exitCode = 1; }
}
