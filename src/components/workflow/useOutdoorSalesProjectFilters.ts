'use client';
import { useMemo } from 'react';
import { useNavigationState } from '@/components/navigation/useNavigationState';
import {
  outdoorProjectOptions,
  projectOutdoorSalesOrigin,
  sortProjectsByRegistration,
  type OutdoorAttributedProject,
  type OutdoorSalesPerson,
} from '@/lib/dashboard/outdoorProjectFilters';

export function useOutdoorSalesProjectFilters<T extends OutdoorAttributedProject>(
  projects: readonly T[],
  directory?: readonly OutdoorSalesPerson[],
  candidates: readonly T[] = projects,
) {
  const [salesperson, setSalesperson] = useNavigationState('outdoor.salesperson','');
  const [order, setOrder] = useNavigationState<'newest' | 'oldest'>('outdoor.order','newest');
  const options = useMemo(() => outdoorProjectOptions(projects, directory), [projects, directory]);
  const filteredProjects = useMemo(() => sortProjectsByRegistration(
    candidates.filter(project => !salesperson || projectOutdoorSalesOrigin(project, directory)?.id === salesperson),
    order,
  ), [candidates, directory, salesperson, order]);

  return {
    options, salesperson, setSalesperson, order, setOrder, filteredProjects,
    total: projects.length,
    reset: () => { setSalesperson(''); setOrder('newest'); },
  };
}
