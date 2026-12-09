"use client";

import { useCallback, useEffect, useRef } from 'react';
import { playNotificationChime } from '@/lib/notifications/sound';
import { ChatIncomingTracker, type IncomingChatAlert, type IncomingChatSnapshot } from './notificationState';

type Heard = Record<string, number>;

export function useChatNotifications(enabled = true) {
  const tracker = useRef(new ChatIncomingTracker());
  const audio = useRef<AudioContext | null>(null);
  const generation = useRef(0);
  const memory = useRef(new Map<string, Heard>());

  const closeAudio = useCallback(() => {
    generation.current++;
    const context = audio.current; audio.current = null;
    if (context && context.state !== 'closed') void context.close().catch(() => {});
  }, []);

  const alert = useCallback((message: IncomingChatAlert) => {
    const expectedGeneration = generation.current;
    const play = () => {
      if (expectedGeneration !== generation.current || tracker.current.actorId !== message.actorId || audio.current?.state !== 'running') return;
      const key = `alumex-chat-sound:${message.actorId}`;
      let heard = memory.current.get(message.actorId) ?? {};
      try {
        const parsed: unknown = JSON.parse(localStorage.getItem(key) ?? '{}');
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          heard = Object.fromEntries(Object.entries(parsed).filter(([id, seq]) => id.length <= 64 && typeof seq === 'number' && Number.isSafeInteger(seq) && seq >= 0)) as Heard;
        }
      } catch { /* Session memory still prevents repeat tones if storage is unavailable. */ }
      if ((heard[message.conversationId] ?? 0) >= message.seq) return;
      const bounded = Object.fromEntries([...Object.entries(heard).filter(([id]) => id !== message.conversationId), [message.conversationId, message.seq]].slice(-500)) as Heard;
      memory.current.set(message.actorId, bounded);
      try { localStorage.setItem(key, JSON.stringify(bounded)); } catch { /* Audio remains optional. */ }
      try { playNotificationChime(audio.current); } catch { /* Message delivery never depends on sound. */ }
    };
    // Claim a sequence while holding the browser's origin-scoped lock so two
    // open tabs do not play the same incoming notification twice.
    if (navigator.locks) void navigator.locks.request(`alumex-chat-sound:${message.actorId}`, play).catch(() => {});
    else play();
  }, []);

  const snapshot = useCallback((value: IncomingChatSnapshot) => {
    if (tracker.current.actorId && tracker.current.actorId !== value.userId) closeAudio();
    tracker.current.snapshot(value).forEach(alert);
  }, [alert, closeAudio]);

  const incoming = useCallback((value: unknown) => {
    const message = tracker.current.incoming(value);
    if (message) alert(message);
  }, [alert]);

  const reset = useCallback(() => { tracker.current.reset(); closeAudio(); }, [closeAudio]);

  useEffect(() => {
    if (!enabled) { reset(); return; }
    const unlock = () => {
      try {
        const Constructor = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Constructor) return;
        if (!audio.current || audio.current.state === 'closed') audio.current = new Constructor();
        // Called directly during an ordinary app gesture, including mobile Safari.
        if (audio.current.state !== 'running') void audio.current.resume().catch(() => {});
      } catch { /* Unsupported or blocked audio leaves the chat fully usable. */ }
    };
    window.addEventListener('pointerup', unlock, { passive: true });
    window.addEventListener('keydown', unlock);
    return () => {
      window.removeEventListener('pointerup', unlock);
      window.removeEventListener('keydown', unlock);
      reset();
    };
  }, [enabled, reset]);

  return { snapshot, incoming, reset };
}
