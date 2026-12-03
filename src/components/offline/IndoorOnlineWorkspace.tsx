"use client";

import { useEffect, useState, type ReactNode } from 'react';
import { useI18n } from '@/components/i18n/I18nProvider';
import { isFieldOnline, setFieldConnectionAvailable, syncFieldChanges } from '@/lib/offline/client';
import { syncOfflineQuotations, quotationSyncStatus, canAccessOfflineQuotationDraft } from '@/lib/offline/quotations';
import { activeFieldUser, readStoredFieldState, setFieldUser, updateFieldState } from '@/lib/offline/store';
import { setIndoorOnlineUser } from '@/lib/offline/policy';
import { onlineWorkspaceUrl } from '@/lib/offline/navigation';
import { visibleFieldState } from '@/lib/offline/projectAccess';
import { canAccessRoute, canPrepareQuotation, defaultRouteForRole } from '@/lib/auth/permissions';
import { isAppRole, type AppRole } from '@/lib/auth/roles';
import type { FieldActor, FieldState } from '@/lib/offline/types';
import { notifyWorkspaceChanged } from '@/lib/workflow/workspaceEvents';
import { SyncConflicts } from './SyncConflicts';
import { QuotationSyncConflicts } from './QuotationSyncConflicts';

const salesRoles: readonly string[] = ['Admin', 'Sales Director', 'CEO', 'Company Owner', 'Indoor Sales', 'Sales Manager', 'Outdoor Sales'];
const connectionPrompt = 'Connect to the internet to continue using the system.';
const activeAccount = () => { try { return activeFieldUser(); } catch { return null; } };

/** Every role uses the live server. Device records are retained only for recovery. */
export function IndoorOnlineWorkspace({ children, recoveryOnly = false, onlinePath = '/dashboard', role }: {
  children?: ReactNode;
  recoveryOnly?: boolean;
  onlinePath?: string;
  role?: AppRole;
}) {
  const { term, errorMessage, formatNumber } = useI18n();
  const [online, setOnline] = useState(() => typeof navigator !== 'undefined' && navigator.onLine);
  const [verified, setVerified] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [state, setState] = useState<FieldState | null>(null);
  const [pending, setPending] = useState(0);
  const [error, setError] = useState('');
  const [syncError, setSyncError] = useState('');
  const [accountRole, setAccountRole] = useState<AppRole | undefined>(role);

  useEffect(() => {
    let mounted = true, connecting = false, recovering = false;
    let employee: string | null = null;
    let verifiedActor: FieldActor | null = null;
    let recoverAccount = false;
    let recoveryVersion = 0, savedVersion = 0;
    const controller = new AbortController();
    async function readSaved() {
      const version = ++savedVersion;
      if (!employee || !recoverAccount || activeAccount() !== employee || !verifiedActor) {
        if (mounted) { setState(null); setPending(0); }
        return;
      }
      const raw = await readStoredFieldState(employee).catch(() => null);
      if (!mounted || activeAccount() !== employee || version !== savedVersion) return;
      setPending(raw?.actor.id === employee ? raw.queue.length + quotationSyncStatus(raw).pending : 0);
      const scoped = raw?.actor.id === employee ? visibleFieldState({ ...raw, actor: verifiedActor }) : null;
      // Commercial recovery is withheld until its current server access is checked.
      setState(scoped ? { ...scoped, quotations: undefined } : null);
      if (!scoped?.quotations || !canPrepareQuotation(verifiedActor.role)) return;
      const ids = [...new Set([...scoped.quotations.queue.map(operation => operation.projectId),
        ...scoped.quotations.archived.map(archive => archive.operation.projectId)])]
        .filter(id => /^[0-9a-f-]{36}$/i.test(id));
      const permissions = new Map<string, 'full' | 'prices'>();
      for (let offset = 0; offset < ids.length; offset += 10) {
        await Promise.all(ids.slice(offset, offset + 10).map(async id => {
          try {
            const response = await fetch('/api/sales-flow/' + id, {
              cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
            });
            if (!response.ok || response.headers.get('X-Alumex-Actor') !== employee) return;
            const current = await response.json() as { quotationAccess?: string };
            permissions.set(id, current.quotationAccess === 'prices' ? 'prices' : 'full');
          } catch { /* Keep inaccessible retained drafts without displaying them. */ }
        }));
      }
      if (!mounted || activeAccount() !== employee || version !== savedVersion) return;
      const view = { ...scoped, quotations: { ...scoped.quotations, entries: scoped.quotations.entries
        .filter(entry => permissions.has(entry.projectId))
        .map(entry => ({ ...entry, available: true, data: { ...entry.data, quotationAccess: permissions.get(entry.projectId)! } })) } };
      view.quotations.queue = view.quotations.queue.filter(operation => canAccessOfflineQuotationDraft(view, operation));
      view.quotations.archived = view.quotations.archived.filter(archive => canAccessOfflineQuotationDraft(view, archive.operation));
      setState(view);
    }
    async function prepareRecovery(actor: FieldActor) {
      ++savedVersion;
      const version = ++recoveryVersion;
      recoverAccount = false;
      setState(null);
      if (!salesRoles.includes(actor.role) || activeAccount() !== actor.id) { setPending(0); return; }
      try {
        const retained = await readStoredFieldState(actor.id);
        if (!mounted || version !== recoveryVersion || activeAccount() !== actor.id) return;
        if (retained) await updateFieldState(actor.id, saved => {
          if (!saved || !mounted || version !== recoveryVersion || activeAccount() !== actor.id) throw new Error('Saved account changed.');
          return { ...saved, actor };
        });
        if (!mounted || version !== recoveryVersion || activeAccount() !== actor.id) return;
        recoverAccount = true;
        void readSaved();
        void recoverSavedWork(actor.id);
      } catch {
        if (mounted && version === recoveryVersion) setSyncError('Saved changes could not sync. You can open the online system and review them later.');
      }
    }
    async function recoverSavedWork(account: string) {
      if (recovering || !navigator.onLine || !recoverAccount || activeAccount() !== account) return;
      recovering = true;
      try {
        await syncFieldChanges();
        if (!mounted || activeAccount() !== account) return;
        await syncOfflineQuotations();
        if (mounted && activeAccount() === account) setSyncError('');
      } catch {
        if (mounted && activeAccount() === account) setSyncError('Saved changes could not sync. You can open the online system and review them later.');
      } finally {
        recovering = false;
        if (mounted) void readSaved();
      }
    }
    async function connect(refreshProjects = false) {
      if (connecting || !navigator.onLine) return;
      connecting = true;
      const requestedAccount = activeAccount();
      if (mounted) setRefreshing(true);
      try {
        const response = await fetch('/api/auth/session', {
          cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
        });
        if (!mounted || activeAccount() !== requestedAccount) return;
        if (!response.ok) {
          if ([401, 403].includes(response.status)) {
            try { setFieldUser(null); } catch { /* Live sessions do not require device storage. */ }
            window.location.replace('/login');
          }
          throw new Error(connectionPrompt);
        }
        const identity = await response.json() as { actor?: FieldActor };
        const actor = identity.actor;
        if (!mounted || activeAccount() !== requestedAccount) return;
        if (!actor || typeof actor.id !== 'string' || !actor.id || !isAppRole(actor.role)) throw new Error(connectionPrompt);
        if (role && actor.role !== role) {
          ++savedVersion; ++recoveryVersion; recoverAccount = false;
          setVerified(false); setState(null); setPending(0);
          window.location.replace(defaultRouteForRole(actor.role));
          return;
        }
        employee = actor.id;
        verifiedActor = actor;
        recoverAccount = false;
        setAccountRole(actor.role);
        setIndoorOnlineUser(employee);
        try { setFieldUser(employee); } catch { /* The live system remains usable when storage is blocked. */ }
        setFieldConnectionAvailable(true);
        setVerified(true);
        setOnline(true);
        setError('');
        void prepareRecovery(actor);
        if (refreshProjects) notifyWorkspaceChanged();
        if (recoveryOnly) {
          const requested = new URL(onlineWorkspaceUrl(onlinePath), window.location.origin);
          const destination = canAccessRoute(requested.pathname, actor.role) ? onlinePath : defaultRouteForRole(actor.role);
          window.location.replace(onlineWorkspaceUrl(destination));
        }
      } catch (cause) {
        if (mounted && !controller.signal.aborted) {
          ++savedVersion; ++recoveryVersion; recoverAccount = false;
          setState(null); setPending(0);
          setFieldConnectionAvailable(false);
          setVerified(false);
          setOnline(false);
          setError(cause instanceof Error ? cause.message : connectionPrompt);
        }
      } finally {
        connecting = false;
        if (mounted) setRefreshing(false);
      }
    }
    function updateWorker() {
      if (!navigator.onLine || !('serviceWorker' in navigator)) return;
      // The replacement worker uses the network and never opens a saved workspace.
      void navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' })
        .then(registration => registration.update()).catch(() => {});
    }
    const offline = () => { ++savedVersion; ++recoveryVersion; recoverAccount = false; setState(null); setPending(0); setOnline(false); setVerified(false); setFieldConnectionAvailable(false); };
    const connectionChanged = () => { if (!isFieldOnline()) void connect(); };
    const reconnect = () => { updateWorker(); void connect(true); };
    const retry = () => { void connect(true); };
    const focus = () => { if (!navigator.onLine) offline(); else void connect(); };
    const visible = () => { if (document.visibilityState === 'visible') focus(); };
    const shown = (event: PageTransitionEvent) => { if (event.persisted) { ++savedVersion; ++recoveryVersion; recoverAccount = false; setState(null); setPending(0); setVerified(false); } focus(); };
    const changed = () => {
      if (employee && activeAccount() !== employee) {
        ++savedVersion; ++recoveryVersion; recoverAccount = false;
        setVerified(false); setState(null); setPending(0); void connect();
      } else void readSaved();
    };
    const storageChanged = (event: StorageEvent) => { if (event.key === 'alumex-field-active') changed(); };
    updateWorker();
    const initial = window.setTimeout(() => { if (navigator.onLine) void connect(true); }, 0);
    window.addEventListener('online', reconnect);
    window.addEventListener('offline', offline);
    window.addEventListener('focus', focus);
    window.addEventListener('pageshow', shown);
    window.addEventListener('field-refresh', retry);
    window.addEventListener('field-change', changed);
    window.addEventListener('field-connection', connectionChanged);
    window.addEventListener('storage', storageChanged);
    document.addEventListener('visibilitychange', visible);
    const interval = window.setInterval(visible, 30000);
    return () => {
      mounted = false; controller.abort(); clearInterval(interval); clearTimeout(initial);
      window.removeEventListener('online', reconnect);
      window.removeEventListener('offline', offline);
      window.removeEventListener('focus', focus);
      window.removeEventListener('pageshow', shown);
      window.removeEventListener('field-refresh', retry);
      window.removeEventListener('field-change', changed);
      window.removeEventListener('field-connection', connectionChanged);
      window.removeEventListener('storage', storageChanged);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [onlinePath, recoveryOnly, role]);

  const requiresConnection = !online || !verified;
  const refreshLabel = accountRole && salesRoles.includes(accountRole) ? 'Refresh projects' : 'Refresh';
  const refreshingLabel = accountRole && salesRoles.includes(accountRole) ? 'Refreshing projects…' : 'Refreshing…';
  return <>
    <div className="print:hidden">
      {!recoveryOnly && !requiresConnection && <div className="mx-auto flex max-w-5xl justify-end px-5 pt-3 sm:px-8">
        <button type="button" disabled={refreshing} onClick={() => window.dispatchEvent(new Event('field-refresh'))} className="min-h-11 rounded-md px-3 text-sm font-semibold text-blue-700 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600">{term(refreshing ? refreshingLabel : refreshLabel)}</button>
      </div>}
      {(recoveryOnly || requiresConnection) && <section className="mx-auto max-w-5xl px-5 py-8 sm:px-8">
        <h1 className="text-2xl font-semibold text-slate-900">{term('Internet connection required.')}</h1>
        <p className="mt-3 text-sm leading-6 text-slate-600">{term(connectionPrompt)}</p>
        <button type="button" disabled={refreshing || !online && typeof navigator !== 'undefined' && !navigator.onLine} onClick={() => window.dispatchEvent(new Event('field-refresh'))} className="mt-5 inline-flex min-h-11 items-center rounded-md bg-blue-600 px-4 text-sm font-semibold text-white disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600">{term(refreshing ? 'Checking connection…' : 'Try again')}</button>
      </section>}
      {error && <p role="alert" className="mx-auto max-w-5xl px-5 py-3 text-sm text-red-700">{errorMessage(error)}</p>}
      {syncError && verified && online && <p role="alert" className="mx-auto max-w-5xl px-5 py-3 text-sm text-amber-900">{term(syncError)}</p>}
      {verified && online && !!pending && <div className="mx-auto max-w-5xl px-5 py-4 text-sm text-amber-900">
        <p>{term(pending === 1 ? '1 saved change from this account needs syncing or review.' : '{count} saved changes from this account need syncing or review.', { count: formatNumber(pending) })}</p>
        <p className="mt-2">{term('You can log out. Unresolved work stays saved for this account and is not shown to the next employee.')}</p>
      </div>}
      {verified && online && state && <><SyncConflicts state={state}/><QuotationSyncConflicts state={state}/></>}
    </div>
    {!recoveryOnly && !requiresConnection && children}
  </>;
}
