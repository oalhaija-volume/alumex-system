import { NextResponse } from 'next/server';
import { contractRevisionFailure, contractRevisionReadAccess, contractRevisionWriteAccess, loadContractDocumentRevisions, normalizedRevisionEvidence, publicDocumentRevision } from '@/lib/contracts/documentRevisionsServer';
import { overviewHeaders, overviewUuid } from '@/lib/workflow/projectOverview';
import type { Database } from '@/lib/supabase/database.types';
import type { Json } from '@/lib/supabase/database.types';
import type { ContractSnapshot } from '@/lib/workflow/types';
import { buildSkylightRemovalContract } from '@/lib/contracts/skylightRemoval';

type Context = { params: Promise<{ projectId: string }> };
type RevisionRow = Database['public']['Tables']['contract_document_revisions']['Row'];

export async function GET(_request: Request, { params }: Context) {
 const { projectId } = await params;
 const access = await contractRevisionReadAccess(projectId);
 if (access.response) return access.response;
 try {
  return NextResponse.json({ documentRevisions: await loadContractDocumentRevisions(access.admin, projectId) }, { headers: { ...overviewHeaders, 'X-Alumex-Actor': access.auth.user.id } });
 } catch {
  return NextResponse.json({ error: 'Unable to load contract document revisions.' }, { status: 500, headers: overviewHeaders });
 }
}

export async function POST(request: Request, { params }: Context) {
 const { projectId } = await params;
 const body = await request.json().catch(() => null) as Record<string, unknown> | null;
 if (!body || !['create', 'approve', 'sign', 'remove-skylights', 'discard-skylight-revision'].includes(String(body.action))) return NextResponse.json({ error: 'Choose a supported contract revision action.' }, { status: 400, headers: overviewHeaders });
 const access = await contractRevisionWriteAccess(projectId, body.action === 'create');
 if (access.response) return access.response;
 const { admin, auth } = access;
 const headers = { ...overviewHeaders, 'X-Alumex-Actor': auth.user.id };
 if (body.action === 'remove-skylights') {
  if (!Number.isInteger(body.sourceRevision) || Number(body.sourceRevision) < 1
   || !(body.sourceDocumentId === null || typeof body.sourceDocumentId === 'string' && overviewUuid.test(body.sourceDocumentId))
   || !Array.isArray(body.removedOpeningIds) || body.removedOpeningIds.length < 1 || body.removedOpeningIds.length > 1000
   || body.removedOpeningIds.some(id => typeof id !== 'string' || !overviewUuid.test(id))
   || new Set(body.removedOpeningIds).size !== body.removedOpeningIds.length) {
   return NextResponse.json({ error: 'Select the saved skylights to remove and reload the source revision.' }, { status: 400, headers });
  }
  const [workflow, revisions] = await Promise.all([
   admin.from('sales_workflows').select('revision,contract,signed_at').eq('project_id', projectId).maybeSingle(),
   admin.from('contract_document_revisions').select('id,document_revision,status,superseded_at,contract').eq('project_id', projectId).order('document_revision', { ascending: false }),
  ]);
  if (workflow.error || revisions.error) return NextResponse.json({ error: 'Unable to load the signed source contract.' }, { status: 500, headers });
  if (!workflow.data?.signed_at || !workflow.data.contract) return NextResponse.json({ error: 'Use Edit quotation to remove skylights before the contract is signed.' }, { status: 409, headers });
  if (workflow.data.revision !== body.sourceRevision) return NextResponse.json({ error: 'The source contract changed. Reload and try again.' }, { status: 409, headers });
  const rows = revisions.data ?? [];
  if (rows.some(row => !row.superseded_at && row.status !== 'signed')) return NextResponse.json({ error: 'Complete the existing contract revision before creating another skylight revision.' }, { status: 409, headers });
  const previous = rows.find(row => !row.superseded_at && row.status === 'signed');
  if ((previous?.id ?? null) !== body.sourceDocumentId) return NextResponse.json({ error: 'A newer signed contract revision exists. Reload and review it first.' }, { status: 409, headers });
  const original = workflow.data.contract as unknown as ContractSnapshot;
  const source = (previous?.contract ?? workflow.data.contract) as unknown as ContractSnapshot;
  let candidate: ContractSnapshot;
  try {
   candidate = buildSkylightRemovalContract(source, body.removedOpeningIds as string[], auth.user.id, new Date().toISOString(), `${original.number}-R${(rows[0]?.document_revision ?? 0) + 1}`);
  } catch (error) {
   return NextResponse.json({ error: error instanceof Error ? error.message : 'Select valid saved skylights.' }, { status: 400, headers });
  }
  const result = await admin.rpc('create_skylight_removal_revision', {
   p_project: projectId, p_source_revision: body.sourceRevision as number, p_source_document: body.sourceDocumentId as string | null,
   p_removed_ids: body.removedOpeningIds as string[], p_contract: candidate as unknown as Json, p_actor: auth.user.id,
  });
  if (result.error) { const failure = contractRevisionFailure(result.error); return NextResponse.json({ error: failure.message }, { status: failure.status, headers }); }
  return NextResponse.json({ documentRevision: publicDocumentRevision(result.data as unknown as RevisionRow) }, { headers });
 }
 if (body.action === 'create') {
  if (!Number.isInteger(body.sourceRevision) || Number(body.sourceRevision) < 1) return NextResponse.json({ error: 'The source contract revision is required.' }, { status: 400, headers });
  const result = await admin.rpc('create_contract_document_revision', { p_project: projectId, p_source_revision: body.sourceRevision as number, p_actor: auth.user.id });
  if (result.error) { const failure = contractRevisionFailure(result.error); return NextResponse.json({ error: failure.message }, { status: failure.status, headers }); }
  return NextResponse.json({ documentRevision: publicDocumentRevision(result.data as unknown as RevisionRow) }, { headers });
 }
 if (typeof body.id !== 'string' || !overviewUuid.test(body.id) || !Number.isInteger(body.revision) || Number(body.revision) < 1) return NextResponse.json({ error: 'Reload the contract revision before continuing.' }, { status: 400, headers });
 if (body.action === 'approve' && body.confirmed !== true) return NextResponse.json({ error: 'Confirm the client approved this revised contract.' }, { status: 400, headers });
 let evidence;
 if (body.action === 'sign') {
  try { evidence = normalizedRevisionEvidence(body.evidence); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : 'Check the signing details.' }, { status: 400, headers }); }
 }
 const revision = await admin.from('contract_document_revisions').select('id,superseded_at,revision_reason,status').eq('id', body.id).eq('project_id', projectId).maybeSingle();
 if (revision.error) { const failure = contractRevisionFailure(revision.error); return NextResponse.json({ error: failure.message }, { status: failure.status, headers }); }
 if (!revision.data) return NextResponse.json({ error: 'Contract document revision not found.' }, { status: 404, headers });
 if (revision.data.superseded_at) return NextResponse.json({ error: 'This revision was replaced. Select the latest contract revision.' }, { status: 409, headers });
 if (body.action === 'discard-skylight-revision') {
  if (revision.data.revision_reason !== 'skylight_removal' || revision.data.status === 'signed') return NextResponse.json({ error: 'Only an unsigned skylight removal revision can be discarded.' }, { status: 409, headers });
  const result = await admin.rpc('discard_skylight_removal_revision', { p_id: body.id, p_revision: body.revision as number, p_actor: auth.user.id });
  if (result.error) { const failure = contractRevisionFailure(result.error); return NextResponse.json({ error: failure.message }, { status: failure.status, headers }); }
  return NextResponse.json({ documentRevision: publicDocumentRevision(result.data as unknown as RevisionRow) }, { headers });
 }
 const result = body.action === 'approve'
  ? await admin.rpc('approve_contract_document_revision', { p_id: body.id, p_revision: body.revision as number, p_actor: auth.user.id })
  : await admin.rpc('sign_contract_document_revision', { p_id: body.id, p_revision: body.revision as number, p_evidence: evidence!, p_actor: auth.user.id });
 if (result.error) { const failure = contractRevisionFailure(result.error); return NextResponse.json({ error: failure.message }, { status: failure.status, headers }); }
 return NextResponse.json({ documentRevision: publicDocumentRevision(result.data as unknown as RevisionRow) }, { headers });
}
