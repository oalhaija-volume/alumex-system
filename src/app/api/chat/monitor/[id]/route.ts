import { assertId, beforeSeq, chatJson, chatSession, dateFilters, handleChat, rpcError } from '@/lib/chat/server';

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return handleChat(async () => {
    const { client } = await chatSession();
    const url = new URL(request.url);
    const result = await client.rpc('chat_monitor_history', { p_conversation: assertId((await context.params).id), p_before: beforeSeq(url), p_limit: 40, ...dateFilters(url) });
    return result.error ? rpcError(result.error) : chatJson(result.data);
  });
}
