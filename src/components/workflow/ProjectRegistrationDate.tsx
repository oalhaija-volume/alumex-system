'use client';

import { useI18n } from '@/components/i18n/I18nProvider';
import { formatProjectRegistrationDate, originalProjectDate, projectRegistrationDate, type ProjectRegistrationDate as RegistrationDate } from '@/lib/workflow/projectDate';

export function ProjectRegistrationDate({ project, className }: { project: RegistrationDate; className?: string }) {
  const { term, formatDateTime } = useI18n();
  const original = originalProjectDate(project);
  return <>
    <time dateTime={projectRegistrationDate(project)} dir="ltr" className={className}>{formatProjectRegistrationDate(project, formatDateTime)}</time>
    {original && <>
      <span className="ms-2 inline-block rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 text-xs font-medium text-slate-700">{term('Old project')}</span>
      <span className="mt-1 block text-xs font-normal text-slate-500">{term('Entered into system')}: <time dateTime={project.created_at ?? undefined} dir="ltr">{formatDateTime(project.created_at ?? '')}</time></span>
    </>}
  </>;
}
