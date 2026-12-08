"use client";

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '@/components/i18n/I18nProvider';
import type { SkylightDashboardData, SkylightDashboardItem } from '@/lib/skylight-workflow/types';
import type { SkylightEngineerAssignmentData, SkylightEngineerScope } from '@/lib/skylight-workflow/assignment';

type StatusFilter = 'active' | 'pending' | 'draft' | 'completed' | 'all';
type ProjectGroup = { id: string; name: string; number: string; branch: string | null; calculations: SkylightDashboardItem[] };
const dashboardUrl = '/api/skylight-calculations?view=dashboard';
const secondary = 'inline-flex min-h-11 items-center justify-center rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 disabled:cursor-not-allowed disabled:opacity-50';
const field = 'mt-2 min-h-12 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 focus:border-blue-700 focus:outline-2 focus:outline-offset-2 focus:outline-blue-700';
const statusLabels = { pending: 'Awaiting calculation', draft: 'Calculation in progress', completed: 'Calculation completed', cancelled: 'Calculation cancelled' } as const;
const statusStyles = { pending: 'border-amber-200 bg-amber-50 text-amber-900', draft: 'border-blue-200 bg-blue-50 text-blue-900', completed: 'border-green-200 bg-green-50 text-green-900', cancelled: 'border-slate-200 bg-slate-50 text-slate-700' } as const;
const normalizeSearch = (value: string) => value.normalize('NFKC').toLocaleLowerCase().trim();

function SkylightRoutingPanel({ onSaved }: { onSaved: () => void }) {
  const { term, formatNumber, errorMessage } = useI18n();
  const [settings, setSettings] = useState<SkylightEngineerAssignmentData | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [scope, setScope] = useState<SkylightEngineerScope>('all');
  const [engineerId, setEngineerId] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [conflict, setConflict] = useState(false);
  const [reloadVersion, setReloadVersion] = useState(0);
  const assignmentUrl = '/api/skylight-calculations/assignments';
  const selectedEngineer = settings?.engineers.find(engineer => engineer.id === engineerId);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(assignmentUrl, { cache: 'no-store', signal: controller.signal });
        const result = await response.json();
        if (controller.signal.aborted) return;
        if (!response.ok) throw new Error(result.error || 'Unable to load engineer assignments.');
        setSettings(result as SkylightEngineerAssignmentData); setError(''); setConflict(false);
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Unable to load engineer assignments.');
      } finally { if (!controller.signal.aborted) setLoading(false); }
    })();
    return () => controller.abort();
  }, [reloadVersion]);

  function chooseEngineer(id: string) {
    setEngineerId(id); setNotice('');
    const employee = settings?.engineers.find(engineer => engineer.id === id);
    if (employee?.branch && settings?.scopes.some(value => value === employee.branch)) setScope(employee.branch as SkylightEngineerScope);
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || loading || !settings || !engineerId || conflict) return;
    setSaving(true); setError(''); setNotice('');
    try {
      const response = await fetch(assignmentUrl, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ engineerId, scope, expectedUpdatedAt: settings.routes.find(route => route.scope === scope)?.updatedAt ?? null }),
      });
      const result = await response.json();
      if (!response.ok) {
        if (response.status === 409) setConflict(true);
        throw new Error(result.error || 'Unable to save engineer assignment.');
      }
      setNotice(term('Skylight routing saved. {count} pending projects assigned.', { count: formatNumber(result.assignedProjects ?? 0) }));
      setReloadVersion(value => value + 1); onSaved();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to save engineer assignment.'); }
    finally { setSaving(false); }
  }

  return <section data-testid="skylight-routing" aria-labelledby="skylight-routing-title" className="mb-6 rounded-lg border border-slate-200 bg-white p-4 sm:p-6">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 max-w-3xl"><h2 id="skylight-routing-title" className="text-lg font-semibold">{term('Skylight engineer assignment')}</h2>
        <p className="mt-2 text-sm leading-6 text-slate-600">{term('Assign pending skylight projects and route future requests to a Project Engineer. This setting applies to unassigned projects.')}</p>
      </div>
      <Link href="/hr" className={secondary}>{term('Employees')}</Link>
    </div>
    {error && <p role="alert" className="mt-4 rounded-md border border-red-200 bg-red-50 p-3 text-sm leading-6 text-red-800">{errorMessage(error)}</p>}
    {notice && <p role="status" className="mt-4 rounded-md border border-green-200 bg-green-50 p-3 text-sm leading-6 text-green-900">{notice}</p>}
    {loading ? <p role="status" className="mt-4 text-sm text-slate-600">{term('Loading engineer assignments…')}</p> : settings && <>
      {settings.engineers.length === 0 ? <div className="mt-4"><p className="rounded-md bg-slate-50 p-4 text-sm leading-6 text-slate-600">{term('Add an active Project Engineer in Employees to assign skylight requests.')}</p><button type="button" onClick={() => { setLoading(true); setReloadVersion(value => value + 1); }} className={`${secondary} mt-3`}>{term('Refresh engineer list')}</button></div> : <form onSubmit={event => void save(event)} aria-label={term('Assign skylight engineer')} className="mt-5">
        <fieldset disabled={saving} className="m-0 min-w-0 border-0 p-0">
          <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_220px]">
            <label htmlFor="skylight-routing-engineer" className="text-sm font-medium">{term('Project Engineer')}
              <select id="skylight-routing-engineer" required value={engineerId} onChange={event => chooseEngineer(event.target.value)} className={field}>
                <option value="">{term('Choose a Project Engineer')}</option>{settings.engineers.map(engineer => <option key={engineer.id} value={engineer.id}>{engineer.fullName || engineer.username || term('Project Engineer')}{engineer.branch ? ` · ${term(engineer.branch)}` : ''}</option>)}
              </select>
            </label>
            <label htmlFor="skylight-routing-scope" className="text-sm font-medium">{term('Assignment scope')}
              <select id="skylight-routing-scope" value={scope} onChange={event => { setScope(event.target.value as SkylightEngineerScope); setNotice(''); }} className={field}>
                {settings.scopes.map(value => <option key={value} value={value} disabled={!!selectedEngineer?.branch && value !== selectedEngineer.branch}>{term(value === 'all' ? 'All branches' : value)}</option>)}
              </select>
            </label>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button type="submit" disabled={!engineerId || conflict} className="min-h-12 rounded-md bg-blue-800 px-5 py-3 text-sm font-semibold text-white hover:bg-blue-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 disabled:cursor-not-allowed disabled:opacity-50">{term(saving ? 'Saving engineer assignment…' : 'Save engineer assignment')}</button>
            <button type="button" onClick={() => { setLoading(true); setReloadVersion(value => value + 1); }} className={secondary}>{term('Refresh engineer list')}</button>
          </div>
        </fieldset>
      </form>}
      {settings.routes.length > 0 && <div className="mt-5 border-t border-slate-200 pt-4"><h3 className="text-sm font-semibold">{term('Current skylight routing')}</h3><ul className="mt-2 space-y-2 text-sm text-slate-600">{settings.routes.map(route => {
        const engineer = settings.engineers.find(employee => employee.id === route.engineerId);
        return <li key={route.scope} className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-slate-50 px-3 py-2"><span>{term(route.scope === 'all' ? 'All branches' : route.scope)}</span><bdi className="font-medium text-slate-900">{engineer?.fullName || engineer?.username || term('Project Engineer')}</bdi></li>;
      })}</ul></div>}
    </>}
    {!loading && !settings && <button type="button" className={`${secondary} mt-3`} onClick={() => { setLoading(true); setReloadVersion(value => value + 1); }}>{term('Refresh engineer list')}</button>}
  </section>;
}

export function ProjectEngineerDashboard() {
  const { term, formatNumber, formatDateTime, errorMessage } = useI18n();
  const [data, setData] = useState<SkylightDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [reloadVersion, setReloadVersion] = useState(0);
  const [status, setStatus] = useState<StatusFilter>('active');
  const [search, setSearch] = useState('');
  const [branch, setBranch] = useState('all');
  const generation = useRef(0);

  useEffect(() => {
    const controller = new AbortController();
    const requestGeneration = ++generation.current;
    void (async () => {
      try {
        const response = await fetch(dashboardUrl, { cache: 'no-store', signal: controller.signal });
        const result = await response.json();
        if (controller.signal.aborted || requestGeneration !== generation.current) return;
        if (!response.ok) {
          setData(null);
          throw new Error(result.error || 'Unable to load engineering calculations.');
        }
        setData(result as SkylightDashboardData);
        setError('');
      } catch (cause) {
        if (!controller.signal.aborted && requestGeneration === generation.current) setError(cause instanceof Error ? cause.message : 'Unable to load engineering calculations.');
      } finally {
        if (!controller.signal.aborted && requestGeneration === generation.current) { setLoading(false); setRefreshing(false); }
      }
    })();
    return () => controller.abort();
  }, [reloadVersion]);

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) setReloadVersion(value => value + 1);
    };
    const accountChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ source?: string; actorScopeChanged?: boolean }>).detail;
      if (detail?.source === 'account' || detail?.actorScopeChanged) { generation.current++; setData(null); setLoading(true); }
      refresh();
    };
    const interval = window.setInterval(refresh, 30_000);
    window.addEventListener('focus', refresh);
    window.addEventListener('online', refresh);
    window.addEventListener('field-change', accountChanged);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('online', refresh);
      window.removeEventListener('field-change', accountChanged);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);

  const branches = useMemo(() => [...new Set((data?.calculations ?? []).flatMap(item => item.branch ? [item.branch] : []))].sort(), [data]);
  const selected = useMemo(() => {
    const query = normalizeSearch(search);
    return (data?.calculations ?? []).filter(item => {
      const matchesStatus = status === 'all' || (status === 'active' ? item.status === 'pending' || item.status === 'draft' : item.status === status);
      return matchesStatus && (branch === 'all' || item.branch === branch)
        && (!query || normalizeSearch([item.projectLabel, item.projectNumber, item.openingLabel, item.branch ?? ''].join(' ')).includes(query));
    });
  }, [data, status, search, branch]);
  const projects = useMemo(() => {
    const groups = new Map<string, ProjectGroup>();
    for (const item of selected) {
      let group = groups.get(item.project_id);
      if (!group) {
        group = { id: item.project_id, name: item.projectLabel, number: item.projectNumber, branch: item.branch, calculations: [] };
        groups.set(item.project_id, group);
      }
      group.calculations.push(item);
    }
    return [...groups.values()];
  }, [selected]);
  const summary = data?.summary;
  const hasFilters = search.trim() !== '' || branch !== 'all' || status !== 'active';

  function refresh() { if (!loading && !refreshing) { setRefreshing(true); setReloadVersion(value => value + 1); } }
  function clearFilters() { setSearch(''); setStatus('active'); setBranch('all'); }

  return <section data-testid="project-engineer-dashboard" className="mx-auto w-full max-w-6xl px-4 py-7 text-slate-900 sm:px-8 sm:py-10">
    <header className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0 max-w-3xl">
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-blue-800">{term('Project engineering')}</p>
        <h1 className="break-words text-2xl font-semibold tracking-tight sm:text-3xl">{term('Project Engineer dashboard')}</h1>
        <p className="mt-3 text-sm leading-6 text-slate-600">{term('Your assigned skylight calculations and completed work.')}</p>
      </div>
      <button type="button" onClick={refresh} disabled={loading || refreshing} className={secondary}>
        {term(refreshing ? 'Refreshing calculations…' : 'Refresh calculations')}
      </button>
    </header>

    {error && <div role="alert" className="mb-5 rounded-md border border-red-200 bg-red-50 p-4 text-sm leading-6 text-red-800">{errorMessage(error)}</div>}
    {loading ? <p role="status" className="rounded-lg border border-slate-200 bg-white p-6 text-sm text-slate-600">{term('Loading engineering dashboard…')}</p> : data && <>
      {data.canAssign && <SkylightRoutingPanel onSaved={() => setReloadVersion(value => value + 1)} />}
      <section aria-label={term('Engineering workload')} className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <article className="rounded-lg border border-slate-200 bg-white p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-600">{term('Active skylight projects')}</p>
          <p data-testid="engineering-project-count" className="mt-3 text-3xl font-semibold tabular-nums">{formatNumber(summary?.projects ?? 0)}</p>
        </article>
        {([
          ['pending', 'Awaiting calculation', summary?.pending ?? 0, 'border-amber-200 bg-amber-50 text-amber-900'],
          ['draft', 'Calculation in progress', summary?.draft ?? 0, 'border-blue-200 bg-blue-50 text-blue-900'],
          ['completed', 'Completed recently', summary?.completed ?? 0, 'border-green-200 bg-green-50 text-green-900'],
        ] as const).map(([value, label, count, tone]) => <button key={value} type="button" aria-pressed={status === value} aria-label={term('Show {status} skylights', { status: term(label) })}
          onClick={() => setStatus(status === value ? 'active' : value)} className={`min-h-28 rounded-lg border p-4 text-start focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 sm:p-5 ${tone} ${status === value ? 'ring-2 ring-blue-700 ring-offset-2' : ''}`}>
          <span className="block text-xs font-medium">{term(label)}</span><span data-testid={`engineering-${value}-count`} className="mt-3 block text-3xl font-semibold tabular-nums">{formatNumber(count)}</span>
        </button>)}
      </section>

      <aside className="mb-6 rounded-lg border border-blue-200 bg-blue-50 px-4 py-4 text-sm leading-6 text-blue-950 sm:px-5">
        {term('Open one skylight to calculate its selling price. Save a draft to continue later, or complete its separate skylight quotation.')}
      </aside>

      <section aria-label={term('Filter skylight calculations')} className="mb-6 rounded-lg border border-slate-200 bg-white p-4 sm:p-5">
        <div className={`grid items-end gap-4 ${branches.length > 1 ? 'md:grid-cols-[minmax(0,1fr)_220px_180px]' : 'md:grid-cols-[minmax(0,1fr)_240px]'}`}>
          <label htmlFor="engineering-search" className="min-w-0 text-sm font-medium">{term('Search skylight projects')}
            <input id="engineering-search" type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder={term('Project name, number or skylight location')} className={field} />
          </label>
          <label htmlFor="engineering-status" className="text-sm font-medium">{term('Calculation status')}
            <select id="engineering-status" value={status} onChange={event => setStatus(event.target.value as StatusFilter)} className={field}>
              <option value="active">{term('Awaiting and in progress')}</option><option value="pending">{term('Awaiting calculation')}</option><option value="draft">{term('Calculation in progress')}</option><option value="completed">{term('Completed recently')}</option><option value="all">{term('All calculation requests')}</option>
            </select>
          </label>
          {branches.length > 1 && <label htmlFor="engineering-branch" className="text-sm font-medium">{term('Branch')}
            <select id="engineering-branch" value={branch} onChange={event => setBranch(event.target.value)} className={field}><option value="all">{term('All branches')}</option>{branches.map(value => <option key={value} value={value}>{term(value)}</option>)}</select>
          </label>}
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <p role="status" aria-live="polite" aria-atomic="true" className="text-sm text-slate-600">{term('{count} skylight calculations in {projects} projects', { count: formatNumber(selected.length), projects: formatNumber(projects.length) })}</p>
          {hasFilters && <button type="button" onClick={clearFilters} className="min-h-11 px-2 text-sm font-semibold text-blue-800 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700">{term('Clear calculation filters')}</button>}
        </div>
      </section>

      <section aria-label={term('Assigned skylight projects')} className="space-y-4">
        {projects.length === 0 ? <div className="rounded-lg border border-slate-200 bg-white p-6 sm:p-8">
          <h2 className="text-lg font-semibold">{term(data.calculations.length === 0 ? 'No skylight requests assigned yet.' : 'No skylight calculations match this view.')}</h2>
          <p className="mt-2 text-sm leading-6 text-slate-600">{term(data.calculations.length === 0 ? 'New requests will appear when skylight projects are assigned to you.' : 'Change the search or status to see other assigned calculations.')}</p>
        </div> : projects.map(project => <article key={project.id} data-testid="engineering-project" data-project-id={project.id} className="overflow-hidden rounded-lg border border-slate-200 bg-white">
          <header className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 bg-slate-50 px-4 py-4 sm:px-6">
            <div className="min-w-0"><p className="break-words text-xs font-semibold text-blue-800"><bdi>{project.number}</bdi></p><h2 className="mt-1 break-words text-lg font-semibold"><bdi>{project.name}</bdi></h2></div>
            <div className="flex flex-wrap items-center gap-3">
              {project.branch && <span className="rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600">{term(project.branch)}</span>}
              <Link href={`/skylight?projectId=${encodeURIComponent(project.id)}&view=quotation`} prefetch={false} className={secondary}>{term('View skylight quotation')}</Link>
            </div>
          </header>
          <ul className="divide-y divide-slate-200">
            {project.calculations.map(item => <li key={item.id} data-testid="engineering-calculation" data-calculation-id={item.id} className="flex flex-col gap-4 px-4 py-5 sm:flex-row sm:items-center sm:justify-between sm:px-6">
              <div className="min-w-0"><h3 className="break-words text-sm font-semibold"><bdi>{item.openingLabel || term('Skylight')}</bdi></h3>
                <span className={`mt-2 inline-flex rounded-md border px-2.5 py-1 text-xs font-medium ${statusStyles[item.status]}`}>{term(statusLabels[item.status])}</span>
                <p className="mt-2 text-xs leading-5 text-slate-500">{term(item.status === 'completed' ? 'Completed {date}' : 'Requested {date}', { date: formatDateTime(item.status === 'completed' ? item.completed_at ?? item.updated_at : item.requested_at) })}</p>
              </div>
              <Link href={`/skylight?projectId=${encodeURIComponent(item.project_id)}&openingId=${encodeURIComponent(item.opening_id)}`} prefetch={false}
                aria-label={term('{action}: {opening} — {project}', { action: term(item.status === 'completed' ? 'View calculation' : item.status === 'draft' ? 'Continue calculation' : 'Open calculation'), opening: item.openingLabel || term('Skylight'), project: project.name })}
                className={`inline-flex min-h-12 shrink-0 items-center justify-center rounded-md border px-4 py-3 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 ${item.status === 'completed' ? 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50' : 'border-blue-800 bg-blue-800 text-white hover:bg-blue-900'}`}>
                {term(item.status === 'completed' ? 'View calculation' : item.status === 'draft' ? 'Continue calculation' : 'Open calculation')}
              </Link>
            </li>)}
          </ul>
        </article>)}
      </section>
    </>}
  </section>;
}
