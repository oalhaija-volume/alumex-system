import { isActiveSystemRoute } from '@/lib/systemScope';

const localOrigin = 'https://alumex.invalid';

/** Keep the virtual device route local, including its query and project focus. */
export function offlineWorkspaceDestination(path: string): string | null {
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\')) return null;
  try {
    const target = new URL(path, localOrigin);
    if (target.origin !== localOrigin) return null;
    return target.pathname + target.search + target.hash;
  } catch { return null; }
}

export function readOfflineWorkspacePath(location: { search: string; hash: string }): string {
  const params = new URLSearchParams(location.search);
  const project = params.get('project');
  const requested = params.get('path') ?? (project && /^[0-9a-f-]{36}$/i.test(project) ? `/initial-measurements/${project}` : '/intake');
  const target = offlineWorkspaceDestination(requested) ?? '/dashboard';
  return target.includes('#') ? target : target + location.hash;
}

export function offlineWorkspaceUrl(path: string, newRegistration = false): string {
  const target = new URL(offlineWorkspaceDestination(path) ?? '/dashboard', localOrigin);
  const params = new URLSearchParams();
  if (newRegistration && /^\/initial-measurements\/[0-9a-f-]{36}$/i.test(target.pathname) && !target.search) {
    params.set('project', target.pathname.split('/')[2]);
  } else params.set('path', target.pathname + target.search);
  return '/offline?' + params.toString() + target.hash;
}

/** An explicit online attempt must not return to the saved device workspace. */
export function onlineWorkspaceUrl(path: string): string {
  let target = new URL('/dashboard', localOrigin);
  if (path.startsWith('/') && !path.startsWith('//') && !path.includes('\\')) {
    try {
      const requested = new URL(path, localOrigin);
      if (requested.origin === localOrigin && isActiveSystemRoute(requested.pathname)
        && requested.pathname !== '/unauthorized') target = requested;
    } catch { /* Use the authorized dashboard entry for invalid destinations. */ }
  }
  target.searchParams.set('__alumex_online', '1');
  return target.pathname + target.search + target.hash;
}
