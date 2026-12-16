"use client";
import { useI18n } from '@/components/i18n/I18nProvider';
import { ProjectRecord } from './ProjectRecord';
/* eslint-disable @next/next/no-img-element -- Signatures are private inline PNG data, not remotely optimized images. */
import { lazy, Suspense, useState } from 'react';
import Link from 'next/link';
import { SignaturePad } from '@/components/contracts/SignaturePad';
import { Agreement2027Document } from '@/components/contracts/Agreement2027Document';
import { SavedContractDocument } from '@/components/contracts/SavedContractDocument';
import { ContractRevisionActions } from '@/components/contracts/ContractRevisionActions';
import type { ContractDocumentRevision } from '@/lib/contracts/documentRevisions';
import { contractReferenceCopy } from '@/lib/projects/sharedReference';
import type { Agreement2027Fields } from '@/lib/contracts/agreement2027Types';
import type { ContractSnapshot, SalesFlow } from '@/lib/workflow/types';
import type { ContractPaymentStatus } from '@/lib/contracts/paymentReceipt';
import { ContractPaymentSummary } from '@/components/contracts/ContractPaymentSummary';
import { ContractPrintRestriction } from '@/components/contracts/ContractPrintRestriction';
import { FinanceContractPrintButton as ContractPrintButton } from './FinanceContractPrint';
import { SkylightContractAttachment } from './SkylightContractAttachment';
import { hasPendingSkylightPrices } from '@/lib/workflow/pricing';
import { DocumentHeader,DocumentParties,OpeningSchedule,ContractTerms,DocumentFooter,DocumentPaper } from './CommercialDocument';
import { api,button,card,field,Notice,secondary,useResource,Workspace } from './ui';

type ContractProject = {additional_openings_state?:string|null;sales_status?:string|null};
type ContractData = {flow:SalesFlow|null;project:ContractProject;contractPayment?:ContractPaymentStatus};
const Agreement2027FieldsForm = lazy(() => import('@/components/contracts/Agreement2027FieldsForm').then(module => ({ default: module.Agreement2027FieldsForm })));

export function ContractWorkspace({projectId,canReviewRevisions=false,allowPaperSigning=false,allowPrinting=allowPaperSigning}:{projectId:string;canReviewRevisions?:boolean;allowPaperSigning?:boolean;allowPrinting?:boolean}) {
 const {term,formatNumber}=useI18n();
 const endpoint=`/api/sales-flow/${projectId}`;
 const {data,error,setError,setData,loading}=useResource<ContractData>(endpoint);
 const revised=useResource<{documentRevisions:ContractDocumentRevision[]}>(`/api/projects/${projectId}/contract-revisions`);
 const [selectedVersion,setSelectedVersion]=useState<string|null>(null);
 const [notice,setNotice]=useState('');
 const flow=data?.flow,contract=flow?.contract;
 const revisions=revised.data?.documentRevisions??[];
 const correction=revisions.find(row=>row.revision_reason==='client_name_correction'&&!row.superseded_at);
 const latestRevision=revisions.find(row=>!row.superseded_at);
 const version=selectedVersion??latestRevision?.id??'original';
 const documentRevision=revisions.find(row=>row.id===version);
 function replaceRevision(updated:ContractDocumentRevision){revised.setData(current=>current?{...current,documentRevisions:current.documentRevisions.map(row=>row.id===updated.id?updated:row)}:current);}
 function addRevision(updated:ContractDocumentRevision){revised.setData(current=>({documentRevisions:[updated,...(current?.documentRevisions??[]).filter(row=>row.id!==updated.id)]}));setSelectedVersion(updated.id);}
 function replaceFlow(updated:SalesFlow){setData(current=>current?{...current,flow:updated}:current);}
 return <Workspace title={term('Client contract')} description={term(allowPaperSigning?'Review the complete contract, print a copy for the client, and record the paper signature.':allowPrinting?'Review the contract and print a copy for the client to sign.':'Review the complete contract and capture the client signature on the iPad.')}>
  {allowPaperSigning?<p role="status" className="mb-5 rounded-md border border-blue-200 bg-blue-50 p-4 text-sm leading-6 text-blue-900 print:hidden">{term('Temporary paper signing is available for Indoor Sales. Print the contract, obtain the client signature, and record the signed hard copy. Finance must confirm a payment or record an authorized exception before Operations.')}</p>:!allowPrinting&&<ContractPrintRestriction/>}<ProjectRecord projectId={projectId}/><Notice error={error||revised.error}/>
  {!!revisions.length&&<label className="mb-5 block text-sm font-medium print:hidden">{term('Contract version')}<select aria-label={term('Contract version')} value={version} onChange={event=>setSelectedVersion(event.target.value)} className={`${field} mt-2 max-w-xl`}><option value="original">{term('Original contract')}</option>{revisions.map(row=><option key={row.id} value={row.id}>{term('Contract revision {number}',{number:formatNumber(contractReferenceCopy(row.contract,row.document_revision))})} · {term(row.superseded_at?'Superseded revision':row.status==='signed'?'Signed':row.status==='approved'?'Approved · Awaiting signature':'Awaiting approval')}</option>)}</select></label>}
  {correction&&version==='original'&&<div className="mb-5 rounded-md bg-blue-50 p-4 text-sm text-blue-900 print:hidden"><p>{term('Client and project name corrections are shown in the latest contract revision.')}</p><button type="button" className={`${secondary} mt-3`} onClick={()=>setSelectedVersion(correction.id)}>{term('Open latest contract revision')}</button></div>}
  {canReviewRevisions&&contract&&<Link href={`/projects/${projectId}?section=contract`} className={`${secondary} mb-5 inline-flex items-center print:hidden`}>{term('Review contract revisions')}</Link>}
  {notice&&<p role="status" className="mb-5 rounded-md bg-green-50 p-4 text-sm text-green-800 print:hidden">{term(notice)}</p>}
  {flow?.signed_at&&<SkylightContractAttachment projectId={projectId} flow={flow} revisions={revisions} closed={['cancelled','lost','closed'].includes(data?.project.sales_status??'')} onCreated={addRevision}/>}
  {loading||revised.loading?<p>{term('Loading contract…')}</p>:documentRevision?<div className="space-y-5"><ContractRevisionActions key={`${documentRevision.id}-${documentRevision.revision}`} documentRevision={documentRevision} canManage allowPaperSigning={allowPaperSigning} onUpdated={replaceRevision}/>{allowPrinting&&<ContractPrintButton contract={documentRevision.contract} documentRevision={documentRevision} signedAt={documentRevision.signed_at} evidence={documentRevision.evidence} payment={['skylight_removal','scope_addition'].includes(documentRevision.revision_reason??'')?undefined:data?.contractPayment}/>}<SavedContractDocument contract={documentRevision.contract} documentRevision={documentRevision} signedAt={documentRevision.signed_at} evidence={documentRevision.evidence} payment={['skylight_removal','scope_addition'].includes(documentRevision.revision_reason??'')?undefined:data?.contractPayment}/></div>:!data||!flow||!contract?<div className={card}>
   <p>{term('Generate the contract from a client-approved quotation first.')}</p>
   <Link href={`/quotation/${projectId}`} className="mt-4 inline-block text-blue-600">{term('Open quotation →')}</Link>
  </div>:<ContractContent key={`${projectId}:${flow.revision}:${correction?.id??''}`} projectId={projectId} project={data.project} flow={flow} contract={contract} payment={data.contractPayment} readOnly={!!correction} allowPaperSigning={allowPaperSigning} allowPrinting={allowPrinting} onFlow={replaceFlow} setError={setError} setNotice={setNotice}/>}
 </Workspace>;
}

// A new workflow revision remounts the editor so a previous signature, file or
// consent can never be reused after the contract's terms have changed.
function ContractContent({projectId,project,flow,contract,payment,readOnly=false,allowPaperSigning=false,allowPrinting=false,onFlow,setError,setNotice}:{
 projectId:string;project:ContractProject;flow:SalesFlow;contract:ContractSnapshot;
 payment?:ContractPaymentStatus;
 readOnly?:boolean;allowPaperSigning?:boolean;allowPrinting?:boolean;
 onFlow:(updated:SalesFlow)=>void;setError:(message:string)=>void;setNotice:(message:string)=>void;
}) {
 const {term,formatDateTime,locale}=useI18n();
 const text=(en:string,ar:string)=>locale==='ar'?ar:en;
 const endpoint=`/api/sales-flow/${projectId}`;
 const [signature,setSignature]=useState('');
 const [signer,setSigner]=useState('');
 const [consent,setConsent]=useState(false);
 const [selectedMethod,setMethod]=useState<'digital'|'hard_copy'>(allowPaperSigning?'hard_copy':'digital');
 const method=allowPaperSigning?selectedMethod:'digital';
 const [busy,setBusy]=useState(false);
 const [editingType,setEditingType]=useState(false);
 const [template,setTemplate]=useState<'residential'|'commercial'|'hybered'|''>(contract.template==='residential'||contract.template==='commercial'||contract.template==='hybered'?contract.template:'');
 const [editingDetails,setEditingDetails]=useState(false);
 const [agreementFields,setAgreementFields]=useState<Agreement2027Fields|null>(()=>contract.agreement2027?.fields??null);
 const agreement=contract.agreement2027?.version==='agreement-2027'?contract.agreement2027:undefined;
 const sourceDocument=!!agreement&&(contract.template==='hybered'||agreement.documentLayout==='source-pdf-2027'&&(contract.template==='residential'||contract.template==='commercial'));
 const pendingSkylightPrices=hasPendingSkylightPrices(contract.quotation);
 const canEditContract=!readOnly&&flow.stage==='contract'&&!flow.signed_at&&!flow.evidence&&!flow.accepted_at&&!flow.accepted_by&&project.sales_status==='contract_generated'&&!project.additional_openings_state;
 const canChangeType=canEditContract&&contract.template!=='unified';
 function changeMethod(next:'digital'|'hard_copy'){if(next==='hard_copy'&&!allowPaperSigning)return;setMethod(next);setConsent(false);setSignature('');setError('');}
 async function changeContractType(){
  if(busy||editingDetails||!canChangeType||!['residential','commercial','hybered'].includes(template)||template===contract.template)return;
  setBusy(true);setError('');setNotice('');
  try{
   const result=await api<{flow:SalesFlow}>(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'change-contract-template',revision:flow.revision,template,confirmed:true})});
   onFlow(result.flow);setNotice('Contract type changed. Review the new terms before signing.');
  }catch(cause){setError((cause as Error).message);}
  finally{setBusy(false);}
 }
 async function saveContractDetails(){
  if(busy||!canEditContract||!agreementFields||!agreement)return;
  setBusy(true);setError('');setNotice('');
  try{
   const result=await api<{flow:SalesFlow}>(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'save-contract-details',revision:flow.revision,details:agreementFields,confirmed:true})});
   onFlow(result.flow);setNotice(text('Contract details saved. Review the completed contract before signing.','تم حفظ بيانات العقد. راجع العقد المكتمل قبل التوقيع.'));
  }catch(cause){setError((cause as Error).message);}
  finally{setBusy(false);}
 }
 async function sign(){
  if(busy||editingDetails)return;
  setBusy(true);setError('');setNotice('');
  try{
   const init:RequestInit={method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'sign',revision:flow.revision,method,signer,...(method==='digital'?{signature}:{}),consent})};
   const result=await api<{flow:SalesFlow}>(endpoint,init);onFlow(result.flow);
  }catch(cause){setError((cause as Error).message);}
  finally{setBusy(false);}
 }
 return <>
  <div className="mb-4 flex flex-wrap justify-end gap-3 print:hidden">
   {!flow.signed_at&&<Link href={`/quotation/${projectId}`} className={secondary}>{term('Revise quotation')}</Link>}
   {canEditContract&&agreement&&<button type="button" disabled={busy} className={secondary} onClick={()=>{setEditingDetails(true);setError('');setNotice('');}}>{text('Complete contract details','استكمال بيانات العقد')}</button>}
   {allowPrinting&&<ContractPrintButton contract={contract} signedAt={flow.signed_at} evidence={flow.evidence} payment={payment} disabled={busy||editingDetails}/>}
   {canChangeType&&<button type="button" disabled={busy||editingDetails} className={secondary} onClick={()=>{setEditingType(true);setError('');setNotice('');}}>{term('Change contract type')}</button>}
  </div>
  {canEditContract&&agreement&&<p className="mb-5 text-sm leading-6 text-slate-600 print:hidden">{text('Project details and approved quotation prices are filled automatically. Review the contract and complete any applicable contact, handover, sample and stage-date fields before signing.','تُعبّأ بيانات المشروع وأسعار عرض السعر المعتمد تلقائياً. راجع العقد واستكمل بيانات الاتصال والتحويل والعينات ومواعيد المراحل التي تنطبق على المشروع قبل التوقيع.')}</p>}
  {canEditContract&&agreementFields&&editingDetails&&<section data-agreement-fields-form aria-label={text('Contract details','بيانات العقد')} className={`${card} mb-6 space-y-5 print:hidden`}>
   <h2 className="text-lg font-semibold">{text('Complete contract details','استكمال بيانات العقد')}</h2>
   <fieldset disabled={busy} className="min-w-0"><Suspense fallback={<p role="status">{term('Loading contract…')}</p>}><Agreement2027FieldsForm value={agreementFields} onChange={setAgreementFields} disabled={busy}/></Suspense></fieldset>
   <div className="flex flex-wrap gap-3"><button type="button" disabled={busy} onClick={()=>void saveContractDetails()} className={button}>{busy?term('Saving…'):text('Save contract details','حفظ بيانات العقد')}</button><button type="button" disabled={busy} onClick={()=>{setEditingDetails(false);setAgreementFields(contract.agreement2027?.fields??null);setError('');}} className={secondary}>{term('Cancel changes')}</button></div>
  </section>}
  {editingDetails&&<p role="status" className="mb-5 text-sm font-medium text-amber-800 print:text-black">{text('Save the contract details or cancel changes before printing or signing.','احفظ بيانات العقد أو ألغِ التغييرات قبل الطباعة أو التوقيع.')}</p>}
  {canChangeType&&editingType&&<section aria-label={term('Change contract type')} className={`${card} mb-5 print:hidden`}>
   <h2 className="text-lg font-semibold">{term('Change contract type')}</h2>
   <p id="contract-type-help" className="mt-2 text-sm leading-6 text-slate-600">{term('Changing the contract type replaces its terms and payment schedule. Quotation prices remain unchanged. Review the new terms before signing.')}</p>
   <label className="mt-4 block text-sm font-medium">{term('Contract type')}
    <select disabled={busy} aria-label={term('Contract type')} aria-describedby="contract-type-help" value={template} onChange={event=>setTemplate(event.target.value as 'residential'|'commercial'|'hybered')} className={field}>
     {!contract.template&&<option value="">{term('Contract template')}</option>}
     <option value="residential">{term('Residential — uploaded Arabic terms')}</option>
     <option value="commercial">{term('Commercial — uploaded Arabic terms')}</option>
     {agreement&&<option value="hybered">{term('Hybered contract')}</option>}
    </select>
   </label>
   <div className="mt-5 flex flex-wrap gap-3">
    <button type="button" disabled={busy||!template||template===contract.template} onClick={()=>void changeContractType()} className={button}>{busy?term('Saving…'):term('Save contract type')}</button>
    <button type="button" disabled={busy} onClick={()=>{setEditingType(false);setTemplate(contract.template==='residential'||contract.template==='commercial'||contract.template==='hybered'?contract.template:'');setError('');}} className={secondary}>{term('Cancel changes')}</button>
   </div>
  </section>}
  <div className={editingDetails?'print:hidden':undefined}><DocumentPaper>
   {pendingSkylightPrices&&<p role="status" data-contract-pending-prices className="mb-5 rounded-md border border-blue-200 bg-blue-50 p-4 text-sm font-semibold text-blue-950 print:hidden">{term('The main contract can be signed with the skylight marked TBD. Add the client-signed skylight quotation later through a contract revision.')}</p>}
   {(flow.stage==='quotation'||flow.stage==='approved')&&!flow.signed_at&&<p role="status" data-contract-draft className="mb-5 rounded-md border border-amber-300 bg-amber-50 p-4 text-sm font-semibold text-amber-950 print:border-black print:bg-white print:text-black">{term('Revised copy · Awaiting approval and new signature')}</p>}
   {!sourceDocument&&<DocumentHeader kind="Contract" number={contract.number} createdAt={contract.createdAt}/>}
   {agreement?<Agreement2027Document contract={contract} signedAt={flow.signed_at} evidence={flow.evidence} payment={payment}/>:<>
    <DocumentParties client={contract.client} project={{...contract.project,branch:contract.branch??contract.project.branch}}/>
    <p className="document-note">{contract.template==='commercial'?term('Commercial supply & installation contract / عقد بيع وتركيب ألمنيوم — مشروع تجاري'):contract.template==='residential'?term('Residential supply & installation contract / عقد بيع وتركيب ألمنيوم — مشروع سكني'):term('Supply & installation contract / عقد بيع وتركيب ألمنيوم')}</p>
    <ContractPaymentSummary contract={contract} payment={payment}/><ContractTerms terms={contract.terms}/><OpeningSchedule quote={contract.quotation} areaBasis="billable"/>
   </>}
   {!sourceDocument&&<section dir={agreement?'rtl':undefined} lang={agreement?'ar':undefined} className="mt-9 break-inside-avoid border-t border-slate-200 pt-6">
    <div className="document-company-signature"><h3>{agreement?'الفريق الثاني: شركة خبراء الومكس لصناعة وتجارة الألمنيوم المحدودة':term('For Alumex Experts / الطرف الأول')}</h3>{agreement&&<><p>المدير المفوض: المهندس فيض حيدر علي الدباج، أو من ينوب عنه من موظفي الشركة المخولين بتوقيع العقود.</p><p>اسم الموظف: {agreement.fields.companyRepresentativeName||'____________________'}</p><p>المسمى الوظيفي: {agreement.fields.companyRepresentativeTitle||'____________________'}</p><p>تاريخ التوقيع: <bdi dir="ltr">{agreement.fields.companyRepresentativeDate||'____________________'}</bdi></p>{agreement.fields.companyRepresentativeSignature&&<img src={agreement.fields.companyRepresentativeSignature} alt="توقيع ممثل الشركة" className="mt-3 max-h-32 max-w-full object-contain"/>}</>}<p>{agreement?'التوقيع المخوّل وختم الشركة':term('Authorized signature & company stamp')}</p><div/></div>
    <h3 className="font-semibold">{agreement?'توقيع العميل / الفريق الأول':term('Client signature / الطرف الثاني')}</h3>
    {flow.signed_at?<>
     {flow.evidence?.method==='hard_copy'&&<p className="mt-2 text-sm font-semibold text-green-800">{term('Client signed hard copy')}</p>}
     <p className="mt-2 text-sm">{flow.evidence?.signer} · {formatDateTime(flow.signed_at)}</p>
     {flow.evidence?.signature&&<div className="mt-3"><img alt={term('Client signature')} src={flow.evidence.signature} className="max-h-40 max-w-full"/></div>}
    </>:<div className="mt-8 h-16 border-b border-slate-400"><p className="text-sm text-slate-400">{agreement?'الاسم: ____________________ التاريخ: ____________________':term('Name: ____________________ Date: ____________________')}</p></div>}
   </section>}
   {!sourceDocument&&<DocumentFooter reference={contract.number}/>}
  </DocumentPaper></div>
  {flow.signed_at?<p role="status" className="mt-6 rounded-md bg-green-50 p-5 text-green-800 print:hidden">{term(flow.stage==='operations'?'The project is with Operations.':'Signed contract saved. Finance must confirm a payment or record an authorized exception before this project moves to Operations.')}</p>:project.additional_openings_state?<p role="status" className="mt-6 rounded-md bg-amber-50 p-4 text-amber-900 print:hidden">{term('Complete the additional measurements and save a quotation revision before continuing.')}</p>:canEditContract&&<section className={`${card} mt-6 print:hidden`}>
   <h2 className="mb-5 text-xl font-semibold">{term('Complete signing')}</h2>
   <fieldset disabled={busy||editingDetails} className="min-w-0">
    {allowPaperSigning&&<div className="mb-5 flex flex-wrap gap-3"><button type="button" aria-pressed={method==='hard_copy'} className={method==='hard_copy'?button:secondary} onClick={()=>changeMethod('hard_copy')}>{term('Client signed hard copy')}</button><button type="button" aria-pressed={method==='digital'} className={method==='digital'?button:secondary} onClick={()=>changeMethod('digital')}>{term('Sign digitally')}</button></div>}
    {method==='hard_copy'?<div className="space-y-4"><p className="text-sm leading-6 text-slate-600">{term('Print the contract for the client to sign, then record the signed hard copy below.')}</p><ContractPrintButton contract={contract} signedAt={flow.signed_at} evidence={flow.evidence} payment={payment} disabled={busy||editingDetails} label="Print for client signature"/><p className="text-sm leading-6 text-slate-600">{term('Record that the client signed a printed copy of this contract. No upload is required.')}</p><label className="block text-sm font-medium">{term('Client signer’s full name')}<input value={signer} maxLength={150} onChange={event=>setSigner(event.target.value)} className={field}/></label></div>:<div className={busy||editingDetails?'pointer-events-none':''}><SignaturePad signerName={signer} value={signature} onChange={setSignature} onSignerNameChange={setSigner} signerLabel={term('Client signer’s full name')} signerPlaceholder={term('Full name')} helpText={term('Use a finger or Apple Pencil to sign inside the box.')} ariaLabel={term('Client signature')} emptyMessage={term('Sign here')}/></div>}
    <label className="my-6 flex items-start gap-3 text-sm leading-6"><input type="checkbox" checked={consent} onChange={event=>setConsent(event.target.checked)} className="mt-1"/>{term(method==='hard_copy'?'I confirm the client has signed the complete printed contract shown above.':'I confirm that I have read and agree to the contract, including all openings, prices, and terms.')}</label>
    <button type="button" disabled={busy||!consent||!signer.trim()||method==='digital'&&!signature} onClick={()=>void sign()} className={button}>{busy?term('Saving signed contract…'):term(method==='hard_copy'?'Record hard-copy signature & send to Finance':'Save signed contract & send to Finance')}</button>
   </fieldset>
  </section>}
 </>;
}
