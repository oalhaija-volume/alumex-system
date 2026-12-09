export type IncomingChatSnapshot = {
  userId: string;
  conversations: { id: string; last_incoming_id?: string | null; last_incoming_seq?: number | null }[];
};
export type IncomingChatAlert = { actorId: string; conversationId: string; messageId: string; seq: number };

/** Tracks incoming sequence numbers, independently of unread/read state. */
export class ChatIncomingTracker {
  actorId: string | null = null;
  private latest = new Map<string, number>();
  private awaitingMetadata = new Set<string>();

  reset() { this.actorId = null; this.latest.clear(); this.awaitingMetadata.clear(); }

  snapshot(snapshot: IncomingChatSnapshot): IncomingChatAlert[] {
    const initial = this.actorId !== snapshot.userId;
    if (initial) { this.reset(); this.actorId = snapshot.userId; }
    const fresh: IncomingChatAlert[] = [];
    for (const conversation of snapshot.conversations) {
      const seq = conversation.last_incoming_seq;
      if (typeof seq !== 'number' || !Number.isSafeInteger(seq) || seq < 0) { this.awaitingMetadata.add(conversation.id); continue; }
      if (initial || this.awaitingMetadata.delete(conversation.id)) { this.latest.set(conversation.id, seq); continue; }
      if (conversation.last_incoming_id && this.accept(conversation.id, conversation.last_incoming_id, seq)) {
        fresh.push({ actorId: snapshot.userId, conversationId: conversation.id, messageId: conversation.last_incoming_id, seq });
      }
    }
    return fresh;
  }

  incoming(value: unknown): IncomingChatAlert | null {
    if (!this.actorId || !value || typeof value !== 'object') return null;
    const event = value as Record<string, unknown>;
    if (event.sender_id === this.actorId || typeof event.sender_id !== 'string'
      || typeof event.id !== 'string' || typeof event.conversation_id !== 'string' || this.awaitingMetadata.has(event.conversation_id)
      || typeof event.seq !== 'number' || !this.accept(event.conversation_id, event.id, event.seq)) return null;
    return { actorId: this.actorId, conversationId: event.conversation_id, messageId: event.id, seq: event.seq };
  }

  private accept(conversation: string, message: string, seq: number) {
    if (!conversation || !message || !Number.isSafeInteger(seq) || seq <= (this.latest.get(conversation) ?? 0)) return false;
    this.latest.set(conversation, seq);
    return true;
  }
}
