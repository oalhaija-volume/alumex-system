import { ChatError, chatJson, chatSession, dateFilters, handleChat, rpcError } from '@/lib/chat/server';

export async function GET(request: Request) {
  return handleChat(async () => {
    const { client } = await chatSession();
    const url = new URL(request.url), offset = Number(url.searchParams.get('offset') ?? 0);
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1000000) throw new ChatError('Invalid conversation page.');
    const result = await client.rpc('chat_monitor_list', { p_search: (url.searchParams.get('q') ?? '').slice(0, 100), ...dateFilters(url), p_offset: offset });
    return result.error ? rpcError(result.error) : chatJson(result.data);
  });
}
