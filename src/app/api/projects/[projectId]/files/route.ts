import { randomUUID } from 'node:crypto';
import { MAX_PROJECT_PDF_BYTES, type ProjectPdfFilesResponse } from '@/lib/project-files/types';
import { ProjectPdfError, validateProjectPdfReservation } from '@/lib/project-files/validation';
import { handleProjectPdf, projectPdfBody, projectPdfBucket, projectPdfId, projectPdfJson, projectPdfRpcError, projectPdfSession,
  projectPdfStorageUrl, publicProjectPdf, storedProjectPdf } from '@/lib/project-files/server';

export const runtime = 'nodejs';

export async function GET(_request: Request, context: { params: Promise<{ projectId: string }> }) {
  return handleProjectPdf(async () => {
    const session = await projectPdfSession(), projectId = projectPdfId((await context.params).projectId);
    const result = await session.admin.rpc('list_project_pdfs', { p_project: projectId, p_actor: session.actorId });
    if (result.error) projectPdfRpcError(result.error);
    const list = result.data as unknown as ProjectPdfFilesResponse | null;
    if (!list || !Array.isArray(list.files) || typeof list.canUpload !== 'boolean') throw new ProjectPdfError('Project files are unavailable. Please try again.', 503, 'unavailable');
    return projectPdfJson({ files: list.files, canUpload: list.canUpload, maxBytes: MAX_PROJECT_PDF_BYTES });
  });
}

export async function POST(request: Request, context: { params: Promise<{ projectId: string }> }) {
  return handleProjectPdf(async () => {
    const session = await projectPdfSession(true), projectId = projectPdfId((await context.params).projectId);
    const input = validateProjectPdfReservation(await projectPdfBody(request));
    const reserved = await session.admin.rpc('reserve_project_pdf', { p_project: projectId, p_actor: session.actorId,
      p_document: randomUUID(), p_name: input.name, p_bytes: input.bytes });
    if (reserved.error) projectPdfRpcError(reserved.error);
    const file = storedProjectPdf(reserved.data, projectId);
    const signed = await session.admin.storage.from(projectPdfBucket).createSignedUploadUrl(file.storage_path, { upsert: false });
    if (signed.error || !signed.data) {
      // Keep the reservation and any late uploaded bytes. Existing files are
      // never removed or replaced by this feature.
      await session.admin.rpc('fail_project_pdf', { p_project: projectId, p_document: file.id, p_actor: session.actorId });
      return projectPdfJson({ error: 'The upload could not start. Please retry.', code: 'upload_failed' }, 503);
    }
    return projectPdfJson({ file: publicProjectPdf(file), uploadUrl: projectPdfStorageUrl(signed.data.signedUrl) }, 201);
  });
}
