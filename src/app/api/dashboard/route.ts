import { NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth/adminServer';
import { appRoles } from '@/lib/auth/roles';
import { createAdminClient } from '@/lib/supabase/admin';
import { canAccessProjectRow, projectBranchesForActor } from '@/lib/auth/projectBranchAccess';
import { outdoorProjectFilter } from '@/lib/auth/outdoorTeams';

export async function GET() {
  const auth = await requireRole(appRoles);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  if (auth.role === 'Project Engineer') return NextResponse.json({ error: 'Use the engineering dashboard for your assigned skylight requests.' }, { status: 403 });
  // The employee overview contains project status and creation metadata only. Contacts and commercial details
  // stay in the sales workspace behind its own role and project checks.
  const admin = createAdminClient();
  let query = admin.from('projects')
    .select('id,branch,measurement_branch,measurement_exception_employee_id,measurement_exception_assignment_id,measurement_exception_reason,archived_at,governorate,governorate_office,project_name,project_number,structure_readiness,sales_status,status,workflow_status,created_at,project_date,created_by,measurement_assignment_id,assigned_outdoor_sales_id,updated_at,measurement_delayed,client_cancelled_at')
    .is('archived_at', null).order('updated_at', { ascending: false });
  if (auth.role === 'Outdoor Sales') {
    query = query.or(outdoorProjectFilter({id:auth.user.id,role:auth.role,outdoorTeamMemberIds:auth.outdoorTeamMemberIds}));
  }
  const actor = { id: auth.user.id, role: auth.role, branch: auth.profile?.branch, indoorOwnKarkhProjects: auth.profile?.indoor_own_karkh_projects === true, outdoorRotationStartBranch: auth.profile?.outdoor_rotation_start_branch, outdoorTeamMemberIds: auth.outdoorTeamMemberIds };
  const branches = projectBranchesForActor(actor);
  if (branches !== null && auth.role !== 'Outdoor Sales') {
    // Historic Najaf projects may still be stored under Governorates. The row
    // guard below checks their geography before any project data is returned.
    query = query.in('branch', branches.includes('Najaf') ? [...branches, 'Governorates'] : branches);
  }
  const { data, error } = await query;
  if (error) return NextResponse.json({ error: 'Unable to load project stages.' }, { status: 500 });
  let projects = (data ?? []).filter(project => canAccessProjectRow(actor, project));
  if (['Operations Manager', 'Project Manager'].includes(auth.role) && projects.length) {
    // This service-role query bypasses RLS. Operations only receives signed
    // work released by Finance through a payment or authorized exception.
    const projectIds = projects.map(project => project.id);
    const [receipts, ledger, exceptions, pending, completions, workflows] = await Promise.all([
      admin.from('finance_first_payments').select('project_id,amount,confirmed_at').in('project_id', projectIds),
      admin.from('finance_project_payments').select('project_id,amount,confirmed_at').in('project_id', projectIds),
      admin.from('finance_first_payment_exceptions').select('project_id,contract_number,recorded_at').in('project_id', projectIds),
      admin.from('finance_payment_exception_requests').select('project_id').in('project_id', projectIds).eq('status', 'pending'),
      admin.from('operations_project_completions').select('project_id').in('project_id', projectIds),
      admin.from('sales_workflows').select('project_id,contract_number:contract->>number').in('project_id', projectIds)
        .eq('stage', 'operations').not('signed_at', 'is', null).not('contract', 'is', null).neq('contract', 'null'),
    ]);
    if (receipts.error || ledger.error || exceptions.error || pending.error || completions.error || workflows.error) {
      return NextResponse.json({ error: 'Unable to verify Finance project handovers.' }, { status: 500 });
    }
    const paidProjectIds = new Set([...(receipts.data ?? []),...(ledger.data ?? [])].filter(receipt => {
      const amount = Number(receipt.amount);
      return Number.isFinite(amount) && amount > 0 && typeof receipt.confirmed_at === 'string'
        && Number.isFinite(Date.parse(receipt.confirmed_at));
    }).map(receipt => receipt.project_id));
    const releasedProjectIds = new Set((workflows.data ?? []).map(workflow => workflow.project_id));
    const exceptedProjectIds = new Set((exceptions.data ?? []).filter(exception => Number.isFinite(Date.parse(exception.recorded_at))
      && (workflows.data ?? []).some(workflow => workflow.project_id === exception.project_id && workflow.contract_number === exception.contract_number)).map(exception => exception.project_id));
    const pendingProjectIds = new Set((pending.data ?? []).map(request => request.project_id));
    const completedProjectIds = new Set((completions.data ?? []).map(completion => completion.project_id));
    projects = projects.filter(project => (paidProjectIds.has(project.id) || exceptedProjectIds.has(project.id))
      && releasedProjectIds.has(project.id) && !pendingProjectIds.has(project.id) && !completedProjectIds.has(project.id));
  }
  const creatorIds = [...new Set(projects.map(project => project.created_by).filter((id): id is string => !!id))];
  const creators = creatorIds.length ? await admin.from('profiles').select('id,full_name,username').in('id', creatorIds) : { data: [], error: null };
  if (creators.error) return NextResponse.json({ error: 'Unable to load employee names.' }, { status: 500 });
  const names = new Map((creators.data ?? []).map(employee => [employee.id, employee.full_name ?? employee.username ?? 'Employee']));
  return NextResponse.json({ projects: projects.map(project => ({ ...project, registeredBy: names.get(project.created_by ?? '') ?? 'Employee' })) }, { headers: { 'Cache-Control': 'no-store' } });
}
