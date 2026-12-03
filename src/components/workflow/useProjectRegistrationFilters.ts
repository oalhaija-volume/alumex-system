'use client';
import { useMemo } from 'react';
import { useNavigationState } from '@/components/navigation/useNavigationState';
import { matchesProjectRegistration, projectRegistrationOptions, type ProjectRegistration } from '@/lib/dashboard/projectRegistrationFilters';

export function useProjectRegistrationFilters<T extends ProjectRegistration>(projects: readonly T[], key='registration') {
  const [month, setMonth] = useNavigationState(`${key}.month`,'');
  const [creator, setCreator] = useNavigationState(`${key}.creator`,'');
  const options = useMemo(() => projectRegistrationOptions(projects), [projects]);
  const filteredProjects = useMemo(() => projects.filter(project => matchesProjectRegistration(project, month, creator)), [projects, month, creator]);
  return { ...options, month, setMonth, creator, setCreator, filteredProjects, reset: () => { setMonth(''); setCreator(''); } };
}
