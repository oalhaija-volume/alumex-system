import { NextResponse } from 'next/server';
import { hasSupabaseServiceRoleKey } from '@/lib/supabase/config';
import { ContractSalesQueryError, parseContractSalesQuery } from '@/lib/reports/contractSales';
import { loadContractSalesData, requireContractSalesAccess } from '@/lib/reports/contractSalesServer';

export async function HEAD() {
  const headers = { 'Cache-Control': 'private, no-store' };
  const auth = await requireContractSalesAccess();
  if (!auth.ok) return new Response(null, { status: auth.status >= 500 ? 503 : auth.status, headers });
  if (!hasSupabaseServiceRoleKey()) return new Response(null, { status: 503, headers });
  return new Response(null, { status: 204, headers });
}

export async function GET(request: Request) {
  const headers = { 'Cache-Control': 'private, no-store' };
  const auth = await requireContractSalesAccess();
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status, headers });
  let query;
  try {
    query = parseContractSalesQuery(new URL(request.url).searchParams);
  } catch (error) {
    if (error instanceof ContractSalesQueryError) return NextResponse.json({ error: error.message }, { status: 400, headers });
    return NextResponse.json({ error: 'Unable to read contract sales filters.' }, { status: 400, headers });
  }
  if (!hasSupabaseServiceRoleKey()) return NextResponse.json({ error: 'Service unavailable.' }, { status: 503, headers });
  try {
    return NextResponse.json(await loadContractSalesData(query), { headers });
  } catch {
    return NextResponse.json({ error: 'Unable to load contract sales.' }, { status: 500, headers });
  }
}
