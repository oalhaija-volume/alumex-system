export const contractSalesRoles = ['Admin', 'Company Owner', 'Sales Director'] as const;
export const contractSalesBranches = ['Rasafa', 'Karkh'] as const;
export type ContractSalesBranch = typeof contractSalesBranches[number];

export type ContractSalesQuery = {
  from: string | null;
  to: string | null;
  branch: ContractSalesBranch | 'all';
  page: number;
  pageSize: number;
};

export type ContractSalesRecord = {
  projectId: string;
  projectNumber: string;
  projectName: string;
  clientName: string;
  contractNumber: string;
  signedAt: string;
  branch: ContractSalesBranch;
  total: number;
  currency: 'IQD';
};

export type ContractSalesTotals = {
  currency: 'IQD';
  count: number;
  total: number;
  average: number;
};

export type ContractSalesData = {
  filters: Pick<ContractSalesQuery, 'from' | 'to' | 'branch'>;
  branches: (ContractSalesTotals & { branch: ContractSalesBranch })[];
  combined: ContractSalesTotals;
  records: ContractSalesRecord[];
  pagination: { page: number; pageSize: number; total: number; pageCount: number };
  excluded: { unassignedBranch: number; invalidAmount: number; unsupportedCurrency: number };
};

// A narrow projection of the signed workflow's saved contract, without live
// project/client joins, signature evidence or complete commercial documents.
export type ContractSalesRow = {
  project_id: string;
  signed_at: string | null;
  contract_number: unknown;
  contract_branch: unknown;
  project_branch: unknown;
  project_number: unknown;
  project_name: unknown;
  client_name: unknown;
  contract_total: unknown;
  contract_currency: unknown;
};

export function canViewContractSalesRole(role: unknown): role is typeof contractSalesRoles[number] {
  return contractSalesRoles.some(value => value === role);
}

export function canViewContractSales(profile: {
  role: unknown;
  is_active: unknown;
  status?: unknown;
} | null | undefined): boolean {
  return profile?.is_active === true && profile.status === 'Active'
    && canViewContractSalesRole(profile.role);
}

export class ContractSalesQueryError extends Error {}

function queryValue(params: URLSearchParams, key: string): string | null {
  if (params.getAll(key).length > 1) throw new ContractSalesQueryError(`Provide only one ${key} value.`);
  return params.get(key)?.trim() || null;
}

function calendarDate(value: string | null): string | null {
  if (value === null) return null;
  const time = /^\d{4}-\d{2}-\d{2}$/.test(value) && !value.startsWith('0000-')
    ? Date.parse(`${value}T00:00:00.000Z`) : NaN;
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== value) {
    throw new ContractSalesQueryError('Use valid dates in YYYY-MM-DD format.');
  }
  return value;
}

function positiveInteger(value: string | null, fallback: number, maximum: number, name: string): number {
  if (value === null) return fallback;
  if (!/^[1-9]\d*$/.test(value) || Number(value) > maximum) {
    throw new ContractSalesQueryError(`Choose a valid ${name} between 1 and ${maximum}.`);
  }
  return Number(value);
}

export function parseContractSalesQuery(params: URLSearchParams): ContractSalesQuery {
  const from = calendarDate(queryValue(params, 'from'));
  const to = calendarDate(queryValue(params, 'to'));
  if (from && to && from > to) throw new ContractSalesQueryError('The start date must be on or before the end date.');
  const branch = queryValue(params, 'branch') ?? 'all';
  if (branch !== 'all' && branch !== 'Rasafa' && branch !== 'Karkh') {
    throw new ContractSalesQueryError('Choose Rasafa, Karkh or all branches.');
  }
  return {
    from, to, branch,
    page: positiveInteger(queryValue(params, 'page'), 1, 1000000, 'page'),
    pageSize: positiveInteger(queryValue(params, 'pageSize'), 50, 100, 'page size'),
  };
}

export function contractSalesDateBounds(query: Pick<ContractSalesQuery, 'from' | 'to'>): {
  fromInclusive: string | null;
  toExclusive: string | null;
} {
  // Business days are Baghdad calendar days (UTC+03:00). The upper bound is
  // exclusive midnight after the requested last day, including its fractions.
  return {
    fromInclusive: query.from ? new Date(`${query.from}T00:00:00+03:00`).toISOString() : null,
    toExclusive: query.to ? new Date(Date.parse(`${query.to}T00:00:00+03:00`) + 86400000).toISOString() : null,
  };
}

const text = (value: unknown): string => typeof value === 'string' ? value : '';

function savedBranch(row: ContractSalesRow): unknown {
  // An explicitly saved issuing branch remains authoritative, including a
  // branch outside this report. Only older contracts lacking it use their own
  // saved project branch; current project assignments never enter the report.
  return row.contract_branch === null || row.contract_branch === undefined || row.contract_branch === ''
    ? row.project_branch : row.contract_branch;
}

function totals(records: readonly ContractSalesRecord[]): ContractSalesTotals {
  const total = records.reduce((sum, record) => sum + record.total, 0);
  if (!Number.isFinite(total) || total > Number.MAX_SAFE_INTEGER) throw new Error('Contract sales totals exceed the supported range.');
  return { currency: 'IQD', count: records.length, total, average: records.length ? total / records.length : 0 };
}

export function buildContractSalesData(rows: readonly ContractSalesRow[], query: ContractSalesQuery): ContractSalesData {
  const bounds = contractSalesDateBounds(query);
  const lower = bounds.fromInclusive ? Date.parse(bounds.fromInclusive) : -Infinity;
  const upper = bounds.toExclusive ? Date.parse(bounds.toExclusive) : Infinity;
  const records: ContractSalesRecord[] = [];
  const seen = new Set<string>();
  const excluded = { unassignedBranch: 0, invalidAmount: 0, unsupportedCurrency: 0 };
  for (const row of rows) {
    const signedTime = row.signed_at ? Date.parse(row.signed_at) : NaN;
    if (!row.project_id || !Number.isFinite(signedTime) || signedTime < lower || signedTime >= upper || seen.has(row.project_id)) continue;
    seen.add(row.project_id);
    const branch = savedBranch(row);
    if (branch === 'Najaf' || branch === 'Governorates') continue;
    if (branch !== 'Rasafa' && branch !== 'Karkh') { excluded.unassignedBranch++; continue; }
    const total = typeof row.contract_total === 'number' || typeof row.contract_total === 'string' && row.contract_total.trim() !== ''
      ? Number(row.contract_total) : NaN;
    if (!Number.isFinite(total) || total < 0 || total > Number.MAX_SAFE_INTEGER) { excluded.invalidAmount++; continue; }
    if (text(row.contract_currency).trim().toUpperCase() !== 'IQD') { excluded.unsupportedCurrency++; continue; }
    records.push({
      projectId: row.project_id,
      projectNumber: text(row.project_number),
      projectName: text(row.project_name),
      clientName: text(row.client_name),
      contractNumber: text(row.contract_number),
      signedAt: row.signed_at!,
      branch, total, currency: 'IQD',
    });
  }
  records.sort((a, b) => Date.parse(b.signedAt) - Date.parse(a.signedAt) || a.projectId.localeCompare(b.projectId));
  const selected = query.branch === 'all' ? records : records.filter(record => record.branch === query.branch);
  const pageCount = Math.ceil(selected.length / query.pageSize);
  const page = Math.min(query.page, Math.max(1, pageCount));
  const start = (page - 1) * query.pageSize;
  return {
    filters: { from: query.from, to: query.to, branch: query.branch },
    branches: contractSalesBranches.map(branch => ({ branch, ...totals(records.filter(record => record.branch === branch)) })),
    combined: totals(records),
    records: selected.slice(start, start + query.pageSize),
    pagination: { page, pageSize: query.pageSize, total: selected.length, pageCount },
    excluded,
  };
}
