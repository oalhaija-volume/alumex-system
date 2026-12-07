// Temporary management exception until Indoor Sales has iPads. Keep this
// explicit and role-scoped; the payment and Operations rules do not change.
export const TEMPORARY_INDOOR_PAPER_CONTRACTS = true;

export function canUseTemporaryPaperContract(role: string | null | undefined): boolean {
 return TEMPORARY_INDOOR_PAPER_CONTRACTS && role === 'Indoor Sales';
}
