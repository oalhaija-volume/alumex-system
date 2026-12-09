import { assertId, ChatError, chatJson, chatSession, handleChat, jsonBody, rpcError } from '@/lib/chat/server';

export async function GET() {
  return handleChat(async () => {
    const { client } = await chatSession();
    const result = await client.rpc('chat_admin_settings');
    return result.error ? rpcError(result.error) : chatJson(result.data);
  });
}

export async function POST(request: Request) {
  return handleChat(async () => {
    const { client } = await chatSession();
    const body = await jsonBody(request);
    let result;
    if (body.action === 'contact' && typeof body.allowed === 'boolean') {
      result = await client.rpc('chat_admin_contact', { p_first: assertId(String(body.firstId ?? '')), p_second: assertId(String(body.secondId ?? '')), p_allowed: body.allowed });
    } else if (body.action === 'monitor' && typeof body.allowed === 'boolean') {
      result = await client.rpc('chat_admin_monitor', { p_user: assertId(String(body.userId ?? '')), p_allowed: body.allowed });
    } else if (body.action === 'limits' && [body.fileBytes, body.voiceBytes, body.voiceSeconds].every(x => typeof x === 'number' && Number.isSafeInteger(x))) {
      result = await client.rpc('chat_admin_limits', { p_file_bytes: body.fileBytes, p_voice_bytes: body.voiceBytes, p_voice_seconds: body.voiceSeconds });
    } else throw new ChatError('Choose a valid chat administration action.');
    return result.error ? rpcError(result.error) : chatJson(result.data);
  });
}
