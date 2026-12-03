import { offlineWorkspaceDestination, offlineWorkspaceUrl, readOfflineWorkspacePath } from './navigation';

type Position = { x: number; y: number };
type Entry = Position & { id: string; path: string };
export type OfflineNavigation = { path: string; kind: 'initial' | 'push' | 'traverse' };
const entryKey = '__alumexOffline';
// Keep viewport positions when App Router temporarily unmounts /offline. Its
// browser entry still exists and can be reached again with Forward.
const positions = new Map<string, Position>();

function entry(value: unknown): Entry | null {
  if (!value || typeof value !== 'object') return null;
  const candidate = (value as Record<string, unknown>)[entryKey];
  if (!candidate || typeof candidate !== 'object') return null;
  const saved = candidate as Record<string, unknown>;
  return typeof saved.id === 'string' && typeof saved.path === 'string' && typeof saved.x === 'number'
    && Number.isFinite(saved.x) && saved.x >= 0 && typeof saved.y === 'number' && Number.isFinite(saved.y) && saved.y >= 0
    ? saved as Entry : null;
}

function mergeState(value: unknown, saved: Entry) {
  return { ...(value && typeof value === 'object' ? value : {}), [entryKey]: saved };
}

// Content often arrives after the route changes. Wait for its height rather
// than saving the browser's temporary, clamped scroll position as the result.
function restorePosition(browser: Window, position: Position, complete: () => void) {
  let frame = 0;
  let active = true;
  const stop = () => {
    if (!active) return;
    active = false;
    browser.cancelAnimationFrame(frame);
    observer.disconnect();
    browser.clearTimeout(timer);
    for (const event of ['wheel', 'touchstart', 'pointerdown', 'keydown']) browser.removeEventListener(event, stop);
    complete();
  };
  const apply = () => {
    if (!active) return;
    browser.scrollTo({ left: position.x, top: position.y, behavior: 'instant' });
    if (Math.abs(browser.scrollX - position.x) < 2 && Math.abs(browser.scrollY - position.y) < 2) stop();
  };
  const observer = new MutationObserver(() => {
    browser.cancelAnimationFrame(frame);
    frame = browser.requestAnimationFrame(apply);
  });
  observer.observe(browser.document.body, { childList: true, subtree: true });
  for (const event of ['wheel', 'touchstart', 'pointerdown', 'keydown']) browser.addEventListener(event, stop, { passive: true });
  const timer = browser.setTimeout(stop, 15000);
  frame = browser.requestAnimationFrame(apply);
  return stop;
}

/** One device document hosts several screens; each needs a real history entry. */
export function createOfflineHistory(browser: Window, onNavigate: (navigation: OfflineNavigation) => void) {
  const path = readOfflineWorkspacePath(browser.location);
  const previous = entry(browser.history.state);
  let current: Entry = previous?.path === path ? { ...previous, ...(positions.get(previous.id) ?? {}) }
    : { id: browser.crypto.randomUUID(), path, x: 0, y: 0 };
  const previousRestoration = browser.history.scrollRestoration;
  let cancelRestore: (() => void) | undefined;
  let restoring = false;
  browser.history.scrollRestoration = 'manual';
  browser.history.replaceState(mergeState(browser.history.state, current), '', browser.location.href);

  const remember = () => {
    if (restoring || browser.location.pathname !== '/offline' || readOfflineWorkspacePath(browser.location) !== current.path) return;
    positions.set(current.id, { x: Math.max(0, browser.scrollX), y: Math.max(0, browser.scrollY) });
  };
  const persist = () => {
    remember();
    if (browser.location.pathname !== '/offline' || readOfflineWorkspacePath(browser.location) !== current.path) return;
    current = { ...current, ...(positions.get(current.id) ?? {}) };
    browser.history.replaceState(mergeState(browser.history.state, current), '', browser.location.href);
  };
  const show = (kind: OfflineNavigation['kind'], preservePosition: boolean) => {
    cancelRestore?.();
    restoring = preservePosition || !current.path.includes('#');
    onNavigate({ path: current.path, kind });
    if (restoring) cancelRestore = restorePosition(browser, current, () => { restoring = false; remember(); });
  };
  const traverse = () => {
    // With manual restoration the departing viewport is still available when
    // popstate fires, including an immediate scroll followed by Back.
    if (!restoring) positions.set(current.id, { x: Math.max(0, browser.scrollX), y: Math.max(0, browser.scrollY) });
    if (browser.location.pathname !== '/offline') return;
    const path = readOfflineWorkspacePath(browser.location);
    const saved = entry(browser.history.state);
    if (saved?.id === current.id && path === current.path) return;
    const nativeFragment = saved?.id === current.id && path.includes('#') && path.split('#')[0] === current.path.split('#')[0];
    cancelRestore?.();
    current = saved?.path === path ? { ...saved, ...(positions.get(saved.id) ?? {}) }
      : { id: browser.crypto.randomUUID(), path, x: 0, y: 0 };
    browser.history.replaceState(mergeState(browser.history.state, current), '', browser.location.href);
    show(nativeFragment ? 'push' : 'traverse', !nativeFragment);
  };
  browser.addEventListener('popstate', traverse);
  browser.addEventListener('hashchange', traverse);
  browser.addEventListener('scroll', remember, { passive: true });
  browser.addEventListener('pagehide', persist);
  show(previous?.path === path ? 'traverse' : 'initial', previous?.path === path);

  return {
    navigate(next: string, newRegistration = false) {
      const destination = offlineWorkspaceDestination(next);
      if (!destination || destination === current.path) return false;
      next = destination;
      cancelRestore?.();
      persist();
      current = { id: browser.crypto.randomUUID(), path: next, x: 0, y: 0 };
      browser.history.pushState(mergeState(browser.history.state, current), '', offlineWorkspaceUrl(next, newRegistration));
      show('push', false);
      return true;
    },
    dispose() {
      persist(); cancelRestore?.();
      browser.removeEventListener('popstate', traverse);
      browser.removeEventListener('hashchange', traverse);
      browser.removeEventListener('scroll', remember);
      browser.removeEventListener('pagehide', persist);
      browser.history.scrollRestoration = previousRestoration;
    },
  };
}
