import type { createAdminClient } from '@/lib/supabase/admin';
import type { Json } from '@/lib/supabase/database.types';
import { measurementDelayReasons, type MeasurementDelayReason } from '@/lib/measurements/measurementDelay';
import { canAccessProjectRow, projectBranchesForActor } from '@/lib/auth/projectBranchAccess';
import { canAccessOutdoorProject, outdoorProjectFilter } from '@/lib/auth/outdoorTeams';
import { projectRegistrationTimestamp } from '@/lib/workflow/projectDate';

type Admin = ReturnType<typeof createAdminClient>;
type Actor = { id: string; role: string; branch?: string | null; indoorOwnKarkhProjects?: boolean; outdoorRotationStartBranch?: 'Karkh' | 'Rasafa' | null; outdoorTeamMemberIds?: string[] };

export const workspaceProjectColumns = 'id,additional_openings_state,additional_openings_original_ids,building_type,branch,measurement_branch,measurement_exception_employee_id,measurement_exception_assignment_id,measurement_exception_reason,archived_at,governorate,governorate_office,project_name,project_number,reference_scheme,address,location_latitude,location_longitude,client_id,structure_readiness,sales_status,status,workflow_status,next_follow_up_at,follow_up_type,follow_up_detail,follow_up_owner_id,created_by,created_at,project_date,updated_at,project_notes,readiness_note,measurement_delayed,measurement_delay_reason,measurement_delay_note,measurement_delayed_at,measurement_delayed_by,client_cancellation_note,client_cancelled_at,client_cancelled_by,assigned_outdoor_sales_id,measurement_assignment_id,original_creator_role,legacy_outdoor_sales_id' as const;

export const measurementHistoryActions = ['delay-measurements', 'assign-measurements', 'ready', 'request-openings', 'resume-measurements', 'finish'] as const;
export type MeasurementHistoryAction = typeof measurementHistoryActions[number];
export type MeasurementAttempt = {
  id: string;
  projectId: string;
  action: MeasurementHistoryAction;
  reason: MeasurementDelayReason | null;
  note: string;
  recordedAt: string;
  recordedBy: string;
  recordedById: string;
  assignedOutdoorSales: string | null;
};

export function isHistoricalProject(project: { created_by: string | null; assigned_outdoor_sales_id: string | null }, actor: Actor) {
  return actor.role === 'Outdoor Sales' && !canAccessOutdoorProject(project, actor);
}

// Keep relationship queries below URL and response row limits even when an
// employee's project history spans many months.
export async function loadWorkspaceRows<T, E>(
  ids: string[],
  load: (batch: string[], offset: number) => PromiseLike<{ data: T[] | null; error: E | null }>,
): Promise<{ data: T[]; error: E | null }> {
  const rows: T[] = [];
  const uniqueIds = [...new Set(ids)];
  for (let start = 0; start < uniqueIds.length; start += 100) {
    for (let offset = 0; ; offset += 1000) {
      const result = await load(uniqueIds.slice(start, start + 100), offset);
      if (result.error) return { data: [], error: result.error };
      const page = result.data ?? [];
      rows.push(...page);
      if (page.length < 1000) break;
    }
  }
  return { data: rows, error: null };
}

export async function loadWorkspaceProjects(admin: Admin, actor: Actor, projectId?: string) {
  const branches = projectBranchesForActor(actor);
  const projectPage = (offset: number) => {
    let query = admin.from('projects').select(workspaceProjectColumns)
      .is('archived_at', null).order('created_at', { ascending: false }).order('id').range(offset, offset + 999);
    if (projectId) query = query.eq('id', projectId);
    if (actor.role === 'Outdoor Sales') query = query.or(outdoorProjectFilter(actor, true));
    // Legacy Governorates rows can still represent Najaf geographically.
    if (branches !== null && actor.role !== 'Outdoor Sales') query = branches.includes('Najaf')
      ? query.in('branch', [...branches, 'Governorates']) : query.in('branch', branches);
    return query;
  };
  const result = await projectPage(0);
  if (result.error || !result.data) return result;
  for (let offset = 1000; result.data.length === offset; offset += 1000) {
    const page = await projectPage(offset);
    if (page.error) return { ...result, data: null, error: page.error };
    result.data.push(...page.data);
    if (page.data.length < 1000) break;
  }
  if (result.data) result.data = result.data.filter(project => canAccessProjectRow(actor, project))
    .sort((a, b) => projectRegistrationTimestamp(b) - projectRegistrationTimestamp(a));
  if (result.error || actor.role !== 'Outdoor Sales') return result;

  // A reassigned task remains in its previous visitor's read-only log. This
  // does not change project RLS or grant access to measurement write endpoints.
  const previousIds = new Set<string>();
  for (let offset = 0; ; offset += 1000) {
    let previousQuery = admin.from('field_sync_receipts').select('project_id')
      .eq('actor_id', actor.id).in('action', ['delay-measurements', 'finish'])
      .order('operation_id').range(offset, offset + 999);
    if (projectId) previousQuery = previousQuery.eq('project_id', projectId);
    const previous = await previousQuery;
    if (previous.error) return { ...result, data: null, error: previous.error };
    for (const row of previous.data) previousIds.add(row.project_id);
    if (previous.data.length < 1000) break;
  }
  for (const project of result.data) previousIds.delete(project.id);
  const ids = [...previousIds];
  for (let offset = 0; offset < ids.length; offset += 100) {
    let previousQuery = admin.from('projects').select(workspaceProjectColumns).is('archived_at', null).in('id', ids.slice(offset, offset + 100));
    if (branches !== null && actor.role !== 'Outdoor Sales') previousQuery = previousQuery.in('branch', branches);
    const previous = await previousQuery;
    if (previous.error) return { ...result, data: null, error: previous.error };
    result.data.push(...previous.data.filter(project => canAccessProjectRow(actor, project)));
  }
  result.data.sort((a, b) => projectRegistrationTimestamp(b) - projectRegistrationTimestamp(a));
  return result;
}

type Receipt = { operation_id: string; project_id: string; actor_id: string; action: string; recorded_at: string; result: Json };

export function measurementAttemptFromReceipt(row: Receipt, recordedBy: string): MeasurementAttempt {
  const value = row.result && typeof row.result === 'object' && !Array.isArray(row.result) ? row.result : {};
  const reason = measurementDelayReasons.find(reason => reason === value.measurement_delay_reason) ?? 'client_delay';
  return {
    id: row.operation_id,
    projectId: row.project_id,
    action: row.action as MeasurementHistoryAction,
    reason: row.action === 'delay-measurements' ? reason : null,
    note: row.action === 'delay-measurements' && typeof value.measurement_delay_note === 'string' ? value.measurement_delay_note : '',
    recordedAt: row.recorded_at,
    recordedBy,
    recordedById: row.actor_id,
    assignedOutdoorSales: typeof value.assignedOutdoorSales === 'string' ? value.assignedOutdoorSales : null,
  };
}

export async function loadMeasurementAttempts(admin: Admin, projectIds: string[]) {
  const rows: Receipt[] = [];
  for (let start = 0; start < projectIds.length; start += 100) {
    for (let offset = 0; ; offset += 1000) {
      const result = await admin.from('field_sync_receipts')
        .select('operation_id,project_id,actor_id,action,recorded_at,result')
        .in('project_id', projectIds.slice(start, start + 100)).in('action', [...measurementHistoryActions])
        .order('recorded_at', { ascending: false }).order('operation_id').range(offset, offset + 999);
      if (result.error) return { data: null, error: result.error };
      rows.push(...result.data);
      if (result.data.length < 1000) break;
    }
  }
  const actorIds = [...new Set(rows.map(row => row.actor_id))];
  const people = new Map<string, string>();
  for (let offset = 0; offset < actorIds.length; offset += 100) {
    const result = await admin.from('profiles').select('id,full_name,username').in('id', actorIds.slice(offset, offset + 100));
    if (result.error) return { data: null, error: result.error };
    for (const person of result.data) people.set(person.id, person.full_name ?? person.username ?? 'Employee');
  }
  const attempts = new Map<string, MeasurementAttempt[]>();
  for (const row of rows) {
    const entries = attempts.get(row.project_id) ?? [];
    entries.push(measurementAttemptFromReceipt(row, people.get(row.actor_id) ?? 'Employee'));
    attempts.set(row.project_id, entries);
  }
  return { data: attempts, error: null };
}
