"use client";

import { useEffect, useRef, useState } from "react";
import { useI18n } from "@/components/i18n/I18nProvider";
import { chatCopy } from "./translations";
import { ChatRequestError } from "./client";
import type { ChatLimits } from "./types";

const button = "min-h-11 rounded-full px-3 text-sm font-semibold hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-material-primary disabled:opacity-50";

export function VoiceRecorder({ limits, disabled, onSend }: {
  limits: ChatLimits; disabled: boolean; onSend: (file: File, durationMs: number) => Promise<void>;
}) {
  const { locale } = useI18n();
  const copy = chatCopy(locale);
  const [state, setState] = useState<"idle" | "requesting" | "recording" | "preview" | "sending">("idle");
  const [error, setError] = useState("");
  const [seconds, setSeconds] = useState(0);
  const [preview, setPreview] = useState("");
  const stream = useRef<MediaStream | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const blob = useRef<Blob | null>(null);
  const started = useRef(0);
  const duration = useRef(0);
  const cancelled = useRef(false);
  const alive = useRef(true);
  const previewUrl = useRef("");
  const stopTracks = () => { stream.current?.getTracks().forEach(track => track.stop()); stream.current = null; };

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false; cancelled.current = true;
      if (recorder.current?.state === "recording") recorder.current.stop();
      stopTracks();
      if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    };
  }, []);
  useEffect(() => {
    if (state !== "recording") return;
    const timer = window.setInterval(() => {
      const elapsed = (performance.now() - started.current) / 1000;
      setSeconds(Math.min(Math.floor(elapsed), limits.voiceSeconds));
      if (elapsed >= limits.voiceSeconds - 0.25 && recorder.current?.state === "recording") {
        duration.current = Math.round(elapsed * 1000);
        recorder.current.stop(); stopTracks();
      }
    }, 50);
    return () => window.clearInterval(timer);
  }, [state, limits.voiceSeconds]);

  function cancel() {
    cancelled.current = true;
    if (recorder.current?.state === "recording") recorder.current.stop();
    stopTracks();
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    previewUrl.current = ""; blob.current = null; setPreview(""); setState("idle"); setSeconds(0); setError("");
  }
  async function record() {
    setError("");
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined" || !window.isSecureContext) {
      setError(copy.unsupported); return;
    }
    const mime = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus", "audio/webm"]
      .find(value => MediaRecorder.isTypeSupported(value));
    if (!mime) { setError(copy.unsupported); return; }
    cancelled.current = false; setState("requesting");
    try {
      const nextStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!alive.current || cancelled.current) { nextStream.getTracks().forEach(track => track.stop()); return; }
      stream.current = nextStream;
      const nextRecorder = new MediaRecorder(nextStream, { mimeType: mime });
      chunks.current = []; duration.current = 0; recorder.current = nextRecorder;
      nextRecorder.ondataavailable = event => {
        if (event.data.size) chunks.current.push(event.data);
        if (chunks.current.reduce((total, chunk) => total + chunk.size, 0) > limits.voiceBytes && nextRecorder.state === "recording") {
          nextRecorder.stop(); stopTracks();
        }
      };
      nextRecorder.onerror = () => { cancelled.current = true; stopTracks(); if (alive.current) { setError(copy.microphone); setState("idle"); } };
      nextRecorder.onstop = () => {
        stopTracks();
        if (!alive.current || cancelled.current) return;
        const recording = new Blob(chunks.current, { type: mime });
        if (!recording.size || recording.size > limits.voiceBytes) { setError(copy.voiceLimit); setState("idle"); return; }
        duration.current ||= Math.min(Math.round(performance.now() - started.current), limits.voiceSeconds * 1000);
        setSeconds(Math.ceil(duration.current / 1000));
        blob.current = recording;
        if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
        previewUrl.current = URL.createObjectURL(recording); setPreview(previewUrl.current); setState("preview");
      };
      started.current = performance.now(); setSeconds(0); nextRecorder.start(250); setState("recording");
    } catch { stopTracks(); if (alive.current) { setError(copy.microphone); setState("idle"); } }
  }
  function stop() {
    duration.current = Math.min(Math.round(performance.now() - started.current), limits.voiceSeconds * 1000);
    if (recorder.current?.state === "recording") recorder.current.stop();
    stopTracks();
  }
  async function send() {
    if (!blob.current) return;
    const extension = blob.current.type.includes("mp4") ? "m4a" : blob.current.type.includes("ogg") ? "ogg" : "webm";
    setError(""); setState("sending");
    try { await onSend(new File([blob.current], `voice-note.${extension}`, { type: blob.current.type }), duration.current); cancel(); }
    catch (failure) {
      if (!alive.current) return;
      const code = failure instanceof ChatRequestError ? failure.code : undefined;
      const message = code === "invalid_file" ? copy.invalidVoice
        : code === "too_large" ? copy.voiceLimit
        : code === "forbidden" ? copy.blocked
        : code === "rate_limited" ? copy.rateLimited
        : failure instanceof DOMException && failure.name === "AbortError" ? copy.voiceUploadCancelled : copy.voiceUploadFailed;
      setState("preview"); setError(message);
    }
  }
  return <div data-chat-voice-recorder className={state === 'idle' && !error ? 'shrink-0' : 'min-w-0 basis-full rounded-xl bg-surface p-2'}>
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      {state === "idle" && <button type="button" aria-label={copy.record} title={copy.record} className="flex h-11 w-11 items-center justify-center rounded-full text-muted hover:bg-surface-muted hover:text-material-primary focus-visible:outline-2 focus-visible:outline-material-primary disabled:opacity-50" disabled={disabled} onClick={() => void record()}><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" className="h-5 w-5"><rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3m-4 0h8"/></svg></button>}
      {state === "requesting" && <><span className="text-xs text-muted">{copy.loading}</span><button type="button" className={button} onClick={cancel}>{copy.cancel}</button></>}
      {state === "recording" && <><span role="status" className="me-auto flex items-center gap-2 text-xs text-danger-text"><span className="h-2 w-2 rounded-full bg-danger-text" aria-hidden="true"/>{copy.recording} · {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</span><button type="button" className={`${button} bg-danger-surface text-danger-text`} onClick={stop}>{copy.stop}</button><button type="button" className={`${button} text-muted`} onClick={cancel}>{copy.cancel}</button></>}
      {(state === "preview" || state === "sending") && <><audio controls src={preview} aria-label={copy.preview} className="h-10 min-w-0 flex-1 basis-[65%]" /><span className="text-xs text-muted">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</span><button type="button" className={`${button} bg-material-primary text-material-on-primary`} disabled={disabled || state === "sending"} onClick={() => void send()}>{state === "sending" ? copy.sending : copy.send}</button><button type="button" className={`${button} text-muted`} disabled={state === "sending"} onClick={cancel}>{copy.cancel}</button></>}
    </div>
    {error && <p role="alert" className="text-xs text-danger-text">{error}</p>}
  </div>;
}
