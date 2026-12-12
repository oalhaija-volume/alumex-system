import { ProjectPdfError } from '@/lib/project-files/validation';
import { handleProjectPdf, projectPdfBucket, projectPdfHeaders, projectPdfId, projectPdfRpcError, projectPdfSession,
  projectPdfStorageUrl, storedProjectPdf } from '@/lib/project-files/server';

export const runtime = 'nodejs';

export async function GET(_request: Request, context: { params: Promise<{ projectId: string; fileId: string }> }) {
  return handleProjectPdf(async () => {
    const session = await projectPdfSession(), params = await context.params;
    const projectId = projectPdfId(params.projectId), fileId = projectPdfId(params.fileId);
    const access = await session.admin.rpc('get_project_pdf', { p_project: projectId, p_document: fileId, p_actor: session.actorId, p_write: false });
    if (access.error) projectPdfRpcError(access.error);
    const file = storedProjectPdf(access.data, projectId, fileId);
    if (file.upload_status !== 'ready') throw new ProjectPdfError('Project file not found.', 404, 'not_found');
    const signed = await session.admin.storage.from(projectPdfBucket).createSignedUrl(file.storage_path, 60, { download: file.file_name });
    if (signed.error || !signed.data) throw new ProjectPdfError('The project file is unavailable. Please retry.', 503, 'unavailable');
    return new Response(null, { status: 307, headers: { ...projectPdfHeaders, Location: projectPdfStorageUrl(signed.data.signedUrl) } });
  });
}
