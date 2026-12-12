"use client";

import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useI18n } from '@/components/i18n/I18nProvider';
import type { ProjectPdfFile } from '@/lib/project-files/types';

type ProjectFiles = { files: ProjectPdfFile[]; canUpload: boolean; maxBytes: number };
type UploadReservation = { file: ProjectPdfFile; uploadUrl: string };
type UploadPhase = '' | 'Starting upload…' | 'Uploading PDF…' | 'Checking PDF…';

class FileRequestError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) { super(message); }
}

async function readResponse<T>(response: Response): Promise<T> {
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error = body && typeof body === 'object' ? body as Record<string, unknown> : null;
    throw new FileRequestError(typeof error?.error === 'string' ? error.error : 'Unable to load project PDFs.',
      response.status, typeof error?.code === 'string' ? error.code : undefined);
  }
  return body as T;
}

export function ProjectPdfAttachments({ projectId }: { projectId: string }) {
  const { term, errorMessage, formatDateTime, formatNumber } = useI18n();
  const [resource, setResource] = useState<{ projectId: string; value: ProjectFiles } | null>(null);
  const [hidden, setHidden] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<File | null>(null);
  const [phase, setPhase] = useState<UploadPhase>('');
  const [uploaded, setUploaded] = useState(false);
  const [pendingCompletion, setPendingCompletion] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const generation = useRef(0);
  const formatError = useRef(errorMessage);
  const listRequest = useRef<AbortController | null>(null);
  const uploadRequest = useRef<AbortController | null>(null);
  const labelId = useId();
  const inputId = useId();
  const path = `/api/projects/${encodeURIComponent(projectId)}/files`;
  const data = resource?.projectId === projectId ? resource.value : null;

  useEffect(() => { formatError.current = errorMessage; }, [errorMessage]);

  const load = useCallback(async () => {
    listRequest.current?.abort();
    const controller = new AbortController();
    listRequest.current = controller;
    try {
      const response = await fetch(path, { cache: 'no-store', signal: controller.signal });
      if ([401, 403, 404].includes(response.status)) {
        if (!controller.signal.aborted) { setHidden(true); setResource(null); }
        return;
      }
      const result = await readResponse<ProjectFiles>(response);
      if (!result || !Array.isArray(result.files) || typeof result.canUpload !== 'boolean'
        || !Number.isSafeInteger(result.maxBytes) || result.maxBytes <= 0) throw new Error('Unable to load project PDFs.');
      if (!controller.signal.aborted) { setResource({ projectId, value: result }); setHidden(false); setError(''); }
    } catch (cause) {
      if (!controller.signal.aborted) setError(formatError.current(cause instanceof Error ? cause.message : 'Unable to load project PDFs.'));
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [path, projectId]);

  useEffect(() => {
    const epoch = ++generation.current;
    queueMicrotask(() => { if (generation.current === epoch) void load(); });
    return () => { generation.current = epoch + 1; listRequest.current?.abort(); uploadRequest.current?.abort(); };
  }, [load]);

  const fileSize = (bytes: number) => bytes >= 1024 * 1024
    ? `${formatNumber(Number((bytes / (1024 * 1024)).toFixed(2)))} ${term('MB')}`
    : `${formatNumber(Math.max(1, Math.ceil(bytes / 1024)))} ${term('KB')}`;

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!data?.canUpload || loading || phase || !selected) return;
    setUploaded(false); setError('');
    if (!/\.pdf$/i.test(selected.name)) { setError(term('Choose a PDF file.')); return; }
    if (!selected.size || selected.size > data.maxBytes) {
      setError(term('Choose a PDF file no larger than {size} MB.', { size: formatNumber(data.maxBytes / (1024 * 1024)) }));
      return;
    }
    const epoch = generation.current;
    const controller = new AbortController();
    uploadRequest.current = controller;
    let fileId = pendingCompletion;
    try {
      if (!fileId) {
        setPhase('Starting upload…');
        const reservation = await readResponse<UploadReservation>(await fetch(path, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
          body: JSON.stringify({ name: selected.name, bytes: selected.size, mime: 'application/pdf' }),
        }));
        if (epoch !== generation.current) return;
        fileId = reservation.file.id;
        setPhase('Uploading PDF…');
        const response = await fetch(reservation.uploadUrl, {
          method: 'PUT', headers: { 'Content-Type': 'application/pdf', 'x-upsert': 'false' }, body: selected,
          credentials: 'omit', referrerPolicy: 'no-referrer', signal: controller.signal,
        });
        if (!response.ok) throw new Error('Unable to upload the PDF. Please try again.');
        if (epoch !== generation.current) return;
        setPendingCompletion(fileId);
      }
      setPhase('Checking PDF…');
      const result = await readResponse<{ file: ProjectPdfFile }>(await fetch(`${path}/${encodeURIComponent(fileId)}/complete`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', signal: controller.signal,
      }));
      if (epoch !== generation.current) return;
      setResource(current => current?.projectId === projectId ? { ...current, value: { ...current.value,
        files: [result.file, ...current.value.files.filter(file => file.id !== result.file.id)],
      } } : current);
      setPendingCompletion(null); setSelected(null); setUploaded(true);
      if (input.current) input.current.value = '';
    } catch (cause) {
      if (epoch !== generation.current || controller.signal.aborted) return;
      if (cause instanceof FileRequestError && [401, 403, 404].includes(cause.status)) {
        setHidden(false); setResource(null); setSelected(null); setPendingCompletion(null);
        if (input.current) input.current.value = '';
      }
      if (cause instanceof FileRequestError && [400, 409, 413, 415, 422].includes(cause.status)) setPendingCompletion(null);
      setError(errorMessage(cause instanceof Error ? cause.message : 'Unable to upload the PDF. Please try again.'));
    } finally {
      if (epoch === generation.current) setPhase('');
    }
  }

  if (hidden || (!data && !error)) return null;
  return <section aria-labelledby={labelId} data-project-pdf-files className="my-5 min-w-0 rounded-lg border border-slate-200 bg-white p-4 sm:p-5 print:hidden">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 id={labelId} className="font-semibold text-slate-900">{term('Project PDFs')}</h2>
      <button type="button" disabled={loading || !!phase} onClick={() => { setLoading(true); void load(); }} className="min-h-11 rounded-md px-3 text-sm font-semibold text-blue-700 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 disabled:opacity-50">{term(loading ? 'Loading…' : 'Refresh files')}</button>
    </div>
    {error && <p role="alert" className="mt-3 break-words text-sm text-red-700">{error}</p>}
    {uploaded && <p role="status" className="mt-3 text-sm font-medium text-green-800">{term('PDF uploaded.')}</p>}
    {data?.canUpload && <form aria-label={term('Upload project PDF')} className="mt-4 border-t border-slate-100 pt-4" onSubmit={event => void upload(event)}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="min-w-0 flex-1"><label htmlFor={inputId} className="block text-sm font-medium text-slate-800">{term('PDF file')}</label>
          <input ref={input} id={inputId} type="file" accept=".pdf,application/pdf" required disabled={loading || !!phase} aria-describedby={`${inputId}-help`} onChange={event => {
            setSelected(event.target.files?.[0] ?? null); setPendingCompletion(null); setUploaded(false); setError('');
          }} className="mt-2 block min-h-11 w-full min-w-0 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 file:me-3 file:rounded file:border-0 file:bg-slate-100 file:px-3 file:py-1 file:text-sm file:font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 disabled:opacity-50"/>
          <p id={`${inputId}-help`} className="mt-2 text-xs leading-5 text-slate-500">{term('PDF files only, up to {size} MB.', { size: formatNumber(data.maxBytes / (1024 * 1024)) })}</p>
        </div>
        <button type="submit" disabled={loading || !!phase || !selected} className="min-h-11 shrink-0 rounded-md bg-blue-700 px-4 py-3 text-sm font-semibold text-white hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 disabled:cursor-not-allowed disabled:opacity-50">{term(phase || (pendingCompletion ? 'Retry verification' : 'Upload PDF'))}</button>
      </div>
      {phase && <p role="status" className="mt-3 text-sm text-blue-800">{term(phase)}</p>}
    </form>}
    {data && (data.files.length ? <ul aria-label={term('Project PDFs')} className="mt-4 divide-y divide-slate-100 border-t border-slate-100">
      {data.files.map(file => <li key={file.id} className="flex min-w-0 flex-col gap-2 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0"><p dir="auto" className="break-words text-sm font-semibold text-slate-900 [overflow-wrap:anywhere]">{file.name}</p>
          <p className="mt-1 text-xs leading-5 text-slate-500">{fileSize(file.bytes)} · <bdi>{file.uploadedByName ?? term('Employee')}</bdi> · {formatDateTime(file.createdAt)}</p>
        </div>
        <a href={`${path}/${encodeURIComponent(file.id)}`} target="_blank" rel="noopener noreferrer" aria-label={term('Download {name}', { name: file.name })} className="inline-flex min-h-11 shrink-0 items-center rounded-md border border-slate-300 px-3 py-2 text-sm font-semibold text-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700">{term('Download PDF')}</a>
      </li>)}
    </ul> : <p className="mt-4 text-sm text-slate-500">{term('No PDF files uploaded yet.')}</p>)}
  </section>;
}
