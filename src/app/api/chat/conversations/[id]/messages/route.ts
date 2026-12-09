import { assertId, beforeSeq, ChatError, chatJson, chatSession, handleChat, jsonBody, rpcError, uuid } from '@/lib/chat/server';

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: Context) {
  return handleChat(async () => {
    const { client } = await chatSession();
    const result = await client.rpc('chat_history', { p_conversation: assertId((await context.params).id), p_before: beforeSeq(new URL(request.url)), p_limit: 40 });
    return result.error ? rpcError(result.error) : chatJson(result.data);
  });
}

export async function POST(request: Request, context: Context) {
  return handleChat(async () => {
    const { client } = await chatSession();
    const body = await jsonBody(request);
    if (typeof body.body !== 'string' || body.body.length > 4000 || !Array.isArray(body.attachmentIds) || body.attachmentIds.length > 4 || !body.attachmentIds.every(id => typeof id === 'string' && uuid.test(id))) throw new ChatError('Enter a message of up to 4,000 characters and up to four attachments.');
    const result = await client.rpc('chat_send', {
      p_conversation: assertId((await context.params).id), p_client_id: assertId(String(body.clientId ?? '')),
      p_body: body.body, p_attachments: body.attachmentIds,
    });
    return result.error ? rpcError(result.error) : chatJson(result.data);
  });
}
