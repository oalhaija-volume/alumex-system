"use client";
import { useState } from 'react';
import Link from 'next/link';
import { useI18n } from '@/components/i18n/I18nProvider';
import { SavedContractDocument } from '@/components/contracts/SavedContractDocument';
import { ContractPrintRestriction } from '@/components/contracts/ContractPrintRestriction';
import { ContractRevisionActions } from '@/components/contracts/ContractRevisionActions';
import type { ContractDocumentRevision } from '@/lib/contracts/documentRevisions';
import { canPrepareQuotation } from '@/lib/auth/permissions';
import { canPrintSalesContract } from '@/lib/contracts/paperWorkflow';
import type { ProjectOverviewData } from '@/lib/workflow/projectOverview';
import { DocumentFooter, DocumentHeader, DocumentPaper, DocumentParties, OpeningSchedule } from './CommercialDocument';
import { card, Notice, secondary } from './ui';
import { QuotationCatalogSpecifications } from '@/components/quotations/QuotationCatalogSpecifications';
import { FinanceContractPrintButton } from './FinanceContractPrint';
import { contractReferenceCopy, documentReferenceCopy, projectDocumentReference } from '@/lib/projects/sharedReference';

export function ProjectDocuments({ data, kind, onRevisionUpdated }: { data: ProjectOverviewData; kind: 'quotation' | 'contract'; onRevisionUpdated: (revision: ContractDocumentRevision) => void }) {
 const { term, formatNumber, formatDateTime } = useI18n();
 const [selectedVersion, setVersion] = useState<string | null>(null);
 const visibleRevisions = (data.documentRevisions??[]).filter(row=>kind==='contract'||['skylight_removal','scope_addition'].includes(row.revision_reason??''));
 const latestRevision = visibleRevisions.find(row=>!row.superseded_at);
 const version = selectedVersion ?? (latestRevision ? `document-${latestRevision.id}` : 'current');
 const [printing, setPrinting] = useState(false);
 const [error, setError] = useState('');
 const revision = version === 'current' ? null : data.history.find(row => String(row.version) === version);
 const documentRevision = version.startsWith('document-') ? data.documentRevisions?.find(row => `document-${row.id}` === version) : null;
 const quote = documentRevision?.contract.quotation ?? (version === 'current' ? data.flow?.quotation : revision?.quotation);
 const contract = documentRevision?.contract ?? (version === 'current' ? data.flow?.contract : revision?.contract);
 const referenceProject={project_number:documentRevision?.contract.project.number??data.project.project_number,
  reference_scheme:documentRevision?.contract.project.reference_scheme??data.project.reference_scheme};
 const quotationReference = projectDocumentReference(referenceProject,
  documentRevision?.contract.referenceCopy??quote?.referenceCopy??1,
  `QT-${referenceProject.project_number}-${documentRevision?'R':''}${quote?.version ?? 1}${documentRevision?`-A${documentRevision.document_revision}`:''}`);
 const present = kind === 'quotation' ? quote : contract;
 const history = data.history.filter(row => kind === 'quotation' || row.contract);
 const allowPrinting = canPrintSalesContract(data.actor.role);
 async function printDocument() {
  if (kind !== 'quotation') return;
  setPrinting(true); setError('');
  try { await document.fonts.ready; await Promise.all(Array.from(document.querySelectorAll<HTMLImageElement>('.commercial-document img')).map(image => image.decode())); window.print(); }
  catch { setError('Unable to prepare this document for printing.'); }
  finally { setPrinting(false); }
 }
 return <div className={kind === 'contract' ? 'space-y-5 print:hidden' : 'space-y-5'} data-project-document={kind}>
  {kind === 'contract' && !allowPrinting && <ContractPrintRestriction/>}
  <div className="flex flex-wrap items-end justify-between gap-4 print:hidden">
   <label className="block text-sm font-medium">{term(kind === 'quotation' ? 'Quotation version' : 'Contract version')}
    <select aria-label={term(kind === 'quotation' ? 'Quotation version' : 'Contract version')} value={version} onChange={event => { setVersion(event.target.value); setError(''); }} className="mt-2 block min-h-11 max-w-full rounded-md border border-slate-300 bg-white px-3 py-2">
     <option value="current">{kind === 'contract' && data.documentRevisions?.length ? term('Original contract') : term('Revision {number} · Current', { number: formatNumber(kind === 'contract' && data.flow?.contract ? contractReferenceCopy(data.flow.contract,data.flow.contract.quotation.version??1) : documentReferenceCopy(data.project,data.flow?.quotation?data.flow.quotation.referenceCopy:1,data.flow?.quotation.version??1)) })}</option>
     {visibleRevisions.map(row => <option key={row.id} value={`document-${row.id}`}>{term(kind==='quotation'?'Quotation amendment {number}':'Contract revision {number}', { number: formatNumber(contractReferenceCopy(row.contract,row.document_revision)) })} · {term(row.superseded_at ? 'Superseded revision' : row.status === 'signed' ? 'Signed' : row.status === 'approved' ? 'Approved · Awaiting signature' : 'Awaiting approval')}</option>)}
     {history.map(row => <option key={row.version} value={row.version}>{term('Revision {number} · Superseded', { number: formatNumber(kind==='contract'&&row.contract?contractReferenceCopy(row.contract,row.version):documentReferenceCopy(data.project,row.quotation.referenceCopy,row.version)) })}</option>)}
    </select>
   </label>
   <div className="flex flex-wrap gap-3">
    {present && kind === 'quotation' && <button type="button" disabled={printing} onClick={() => void printDocument()} className={secondary}>{term(printing ? 'Preparing print…' : 'Print quotation')}</button>}
    {kind === 'contract' && contract && allowPrinting && <FinanceContractPrintButton contract={contract} signedAt={documentRevision ? documentRevision.signed_at : version === 'current' ? data.flow?.signed_at ?? null : null} evidence={documentRevision ? documentRevision.evidence : version === 'current' ? data.flow?.evidence ?? null : null} documentRevision={documentRevision} payment={documentRevision&&['skylight_removal','scope_addition'].includes(documentRevision.revision_reason??'')?undefined:data.contractPayment}/>}
   </div>
  </div>
  <Notice error={error}/>
  {kind === 'contract' && documentRevision && <ContractRevisionActions key={`${documentRevision.id}-${documentRevision.revision}`} documentRevision={documentRevision} canManage={canPrepareQuotation(data.actor.role)} onUpdated={onRevisionUpdated}/>}
  {kind === 'quotation' && documentRevision && <Link href={`/projects/${data.project.id}?section=contract`} className={`${secondary} inline-flex items-center print:hidden`}>{term('Review and sign revised contract')}</Link>}
  {kind === 'contract' && version === 'current' && data.flow?.signed_at && <p className="text-sm text-green-800 print:hidden">{term('Signed on')}: {formatDateTime(data.flow.signed_at)} · {data.flow.evidence?.signer}</p>}
  {!present ? <div className={card}><p className="text-sm text-slate-500">{term(kind === 'quotation' ? 'No quotation has been saved for this project yet.' : 'No contract has been generated for this project yet.')}</p></div> : kind === 'quotation' && quote ? <DocumentPaper>
   <DocumentHeader kind="Quotation" number={quotationReference} createdAt={quote.createdAt}/>
   {documentRevision&&<p className="my-4 rounded-md border border-slate-300 p-3 text-sm font-semibold">{term(documentRevision.superseded_at?'Superseded revision':documentRevision.status==='signed'?'Signed quotation amendment':documentRevision.status==='approved'?'Approved quotation amendment · Awaiting signature':'Draft quotation amendment · Awaiting approval')}</p>}
   <DocumentParties client={documentRevision?.contract.client??{ name: data.client?.name ?? data.project.client_name ?? '—', mobile: data.client?.mobile ?? null }} project={documentRevision?{...documentRevision.contract.project,branch:documentRevision.contract.branch??documentRevision.contract.project.branch}:{ name: data.project.project_name, number: data.project.project_number, address: data.project.address, branch: data.project.branch, governorate: data.project.governorate }}/>
   <OpeningSchedule quote={quote} areaBasis="billable"/><DocumentFooter reference={quotationReference}/>
   <QuotationCatalogSpecifications quote={quote} reference={quotationReference}/>
  </DocumentPaper> : contract ? <SavedContractDocument contract={contract} signedAt={documentRevision ? documentRevision.signed_at : version === 'current' ? data.flow?.signed_at : null} evidence={documentRevision ? documentRevision.evidence : version === 'current' ? data.flow?.evidence : null} documentRevision={documentRevision} payment={documentRevision&&['skylight_removal','scope_addition'].includes(documentRevision.revision_reason??'')?undefined:data.contractPayment}/> : null}
 </div>;
}

