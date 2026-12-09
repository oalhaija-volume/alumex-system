import 'server-only';

import { createAdminClient } from '@/lib/supabase/admin';
import { getSupabaseConfig } from '@/lib/supabase/config';
import { boundedBody, ChatError } from '@/lib/chat/server';
import { MAX_CHAT_FILE_BYTES } from '@/lib/chat/files';

export type PendingChatAttachment = {
  id: string; conversation_id: string; object_path: string; name: string;
  bytes: number; status: 'uploading' | 'ready'; mime: string;
  kind: 'file' | 'image' | 'voice'; duration_ms: number | null;
};

export function publicChatAttachment(value: PendingChatAttachment) {
  return { id: value.id, name: value.name, bytes: value.bytes, mime: value.mime, kind: value.kind, duration_ms: value.duration_ms };
}

/** Signed capabilities stay scoped to this project's storage and never enter messages. */
export function privateStorageUrl(value: string) {
  const url = new URL(value), expected = new URL(getSupabaseConfig().supabaseUrl);
  if (url.protocol !== 'https:' || url.origin !== expected.origin || !url.pathname.startsWith('/storage/v1/object/') || !url.searchParams.has('token')) {
    throw new ChatError('Private storage is unavailable.', 503, 'unavailable');
  }
  return url.toString();
}

export async function uploadedChatBytes(admin: ReturnType<typeof createAdminClient>, attachment: PendingChatAttachment) {
  const signed = await admin.storage.from('employee-chat').createSignedUrl(attachment.object_path, 60);
  if (signed.error || !signed.data) throw new ChatError('The uploaded file is not ready. Please retry.', 503, 'upload_failed');
  const response = await fetch(privateStorageUrl(signed.data.signedUrl), {
    headers: { 'Accept-Encoding': 'identity' }, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) { await response.body?.cancel(); throw new ChatError('The uploaded file is not ready. Please retry.', 503, 'upload_failed'); }
  // Count the actual response stream, including any transport decoding, before
  // allocating the complete file. A forged upload metadata size is never trusted.
  return boundedBody(response, MAX_CHAT_FILE_BYTES);
}

export async function discardPendingChatUpload(admin: ReturnType<typeof createAdminClient>, attachment: PendingChatAttachment, actor: string) {
  const claimed = await admin.rpc('chat_abandon_attachment', { p_attachment: attachment.id, p_actor: actor });
  if (!claimed.error && claimed.data?.id === attachment.id) {
    await admin.storage.from('employee-chat').remove([attachment.object_path]);
    // Retain the deleting reservation until the normal 24h orphan cleanup.
    // Its signed upload capability can remain valid for two hours; a late PUT
    // must still have tracked metadata for cleanup after the capability expires.
  }
}
