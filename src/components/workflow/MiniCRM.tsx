"use client";
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useNavigationState } from '@/components/navigation/useNavigationState';
import { hasNavigationState } from '@/lib/navigation/historyState';
import { useI18n } from '@/components/i18n/I18nProvider';
import type { FieldProject, SalesWorkspaceData } from '@/lib/offline/types';
import { followUpTypeLabel } from '@/lib/workflow/followUps';
import { needsSalesFollowUp, projectStage, projectStages, stageDetails } from '@/lib/workflow/stages';
import { FollowUpProjectDialog, type FollowUpEditorTab } from './FollowUpProjectDialog';
import { button, Notice } from './ui';

type QueueFilter = 'all' | 'overdue' | 'today' | 'unscheduled';
type Props = {
  data: SalesWorkspaceData | null;
  loading: boolean;
  error: string;
  notice: string;
  busy: string;
  now: number;
  canDelete: boolean;
  onUpdate: (project: FieldProject, action: string, form?: HTMLFormElement) => Promise<void>;
  onDelete: (project: FieldProject) => Promise<void>;
};

const focus = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600';
const control = `min-h-12 w-full rounded-lg border border-slate-300 bg-white px-3 text-base text-slate-900 sm:text-sm ${focus}`;
const projectColumns = 'lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)_11rem] lg:gap-6';
const mobileLabel = 'mb-2 text-xs font-semibold text-slate-500 lg:hidden';
const baghdadDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Baghdad', year: 'numeric', month: '2-digit', day: '2-digit' });

function dueTime(project: FieldProject) {
  const time = project.next_follow_up_at ? Date.parse(project.next_follow_up_at) : NaN;
  return Number.isFinite(time) ? time : null;
}

function matchesQueue(project: FieldProject, filter: QueueFilter, now: number) {
  const due = dueTime(project);
  if (filter === 'all') return true;
  if (filter === 'unscheduled') return due === null;
  if (due === null || !now) return false;
  return filter === 'overdue' ? due < now : baghdadDay.format(due) === baghdadDay.format(now);
}

function Icon({ kind, className = '' }: { kind: 'search' | 'clock' | 'calendar' | 'queue' | 'plus' | 'chevron'; className?: string }) {
  const paths = {
    search: <><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 4 4" /></>,
    clock: <><circle cx="12" cy="12" r="8" /><path d="M12 7v5l3 2" /></>,
    calendar: <><rect x="4" y="5" width="16" height="15" rx="2" /><path d="M8 3v4m8-4v4M4 10h16m-11 4h2m2 0h2" /></>,
    queue: <><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M8 9h8m-8 6h8" /></>,
    plus: <path d="M12 5v14M5 12h14" />,
    chevron: <path d="m8 10 4 4 4-4" />,
  };
  return <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className={`shrink-0 ${className}`}>{paths[kind]}</svg>;
}

export function MiniCRM({ data, loading, error, notice, busy, now, canDelete, onUpdate, onDelete }: Props) {
  const { term, formatNumber } = useI18n();
  const [restoredNavigation]=useState(()=>hasNavigationState('crm.query'));
  const [query, setQuery] = useNavigationState('crm.query','');
  const [stage, setStage] = useNavigationState('crm.stage','all');
  const [queue, setQueue] = useNavigationState<QueueFilter>('crm.queue','all');
  const [editor, setEditor] = useState<{projectId:string;tab:FollowUpEditorTab;opener:HTMLElement}|null>(null);
  const selectedProject = data?.projects.find(project => project.id === editor?.projectId);
  const openProject = (project:FieldProject, tab:FollowUpEditorTab, opener:HTMLElement) => setEditor({projectId:project.id,tab,opener});
  useEffect(() => {
    // Notification links may arrive before the workspace request finishes, or
    // point at a project hidden by a previous search on the same CRM page.
    let observer: MutationObserver | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    function revealProject(hash: string) {
      if (!/^#project-[0-9a-f-]{36}$/i.test(hash)) return;
      observer?.disconnect();clearTimeout(timeout);
      setQuery('');setStage('all');setQueue('all');
      const id = hash.slice(1);
      const focusProject = () => {
        const target = document.getElementById(id);
        if (!target) return false;
        target.tabIndex = -1;
        target.scrollIntoView({ block: 'start' });
        target.focus({ preventScroll: true });
        observer?.disconnect();return true;
      };
      if (focusProject()) return;
      observer = new MutationObserver(() => focusProject());
      observer.observe(document.body, { childList: true, subtree: true });
      timeout = setTimeout(() => observer?.disconnect(), 15000);
    }
    const hashChanged = () => { if(!hasNavigationState('crm.query'))revealProject(window.location.hash); };
    const linkClicked = (event: MouseEvent) => {
      if(event.button!==0||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
      const link=(event.target as HTMLElement).closest<HTMLAnchorElement>('a[href]');
      const href = link?.getAttribute('href');
      if (!href||link?.target&&link.target!=='_self'||link?.hasAttribute('download')) return;
      const target = new URL(href, window.location.href);
      if (target.origin === location.origin && target.pathname === location.pathname) revealProject(target.hash);
    };
    const initial = restoredNavigation ? undefined : setTimeout(hashChanged, 0);
    window.addEventListener('hashchange', hashChanged);
    window.addEventListener('click', linkClicked);
    return () => { clearTimeout(initial);clearTimeout(timeout);observer?.disconnect();window.removeEventListener('hashchange', hashChanged);window.removeEventListener('click', linkClicked); };
  }, [restoredNavigation,setQuery,setStage,setQueue]);
  const active = (data?.projects ?? []).filter(needsSalesFollowUp);
  const search = query.trim().toLocaleLowerCase();
  const projects = (stage === 'client-cancelled' ? (data?.projects ?? []).filter(p=>projectStage(p)==='client-cancelled') : active).filter(project =>
    (stage === 'all' || projectStage(project) === stage) && (stage === 'client-cancelled' || matchesQueue(project, queue, now)) &&
    (!search || [project.project_name, project.project_number, project.address, project.governorate, project.phone, project.followUpOwner, project.assignedOutdoorSales].some(value => value?.toLocaleLowerCase().includes(search)))
  ).sort((a, b) => (dueTime(a) ?? Infinity) - (dueTime(b) ?? Infinity) || a.project_number.localeCompare(b.project_number));
  const filters: { id: QueueFilter; label: string; hint: string; icon: 'queue' | 'clock' | 'calendar'; tone: string }[] = [
    { id: 'all', label: 'Active follow-ups', hint: 'Across all sales stages', icon: 'queue', tone: 'text-blue-700 bg-blue-50' },
    { id: 'overdue', label: 'Overdue', hint: 'Past the scheduled time', icon: 'clock', tone: 'text-amber-800 bg-amber-50' },
    { id: 'today', label: 'Due today', hint: 'Scheduled for today', icon: 'calendar', tone: 'text-blue-700 bg-blue-50' },
    { id: 'unscheduled', label: 'Unscheduled', hint: 'Set the next contact', icon: 'calendar', tone: 'text-slate-600 bg-slate-100' },
  ];
  const filtered = query !== '' || stage !== 'all' || queue !== 'all';

  return <div className="min-h-dvh bg-[var(--surface-elevated)]"><section className="mx-auto max-w-7xl px-4 py-6 [overflow-anchor:none] sm:px-8 sm:py-8">
    <header className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        <p className="mb-2 text-xs font-semibold tracking-wider text-blue-700">{term('SALES WORKSPACE')}</p>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-950 sm:text-3xl">{term('Follow-ups')}</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600">{term('Review scheduled follow-ups and record the next action for each project.')}</p>
      </div>
      <Link href="/intake" className={`${focus} inline-flex min-h-11 items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:border-blue-400 hover:text-blue-700`}><Icon kind="plus" />{term('New client & project')}</Link>
    </header>

    <Notice error={error} />
    {notice && <p role="status" className="mb-5 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">{term(notice)}</p>}

    <div aria-label={term('Follow-up overview')} className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
      {filters.map(filter => <button key={filter.id} type="button" aria-pressed={queue === filter.id} disabled={loading} onClick={() => { setQueue(filter.id); setStage('all'); setQuery(''); }}
        className={`${focus} min-w-0 rounded-xl border px-4 py-3 text-start transition-colors sm:px-5 sm:py-4 ${queue === filter.id ? 'border-blue-500 bg-blue-50 ring-1 ring-blue-500' : 'border-slate-200 bg-white hover:border-slate-400'}`}>
        <span className="flex items-center justify-between gap-2"><span className="text-xs font-semibold text-slate-600 sm:text-sm">{term(filter.label)}</span><span className={`rounded-md p-1.5 ${filter.tone}`}><Icon kind={filter.icon} className="h-4 w-4" /></span></span>
        <span className={`mt-1 block text-2xl font-semibold tabular-nums tracking-tight ${filter.id === 'overdue' ? 'text-amber-800' : 'text-slate-950'}`}>{loading ? '—' : formatNumber(active.filter(project => matchesQueue(project, filter.id, now)).length)}</span>
        <span className="mt-1 hidden text-xs leading-5 text-slate-500 sm:block">{term(filter.hint)}</span>
      </button>)}
    </div>

    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white" aria-labelledby="follow-up-queue-title">
      <div className="border-b border-slate-200 p-4 sm:p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h2 id="follow-up-queue-title" tabIndex={-1} className={`flex items-center gap-2 text-base font-semibold text-slate-900 ${focus}`}>{term('Follow-up queue')}<span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium tabular-nums text-slate-600">{loading ? '—' : formatNumber(projects.length)}</span></h2>
          <span className="text-xs text-slate-500">{term('Earliest follow-up first')}</span>
        </div>
        <div className="flex flex-col gap-3 sm:flex-row">
          <label className="relative min-w-0 flex-1"><span className="sr-only">{term('Search follow-ups')}</span><span className="pointer-events-none absolute inset-y-0 start-3 flex items-center text-slate-400"><Icon kind="search" /></span><input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder={term('Search name, project or phone…')} className={`${control} ps-10`} /></label>
          <label className="sm:w-64"><span className="sr-only">{term('Project stage')}</span><select aria-label={term('Project stage')} value={stage} onChange={event => setStage(event.target.value)} className={control}><option value="all">{term('All active sales stages')}</option>{projectStages.filter(item => !['handoff', 'operations', 'closed'].includes(item.id)).map(item => <option key={item.id} value={item.id}>{term(item.label)}</option>)}</select></label>
        </div>
        {filtered && <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600"><p role="status">{term(stage === 'client-cancelled' ? 'Showing {count} projects' : 'Showing {count} of {total} active follow-ups', { count: formatNumber(projects.length), total: formatNumber(active.length) })}{queue !== 'all' && <> · {term(filters.find(filter => filter.id === queue)!.label)}</>}</p><button type="button" onClick={() => { setQuery(''); setStage('all'); setQueue('all'); }} className={`${focus} min-h-11 px-2 font-semibold text-blue-700`}>{term('Clear filters')}</button></div>}
      </div>

      {loading ? <div role="status" className="space-y-4 p-5"><p className="text-sm text-slate-500">{term('Loading projects…')}</p>{[0, 1, 2].map(index => <div key={index} aria-hidden="true" className="h-24 rounded-lg bg-slate-100 motion-safe:animate-pulse" />)}</div> : error && !data ? <div className="px-6 py-10 text-sm text-slate-600">{term('Follow-ups could not be loaded. Refresh the page to try again.')}</div> : !projects.length ? <div className="flex flex-col items-center px-6 py-14 text-center"><span className="mb-4 rounded-xl bg-slate-100 p-3 text-slate-500"><Icon kind="queue" /></span><h3 className="font-semibold text-slate-900">{term(filtered ? 'No matching follow-ups' : 'No active follow-ups')}</h3><p className="mt-2 max-w-sm text-sm leading-6 text-slate-500">{term(filtered ? 'Try another search or clear your filters to see all active projects.' : 'New projects appear here until the contract is signed.')}</p></div> : <>
        <div aria-hidden="true" className={`hidden ${projectColumns} border-b border-slate-200 bg-slate-50 px-5 py-3 text-xs font-semibold text-slate-600 lg:grid`}>
          <span>{term('Client / project')}</span><span>{term('Project stage')}</span><span>{term('Next follow-up')}</span><span>{term('Action')}</span>
        </div>
        <div className="divide-y divide-slate-200">{projects.map(project => <CRMProject key={project.id} project={project} now={now} selected={editor?.projectId === project.id} onOpen={openProject} />)}</div>
      </>}
    </section>
    <p className="mt-4 text-xs leading-5 text-slate-600">{term('Signed projects move out of sales follow-up and into Operations.')}</p>
    {editor && selectedProject && data && <FollowUpProjectDialog key={editor.projectId} project={selectedProject} data={data} initialTab={editor.tab} opener={editor.opener} busy={busy} error={error} notice={notice} now={now} canDelete={canDelete} onUpdate={onUpdate} onDelete={onDelete} onClose={() => setEditor(null)} />}
  </section></div>;
}

function CRMProject({ project, now, selected, onOpen }: {project:FieldProject;now:number;selected:boolean;onOpen:(project:FieldProject,tab:FollowUpEditorTab,opener:HTMLElement)=>void}) {
  const { term, formatDateTime } = useI18n();
  const due = dueTime(project);
  const overdue = due !== null && now > due;
  const today = due !== null && now > 0 && baghdadDay.format(due) === baghdadDay.format(now);
  const stage = stageDetails(project);
  const cancelled = stage.id === 'client-cancelled';
  const canRequest = ['ready_for_quotation','quotation_in_progress','quotation_approved','contract_generated'].includes(project.sales_status) && project.structure_readiness==='ready';
  const canAssign = project.sales_status === 'new_lead' && ['site', 'measurements', 'measurement-delayed'].includes(stage.id);
  const stageTone = cancelled ? 'bg-red-50 text-red-900' : stage.id === 'measurement-delayed' ? 'bg-amber-50 text-amber-900' : ['contract-signature', 'contract-preparation'].includes(stage.id) ? 'bg-indigo-50 text-indigo-800' : stage.id === 'site' ? 'bg-slate-100 text-slate-700' : 'bg-blue-50 text-blue-800';
  return <article id={`project-${project.id}`} data-project-row aria-labelledby={`project-name-${project.id}`} className={`scroll-mt-5 px-4 py-5 target:bg-blue-50 target:ring-2 target:ring-inset target:ring-blue-500 sm:px-5 ${selected ? 'bg-blue-50/50' : 'bg-white hover:bg-slate-50/70'}`}>
    <div className={`grid grid-cols-2 items-start gap-x-4 gap-y-4 ${projectColumns}`}>
      <div className="col-span-2 min-w-0 lg:col-span-1">
        <div className="flex flex-wrap items-center gap-2 text-xs"><bdi className="font-medium text-slate-500">{project.project_number}</bdi>{project.pending && <span className="rounded bg-amber-50 px-2 py-0.5 text-amber-800">{term('Saved on device')}</span>}{project.assignedToYou && <span className="font-medium text-blue-700">{term('Assigned to you')}</span>}</div>
        <h3 id={`project-name-${project.id}`} dir="auto" className="mt-1 break-words text-base font-semibold leading-6 text-slate-950">{project.project_name}</h3>
        {project.client_name && project.client_name !== project.project_name && <p dir="auto" className="mt-1 break-words text-sm text-slate-600">{project.client_name}</p>}
        {project.address && <p dir="auto" className="mt-1 break-words text-xs leading-5 text-slate-500">{project.address}</p>}
        {project.governorate && <p className="mt-1 text-xs font-medium text-slate-700">{term('Governorates')} · <bdi>{project.governorate}</bdi></p>}
        {project.phone && <a dir="ltr" href={`tel:${project.phone}`} className={`${focus} mt-1 inline-flex min-h-9 items-center text-sm font-medium text-blue-700 hover:underline`}>{project.phone}</a>}
      </div>
      <div className="min-w-0"><p className={mobileLabel}>{term('Project stage')}</p><span className={`inline-flex rounded-md px-2.5 py-1 text-xs font-medium leading-5 ${stageTone}`}>{term(stage.label)}</span><p className="mt-2 text-xs leading-5 text-slate-500">{term(stage.action)}</p></div>
      <div className="min-w-0">
        <p className={mobileLabel}>{term('Next follow-up')}</p>
        <p className={`flex items-center gap-1.5 text-xs font-semibold ${overdue ? 'text-amber-800' : today ? 'text-blue-700' : 'text-slate-500'}`}><Icon kind="clock" className="h-3.5 w-3.5" />{term(overdue ? 'Overdue' : today ? 'Due today' : due === null ? 'Unscheduled' : 'Upcoming')}</p>
        {due !== null && <time dateTime={project.next_follow_up_at!} className="mt-1.5 block text-sm font-medium leading-5 text-slate-800">{formatDateTime(due)}</time>}
        <p className="mt-1.5 break-words text-xs leading-5 text-slate-500">{due !== null && <>{term(followUpTypeLabel(project.follow_up_type))} · </>}{project.followUpOwner ?? term('Not assigned')}</p>
      </div>
      <div className="col-span-2 flex min-w-0 flex-wrap items-start gap-2 lg:col-span-1 lg:flex-col">
        <button type="button" aria-haspopup="dialog" onClick={event=>onOpen(project,cancelled?'details':'followup',event.currentTarget)} className={`${cancelled ? 'min-h-11 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700' : button} ${focus} flex-1 lg:w-full lg:flex-none`}>{term(cancelled?'Project details':'Follow up')}</button>
        {!cancelled && (canAssign||canRequest) && <button type="button" aria-haspopup="dialog" onClick={event=>onOpen(project,'measurements',event.currentTarget)} className={`${focus} min-h-11 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:border-blue-400 hover:text-blue-700 lg:w-full lg:flex-none`}>{term(canRequest?'Add more openings':project.measurement_delayed?'Reassign measurements':'Assign measurements')}</button>}
      </div>
    </div>
  </article>;
}
