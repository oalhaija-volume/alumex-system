import { createAdminClient } from '@/lib/supabase/admin';
import { hasSupabaseServiceRoleKey } from '@/lib/supabase/config';
import { validateChatFile, type ChatLimits } from '@/lib/chat/files';
import { assertId, assertSameOrigin, boundedBody, ChatError, chatJson, chatSession, handleChat, MAX_UPLOAD_REQUEST, rpcError } from '@/lib/chat/server';

export const runtime = 'nodejs';

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return handleChat(async () => {
    assertSameOrigin(request);
    const { client, user } = await chatSession();
    const conversation = assertId((await context.params).id);
    if (!hasSupabaseServiceRoleKey()) throw new ChatError('Private chat storage is not configured.', 503, 'unavailable');
    // Check access before reading potentially expensive media bytes.
    // This durable attempt budget also counts rejected files and malformed bodies.
    const access = await client.rpc('chat_begin_upload', { p_conversation: conversation });
    if (access.error) return rpcError(access.error);
    const type = request.headers.get('content-type') ?? '';
    if (!type.startsWith('multipart/form-data;')) throw new ChatError('Choose a file to upload.');
    const bytes = await boundedBody(request, MAX_UPLOAD_REQUEST);
    let form: FormData;
    try { form = await new Response(bytes, { headers: { 'Content-Type': type } }).formData(); }
    catch { throw new ChatError('The upload request is invalid.'); }
    const file = form.get('file');
    if (!(file instanceof File) || form.getAll('file').length !== 1) throw new ChatError('Choose one file to upload.');
    const content = new Uint8Array(await file.arrayBuffer());
    let verified;
    try { verified = await validateChatFile(content, file.name, file.type, access.data.limits as ChatLimits); }
    catch (error) { throw new ChatError(error instanceof Error ? error.message : 'The file is invalid.', 400, 'invalid_file'); }
    const reservation = await client.rpc('chat_reserve_attachment', {
      p_conversation: conversation, p_name: verified.name, p_bytes: file.size, p_mime: verified.mime, p_kind: verified.kind, p_duration_ms: verified.duration_ms,
    });
    if (reservation.error) return rpcError(reservation.error);
    const pending = reservation.data as { id: string; object_path: string };
    const admin = createAdminClient(user.id);
    const upload = await admin.storage.from('employee-chat').upload(pending.object_path, content, { contentType: verified.mime, upsert: false, cacheControl: '0' });
    const finalized = upload.error ? null : await admin.rpc('chat_finalize_attachment', { p_attachment: pending.id, p_actor: user.id });
    if (upload.error || !finalized || finalized.error) {
      // First mark as deleting under a row lock so a parallel send cannot attach it.
      const abandoned = await admin.rpc('chat_abandon_attachment', { p_attachment: pending.id, p_actor: user.id });
      if (!abandoned.error && abandoned.data) {
        const removed = await admin.storage.from('employee-chat').remove([pending.object_path]);
        if (!removed.error) await admin.rpc('chat_finish_cleanup', { p_attachment: pending.id });
      }
      throw new ChatError('The upload failed. Please try again.', 503, 'upload_failed');
    }
    return chatJson(finalized.data);
  });
}
