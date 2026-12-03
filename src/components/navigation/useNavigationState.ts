'use client';

import { useCallback, useContext, useRef, useState, useSyncExternalStore, type Dispatch, type SetStateAction } from 'react';
import { getNavigationEntryId, readNavigationState, subscribeNavigation, writeNavigationState } from '@/lib/navigation/historyState';
import { NavigationPath } from './NavigationPath';

export function useNavigationState<T>(key: string, initial: T | (() => T)): [T, Dispatch<SetStateAction<T>>] {
  const [fallback] = useState(() => ({ value: typeof initial === 'function' ? (initial as () => T)() : initial }));
  // Next can render the destination before committing its browser URL. The
  // layout's router pathname keeps that render separate from the outgoing entry.
  const routerPath = useContext(NavigationPath);
  const [mountedPath] = useState(() => typeof window === 'undefined' ? null : window.location.pathname);
  const source = routerPath ?? mountedPath;
  const [server] = useState(() => ({ entry: null as string | null, value: fallback.value }));
  const last = useRef(server);
  const snapshot = useCallback(() => {
    // Keep an outgoing screen bound to its state until Next replaces it.
    if (source && source !== window.location.pathname) return last.current;
    const entry = getNavigationEntryId();
    const value = readNavigationState(key, fallback.value);
    if (last.current.entry !== entry || !Object.is(last.current.value, value)) last.current = { entry, value };
    return last.current;
  }, [key, fallback, source]);
  const serverSnapshot = useCallback(() => server, [server]);
  const { entry, value } = useSyncExternalStore(subscribeNavigation, snapshot, serverSnapshot);
  const setValue: Dispatch<SetStateAction<T>> = useCallback(next => {
    if (source && source !== window.location.pathname) return;
    if (getNavigationEntryId() !== entry) return;
    const previous = readNavigationState(key, fallback.value);
    writeNavigationState(key, typeof next === 'function' ? (next as (value: T) => T)(previous) : next);
  }, [key, entry, fallback, source]);
  return [value, setValue];
}
