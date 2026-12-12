import { MAX_PROJECT_PDF_BYTES } from './types';

export class ProjectPdfError extends Error {
  constructor(message: string, public status = 400, public code = 'invalid_file') { super(message); }
}

export function safeProjectPdfName(value: unknown): string {
  if (typeof value !== 'string' || value.length > 512) throw new ProjectPdfError('Choose a PDF file.');
  const basename = value.normalize('NFC').split(/[\\/]/).at(-1)?.trim() ?? '';
  if (!/\.pdf$/i.test(basename)) throw new ProjectPdfError('Choose a PDF file.');
  const stem = basename.slice(0, -4).replace(/[\p{Cc}\p{Cf}\u2028\u2029<>:"|?*]/gu, '_').replace(/^[.\s]+|[.\s]+$/g, '');
  if (!stem) throw new ProjectPdfError('Choose a PDF file with a valid name.');
  return Array.from(stem).slice(0, 150).join('') + '.pdf';
}

export function validateProjectPdfReservation(value: unknown): { name: string; bytes: number } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ProjectPdfError('Choose a PDF file.');
  const input = value as Record<string, unknown>;
  const name = safeProjectPdfName(input.name);
  if (typeof input.bytes !== 'number' || !Number.isSafeInteger(input.bytes) || input.bytes < 1) throw new ProjectPdfError('Choose a non-empty PDF file.');
  if (input.bytes > MAX_PROJECT_PDF_BYTES) throw new ProjectPdfError('Choose a PDF no larger than 25 MB.', 413, 'too_large');
  if (input.mime !== undefined && input.mime !== '' && input.mime !== 'application/pdf') throw new ProjectPdfError('Choose a PDF file.');
  return { name, bytes: input.bytes };
}

export async function validateProjectPdfBytes(bytes: Uint8Array): Promise<void> {
  if (!bytes.length) throw new ProjectPdfError('Choose a non-empty PDF file.');
  if (bytes.length > MAX_PROJECT_PDF_BYTES) throw new ProjectPdfError('Choose a PDF no larger than 25 MB.', 413, 'too_large');
  if (new TextDecoder().decode(bytes.subarray(0, 5)) !== '%PDF-') throw new ProjectPdfError('Use a readable, unprotected PDF with at least one page.');
  try {
    const { PDFDocument } = await import('pdf-lib');
    const document = await PDFDocument.load(bytes, { ignoreEncryption: false, updateMetadata: false });
    if (document.isEncrypted || document.getPageCount() < 1) throw new Error('Invalid PDF');
  } catch {
    throw new ProjectPdfError('Use a readable, unprotected PDF with at least one page.');
  }
}
