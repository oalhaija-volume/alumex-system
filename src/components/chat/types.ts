export type ChatContact = { id: string; full_name: string | null; role: string };
export type ChatAttachment = {
  id: string; name: string; bytes: number; mime: string;
  kind: "file" | "image" | "voice"; duration_ms: number | null;
};
export type ChatMessage = {
  id: string; conversation_id: string; seq: number; sender_id: string;
  body: string; created_at: string; client_id: string; attachments: ChatAttachment[];
};
export type ChatConversation = {
  id: string; peer: ChatContact; last_message_at: string | null;
  last_message_preview: string | null; unread_count: number; can_send: boolean; peer_read_seq: number;
  last_incoming_id?: string | null; last_incoming_seq?: number;
};
export type ChatLimits = { fileBytes: number; voiceBytes: number; voiceSeconds: number };
export type ChatBootstrap = {
  userId: string; canMonitor: boolean; canManage: boolean; limits: ChatLimits;
  conversations: ChatConversation[]; unreadCount: number;
};
export type ChatHistory = { messages: ChatMessage[]; hasMore: boolean; peer_read_seq: number; can_send: boolean };
export type ChatDraft = { clientId: string; body: string; attachmentIds: string[]; failed: boolean };
