import type { Json } from '@/lib/supabase/database.types';
import type { MeasuredOpening } from '@/lib/workflow/pricing';
import type { ProjectBranch, ProjectGovernorate } from '@/lib/intake/projectBranch';

export type SkylightCalculationStatus = 'pending' | 'draft' | 'completed' | 'cancelled';

export type SkylightCalculation = {
  reference_copy?: number | null;
  id: string;
  project_id: string;
  opening_id: string;
  opening_snapshot: Json;
  status: SkylightCalculationStatus;
  revision: number;
  request_cycle: number;
  source_workflow_revision: number;
  assigned_to: string | null;
  requested_by: string | null;
  requested_at: string;
  snapshot: Json | null;
  selling_price_iqd: number | null;
  engine_version: string | null;
  completed_by: string | null;
  completed_at: string | null;
  updated_at: string;
};

export type SkylightCalculationContext = {
  calculation: SkylightCalculation | null;
  projectLabel: string;
  quotationRevision: number;
  canCalculate: boolean;
  canViewQuotation: boolean;
  readOnly: boolean;
  opening: MeasuredOpening;
};

export type SkylightQueueItem = Omit<SkylightCalculation, 'snapshot'> & {
  projectLabel: string;
  openingLabel: string;
};

export type SkylightDashboardItem = SkylightQueueItem & {
  projectNumber: string;
  branch: string | null;
};

export type SkylightDashboardData = {
  calculations: SkylightDashboardItem[];
  summary: { pending: number; draft: number; completed: number; projects: number };
  canAssign: boolean;
};

/** Customer-facing skylight prices; excludes costing inputs and other systems. */
export type SkylightProjectQuotation = {
  reference: string;
  referenceCopy?: number;
  issuedAt: string;
  workflowRevision: number;
  project: {
    reference_scheme?: string | null;
    id: string;
    name: string;
    number: string;
    address: string | null;
    branch?: ProjectBranch | null;
    governorate?: ProjectGovernorate | null;
  };
  client: { name: string; mobile: string | null };
  items: {
    calculationId: string | null;
    calculationRevision: number | null;
    requestCycle: number | null;
    opening: MeasuredOpening;
    status: 'pending' | 'draft' | 'completed';
    unitPriceIqd: number | null;
    totalIqd: number | null;
    completedAt: string | null;
  }[];
  pricedTotalIqd: number;
  hasPendingPrices: boolean;
};
