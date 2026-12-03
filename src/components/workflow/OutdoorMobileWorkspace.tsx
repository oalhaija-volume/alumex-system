"use client";
import { useProjectRegistrationFilters } from './useProjectRegistrationFilters';
import { MeasurementDelayNotice } from '@/components/measurements/MeasurementDelayNotice';
import Link from 'next/link';
import { useNavigationState } from '@/components/navigation/useNavigationState';
import { DashboardProjectFilters } from './DashboardProjectFilters';
import { matchesProjectSearch } from '@/lib/dashboard/projectSearch';
import { useI18n } from '@/components/i18n/I18nProvider';
import type { SalesWorkspaceData } from '@/lib/offline/types';
import { effectiveMeasurementBranch, hasMeasurementRotationException } from '@/lib/auth/projectBranchAccess';
import { measurementAreaForActor, measurementTasks } from '@/lib/workflow/salesTasks';
import { button, card, Notice, useNow, useResource, Workspace } from './ui';

export function OutdoorMobileWorkspace() {
  const { term, formatNumber, formatDateTime } = useI18n();
  const { data, error, loading } = useResource<SalesWorkspaceData>('/api/workspace');
  const [search, setSearch] = useNavigationState('outdoorAssignments.search','');
  const [taskType, setTaskType] = useNavigationState('outdoorAssignments.taskType','all');
  const now = useNow();
  const date = now > 0 ? new Date(now) : undefined;
  const area = measurementAreaForActor(data?.actor, date);
  const tasks = data ? measurementTasks(data.projects, data.actor, date) : [];
  const registration = useProjectRegistrationFilters(tasks,'outdoorAssignments.registration');
  const selected = registration.filteredProjects.filter(project => matchesProjectSearch(project, search) && (taskType === 'all' || (project.additional_openings_state === 'requested' ? 'additional' : 'initial') === taskType));
  return <Workspace title={term('Measurement assignments')} description={term('Open an assigned site to record measurements, or register a new project.')} action={<Link href="/intake" className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-md border border-blue-600 px-3 text-sm font-semibold text-blue-700 hover:bg-blue-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600">{term('New project')}</Link>}>
    <Notice error={error}/>
    {data?.actor.role === 'Outdoor Sales' && (area
      ? <p className="mb-4 text-sm text-slate-600">{term('Measurement area')}: <bdi className="font-semibold text-slate-900">{term(area)}</bdi></p>
      : <p className="mb-4 rounded-md bg-amber-50 p-3 text-sm leading-6 text-amber-900">{term('Connect and refresh projects to confirm your measurement area.')}</p>)}
    <section id="measurement-tasks" aria-label={term('Measurement tasks')}>
      {loading ? <p>{term('Loading saved workspace…')}</p> : <>
        <DashboardProjectFilters registration={registration} search={search} onSearch={setSearch} filter={taskType} onFilter={setTaskType} onClear={() => { setSearch(''); setTaskType('all'); registration.reset(); }} count={selected.length} total={tasks.length} filterLabel="Measurement type" options={[{ id: 'initial', label: 'Initial measurements' }, { id: 'additional', label: 'Add more openings' }]} />
        <h2 className="mb-4 text-lg font-semibold">{term('Measurement tasks')} <span className="text-slate-500">· {formatNumber(selected.length)}</span></h2>
        {!selected.length ? <p className={card}>{term(tasks.length ? 'No projects match this view.' : 'No measurement tasks waiting.')}</p> : <ul className="space-y-4">
          {selected.map(project => <li key={project.id} className={card}>
            <p className="text-xs font-semibold text-blue-700">{term(project.project_number)}</p>
            {data && hasMeasurementRotationException(project, data.actor) && <span className="mt-2 inline-block rounded-md bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-900">{term('Rotation exception')}</span>}
            {effectiveMeasurementBranch(project) && <p className="mt-2 text-sm font-semibold text-slate-800">{term('Measurement area')}: <bdi>{term(effectiveMeasurementBranch(project)!)}</bdi>{project.governorate && <> · <bdi>{project.governorate}</bdi></>}</p>}
            {project.branch && <p className="mt-2 text-xs font-medium text-slate-600">{term('Project branch')}: <bdi>{term(project.branch)}</bdi>{project.governorate && <> · <bdi>{project.governorate}</bdi></>}</p>}
            {project.additional_openings_state==='requested'&&<p className="mt-2 text-sm font-semibold text-amber-800">{term('Add more openings')}</p>}
            <h3 className="mt-2 max-sm:break-words text-lg font-semibold">{project.project_name}</h3>
            {project.assignedOutdoorSales && <p className="mt-2 max-sm:break-words text-sm text-slate-600">{term('Measurements by')} <bdi className="font-medium">{project.assignedOutdoorSales}</bdi>{project.assigned_outdoor_sales_id !== data?.actor.id && <span className="ms-2 inline-block rounded-md bg-blue-50 px-2 py-1 text-xs font-semibold text-blue-800">{term('Team assignment')}</span>}</p>}
            <p className="mt-2 max-sm:break-words text-xs leading-5 text-slate-500">{term('Created by')} <bdi>{project.registeredBy==='Employee'?term('Employee'):project.registeredBy}</bdi><time dateTime={project.created_at} dir="ltr" className="block w-fit max-w-full">{formatDateTime(project.created_at)}</time></p>
            {project.address && <p className="mt-2 max-sm:break-words text-sm leading-6 text-slate-600">{project.address}</p>}
            {project.phone && <a href={`tel:${project.phone}`} className="mt-2 inline-flex min-h-11 items-center text-sm font-medium text-blue-700" dir="ltr">{project.phone}</a>}
   <MeasurementDelayNotice project={project}/>
            <Link href={`/initial-measurements/${project.id}`} className={`${button} mt-4 block text-center`}>{term(project.measurement_delayed?'Review delayed visit':'Record measurements')}</Link>
          </li>)}
        </ul>}
      </>}
    </section>
  </Workspace>;
}
