import { createAdminClient } from '@/lib/supabase/admin';
import { hasSupabaseServiceRoleKey } from '@/lib/supabase/config';
import { assertSameOrigin, ChatError, chatJson, chatSession, handleChat, rpcError } from '@/lib/chat/server';

export async function POST(request: Request) {
  return handleChat(async () => {
    assertSameOrigin(request);
    const { client, user } = await chatSession();
    const settings = await client.rpc('chat_admin_settings');
    if (settings.error) return rpcError(settings.error);
    if (!hasSupabaseServiceRoleKey()) throw new ChatError('Private chat storage is not configured.', 503, 'unavailable');
    const admin = createAdminClient(user.id);
    const candidates = await admin.rpc('chat_orphan_candidates', { p_limit: 50 });
    if (candidates.error) return rpcError(candidates.error);
    let cleaned = 0;
    for (const item of (candidates.data ?? []) as { id: string; object_path: string }[]) {
      const removed = await admin.storage.from('employee-chat').remove([item.object_path]);
      if (!removed.error) {
        const finished = await admin.rpc('chat_finish_cleanup', { p_attachment: item.id });
        if (!finished.error) cleaned++;
      }
    }
    return chatJson({ cleaned });
  });
}
