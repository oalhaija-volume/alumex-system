"use client";

import { useEffect, useState } from 'react';
import { useNavigationState } from '@/components/navigation/useNavigationState';
import Link from 'next/link';
import { useI18n } from '@/components/i18n/I18nProvider';
import { notifyWorkspaceChanged } from '@/lib/workflow/workspaceEvents';
import { api, card, field, Notice, secondary, useResource, Workspace } from './ui';

type ActivityEvent = {
  id: string;
  actor_id: string | null;
  actor_role: string | null;
  actor_name: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  project_id: string | null;
  project_label: string | null;
  changed_fields: string[] | null;
  reason?: string | null;
  created_at: string;
  project_archived_at: string | null;
};

type ActivityData = { events: ActivityEvent[]; hasMore: boolean };
const pageSize = 50;
const focus = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700';

export function AdminActivityLog() {
  const { t, term, formatDateTime, formatNumber } = useI18n();
  const [search, setSearch] = useNavigationState('activity.search','');
  const [query, setQuery] = useNavigationState('activity.query','');
  const [action, setAction] = useNavigationState('activity.action','');
  const [archived, setArchived] = useNavigationState('activity.archived',false);
  const [page, setPage] = useNavigationState('activity.page',0);
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [restoreError, setRestoreError] = useState('');

  useEffect(() => {
    if (search === query) return;
    const timer = setTimeout(() => { setQuery(search); setPage(0); }, 300);
    return () => clearTimeout(timer);
  }, [search, query,setQuery,setPage]);

  const params = new URLSearchParams({ offset: String(page * pageSize), limit: String(pageSize) });
  if (query.trim()) params.set('q', query.trim());
  if (action) params.set('action', action);
  if (archived) params.set('archived', 'true');
  const { data, setData, error, loading, reload } = useResource<ActivityData>(`/api/admin/activity-log?${params}`);

  function actionLabel(value: string) {
    const key = `activityLog.actions.${value}`;
    const translated = t(key);
    if (translated !== key) return translated;
    const match = /^(.*)_(created|updated|deleted)$/.exec(value);
    if (match) {
      const recordKey = `activityLog.records.${match[1]}`;
      const record = t(recordKey);
      if (record !== recordKey) return t(`activityLog.recordActions.${match[2]}`, { record });
    }
    return term(value.replaceAll('_', ' ').replace(/\b\w/g, letter => letter.toUpperCase()));
  }

  async function restore(event: ActivityEvent) {
    if (!event.project_id || busy) return;
    const label = event.project_label || event.project_id;
    if (!window.confirm(t('activityLog.restoreConfirm', { project: label }))) return;
    const projectId = event.project_id;
    setBusy(projectId); setNotice(''); setRestoreError('');
    try {
      await api('/api/admin/activity-log', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId, confirmed: true }),
      });
      setData(current => current ? { ...current, events: current.events.map(item => item.project_id === projectId ? { ...item, project_archived_at: null } : item) } : current);
      notifyWorkspaceChanged(true);
      setNotice(t('activityLog.restored', { project: label }));
      await reload();
    } catch (cause) {
      setRestoreError(cause instanceof Error ? cause.message : t('activityLog.restoreFailed'));
    } finally { setBusy(''); }
  }

  return <Workspace title={t('activityLog.title')} description={t('activityLog.description')}>
    <div className={`${card} mb-6`}>
      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(12rem,auto)]">
        <label className="min-w-0 text-sm font-medium text-slate-700" htmlFor="activity-search">
          {t('activityLog.search')}
          <input id="activity-search" type="search" value={search} maxLength={120} onChange={event => setSearch(event.target.value)} placeholder={t('activityLog.searchPlaceholder')} className={field}/>
        </label>
        <label className="text-sm font-medium text-slate-700" htmlFor="activity-action">
          {t('activityLog.action')}
          <select id="activity-action" value={action} onChange={event => { setAction(event.target.value); setPage(0); }} className={field}>
            <option value="">{t('activityLog.allActions')}</option>
            {['project_created', 'project_deleted', 'project_restored'].map(value => <option key={value} value={value}>{actionLabel(value)}</option>)}
          </select>
        </label>
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-medium text-slate-700">
          <input type="checkbox" checked={archived} onChange={event => { setArchived(event.target.checked); setPage(0); }} className="h-5 w-5 accent-blue-600"/>
          {t('activityLog.deletedOnly')}
        </label>
        <button type="button" onClick={() => void reload()} disabled={loading || !!busy} className={`${secondary} ${focus} cursor-pointer`}>{t('activityLog.refresh')}</button>
      </div>
    </div>

    <Notice error={error || restoreError}/>
    {notice && <p role="status" className="mb-5 rounded-md border border-green-200 bg-green-50 p-4 text-sm text-green-800">{notice}</p>}
    {loading && <p role="status" className="py-8 text-sm text-slate-600">{t('activityLog.loading')}</p>}
    {!loading && !error && data?.events.length === 0 && <div className={`${card} text-center text-sm leading-6 text-slate-600`}>{t('activityLog.empty')}</div>}

    {!!data?.events.length && <ol aria-label={t('activityLog.title')} aria-busy={loading} className="space-y-3">
      {data.events.map(event => <li key={event.id} className="min-w-0 rounded-lg border border-slate-200 bg-white p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 basis-48">
            <p className="break-words text-base font-semibold leading-7 text-slate-900 [overflow-wrap:anywhere]">{actionLabel(event.action)}</p>
            <p className="mt-1 break-words text-sm leading-6 text-slate-700 [overflow-wrap:anywhere]">
              <span className="font-medium"><bdi>{event.actor_name || (event.actor_id ? t('activityLog.unknownEmployee') : t('activityLog.system'))}</bdi></span>
              {event.actor_role && <span className="text-slate-500"> · {term(event.actor_role)}</span>}
            </p>
            {event.reason === 'Historical creation record from retained project metadata.' && <p className="mt-1 text-xs leading-5 text-slate-500">{t('activityLog.historicalRecord')}</p>}
          </div>
          <time dateTime={event.created_at} className="text-sm leading-7 text-slate-500" dir="ltr">{formatDateTime(event.created_at)}</time>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-slate-100 pt-3">
          <div className="min-w-0 flex-1 basis-48 break-words text-sm leading-6 [overflow-wrap:anywhere]">
            {event.project_id ? <>
              <span className="me-2 text-slate-500">{t('activityLog.project')}:</span>
              {event.project_archived_at ? <bdi className="font-medium text-slate-800">{event.project_label || event.project_id}</bdi> : <Link href={`/projects/${event.project_id}`} prefetch={false} className={`rounded-sm font-medium text-blue-700 hover:underline ${focus}`}><bdi>{event.project_label || event.project_id}</bdi></Link>}
            </> : <><span className="me-2 text-slate-500">{t('activityLog.record')}:</span><span>{term(event.entity_type.replaceAll('_', ' '))}</span></>}
            {event.changed_fields?.length ? <p className="mt-1 text-slate-500">{t('activityLog.changedFields')}: {formatNumber(event.changed_fields.length)}</p> : null}
          </div>
          {event.project_archived_at && event.project_id && <>
            <span className="rounded-md border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-semibold text-red-800">{t('activityLog.deleted')}</span>
            <button type="button" disabled={!!busy} onClick={() => void restore(event)} aria-label={t('activityLog.restoreProject', { project: event.project_label || event.project_id })} className={`${secondary} ${focus} cursor-pointer border-blue-300 text-blue-700 hover:bg-blue-50`}>
              {busy === event.project_id ? t('activityLog.restoring') : t('activityLog.restore')}
            </button>
          </>}
        </div>
      </li>)}
    </ol>}

    {data && <nav aria-label={t('activityLog.pagination')} className="mt-6 flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-slate-600">{t('activityLog.page', { page: formatNumber(page + 1) })}</p>
      <div className="flex gap-3">
        <button type="button" disabled={page === 0 || loading || !!busy} onClick={() => setPage(value => value - 1)} className={`${secondary} ${focus} cursor-pointer`}>{t('activityLog.previous')}</button>
        <button type="button" disabled={!data.hasMore || loading || !!busy} onClick={() => setPage(value => value + 1)} className={`${secondary} ${focus} cursor-pointer`}>{t('activityLog.next')}</button>
      </div>
    </nav>}
  </Workspace>;
}
