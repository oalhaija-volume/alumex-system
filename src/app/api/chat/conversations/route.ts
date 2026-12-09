import { assertId, chatJson, chatSession, handleChat, jsonBody, rpcError } from '@/lib/chat/server';

export async function POST(request: Request) {
  return handleChat(async () => {
    const { client } = await chatSession();
    const body = await jsonBody(request);
    const result = await client.rpc('chat_start', { p_contact: assertId(String(body.contactId ?? '')) });
    return result.error ? rpcError(result.error) : chatJson(result.data);
  });
}
