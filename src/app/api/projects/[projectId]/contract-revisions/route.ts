import { NextResponse } from 'next/server';
import { contractRevisionFailure, contractRevisionReadAccess, contractRevisionWriteAccess, loadContractDocumentRevisions, normalizedRevisionEvidence, publicDocumentRevision } from '@/lib/contracts/documentRevisionsServer';
import { overviewHeaders, overviewUuid } from '@/lib/workflow/projectOverview';
import type { Database } from '@/lib/supabase/database.types';
import type { Json } from '@/lib/supabase/database.types';
import type { ContractSnapshot } from '@/lib/workflow/types';
import { buildSkylightRemovalContract } from '@/lib/contracts/skylightRemoval';
import { buildScopeAdditionContract } from '@/lib/contracts/scopeAddition';
import { priceQuotation, type CatalogItem, type OpeningChoice, type AdditionalChoice } from '@/lib/workflow/pricing';
import { quotationOpenings } from '@/lib/workflow/quotationOpenings';
import { projectQuotationCatalog } from '@/lib/workflow/projectPricing';
import { buildSkylightQuotationAddition, type SkylightAttachmentCalculation, type SkylightQuotationVersion } from '@/lib/contracts/skylightQuotationAddition';
import { requestMatchesOrigin, isSkylightRevision } from '@/lib/skylight-workflow/validation';
import type { QuoteSnapshot } from '@/lib/workflow/pricing';
import { formatContractRevisionCandidate } from '@/lib/contracts/numbering';
import { matchingSkylightReferenceCalculations, skylightQuotationReference } from '@/lib/skylight-workflow/reference';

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
 if (!body || !['create', 'approve', 'sign', 'remove-skylights', 'discard-skylight-revision', 'add-scope', 'discard-scope-addition', 'add-skylight-quotation'].includes(String(body.action))) return NextResponse.json({ error: 'Choose a supported contract revision action.' }, { status: 400, headers: overviewHeaders });
 if (body.action === 'add-skylight-quotation' && !requestMatchesOrigin(request)) return NextResponse.json({ error: 'Open the contract from Alumex before adding the skylight quotation.' }, { status: 403, headers: overviewHeaders });
 const access = await contractRevisionWriteAccess(projectId, body.action === 'create');
 if (access.response) return access.response;
 const { admin, auth } = access;
 const headers = { ...overviewHeaders, 'X-Alumex-Actor': auth.user.id };
 if (body.action === 'add-skylight-quotation') {
  if (!Number.isInteger(body.sourceRevision) || Number(body.sourceRevision) < 1
   || !(body.sourceDocumentId === null || typeof body.sourceDocumentId === 'string' && overviewUuid.test(body.sourceDocumentId))
   || body.clientSignedQuotationConfirmed !== true || typeof body.signerName !== 'string'
   || body.signerName.trim().length < 2 || body.signerName.trim().length > 150
   || !Array.isArray(body.calculationVersions) || body.calculationVersions.length < 1 || body.calculationVersions.length > 100
   || body.calculationVersions.some(value => !value || typeof value !== 'object' || Array.isArray(value)
    || typeof value.id !== 'string' || !overviewUuid.test(value.id) || !isSkylightRevision(value.revision)
    || !Number.isSafeInteger(value.requestCycle) || value.requestCycle < 1)
   || new Set(body.calculationVersions.map(value => value.id)).size !== body.calculationVersions.length) {
   return NextResponse.json({ error: 'Enter the client signer and confirm the complete skylight quotation was signed.' }, { status: 400, headers });
  }
  const [workflow, revisions, project, calculations] = await Promise.all([
   admin.from('sales_workflows').select('revision,quotation,contract,signed_at').eq('project_id', projectId).maybeSingle(),
   admin.from('contract_document_revisions').select('id,document_revision,status,superseded_at,contract').eq('project_id', projectId).order('document_revision', { ascending: false }),
   admin.from('projects').select('id,project_number,reference_scheme,sales_status').eq('id', projectId).single(),
   admin.from('skylight_calculations').select('id,project_id,opening_id,status,revision,request_cycle,reference_copy,opening_snapshot,selling_price_iqd,completed_at').eq('project_id', projectId).in('status', ['pending', 'draft', 'completed']),
  ]);
  if (workflow.error || revisions.error || project.error || calculations.error) return NextResponse.json({ error: 'Unable to load the signed contract and skylight quotation.' }, { status: 500, headers });
  if (!workflow.data?.signed_at || !workflow.data.contract || ['cancelled', 'lost', 'closed'].includes(project.data.sales_status)) return NextResponse.json({ error: 'Add the skylight quotation to an active signed contract.' }, { status: 409, headers });
  if (workflow.data.revision !== body.sourceRevision) return NextResponse.json({ error: 'The source contract changed. Reload and try again.' }, { status: 409, headers });
  const rows = revisions.data ?? [];
  if (rows.some(row => !row.superseded_at && row.status !== 'signed')) return NextResponse.json({ error: 'Complete the existing contract revision before creating another.' }, { status: 409, headers });
  const previous = rows.find(row => !row.superseded_at && row.status === 'signed');
  if ((previous?.id ?? null) !== body.sourceDocumentId) return NextResponse.json({ error: 'A newer signed contract revision exists. Reload and review it first.' }, { status: 409, headers });
  const original = workflow.data.contract as unknown as ContractSnapshot;
  const source = (previous?.contract ?? workflow.data.contract) as unknown as ContractSnapshot;
  try {
   const candidate = buildSkylightQuotationAddition({ source, currentQuotation: workflow.data.quotation as unknown as QuoteSnapshot,
    calculations: calculations.data as unknown as SkylightAttachmentCalculation[], expectedVersions: body.calculationVersions as SkylightQuotationVersion[],
    projectId, signerName: body.signerName, confirmed: true,
    reference: skylightQuotationReference(project.data, matchingSkylightReferenceCalculations(workflow.data.quotation, calculations.data), (workflow.data.quotation as unknown as QuoteSnapshot).referenceCopy ?? 1).reference,
    actorId: auth.user.id, createdAt: new Date().toISOString(), number: formatContractRevisionCandidate(original, (rows[0]?.document_revision ?? 0) + 1, source) });
   const result = await admin.rpc('create_contract_scope_addition', { p_project: projectId, p_source_revision: body.sourceRevision as number,
    p_source_document: body.sourceDocumentId as string | null, p_contract: candidate as unknown as Json, p_actor: auth.user.id });
   if (result.error) { const failure = contractRevisionFailure(result.error); return NextResponse.json({ error: failure.message }, { status: failure.status, headers }); }
   return NextResponse.json({ documentRevision: publicDocumentRevision(result.data as unknown as RevisionRow) }, { headers });
  } catch (cause) {
   const message = cause instanceof Error ? cause.message : 'Unable to add the skylight quotation to the contract.';
   return NextResponse.json({ error: message }, { status: /changed|already included|already priced|Reload/.test(message) ? 409 : 400, headers });
  }
 }
 if (body.action === 'add-scope') {
  if (!Number.isInteger(body.sourceRevision) || Number(body.sourceRevision) < 1
   || !(body.sourceDocumentId === null || typeof body.sourceDocumentId === 'string' && overviewUuid.test(body.sourceDocumentId))
   || !Array.isArray(body.choices) || !Array.isArray(body.additionalItems) || !Array.isArray(body.newOpenings)
   || !Array.isArray(body.measuredOpeningIds) || body.measuredOpeningIds.some(id => typeof id !== 'string' || !overviewUuid.test(id))
   || new Set(body.measuredOpeningIds).size !== body.measuredOpeningIds.length) return NextResponse.json({ error: 'Reload the source contract and select valid additions.' }, { status: 400, headers });
  const [workflow, revisions, project, openings, catalog] = await Promise.all([
   admin.from('sales_workflows').select('revision,contract,signed_at').eq('project_id', projectId).maybeSingle(),
   admin.from('contract_document_revisions').select('id,document_revision,status,superseded_at,contract').eq('project_id', projectId).order('document_revision', { ascending: false }),
   admin.from('projects').select('id,project_number,building_type,sales_status').eq('id', projectId).single(),
   admin.from('openings').select('id,floor,room,width,height,quantity,work_area,facade_number,has_arch,has_roller_shutter,opening_type,opening_direction').eq('project_id', projectId),
   admin.from('product_price_settings').select('id,name:product_name,category,unit,unit_price,is_active').eq('is_active', true),
  ]);
  if (workflow.error || revisions.error || project.error || openings.error || catalog.error) return NextResponse.json({ error: 'Unable to load the signed source contract.' }, { status: 500, headers });
  if (!workflow.data?.signed_at || !workflow.data.contract || ['cancelled', 'lost', 'closed'].includes(project.data.sales_status)) return NextResponse.json({ error: 'Add scope to an active signed project.' }, { status: 409, headers });
  if (workflow.data.revision !== body.sourceRevision) return NextResponse.json({ error: 'The source contract changed. Reload and try again.' }, { status: 409, headers });
  const rows = revisions.data ?? [];
  if (rows.some(row => !row.superseded_at && row.status !== 'signed')) return NextResponse.json({ error: 'Complete the existing contract revision before creating another.' }, { status: 409, headers });
  const previous = rows.find(row => !row.superseded_at && row.status === 'signed');
  if ((previous?.id ?? null) !== body.sourceDocumentId) return NextResponse.json({ error: 'A newer signed contract revision exists. Reload and review it first.' }, { status: 409, headers });
  const source = (previous?.contract ?? workflow.data.contract) as unknown as ContractSnapshot;
  try {
   const alreadyQuoted = new Set(source.quotation.lines.map(line => line.opening.id));
   const selected = openings.data.filter(opening => (body.measuredOpeningIds as string[]).includes(opening.id));
   if (selected.length !== body.measuredOpeningIds.length || selected.some(opening => alreadyQuoted.has(opening.id) || opening.opening_type === 'Facade')) throw new Error('Choose measured openings that are absent from the signed contract.');
   const all = quotationOpenings(openings.data, body.newOpenings);
   const added = [...selected, ...all.slice(openings.data.length)];
   if (added.some(opening => opening.opening_type === 'Skylight')) throw new Error('Price skylights through the client-signed standalone skylight quotation.');
   if (added.some(opening => opening.opening_type === 'Facade') && project.data.building_type !== 'commercial_building') throw new Error('Facade and Internal works are only available for commercial buildings.');
   const additions = priceQuotation(added, body.choices as OpeningChoice[], projectQuotationCatalog(project.data, catalog.data as CatalogItem[]), auth.user.id, body.additionalItems as AdditionalChoice[], 0, source.quotation.pricingPolicy);
   const original = workflow.data.contract as unknown as ContractSnapshot;
   const candidate = buildScopeAdditionContract(source, additions, auth.user.id, new Date().toISOString(), formatContractRevisionCandidate(original, (rows[0]?.document_revision ?? 0) + 1, source));
   const result = await admin.rpc('create_contract_scope_addition', { p_project: projectId, p_source_revision: body.sourceRevision as number, p_source_document: body.sourceDocumentId as string | null, p_contract: candidate as unknown as Json, p_actor: auth.user.id });
   if (result.error) { const failure = contractRevisionFailure(result.error); return NextResponse.json({ error: failure.message }, { status: failure.status, headers }); }
   return NextResponse.json({ documentRevision: publicDocumentRevision(result.data as unknown as RevisionRow) }, { headers });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : 'Check the added scope.' }, { status: 400, headers }); }
 }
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
   candidate = buildSkylightRemovalContract(source, body.removedOpeningIds as string[], auth.user.id, new Date().toISOString(), formatContractRevisionCandidate(original, (rows[0]?.document_revision ?? 0) + 1, source));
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
  try { evidence = normalizedRevisionEvidence(body.evidence, auth.role); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : 'Check the signing details.' }, { status: 400, headers }); }
 }
 const revision = await admin.from('contract_document_revisions').select('id,superseded_at,revision_reason,status').eq('id', body.id).eq('project_id', projectId).maybeSingle();
 if (revision.error) { const failure = contractRevisionFailure(revision.error); return NextResponse.json({ error: failure.message }, { status: failure.status, headers }); }
 if (!revision.data) return NextResponse.json({ error: 'Contract document revision not found.' }, { status: 404, headers });
 if (revision.data.superseded_at) return NextResponse.json({ error: 'This revision was replaced. Select the latest contract revision.' }, { status: 409, headers });
 if (body.action === 'discard-skylight-revision' || body.action === 'discard-scope-addition') {
  const scopeAddition = body.action === 'discard-scope-addition';
  if (revision.data.revision_reason !== (scopeAddition ? 'scope_addition' : 'skylight_removal') || revision.data.status === 'signed') return NextResponse.json({ error: 'Only an unsigned scope revision can be discarded.' }, { status: 409, headers });
  const result = await admin.rpc(scopeAddition ? 'discard_contract_scope_addition' : 'discard_skylight_removal_revision', { p_id: body.id, p_revision: body.revision as number, p_actor: auth.user.id });
  if (result.error) { const failure = contractRevisionFailure(result.error); return NextResponse.json({ error: failure.message }, { status: failure.status, headers }); }
  return NextResponse.json({ documentRevision: publicDocumentRevision(result.data as unknown as RevisionRow) }, { headers });
 }
 const result = body.action === 'approve'
  ? await admin.rpc('approve_contract_document_revision', { p_id: body.id, p_revision: body.revision as number, p_actor: auth.user.id })
  : await admin.rpc('sign_contract_document_revision', { p_id: body.id, p_revision: body.revision as number, p_evidence: evidence!, p_actor: auth.user.id });
 if (result.error) { const failure = contractRevisionFailure(result.error); return NextResponse.json({ error: failure.message }, { status: failure.status, headers }); }
 return NextResponse.json({ documentRevision: publicDocumentRevision(result.data as unknown as RevisionRow) }, { headers });
}
