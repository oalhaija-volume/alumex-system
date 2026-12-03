import { baghdadToday } from '@/lib/intake/readinessNote';

export type OldProjectDate = { isOldProject: true; projectDate: string };

export function canRegisterOldProject(role?: string | null): boolean {
  return role === 'Indoor Sales' || role === 'Sales Manager' || role === 'Admin';
}

// The project date describes the original work. Its actual entry timestamp and
// creator remain server-owned, including when a project is entered much later.
export function normalizeOldProjectDate(project: unknown, role: string, now: Date = new Date()): OldProjectDate | null {
  const value = project && typeof project === 'object' && !Array.isArray(project) ? project as Record<string, unknown> : {};
  const checked = value.isOldProject;
  if (checked !== undefined && typeof checked !== 'boolean') {
    throw new Error('Choose whether this is an old project.');
  }
  if (checked !== true) {
    if (value.projectDate !== undefined && value.projectDate !== null && value.projectDate !== '') {
      throw new Error('Select Old project before choosing its original date.');
    }
    return null;
  }
  if (!canRegisterOldProject(role)) {
    throw new Error('Only Indoor Sales, Sales Managers, and Admin can register an old project.');
  }
  const date = typeof value.projectDate === 'string' ? value.projectDate.trim() : '';
  if (!/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error('Choose a valid original project date.');
  }
  const calendar = new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(calendar.getTime()) || calendar.toISOString().slice(0, 10) !== date) {
    throw new Error('Choose a valid original project date.');
  }
  if (date > baghdadToday(now)) throw new Error('The original project date cannot be in the future.');
  return { isOldProject: true, projectDate: date };
}
