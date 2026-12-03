"use client";

import { useEffect, useState } from 'react';
import { LanguageSwitcher } from '@/components/i18n/LanguageSwitcher';
import { useI18n } from '@/components/i18n/I18nProvider';
import { readOfflineWorkspacePath } from '@/lib/offline/navigation';
import { IndoorOnlineWorkspace } from './IndoorOnlineWorkspace';

/** Old bookmarks re-enter the live system; saved business forms are never rendered. */
export function OfflineWorkspace() {
  const { term } = useI18n();
  const [path, setPath] = useState<string | null>(null);
  useEffect(() => {
    const timer = window.setTimeout(() => setPath(readOfflineWorkspacePath(window.location)), 0);
    return () => clearTimeout(timer);
  }, []);
  return <div className="min-h-dvh bg-slate-50 text-slate-900">
    <header className="border-b border-slate-200 bg-white px-5 py-4">
      <div className="mx-auto flex max-w-5xl items-center justify-between gap-3">
        <span className="font-semibold">{term('Alumex')}</span><LanguageSwitcher/>
      </div>
    </header>
    {path === null ? <p className="mx-auto max-w-5xl p-5 text-sm text-slate-600">{term('Checking connection…')}</p> : <IndoorOnlineWorkspace recoveryOnly onlinePath={path}/>}
  </div>;
}
