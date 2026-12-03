export type ProjectRegistrationDate = { project_date?: string | null; created_at?: string | null };

export function originalProjectDate(project: ProjectRegistrationDate): string | null {
  const value = project.project_date;
  if (typeof value !== 'string' || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : null;
}

// A historical date is a Baghdad calendar day; created_at always remains the
// actual time the employee entered the project into the system.
export function projectRegistrationDate(project: ProjectRegistrationDate): string {
  return originalProjectDate(project) ?? project.created_at ?? '';
}

export function projectRegistrationTimestamp(project: ProjectRegistrationDate): number {
  const original = originalProjectDate(project);
  return Date.parse(original ? `${original}T00:00:00+03:00` : project.created_at ?? '');
}

export function formatProjectRegistrationDate(project: ProjectRegistrationDate, formatDateTime: (value: string) => string): string {
  const original = originalProjectDate(project);
  return original ? original.split('-').reverse().join('/') : formatDateTime(project.created_at ?? '');
}
