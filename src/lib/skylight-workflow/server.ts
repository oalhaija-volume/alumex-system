import 'server-only';

import { NextResponse } from 'next/server';
import { requireRole, type RoleCheck } from '@/lib/auth/adminServer';
import { canAccessProjectRow } from '@/lib/auth/projectBranchAccess';
import { createAdminClient } from '@/lib/supabase/admin';
import { hasSupabaseServiceRoleKey } from '@/lib/supabase/config';
import type { Database } from '@/lib/supabase/database.types';
import type { SkylightCalculation, SkylightCalculationContext, SkylightDashboardData, SkylightDashboardItem, SkylightProjectQuotation, SkylightQueueItem } from './types';
import { quotationSkylight, record, sameSkylightOpening, skylightCalculationIsReadOnly } from './validation';
import { skylightQuotationReference } from './reference';

const allowedRoles = ['Admin', 'Sales Director', 'Company Owner', 'CEO', 'Sales Manager', 'Indoor Sales', 'Project Engineer'] as const;
const managingRoles: readonly string[] = ['Admin', 'Sales Director', 'Company Owner'];
export const skylightMigrationRequired = 'The skylight calculation database update is required. Ask the administrator to apply the prepared migration.';

type Authenticated = Extract<RoleCheck, { ok: true }>;
type Admin = ReturnType<typeof createAdminClient>;
type Project = Pick<Database['public']['Tables']['projects']['Row'],
  'id' | 'project_name' | 'project_number' | 'project_engineer_id' | 'branch' | 'governorate' | 'governorate_office'
  | 'created_by' | 'assigned_outdoor_sales_id' | 'archived_at' | 'sales_status' | 'additional_openings_state' | 'client_id' | 'address'>
  & { reference_scheme?: string | null };
type Session = { auth: Authenticated; admin: Admin };
export type SkylightProjectSession = Session & { project: Project; canCalculate: boolean; canViewQuotation: boolean };

export function skylightJson(body: unknown, status = 200, actorId?: string) {
  return NextResponse.json(body, { status, headers: {
    'Cache-Control': 'private, no-store',
    ...(actorId ? { 'X-Alumex-Actor': actorId } : {}),
  } });
}

export function skylightFailure(error: { code?: string; message?: string }) {
  if (['42P01', '42883', 'PGRST202', 'PGRST205'].includes(error.code ?? '')) {
    return skylightJson({ error: skylightMigrationRequired }, 503);
  }
  const status = error.code === '42501' ? 403 : error.code === '22023' ? 400
    : ['P0001', '40001', '23505'].includes(error.code ?? '') ? 409 : 500;
  return skylightJson({ error: status === 500 ? 'Unable to save the skylight calculation.' : error.message ?? 'Unable to save the skylight calculation.' }, status);
}

export async function requireSkylightSession(): Promise<Session | { response: NextResponse }> {
  const auth = await requireRole(allowedRoles);
  if (!auth.ok) return { response: skylightJson({ error: auth.error }, auth.status) };
  if (!hasSupabaseServiceRoleKey()) return { response: skylightJson({ error: 'Service unavailable.' }, 503) };
  return { auth, admin: createAdminClient(auth.user.id) };
}

export async function skylightProjectAccess(projectId: string, authenticatedSession?: Session): Promise<SkylightProjectSession | { response: NextResponse }> {
  const session = authenticatedSession ?? await requireSkylightSession();
  if ('response' in session) return session;
  const { admin, auth } = session;
  const result = await admin.from('projects').select('id,project_name,project_number,reference_scheme,project_engineer_id,branch,governorate,governorate_office,created_by,assigned_outdoor_sales_id,archived_at,sales_status,additional_openings_state,client_id,address')
    .eq('id', projectId).maybeSingle();
  if (result.error) return { response: skylightJson({ error: 'Unable to load the skylight project.' }, 503) };
  const project = result.data;
  const engineer = auth.role === 'Project Engineer';
  if (!project || project.archived_at || (engineer
    ? project.project_engineer_id !== auth.user.id
    : !canAccessProjectRow({ id: auth.user.id, role: auth.role, branch: auth.profile?.branch, indoorOwnKarkhProjects: auth.profile?.indoor_own_karkh_projects === true }, project))) {
    return { response: skylightJson({ error: 'Project not found.' }, 404) };
  }
  return { ...session, project, canCalculate: engineer || managingRoles.includes(auth.role), canViewQuotation: !engineer };
}

export async function syncPendingSkylightRequests(admin: Admin, projectId: string) {
  return admin.rpc('sync_pending_skylight_requests', { p_project: projectId });
}

export async function loadSkylightContext(access: SkylightProjectSession, openingId: string): Promise<SkylightCalculationContext | { response: NextResponse }> {
  const { admin, project, canCalculate, canViewQuotation } = access;
  const synced = await syncPendingSkylightRequests(admin, project.id);
  if (synced.error) return { response: skylightFailure(synced.error) };
  const [workflow, calculation] = await Promise.all([
    admin.from('sales_workflows').select('revision,stage,quotation,contract,evidence,signed_at,accepted_at,accepted_by').eq('project_id', project.id).maybeSingle(),
    admin.from('skylight_calculations').select('*').eq('project_id', project.id).eq('opening_id', openingId).maybeSingle(),
  ]);
  if (workflow.error || calculation.error) return { response: skylightFailure(workflow.error ?? calculation.error!) };
  const target = quotationSkylight(workflow.data?.quotation, openingId);
  if (!target || !workflow.data) return { response: skylightJson({ error: 'Skylight not found in the current quotation.' }, 404) };
  const job = calculation.data as SkylightCalculation | null;
  if (job && !sameSkylightOpening(job.opening_snapshot, target.openingSnapshot)) {
    return { response: skylightJson({ error: 'The skylight measurements changed. Reload before continuing.' }, 409) };
  }
  return {
    calculation: job,
    projectLabel: project.project_name || project.project_number,
    quotationRevision: workflow.data.revision,
    canCalculate,
    canViewQuotation,
    readOnly: skylightCalculationIsReadOnly(workflow.data, project) || !target.pending
      || !job || !['pending', 'draft'].includes(job.status),
    opening: target.opening,
  };
}

export async function loadSkylightQueue(session: Session): Promise<{ calculations: SkylightQueueItem[] } | { response: NextResponse }> {
  const { admin, auth } = session;
  if (auth.role !== 'Project Engineer' && !managingRoles.includes(auth.role)) {
    return { response: skylightJson({ error: 'Open a skylight from its project quotation.' }, 403) };
  }
  let query = admin.from('skylight_calculations')
    .select('id,project_id,opening_id,opening_snapshot,status,revision,request_cycle,source_workflow_revision,assigned_to,requested_by,requested_at,selling_price_iqd,engine_version,completed_by,completed_at,updated_at')
    .in('status', ['pending', 'draft']).order('requested_at').limit(200);
  if (auth.role === 'Project Engineer') query = query.eq('assigned_to', auth.user.id);
  const jobs = await query;
  if (jobs.error) return { response: skylightFailure(jobs.error) };
  if (!jobs.data.length) return { calculations: [] };
  const ids = [...new Set(jobs.data.map(job => job.project_id))];
  const [projects, workflows] = await Promise.all([
    admin.from('projects').select('id,project_name,project_number,project_engineer_id,archived_at,sales_status,additional_openings_state').in('id', ids),
    admin.from('sales_workflows').select('project_id,quotation,stage,signed_at,contract,evidence,accepted_at,accepted_by').in('project_id', ids),
  ]);
  if (projects.error || workflows.error) return { response: skylightJson({ error: 'Unable to load skylight requests.' }, 503) };
  const projectMap = new Map(projects.data.map(project => [project.id, project]));
  const flowMap = new Map(workflows.data.map(flow => [flow.project_id, flow]));
  const calculations: SkylightQueueItem[] = [];
  for (const job of jobs.data) {
    const project = projectMap.get(job.project_id), flow = flowMap.get(job.project_id);
    if (!project || project.archived_at || !flow || skylightCalculationIsReadOnly(flow, project)
      || auth.role === 'Project Engineer' && project.project_engineer_id !== auth.user.id) continue;
    const target = quotationSkylight(flow.quotation, job.opening_id);
    if (!target?.pending) continue;
    calculations.push({ ...job, projectLabel: project.project_name || project.project_number,
      openingLabel: [target.opening.floor, target.opening.room].filter(Boolean).join(' · ') || 'Skylight' });
  }
  return { calculations };
}

/** The engineer sees her assigned skylight workload, never a commercial quote. */
export async function loadSkylightDashboard(session: Session): Promise<SkylightDashboardData | { response: NextResponse }> {
  const { admin, auth } = session;
  if (auth.role !== 'Project Engineer' && !managingRoles.includes(auth.role)) {
    return { response: skylightJson({ error: 'The skylight dashboard is for Project Engineers and authorized managers.' }, 403) };
  }
  const columns = 'id,project_id,opening_id,opening_snapshot,status,revision,request_cycle,source_workflow_revision,assigned_to,requested_by,requested_at,selling_price_iqd,engine_version,completed_by,completed_at,updated_at';
  let pendingQuery = admin.from('skylight_calculations').select(columns)
    .in('status', ['pending', 'draft']).order('requested_at').limit(500);
  let completedQuery = admin.from('skylight_calculations').select(columns)
    .eq('status', 'completed').order('completed_at', { ascending: false }).limit(100);
  if (auth.role === 'Project Engineer') {
    pendingQuery = pendingQuery.eq('assigned_to', auth.user.id);
    completedQuery = completedQuery.eq('assigned_to', auth.user.id);
  }
  const [pending, completed] = await Promise.all([pendingQuery, completedQuery]);
  if (pending.error || completed.error) return { response: skylightFailure(pending.error ?? completed.error!) };
  const jobs = [...pending.data, ...completed.data];
  if (!jobs.length) return { calculations: [], summary: { pending: 0, draft: 0, completed: 0, projects: 0 }, canAssign: managingRoles.includes(auth.role) };
  const ids = [...new Set(jobs.map(job => job.project_id))];
  const [projects, workflows] = await Promise.all([
    admin.from('projects').select('id,project_name,project_number,branch,project_engineer_id,archived_at,sales_status,additional_openings_state').in('id', ids),
    admin.from('sales_workflows').select('project_id,quotation,stage,signed_at,contract,evidence,accepted_at,accepted_by').in('project_id', ids),
  ]);
  if (projects.error || workflows.error) return { response: skylightJson({ error: 'Unable to load the engineer dashboard.' }, 503) };
  const projectMap = new Map(projects.data.map(project => [project.id, project]));
  const flowMap = new Map(workflows.data.map(flow => [flow.project_id, flow]));
  const calculations: SkylightDashboardItem[] = [];
  for (const job of jobs) {
    const project = projectMap.get(job.project_id), flow = flowMap.get(job.project_id);
    if (!project || project.archived_at || !flow
      || auth.role === 'Project Engineer' && (project.project_engineer_id !== auth.user.id || job.assigned_to !== auth.user.id)) continue;
    const target = quotationSkylight(flow.quotation, job.opening_id);
    if (!target || !sameSkylightOpening(job.opening_snapshot, target.openingSnapshot)) continue;
    if (job.status !== 'completed' && (!target.pending || skylightCalculationIsReadOnly(flow, project))) continue;
    calculations.push({ ...job, projectLabel: project.project_name || project.project_number,
      projectNumber: project.project_number, branch: project.branch,
      openingLabel: [target.opening.floor, target.opening.room].filter(Boolean).join(' · ') || 'Skylight' });
  }
  return {
    calculations,
    summary: {
      pending: calculations.filter(job => job.status === 'pending').length,
      draft: calculations.filter(job => job.status === 'draft').length,
      completed: calculations.filter(job => job.status === 'completed').length,
      projects: new Set(calculations.filter(job => job.status !== 'completed').map(job => job.project_id)).size,
    },
    canAssign: managingRoles.includes(auth.role),
  };
}

/** Only customer-facing skylight prices leave this boundary, never costing inputs. */
export async function loadSkylightProjectQuotation(access: SkylightProjectSession): Promise<SkylightProjectQuotation | { response: NextResponse }> {
  const { admin, project } = access;
  const [workflow, calculations, client] = await Promise.all([
    admin.from('sales_workflows').select('revision,quotation').eq('project_id', project.id).maybeSingle(),
    admin.from('skylight_calculations').select('id,opening_id,opening_snapshot,status,revision,request_cycle,reference_copy,selling_price_iqd,completed_at,requested_at')
      .eq('project_id', project.id).in('status', ['pending', 'draft', 'completed']),
    admin.from('clients').select('client_name,mobile').eq('id', project.client_id).maybeSingle(),
  ]);
  if (workflow.error || calculations.error || client.error) {
    return { response: skylightJson({ error: 'Unable to load skylight quotation.' }, 503) };
  }
  const quotation = record(workflow.data?.quotation);
  const lines = quotation?.lines;
  if (!quotation || !Array.isArray(lines) || !workflow.data) return { response: skylightJson({ error: 'No skylights are available for this quotation.' }, 404) };
  const jobs = new Map(calculations.data.map(job => [job.opening_id, job]));
  const items: SkylightProjectQuotation['items'] = [];
  const referenceCopies: { reference_copy?: number | null }[] = [];
  let pricedTotalIqd = 0;
  let issuedAt = typeof quotation.createdAt === 'string' ? quotation.createdAt : '';
  for (const value of lines) {
    const openingId = record(record(value)?.opening)?.id;
    if (typeof openingId !== 'string') continue;
    const target = quotationSkylight(quotation, openingId);
    if (!target) continue;
    const job = jobs.get(openingId);
    const matching = !!job && sameSkylightOpening(job.opening_snapshot, target.openingSnapshot);
    if (matching) referenceCopies.push(job);
    const complete = matching && job.status === 'completed';
    const unitPriceIqd = complete ? job.selling_price_iqd : null;
    const totalIqd = unitPriceIqd === null ? null : unitPriceIqd * (target.opening.quantity ?? 1);
    if (complete && (typeof unitPriceIqd !== 'number' || !Number.isSafeInteger(unitPriceIqd) || unitPriceIqd <= 0
      || typeof totalIqd !== 'number' || !Number.isSafeInteger(totalIqd) || totalIqd <= 0)) {
      return { response: skylightJson({ error: 'Unable to load skylight quotation.' }, 503) };
    }
    if (totalIqd !== null) pricedTotalIqd += totalIqd;
    if (!Number.isSafeInteger(pricedTotalIqd)) return { response: skylightJson({ error: 'Unable to load skylight quotation.' }, 503) };
    const completedAt = complete ? job.completed_at : null;
    if (completedAt && (!issuedAt || Date.parse(completedAt) > Date.parse(issuedAt))) issuedAt = completedAt;
    if (!issuedAt && job?.requested_at) issuedAt = job.requested_at;
    items.push({ calculationId: matching ? job.id : null, calculationRevision: matching ? job.revision : null,
      requestCycle: matching ? job.request_cycle : null,
      opening: target.opening, status: complete ? 'completed' : matching && job.status === 'draft' ? 'draft' : 'pending',
      unitPriceIqd, totalIqd, completedAt });
  }
  if (!items.length) return { response: skylightJson({ error: 'No skylights are available for this quotation.' }, 404) };
  return {
    ...skylightQuotationReference(project, referenceCopies, quotation.referenceCopy ?? 1), issuedAt: issuedAt || new Date().toISOString(), workflowRevision: workflow.data.revision,
    project: { id: project.id, name: project.project_name || project.project_number, number: project.project_number,
      ...(project.reference_scheme ? { reference_scheme: project.reference_scheme } : {}),
      address: project.address, branch: project.branch, governorate: project.governorate },
    client: { name: client.data?.client_name || project.project_name || project.project_number, mobile: client.data?.mobile ?? null },
    items, pricedTotalIqd, hasPendingPrices: items.some(item => item.status !== 'completed'),
  };
}
