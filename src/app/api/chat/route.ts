import { chatJson, chatSession, handleChat, rpcError } from '@/lib/chat/server';

export async function GET() {
  return handleChat(async () => {
    const { client } = await chatSession();
    const result = await client.rpc('chat_bootstrap');
    return result.error ? rpcError(result.error) : chatJson(result.data);
  });
}
