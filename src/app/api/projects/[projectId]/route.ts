import { NextResponse } from 'next/server';
import { loadOverviewOpeningCapture, loadOverviewReportPhoto, loadProjectOverview, overviewHeaders, overviewUuid, projectOverviewAccess, ProjectOverviewLoadError } from '@/lib/workflow/projectOverviewServer';
import { projectOverviewSections, type ProjectOverviewSection } from '@/lib/workflow/projectOverview';
import { canViewProjectCommercialDocuments } from '@/lib/auth/permissions';

export async function GET(request: Request, { params }: { params: Promise<{ projectId: string }> }) {
 const { projectId } = await params;
 const access = await projectOverviewAccess(projectId);
 if (access.response) return access.response;
 const headers = { ...overviewHeaders, 'X-Alumex-Actor': access.auth.user.id };
 const query = new URL(request.url).searchParams;
 if (!canViewProjectCommercialDocuments(access.auth.role) && ['quotation', 'contract'].includes(query.get('section') ?? '')) {
  return NextResponse.json({ error: 'You do not have permission to view commercial documents.' }, { status: 403, headers });
 }
 if (query.has('opening')) {
  const openingId = query.get('opening') ?? '';
  if (!overviewUuid.test(openingId) || query.has('report') || query.has('download')) return NextResponse.json({ error: 'Project not found.' }, { status: 404, headers });
  const result = await loadOverviewOpeningCapture(access.admin, projectId, openingId);
  return result.response ?? NextResponse.json(result.capture, { headers });
 }
 if (query.has('report')) {
  const reportId = query.get('report') ?? '';
  if (!overviewUuid.test(reportId) || query.has('download')) return NextResponse.json({ error: 'Measurement report not found.' }, { status: 404, headers });
  const result = await loadOverviewReportPhoto(access.admin, projectId, reportId);
  return result.response ?? NextResponse.json({ photo: result.photo }, { headers });
 }
 if (query.has('download')) {
  if (query.get('download') !== 'signed') return NextResponse.json({ error: 'Signed file not found.' }, { status: 404, headers });
  return NextResponse.json({ error: 'Printed contract copies are issued by Finance after confirming the first payment.' }, { status: 403, headers });
 }
 try {
  const section = query.get('section') ?? 'overview';
  if (!projectOverviewSections.includes(section as ProjectOverviewSection)) return NextResponse.json({ error: 'Project not found.' }, { status: 404, headers });
  return NextResponse.json(await loadProjectOverview(access, section as ProjectOverviewSection, !query.has('section')), { headers });
 } catch (error) {
  return NextResponse.json({ error: error instanceof ProjectOverviewLoadError ? error.message : 'Unable to load project details.' }, { status: 500, headers });
 }
}
