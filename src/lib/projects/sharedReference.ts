export const SHARED_REFERENCE_SCHEME = 'shared-v1' as const;

export type SharedReferenceProject = {
  project_number: string;
  reference_scheme?: string | null;
};

export type SharedReferenceOffice = 'Karkh' | 'Rasafa' | 'Najaf';

function parseBase(value: string): { office: SharedReferenceOffice } | null {
  const match = /^(KH|RA|NAJ)-(\d{4})(0[1-9]|1[0-2])-(\d{4,})$/.exec(value);
  if (!match || Number(match[2]) < 2000) return null;
  const serial = Number(match[4]);
  if (!Number.isSafeInteger(serial) || serial < 4052 || String(serial) !== match[4]) return null;
  return { office: match[1] === 'KH' ? 'Karkh' : match[1] === 'RA' ? 'Rasafa' : 'Najaf' };
}

// A familiar-looking string cannot enroll a historical project in the new
// series. The database-owned marker is required as well as a valid base.
export function sharedProjectReference(project: SharedReferenceProject): string | null {
  if (project.reference_scheme === null || project.reference_scheme === undefined) return null;
  if (project.reference_scheme !== SHARED_REFERENCE_SCHEME || !parseBase(project.project_number)) {
    throw new Error('The saved shared project reference is invalid.');
  }
  return project.project_number;
}

export function sharedReferenceOffice(project: SharedReferenceProject): SharedReferenceOffice | null {
  const base = sharedProjectReference(project);
  return base === null ? null : parseBase(base)!.office;
}

export function referenceCopyNumber(base: string, copy: unknown): string {
  if (!parseBase(base) || typeof copy !== 'number' || !Number.isSafeInteger(copy) || copy < 1 || copy > 2_147_483_647) {
    throw new Error('The saved document reference copy is invalid.');
  }
  return copy === 1 ? base : `${base}-R${copy}`;
}

export function projectDocumentReference(
  project: SharedReferenceProject,
  copy: unknown,
  legacyReference: string,
): string {
  const base = sharedProjectReference(project);
  return base === null ? legacyReference : referenceCopyNumber(base, copy);
}

export function documentReferenceCopy(project: SharedReferenceProject, copy: unknown, legacyCopy: number): number {
  const base = sharedProjectReference(project);
  if (base === null) return legacyCopy;
  referenceCopyNumber(base, copy);
  return copy as number;
}

export function contractReferenceCopy(
  contract: { referenceCopy?: number; project: { number: string; reference_scheme?: string | null } },
  legacyCopy: number,
): number {
  return documentReferenceCopy({ project_number: contract.project.number, reference_scheme: contract.project.reference_scheme }, contract.referenceCopy, legacyCopy);
}
