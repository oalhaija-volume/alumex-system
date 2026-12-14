import { canAccessProjectRow } from '@/lib/auth/projectBranchAccess';

export type ClientPhoneUpdate = { client: { id: string; mobile: string } };

export function canEditClientPhone(
  project: {
    client_id?: string | null;
    branch?: string | null;
    governorate?: string | null;
    governorate_office?: 'Karkh' | null;
    created_by?: string | null;
    project_log_only?: boolean;
    pending?: boolean;
    archived_at?: string | null;
  },
  actor: { id?: string; role: string; branch?: string | null; indoorOwnKarkhProjects?: boolean },
) {
  return typeof project.client_id === 'string' && !!project.client_id
    && !project.pending && !project.project_log_only && !project.archived_at
    && (actor.role === 'Admin' || actor.role === 'Indoor Sales' || actor.role === 'Sales Manager')
    && canAccessProjectRow(actor, project);
}

export function normalizeClientPhone(input: unknown): { mobile: string } {
  const value = input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : null;
  const mobile = typeof value?.mobile === 'string' ? value.mobile.trim() : '';
  const digits = mobile.match(/[0-9٠-٩۰-۹]/g)?.length ?? 0;
  if (!mobile || mobile.length > 50 || !/^[+0-9٠-٩۰-۹\s().-]+$/.test(mobile) || digits < 7 || digits > 15) {
    throw new Error('Enter a valid phone number of 7 to 15 digits.');
  }
  return { mobile };
}

export function normalizeClientPhoneUpdate(input: unknown): ClientPhoneUpdate {
  const value = input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : null;
  const client = value?.client && typeof value.client === 'object' && !Array.isArray(value.client) ? value.client as Record<string, unknown> : null;
  if (!client || typeof client.id !== 'string' || !client.id || typeof client.mobile !== 'string') {
    throw new Error('Client phone editing is not available yet. Please contact Admin.');
  }
  try {
    return { client: { id: client.id, ...normalizeClientPhone({ mobile: client.mobile }) } };
  } catch {
    throw new Error('Client phone editing is not available yet. Please contact Admin.');
  }
}

export function applyClientPhoneUpdate<Project extends { client_id?: string | null }>(project: Project, update: ClientPhoneUpdate): Project {
  return project.client_id === update.client.id ? { ...project, phone: update.client.mobile } : project;
}
