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

export async function uploadChatAttachment<T>(conversationId: string, file: File, durationMs: number | undefined,
  progress: (percent: number) => void, signal: AbortSignal): Promise<T> {
  if (signal.aborted) throw new DOMException("Upload cancelled", "AbortError");
  const path = `/conversations/${conversationId}/attachments`;
  const prepared = await chatRequest<{ attachmentId: string; uploadUrl: string }>(path, {
    method: "POST", signal,
    body: JSON.stringify({ name: file.name, bytes: file.size, mime: file.type || "application/octet-stream", purpose: durationMs === undefined ? "file" : "voice" }),
  });
  await new Promise<void>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("PUT", prepared.uploadUrl);
    request.withCredentials = false;
    request.setRequestHeader("Content-Type", "application/octet-stream");
    request.setRequestHeader("x-upsert", "false");
    request.timeout = 120_000;
    const abort = () => request.abort();
    signal.addEventListener("abort", abort, { once: true });
    request.upload.onprogress = event => { if (!signal.aborted && event.lengthComputable) progress(Math.round(event.loaded * 95 / event.total)); };
    request.onloadend = () => signal.removeEventListener("abort", abort);
    request.onerror = request.ontimeout = () => reject(new Error("Upload failed. Please retry."));
    request.onabort = () => reject(new DOMException("Upload cancelled", "AbortError"));
    request.onload = () => {
      if (request.status >= 200 && request.status < 300) { resolve(); return; }
      reject(new ChatRequestError("Upload failed. Please retry.", request.status, "upload_failed"));
    };
    if (signal.aborted) { reject(new DOMException("Upload cancelled", "AbortError")); return; }
    request.send(file);
  });
  progress(96);
  // Retry the same reservation if its completion response is lost. The server
  // finalizes idempotently; a retry never creates another stored attachment.
  for (let attempt = 0; ; attempt++) {
    try {
      const result = await chatRequest<T>(`${path}/${encodeURIComponent(prepared.attachmentId)}/complete`, {
        method: "POST", signal, body: "{}",
      });
      progress(100); return result;
    } catch (error) {
      if (signal.aborted || attempt > 0 || !(error instanceof TypeError || error instanceof ChatRequestError && [502, 503, 504].includes(error.status))) throw error;
    }
  }
}

export function mergeMessages(current: import("./types").ChatMessage[], incoming: import("./types").ChatMessage[]) {
  const messages = new Map(current.map(message => [message.id, message]));
  incoming.forEach(message => messages.set(message.id, message));
  return [...messages.values()].sort((a, b) => a.seq - b.seq);
}
