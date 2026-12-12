import 'server-only';

import { NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth/adminServer';
import { createAdminClient } from '@/lib/supabase/admin';
import { getSupabaseConfig, hasSupabaseServiceRoleKey } from '@/lib/supabase/config';
import { assertSameOrigin, boundedBody, ChatError } from '@/lib/chat/server';
import { MAX_PROJECT_PDF_BYTES, type ProjectPdfFile } from './types';
import { ProjectPdfError } from './validation';

export const projectPdfHeaders = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
const readRoles = ['Admin', 'Sales Director', 'Company Owner', 'CEO', 'Branch Manager', 'Indoor Sales', 'Sales Manager', 'Project Engineer'] as const;
const uploadRoles: readonly string[] = ['Admin', 'Indoor Sales', 'Sales Manager', 'Project Engineer'];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const projectPdfBucket = 'project-attachments';
export type ProjectPdfSession = { admin: ReturnType<typeof createAdminClient>; actorId: string };
export type StoredProjectPdf = {
  id: string; project_id: string; file_name: string; file_type: string; file_size_bytes: number;
  storage_bucket: string; storage_path: string; uploaded_by: string | null; uploaded_by_name?: string | null;
  created_at: string; upload_status: 'uploading' | 'ready' | 'failed'; archived_at?: string | null;
};

export function projectPdfJson(value: unknown, status = 200) { return NextResponse.json(value, { status, headers: projectPdfHeaders }); }

export async function handleProjectPdf(action: () => Promise<Response>): Promise<Response> {
  try { return await action(); }
  catch (error) {
    if (error instanceof ProjectPdfError || error instanceof ChatError) return projectPdfJson({ error: error.message, code: error.code }, error.status);
    return projectPdfJson({ error: 'Project files are unavailable. Please try again.', code: 'unavailable' }, 503);
  }
}

export async function projectPdfSession(write = false): Promise<ProjectPdfSession> {
  const auth = await requireRole(readRoles);
  if (!auth.ok) throw new ProjectPdfError(auth.error, auth.status, auth.status === 401 ? 'unauthenticated' : 'forbidden');
  if (write && !uploadRoles.includes(auth.role)) throw new ProjectPdfError('You do not have permission to upload project files.', 403, 'forbidden');
  if (!hasSupabaseServiceRoleKey()) throw new ProjectPdfError('Project files are unavailable. Please try again.', 503, 'unavailable');
  return { admin: createAdminClient(auth.user.id), actorId: auth.user.id };
}

export function projectPdfId(value: string): string {
  if (!uuid.test(value)) throw new ProjectPdfError('Project file not found.', 404, 'not_found');
  return value.toLowerCase();
}

export function projectPdfRpcError(error: { code?: string }): never {
  if (error.code === '42501') throw new ProjectPdfError('You do not have permission to access this project file.', 403, 'forbidden');
  if (error.code === 'P0002') throw new ProjectPdfError('Project file not found.', 404, 'not_found');
  if (error.code === '40001' || error.code === '23505') throw new ProjectPdfError('The project file changed. Reload and try again.', 409, 'conflict');
  if (error.code?.startsWith('22')) throw new ProjectPdfError('The project file request is invalid.', 400, 'invalid_file');
  throw new ProjectPdfError('Project files are unavailable. Please try again.', 503, 'unavailable');
}

export async function projectPdfBody(request: Request): Promise<Record<string, unknown>> {
  assertSameOrigin(request);
  if (!request.headers.get('content-type')?.includes('application/json')) throw new ProjectPdfError('Expected a JSON request.', 400, 'invalid_request');
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(await boundedBody(request, 2048)));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid body');
    return value as Record<string, unknown>;
  } catch (error) {
    if (error instanceof ChatError) throw error;
    throw new ProjectPdfError('The project file request is invalid.', 400, 'invalid_request');
  }
}

export function storedProjectPdf(value: unknown, projectId: string, fileId?: string): StoredProjectPdf {
  const file = value as Partial<StoredProjectPdf> | null;
  if (!file || typeof file.id !== 'string' || !uuid.test(file.id) || file.project_id !== projectId
    || (fileId && file.id !== fileId) || file.storage_bucket !== projectPdfBucket
    || file.storage_path !== `${projectId}/project-pdfs/${file.id}.pdf`
    || file.file_type !== 'application/pdf' || typeof file.file_name !== 'string' || typeof file.created_at !== 'string'
    || typeof file.file_size_bytes !== 'number' || !Number.isSafeInteger(file.file_size_bytes) || file.file_size_bytes < 1 || file.file_size_bytes > MAX_PROJECT_PDF_BYTES
    || !['uploading', 'ready', 'failed'].includes(String(file.upload_status)) || file.archived_at) {
    throw new ProjectPdfError('Project file not found.', 404, 'not_found');
  }
  return file as StoredProjectPdf;
}

export function publicProjectPdf(file: StoredProjectPdf): ProjectPdfFile {
  return { id: file.id, name: file.file_name, bytes: file.file_size_bytes, mime: 'application/pdf', createdAt: file.created_at,
    uploadedBy: file.uploaded_by ?? null, uploadedByName: file.uploaded_by_name ?? null };
}

export function projectPdfStorageUrl(value: string): string {
  const url = new URL(value), expected = new URL(getSupabaseConfig().supabaseUrl);
  if (url.protocol !== 'https:' || url.origin !== expected.origin || !url.pathname.startsWith('/storage/v1/object/') || !url.searchParams.has('token')) {
    throw new ProjectPdfError('Private project file storage is unavailable.', 503, 'unavailable');
  }
  return url.toString();
}

export async function uploadedProjectPdfBytes(session: ProjectPdfSession, file: StoredProjectPdf): Promise<Uint8Array> {
  const signed = await session.admin.storage.from(projectPdfBucket).createSignedUrl(file.storage_path, 60);
  if (signed.error || !signed.data) throw new ProjectPdfError('The uploaded file is not ready. Please retry.', 503, 'upload_failed');
  const response = await fetch(projectPdfStorageUrl(signed.data.signedUrl), {
    headers: { 'Accept-Encoding': 'identity' }, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) { await response.body?.cancel(); throw new ProjectPdfError('The uploaded file is not ready. Please retry.', 503, 'upload_failed'); }
  return boundedBody(response, MAX_PROJECT_PDF_BYTES);
}
