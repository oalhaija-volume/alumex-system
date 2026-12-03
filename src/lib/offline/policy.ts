// All roles use live server data. Retained device records are kept only for
// authenticated recovery of work saved before offline work was disabled.
export const indoorOnlineRequiredMessage = 'This account requires an internet connection. Reconnect to continue.';

export function canUseOfflineWorkspace(_role?: string | null): boolean {
  void _role;
  return false;
}

const ONLINE_ONLY_USER = 'alumex-online-only-user';
let verifiedOnlineUser: string | null | undefined;

export function setIndoorOnlineUser(userId: string | null): void {
  if (typeof window === 'undefined') return;
  verifiedOnlineUser = userId;
  // Online work must remain usable when the browser blocks device storage.
  try {
    if (userId) localStorage.setItem(ONLINE_ONLY_USER, userId);
    else localStorage.removeItem(ONLINE_ONLY_USER);
  } catch { /* This tab keeps the verified policy in memory. */ }
}

export function isIndoorOnlineUser(userId: string | null | undefined): boolean {
  if (!userId || typeof window === 'undefined') return false;
  if (verifiedOnlineUser !== undefined) return verifiedOnlineUser === userId;
  try { return localStorage.getItem(ONLINE_ONLY_USER) === userId; }
  catch { return false; }
}
