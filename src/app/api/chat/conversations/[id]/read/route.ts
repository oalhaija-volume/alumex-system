import { assertId, ChatError, chatJson, chatSession, handleChat, jsonBody, rpcError } from '@/lib/chat/server';

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return handleChat(async () => {
    const { client } = await chatSession();
    const body = await jsonBody(request);
    if (typeof body.seq !== 'number' || !Number.isSafeInteger(body.seq) || body.seq < 1) throw new ChatError('Choose a valid message to mark as read.');
    const result = await client.rpc('chat_read', { p_conversation: assertId((await context.params).id), p_seq: body.seq });
    return result.error ? rpcError(result.error) : chatJson(result.data);
  });
}
