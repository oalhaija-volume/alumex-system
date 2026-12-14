import { NextResponse } from 'next/server';
import { canEditClientPhone, normalizeClientPhone, normalizeClientPhoneUpdate } from '@/lib/clients/phone';
import { salesProject } from '@/lib/workflow/access';

const headers = { 'Cache-Control': 'private, no-store' };

export async function PATCH(request: Request, { params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  const access = await salesProject(projectId, true);
  if (access.response) return access.response;
  if (!canEditClientPhone(access.project, { id: access.auth.user.id, role: access.auth.role, branch: access.auth.profile?.branch, indoorOwnKarkhProjects: access.auth.profile?.indoor_own_karkh_projects === true })) {
    return NextResponse.json({ error: 'Only Admin, Indoor Sales and Sales Managers can change client phone numbers.' }, { status: 403, headers });
  }
  const body: unknown = await request.json().catch(() => null);
  let payload: { mobile: string };
  try {
    payload = normalizeClientPhone(body);
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400, headers });
  }
  const expectedMobile = (body as Record<string, unknown>).expectedMobile;
  if (expectedMobile !== null && typeof expectedMobile !== 'string') {
    return NextResponse.json({ error: 'Reload the projects before changing the client phone number.' }, { status: 400, headers });
  }
  const result = await access.admin.rpc('update_project_client_phone', {
    p_project: projectId,
    p_actor: access.auth.user.id,
    p_mobile: payload.mobile,
    p_expected_mobile: expectedMobile,
  });
  if (result.error) {
    if (result.error.code === 'PGRST202' || result.error.code === '42883') {
      return NextResponse.json({ error: 'Client phone editing is not available yet. Please contact Admin.' }, { status: 503, headers });
    }
    const status = result.error.code === '42501' ? 403 : result.error.code === '22023' ? 400
      : result.error.code === '40001' ? 409 : result.error.code === 'P0002' ? 404 : 500;
    return NextResponse.json({ error: status === 500 ? 'Unable to complete this action. Please try again or contact the administrator.' : result.error.message }, { status, headers });
  }
  try {
    return NextResponse.json({ ok: true, ...normalizeClientPhoneUpdate(result.data) }, { headers });
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 503, headers });
  }
}
