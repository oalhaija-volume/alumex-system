import { ProjectPdfError, validateProjectPdfBytes } from '@/lib/project-files/validation';
import { handleProjectPdf, projectPdfBody, projectPdfId, projectPdfJson, projectPdfRpcError, projectPdfSession,
  publicProjectPdf, storedProjectPdf, uploadedProjectPdfBytes } from '@/lib/project-files/server';

export const runtime = 'nodejs';

export async function POST(request: Request, context: { params: Promise<{ projectId: string; fileId: string }> }) {
  return handleProjectPdf(async () => {
    const session = await projectPdfSession(true), params = await context.params;
    const projectId = projectPdfId(params.projectId), fileId = projectPdfId(params.fileId);
    await projectPdfBody(request);
    const access = await session.admin.rpc('get_project_pdf', { p_project: projectId, p_document: fileId, p_actor: session.actorId, p_write: true });
    if (access.error) projectPdfRpcError(access.error);
    const file = storedProjectPdf(access.data, projectId, fileId);
    if (file.upload_status === 'ready') return projectPdfJson({ file: publicProjectPdf(file) });
    if (file.upload_status !== 'uploading') throw new ProjectPdfError('This upload could not be verified. Choose the PDF again.', 409, 'conflict');
    try {
      const bytes = await uploadedProjectPdfBytes(session, file);
      if (bytes.length !== file.file_size_bytes) throw new ProjectPdfError('The uploaded file size does not match the selected file.');
      await validateProjectPdfBytes(bytes);
    } catch (error) {
      if ((error instanceof ProjectPdfError && error.code === 'invalid_file') || (error instanceof Error && 'status' in error && error.status === 413)) {
        await session.admin.rpc('fail_project_pdf', { p_project: projectId, p_document: fileId, p_actor: session.actorId });
      }
      throw error;
    }
    // This transaction rechecks the current branch/engineer assignment while
    // holding the project lock, after potentially expensive file verification.
    const result = await session.admin.rpc('finalize_project_pdf', { p_project: projectId, p_document: fileId,
      p_actor: session.actorId, p_bytes: file.file_size_bytes });
    if (result.error) projectPdfRpcError(result.error);
    return projectPdfJson({ file: publicProjectPdf(storedProjectPdf(result.data, projectId, fileId)) });
  });
}
