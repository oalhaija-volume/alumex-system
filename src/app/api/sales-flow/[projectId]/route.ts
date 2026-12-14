import { NextResponse } from 'next/server';
import { uploadedContractTerms } from '@/lib/contracts/uploadedTerms';
import { salesProject } from '@/lib/workflow/access';
import { applyQuotationDiscount, repriceQuotation, quotationPriceKey, QUOTATION_DISCOUNTS_ENABLED, type CatalogItem, type OpeningChoice, type AdditionalChoice, type QuoteSnapshot } from '@/lib/workflow/pricing';
import { normalizeExcludedOpeningIds, quotationOpenings } from '@/lib/workflow/quotationOpenings';
import { projectQuotationCatalog } from '@/lib/workflow/projectPricing';
import { normalizeCatalogSpecificationSelections } from '@/lib/quotations/catalogSpecificationSelection';
import { applyOpeningSizeChanges, normalizeOpeningSizeChanges, priceQuotationWithSizeChanges, type OpeningSizeChange, type OpeningSizeHistory } from '@/lib/workflow/openingSizeChanges';
import type { Json } from '@/lib/supabase/database.types';
import type { SalesFlow } from '@/lib/workflow/types';
import type { ContractPaymentStatus } from '@/lib/contracts/paymentReceipt';
import { canUseTemporaryPaperContract } from '@/lib/contracts/paperWorkflow';
import type { OfflineQuotationOperation } from '@/lib/offline/quotationSyncServer';
import { sharedReferenceOffice } from '@/lib/projects/sharedReference';
async function independentSalesQuotation(quotation: QuoteSnapshot) {
 const { separateSkylightSalesQuotation } = await import('@/lib/skylight-workflow/salesQuotation');
 return separateSkylightSalesQuotation(quotation);
}
type Context={params:Promise<{projectId:string}>};
const unavailable='The sales workflow database update is required. Ask the administrator to apply the prepared migration.';
export async function GET(request:Request,context:Context){
 const {projectId}=await context.params;const access=await salesProject(projectId,'commercial',true);if(access.response)return access.response;
 const {admin,project}=access;
 const [flow,openings,catalog,client,history]=await Promise.all([
  admin.from('sales_workflows').select('*').eq('project_id',projectId).maybeSingle(),
  admin.from('openings').select('id,floor,room,width,height,quantity,work_area,facade_number,has_arch,has_roller_shutter,opening_type,opening_direction').eq('project_id',projectId).order('created_at'),
  admin.from('product_price_settings').select('id,name:product_name,category,unit,unit_price,is_active').eq('is_active',true).order('product_name'),
  admin.from('clients').select('name:client_name,mobile,client_type').eq('id',project.client_id).single(),
  admin.from('quotation_revisions').select('version,quotation,contract,previous_stage,superseded_at').eq('project_id',projectId).order('version',{ascending:false})
 ]);
 if(flow.error||history.error)return NextResponse.json({error:unavailable},{status:503});
 if(openings.error||catalog.error||client.error)return NextResponse.json({error:'Unable to load quotation information.'},{status:500});
 const projectCatalog=projectQuotationCatalog(project,catalog.data as CatalogItem[]);
 if(new URL(request.url).searchParams.get('download')==='signed')return NextResponse.json({error:'Contract copies are issued by Finance after confirming the first payment.'},{status:403,headers:{'Cache-Control':'private, no-store'}});
 if(access.quotationAccess==='prices'){
  const {id,project_number,reference_scheme,project_name,address,building_type,branch,governorate,sales_status,additional_openings_state,updated_at}=project;
  return NextResponse.json({quotationAccess:'prices',project:{id,project_number,reference_scheme,project_name,address,building_type,branch,governorate,sales_status,additional_openings_state,updated_at},client:client.data,flow:flow.data?{...flow.data,contract:null,evidence:flow.data.evidence?{recorded:true}:null}:null,openings:openings.data,catalog:projectCatalog,history:[],sizeHistory:[]},{headers:{'Cache-Control':'private, no-store','X-Alumex-Actor':access.auth.user.id}});
 }
 const contractFlow=flow.data as unknown as SalesFlow|null;
 let contractPayment:ContractPaymentStatus={status:'unconfirmed',receipt:null};
 if(contractFlow?.contract&&contractFlow.signed_at&&['signed','operations'].includes(contractFlow.stage)){
  const {loadContractPayment}=await import('@/lib/contracts/paymentReceiptServer');
  contractPayment=await loadContractPayment(admin,projectId,contractFlow);
 }
 // Old installations can continue opening quotations until the size-edit
 // migration is applied. Existing revision snapshots still remain available.
 let sizeHistory:OpeningSizeHistory[]=[];let sizeHistoryError:string|undefined;
 try{
  const audit=await admin.from('opening_size_history').select('*').eq('project_id',projectId).order('changed_at',{ascending:false});
  if(audit.error){
   if(!['42P01','PGRST205'].includes(audit.error.code))sizeHistoryError='Unable to load size change history.';
  }else if(audit.data?.length){
   const ids=[...new Set(audit.data.map(row=>row.changed_by))];
   const people=await admin.from('profiles').select('id,full_name,username').in('id',ids);
   const names=new Map((people.data??[]).map(person=>[person.id,person.full_name||person.username||'Employee']));
   sizeHistory=audit.data.map(row=>({...row,changed_by_name:names.get(row.changed_by)??'Employee'}));
   if(people.error)sizeHistoryError='Unable to load size change history.';
  }
 }catch{sizeHistoryError='Unable to load size change history.';}
 return NextResponse.json({project,client:client.data,flow:flow.data,contractPayment,openings:openings.data,catalog:projectCatalog,history:history.data,sizeHistory,...(sizeHistoryError?{sizeHistoryError}:{})},{headers:{'Cache-Control':'private, no-store','X-Alumex-Actor':access.auth.user.id}});
}
export async function POST(request:Request,context:Context){
 let offline:OfflineQuotationOperation|null=null;
 let offlineHelpers:typeof import('@/lib/offline/quotationSyncServer')|null=null;
 if(request.headers&&[...request.headers.keys()].some(name=>name.toLowerCase().startsWith('x-alumex-offline-'))){
  try{offlineHelpers=await import('@/lib/offline/quotationSyncServer');offline=offlineHelpers.offlineQuotationOperation(request.headers);}catch(cause){return NextResponse.json({error:(cause as Error).message,code:'OFFLINE_QUOTATION_INVALID'},{status:400});}
 }
 const {projectId}=await context.params;const access=await salesProject(projectId,'commercial',true);
 if(access.response){
  if(!offline)return access.response;
  const status=access.response.status===401?401:access.response.status===503?503:403;
  return NextResponse.json({error:status===401?'Sign in as the employee who saved this draft.':'Project access is no longer available. Your draft remains on this device.',code:status===401?'OFFLINE_QUOTATION_AUTH_REQUIRED':status===503?'OFFLINE_QUOTATION_SYNC_UNAVAILABLE':'OFFLINE_QUOTATION_ACCESS_REVOKED'},{status});
 }
 const {admin,auth,project}=access;
 if(offline&&offline.actorId!==auth.user.id)return NextResponse.json({error:'Sign in as the employee who saved this draft. Your draft remains on this device.',code:'OFFLINE_QUOTATION_ACCOUNT_MISMATCH'},{status:403});
 let offlineRequest:Record<string,unknown>|null=null;
 if(offline){
  if(request.headers.get('content-type')?.includes('multipart/form-data'))return NextResponse.json({error:'Signed documents require an online connection.',code:'OFFLINE_QUOTATION_INVALID'},{status:400});
  const received:unknown=await request.json().catch(()=>null);
  if(!received||typeof received!=='object'||Array.isArray(received))return NextResponse.json({error:'Invalid offline quotation draft.',code:'OFFLINE_QUOTATION_INVALID'},{status:400});
  offlineRequest=structuredClone(received) as Record<string,unknown>;
  if(!['save','save-shared-prices'].includes(String(offlineRequest.action)))return NextResponse.json({error:'Only quotation draft saves can be synced offline.',code:'OFFLINE_QUOTATION_INVALID'},{status:400});
  const receipt=await offlineHelpers!.replayOfflineQuotation(admin,offline,auth.user.id,projectId,offlineRequest);
  if(receipt.error){const failure=offlineHelpers!.offlineQuotationFailure(receipt.error);return NextResponse.json({error:receipt.error.message,code:failure.code},{status:failure.status});}
  if(receipt.data)return NextResponse.json(receipt.data,{headers:{'Cache-Control':'private, no-store','X-Alumex-Actor':auth.user.id}});
 }
 if(['cancelled','lost','closed'].includes(project.sales_status))return NextResponse.json({error:'This project is closed. Its quotation and contract history is read-only.',...(offline?{code:'OFFLINE_QUOTATION_LOCKED'}:{})},{status:409});
 const saved=await admin.from('sales_workflows').select('*').eq('project_id',projectId).maybeSingle();
 if(saved.error)return NextResponse.json({error:unavailable,...(offline?{code:'OFFLINE_QUOTATION_SYNC_UNAVAILABLE'}:{})},{status:503});
 const flow=saved.data as unknown as SalesFlow|null;
 let body:Record<string,unknown>;
 if(offlineRequest){body=structuredClone(offlineRequest);}else if(request.headers.get('content-type')?.includes('multipart/form-data')){
  return NextResponse.json({error:'Sales must capture the client signature digitally on the iPad. Contract copies are issued by Finance.'},{status:403,headers:{'Cache-Control':'private, no-store'}});
 }else{body=await request.json().catch(()=>({}));}
 const action=body.action;const revision=body.revision;
 if(access.quotationAccess==='prices'&&action!=='save-shared-prices')return NextResponse.json({error:'Shared access permits quotation price editing only.',...(offline?{code:'OFFLINE_QUOTATION_ACCESS_REVOKED'}:{})},{status:403});
 if(action==='save-shared-prices'){
  if(!Number.isInteger(revision)||revision!==flow?.revision)return NextResponse.json({error:'The project changed. Reload and try again.',...(offline?{code:'OFFLINE_QUOTATION_CONFLICT'}:{})},{status:409});
  if(!flow||flow.signed_at||flow.evidence||flow.accepted_at||flow.accepted_by||!['quotation','approved','contract'].includes(flow.stage)||['contract_signed','transferred_to_operations'].includes(project.sales_status))return NextResponse.json({error:'Signed contracts cannot be changed.',...(offline?{code:'OFFLINE_QUOTATION_LOCKED'}:{})},{status:409});
  if(project.additional_openings_state)return NextResponse.json({error:'Complete the additional measurements and save a quotation revision before continuing.',...(offline?{code:'OFFLINE_QUOTATION_CONFLICT'}:{})},{status:409});
  if(flow.stage==='contract'&&body.replaceUnsignedContract!==true)return NextResponse.json({error:'Confirm that this revision replaces the unsigned contract and requires new client approval.'},{status:400});
  const catalog=await admin.from('product_price_settings').select('id,name:product_name,category,unit,unit_price,is_active').eq('is_active',true);
  if(catalog.error)return NextResponse.json({error:'Unable to load pricing.'},{status:500});
  try{
   const {reviseSharedQuotationPrices}=await import('@/lib/quotations/sharedPrices');
   const revised=reviseSharedQuotationPrices(flow.quotation,{systemRates:body.systemRates,additionalRates:body.additionalRates,chargeRates:body.chargeRates},projectQuotationCatalog(project,catalog.data as CatalogItem[]),auth.user.id);
   const skylights=flow.quotation.lines.filter(line=>line.opening.opening_type==='Skylight');
   const independent=flow.quotation.skylightsPricedSeparately||skylights.length>0&&skylights.every(line=>line.system.pricePending===true);
   const quotation=independent?await independentSalesQuotation(revised):revised;
   const result=offline&&offlineRequest
    ?await offlineHelpers!.syncOfflineQuotation(admin,offline,auth.user.id,projectId,revision as number,quotation as unknown as Json,offlineRequest)
    :await admin.rpc('advance_sales_flow',{p_project:projectId,p_action:'save',p_revision:revision as number,p_payload:quotation as unknown as Json,p_actor:auth.user.id});
   if(offline&&result.error){const failure=offlineHelpers!.offlineQuotationFailure(result.error);return NextResponse.json({error:result.error.message,code:failure.code},{status:failure.status});}
   if(result.error)return NextResponse.json({error:result.error.message},{status:result.error.code==='42501'?403:409});
   if(offline)return NextResponse.json(result.data,{headers:{'Cache-Control':'private, no-store','X-Alumex-Actor':auth.user.id}});
   return NextResponse.json({ok:true},{headers:{'Cache-Control':'private, no-store'}});
  }catch(cause){const error=cause instanceof Error?cause.message:'Unable to update quotation prices.';if(offline){const failure=offlineHelpers!.offlineQuotationFailure({message:error});return NextResponse.json({error,code:failure.code},{status:failure.status});}return NextResponse.json({error},{status:400});}
 }
 if(project.additional_openings_state==='requested'||(project.additional_openings_state==='submitted'&&action!=='save'))return NextResponse.json({error:'Complete the additional measurements and save a quotation revision before continuing.',...(offline?{code:'OFFLINE_QUOTATION_CONFLICT'}:{})},{status:409});
 if(!['save','approve','contract','sign','preview-prices','update-prices','set-discount','change-contract-template','save-contract-details'].includes(String(action))||!Number.isInteger(revision)||revision!==(flow?.revision??0))return NextResponse.json({error:'The project changed. Reload and try again.',...(offline?{code:'OFFLINE_QUOTATION_CONFLICT'}:{})},{status:409});
 if(!QUOTATION_DISCOUNTS_ENABLED&&(action==='set-discount'||['save','preview-prices','update-prices'].includes(String(action))&&body.discountPercent===5))return NextResponse.json({error:'Quotation discounts are temporarily unavailable.'},{status:403});
 let payload:Json={};let sizeChanges:OpeningSizeChange[]=[];
 try{
  if(action!=='save'&&body.openingSizeChanges!==undefined)throw new Error('Save opening size changes with a quotation revision.');
  if(action==='save-contract-details'){
   if(flow?.signed_at||flow?.evidence||flow?.accepted_at||flow?.accepted_by||['contract_signed','transferred_to_operations'].includes(project.sales_status))return NextResponse.json({error:'Signed contracts cannot be changed.'},{status:409});
   if(!flow?.contract||flow.stage!=='contract'||project.sales_status!=='contract_generated'||flow.contract.agreement2027?.version!=='agreement-2027')return NextResponse.json({error:'Only an unsigned 2027 contract can have its details changed.'},{status:409});
   if(body.confirmed!==true)throw new Error('Confirm that you want to save the contract details.');
   const kind=flow.contract.template;
   if(kind!=='residential'&&kind!=='commercial'&&kind!=='unified'&&kind!=='hybered')throw new Error('The saved contract template is invalid.');
   const {normalizeAgreement2027Fields}=await import('@/lib/contracts/agreement2027Server');
   const fields=normalizeAgreement2027Fields(body.details);
   const agreement={...flow.contract.agreement2027,fields};
   const result=await admin.rpc('update_agreement_contract',{p_project:projectId,p_revision:revision as number,p_agreement:agreement as unknown as Json,p_terms:flow.contract.terms as unknown as Json,p_template:kind,p_actor:auth.user.id});
   if(result.error)throw new Error(result.error.message);
   return NextResponse.json({flow:result.data},{headers:{'Cache-Control':'no-store'}});
  }
  if(action==='change-contract-template'){
   if(flow?.signed_at||flow?.evidence||flow?.accepted_at||flow?.accepted_by||['contract_signed','transferred_to_operations'].includes(project.sales_status))return NextResponse.json({error:'Signed contracts cannot be changed.'},{status:409});
   if(!flow?.contract||flow.stage!=='contract'||project.sales_status!=='contract_generated')return NextResponse.json({error:'Only an unsigned generated contract can have its type changed.'},{status:409});
   if(flow.contract.template==='unified')return NextResponse.json({error:'The saved unified agreement cannot be changed to a single contract type.'},{status:409});
   const kind=body.template;
   if(kind!=='residential'&&kind!=='commercial'&&kind!=='hybered')throw new Error('Choose a supported contract template.');
   if(body.confirmed!==true)throw new Error('Confirm that you want to change the contract type.');
   if(kind===flow.contract.template)throw new Error('Choose a different contract type.');
   if(flow.contract.agreement2027?.version==='agreement-2027'){
    const savedAgreement=flow.contract.agreement2027;
    const source=savedAgreement.documentLayout==='source-pdf-2027';
    const {agreement2027PaymentSchedule,agreement2027Terms}=await import('@/lib/contracts/agreement2027Content');
    const {legacyAgreement2027PaymentSchedule,legacyAgreement2027Terms}=await import('@/lib/contracts/agreement2027LegacyPolicy');
    // A type correction replaces its payment branch, retaining the issued
    // layout, manual details and all other saved contract information.
    const currentPolicy=source||flow.contract.template==='hybered'||kind==='hybered';
    const agreement={...savedAgreement,paymentSchedule:kind==='hybered'||flow.contract.template==='hybered'?[]:source?agreement2027PaymentSchedule(savedAgreement.total,kind):legacyAgreement2027PaymentSchedule(savedAgreement.total,kind)};
    if(kind==='hybered'||flow.contract.template==='hybered'){
     const {hyberedPaymentSchedules,hyberedPaymentStages}=await import('@/lib/contracts/hybered');
     if(kind==='hybered'){
      if(flow.quotation.pendingQuantityItems?.length)throw new Error('Enter the TBD service quantities before generating a contract.');
      agreement.paymentSchedules=hyberedPaymentSchedules(flow.quotation);
     }else agreement.paymentSchedule=hyberedPaymentStages(savedAgreement.total,kind);
    }
    if(kind!=='hybered')delete agreement.paymentSchedules;
    const terms=kind==='hybered'||currentPolicy?flow.contract.terms.map((section,index)=>index===2?agreement2027Terms(kind)[2]:section):legacyAgreement2027Terms(flow.contract.terms,kind);
    const result=await admin.rpc('update_agreement_contract',{p_project:projectId,p_revision:revision as number,p_agreement:agreement as unknown as Json,p_terms:terms as unknown as Json,p_template:kind,p_actor:auth.user.id});
    if(result.error)throw new Error(result.error.message);
    return NextResponse.json({flow:result.data},{headers:{'Cache-Control':'no-store'}});
   }
   if(kind==='hybered')throw new Error('Generate a new 2027 contract from an approved quotation to use Hybered payment terms.');
   payload={template:kind,terms:uploadedContractTerms(kind)};
  }
  if(action==='set-discount'){
   if(!flow)throw new Error('Save a quotation before changing its discount.');
   if(flow.signed_at||!['quotation','approved','contract'].includes(flow.stage)||['contract_signed','transferred_to_operations'].includes(project.sales_status))return NextResponse.json({error:'Signed contracts cannot be changed.'},{status:409});
   if(flow.stage==='contract'&&body.replaceUnsignedContract!==true)throw new Error('Confirm that this revision replaces the unsigned contract and requires new client approval.');
   if(!Object.hasOwn(body,'discountPercent'))throw new Error('Choose either no discount or the 5% quotation discount.');
   payload={...(await independentSalesQuotation(applyQuotationDiscount(flow.quotation,body.discountPercent))),createdAt:new Date().toISOString(),preparedBy:auth.user.id} as unknown as Json;
  }
  if(action==='preview-prices'||action==='update-prices'){
   if(project.additional_openings_state)return NextResponse.json({error:'Complete the additional measurements and save a quotation revision before continuing.'},{status:409});
   if(!flow)return NextResponse.json({error:'Save a quotation before updating its prices.'},{status:409});
   if(flow.signed_at||!['quotation','approved','contract'].includes(flow.stage)||['contract_signed','transferred_to_operations'].includes(project.sales_status))return NextResponse.json({error:'Signed contracts cannot be changed.'},{status:409});
   if(action==='update-prices'&&body.confirmed!==true)throw new Error('Confirm that you want to update prices for this quotation.');
   if(action==='update-prices'&&flow.stage==='contract'&&body.replaceUnsignedContract!==true)throw new Error('Confirm that this revision replaces the unsigned contract and requires new client approval.');
   const catalog=await admin.from('product_price_settings').select('id,name:product_name,category,unit,unit_price,is_active').eq('is_active',true);
   if(catalog.error)throw new Error('Unable to load pricing.');
   const repriced=repriceQuotation(flow.quotation,projectQuotationCatalog(project,catalog.data as CatalogItem[]),auth.user.id);
   const quotation=await independentSalesQuotation(QUOTATION_DISCOUNTS_ENABLED?repriced:applyQuotationDiscount(repriced,0));
   const priceKey=quotationPriceKey(quotation);
   if(action==='preview-prices')return NextResponse.json({quotation,priceKey,revision:flow.revision},{headers:{'Cache-Control':'private, no-store'}});
   if(body.priceKey!==priceKey)return NextResponse.json({error:'Catalog prices changed. Preview the updated prices again before saving.'},{status:409});
   payload=quotation as unknown as Json;
  }
  if(action==='save'){
   if(flow && (flow.signed_at || !['quotation','approved','contract'].includes(flow.stage)))throw new Error('Signed contracts cannot be changed.');
   if(flow?.stage==='contract' && body.replaceUnsignedContract!==true)throw new Error('Confirm that this revision replaces the unsigned contract and requires new client approval.');
   const [openings,catalog]=await Promise.all([admin.from('openings').select('id,floor,room,width,height,quantity,work_area,facade_number,has_arch,has_roller_shutter,opening_type,opening_direction').eq('project_id',projectId).order('created_at'),admin.from('product_price_settings').select('id,name:product_name,category,unit,unit_price,is_active').eq('is_active',true)]);
   if(openings.error||catalog.error)throw new Error('Unable to load pricing.');
   if(!Array.isArray(body.choices))throw new Error('Select a system for every opening.');
   sizeChanges=normalizeOpeningSizeChanges(openings.data??[],body.openingSizeChanges===undefined?[]:body.openingSizeChanges);
   if(sizeChanges.length){
    if(flow?.signed_at||flow?.evidence||flow?.accepted_at||flow?.accepted_by||['contract_signed','transferred_to_operations'].includes(project.sales_status))return NextResponse.json({error:'Signed contracts cannot be changed.'},{status:409});
    if(project.additional_openings_state)return NextResponse.json({error:'Save the additional measurements in a quotation revision before changing opening sizes.'},{status:409});
   }
   const resized=applyOpeningSizeChanges(openings.data??[],sizeChanges);
   const allMeasured=quotationOpenings(resized,body.newOpenings??[]);
   if(allMeasured.slice(resized.length).some(opening=>opening.opening_type==='Facade')&&project.building_type!=='commercial_building')throw new Error('Facade and Internal works are only available for commercial buildings.');
   const excludedOpeningIds=normalizeExcludedOpeningIds(openings.data??[],body.excludedOpeningIds===undefined?flow?.quotation.excludedOpeningIds??[]:body.excludedOpeningIds);
   const excluded=new Set(excludedOpeningIds);
   if(sizeChanges.some(change=>excluded.has(change.openingId)))throw new Error('Restore the opening to the quotation before changing its size.');
   const measured=allMeasured.filter(opening=>!excluded.has(opening.id));
   const discountPercent=body.discountPercent===undefined?(QUOTATION_DISCOUNTS_ENABLED?flow?.quotation.discount?.percent??0:0):body.discountPercent;
   // Pricing exceptions can only come from the stored, authorized quotation.
   // Ignore client-supplied policy fields when building a new revision.
   const quotation=await independentSalesQuotation(priceQuotationWithSizeChanges(measured,body.choices as OpeningChoice[],projectQuotationCatalog(project,catalog.data as CatalogItem[]),auth.user.id,(body.additionalItems??[]) as AdditionalChoice[],discountPercent,flow?.quotation,sizeChanges,flow?.quotation.pricingPolicy));
   const specificationSelections=body.catalogSpecificationSelections===undefined
    ?normalizeCatalogSpecificationSelections(quotation,flow?.quotation.catalogSpecificationSelections??[],{prune:true})
    :normalizeCatalogSpecificationSelections(quotation,body.catalogSpecificationSelections,{requireComplete:true});
   payload={...quotation,...(specificationSelections.length?{catalogSpecificationSelections:specificationSelections}:{}),...(sizeChanges.length?{openingSizeChanges:sizeChanges,replaceUnsignedContract:body.replaceUnsignedContract===true}:{}),...(excludedOpeningIds.length?{excludedOpeningIds}:{}),branch:project.branch,governorate:project.governorate??null} as unknown as Json;
  }
  if(action==='approve' && body.confirmed!==true)throw new Error('Confirm that the client approved this quotation.');
  if(action==='contract'){
   if(!flow||flow.stage!=='approved'||flow.signed_at||project.sales_status!=='quotation_approved')throw new Error('Generate the contract from a client-approved quotation first.');
   if(flow.quotation.pendingQuantityItems?.length)throw new Error('Enter the TBD service quantities before generating a contract.');
   const kind=body.template;
   if(kind!=='residential'&&kind!=='commercial'&&kind!=='hybered')throw new Error('Choose a supported contract template.');
   const {normalizeContractDeliveryDays}=await import('@/lib/contracts/deliveryDuration');
   const deliveryDays=normalizeContractDeliveryDays(body.deliveryDays);
   const frozenOffice=sharedReferenceOffice(project);
   let branch=frozenOffice??project.branch;
   if(!frozenOffice&&(auth.role === 'Indoor Sales' || auth.role === 'Sales Manager')){
    const creator=await admin.from('profiles').select('branch').eq('id',auth.user.id).single();
    if(creator.error)throw new Error('Unable to load your employee branch.');
    if(creator.data.branch!=='Karkh'&&creator.data.branch!=='Rasafa'&&creator.data.branch!=='Najaf')throw new Error('Ask Admin to assign your branch before generating a contract.');
    branch=creator.data.branch;
   }
   const [{formatWorkflowContractNumber},{effectiveProjectBranch}]=await Promise.all([
    import('@/lib/contracts/numbering'),import('@/lib/auth/projectBranchAccess')
   ]);
   const numberBranch=frozenOffice??(auth.role==='Indoor Sales'||auth.role==='Sales Manager'?branch:effectiveProjectBranch(project));
   const number=formatWorkflowContractNumber(numberBranch,project.project_number,revision as number,
    frozenOffice?{scheme:project.reference_scheme,copy:flow.quotation.referenceCopy}:undefined);
   const {loadAgreement2027Snapshot,agreement2027Terms}=await import('@/lib/contracts/agreement2027Server');
   const agreement2027=await loadAgreement2027Snapshot(admin,projectId,flow.quotation,kind,auth.user.id);
   const client={name:agreement2027.fields.clientLegalName,mobile:agreement2027.fields.directPhone||null,client_type:agreement2027.fields.clientClassification==='شركة'?'company':agreement2027.fields.clientClassification==='فرد'?'individual':null};
   const terms=agreement2027Terms(kind,deliveryDays),prepared=flow.contract;
   // Older callers retain a reviewed promise for the same unsigned quotation.
   // An explicit delivery choice (including the 60-day default) replaces it.
   // All other contract content comes from the current server sources above.
   if(body.deliveryDays===undefined&&prepared?.template===kind&&!flow.evidence&&!flow.accepted_at&&!flow.accepted_by
    &&JSON.stringify(prepared.quotation)===JSON.stringify(flow.quotation)&&Array.isArray(prepared.terms)){
    const delivery=prepared.terms.filter(section=>section&&typeof section.text==='string'&&/^مدة\s+تنفيذ\s+المشروع/u.test(section.text.trim()));
    if(delivery.length===1){
     const {contractDeliverySummary}=await import('@/lib/contracts/deliveryDuration');
     const index=terms.findIndex(section=>/^مدة\s+تنفيذ\s+المشروع/u.test(section.text));
     if(index>=0&&contractDeliverySummary(delivery)!=='وفق شروط العقد')terms[index]={...terms[index],text:delivery[0].text};
    }
   }
   payload={number,...(frozenOffice?{referenceCopy:flow.quotation.referenceCopy}:{}),createdAt:new Date().toISOString(),createdBy:auth.user.id,branch,client,project:{...(frozenOffice?{reference_scheme:project.reference_scheme}:{}),branch:project.branch,governorate:project.governorate??null,name:project.project_name,number:project.project_number,address:project.address},terms,template:kind,agreement2027} as unknown as Json;
  }
  if(action==='sign'){
   if(flow?.stage!=='contract')throw new Error('Only an unsigned generated contract can be signed.');
   const paper=body.method==='hard_copy'&&canUseTemporaryPaperContract(auth.role);
   if(body.method!=='digital'&&!paper)return NextResponse.json({error:'Sales must capture the client signature digitally on the iPad. Contract copies are issued by Finance.'},{status:403,headers:{'Cache-Control':'private, no-store'}});
   if(flow.signed_at||flow.evidence||flow.accepted_at||flow.accepted_by||project.sales_status!=='contract_generated')throw new Error('Only an unsigned generated contract can be signed.');
   const signer=typeof body.signer==='string'?body.signer.trim():'';
   if(!signer || signer.length>150 || body.consent!==true)throw new Error('Enter the signer’s name and confirm the contract has been signed.');
   if(body.method==='digital'){
    const signature=typeof body.signature==='string'?body.signature:'';
    if(!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(signature)||signature.length<500||signature.length>2e6)throw new Error('Please sign in the signature box.');
    const bytes=Buffer.from(signature.split(',')[1],'base64');
    if(bytes.subarray(0,8).toString('hex')!=='89504e470d0a1a0a')throw new Error('Invalid signature image.');
    payload={method:'digital',signer,signature};
   }else if(paper)payload={method:'hard_copy',signer,confirmed:true};
  }
  const result=offline&&offlineRequest
   ?await offlineHelpers!.syncOfflineQuotation(admin,offline,auth.user.id,projectId,revision as number,payload,offlineRequest)
   :sizeChanges.length
   ?await admin.rpc('save_quotation_with_opening_sizes',{p_project:projectId,p_revision:revision as number,p_payload:payload,p_actor:auth.user.id})
   :await admin.rpc('advance_sales_flow',{p_project:projectId,p_action:action==='update-prices'||action==='set-discount'?'save':String(action),p_revision:revision as number,p_payload:payload,p_actor:auth.user.id});
  if(offline&&result.error){const failure=offlineHelpers!.offlineQuotationFailure(result.error);return NextResponse.json({error:result.error.message,code:failure.code},{status:failure.status});}
  if(sizeChanges.length&&result.error?.code==='PGRST202')return NextResponse.json({error:unavailable},{status:503});
  if(result.error)throw new Error(result.error.message);
  return NextResponse.json(offline?result.data:{flow:result.data},{headers:{'Cache-Control':'no-store',...(offline?{'X-Alumex-Actor':auth.user.id}:{})}});
 }catch(cause){
  const error=cause instanceof Error?cause.message:'Unable to update project.';
  if(offline){const failure=offlineHelpers!.offlineQuotationFailure({message:error});return NextResponse.json({error,code:failure.code},{status:failure.status});}
  return NextResponse.json({error},{status:400});
 }
}
