"use client";

import { Fragment, useEffect, useRef } from "react";
import { useI18n } from "@/components/i18n/I18nProvider";
import { chatCopy } from "./translations";
import type { ChatMessage } from "./types";

export function attachmentUrl(id: string, monitor = false, download = false) {
  const query = new URLSearchParams();
  if (monitor) query.set("monitor", "1");
  if (download) query.set("download", "1");
  return `/api/chat/attachments/${encodeURIComponent(id)}${query.size ? `?${query}` : ""}`;
}
export function fileSize(bytes: number) {
  return bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
function attachmentLabel(name: string, mime: string, kind: string) {
  if (kind === 'image' && mime === 'image/jpeg') return 'JPEG';
  if (mime === 'application/pdf') return 'PDF';
  const extension = name.split('.').length > 1 ? name.split('.').at(-1) : '';
  return extension && /^[a-z0-9]{1,8}$/i.test(extension) ? extension.toUpperCase() : 'FILE';
}

export function ChatMessages({ messages, userId, peerReadSeq = 0, monitor = false, senderNames = {}, onVisibleSeq }: {
  messages: ChatMessage[]; userId?: string; peerReadSeq?: number; monitor?: boolean;
  senderNames?: Record<string, string>; onVisibleSeq?: (seq: number) => void;
}) {
  const { locale, formatDateTime, formatDate } = useI18n();
  const copy = chatCopy(locale);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!root.current || !onVisibleSeq || monitor) return;
    const scrollRoot = root.current.closest("[data-chat-scroll]");
    const observer = new IntersectionObserver(entries => {
      if (document.visibilityState !== "visible" || !document.hasFocus()) return;
      const visible = entries.filter(entry => entry.isIntersecting && entry.intersectionRatio >= 0.1)
        .map(entry => Number((entry.target as HTMLElement).dataset.seq));
      if (visible.length) onVisibleSeq(Math.max(...visible));
    }, { root: scrollRoot, threshold: [0.1, 0.5, 1] });
    root.current.querySelectorAll("[data-seq]").forEach(node => observer.observe(node));
    const reconsider = () => {
      observer.disconnect();
      root.current?.querySelectorAll("[data-seq]").forEach(node => observer.observe(node));
    };
    window.addEventListener("focus", reconsider);
    document.addEventListener("visibilitychange", reconsider);
    return () => {
      observer.disconnect();
      window.removeEventListener("focus", reconsider);
      document.removeEventListener("visibilitychange", reconsider);
    };
  }, [messages, monitor, onVisibleSeq]);

  const clock = new Intl.DateTimeFormat(locale === 'ar' ? 'ar-IQ' : 'en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, numberingSystem: 'latn' });
  const today = new Date(), yesterday = new Date(); yesterday.setDate(yesterday.getDate() - 1);
  const dayLabel = (date: Date) => date.toDateString() === today.toDateString() ? copy.today : date.toDateString() === yesterday.toDateString() ? copy.yesterday : formatDate(date);

  return <div ref={root} className="flex min-w-0 flex-col gap-1.5">
    {messages.map((message, index) => {
      const own = message.sender_id === userId;
      const date = new Date(message.created_at), previous = messages[index - 1];
      const newDay = !previous || date.toDateString() !== new Date(previous.created_at).toDateString();
      const startsGroup = newDay || previous.sender_id !== message.sender_id;
      const read = message.seq <= peerReadSeq;
      return <Fragment key={message.id}>
        {newDay && <div className="sticky top-0 z-[1] mx-auto my-3 w-fit rounded-lg bg-surface/95 px-3 py-1.5 text-[11px] font-medium text-muted shadow-sm"><time dateTime={message.created_at.slice(0, 10)}>{dayLabel(date)}</time></div>}
        <article data-seq={message.seq}
          className={`relative w-fit min-w-24 max-w-[88%] break-words rounded-lg px-2.5 pb-1.5 pt-2 text-[13px] leading-relaxed shadow-[0_1px_1px_rgb(0_0_0/8%)] sm:max-w-[82%] ${own ? "ms-auto bg-material-primary-container text-foreground" : "me-auto bg-surface text-foreground"} ${startsGroup ? own ? 'mt-1 rounded-se-none' : 'mt-1 rounded-ss-none' : ''}`}>
        {startsGroup && <svg aria-hidden="true" viewBox="0 0 12 12" className={`absolute top-0 h-3 w-3 rtl:-scale-x-100 ${own ? '-end-[7px] text-material-primary-container' : '-start-[7px] text-surface'}`}><path fill="currentColor" d={own ? 'M0 0h12L0 12Z' : 'M0 0h12v12Z'} /></svg>}
        {monitor && startsGroup && <p className="mb-1 text-xs font-semibold text-material-primary">{senderNames[message.sender_id] || message.sender_id}</p>}
        {message.body && <p dir="auto" className="whitespace-pre-wrap px-0.5 [overflow-wrap:anywhere]">{message.body}</p>}
        {(message.attachments ?? []).map(attachment => <div key={attachment.id} className="mb-1 mt-1 min-w-0 overflow-hidden rounded-lg bg-background/60 p-2">
          {attachment.kind === "image" && attachment.mime === "image/jpeg" && <a href={attachmentUrl(attachment.id, monitor)} target="_blank" rel="noreferrer" aria-label={`${copy.open} ${attachment.name}`}>
            {/* Private authenticated media endpoint cannot use the public image optimizer. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={attachmentUrl(attachment.id, monitor)} alt={attachment.name} loading="lazy" width="280" height="180" className="mb-2 max-h-60 w-full rounded-md object-contain" />
          </a>}
          {attachment.kind === "voice"
            ? <><p className="mb-2 flex items-center gap-2 text-xs text-muted"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-4 w-4"><rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3m-4 0h8"/></svg>{copy.voice} · {Math.ceil((attachment.duration_ms ?? 0) / 1000)}s</p><audio aria-label={copy.voice} controls preload="none" src={attachmentUrl(attachment.id, monitor)} className="h-10 w-full min-w-0" /></>
            : <div className="flex min-w-0 items-center gap-2.5">{attachment.kind !== 'image' && <span aria-hidden="true" className={`flex h-11 min-w-9 shrink-0 items-center justify-center rounded-md px-1 text-[10px] font-bold ${attachment.mime === 'application/pdf' ? 'bg-danger-surface text-danger-text' : 'bg-surface-muted text-muted'}`}>{attachmentLabel(attachment.name, attachment.mime, attachment.kind)}</span>}<div className="min-w-0"><p className="font-medium [overflow-wrap:anywhere]">{attachment.name}</p><p className="mt-0.5 text-[11px] text-muted">{attachmentLabel(attachment.name, attachment.mime, attachment.kind)} · {fileSize(attachment.bytes)}</p></div></div>}
          <div className="mt-1 flex flex-wrap gap-5 text-xs font-semibold text-material-primary">
            <a href={attachmentUrl(attachment.id, monitor)} target="_blank" rel="noreferrer" className="flex min-h-11 items-center gap-1 hover:underline">{copy.open}<svg aria-hidden="true" className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M14 3h7v7m0-7L10 14m0-9H4v15h15v-6"/></svg></a>
            <a href={attachmentUrl(attachment.id, monitor, true)} download className="flex min-h-11 items-center gap-1 hover:underline">{copy.download}<svg aria-hidden="true" className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/></svg></a>
          </div>
        </div>)}
        <div className="mt-1 flex items-center justify-end gap-1.5 ps-5 text-[10px] leading-none text-muted">
          <time dateTime={message.created_at} title={formatDateTime(message.created_at)}>{clock.format(date)}</time>
          {own && !monitor && <span title={read ? copy.read : copy.sent} aria-label={read ? copy.read : copy.sent} className={read ? 'text-material-primary' : 'text-muted'}><svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="m4 12 4 4L19 5"/>{read && <path d="m11 15 2 2L24 6"/>}</svg></span>}
        </div>
      </article></Fragment>;
    })}
  </div>;
}
