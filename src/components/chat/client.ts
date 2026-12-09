export class ChatRequestError extends Error {
  constructor(message: string, public status: number, public code?: string) { super(message); }
}

export async function chatRequest<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(`/api/chat${path}`, {
    cache: "no-store", credentials: "same-origin", ...options,
    headers: { ...(options?.body ? { "Content-Type": "application/json" } : {}), ...options?.headers },
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new ChatRequestError(payload?.error || "Unable to connect to chat.", response.status, payload?.code);
  return payload as T;
}

export function uploadChatAttachment<T>(conversationId: string, file: File, durationMs: number | undefined,
  progress: (percent: number) => void, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", `/api/chat/conversations/${conversationId}/attachments`);
    request.withCredentials = true;
    request.timeout = 120_000;
    const abort = () => request.abort();
    signal.addEventListener("abort", abort, { once: true });
    request.upload.onprogress = event => { if (event.lengthComputable) progress(Math.round(event.loaded * 100 / event.total)); };
    request.onloadend = () => signal.removeEventListener("abort", abort);
    request.onerror = request.ontimeout = () => reject(new Error("Upload failed. Please retry."));
    request.onabort = () => reject(new DOMException("Upload cancelled", "AbortError"));
    request.onload = () => {
      let payload: unknown;
      try { payload = JSON.parse(request.responseText); } catch { reject(new Error("Upload failed.")); return; }
      if (request.status >= 200 && request.status < 300) resolve(payload as T);
      else reject(new ChatRequestError((payload as { error?: string })?.error || "Upload failed.", request.status, (payload as { code?: string })?.code));
    };
    const data = new FormData();
    data.append("file", file);
    if (durationMs !== undefined) data.append("durationMs", String(durationMs));
    if (signal.aborted) { reject(new DOMException("Upload cancelled", "AbortError")); return; }
    request.send(data);
  });
}

export function mergeMessages(current: import("./types").ChatMessage[], incoming: import("./types").ChatMessage[]) {
  const messages = new Map(current.map(message => [message.id, message]));
  incoming.forEach(message => messages.set(message.id, message));
  return [...messages.values()].sort((a, b) => a.seq - b.seq);
}
