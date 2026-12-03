'use client';

import { useEffect, useSyncExternalStore, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { completeNavigation, getNavigationRevision, installNavigationHistory, setNavigationUser, subscribeNavigation } from '@/lib/navigation/historyState';
import { NavigationPath } from './NavigationPath';

export function NavigationHistory({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const revision = useSyncExternalStore(subscribeNavigation, getNavigationRevision, () => 0);
  useEffect(() => {
    const dispose = installNavigationHistory();
    let live = true;
    let authVersion = 0;
    let auth: ReturnType<typeof createClient>['auth'];
    try { auth = createClient().auth; }
    catch { setNavigationUser(null); return dispose; }
    const { data: { subscription } } = auth.onAuthStateChange((_event, session) => {
      authVersion++;
      if (live) setNavigationUser(session?.user.id ?? null);
    });
    const initialVersion = authVersion;
    void auth.getSession().then(({ data }) => {
      if (live && authVersion === initialVersion) setNavigationUser(data.session?.user.id ?? null);
    }).catch(() => { if (live && authVersion === initialVersion) setNavigationUser(null); });
    return () => { live = false; subscription.unsubscribe(); dispose(); };
  }, []);
  useEffect(() => { completeNavigation(pathname); }, [pathname, revision]);
  return <NavigationPath value={pathname}>{children}</NavigationPath>;
}
