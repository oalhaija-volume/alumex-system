import 'server-only';

import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { hasSupabaseConfig } from '@/lib/supabase/config';

export const chatHeaders = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
export const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MAX_UPLOAD_REQUEST = 4 * 1024 * 1024;

export class ChatError extends Error {
  constructor(message: string, public status = 400, public code = 'invalid_request') { super(message); }
}

export function fail(message: string, status = 400, code = 'invalid_request') {
  return NextResponse.json({ error: message, code }, { status, headers: chatHeaders });
}

export function rpcError(error: { code?: string; message?: string }) {
  const code = error.code ?? '';
  const message = error.message ?? '';
  if (code === '42501') return fail('You do not have permission to access this chat resource.', 403, 'forbidden');
  if (code === '28000') return fail('Authentication is required.', 401, 'unauthenticated');
  if (code === '54000' || /rate|too many/i.test(message)) return fail('Too many requests. Please wait before trying again.', 429, 'rate_limited');
  if (code.startsWith('22') || code === 'P0001') return fail('The chat request is invalid or no longer allowed.', 400, 'invalid_request');
  // Database/schema details and message contents never enter application logs.
  return fail('Chat is unavailable. Please try again later.', 503, 'unavailable');
}

export async function chatSession() {
  if (!hasSupabaseConfig()) throw new ChatError('Chat is not configured.', 503, 'unavailable');
  const client = await createClient();
  const { data: { user }, error } = await client.auth.getUser();
  if (error || !user) throw new ChatError('Authentication is required.', 401, 'unauthenticated');
  return { client, user };
}

export function assertSameOrigin(request: Request) {
  const origin = request.headers.get('origin');
  if ((origin && origin !== new URL(request.url).origin) || request.headers.get('sec-fetch-site') === 'cross-site') {
    throw new ChatError('This request must come from the application.', 403, 'forbidden');
  }
}

export function assertId(id: string) {
  if (!uuid.test(id)) throw new ChatError('Choose a valid chat resource.');
  return id;
}

export function beforeSeq(url: URL) {
  const value = url.searchParams.get('before');
  if (value === null) return null;
  if (!/^\d{1,15}$/.test(value) || Number(value) < 1) throw new ChatError('Invalid message cursor.');
  return Number(value);
}

export function dateFilters(url: URL) {
  const parse = (key: string) => {
    const value = url.searchParams.get(key);
    if (!value) return null;
    if (value.length > 40 || !/^\d{4}-\d{2}-\d{2}T/.test(value) || !Number.isFinite(Date.parse(value))) throw new ChatError('Invalid date filter.');
    return new Date(value).toISOString();
  };
  const from = parse('from'), to = parse('to');
  if (from && to && from > to) throw new ChatError('The date range is invalid.');
  return { p_from: from, p_to: to };
}

/** Bound incoming bytes before multipart/JSON parsing, including chunked requests. */
export async function boundedBody(request: Pick<Request, 'headers' | 'body'>, maximum: number) {
  const length = Number(request.headers.get('content-length'));
  if (Number.isFinite(length) && length > maximum) throw new ChatError('The file or request is too large.', 413, 'too_large');
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > maximum) { await reader.cancel(); throw new ChatError('The file or request is too large.', 413, 'too_large'); }
      chunks.push(part.value);
    }
  } finally { reader.releaseLock(); }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
  return body;
}

export async function jsonBody(request: Request): Promise<Record<string, unknown>> {
  assertSameOrigin(request);
  if (!request.headers.get('content-type')?.includes('application/json')) throw new ChatError('Expected a JSON request.');
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(await boundedBody(request, 48 * 1024)));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new ChatError('Invalid request body.');
    return parsed as Record<string, unknown>;
  } catch (error) { if (error instanceof ChatError) throw error; throw new ChatError('Invalid request body.'); }
}

export async function handleChat(action: () => Promise<Response>): Promise<Response> {
  try { return await action(); }
  catch (error) {
    return error instanceof ChatError ? fail(error.message, error.status, error.code) : fail('Chat is unavailable. Please try again later.', 503, 'unavailable');
  }
}

export function chatJson(value: unknown) { return NextResponse.json(value, { headers: chatHeaders }); }
