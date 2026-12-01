import 'server-only';
import { requireRole } from '@/lib/auth/adminServer';
import { createAdminClient } from '@/lib/supabase/admin';
import { buildContractSalesData, canViewContractSales, contractSalesDateBounds, contractSalesRoles, type ContractSalesData, type ContractSalesQuery, type ContractSalesRow } from './contractSales';

const pageSize = 200;
const summaryFields = 'project_id,signed_at,contract_number:contract->>number,contract_branch:contract->>branch,project_branch:contract->project->>branch,project_number:contract->project->>number,project_name:contract->project->>name,client_name:contract->client->>name,contract_total:contract->quotation->>total,contract_currency:contract->quotation->>currency,project:projects!inner(id)';

export async function requireContractSalesAccess() {
  const auth = await requireRole(contractSalesRoles);
  if (!auth.ok) return auth;
  // The raw stored role is authoritative even when shared authentication has
  // normalized a role or recognized the installation's seed administrator.
  if (!canViewContractSales(auth.profile)) {
    return { ok: false, status: 403, error: 'You do not have permission to view contract sales.' } as const;
  }
  return auth;
}

export async function loadContractSalesData(query: ContractSalesQuery): Promise<ContractSalesData> {
  const admin = createAdminClient();
  const bounds = contractSalesDateBounds(query);
  const asOf = new Date().toISOString();
  const rows: ContractSalesRow[] = [];
  for (let offset = 0; ;) {
    let request = admin.from('sales_workflows').select(summaryFields)
      .is('project.archived_at', null)
      .not('signed_at', 'is', null).not('contract', 'is', null).neq('contract', 'null')
      .lte('signed_at', asOf)
      .order('signed_at', { ascending: false }).order('project_id', { ascending: true })
      .range(offset, offset + pageSize - 1);
    if (bounds.fromInclusive) request = request.gte('signed_at', bounds.fromInclusive);
    if (bounds.toExclusive) request = request.lt('signed_at', bounds.toExclusive);
    const result = await request;
    if (result.error) throw new Error('Unable to load contract sales.');
    const page = (result.data ?? []) as unknown as ContractSalesRow[];
    if (!page.length) break;
    rows.push(...page);
    // Advance by actual rows and finish on an empty page, so installations
    // with a smaller database response cap do not silently lose contracts.
    offset += page.length;
  }
  return buildContractSalesData(rows, query);
}
