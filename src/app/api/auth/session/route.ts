import { NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth/adminServer';
import { appRoles } from '@/lib/auth/roles';

/** Identity only: all active roles can verify their live connection. */
export async function GET() {
  const auth = await requireRole(appRoles, { allowFinance: true });
  const headers = { 'Cache-Control': 'private, no-store' };
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status, headers });
  return NextResponse.json({ actor: {
    id: auth.user.id,
    name: auth.profile?.full_name ?? auth.profile?.username ?? 'Employee',
    role: auth.role,
    branch: auth.profile?.branch ?? null,
    indoorOwnKarkhProjects: auth.profile?.indoor_own_karkh_projects === true,
    outdoorRotationStartBranch: auth.role === 'Outdoor Sales' ? auth.profile?.outdoor_rotation_start_branch ?? null : null,
    outdoorTeamMemberIds: auth.outdoorTeamMemberIds,
  } }, { headers });
}
