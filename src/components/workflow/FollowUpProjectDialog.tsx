"use client";

import { ProjectRegistrationDate } from './ProjectRegistrationDate';
import Link from 'next/link';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { useI18n } from '@/components/i18n/I18nProvider';
import { ClientCancellation } from '@/components/measurements/ClientCancellation';
import { MeasurementDelayNotice } from '@/components/measurements/MeasurementDelayNotice';
import { canAccessProjectBranch, effectiveMeasurementBranch, effectiveProjectBranch } from '@/lib/auth/projectBranchAccess';
import type { FieldProject, SalesWorkspaceData } from '@/lib/offline/types';
import { canCancelProject } from '@/lib/measurements/measurementDelay';
import { canReactivateProject } from '@/lib/workflow/reactivation';
import { measurementAreaForActor } from '@/lib/workflow/salesTasks';
import { projectLink, stageDetails } from '@/lib/workflow/stages';
import { FollowUpFields } from './FollowUpFields';
import { ProjectFollowUps } from './ProjectFollowUps';
import { ProjectPdfAttachments } from '@/components/projects/ProjectPdfAttachments';
import { ReactivateProject } from './ReactivateProject';
import { button, field, Notice } from './ui';

export type FollowUpEditorTab = 'followup' | 'measurements' | 'history' | 'details';
type Props = {
  project: FieldProject;
  data: SalesWorkspaceData;
  initialTab: FollowUpEditorTab;
  opener: HTMLElement | null;
  busy: string;
  error: string;
  notice: string;
  now: number;
  canDelete: boolean;
  onUpdate: (project: FieldProject, action: string, form?: HTMLFormElement) => Promise<void>;
  onDelete: (project: FieldProject) => Promise<void>;
  onClose: () => void;
};

const focus = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600';
const sections: { id: FollowUpEditorTab; label: string }[] = [
  { id: 'followup', label: 'Follow up' },
  { id: 'measurements', label: 'Measurements' },
  { id: 'history', label: 'History' },
  { id: 'details', label: 'Details' },
];

export function FollowUpProjectDialog({ project, data, initialTab, opener, busy, error, notice, now, canDelete, onUpdate, onDelete, onClose }: Props) {
  const { term, direction } = useI18n();
  const [tab, setTab] = useState<FollowUpEditorTab>(initialTab);
  const [attempted, setAttempted] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const tabButtons = useRef<(HTMLButtonElement | null)[]>([]);
  const content = useRef<HTMLDivElement>(null);
  const id = useId();
  const stage = stageDetails(project);
  const cancelled = stage.id === 'client-cancelled';
  const canRequest = ['ready_for_quotation', 'quotation_in_progress', 'quotation_approved', 'contract_generated'].includes(project.sales_status) && project.structure_readiness === 'ready';
  const canAssign = project.sales_status === 'new_lead' && ['site', 'measurements', 'measurement-delayed'].includes(stage.id);
  const assignmentLabel = canRequest ? 'Add more openings' : 'Assign measurements';
  const originBranch = effectiveProjectBranch(project);
  const canChooseMeasurementArea = canAssign && stage.id !== 'site' && (originBranch === 'Karkh' || originBranch === 'Rasafa');
  const savedMeasurementBranch = effectiveMeasurementBranch(project);
  const [areaSelection, setAreaSelection] = useState<{ base: string | null | undefined; value: string } | null>(null);
  const measurementBranch = areaSelection && areaSelection.base === savedMeasurementBranch ? areaSelection.value : savedMeasurementBranch;
  const indoorCreator = (project.original_creator_role === 'Indoor Sales' || project.original_creator_role === 'Sales Manager') ? (data.indoorSales ?? []).find(employee => employee.id === project.created_by) : undefined;
  const measurementEmployees = [...(!canRequest && indoorCreator ? [indoorCreator] : []), ...(data.outdoorSales ?? [])].filter(employee => {
    if (!canAccessProjectBranch({ role: 'Outdoor Sales', branch: employee.branch }, originBranch)) return false;
    if (!canChooseMeasurementArea || employee.id === indoorCreator?.id || !('outdoorRotationStartBranch' in employee)) return true;
    return measurementAreaForActor({ id: employee.id, name: employee.name, role: 'Outdoor Sales', branch: employee.branch as 'Karkh' | 'Rasafa' | 'Najaf' | null | undefined, outdoorRotationStartBranch: employee.outdoorRotationStartBranch }, now > 0 ? new Date(now) : undefined) === measurementBranch;
  });

  useEffect(() => {
    const panel = dialog.current;
    if (!panel) return;
    const scroll = { left: window.scrollX, top: window.scrollY };
    const pathname = window.location.pathname;
    const root = document.documentElement;
    const body = document.body;
    const previous = { rootOverflow: root.style.overflow, bodyOverflow: body.style.overflow, padding: body.style.paddingInlineEnd };
    const scrollbar = Math.max(0, window.innerWidth - root.clientWidth);
    const padding = parseFloat(window.getComputedStyle(body).paddingInlineEnd) || 0;
    root.style.overflow = 'hidden';
    body.style.overflow = 'hidden';
    if (scrollbar) body.style.paddingInlineEnd = `${padding + scrollbar}px`;
    panel.showModal();
    closeButton.current?.focus({ preventScroll: true });
    // Native dialog focus must not move the queue beneath the top layer.
    window.scrollTo({ ...scroll, behavior: 'instant' });
    return () => {
      if (panel.open) panel.close();
      root.style.overflow = previous.rootOverflow;
      body.style.overflow = previous.bodyOverflow;
      body.style.paddingInlineEnd = previous.padding;
      if (window.location.pathname === pathname) {
        const returnTo = opener?.isConnected ? opener : document.getElementById('follow-up-queue-title');
        returnTo?.focus({ preventScroll: true });
        window.scrollTo({ ...scroll, behavior: 'instant' });
      }
    };
  }, [opener]);

  function selectTab(next: FollowUpEditorTab) {
    if (next === tab) return;
    setTab(next);
    content.current?.scrollTo({ top: 0, behavior: 'instant' });
  }
  function changeTab(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next = index;
    if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = sections.length - 1;
    else if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      const delta = (event.key === 'ArrowRight' ? 1 : -1) * (direction === 'rtl' ? -1 : 1);
      next = (index + delta + sections.length) % sections.length;
    } else return;
    event.preventDefault();
    selectTab(sections[next].id);
    tabButtons.current[next]?.focus({ preventScroll: true });
  }
  async function update(action: string, form?: HTMLFormElement) {
    if (busy) return;
    setAttempted(true);
    await onUpdate(project, action, form);
  }

  return <dialog ref={dialog} dir={direction} aria-labelledby={`${id}-title`} aria-modal="true" onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}
    className="fixed inset-y-0 start-auto end-0 m-0 h-dvh max-h-dvh w-full max-w-none flex-col overflow-hidden border-0 bg-white p-0 text-slate-900 shadow-2xl backdrop:bg-slate-950/35 open:flex sm:w-[min(100vw,52rem)]">
    <header className="shrink-0 border-b border-slate-200 bg-white px-5 py-5 sm:px-7">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0"><p className="text-xs font-semibold text-slate-500"><bdi>{project.project_number}</bdi> · {term(stage.label)}</p><h2 id={`${id}-title`} dir="auto" className="mt-2 break-words text-xl font-semibold leading-8 text-slate-950 sm:text-2xl">{project.project_name}</h2></div>
        <button ref={closeButton} type="button" disabled={!!busy} aria-label={term('Close follow-up panel')} onClick={onClose} className={`${focus} inline-flex min-h-11 shrink-0 items-center gap-2 rounded-lg border border-slate-200 px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50`}><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="m6 6 12 12M18 6 6 18" /></svg>{term('Close')}</button>
      </div>
    </header>
    <div role="tablist" aria-label={term('Follow-up panel sections')} className="grid shrink-0 grid-cols-4 border-b border-slate-200 bg-slate-50 px-3 sm:px-5">
      {sections.map((section, index) => <button key={section.id} ref={node => { tabButtons.current[index] = node; }} id={`${id}-tab-${section.id}`} role="tab" type="button" aria-selected={tab === section.id} aria-controls={`${id}-panel-${section.id}`} tabIndex={tab === section.id ? 0 : -1} onClick={() => selectTab(section.id)} onKeyDown={event => changeTab(event, index)} className={`${focus} min-h-12 min-w-0 border-b-2 px-1 text-xs! font-semibold! whitespace-normal sm:text-sm! ${tab === section.id ? 'border-blue-600 bg-white text-blue-700' : 'border-transparent text-slate-600 hover:text-slate-900'}`}>{term(section.label)}</button>)}
    </div>
    <div ref={content} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-6 sm:px-7">
      {attempted && <div className="mb-5"><Notice error={error} />{notice && <p role="status" className="rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm leading-6 text-green-800">{term(notice)}</p>}</div>}

      <section role="tabpanel" id={`${id}-panel-followup`} aria-labelledby={`${id}-tab-followup`} hidden={tab !== 'followup'} tabIndex={0} className={focus}>
        <h3 className="text-base font-semibold text-slate-950">{term('Record the outcome & next step')}</h3>
        {cancelled ? <p className="mt-3 text-sm leading-6 text-slate-600">{term('Cancelled by client')}</p> : <form aria-label={term('Record follow-up')} className="mt-5" onSubmit={event => { event.preventDefault(); void update('follow-up', event.currentTarget); }}>
          <fieldset disabled={!!busy} className="min-w-0"><legend className="sr-only">{term('Record follow-up')}</legend><FollowUpFields project={project} actor={data.actor} indoorSales={data.indoorSales ?? []} />
            <div className="mt-6 border-t border-slate-200 pt-5"><button type="submit" className={`${button} ${focus} w-full sm:w-auto`}>{term(busy === project.id ? 'Please wait…' : 'Save follow-up')}</button></div>
          </fieldset>
        </form>}
      </section>

      <section role="tabpanel" id={`${id}-panel-measurements`} aria-labelledby={`${id}-tab-measurements`} hidden={tab !== 'measurements'} tabIndex={0} className={focus}>
        <h3 className="text-base font-semibold text-slate-950">{term('Measurements')}</h3>
        <MeasurementDelayNotice project={project} />
        {(canAssign || canRequest) && !cancelled ? <form aria-label={term(assignmentLabel)} className="mt-4" onSubmit={event => { event.preventDefault(); void update(canRequest ? 'request-openings' : stage.id === 'site' ? 'ready' : 'assign-measurements', event.currentTarget); }}>
          <fieldset disabled={!!busy} className="min-w-0"><legend className="font-semibold text-slate-900">{term(assignmentLabel)}</legend>
            <p className="mt-2 text-sm leading-6 text-slate-600">{term(canRequest ? 'Assign a return visit to measure additional openings. Existing measurements and quotations are kept.' : stage.id === 'site' ? 'When the site is ready, choose who will collect the initial measurements.' : 'Choose who will record the initial measurements.')}</p>
            <div className="mt-5 grid gap-5 sm:grid-cols-2">
              {canChooseMeasurementArea && <label className="text-sm font-medium">{term('Measurement area')}<select name="measurementBranch" required value={measurementBranch ?? ''} onChange={event => setAreaSelection({ base: savedMeasurementBranch, value: event.target.value })} className={field}><option value="Karkh">{term('Karkh')}</option><option value="Rasafa">{term('Rasafa')}</option></select></label>}
              <label className="text-sm font-medium">{term('Measurements by')}<select key={`${project.assigned_outdoor_sales_id ?? 'unassigned'}:${canChooseMeasurementArea ? measurementBranch : ''}`} name="assignedOutdoorSalesId" required defaultValue={measurementEmployees.some(employee => employee.id === project.assigned_outdoor_sales_id) ? project.assigned_outdoor_sales_id! : measurementEmployees.length === 1 ? measurementEmployees[0].id : ''} className={field}><option value="">{term('Choose who will record the initial measurements.')}</option>{measurementEmployees.map(employee => <option key={employee.id} value={employee.id}>{employee.name}</option>)}</select></label>
            </div>
            {!measurementEmployees.length && <p className="mt-4 text-sm leading-6 text-amber-800">{term('No active Outdoor Sales employees available. Add one in Employees and reconnect to refresh this list.')}</p>}
            <p className="mt-4 text-xs leading-5 text-slate-500">{term('The assigned employee will see the project in their mobile workspace to collect measurements.')}</p>
            <div className="mt-6 border-t border-slate-200 pt-5"><button type="submit" disabled={!measurementEmployees.length} className={`${button} ${focus} w-full sm:w-auto`}>{term(busy === project.id ? 'Please wait…' : canRequest ? 'Send additional-openings task' : stage.id === 'site' ? 'Assign & mark site ready' : 'Save measurement assignment')}</button></div>
          </fieldset>
        </form> : <p className="mt-3 text-sm leading-6 text-slate-600">{term('Measurements by')}: {project.assignedOutdoorSales ?? term('Not assigned')}</p>}
      </section>

      <section role="tabpanel" id={`${id}-panel-history`} aria-labelledby={`${id}-tab-history`} hidden={tab !== 'history'} tabIndex={0} className={focus}>
        {tab === 'history' && <ProjectFollowUps projectId={project.id} />}
      </section>

      <section role="tabpanel" id={`${id}-panel-details`} aria-labelledby={`${id}-tab-details`} hidden={tab !== 'details'} tabIndex={0} className={focus}>
        <h3 className="text-base font-semibold text-slate-950">{term('Project details')}</h3>
        <MeasurementDelayNotice project={project} />
        <dl className="mt-5 grid gap-5 text-sm sm:grid-cols-2">
          <div><dt className="text-slate-500">{term('Measurements by')}</dt><dd className="mt-1 font-medium text-slate-900">{project.assignedOutdoorSales ?? term('Not assigned')}</dd></div>
          <div><dt className="text-slate-500">{term('Created by')}</dt><dd className="mt-1 font-medium text-slate-900">{project.registeredBy === 'Employee' ? term('Employee') : project.registeredBy}{project.original_creator_role && <> · {term(project.original_creator_role)}</>}<ProjectRegistrationDate project={project} className="mt-1 block w-fit max-w-full text-xs font-normal text-slate-500"/></dd></div>
          {project.address && <div><dt className="text-slate-500">{term('Address')}</dt><dd dir="auto" className="mt-1 break-words text-slate-900">{project.address}</dd></div>}
          {project.phone && <div><dt className="text-slate-500">{term('Phone')}</dt><dd className="mt-1"><a href={`tel:${project.phone}`} dir="ltr" className={`${focus} inline-flex min-h-11 items-center font-medium text-blue-700`}>{project.phone}</a></dd></div>}
          {project.legacy_outdoor_sales_id && <div><dt className="text-red-800">{term('Original Outdoor Sales owner')}</dt><dd className="mt-1 break-words font-semibold text-red-900"><bdi>{project.legacyOutdoorSalesOwner ?? term('Employee')}</bdi></dd></div>}
        </dl>
        {project.readiness_note && <p className="mt-5 whitespace-pre-wrap break-words text-sm leading-6 text-slate-700"><span className="font-semibold">{term('Reason not ready for measurement')}: </span><span dir="auto">{project.readiness_note}</span></p>}
        {project.follow_up_type === 'other' && project.follow_up_detail && <p dir="auto" className="mt-5 break-words text-sm text-slate-600">{project.follow_up_detail}</p>}
        {tab === 'details' && <ProjectPdfAttachments key={project.id} projectId={project.id}/>}
        <div className="mt-5 flex flex-col items-start gap-2 border-t border-slate-200 pt-4">
          {canAssign ? <p className="text-sm leading-6 text-slate-600">{term('The assigned employee will collect the initial measurements.')}</p> : <Link href={projectLink(project)} className={`${focus} inline-flex min-h-11 items-center text-sm font-semibold text-blue-700`}>{term('Open project →')}</Link>}
          <Link href={`/projects/${project.id}/follow-ups`} className={`${focus} inline-flex min-h-11 items-center text-sm font-medium text-blue-700`}>{term('View follow-up history →')}</Link>
        </div>
        {canCancelProject(project, data.actor) && <ClientCancellation busy={!!busy} onSubmit={form => void update('cancel-project', form)} />}
        {canReactivateProject(project, data.actor.role) && <ReactivateProject busy={!!busy || !!project.pending} onSubmit={form => void update('reactivate-project', form)} />}
        {canDelete && <div className="mt-6 border-t border-slate-200 pt-4"><button type="button" disabled={!!busy || project.pending} onClick={() => { if (busy) return; setAttempted(true); void onDelete(project); }} className={`${focus} min-h-11 rounded-md px-2 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-50`}>{term('Delete project')}</button>{project.pending && <p className="mt-2 text-xs leading-5 text-slate-500">{term('Sync saved changes before deleting.')}</p>}</div>}
      </section>
    </div>
  </dialog>;
}
