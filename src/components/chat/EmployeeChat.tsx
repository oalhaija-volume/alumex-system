"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { useI18n } from "@/components/i18n/I18nProvider";
import { createClient } from "@/lib/supabase/client";
import { hasSupabaseConfig } from "@/lib/supabase/config";
import { ChatMessages, fileSize } from "./ChatMessages";
import { VoiceRecorder } from "./VoiceRecorder";
import { chatCopy } from "./translations";
import { useChatNotifications } from "./useChatNotifications";
import { ChatRequestError, chatRequest, mergeMessages, uploadChatAttachment } from "./client";
import type { ChatAttachment, ChatBootstrap, ChatContact, ChatDraft, ChatHistory, ChatMessage } from "./types";

const button = "min-h-11 rounded-md border border-border px-3 text-sm font-semibold hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-material-primary disabled:cursor-not-allowed disabled:opacity-50";
function failureKey(failure: unknown) {
  if (!(failure instanceof ChatRequestError)) return "unavailable";
  return ({ forbidden: "blocked", rate_limited: "rateLimited", invalid_file: "invalidFile", too_large: "fileLimit", invalid_request: "invalidRequest" } as Record<string, string>)[failure.code ?? ""] || "unavailable";
}

export function EmployeeChat() {
  const pathname = usePathname();
  const { locale, direction, formatNumber, formatDateTime, term } = useI18n();
  const copy = chatCopy(locale);
  const excluded = /^\/(login|auth|unauthorized)(\/|$)/.test(pathname);
  const [bootstrap, setBootstrap] = useState<ChatBootstrap | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "hidden" | "error">("loading");
  const { snapshot: notificationSnapshot, incoming: notifyIncoming, reset: resetNotifications } = useChatNotifications(!excluded && status !== 'hidden');
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [histories, setHistories] = useState<Record<string, ChatHistory>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [reconnecting, setReconnecting] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [search, setSearch] = useState("");
  const [contacts, setContacts] = useState<ChatContact[]>([]);
  const [contactsLoading, setContactsLoading] = useState(false);
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [attachments, setAttachments] = useState<Record<string, ChatAttachment[]>>({});
  const [pending, setPending] = useState<Record<string, ChatDraft | undefined>>({});
  const [upload, setUpload] = useState<{ conversationId: string; percent: number } | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  const panel = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const readState = useRef<Record<string, number>>({});
  const reading = useRef(new Set<string>());
  const visibleSeq = useRef<Record<string, number>>({});
  const scrollAdjustment = useRef<{ id: string; bottom?: boolean; previousHeight?: number } | null>(null);
  const inFlightSend = useRef(new Set<string>());
  const selectedRef = useRef(selected);
  const isOpenRef = useRef(open);
  const bootRequest = useRef<Promise<void> | null>(null);
  const bootDirtyGeneration = useRef<number | null>(null);
  const authGeneration = useRef(0);
  const authUser = useRef<string | null>(null);
  const historyRef = useRef(histories);
  useEffect(() => { selectedRef.current = selected; isOpenRef.current = open; }, [selected, open]);
  useEffect(() => { historyRef.current = histories; }, [histories]);
  const clearAccountState = useCallback(() => {
    resetNotifications();
    bootDirtyGeneration.current = null;
    readState.current = {}; visibleSeq.current = {}; reading.current.clear();
    historyRef.current = {}; scrollAdjustment.current = null; inFlightSend.current.clear();
    selectedRef.current = null; isOpenRef.current = false;
    requestRef.current?.abort(); requestRef.current = null;
    setOpen(false); setSelected(null); setBootstrap(null); setHistories({});
    setTexts({}); setAttachments({}); setPending({}); setUpload(null);
    setChoosing(false); setSearch(''); setContacts([]); setError(''); setLoading(false); setContactsLoading(false);
  }, [resetNotifications]);
  useLayoutEffect(() => {
    if (open && selected && scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [open, selected]);
  useLayoutEffect(() => {
    const adjustment = scrollAdjustment.current;
    if (!scroll.current || adjustment?.id !== selected) return;
    if (adjustment.bottom) scroll.current.scrollTop = scroll.current.scrollHeight;
    else if (adjustment.previousHeight !== undefined) scroll.current.scrollTop += scroll.current.scrollHeight - adjustment.previousHeight;
    scrollAdjustment.current = null;
  }, [histories, selected]);

  const refreshBootstrap = useCallback(async (): Promise<void> => {
    if (bootRequest.current) return bootRequest.current;
    const generation = authGeneration.current;
    const request = (async () => {
      try {
        const result = await chatRequest<ChatBootstrap>("");
        if (generation !== authGeneration.current) return;
        if (authUser.current && authUser.current !== result.userId) {
          authGeneration.current++; clearAccountState();
        }
        authUser.current = result.userId;
        notificationSnapshot(result);
        setBootstrap(result); setStatus("ready");
      } catch (failure) {
        if (generation !== authGeneration.current) return;
        if (failure instanceof ChatRequestError && [401, 403].includes(failure.status)) {
          clearAccountState(); setStatus("hidden");
        } else { setStatus("error"); setReconnecting(true); }
      }
    })();
    bootRequest.current = request;
    try { await request; } finally {
      if (bootRequest.current === request) {
        bootRequest.current = null;
        if (bootDirtyGeneration.current === authGeneration.current) {
          bootDirtyGeneration.current = null;
          queueMicrotask(() => { if (generation === authGeneration.current) void refreshBootstrap(); });
        }
      }
    }
  }, [clearAccountState, notificationSnapshot]);

  const loadHistory = useCallback(async (id: string, before?: number, showLoading = false) => {
    if (showLoading) setLoading(true);
    const generation = authGeneration.current;
    const previousHeight = before && selectedRef.current === id ? scroll.current?.scrollHeight : undefined;
    try {
      const result = await chatRequest<ChatHistory>(`/conversations/${id}/messages${before ? `?before=${before}` : ""}`);
      const existing = historyRef.current[id]?.messages;
      const existingLastSeq = existing?.at(-1)?.seq ?? 0;
      const shouldScroll = !before && selectedRef.current === id && (!existing?.length || !!scroll.current && scroll.current.scrollHeight - scroll.current.scrollTop - scroll.current.clientHeight < 80);
      // On reconnection, recover every page between the saved and newest messages.
      // A burst larger than one page must not leave a permanent history gap.
      let oldest = result.messages[0]?.seq;
      let more = result.hasMore;
      while (!before && existingLastSeq > 0 && oldest && oldest > existingLastSeq + 1 && more) {
        const missing = await chatRequest<ChatHistory>(`/conversations/${id}/messages?before=${oldest}`);
        result.messages = mergeMessages(missing.messages, result.messages);
        const nextOldest = missing.messages[0]?.seq;
        if (!nextOldest || nextOldest >= oldest) break;
        oldest = nextOldest; more = missing.hasMore;
      }
      if (generation !== authGeneration.current) return;
      if (shouldScroll || previousHeight !== undefined) scrollAdjustment.current = { id, bottom: shouldScroll, previousHeight };
      setHistories(current => ({ ...current, [id]: {
        ...result, messages: mergeMessages(current[id]?.messages ?? [], result.messages),
        hasMore: before || !current[id] ? result.hasMore : current[id].hasMore,
      } }));
      setReconnecting(false);
      if (showLoading) setError("");
    } catch (failure) {
      if (generation !== authGeneration.current) return;
      if (showLoading) setError(failure instanceof ChatRequestError && failure.status === 403 ? "blocked" : "unavailable");
      setReconnecting(true);
    } finally { if (showLoading && generation === authGeneration.current) setLoading(false); }
  }, []);

  const refresh = useCallback(() => {
    if (document.visibilityState !== "visible") return;
    void refreshBootstrap();
    if (isOpenRef.current && selectedRef.current) void loadHistory(selectedRef.current);
  }, [loadHistory, refreshBootstrap]);

  const refreshFromRealtime = useCallback(() => {
    if (bootRequest.current) bootDirtyGeneration.current = authGeneration.current;
    else void refreshBootstrap();
    if (document.visibilityState === 'visible' && isOpenRef.current && selectedRef.current) void loadHistory(selectedRef.current);
  }, [loadHistory, refreshBootstrap]);

  useEffect(() => {
    if (excluded) {
      authGeneration.current++; bootRequest.current = null; requestRef.current?.abort();
      const timer = window.setTimeout(clearAccountState, 0);
      return () => window.clearTimeout(timer);
    }
    if (!hasSupabaseConfig()) return;
    const timer = window.setTimeout(() => void refreshBootstrap(), 0);
    const client = createClient();
    const { data: listener } = client.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT") {
        authGeneration.current++; bootRequest.current = null; authUser.current = null;
        clearAccountState(); setStatus("hidden");
      } else if (event === "SIGNED_IN") {
        if (authUser.current && authUser.current !== session?.user.id) {
          authGeneration.current++; bootRequest.current = null;
          clearAccountState();
        }
        authUser.current = session?.user.id ?? null;
        void refreshBootstrap();
      }
    });
    return () => { window.clearTimeout(timer); listener.subscription.unsubscribe(); };
  }, [excluded, refreshBootstrap, clearAccountState]);

  useEffect(() => {
    if (excluded || status === "hidden") return;
    const timer = window.setInterval(refresh, open ? 5_000 : 20_000);
    window.addEventListener("online", refresh);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer); window.removeEventListener("online", refresh);
      window.removeEventListener("focus", refresh); document.removeEventListener("visibilitychange", refresh);
    };
  }, [excluded, status, open, refresh]);

  useEffect(() => {
    if (!bootstrap?.userId || excluded || !hasSupabaseConfig()) return;
    const client = createClient();
    const actor = bootstrap.userId, generation = authGeneration.current;
    const refreshForActor = () => {
      if (generation === authGeneration.current && authUser.current === actor) refreshFromRealtime();
    };
    const channel = client.channel(`employee-chat:${actor}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "chat_messages" }, payload => {
        if (generation !== authGeneration.current || authUser.current !== actor) return;
        if (payload.eventType === 'INSERT') notifyIncoming(payload.new);
        refreshForActor();
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "chat_participants" }, refreshForActor)
      .on("postgres_changes", { event: "*", schema: "public", table: "chat_conversations" }, refreshForActor)
      .subscribe(state => {
        if (generation !== authGeneration.current || authUser.current !== actor) return;
        if (state === "SUBSCRIBED") { setReconnecting(false); refresh(); }
        else if (["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].includes(state)) setReconnecting(true);
      });
    return () => { void client.removeChannel(channel); };
  }, [bootstrap?.userId, excluded, refresh, refreshFromRealtime, notifyIncoming]);

  useEffect(() => {
    if (!open || !selected) return;
    const timer = window.setTimeout(() => void loadHistory(selected, undefined, true), 0);
    return () => window.clearTimeout(timer);
  }, [open, selected, loadHistory]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => panel.current?.focus(), 0);
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") { setOpen(false); requestRef.current?.abort(); trigger.current?.focus(); } };
    window.addEventListener("keydown", onKey);
    return () => { window.clearTimeout(timer); window.removeEventListener("keydown", onKey); };
  }, [open]);

  useEffect(() => {
    if (!choosing || !open) return;
    const generation = authGeneration.current;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setContactsLoading(true);
      try {
        const result = await chatRequest<ChatContact[]>(`/contacts?q=${encodeURIComponent(search)}`, { signal: controller.signal });
        if (generation !== authGeneration.current || controller.signal.aborted) return;
        setContacts(result); setError("");
      } catch { if (!controller.signal.aborted) setError("unavailable"); }
      finally { if (!controller.signal.aborted) setContactsLoading(false); }
    }, 250);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [choosing, search, open]);

  useEffect(() => () => requestRef.current?.abort(), []);

  const markVisible = useCallback((seq: number) => {
    const id = selectedRef.current;
    if (!id || !isOpenRef.current || !document.hasFocus() || document.visibilityState !== "visible"
      || seq <= (readState.current[id] ?? 0)) return;
    visibleSeq.current[id] = Math.max(visibleSeq.current[id] ?? 0, seq);
    if (reading.current.has(id)) return;
    const generation = authGeneration.current;
    reading.current.add(id);
    void (async () => {
      try {
        while (generation === authGeneration.current && selectedRef.current === id && isOpenRef.current && document.hasFocus() && document.visibilityState === "visible"
          && (visibleSeq.current[id] ?? 0) > (readState.current[id] ?? 0)) {
          const next = visibleSeq.current[id];
          await chatRequest(`/conversations/${id}/read`, { method: "POST", body: JSON.stringify({ seq: next }) });
          if (generation !== authGeneration.current) return;
          readState.current[id] = next;
        }
        void refreshBootstrap();
      } catch { if (generation === authGeneration.current) setReconnecting(true); }
      finally { if (generation === authGeneration.current) reading.current.delete(id); }
    })();
  }, [refreshBootstrap]);

  async function start(contactId: string) {
    const generation = authGeneration.current;
    setLoading(true); setError("");
    try {
      const result = await chatRequest<{ id: string }>("/conversations", { method: "POST", body: JSON.stringify({ contactId }) });
      await refreshBootstrap();
      if (generation !== authGeneration.current) return;
      setSelected(result.id); setChoosing(false); setSearch("");
    } catch { if (generation === authGeneration.current) setError("unavailable"); }
    finally { if (generation === authGeneration.current) setLoading(false); }
  }

  async function send(id: string, draft: ChatDraft) {
    if (inFlightSend.current.has(id)) return;
    inFlightSend.current.add(id);
    const generation = authGeneration.current;
    setPending(current => ({ ...current, [id]: { ...draft, failed: false } }));
    try {
      const result = await chatRequest<ChatMessage>(`/conversations/${id}/messages`, {
        method: "POST", body: JSON.stringify({ clientId: draft.clientId, body: draft.body, attachmentIds: draft.attachmentIds }),
      });
      if (generation !== authGeneration.current) return;
      scrollAdjustment.current = { id, bottom: true };
      setHistories(current => ({ ...current, [id]: { ...(current[id] ?? { hasMore: false, peer_read_seq: 0, can_send: true }), messages: mergeMessages(current[id]?.messages ?? [], [result]) } }));
      setPending(current => ({ ...current, [id]: undefined }));
      setError(""); void refreshBootstrap();
    } catch (failure) {
      if (generation !== authGeneration.current) return;
      setPending(current => ({ ...current, [id]: { ...draft, failed: true } }));
      setError(failureKey(failure));
      if (failure instanceof ChatRequestError && failure.status === 403) { setError("blocked"); void refreshBootstrap(); }
    } finally { if (generation === authGeneration.current) inFlightSend.current.delete(id); }
  }

  function submit() {
    if (!selected || pending[selected]) return;
    const body = (texts[selected] ?? "").trim();
    const attached = attachments[selected] ?? [];
    if (!body && !attached.length) return;
    setTexts(current => ({ ...current, [selected]: "" }));
    setAttachments(current => ({ ...current, [selected]: [] }));
    void send(selected, { clientId: crypto.randomUUID(), body, attachmentIds: attached.map(item => item.id), failed: false });
  }

  async function uploadFile(file: File, durationMs?: number) {
    const id = selected;
    if (!id || !bootstrap || requestRef.current) throw new Error("Upload unavailable");
    if (file.size > (durationMs === undefined ? bootstrap.limits.fileBytes : bootstrap.limits.voiceBytes)) { setError("fileLimit"); throw new Error("File too large"); }
    const controller = new AbortController(); requestRef.current = controller;
    const generation = authGeneration.current;
    setUpload({ conversationId: id, percent: 0 }); setError("");
    try {
      const attachment = await uploadChatAttachment<ChatAttachment>(id, file, durationMs, percent => {
        if (generation === authGeneration.current) setUpload({ conversationId: id, percent });
      }, controller.signal);
      if (generation !== authGeneration.current) throw new DOMException('Account changed', 'AbortError');
      if (durationMs !== undefined) {
        await send(id, { clientId: crypto.randomUUID(), body: "", attachmentIds: [attachment.id], failed: false });
      } else setAttachments(current => ({ ...current, [id]: [...(current[id] ?? []), attachment] }));
    } catch (failure) {
      if (generation === authGeneration.current && !(failure instanceof DOMException && failure.name === "AbortError")) setError(failureKey(failure));
      throw failure;
    } finally {
      if (requestRef.current === controller) requestRef.current = null;
      if (generation === authGeneration.current) { setUpload(null); if (fileInput.current) fileInput.current.value = ""; }
    }
  }

  if (excluded || status === "hidden" || status === "loading") return null;
  const conversation = bootstrap?.conversations.find(item => item.id === selected);
  const history = selected ? histories[selected] : undefined;
  const draft = selected ? pending[selected] : undefined;
  const canSend = !!conversation?.can_send && history?.can_send !== false;
  const staged = selected ? attachments[selected] ?? [] : [];
  const busy = !!upload || !!draft;

  function initials(name: string | null | undefined) {
    return (name || "?").trim().split(/\s+/).slice(0, 2).map(part => Array.from(part)[0]).join("");
  }
  function conversationTime(value: string) {
    const date = new Date(value);
    return new Intl.DateTimeFormat(locale === "ar" ? "ar-IQ" : "en", {
      numberingSystem: "latn",
      ...(date.toDateString() === new Date().toDateString() ? { hour: "2-digit", minute: "2-digit" } : { month: "short", day: "numeric" }),
    }).format(date);
  }
  const filteredConversations = bootstrap?.conversations.filter(item => !search.trim()
    || `${item.peer.full_name ?? ""} ${item.last_message_preview ?? ""}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())) ?? [];
  const iconButton = "flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-strong hover:bg-surface-elevated focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-material-primary disabled:cursor-not-allowed disabled:opacity-40";
  const avatar = "flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-material-primary-container text-sm font-bold text-material-on-primary-container";

  return <div dir={direction} className="print:hidden">
    <button ref={trigger} type="button" aria-label={`${copy.title}, ${formatNumber(bootstrap?.unreadCount ?? 0)} ${copy.unread}`}
      aria-expanded={open} aria-controls="employee-chat-panel" onClick={() => { setOpen(value => !value); if (!open) refresh(); else requestRef.current?.abort(); }}
      className="fixed bottom-[calc(env(safe-area-inset-bottom)+5.5rem)] end-4 z-[115] flex h-14 w-14 items-center justify-center rounded-full border border-material-primary bg-material-primary text-material-on-primary shadow-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-material-primary md:bottom-5">
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-7 w-7"><path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5H5l-3 2V11.5A8.5 8.5 0 0 1 10.5 3h2a8.5 8.5 0 0 1 8.5 8.5Z"/><path d="M7 9h10M7 13h7"/></svg>
      {!!bootstrap?.unreadCount && <span data-chat-unread-count aria-hidden="true" className="absolute -end-1.5 -top-1.5 flex h-6 min-w-6 items-center justify-center rounded-full bg-red-600 px-1 text-[11px] font-bold leading-none text-white ring-2 ring-white">{formatNumber(Math.min(bootstrap.unreadCount, 99))}{bootstrap.unreadCount > 99 ? "+" : ""}</span>}
    </button>
    <span data-chat-unread-status role="status" aria-live="polite" aria-atomic="true" className="sr-only">{copy.unreadStatus.replace('{count}', formatNumber(bootstrap?.unreadCount ?? 0))}</span>
    {open && <section ref={panel} id="employee-chat-panel" tabIndex={-1} role="dialog" aria-modal="false" aria-label={copy.title}
      className="fixed inset-2 z-[120] flex max-h-[calc(100dvh-1rem)] flex-col overflow-hidden rounded-xl border border-border bg-surface text-foreground shadow-2xl outline-none md:inset-auto md:bottom-22 md:end-5 md:h-[min(680px,calc(100dvh-7rem))] md:max-h-none md:w-[min(820px,calc(100vw-2.5rem))]">
      <button type="button" className={`${iconButton} absolute end-2 top-2 z-10`} aria-label={copy.close} onClick={() => { setOpen(false); requestRef.current?.abort(); trigger.current?.focus(); }}>
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-5 w-5"><path d="m6 6 12 12M6 18 18 6"/></svg>
      </button>
      {!bootstrap ? <div className="flex-1 p-6"><h2 className="mb-5 pe-10 text-lg font-bold">{copy.title}</h2><p className="text-sm text-muted">{copy.unavailable}</p><button className={`${button} mt-3`} onClick={() => void refreshBootstrap()}>{copy.retry}</button></div>
        : <div className="flex min-h-0 flex-1">
          <aside data-chat-conversations aria-label={copy.back} className={`${selected && !choosing ? "hidden md:flex" : "flex"} min-w-0 flex-1 flex-col border-e border-border bg-surface md:w-[280px] md:flex-none`}>
            <header className="flex min-h-16 shrink-0 items-center gap-1 border-b border-border bg-surface-muted px-3 pe-14 md:pe-3">
              {choosing ? <button type="button" aria-label={copy.back} className={iconButton} onClick={() => { setChoosing(false); setSearch(""); }}>
                <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-5 w-5 rtl:rotate-180"><path d="m14 6-6 6 6 6M8 12h12"/></svg>
              </button> : <h2 className="min-w-0 flex-1 truncate text-base font-bold">{copy.title}</h2>}
              {choosing && <h2 className="min-w-0 flex-1 truncate text-sm font-bold">{copy.newChat}</h2>}
              {!choosing && <button type="button" className={iconButton} aria-label={copy.newChat} title={copy.newChat} onClick={() => { setChoosing(true); setSearch(""); }}>
                <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-5 w-5"><path d="M14 4H5a2 2 0 0 0-2 2v13l4-3h11a2 2 0 0 0 2-2v-4M19 2v6M16 5h6"/></svg>
              </button>}
              <button type="button" className={iconButton} aria-label={copy.refresh} title={copy.refresh} onClick={refresh}>
                <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-5 w-5"><path d="M20 7v5h-5M4 17v-5h5"/><path d="M6 7a7 7 0 0 1 12-1l2 3M4 15l2 3a7 7 0 0 0 12-1"/></svg>
              </button>
            </header>
            <div className="shrink-0 px-3 py-3">
              <label htmlFor={choosing ? "chat-contact-search" : "chat-conversation-search"} className="sr-only">{choosing ? copy.search : copy.searchConversations}</label>
              <div className="relative">
                <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="pointer-events-none absolute start-3 top-3 h-5 w-5 text-muted"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/></svg>
                <input id={choosing ? "chat-contact-search" : "chat-conversation-search"} type="search" value={search} maxLength={100} placeholder={choosing ? copy.search : copy.searchConversations}
                  onChange={event => setSearch(event.target.value)} className="min-h-11 w-full rounded-lg border border-transparent bg-surface-muted pe-3 ps-10 text-base placeholder:text-muted focus-visible:border-material-primary focus-visible:outline-2 focus-visible:outline-material-primary md:text-sm" />
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
              {choosing ? contactsLoading ? <p role="status" className="px-4 py-6 text-sm text-muted">{copy.loading}</p> : contacts.length ? contacts.map(contact => <button key={contact.id} disabled={loading}
                className="flex min-h-20 w-full items-center gap-3 border-b border-border/60 px-4 py-3 text-start hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-material-primary disabled:opacity-50" onClick={() => void start(contact.id)}>
                <span aria-hidden="true" className={avatar}>{initials(contact.full_name)}</span><span className="min-w-0"><span className="block truncate text-sm font-semibold">{contact.full_name}</span><span className="mt-1 block text-xs text-muted">{term(contact.role)}{contact.role === "Admin" ? ` · ${copy.systemSupport}` : ""}</span></span>
              </button>) : <p className="px-4 py-6 text-sm leading-relaxed text-muted">{copy.noContacts}</p>
                : filteredConversations.length ? filteredConversations.map(item => <button key={item.id} aria-current={selected === item.id ? "true" : undefined}
                  className={`flex min-h-20 w-full items-center gap-3 border-b border-border/60 px-4 py-3 text-start focus-visible:outline-2 focus-visible:outline-material-primary ${selected === item.id ? "bg-material-primary-container/60" : "hover:bg-surface-muted"}`}
                  onClick={() => { setSelected(item.id); setChoosing(false); setError(""); }}>
                  <span aria-hidden="true" className={avatar}>{initials(item.peer.full_name)}</span>
                  <span className="min-w-0 flex-1"><span className="flex items-baseline justify-between gap-2"><span className="truncate text-sm font-semibold">{item.peer.full_name}</span>{item.last_message_at && <time title={formatDateTime(item.last_message_at)} className={`shrink-0 text-[10px] ${item.unread_count ? "font-semibold text-material-primary" : "text-muted"}`}>{conversationTime(item.last_message_at)}</time>}</span>
                    <span className="mt-1 flex items-center justify-between gap-2"><span dir="auto" className="block min-w-0 flex-1 truncate text-xs text-muted">{item.last_message_preview || copy.noMessages}</span>{item.unread_count > 0 && <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-material-primary px-1 text-[10px] font-bold text-material-on-primary">{formatNumber(item.unread_count)}</span>}</span>
                  </span>
                </button>) : <p className="px-4 py-6 text-sm text-muted">{copy.empty}</p>}
            </div>
            {(bootstrap.canMonitor || bootstrap.canManage) && <div className="flex shrink-0 flex-wrap gap-3 border-t border-border px-4 py-2 text-xs font-semibold text-material-primary">
              <a href="/admin/chat" className="flex min-h-10 items-center underline">{bootstrap.canMonitor ? copy.monitor : copy.settings}</a>
            </div>}
          </aside>
          <div data-chat-thread className={`${selected && !choosing ? "flex" : "hidden md:flex"} min-w-0 flex-1 flex-col bg-background`}>
            <header className="flex min-h-16 shrink-0 items-center gap-3 border-b border-border bg-surface-muted px-3 pe-14">
              {selected && <button type="button" aria-label={copy.back} className={`${iconButton} md:hidden`} onClick={() => { setSelected(null); setChoosing(false); setSearch(""); requestRef.current?.abort(); }}>
                <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-5 w-5 rtl:rotate-180"><path d="m14 6-6 6 6 6M8 12h12"/></svg>
              </button>}
              {selected && <span aria-hidden="true" className={avatar}>{initials(conversation?.peer.full_name)}</span>}
              <div className="min-w-0 flex-1"><h2 className="truncate text-sm font-bold">{selected ? conversation?.peer.full_name || copy.title : copy.title}</h2><p className="mt-0.5 truncate text-xs text-muted">{reconnecting ? copy.reconnecting : copy.employeeChannel}</p></div>
              <button type="button" className={`${iconButton} md:hidden`} aria-label={copy.refresh} title={copy.refresh} onClick={refresh}>
                <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-5 w-5"><path d="M20 7v5h-5M4 17v-5h5"/><path d="M6 7a7 7 0 0 1 12-1l2 3M4 15l2 3a7 7 0 0 0 12-1"/></svg>
              </button>
            </header>
            {selected ? <>
              <div ref={scroll} data-chat-scroll className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 md:px-5"
                style={{ backgroundImage: "radial-gradient(var(--border) 0.7px, transparent 0.7px)", backgroundSize: "18px 18px" }}>
                {history?.hasMore && <div className="mb-4 text-center"><button className={`${button} rounded-full bg-surface px-5 text-xs shadow-sm`} disabled={loading} onClick={() => void loadHistory(selected, history.messages[0]?.seq, true)}>{loading ? copy.loading : copy.older}</button></div>}
                {loading && !history && <p role="status" className="text-center text-sm text-muted">{copy.loading}</p>}
                {!loading && !history?.messages.length && <p className="rounded-lg bg-surface/80 p-3 text-center text-sm text-muted">{copy.noMessages}</p>}
                <ChatMessages messages={history?.messages ?? []} userId={bootstrap.userId} peerReadSeq={Math.max(history?.peer_read_seq ?? 0, conversation?.peer_read_seq ?? 0)} onVisibleSeq={markVisible} />
                {draft && <div className="ms-auto mt-3 max-w-[88%] rounded-xl rounded-se-sm border border-material-primary/15 bg-material-primary-container p-3 text-sm shadow-sm"><p dir="auto" className="whitespace-pre-wrap [overflow-wrap:anywhere]">{draft.body || copy.attachment}</p><p role="status" className={`mt-2 text-xs ${draft.failed ? "text-danger-text" : "text-muted"}`}>{draft.failed ? copy.failed : copy.sending}</p>{draft.failed && <button className={`${button} mt-2 bg-surface`} onClick={() => void send(selected, draft)}>{copy.retry}</button>}</div>}
              </div>
              <div className="max-h-[48%] shrink-0 space-y-2 overflow-y-auto border-t border-border bg-surface-muted px-2 py-2 md:px-3">
                {!canSend && <p className="px-2 text-xs text-warning-text">{copy.blocked}</p>}
                {staged.length > 0 && <div className="flex flex-wrap gap-2 px-1">{staged.map(item => <div key={item.id} className="flex min-w-0 max-w-full items-center gap-2 rounded-lg border border-border bg-surface ps-3 text-xs"><span className="truncate">{item.name} · {fileSize(item.bytes)}</span><button className="min-h-11 shrink-0 px-3 text-material-primary" aria-label={`${copy.remove} ${item.name}`} disabled={busy} onClick={() => setAttachments(current => ({ ...current, [selected]: (current[selected] ?? []).filter(value => value.id !== item.id) }))}>{copy.cancel}</button></div>)}</div>}
                {upload && <div role="status" className="px-2 text-xs"><span>{copy.upload} {upload.percent}%</span><progress value={upload.percent} max={100} className="mt-1 h-1.5 w-full" /><button type="button" className="min-h-10 text-material-primary underline" onClick={() => requestRef.current?.abort()}>{copy.uploadCancel}</button></div>}
                <form onSubmit={event => { event.preventDefault(); submit(); }} className="flex flex-wrap items-end gap-1.5">
                  <input ref={fileInput} type="file" className="hidden" aria-label={copy.attachment} onChange={event => { const file = event.target.files?.[0]; if (file) void uploadFile(file).catch(() => undefined); }} />
                  <button type="button" className={iconButton} aria-label={copy.attachment} title={`${copy.attachment} · ${fileSize(bootstrap.limits.fileBytes)}`} disabled={!canSend || busy || staged.length >= 4} onClick={() => fileInput.current?.click()}>
                    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-6 w-6"><path d="m8 13 6.5-6.5a3 3 0 0 1 4.2 4.2L10 19.4a5 5 0 0 1-7.1-7.1l9-9a2 2 0 0 1 2.8 2.8L6 14.8a1 1 0 0 0 1.4 1.4L16 7.6"/></svg>
                  </button>
                  <label htmlFor="chat-message" className="sr-only">{copy.message}</label>
                  <textarea id="chat-message" dir="auto" rows={1} maxLength={4000} placeholder={copy.message} value={texts[selected] ?? ""} disabled={!canSend}
                    onChange={event => { setTexts(current => ({ ...current, [selected]: event.target.value })); event.currentTarget.style.height = "auto"; event.currentTarget.style.height = `${Math.min(event.currentTarget.scrollHeight, 96)}px`; }}
                    className="block min-h-11 max-h-24 min-w-[100px] flex-1 resize-none rounded-2xl border border-border bg-surface px-4 py-2.5 text-base leading-6 focus-visible:outline-2 focus-visible:outline-material-primary disabled:opacity-50" />
                  <button type="submit" aria-label={copy.send} title={copy.send} className="order-last flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-material-primary text-material-on-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-material-primary disabled:opacity-40" disabled={!canSend || busy || (!(texts[selected] ?? "").trim() && !staged.length)}>
                    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" className="h-5 w-5 rtl:-scale-x-100"><path d="m3 3 19 9-19 9 3-9-3-9Z"/><path d="M6 12h16"/></svg>
                  </button>
                  <VoiceRecorder key={selected} limits={bootstrap.limits} disabled={!canSend || busy} onSend={uploadFile} />
                </form>
                <p className="px-2 text-[10px] text-muted">{copy.fileHint}: {fileSize(bootstrap.limits.fileBytes)}</p>
              </div>
            </> : <div className="flex flex-1 flex-col items-center justify-center gap-4 px-8 text-center">
              <span aria-hidden="true" className="flex h-20 w-20 items-center justify-center rounded-full border border-material-primary/15 bg-material-primary-container/50 text-material-primary"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2" className="h-10 w-10"><path d="M20 11.5a8 8 0 0 1-8 8H5l-3 2v-10a8 8 0 0 1 8-8h2a8 8 0 0 1 8 8Z"/><path d="M7 9h8M7 13h5"/></svg></span>
              <div><h3 className="text-lg font-semibold">{copy.title}</h3><p className="mt-2 max-w-xs text-sm leading-relaxed text-muted">{copy.selectConversation}</p></div>
            </div>}
          </div>
        </div>}
      {error && <p role="alert" className="shrink-0 border-t border-border bg-danger-surface px-4 py-2 text-xs text-danger-text">{copy[error as keyof typeof copy] || copy.unavailable}</p>}
      <div className="flex shrink-0 items-start gap-2 border-t border-border bg-surface px-3 py-2 pb-[max(.5rem,env(safe-area-inset-bottom))] text-[10px] leading-relaxed text-muted">
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="mt-0.5 h-3.5 w-3.5 shrink-0"><path d="M12 3 3 7v5c0 4 4 7 9 9 5-2 9-5 9-9V7l-9-4Z"/><path d="M12 8v5M12 16h.01"/></svg><p>{copy.notice}</p>
      </div>
    </section>}
  </div>;
}
