import type { Json } from '@/lib/supabase/database.types';
import type { MeasuredOpening } from '@/lib/workflow/pricing';

export type SkylightCalculationStatus = 'pending' | 'draft' | 'completed' | 'cancelled';

export type SkylightCalculation = {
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
