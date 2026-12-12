"use client";

import { useEffect, useId, useRef, useState } from 'react';
import { useI18n } from '@/components/i18n/I18nProvider';
import { canAccessCRM } from '@/lib/auth/permissions';
import type { FieldProject, SalesWorkspaceData } from '@/lib/offline/types';
import { needsSalesFollowUp } from '@/lib/workflow/stages';
import { FollowUpFields, followUpFormValues } from './FollowUpFields';
import { api, button, Notice, secondary, useResource } from './ui';

const focus = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600';

function FollowUpDialog({ project, data, opener, onSaved, onClose }: {
  project: FieldProject;
  data: SalesWorkspaceData;
  opener: HTMLButtonElement | null;
  onSaved: () => Promise<void>;
  onClose: () => void;
}) {
  const { term, direction } = useI18n();
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const panel = dialog.current;
    if (!panel) return;
    const scroll = { left: window.scrollX, top: window.scrollY };
    const pathname = window.location.pathname;
    const root = document.documentElement, body = document.body;
    const previous = { rootOverflow: root.style.overflow, bodyOverflow: body.style.overflow, padding: body.style.paddingInlineEnd };
    const scrollbar = Math.max(0, window.innerWidth - root.clientWidth);
    const padding = parseFloat(window.getComputedStyle(body).paddingInlineEnd) || 0;
    root.style.overflow = 'hidden';
    body.style.overflow = 'hidden';
    if (scrollbar) body.style.paddingInlineEnd = `${padding + scrollbar}px`;
    panel.showModal();
    closeButton.current?.focus({ preventScroll: true });
    window.scrollTo({ ...scroll, behavior: 'instant' });
    return () => {
      if (panel.open) panel.close();
      root.style.overflow = previous.rootOverflow;
      body.style.overflow = previous.bodyOverflow;
      body.style.paddingInlineEnd = previous.padding;
      if (window.location.pathname === pathname) {
        if (opener?.isConnected) opener.focus({ preventScroll: true });
        window.scrollTo({ ...scroll, behavior: 'instant' });
      }
    };
  }, [opener]);

  async function save(form: HTMLFormElement) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await api('/api/workspace', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ projectId: project.id, action: 'follow-up', ...followUpFormValues(form) }) });
      await onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to complete request.');
      setBusy(false);
    }
  }

  return <dialog ref={dialog} dir={direction} aria-labelledby={`${id}-title`} aria-modal="true" onCancel={event => { event.preventDefault(); if (!busy) onClose(); }} className="fixed inset-0 m-auto max-h-[calc(100dvh_-_2rem)] w-[calc(100%_-_2rem)] max-w-2xl overflow-y-auto rounded-lg border border-slate-200 bg-white p-0 text-slate-900 shadow-xl backdrop:bg-slate-950/35">
    <header className="flex items-start justify-between gap-4 border-b border-slate-200 px-5 py-5 sm:px-7">
      <div className="min-w-0"><p className="text-xs font-semibold text-slate-500"><bdi>{project.project_number}</bdi></p><h2 id={`${id}-title`} className="mt-2 text-xl font-semibold text-slate-950">{term('Record follow-up')}</h2><p dir="auto" className="mt-2 break-words text-sm text-slate-600">{project.project_name}</p></div>
      <button ref={closeButton} type="button" disabled={busy} aria-label={term('Close follow-up panel')} onClick={onClose} className={`${secondary} ${focus} shrink-0`}>{term('Close')}</button>
    </header>
    <div className="px-5 py-6 sm:px-7">
      <p className="mb-5 text-sm leading-6 text-slate-600">{term('Record the next follow-up without leaving this quotation. Unsaved quotation changes stay in your draft.')}</p>
      <Notice error={error}/>
      <form aria-label={term('Record follow-up')} onSubmit={event => { event.preventDefault(); void save(event.currentTarget); }}>
        <fieldset disabled={busy} className="min-w-0"><legend className="sr-only">{term('Record follow-up')}</legend><FollowUpFields project={project} actor={data.actor} indoorSales={data.indoorSales ?? []}/>
          <div className="mt-6 flex flex-wrap gap-3 border-t border-slate-200 pt-5"><button type="submit" className={`${button} ${focus}`}>{term(busy ? 'Please wait…' : 'Save follow-up')}</button><button type="button" onClick={onClose} className={`${secondary} ${focus}`}>{term('Cancel')}</button></div>
        </fieldset>
      </form>
    </div>
  </dialog>;
}

export function QuotationFollowUp({ projectId }: { projectId: string }) {
  const { term } = useI18n();
  const resource = useResource<SalesWorkspaceData>(`/api/workspace?projectId=${encodeURIComponent(projectId)}`);
  const [opener, setOpener] = useState<HTMLButtonElement | null>(null);
  const [saved, setSaved] = useState(false);
  const data = resource.data;
  const project = data?.projects.find(item => item.id === projectId);
  if (!data || !canAccessCRM(data.actor.role) || !project || project.archived_at || project.project_log_only || !needsSalesFollowUp(project)) return null;

  return <div className="mb-5 print:hidden">
    <button type="button" aria-haspopup="dialog" onClick={event => { setSaved(false); setOpener(event.currentTarget); }} className={`${secondary} ${focus}`}>{term('Follow up')}</button>
    {saved && <p role="status" className="mt-3 text-sm font-medium text-green-800">{term('Follow-up saved.')}</p>}
    {opener && <FollowUpDialog project={project} data={data} opener={opener} onClose={() => setOpener(null)} onSaved={async () => { await resource.reload(); setOpener(null); setSaved(true); }}/>}
  </div>;
}
