type Entry = {
  id: string;
  url: string;
  user: string | null;
  values: Record<string, unknown>;
  revision: number;
  x: number;
  y: number;
};

const stateKey = '__alumexView';
const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();
let user: string | null | undefined;
let revision = 0;
let persist: ((entry: Entry) => void) | undefined;
let restore: { id: string; x: number; y: number } | undefined;
let stopRestoring: (() => void) | undefined;

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const url = () => window.location.pathname + window.location.search + window.location.hash;
const emit = () => { revision++; for (const listener of listeners) listener(); };
const currentState = () => record(window.history.state) ? window.history.state as Record<string, unknown> : {};

function saveEntry(entry: Entry) {
  if (persist) { persist(entry); return; }
  try { window.history.replaceState({ ...currentState(), [stateKey]: entry }, '', entry.url); }
  catch { /* View restoration must not require browser storage access. */ }
}

function currentEntry(): Entry | null {
  if (typeof window === 'undefined') return null;
  const value = currentState()[stateKey];
  if (!record(value) || typeof value.id !== 'string' || value.url !== url()
    || !(value.user === null || typeof value.user === 'string') || !record(value.values)
    || typeof value.revision !== 'number' || typeof value.x !== 'number' || typeof value.y !== 'number') return null;
  const cached = entries.get(value.id);
  if (cached && cached.revision === value.revision) return cached;
  const entry = value as Entry;
  entries.set(entry.id, entry);
  if (entries.size > 100) entries.delete(entries.keys().next().value!);
  return entry;
}

function fresh(target: string): Entry {
  return { id: crypto.randomUUID(), url: target, user: user ?? null, values: {}, revision: 0, x: 0, y: 0 };
}

function ensureEntry(): Entry {
  const entry = currentEntry();
  if (entry && (user === undefined || entry.user === user)) return entry;
  const created = fresh(url());
  entries.set(created.id, created);
  saveEntry(created);
  return created;
}

export function setNavigationUser(id: string | null) {
  if (user === id) return;
  const previous = user;
  const entry = currentEntry();
  user = id;
  const initial = previous === undefined && entry?.user === null;
  if (entry?.user !== id && !initial) { stopRestoring?.(); restore = undefined; }
  if (typeof window !== 'undefined') {
    if (initial && entry) { entry.user = id; saveEntry(entry); }
    else ensureEntry();
  }
  emit();
}

export const getNavigationRevision = () => revision;
export function subscribeNavigation(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function hasNavigationState(key: string): boolean {
  const entry = currentEntry();
  return !!entry && (user === undefined || entry.user === user) && Object.hasOwn(entry.values, key);
}

export function getNavigationEntryId(): string | null {
  const entry = currentEntry();
  return entry && (entry.user === user || user === undefined && entry.user === null) ? entry.id : null;
}

export function readNavigationState<T>(key: string, fallback: T): T {
  const entry = currentEntry();
  return getNavigationEntryId() && entry && Object.hasOwn(entry.values, key) ? entry.values[key] as T : fallback;
}

export function writeNavigationState<T>(key: string, value: T) {
  if (typeof window === 'undefined') return;
  const entry = ensureEntry();
  if (user === undefined && entry.user !== null) return;
  entry.values = { ...entry.values, [key]: value };
  entry.revision++;
  entries.set(entry.id, entry);
  // Only view controls are stored here. Server records and edit drafts remain
  // in their existing authorized loaders and durable workflows.
  saveEntry(entry);
  emit();
}

export function installNavigationHistory(): () => void {
  const history = window.history;
  const push = history.pushState;
  const replace = history.replaceState;
  const previousScrollMode = history.scrollRestoration;
  let scrollTimer: ReturnType<typeof setTimeout> | undefined;
  let active = currentEntry();

  const save = (entry: Entry) => {
    if (entry.url !== url()) return;
    active = entry;
    try { replace.call(history, { ...currentState(), [stateKey]: entry }, '', entry.url); }
    catch { /* Restricted browser state must not block normal navigation. */ }
  };
  persist = save;
  const capture = () => {
    if (window.location.pathname === '/offline' || restore) return;
    const entry = currentEntry();
    if (!entry) return;
    entry.x = window.scrollX; entry.y = window.scrollY;
    save(entry);
  };
  const targetUrl = (value?: string | URL | null) => {
    const target = new URL(value == null ? window.location.href : String(value), window.location.href);
    return target.pathname + target.search + target.hash;
  };
  const pushState: History['pushState'] = function (data, unused, destination) {
    capture(); stopRestoring?.(); restore = undefined;
    const entry = fresh(targetUrl(destination));
    const next = record(data) ? data : {};
    push.call(history, { ...next, [stateKey]: entry }, unused, destination);
    entries.set(entry.id, entry);
    active = entry;
    emit();
  };
  const replaceState: History['replaceState'] = function (data, unused, destination) {
    const target = targetUrl(destination);
    const supplied = record(data) ? data[stateKey] : null;
    const existing = currentEntry();
    const samePage = existing && new URL(existing.url, window.location.origin).pathname === new URL(target, window.location.origin).pathname;
    const entry = record(supplied) && supplied.url === target ? supplied as Entry
      : samePage ? { ...existing, url: target } : fresh(target);
    replace.call(history, { ...(record(data) ? data : {}), [stateKey]: entry }, unused, destination);
    entries.set(entry.id, entry);
    active = entry;
    emit();
  };
  const traversed = () => {
    // Manual restoration leaves the outgoing viewport available during
    // popstate, even if Back immediately follows an unreported scroll.
    if (active && !restore && new URL(active.url, window.location.origin).pathname !== '/offline' && active.id !== currentEntry()?.id) {
      active.x = window.scrollX; active.y = window.scrollY;
    }
    stopRestoring?.();
    const entry = ensureEntry();
    active = entry;
    restore = window.location.pathname === '/offline' ? undefined : { id: entry.id, x: entry.x, y: entry.y };
    emit();
  };
  const hashChanged = () => { ensureEntry(); emit(); };
  const shown = (event: PageTransitionEvent) => { if (event.persisted) traversed(); };
  const scrolled = () => {
    if (restore || window.location.pathname === '/offline') return;
    const entry = currentEntry();
    if (entry) { entry.x = window.scrollX; entry.y = window.scrollY; }
    clearTimeout(scrollTimer); scrollTimer = setTimeout(capture, 100);
  };
  const cancel = () => { stopRestoring?.(); restore = undefined; };
  history.pushState = pushState;
  history.replaceState = replaceState;
  // The root controller owns online restoration after async content appears;
  // the device workspace owns its own scroll restoration.
  history.scrollRestoration = 'manual';
  const initialEntry = currentEntry();
  ensureEntry();
  if (initialEntry && window.location.pathname !== '/offline') restore = { id: initialEntry.id, x: initialEntry.x, y: initialEntry.y };
  window.addEventListener('popstate', traversed);
  window.addEventListener('hashchange', hashChanged);
  window.addEventListener('scroll', scrolled, { passive: true });
  window.addEventListener('pagehide', capture);
  window.addEventListener('pageshow', shown);
  window.addEventListener('wheel', cancel, { passive: true });
  window.addEventListener('touchstart', cancel, { passive: true });
  window.addEventListener('keydown', cancel);
  emit();
  return () => {
    capture(); clearTimeout(scrollTimer); cancel();
    if (history.pushState === pushState) history.pushState = push;
    if (history.replaceState === replaceState) history.replaceState = replace;
    history.scrollRestoration = previousScrollMode;
    if (persist === save) persist = undefined;
    window.removeEventListener('popstate', traversed);
    window.removeEventListener('hashchange', hashChanged);
    window.removeEventListener('scroll', scrolled);
    window.removeEventListener('pagehide', capture);
    window.removeEventListener('pageshow', shown);
    window.removeEventListener('wheel', cancel);
    window.removeEventListener('touchstart', cancel);
    window.removeEventListener('keydown', cancel);
  };
}

// Called after the Next route has committed, so the outgoing page cannot
// prematurely satisfy the saved scroll height. Wait for its live data to render.
export function completeNavigation(pathname: string) {
  if (!restore || pathname !== window.location.pathname || pathname === '/offline') return;
  const target = restore;
  if (currentEntry()?.id !== target.id) return;
  if (stopRestoring) return;
  let frame = 0;
  const observer = new ResizeObserver(() => { cancelAnimationFrame(frame); frame = requestAnimationFrame(attempt); });
  const timeout = setTimeout(stop, 10000);
  function stop() {
    cancelAnimationFrame(frame); clearTimeout(timeout); observer.disconnect();
    if (restore === target) restore = undefined;
    stopRestoring = undefined;
  }
  function attempt() {
    if (currentEntry()?.id !== target.id) { stop(); return; }
    const height = Math.max(document.documentElement.scrollHeight, document.body.scrollHeight);
    if (height < target.y + window.innerHeight - 1) return;
    window.scrollTo({ left: target.x, top: target.y, behavior: 'instant' });
    stop();
  }
  stopRestoring = stop;
  observer.observe(document.body);
  frame = requestAnimationFrame(attempt);
}
