import { isSkylightId, record } from './validation';

export const skylightEngineerScopes = ['all', 'Karkh', 'Rasafa', 'Najaf'] as const;
export type SkylightEngineerScope = typeof skylightEngineerScopes[number];
export const skylightAssignmentManagers = ['Admin', 'Sales Director', 'Company Owner'] as const;

export type SkylightEngineerAssignmentData = {
  engineers: { id: string; fullName: string | null; username: string | null; branch: string | null }[];
  routes: { scope: SkylightEngineerScope; engineerId: string; updatedAt: string }[];
  scopes: readonly SkylightEngineerScope[];
};

export function canManageSkylightAssignments(role: string) {
  return skylightAssignmentManagers.some(manager => manager === role);
}

export function parseSkylightAssignment(value: unknown): {
  engineerId: string; scope: SkylightEngineerScope; expectedUpdatedAt: string | null;
} {
  const body = record(value);
  if (!body || !isSkylightId(body.engineerId)
    || !skylightEngineerScopes.some(scope => scope === body.scope)
    || !(body.expectedUpdatedAt === null || typeof body.expectedUpdatedAt === 'string'
      && body.expectedUpdatedAt.length <= 80 && Number.isFinite(Date.parse(body.expectedUpdatedAt)))) {
    throw new Error('Choose a Project Engineer and a skylight assignment scope.');
  }
  return { engineerId: body.engineerId, scope: body.scope as SkylightEngineerScope, expectedUpdatedAt: body.expectedUpdatedAt };
}
