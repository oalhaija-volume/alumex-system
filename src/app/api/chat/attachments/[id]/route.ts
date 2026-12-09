import { createAdminClient } from '@/lib/supabase/admin';
import { hasSupabaseServiceRoleKey } from '@/lib/supabase/config';
import { privateStorageUrl } from '@/lib/chat/uploads';
import { assertId, ChatError, chatHeaders, chatSession, handleChat, rpcError } from '@/lib/chat/server';

export const runtime = 'nodejs';

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return handleChat(async () => {
    const { client, user } = await chatSession();
    const url = new URL(request.url);
    const access = await client.rpc('chat_attachment_access', { p_attachment: assertId((await context.params).id), p_monitor: url.searchParams.get('monitor') === '1' });
    if (access.error) return rpcError(access.error);
    if (!hasSupabaseServiceRoleKey()) throw new ChatError('Private chat storage is not configured.', 503, 'unavailable');
    const attachment = access.data as { object_path: string; mime: string; name: string; kind: string };
    const inline = attachment.kind === 'image' && attachment.mime === 'image/jpeg'
      || attachment.kind === 'voice' && ['audio/webm', 'audio/ogg', 'audio/mp4'].includes(attachment.mime);
    const download = url.searchParams.get('download') === '1' || !inline;
    const signed = await createAdminClient(user.id).storage.from('employee-chat').createSignedUrl(attachment.object_path, 60,
      download ? { download: attachment.name } : undefined);
    if (signed.error || !signed.data) throw new ChatError('The attachment is unavailable.', 503, 'unavailable');
    // The browser fetches private bytes directly from Storage, avoiding the
    // function response-size limit. Every capability is issued after access
    // checks (and the monitoring audit) and expires after one minute.
    return new Response(null, { status: 307, headers: {
      ...chatHeaders, Location: privateStorageUrl(signed.data.signedUrl), 'Referrer-Policy': 'no-referrer',
    } });
  });
}
