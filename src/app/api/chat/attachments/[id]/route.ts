import { createAdminClient } from '@/lib/supabase/admin';
import { hasSupabaseServiceRoleKey } from '@/lib/supabase/config';
import { assertId, ChatError, chatHeaders, chatSession, handleChat, rpcError } from '@/lib/chat/server';

export const runtime = 'nodejs';

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return handleChat(async () => {
    const { client, user } = await chatSession();
    const url = new URL(request.url);
    const access = await client.rpc('chat_attachment_access', { p_attachment: assertId((await context.params).id), p_monitor: url.searchParams.get('monitor') === '1' });
    if (access.error) return rpcError(access.error);
    if (!hasSupabaseServiceRoleKey()) throw new ChatError('Private chat storage is not configured.', 503, 'unavailable');
    const attachment = access.data as { object_path: string; mime: string; name: string; bytes: number };
    const result = await createAdminClient(user.id).storage.from('employee-chat').download(attachment.object_path);
    if (result.error || !result.data) throw new ChatError('The attachment is unavailable.', 503, 'unavailable');
    const blob = result.data;
    const filename = attachment.name.replace(/[^a-z0-9._-]/gi, '_');
    const headers: Record<string, string> = {
      ...chatHeaders, 'Content-Type': attachment.mime, 'Accept-Ranges': 'bytes',
      'Content-Disposition': `${url.searchParams.get('download') === '1' ? 'attachment' : 'inline'}; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(attachment.name)}`,
      'Content-Security-Policy': "default-src 'none'; sandbox", 'Cross-Origin-Resource-Policy': 'same-origin', 'Referrer-Policy': 'no-referrer',
    };
    const range = request.headers.get('range');
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (!match || (!match[1] && !match[2])) return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${blob.size}` } });
      const start = match[1] ? Number(match[1]) : Math.max(0, blob.size - Number(match[2]));
      const end = match[1] && match[2] ? Math.min(Number(match[2]), blob.size - 1) : blob.size - 1;
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= blob.size || start > end) return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${blob.size}` } });
      return new Response(blob.slice(start, end + 1), { status: 206, headers: { ...headers, 'Content-Length': String(end - start + 1), 'Content-Range': `bytes ${start}-${end}/${blob.size}` } });
    }
    return new Response(blob, { headers: { ...headers, 'Content-Length': String(blob.size) } });
  });
}
