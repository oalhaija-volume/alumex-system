import { chatJson, chatSession, handleChat, rpcError } from '@/lib/chat/server';

export async function GET(request: Request) {
  return handleChat(async () => {
    const { client } = await chatSession();
    const result = await client.rpc('chat_contacts', { p_search: (new URL(request.url).searchParams.get('q') ?? '').slice(0, 100) });
    return result.error ? rpcError(result.error) : chatJson(result.data);
  });
}
