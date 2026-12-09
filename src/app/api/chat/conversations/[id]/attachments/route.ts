import { createAdminClient } from '@/lib/supabase/admin';
import { hasSupabaseServiceRoleKey } from '@/lib/supabase/config';
import { validateChatFile, safeGeneralChatName, chatStorageContentType, MAX_CHAT_FILE_BYTES, type ChatLimits } from '@/lib/chat/files';
import { privateStorageUrl } from '@/lib/chat/uploads';
import { assertId, assertSameOrigin, boundedBody, ChatError, chatJson, chatSession, handleChat, jsonBody, MAX_UPLOAD_REQUEST, rpcError } from '@/lib/chat/server';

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
    if (type.includes('application/json')) {
      const body = await jsonBody(request);
      if (typeof body.name !== 'string' || !body.name.trim() || body.name.length > 512 || typeof body.bytes !== 'number' || !Number.isSafeInteger(body.bytes) || body.bytes <= 0 || !['file', 'voice'].includes(String(body.purpose))) {
        throw new ChatError('Choose a valid file to upload.');
      }
      const purpose = body.purpose === 'voice' ? 'voice' : 'file';
      const limits = access.data.limits as ChatLimits;
      if (body.bytes > Math.min(MAX_CHAT_FILE_BYTES, purpose === 'voice' ? limits.voiceBytes : limits.fileBytes)) throw new ChatError('The file exceeds the configured size limit.', 413, 'too_large');
      const mime = purpose === 'voice' && typeof body.mime === 'string' ? body.mime.toLowerCase().split(';')[0].trim() : 'application/octet-stream';
      if (purpose === 'voice' && !['audio/webm', 'audio/ogg', 'audio/mp4'].includes(mime)) throw new ChatError('This voice recording format is unsupported.', 400, 'invalid_file');
      const reservation = await client.rpc('chat_reserve_attachment', {
        p_conversation: conversation, p_name: safeGeneralChatName(body.name), p_bytes: body.bytes, p_mime: mime, p_kind: purpose,
        // This placeholder belongs only to an unlinked uploading row. Actual
        // voice duration is measured from stored bytes before trusted completion.
        p_duration_ms: purpose === 'voice' ? 1 : null,
      });
      if (reservation.error) return rpcError(reservation.error);
      const pending = reservation.data as { id: string; object_path: string };
      const admin = createAdminClient(user.id);
      const signed = await admin.storage.from('employee-chat').createSignedUploadUrl(pending.object_path, { upsert: false });
      if (signed.error || !signed.data) {
        await admin.rpc('chat_abandon_attachment', { p_attachment: pending.id, p_actor: user.id });
        throw new ChatError('The upload could not start. Please retry.', 503, 'upload_failed');
      }
      return chatJson({ attachmentId: pending.id, uploadUrl: privateStorageUrl(signed.data.signedUrl), expiresIn: 7200 });
    }
    // Preserve the earlier client protocol for uploads below the function body
    // ceiling. The current client sends all file bytes directly to private storage.
    if (!type.startsWith('multipart/form-data;')) throw new ChatError('Choose a file to upload.');
    const bytes = await boundedBody(request, MAX_UPLOAD_REQUEST);
    let form: FormData;
    try { form = await new Response(bytes, { headers: { 'Content-Type': type } }).formData(); }
    catch { throw new ChatError('The upload request is invalid.'); }
    const file = form.get('file');
    if (!(file instanceof File) || form.getAll('file').length !== 1) throw new ChatError('Choose one file to upload.');
    const content = new Uint8Array(await file.arrayBuffer());
    let verified;
    try { verified = await validateChatFile(content, file.name, file.type, access.data.limits as ChatLimits, form.has('durationMs') ? 'voice' : 'file'); }
    catch (error) { throw new ChatError(error instanceof Error ? error.message : 'The file is invalid.', 400, 'invalid_file'); }
    const reservation = await client.rpc('chat_reserve_attachment', {
      p_conversation: conversation, p_name: verified.name, p_bytes: file.size, p_mime: verified.mime, p_kind: verified.kind, p_duration_ms: verified.duration_ms,
    });
    if (reservation.error) return rpcError(reservation.error);
    const pending = reservation.data as { id: string; object_path: string };
    const admin = createAdminClient(user.id);
    const upload = await admin.storage.from('employee-chat').upload(pending.object_path, content, { contentType: chatStorageContentType(verified), upsert: false, cacheControl: '0' });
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
