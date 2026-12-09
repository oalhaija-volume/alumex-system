import { createAdminClient } from '@/lib/supabase/admin';
import { hasSupabaseServiceRoleKey } from '@/lib/supabase/config';
import { validateChatFile, chatStorageContentType, type ChatLimits } from '@/lib/chat/files';
import { discardPendingChatUpload, publicChatAttachment, uploadedChatBytes, type PendingChatAttachment } from '@/lib/chat/uploads';
import { assertId, ChatError, chatJson, chatSession, handleChat, jsonBody, rpcError } from '@/lib/chat/server';

export const runtime = 'nodejs';

export async function POST(request: Request, context: { params: Promise<{ id: string; attachmentId: string }> }) {
  return handleChat(async () => {
    const { client, user } = await chatSession();
    await jsonBody(request);
    const params = await context.params, conversation = assertId(params.id), attachmentId = assertId(params.attachmentId);
    if (!hasSupabaseServiceRoleKey()) throw new ChatError('Private chat storage is not configured.', 503, 'unavailable');
    const pending = await client.rpc('chat_upload_attachment', { p_attachment: attachmentId });
    if (pending.error) return rpcError(pending.error);
    const attachment = pending.data as PendingChatAttachment;
    if (!attachment || attachment.conversation_id !== conversation) throw new ChatError('The upload is unavailable.', 403, 'forbidden');
    if (attachment.status === 'ready') return chatJson(publicChatAttachment(attachment));
    const budget = await client.rpc('chat_begin_upload', { p_conversation: conversation });
    if (budget.error) return rpcError(budget.error);
    const admin = createAdminClient(user.id);
    let bytes: Uint8Array;
    try { bytes = await uploadedChatBytes(admin, attachment); }
    catch (error) {
      if (error instanceof ChatError && error.status === 413) await discardPendingChatUpload(admin, attachment, user.id);
      throw error;
    }
    if (bytes.length !== attachment.bytes) {
      await discardPendingChatUpload(admin, attachment, user.id);
      throw new ChatError('The uploaded file size does not match the selected file.', 400, 'invalid_file');
    }
    let verified;
    try { verified = await validateChatFile(bytes, attachment.name, attachment.mime, budget.data.limits as ChatLimits, attachment.kind === 'voice' ? 'voice' : 'file'); }
    catch {
      await discardPendingChatUpload(admin, attachment, user.id);
      throw new ChatError('The file or voice recording exceeds its limits or is invalid.', 400, 'invalid_file');
    }
    // A signed uploader cannot choose a MIME that will execute in the browser.
    // Re-store the verified bytes with server-selected response metadata. Signed
    // upload tokens have upsert=false, so an existing object cannot be replaced.
    const updated = await admin.storage.from('employee-chat').update(attachment.object_path, bytes, { contentType: chatStorageContentType(verified), cacheControl: '0' });
    if (updated.error) throw new ChatError('File verification could not finish. Please retry.', 503, 'upload_failed');
    const complete = await admin.rpc('chat_finalize_uploaded_attachment', {
      p_attachment: attachment.id, p_actor: user.id, p_name: verified.name, p_bytes: bytes.length,
      p_mime: verified.mime, p_kind: verified.kind, p_duration_ms: verified.duration_ms,
    });
    return complete.error ? rpcError(complete.error) : chatJson(complete.data);
  });
}
