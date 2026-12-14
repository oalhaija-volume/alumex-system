"use client";
import type { ProjectBranch, ProjectGovernorate } from '@/lib/intake/projectBranch';
import type { BuildingType } from '@/lib/intake/buildingType';
import { useI18n } from '@/components/i18n/I18nProvider';
import Link from 'next/link';
import { useState } from 'react';
import { applyQuotationDiscount,hasPendingSkylightPrices,quotationAdditionalChoices,recordedFacadeAreas,defaultSystem,systemOptions,glassOptions,addonOptions,quotableOpenings,isQuotationSystemRateEditable,isRollerShutterMotor,supportsOpeningSubframe,isSubframe,openingSubframeCharge,OPENING_SUBFRAME_RATE,QUOTATION_DISCOUNTS_ENABLED,type CatalogItem,type MeasuredOpening,type OpeningChoice,type AdditionalChoice,type QuoteSnapshot } from '@/lib/workflow/pricing';
import { otherSystemsQuotation, separateSkylightSalesQuotation } from '@/lib/skylight-workflow/salesQuotation';
import { hasPendingQuantityItems } from '@/lib/quotations/pendingQuantities';
import { hasPendingContractValues } from '@/lib/contracts/pendingValues';
import { contractReferenceCopy, documentReferenceCopy, projectDocumentReference } from '@/lib/projects/sharedReference';
import { StandaloneItems } from './StandaloneItems';
import { CurtainWallGlassTypeField } from './CurtainWallGlassTypeField';
import { AlumexSystemModelField } from './AlumexSystemModelField';
import { alumexSystemModelOptions } from '@/lib/workflow/alumexModels';
import { isShutterBox, isRollerShutter, isCurtainWallArch, isPushout, isLouver, normalizeCatalogItem } from '@/lib/workflow/catalogRules';
import { quotationOpenings } from '@/lib/workflow/quotationOpenings';
import { projectQuotationCatalog } from '@/lib/workflow/projectPricing';
import { applyOpeningSizeChanges,defaultOpeningSizeChangeReason,normalizeOpeningSizeChanges,priceQuotationWithSizeChanges,type OpeningSizeChange,type OpeningSizeHistory } from '@/lib/workflow/openingSizeChanges';
import type { RegistrationOpening } from '@/lib/measurements/registrationOpening';
import type { QuotationRevision,SalesFlow } from '@/lib/workflow/types';
import type { ContractDocumentRevision } from '@/lib/contracts/documentRevisions';
import { SkylightRemovalRevision } from './SkylightRemovalRevision';
import { ContractScopeAddition } from './ContractScopeAddition';
import { applyQuotationGroupRate,quotationRateGroups,type QuotationRateGroupId } from '@/lib/quotations/groupRates';
import {MeasurementReports} from "@/components/measurements/MeasurementReports";
import { ProjectRecord } from './ProjectRecord';
import { QuotationOpeningForm } from './QuotationOpeningForm';
import { QuotationFacadeForm } from './QuotationFacadeForm';
import { OpeningSizeEditor,type OpeningSizePreview } from './OpeningSizeEditor';
import { discountedSystemRate,measuredOpeningArea,billableOpeningArea,openingSellingBand,quotationSellingSuggestion,isQuotationCurtainRateEditable } from '@/lib/workflow/pricing';
import { OpeningAreaBadge,OpeningSellingLegend } from './OpeningAreaIndicator';
import { ContractPaymentPreview } from '@/components/contracts/ContractPaymentPreview';
import { normalizeContractDeliveryDays } from '@/lib/contracts/deliveryDuration';
import { DocumentHeader,DocumentParties,OpeningSchedule,DocumentFooter,DocumentPaper } from './CommercialDocument';
import { api,button,card,field,Notice,secondary,useResource,Workspace } from './ui';
import { SharedQuotationPrices } from './SharedQuotationPrices';
import { QuotationCatalogSpecifications } from '@/components/quotations/QuotationCatalogSpecifications';
import { QuotationCatalogSheetSelector } from '@/components/quotations/QuotationCatalogSheetSelector';
import { catalogSpecificationProducts, normalizeCatalogSpecificationSelections, type CatalogSpecificationSelection } from '@/lib/quotations/catalogSpecificationSelection';
import { QuotationUnitPriceField } from './QuotationUnitPriceField';
import { QuotationFollowUp } from './QuotationFollowUp';
import { isQuotationProductRateEditable, isAlumexSqmSystem, CURTAIN_WALL_ARCH_PRICE } from '@/lib/workflow/pricing';

type QuoteData={offlineQuotation?:{pending:boolean;recordedAt:string;error?:string};quotationAccess?:'full'|'prices';project:{reference_scheme?:string|null;additional_openings_state?:'requested'|'submitted'|null;building_type?:BuildingType|null;branch?:ProjectBranch|null;governorate?:ProjectGovernorate|null;project_name:string;project_number:string;address:string;sales_status:string};client:{name:string;mobile:string;client_type?:string};openings:MeasuredOpening[];catalog:CatalogItem[];flow:SalesFlow|null;history:QuotationRevision[];sizeHistory?:OpeningSizeHistory[];sizeHistoryError?:string};
const quantityLabel=(unit?:string)=>unit==='sqm'?'Area (m²)':unit==='meter'?'Length (m)':'Quantity';
type PricePreview={quotation:QuoteSnapshot;priceKey:string;revision:number};
const pricePreviewConflicts=new Set(['Catalog prices changed. Preview the updated prices again before saving.','The project changed. Reload and try again.']);

function QuoteEditor({data,projectId,reload,clearActionError}:{data:QuoteData;projectId:string;reload:(error?:string)=>Promise<void>;clearActionError:()=>void}) {
 const { locale,term,formatMoney,formatNumber,formatDateTime,errorMessage } = useI18n();
 const quotationTotal=(quote:QuoteSnapshot)=>hasPendingQuantityItems(quote)||!quote.skylightsPricedSeparately&&hasPendingSkylightPrices(quote)?quote.total>0?`${formatMoney(quote.total)} + TBD`:'TBD':formatMoney(quote.total);
 const rateLabel=(p:CatalogItem,rate=p.unit_price)=>rate>0?`${formatMoney(rate)} / ${term(p.unit)}`:term('Price required');
 const {flow}=data;
 const revisionResource=useResource<{documentRevisions:ContractDocumentRevision[]}>(`/api/projects/${projectId}/contract-revisions`);
 const documentRevisions=revisionResource.data?.documentRevisions??[];
 const latestRemoval=documentRevisions.find(row=>['skylight_removal','scope_addition'].includes(row.revision_reason??'')&&!row.superseded_at);
 const pricingPolicy=flow?.quotation.pricingPolicy;
 const catalog=projectQuotationCatalog({id:projectId,project_number:data.project.project_number},data.catalog).map(normalizeCatalogItem);
 const [newOpenings,setNewOpenings]=useState<RegistrationOpening[]>([]);
 const [openingSizeChanges,setOpeningSizeChanges]=useState<OpeningSizeChange[]>([]);
 const [editingSizeId,setEditingSizeId]=useState<string|null>(null);
 const [excludedOpeningIds,setExcludedOpeningIds]=useState<string[]>(()=>flow?.quotation.excludedOpeningIds??[]);
 const measured=quotationOpenings(applyOpeningSizeChanges(data.openings,openingSizeChanges),newOpenings);
 const allOpenings=quotableOpenings(measured);
 const activeMeasured=measured.filter(opening=>!excludedOpeningIds.includes(opening.id));
 const openings=quotableOpenings(activeMeasured);
 const removedOpenings=allOpenings.filter(opening=>excludedOpeningIds.includes(opening.id));
 const facades=measured.filter(opening=>opening.opening_type==='Facade').sort((a,b)=>(a.facade_number??0)-(b.facade_number??0));
 const [choices,setChoices]=useState<OpeningChoice[]>(()=>quotableOpenings(data.openings).map(o=>{
  const saved=flow?.quotation.lines.find(l=>l.opening.id===o.id);
  if(o.opening_type==='Skylight')return {openingId:o.id,systemId:'',glassId:'',extras:[]};
  const subframeEligible=supportsOpeningSubframe(o);
  const savedSubframe=saved?.extras.find(isSubframe);
  const savedArch=saved?.extras.find(extra=>isCurtainWallArch(extra)&&extra.rateSource==='quotation');
  return {openingId:o.id,systemId:saved?.system.id??defaultSystem(o,catalog)?.id??'',...(subframeEligible&&savedSubframe?{hasSubframe:true,...(savedSubframe.rateSource==='quotation'?{subframeRate:savedSubframe.rate}:{})}:{}),...(savedArch?{hasCurtainWallArch:true,curtainWallArchRate:savedArch.rate}:{}),...(saved?.system.rateSource==='quotation'?{systemRate:saved.system.rate}:{}),...(saved?.glass?.rateSource==='quotation'?{glassRate:saved.glass.rate}:{}),...(saved?.curtainWallGlassType?{curtainWallGlassType:saved.curtainWallGlassType}:{}),...(saved?.systemModel?{systemModel:saved.systemModel}:{}),glassId:saved?.glass?.id??'',extras:saved?.extras.filter(e=>!isRollerShutterMotor(e)&&!isCurtainWallArch(e)&&(!isPushout(e)||e.rateSource==='quotation')&&(!subframeEligible||!isSubframe(e))).map(e=>{
   const motor=saved.extras.find(charge=>isRollerShutterMotor(charge)&&charge.motorFor===e.id);
   return {id:e.id,quantity:isRollerShutter(e)?1:e.unit==='sqm'?e.quantity:e.quantity/(saved.opening.quantity??1),...(e.rateSource==='quotation'?{unitRate:e.rate}:{}),...(motor?{motorPrice:motor.rate}:{})};
  })??[]};
 }));
 // Retained prices are display values, not new sales overrides. Keep the raw
 // choices intact so saving a size correction preserves catalog rate sources.
 const sizeSources=new Map(openingSizeChanges.flatMap(change=>[[change.openingId,change.openingId],...(change.splitOpeningId?[[change.splitOpeningId,change.openingId]]:[])] as [string,string][]));
 const effectiveChoices=choices.map(choice=>{
  if(choice.systemRate!==undefined)return choice;
  const sourceId=sizeSources.get(choice.openingId);
  const saved=sourceId?flow?.quotation.lines.find(line=>line.opening.id===sourceId):undefined;
  const product=catalog.find(product=>product.id===choice.systemId);
  const opening=openings.find(opening=>opening.id===choice.openingId);
  if(!saved||!product||saved.system.id!==product.id||saved.system.unit!==product.unit
   ||!isQuotationSystemRateEditable(product)&&!(opening?.opening_type==='Curtain Wall'&&isQuotationCurtainRateEditable(product)))return choice;
  return {...choice,systemRate:saved.system.rate};
 });
 const activeChoices=choices.filter(choice=>openings.some(opening=>opening.id===choice.openingId));
 const [additionalItems,setAdditionalItems]=useState<AdditionalChoice[]>(()=>flow?quotationAdditionalChoices(flow.quotation):[]);
 const [catalogSpecificationSelections,setCatalogSpecificationSelections]=useState<CatalogSpecificationSelection[]>(()=>{
  try{return flow?normalizeCatalogSpecificationSelections(flow.quotation,flow.quotation.catalogSpecificationSelections??[],{prune:true}):[];}catch{return[];}
 });
 const [groupRateInputs,setGroupRateInputs]=useState<Partial<Record<QuotationRateGroupId,string>>>({});
 const [appliedGroupRates,setAppliedGroupRates]=useState<Partial<Record<QuotationRateGroupId,{rate:number;members:string}>>>({});
 const rateGroups=quotationRateGroups(openings,effectiveChoices,additionalItems,catalog,pricingPolicy);
 const hasUnappliedGroupRates=rateGroups.some(group=>group.count>0&&(groupRateInputs[group.id]?.trim()??'')!=='');
 const [discountPercent,setDiscountPercent]=useState<0|5>(QUOTATION_DISCOUNTS_ENABLED?flow?.quotation.discount?.percent??0:0);
 const [editing,setEditing]=useState(!flow);
 const [productPickerRequest,setProductPickerRequest]=useState(0);
 const [addingOpening,setAddingOpening]=useState(false);
 const [addingFacade,setAddingFacade]=useState(false);
 const [busy,setBusy]=useState(false);
 const [printing,setPrinting]=useState(false);
 const [error,setError]=useState('');
 const [approved,setApproved]=useState(false);
 const [replaceContract,setReplaceContract]=useState(false);
 const [pricePreview,setPricePreview]=useState<PricePreview|null>(null);
 const [previewLoading,setPreviewLoading]=useState(false);
 const [selectedViewVersion,setViewVersion]=useState<string|null>(null);
 const viewVersion=selectedViewVersion??(latestRemoval?`document-${latestRemoval.id}`:'current');
 const shownDocumentRevision=documentRevisions.find(row=>`document-${row.id}`===viewVersion);
 function updateDocumentRevision(updated:ContractDocumentRevision){revisionResource.setData(current=>({documentRevisions:[updated,...(current?.documentRevisions??[]).filter(row=>row.id!==updated.id)]}));setViewVersion(`document-${updated.id}`);}
 const suggestionPreferenceKey=`alumex-quotation-hide-suggestion:${projectId}`;
 const [suggestionHidden,setSuggestionHidden]=useState(()=>{
  try{return typeof window!=='undefined'&&window.localStorage.getItem(suggestionPreferenceKey)==='1';}catch{return false;}
 });
 const [template,setTemplate]=useState<'residential'|'commercial'|'hybered'|''>('');
 const [deliveryDays,setDeliveryDays]=useState('');
 const [deliveryDaysTouched,setDeliveryDaysTouched]=useState(false);
 let invalidDeliveryDays=false;
 try{normalizeContractDeliveryDays(deliveryDays);}catch{invalidDeliveryDays=true;}
 const waiting=data.project.additional_openings_state==='requested';
 const needsRevision=!!data.project.additional_openings_state;
 const canEdit=!waiting&&!['contract_signed','transferred_to_operations','cancelled','lost','closed'].includes(data.project.sales_status)&&(!flow||(!flow.signed_at&&!flow.evidence&&!flow.accepted_at&&!flow.accepted_by&&['quotation','approved','contract'].includes(flow.stage)));
 const canUpdatePrices=!!flow&&canEdit&&!needsRevision&&viewVersion==='current'&&!['contract_signed','transferred_to_operations','cancelled','lost','closed'].includes(data.project.sales_status);
 const archived=viewVersion==='current'?undefined:data.history?.find(h=>String(h.version)===viewVersion);
 const shown=shownDocumentRevision?.contract.quotation??archived?.quotation??flow?.quotation;
 const shownSchedule=shown&&!shownDocumentRevision&&(shown.skylightsPricedSeparately||!archived&&!flow?.signed_at&&!flow?.evidence&&!flow?.accepted_at&&!flow?.accepted_by)?otherSystemsQuotation(shown):shown;
 const separateSkylights=!!shown&&shownSchedule!==shown;
 const hasOtherSystems=!!shownSchedule&&(shownSchedule.lines.length>0||(shownSchedule.additionalItems?.length??0)>0);
 const skylightQuotationPath=`/skylight?projectId=${encodeURIComponent(projectId)}&view=quotation`;
 let shownCatalogSelections:CatalogSpecificationSelection[]=[];
 if(shownSchedule){try{shownCatalogSelections=normalizeCatalogSpecificationSelections(shownSchedule,shownSchedule.catalogSpecificationSelections??[],{prune:true});}catch{/* Invalid legacy choices stay visibly unresolved. */}}
 const missingCatalogSheets=shownSchedule?catalogSpecificationProducts(shownSchedule).filter(product=>!product.specificationId&&!shownCatalogSelections.some(selection=>selection.productKey===product.productKey&&selection.specificationId!==null)):[];
 const referenceProject={project_number:shownDocumentRevision?.contract.project.number??data.project.project_number,
  reference_scheme:shownDocumentRevision?.contract.project.reference_scheme??data.project.reference_scheme};
 const reference=projectDocumentReference(referenceProject,
  shownDocumentRevision?.contract.referenceCopy??shown?.referenceCopy??flow?.quotation.referenceCopy??1,
  `QT-${referenceProject.project_number}-R${archived?.version??shown?.version??1}${shownDocumentRevision?`-A${shownDocumentRevision.document_revision}`:''}`);
 async function printQuotation(){
  setPrinting(true);setError('');
  try{await document.fonts.ready;await Promise.all(Array.from(document.querySelectorAll<HTMLImageElement>('.commercial-document img')).map(image=>image.decode()));window.print();}
  catch{setError('Unable to prepare this document for printing.');}
  finally{setPrinting(false);}
 }
 let draftTotal:number|undefined;
 let draftQuotation:QuoteSnapshot|undefined;
 let pricingError='';
 if(editing){try{draftQuotation=separateSkylightSalesQuotation(priceQuotationWithSizeChanges(activeMeasured,activeChoices,catalog,'preview',additionalItems,discountPercent,flow?.quotation,openingSizeChanges,pricingPolicy));draftQuotation.catalogSpecificationSelections=normalizeCatalogSpecificationSelections(draftQuotation,catalogSpecificationSelections,{prune:true});draftTotal=draftQuotation.total;}catch(e){pricingError=(e as Error).message;}}
 const unreviewedCatalogProducts=draftQuotation?catalogSpecificationProducts(draftQuotation).filter(product=>!product.specificationId&&!draftQuotation!.catalogSpecificationSelections?.some(selection=>selection.productKey===product.productKey)):[];
 const discountChanged=QUOTATION_DISCOUNTS_ENABLED&&discountPercent!==(flow?.quotation.discount?.percent??0);
 let discountPreview:QuoteSnapshot|undefined;
 if(flow&&canUpdatePrices&&!editing){try{discountPreview=applyQuotationDiscount(flow.quotation,discountPercent);}catch{/* Invalid saved amounts cannot be discounted. */}}
 const sellingQuote=editing?draftQuotation:discountPreview??flow?.quotation;
 const sellingSuggestion=flow&&sellingQuote&&!archived&&!needsRevision&&canEdit&&!pricePreview?quotationSellingSuggestion(sellingQuote,catalog):null;
 const targetRates=new Map(sellingSuggestion?.openingRates.map(opening=>[opening.openingId,opening.rate]));
 const suggestedChoices=sellingSuggestion?choices.map(choice=>targetRates.has(choice.openingId)?{...choice,systemRate:targetRates.get(choice.openingId)}:choice):choices;
 let suggestedQuotation:QuoteSnapshot|undefined;
 if(sellingSuggestion?.canApply){try{suggestedQuotation=separateSkylightSalesQuotation(priceQuotationWithSizeChanges(activeMeasured,suggestedChoices.filter(choice=>openings.some(opening=>opening.id===choice.openingId)),catalog,'preview',additionalItems,discountPercent,flow?.quotation,openingSizeChanges,pricingPolicy));}catch{/* Incomplete selections remain editable. */}}
 const suggestedPricing=suggestedQuotation?quotationSellingSuggestion(suggestedQuotation,catalog):sellingSuggestion?.canApply===false?sellingSuggestion:null;
 function applySuggestedRate(){
  if(!sellingSuggestion?.canApply||busy||pricePreview)return;
  setChoices(suggestedChoices);setEditing(true);setViewVersion('current');setApproved(false);setError('');clearActionError();
 }
 function toggleSuggestion(){
  const hidden=!suggestionHidden;
  setSuggestionHidden(hidden);
  try{window.localStorage.setItem(suggestionPreferenceKey,hidden?'1':'0');}catch{/* The toggle still works when browser storage is unavailable. */}
 }
 function edit(openingId:string,patch:Partial<OpeningChoice>){
  if(patch.systemId!==undefined){
   const group=rateGroups.find(group=>group.openingIds.includes(openingId));
   if(group)setAppliedGroupRates(groups=>{const next={...groups};delete next[group.id];return next;});
  }
  setChoices(rows=>rows.map(choice=>choice.openingId===openingId?{...choice,...patch}:choice));
 }
 function applyGroupRate(groupId:QuotationRateGroupId,value:string){
  const group=rateGroups.find(group=>group.id===groupId);
  if(busy||!canEdit||!value.trim()||!group?.count)return;
  try{
   const updated=applyQuotationGroupRate(groupId,Number(value),openings,choices,additionalItems,catalog,pricingPolicy);
   setChoices(updated.choices);setAdditionalItems(updated.additionalItems);
   setGroupRateInputs(inputs=>{const next={...inputs};delete next[groupId];return next;});
   setAppliedGroupRates(groups=>({...groups,[groupId]:{rate:Number(value),members:JSON.stringify([group.openingIds,group.additionalItemIds])}}));
   setApproved(false);setError('');clearActionError();
  }catch(cause){setError((cause as Error).message);}
 }
 function reviewQuotation(){
  const section=document.getElementById(`quotation-save-${projectId}`);
  section?.scrollIntoView({block:'start'});
  section?.focus({preventScroll:true});
 }
 function changedSizeChoices(change:OpeningSizeChange){
  const previous=openingSizeChanges.find(row=>row.openingId===change.openingId);
  const source=choices.find(choice=>choice.openingId===change.openingId);
  const previousSplit=previous?.splitOpeningId?choices.find(choice=>choice.openingId===previous.splitOpeningId):undefined;
  const rows=choices.filter(choice=>choice.openingId!==previous?.splitOpeningId);
  if(change.splitOpeningId&&source)rows.push({...structuredClone(previousSplit??source),openingId:change.splitOpeningId});
  return rows;
 }
 function previewSize(change:OpeningSizeChange):OpeningSizePreview|undefined{
  try{
   const changes=[...openingSizeChanges.filter(row=>row.openingId!==change.openingId),change];
   const candidate=quotationOpenings(applyOpeningSizeChanges(data.openings,changes),newOpenings).filter(opening=>!excludedOpeningIds.includes(opening.id));
   const candidateChoices=changedSizeChoices(change).filter(choice=>quotableOpenings(candidate).some(opening=>opening.id===choice.openingId));
   const quote=priceQuotationWithSizeChanges(candidate,candidateChoices,catalog,'preview',additionalItems,discountPercent,flow?.quotation,changes,pricingPolicy);
   return {quotationTotal:quote.total,openingTotal:quote.lines.filter(line=>line.opening.id===change.openingId||line.opening.id===change.splitOpeningId).reduce((total,line)=>total+line.total,0)};
  }catch{return undefined;}
 }
 function closeSizeEditor(){
  const openingId=editingSizeId;
  setEditingSizeId(null);
  if(openingId)document.getElementById(`quotation-edit-size-${openingId}`)?.focus({preventScroll:true});
 }
 function applySize(change:OpeningSizeChange){
  const changes=normalizeOpeningSizeChanges(data.openings,[...openingSizeChanges.filter(row=>row.openingId!==change.openingId),change]);
  setChoices(changedSizeChoices(change));setOpeningSizeChanges(changes);setApproved(false);setError('');clearActionError();closeSizeEditor();
 }
 function undoSize(openingId:string){
  const change=openingSizeChanges.find(row=>row.openingId===openingId);
  if(busy||!change)return;
  setChoices(rows=>rows.filter(choice=>choice.openingId!==change.splitOpeningId));
  setOpeningSizeChanges(rows=>rows.filter(row=>row.openingId!==openingId));
  setApproved(false);setError('');clearActionError();
  if(editingSizeId===openingId)closeSizeEditor();
 }
 function removeOpening(opening:MeasuredOpening){
  if(busy||editingSizeId||openingSizeChanges.some(change=>change.openingId===opening.id||change.splitOpeningId===opening.id))return;
  clearActionError();setError('');setApproved(false);
  if(newOpenings.some(row=>row.id===opening.id)){
   setNewOpenings(rows=>rows.filter(row=>row.id!==opening.id));setChoices(rows=>rows.filter(choice=>choice.openingId!==opening.id));
  }else setExcludedOpeningIds(ids=>ids.includes(opening.id)?ids:[...ids,opening.id]);
 }
 function restoreOpening(openingId:string){setExcludedOpeningIds(ids=>ids.filter(id=>id!==openingId));setError('');setApproved(false);clearActionError();}
 function addProduct(){
  clearActionError();setEditing(true);setViewVersion('current');setApproved(false);
  setProductPickerRequest(request=>request+1);
 }
 function addOpening(opening:RegistrationOpening){
  const measured=quotationOpenings([], [opening])[0];
  setNewOpenings(rows=>[...rows,opening]);
  setChoices(rows=>[...rows,{openingId:opening.id,systemId:defaultSystem(measured,catalog)?.id??'',glassId:'',extras:[]}]);
  setAddingOpening(false);
 }
 function addFacade(facade:RegistrationOpening){
  setNewOpenings(rows=>[...rows,facade]);
  setAddingFacade(false);
 }
 async function act(action:string){
  if(busy||pricePreview||action==='save'&&(hasUnappliedGroupRates||!!editingSizeId||unreviewedCatalogProducts.length>0)||action==='contract'&&(!template||invalidDeliveryDays))return;
  setBusy(true);setError('');clearActionError();
  try{
   const payload=action==='contract'?{action,revision:flow?.revision??0,template,deliveryDays:normalizeContractDeliveryDays(deliveryDays)}:{action,choices:activeChoices,excludedOpeningIds,additionalItems,newOpenings,...(action==='save'?{catalogSpecificationSelections:normalizeCatalogSpecificationSelections(draftQuotation!,catalogSpecificationSelections,{prune:true,requireComplete:true})}:{}),...(action==='save'&&openingSizeChanges.length?{openingSizeChanges}:{}),discountPercent,revision:flow?.revision??0,confirmed:approved,template,replaceUnsignedContract:replaceContract};
   await api(`/api/sales-flow/${projectId}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
   await reload();
  }catch(e){setError((e as Error).message);}finally{setBusy(false);}
 }
 async function updatePrices(save=false){
  if(busy||!flow||!canUpdatePrices||(save&&!pricePreview))return;
  if(save&&flow.stage==='contract'&&!replaceContract)return;
  setBusy(true);setError('');clearActionError();setApproved(false);
  if(!save){setPreviewLoading(true);setReplaceContract(false);}
  try{
   if(save&&pricePreview){
    await api(`/api/sales-flow/${projectId}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'update-prices',revision:pricePreview.revision,priceKey:pricePreview.priceKey,confirmed:true,replaceUnsignedContract:replaceContract})});
    await reload();
   }else{
    const preview=await api<PricePreview>(`/api/sales-flow/${projectId}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'preview-prices',revision:flow.revision})});
    setPricePreview(preview);
   }
  }catch(cause){
   const message=(cause as Error).message;
   if(pricePreviewConflicts.has(message)){
    setPricePreview(null);setReplaceContract(false);
    try{await reload(message);}catch{setError(message);}
   }else setError(message);
  }finally{setBusy(false);setPreviewLoading(false);}
 }
 async function cancel(){setBusy(true);setError('');try{await reload();setEditing(false);setCatalogSpecificationSelections(shownCatalogSelections);setAddingOpening(false);setAddingFacade(false);}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 return <>
  <Notice error={error}/>
  {flow?.signed_at&&<Notice error={revisionResource.error}/>}
  {flow?.signed_at&&!revisionResource.loading&&!revisionResource.error&&<ContractScopeAddition key={`scope:${flow.revision}:${documentRevisions.map(row=>`${row.id}:${row.revision}`).join(',')}`} projectId={projectId} flow={flow} revisions={documentRevisions} measured={data.openings} catalog={catalog} closed={['cancelled','lost','closed'].includes(data.project.sales_status)} onCreated={updateDocumentRevision}/>}
  {flow?.signed_at&&!revisionResource.loading&&!revisionResource.error&&<SkylightRemovalRevision key={`${flow.revision}:${documentRevisions.map(row=>`${row.id}:${row.revision}`).join(',')}`} projectId={projectId} flow={flow} revisions={documentRevisions} onCreated={updateDocumentRevision}/>}
  {!QUOTATION_DISCOUNTS_ENABLED&&flow?.quotation.discount?.percent===5&&(editing||!!pricePreview)&&<p role="status" className="mb-5 rounded-md border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-900 print:hidden">{term('This saved quotation includes a 5% discount. Saving a revision will remove the discount.')}</p>}
  {needsRevision&&<p role="status" className="mb-5 rounded-md bg-amber-50 p-4 text-sm text-amber-900 print:hidden">{term(waiting?'Additional openings are being measured. Wait for submission before revising the quotation.':'Additional measurements received. Save a quotation revision before approval or contract signing.')}</p>}
  <div className="mb-5 flex flex-wrap gap-3 print:hidden">
   {canEdit&&<button type="button" disabled={busy||!!pricePreview} onClick={addProduct} className={secondary}>{term('+ Add product')}</button>}
   {['ready_for_quotation','quotation_in_progress','quotation_approved','contract_generated'].includes(data.project.sales_status)&&<Link href={`/mini-crm#project-${projectId}`} className={`${secondary} inline-flex`}>{term('Add more openings')}</Link>}
  </div>
   {data.openings.some(o=>o.opening_type==='Curtain Wall')&&<Link href={`/initial-measurements/${projectId}`} className="block min-h-11 text-sm font-semibold text-blue-700 underline print:hidden">{term('View Curtain Wall photos and notes')}</Link>}
  {editing&&canEdit?<fieldset disabled={busy} className="min-w-0 space-y-5 print:hidden">
   <div className="rounded-md bg-blue-50 p-4 text-sm leading-6 text-blue-900">
    <p>{flow?term('Editing revision {current}. Saving creates revision {next} and requires new client approval.',{current:formatNumber(flow.quotation.version??1),next:formatNumber((flow.quotation.version??1)+1)}):term("Alumex is selected by default. Choose the specifications requested by the client.")}</p>
    <p>{term("Catalog rates apply unless you set an Alumex system rate for this quotation. Review the new total before saving.")}</p>
   </div>
   <section aria-label={term('Group prices')} className={`${card} space-y-4`}>
    <div><h2 className="font-semibold">{term('Group prices')}</h2><p className="mt-2 text-sm leading-6 text-slate-600">{term('Set one rate for all matching items in this quotation. Glass, accessories and quantities stay the same.')}</p><p className="mt-1 text-xs leading-5 text-slate-600">{term('Sliding prices apply to all Alumex sliding windows and doors. Hinged prices apply to all Alumex hinged windows and doors. Curtain Wall includes measured walls and its facade service.')}</p></div>
    <div className="grid gap-5 md:grid-cols-3">{rateGroups.map(group=>{
     const label=group.id==='sliding'?'Sliding system (windows & doors) (IQD / m²)':group.id==='hinged'?'Hinged system (windows & doors) (IQD / m²)':'Curtain Wall (IQD / m²)';
     const applyLabel=group.id==='sliding'?'Apply sliding system price':group.id==='hinged'?'Apply hinged system price':'Apply curtain wall price';
     const value=groupRateInputs[group.id]??(group.rate===undefined?'':String(group.rate));
     const invalid=value!==''&&(!Number.isSafeInteger(Number(value))||Number(value)<group.minimum);
     const pending=(groupRateInputs[group.id]?.trim()??'')!=='';
     const applied=groupRateInputs[group.id]===undefined&&appliedGroupRates[group.id]?.rate===group.rate
      &&appliedGroupRates[group.id]?.members===JSON.stringify([group.openingIds,group.additionalItemIds]);
     return <div key={group.id} className="min-w-0 rounded-md border border-slate-200 bg-slate-50 p-4">
      <label className="block text-sm font-medium" htmlFor={`quotation-group-rate-${group.id}`}>{term(label)}</label>
      <p className="mt-2 text-xs text-slate-600">{group.count?term('{count} quotation items',{count:formatNumber(group.count)}):term('No matching items')}</p>
      <input id={`quotation-group-rate-${group.id}`} aria-label={term(label)} aria-describedby={`quotation-group-rate-help-${group.id}`} aria-invalid={invalid} type="number" inputMode="numeric" min={group.minimum} step={1} disabled={!group.count} value={value} placeholder={term(group.count?'Different prices':'No matching items')} onChange={event=>setGroupRateInputs(inputs=>({...inputs,[group.id]:event.target.value}))} onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();if(!invalid)applyGroupRate(group.id,value);}}} className={field}/>
      <p id={`quotation-group-rate-help-${group.id}`} className="mt-2 text-xs leading-5 text-slate-600">{term('Enter any positive price in whole IQD. Applies to this quotation only.')}</p>
      <button type="button" aria-label={term(applyLabel)} disabled={!group.count||!value.trim()||invalid} onClick={()=>applyGroupRate(group.id,value)} className={`mt-3 min-h-12 w-full rounded-md border px-4 py-3 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-100 disabled:text-slate-400 ${applied?'border-green-300 bg-green-50 text-green-900 hover:bg-green-100 active:bg-green-200':'border-blue-600 bg-blue-600 text-white hover:bg-blue-700 active:bg-blue-800'}`}>{term(applied?'Applied to draft':'Apply to all')}</button>
      {pending?<p role="status" className="mt-2 text-xs leading-5 text-amber-800">{term('Price not applied yet. Click Apply to all.')}</p>:applied?<p role="status" className="mt-2 text-xs leading-5 text-green-800">{term('Applied {rate} IQD / m² to {count} items. Save the quotation to keep this price.',{rate:formatNumber(group.rate!),count:formatNumber(group.count)})}</p>:null}
     </div>;
    })}</div>
    <div className="flex flex-col gap-4 rounded-md border border-blue-100 bg-blue-50 p-4 sm:flex-row sm:items-center sm:justify-between">
     <div className="min-w-0"><p className="text-sm font-medium text-slate-700">{term('Draft quotation total')}</p><p aria-label={term('Group prices draft total')} className="mt-1 break-words text-xl font-semibold text-slate-950">{draftQuotation?quotationTotal(draftQuotation):term('Complete selections')}</p><p className="mt-2 max-w-xl text-xs leading-5 text-slate-600">{term('Group prices apply to this quotation only. Save the revised quotation to keep these changes.')}</p></div>
     <button type="button" onClick={reviewQuotation} className={`${button} shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700`}>{term('Review and save quotation')}</button>
    </div>
   </section>
   {!!openings.length&&<OpeningSellingLegend discountPercent={discountPercent}/>}
   {openings.map(opening=>{
    const index=allOpenings.findIndex(row=>row.id===opening.id);
    const choice=choices.find(row=>row.openingId===opening.id)!;
    if(opening.opening_type==='Skylight'){
     const isNew=newOpenings.some(row=>row.id===opening.id);
     const quantity=opening.quantity??1;
     return <section key={opening.id} data-opening-id={opening.id} className={`${card} quotation-opening`} aria-label={term('Opening {number}',{number:formatNumber(index+1)})}>
      <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="font-semibold">{term('Opening {number}',{number:formatNumber(index+1)})} · {term('Skylight')}</h2><button type="button" disabled={!!editingSizeId} aria-label={term('Remove opening {number} from quotation',{number:formatNumber(index+1)})} className="min-h-11 rounded-md px-3 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700" onClick={()=>removeOpening(opening)}>{term('Remove from quotation')}</button></div>
      <p className="mt-2 text-sm text-slate-600">{term('Floor')} {term(opening.floor)} · {term(opening.room)} · {formatNumber(opening.width)} × {formatNumber(opening.height)} {term('cm')} · {term('Quantity')}: {formatNumber(quantity)}{isNew?` · ${term('Not saved yet')}`:''}</p>
      <p className="mt-5 text-sm font-semibold text-slate-900">{term('Skylight total: TBD')}</p>
      <p className="mt-2 text-sm leading-6 text-slate-600">{term('The engineer prepares a separate skylight quotation. Skylight prices stay TBD in this quotation.')}</p>
      {flow&&<Link href={skylightQuotationPath} className="mt-2 inline-flex min-h-11 items-center text-sm font-semibold text-blue-800 underline">{term('View skylight quotation')}</Link>}
      {flow?.quotation.lines.some(line=>line.opening.id===opening.id) ? <Link href={`/skylight?projectId=${projectId}&openingId=${opening.id}`} className="mt-2 inline-flex min-h-11 items-center text-sm font-semibold text-blue-800 underline">{term('Open this skylight calculation')}</Link> : <p className="mt-2 text-xs leading-5 text-slate-600">{term('Save the quotation with a TBD skylight price to request an engineer calculation.')}</p>}
     </section>;
    }
    const system=catalog.find(p=>p.id===choice.systemId);
    const modelOptions=alumexSystemModelOptions(opening,system);
    const editableAlumexRate=!!system&&isAlumexSqmSystem(system);
    const editableCurtainRate=opening.opening_type==='Curtain Wall'&&isQuotationCurtainRateEditable(system);
    const editableRate=isQuotationProductRateEditable(system);
    const effectiveChoice=effectiveChoices.find(row=>row.openingId===opening.id)??choice;
    const systemRate=effectiveChoice.systemRate??Number(system?.unit_price);
    const isNew=newOpenings.some(o=>o.id===opening.id);
    const originalOpening=data.openings.find(row=>row.id===opening.id);
    const sizeChange=openingSizeChanges.find(change=>change.openingId===opening.id);
    const relatedSizeChange=openingSizeChanges.find(change=>change.openingId===opening.id||change.splitOpeningId===opening.id);
    const effectiveLine=relatedSizeChange?draftQuotation?.lines.find(line=>line.opening.id===opening.id):undefined;
    const currentSizePreview=draftQuotation?{quotationTotal:draftQuotation.total,openingTotal:draftQuotation.lines.filter(line=>line.opening.id===opening.id||line.opening.id===sizeChange?.splitOpeningId).reduce((total,line)=>total+line.total,0)}:undefined;
    const area=measuredOpeningArea(opening);
    const billableArea=system?.unit==='sqm'?billableOpeningArea(opening,system)*(opening.quantity??1):undefined;
    const band=editableAlumexRate?openingSellingBand(area,discountedSystemRate(systemRate,discountPercent),opening):undefined;
    const louver=opening.opening_type==='Louver'||!!system&&isLouver(system);
    const subframeEligible=supportsOpeningSubframe(opening);
    let subframe:ReturnType<typeof openingSubframeCharge>|undefined;
    if(subframeEligible&&choice.hasSubframe){try{subframe=openingSubframeCharge(opening,choice.subframeRate);}catch{/* Measurement validation is shown beside the quotation total. */}}
    const minimumApplied=billableOpeningArea(opening,system)>area&&[choice.systemId,choice.glassId,...choice.extras.map(extra=>extra.id)].some(id=>catalog.some(item=>item.id===id&&item.unit==='sqm'&&!isRollerShutter(item)));
    return <section key={opening.id} data-area-band={band} data-opening-id={opening.id} className={`${card} quotation-opening${band?` opening-area-${band}`:''}`} aria-label={term('Opening {number}',{number:formatNumber(index+1)})}>
     <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="font-semibold">{term('Opening {number}',{number:formatNumber(index+1)})} · {term(opening.opening_type)} {opening.opening_direction?term(opening.opening_direction):''}{opening.has_arch?` · ${term('Arch')}`:''}</h2>{editableAlumexRate?<OpeningAreaBadge area={area} rate={systemRate} opening={opening} discountPercent={discountPercent} showArea={false}/>:billableArea!==undefined?<span className="text-xs text-slate-600">{term('Billable area: {area} m²',{area:formatNumber(billableArea,4)})}</span>:null}<div className="flex flex-wrap gap-2">{originalOpening&&<button id={`quotation-edit-size-${opening.id}`} type="button" disabled={needsRevision||!!editingSizeId&&editingSizeId!==opening.id||addingOpening||addingFacade||openingSizeChanges.length>=100&&!sizeChange} aria-label={term('Edit size of opening {number}',{number:formatNumber(index+1)})} aria-expanded={editingSizeId===opening.id} aria-controls={`quotation-size-editor-${opening.id}`} className={`${secondary} focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700`} onClick={()=>{setEditingSizeId(opening.id);setError('');clearActionError();}}>{term('Edit size')}</button>}<button type="button" disabled={!!editingSizeId||!!relatedSizeChange} aria-label={term('Remove opening {number} from quotation',{number:formatNumber(index+1)})} className="min-h-11 rounded-md px-3 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700" onClick={()=>removeOpening(opening)}>{term('Remove from quotation')}</button></div></div>
     <p className="mt-2 text-sm text-slate-500">{term("Floor")} {term(opening.floor)} · {opening.work_area==='internal'?`${term('Internal works')} · ${term(opening.room)}`:term(opening.room)} · {formatNumber(opening.width)} × {formatNumber(opening.height)} {term("cm")} · {term("Quantity")}: {formatNumber(opening.quantity??1)}{isNew?` · ${term('Not saved yet')}`:''}</p>
     {sizeChange&&<div className="mt-4 rounded-md border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-950"><p className="font-semibold">{term('Size change pending')}</p><p className="mt-1"><bdi dir="ltr">{formatNumber(sizeChange.previousWidth)} × {formatNumber(sizeChange.previousHeight)} → {formatNumber(sizeChange.width)} × {formatNumber(sizeChange.height)}</bdi> {term('cm')} · {term('Openings affected: {count}',{count:formatNumber(sizeChange.quantity)})}</p><p className="mt-2 text-xs">{term('Save the quotation to keep this change. Undo the size change before removing this opening.')}</p><button type="button" disabled={!!editingSizeId} className="mt-2 min-h-11 rounded-md px-3 font-semibold underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-800 disabled:opacity-50" aria-label={term('Undo size change for opening {number}',{number:formatNumber(index+1)})} onClick={()=>undoSize(opening.id)}>{term('Undo size change')}</button></div>}
     {!originalOpening&&relatedSizeChange&&<p className="mt-3 text-sm font-medium text-amber-900">{term('Separate entry for the resized openings. Save the quotation to keep this change.')}</p>}
     {originalOpening&&editingSizeId===opening.id&&<div id={`quotation-size-editor-${opening.id}`}><OpeningSizeEditor key={opening.id} opening={originalOpening} change={sizeChange} currentPreview={currentSizePreview} preview={previewSize} onApply={applySize} onCancel={closeSizeEditor}/></div>}
     {minimumApplied&&<p className="mt-2 text-xs text-slate-600">{term(louver?'Louver pricing uses a minimum of 100 cm for each dimension. Actual dimensions are unchanged.':'Minimum billable area: 1 m² per window.')} {term('Billable area: {area} m²',{area:formatNumber(billableOpeningArea(opening,system)*(opening.quantity??1),4)})}</p>}
     <div className="mt-5 grid gap-4 sm:grid-cols-2">
      <label className="text-sm">{term("System / product")}<select aria-label={term("System / product")} value={choice.systemId} onChange={event=>{
       const systemId=event.target.value;
       const allowedModels=alumexSystemModelOptions(opening,catalog.find(product=>product.id===systemId));
       edit(opening.id,{systemId,systemRate:undefined,glassId:'',glassRate:undefined,extras:[],systemModel:choice.systemModel&&allowedModels.includes(choice.systemModel)?choice.systemModel:undefined});
      }} className={field}><option value="">{term("Choose system")}</option>{systemOptions(opening,catalog).map(p=><option key={p.id} value={p.id}>{term(p.name)} · {rateLabel(p,effectiveLine?.system.id===p.id?effectiveLine.system.rate:p.unit_price)}</option>)}</select></label>
      <label className="text-sm">{term("Glass")}<select aria-label={term("Glass")} value={choice.glassId} onChange={e=>edit(opening.id,{glassId:e.target.value,glassRate:undefined,extras:choice.extras.filter(x=>x.id!==e.target.value)})} className={field}><option value="">{term("Standard glass included")}</option>{glassOptions(opening,catalog,choice.systemId).map(p=><option key={p.id} value={p.id}>{term(p.name)} · {rateLabel(p,choice.glassRate??(effectiveLine?.glass?.id===p.id?effectiveLine.glass.rate:p.unit_price))}</option>)}</select></label>
      {!!modelOptions.length&&<div className="sm:col-span-2"><AlumexSystemModelField options={modelOptions} value={choice.systemModel} onChange={value=>edit(opening.id,{systemModel:value})}/></div>}
      {opening.opening_type==='Curtain Wall'&&<div className="sm:col-span-2"><CurtainWallGlassTypeField value={choice.curtainWallGlassType} onChange={value=>edit(opening.id,{curtainWallGlassType:value})}/></div>}
      {editableRate&&<QuotationUnitPriceField label={term(editableCurtainRate?'Curtain Wall rate (IQD / m²)':system?.unit==='sqm'?'Quotation system rate (IQD / m²)':'Quotation product unit price')} value={systemRate} unit={system?.unit??'sqm'} onChange={systemRate=>edit(opening.id,{systemRate})}/>}
      {choice.glassId&&<QuotationUnitPriceField label={term('Glass unit price')} value={choice.glassRate??catalog.find(product=>product.id===choice.glassId)?.unit_price} unit={catalog.find(product=>product.id===choice.glassId)?.unit??'sqm'} onChange={glassRate=>edit(opening.id,{glassRate})}/>}
     </div>
     {choice.hasCurtainWallArch&&<div className="mt-5"><QuotationUnitPriceField label={term('Curtain Wall Arch unit price')} value={choice.curtainWallArchRate??CURTAIN_WALL_ARCH_PRICE} unit="item" onChange={curtainWallArchRate=>edit(opening.id,{curtainWallArchRate})}/></div>}
     {subframeEligible&&<div className="mt-5 rounded-md border border-slate-200 bg-slate-50 p-4">
      <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-semibold text-slate-900"><input type="checkbox" checked={choice.hasSubframe??false} onChange={event=>edit(opening.id,{hasSubframe:event.target.checked,...(!event.target.checked?{subframeRate:undefined}:{}),extras:choice.extras.filter(extra=>{const product=catalog.find(product=>product.id===extra.id);return !product||!isSubframe(product);})})} aria-describedby={`subframe-help-${opening.id}`} className="size-5 shrink-0 accent-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"/>{term('With subframe')}</label>
      <p id={`subframe-help-${opening.id}`} className="mt-1 text-xs leading-5 text-slate-600">{term('Calculated from the actual opening perimeter at {rate} per metre.',{rate:formatMoney(choice.subframeRate??OPENING_SUBFRAME_RATE)})}</p>
      {choice.hasSubframe&&<div className="mt-3"><QuotationUnitPriceField label={term('Subframe unit price')} value={choice.subframeRate??OPENING_SUBFRAME_RATE} unit="meter" onChange={subframeRate=>edit(opening.id,{subframeRate})}/></div>}
      {subframe&&<div className="mt-3 space-y-1 text-sm tabular-nums"><p className="text-slate-600">{term('Subframe length per opening: {length} m',{length:formatNumber(subframe.quantity/(opening.quantity??1),4)})}</p><p className="font-semibold text-slate-900">{term('Subframe total: {length} m × {rate} / m = {total}',{length:formatNumber(subframe.quantity,4),rate:formatMoney(subframe.rate),total:formatMoney(subframe.total)})}</p></div>}
     </div>}
     {(opening.quantity??1)>1&&<p className="mt-3 text-xs text-slate-600">{term('Specifications and add-on quantities apply to each identical opening. Area and totals include all openings.')}</p>}
     {opening.has_roller_shutter&&<div className="mt-5 rounded-md border border-blue-200 bg-blue-50 p-4">
      <p className="mb-3 text-sm font-semibold text-blue-900">{term('Roller shutter requested for this window')}</p>
      <label className="block text-sm">{term('Roller shutter type')}<select aria-label={term('Roller shutter type')} value={choice.extras.find(e=>catalog.some(p=>p.id===e.id&&isRollerShutter(p)))?.id??''} className={field} onChange={event=>edit(opening.id,{extras:[...choice.extras.filter(e=>!catalog.some(p=>p.id===e.id&&(isRollerShutter(p)||(!event.target.value&&isShutterBox(p))))),...(event.target.value?[{id:event.target.value,quantity:1}]:[])]})}>
       <option value="">{term('Choose roller shutter type')}</option>{addonOptions(opening,catalog,choice.systemId).filter(isRollerShutter).map(p=><option key={p.id} value={p.id}>{term(p.name)} · {rateLabel(p,effectiveLine?.extras.find(extra=>extra.id===p.id)?.rate??p.unit_price)}</option>)}
      </select></label>
     </div>}
     <div className="mt-5"><label className="text-sm">{term("Add an extra")}<select aria-label={term("Add an extra")} value="" onChange={e=>{if(e.target.value)edit(opening.id,{extras:[...choice.extras,{id:e.target.value,quantity:1}]});}} className={field}><option value="">{term("Choose add-on")}</option>{addonOptions(opening,catalog,choice.systemId).filter(p=>(!subframeEligible||!isSubframe(p))&&p.id!==choice.systemId&&p.id!==choice.glassId&&!choice.extras.some(e=>e.id===p.id)&&(!isShutterBox(p)||choice.extras.some(e=>catalog.some(c=>c.id===e.id&&isRollerShutter(c))))&&(!isRollerShutter(p)||!choice.extras.some(e=>catalog.some(c=>c.id===e.id&&isRollerShutter(c))))).map(p=><option key={p.id} value={p.id}>{term(p.name)} · {rateLabel(p)}</option>)}</select></label>
      {choice.extras.map(extra=>{const p=catalog.find(p=>p.id===extra.id);const extraRate=extra.unitRate??effectiveLine?.extras.find(charge=>charge.id===extra.id)?.rate??p?.unit_price;const maximumMotorPrice=Math.floor(Number.MAX_SAFE_INTEGER/(opening.quantity??1));const invalidMotorPrice=p&&isRollerShutter(p)&&(!Number.isSafeInteger(extra.motorPrice)||(extra.motorPrice??0)<1||(extra.motorPrice??0)>maximumMotorPrice);return <div key={extra.id} className="mt-3 flex flex-wrap items-center gap-3 rounded-md bg-slate-50 p-3">
       <span className="w-full min-w-0 text-sm sm:w-auto sm:flex-1">{term(p?.name??'Unavailable item')}{p&&isRollerShutter(p)?<span className="block text-xs text-slate-500">{term('Shutter area: {area} m² · {price} per m²',{area:formatNumber(area*(opening.quantity??1)),price:formatMoney(extraRate??p.unit_price)})}</span>:p?.unit==='sqm'&&<span className="block text-xs text-slate-500">{term(minimumApplied?'Uses this opening’s billable area':'Uses this opening’s area')}</span>}</span>
       {p&&isShutterBox(p)&&<p className="w-full text-xs text-slate-500">{term('Optional with roller shutters when the structure has no concealed shutter recess.')}</p>}
       {p&&<div className="w-full"><QuotationUnitPriceField label={term('Unit price for {name}',{name:term(p.name)})} value={extraRate} unit={p.unit} onChange={unitRate=>edit(opening.id,{extras:choice.extras.map(item=>item.id===extra.id?{...item,unitRate}:item)})}/></div>}
       {p?.unit!=='sqm'&&(!p||!isRollerShutter(p))&&<label className="text-xs">{term(quantityLabel(p?.unit))}<input aria-label={term('{name} quantity',{name:term(p?.name)})} type="number" min={p?.unit==='item'?1:0.01} max="1000000" step={p?.unit==='item'?1:0.01} value={extra.quantity||''} className={`${field} max-w-28`} onChange={e=>edit(opening.id,{extras:choice.extras.map(x=>x.id===extra.id?{...x,quantity:Number(e.target.value)}:x)})}/></label>}
       <button type="button" className="min-h-11 px-3 text-sm text-red-700" onClick={()=>edit(opening.id,{extras:choice.extras.filter(x=>x.id!==extra.id&&!(p&&isRollerShutter(p)&&catalog.some(c=>c.id===x.id&&isShutterBox(c))))})}>{term("Remove")}</button>
       {p&&isRollerShutter(p)&&<div className="w-full border-t border-slate-200 pt-3">
        <label className="block text-sm font-medium">{term('Motor price (IQD per motor)')}<input aria-label={term('Motor price (IQD per motor)')} aria-describedby={`motor-price-help-${opening.id}-${extra.id}`} aria-invalid={invalidMotorPrice} required type="number" inputMode="numeric" min={1} max={maximumMotorPrice} step={1} value={extra.motorPrice??''} onChange={event=>edit(opening.id,{extras:choice.extras.map(item=>item.id===extra.id?{...item,motorPrice:event.target.value===''?undefined:Number(event.target.value)}:item)})} className={`${field} block sm:max-w-xs`}/></label>
        <p id={`motor-price-help-${opening.id}-${extra.id}`} className="mt-2 text-xs leading-5 text-slate-600">{term('All roller shutters are motorized. Enter the motor price manually based on shutter weight. One motor is charged per opening.')}</p>
        {(opening.quantity??1)>1&&Number.isSafeInteger(extra.motorPrice)&&(extra.motorPrice??0)>0&&!invalidMotorPrice&&<p className="mt-1 text-xs font-medium text-slate-700">{term('Motor total: {count} × {price} = {total}',{count:formatNumber(opening.quantity??1),price:formatMoney(extra.motorPrice??0),total:formatMoney((extra.motorPrice??0)*(opening.quantity??1))})}</p>}
       </div>}
      </div>;})}
     </div>
    </section>;
   })}
   {removedOpenings.length>0&&<section aria-label={term('Removed from this quotation')} className={`${card} border-amber-200 bg-amber-50`}>
    <h2 className="font-semibold text-slate-900">{term('Removed from this quotation')}</h2>
    <p className="mt-2 text-sm leading-6 text-slate-700">{term('Original measurements are kept. Removal applies when you save this quotation.')}</p>
    <ul className="mt-3 divide-y divide-amber-200">{removedOpenings.map(opening=>{
     const number=formatNumber(allOpenings.findIndex(row=>row.id===opening.id)+1);
     return <li key={opening.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><div className="min-w-0 text-sm"><p className="font-semibold">{term('Opening {number}',{number})} · {term(opening.opening_type)}</p><p className="mt-1 break-words text-slate-600">{term(opening.floor)} · {term(opening.room)} · {formatNumber(opening.width)} × {formatNumber(opening.height)} {term('cm')}</p></div><button type="button" className={secondary} onClick={()=>restoreOpening(opening.id)}>{term('Restore opening {number}',{number})}</button></li>;
    })}</ul>
   </section>}
   {openings.some(o=>o.opening_type==='Skylight')&&<div className="rounded-lg bg-blue-50 p-4 text-sm leading-6"><p>{term('The engineer prepares a separate skylight quotation. Skylight prices stay TBD in this quotation.')} <Link href={`/initial-measurements/${projectId}`} className="font-semibold underline">{term('View skylight photos and drawings')}</Link></p>{flow&&<Link href={skylightQuotationPath} className="mt-2 inline-flex min-h-11 items-center font-semibold underline">{term('View skylight quotation')}</Link>}<ul className="mt-2 space-y-1">{flow?.quotation.lines.filter(line=>line.opening.opening_type==='Skylight').map(line=><li key={line.opening.id}><Link href={`/skylight?projectId=${projectId}&openingId=${line.opening.id}`} className="inline-flex min-h-11 items-center font-semibold underline">{term('Open this skylight calculation')} · {term(line.opening.floor)} · {term(line.opening.room)}</Link></li>)}</ul></div>}
   {addingOpening?<QuotationOpeningForm onAdd={addOpening} onCancel={()=>setAddingOpening(false)}/>:<button type="button" disabled={newOpenings.length>=100||addingFacade||!!editingSizeId} onClick={()=>setAddingOpening(true)} className={secondary}>{term("+ Add opening")}</button>}
   {(data.project.building_type==='commercial_building'||facades.length>0)&&<section className={card} aria-label={term('Recorded facade dimensions')}>
    <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="font-semibold">{term('Recorded facade dimensions')}</h2>{!addingFacade&&<button type="button" disabled={newOpenings.length>=100||facades.length>=1000||addingOpening||!!editingSizeId} onClick={()=>setAddingFacade(true)} className={secondary}>{term('+ Add facade')}</button>}</div>
    {!!facades.length&&<table className="mt-3 w-full table-fixed text-start text-sm"><thead><tr>{['Facade','Width (cm)','Length (cm)'].map(label=><th key={label} className="py-2 text-start">{term(label)}</th>)}<th className="w-14"><span className="sr-only">{term('Actions')}</span></th></tr></thead><tbody>{facades.map(facade=>{
     const isNew=newOpenings.some(opening=>opening.id===facade.id);
     return <tr key={facade.id} className="border-t border-slate-200"><th scope="row" className="break-words py-3 text-start">{term('Facade {number}',{number:String(facade.facade_number)})}{isNew&&<span className="block text-xs font-normal text-slate-500">{term('Not saved yet')}</span>}</th><td className="break-words">{formatNumber(facade.width)}</td><td className="break-words">{formatNumber(facade.height)}</td><td>{isNew&&<button type="button" aria-label={term('Remove new facade {number}',{number:String(facade.facade_number)})} className="min-h-11 px-1 text-xs font-semibold text-red-700" onClick={()=>setNewOpenings(rows=>rows.filter(opening=>opening.id!==facade.id))}>{term('Remove')}</button>}</td></tr>;
    })}</tbody></table>}
    {addingFacade&&<QuotationFacadeForm facades={facades} onAdd={addFacade} onCancel={()=>setAddingFacade(false)}/>}
    <p className="mt-3 text-sm leading-6 text-slate-600">{term(newOpenings.some(opening=>opening.structuralType==='Facade')?'To include new facades in a service price, use its Use recorded facade dimensions button below.':'Choose a facade service below to price the recorded areas.')}</p>
    {['new_lead','ready_for_quotation'].includes(data.project.sales_status??'')&&!data.project.additional_openings_state&&<Link href={`/initial-measurements/${projectId}`} className="mt-2 inline-flex min-h-11 items-center text-sm font-semibold text-blue-700 underline print:hidden">{term('Review measurements')}</Link>}
   </section>}
   <StandaloneItems recordedAreas={recordedFacadeAreas(measured)} focusRequest={productPickerRequest} items={additionalItems} catalog={catalog} onChange={setAdditionalItems} pricingPolicy={pricingPolicy}/>
   {draftQuotation&&<QuotationCatalogSheetSelector quote={draftQuotation} selections={catalogSpecificationSelections} onChange={setCatalogSpecificationSelections}/>}
   <div id={`quotation-save-${projectId}`} tabIndex={-1} role="region" aria-label={term('Save quotation')} className={`${card} scroll-mt-5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700`}>
    <div className="flex flex-wrap justify-between gap-3"><div><p className="text-sm font-semibold">{flow?term("Revised total"):term("Quotation total")}</p>{flow&&<p className="mt-1 text-xs text-slate-500">{term("Currently saved:")} {quotationTotal(flow.quotation)}</p>}</div><p className="text-xl font-semibold" aria-label={term("Draft total")}>{draftQuotation?quotationTotal(draftQuotation):term("Complete selections")}</p></div>
    {draftQuotation&&hasPendingSkylightPrices(draftQuotation)&&<p className="mt-3 text-sm text-slate-600">{term('Skylight prices marked TBD are not included in the total.')}</p>}
    {draftQuotation&&hasPendingQuantityItems(draftQuotation)&&<p className="mt-3 text-sm text-slate-600">{term('Services with TBD quantities are not included in the total.')}</p>}
    {pricingError&&<p role="status" className="mt-3 text-sm text-amber-800">{errorMessage(pricingError)}</p>}
    {unreviewedCatalogProducts.length>0&&<p role="status" className="mt-3 text-sm text-amber-800">{locale==='ar'?'اختر ورقة الكتالوج المناسبة لكل منتج، أو حدد عدم توفر ورقة مطابقة، قبل حفظ عرض السعر.':'Choose the matching catalog sheet for each product, or mark that no matching sheet is available, before saving.'}</p>}
    {hasUnappliedGroupRates&&<p role="status" className="mt-3 text-sm text-amber-800">{term('Apply the group prices or clear those fields before saving.')}</p>}
    {flow?.stage==='contract'&&<label className="mt-5 flex items-start gap-3 rounded-md bg-amber-50 p-4 text-sm leading-6 text-amber-900"><input type="checkbox" checked={replaceContract} onChange={e=>setReplaceContract(e.target.checked)} className="mt-1"/>{term("Replace the unsigned contract. The previous document will be kept in history, and the revised quotation must be approved before a new contract can be generated.")}</label>}
    {!!openingSizeChanges.length&&<p role="status" className="mt-3 text-sm leading-6 text-amber-900">{term('Saving also updates the current opening dimensions. Previous measurements and documents remain in history, and client approval is required again.')}</p>}
    <div className="mt-5 flex flex-wrap gap-3"><button disabled={draftTotal===undefined||hasUnappliedGroupRates||unreviewedCatalogProducts.length>0||addingOpening||addingFacade||!!editingSizeId||(flow?.stage==='contract'&&!replaceContract)} onClick={()=>void act('save')} className={button}>{busy?term("Saving…"):flow?term("Save revised quotation"):term("Generate quotation")}</button>{flow&&<button className={secondary} onClick={()=>void cancel()}>{term("Cancel changes")}</button>}</div>
    {(addingOpening||addingFacade)&&<p className="mt-3 text-sm text-slate-500">{term(addingFacade?'Add or cancel the facade form before saving.':'Add or cancel the opening form before saving.')}</p>}
    {editingSizeId&&<p className="mt-3 text-sm text-slate-600">{term('Apply or cancel the size edit before saving the quotation.')}</p>}
   </div>
  </fieldset>:null}
  {flow&&<section className="mt-6">
   {!editing&&missingCatalogSheets.length>0&&<p role="status" className="mb-5 rounded-md border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-900 print:hidden">{locale==='ar'?'لم تُرفق ورقة مواصفات وصورة من الكتالوج لهذه المنتجات: ':'Catalog specifications and product images are not attached for: '}{missingCatalogSheets.map(product=>term(product.name)+(product.systemModel?` · ${product.systemModel}`:'')).join('، ')}.{canEdit&&!archived?' '+(locale==='ar'?'افتح تعديل عرض السعر لاختيار أوراق الكتالوج المطابقة.':'Open Edit quotation to choose the matching catalog sheets.'):''}</p>}
   {!editing&&<div className="mb-5 flex flex-wrap items-end justify-between gap-3 print:hidden">
    <label className="min-w-0 text-sm">{term("Quotation version")}<select disabled={busy||!!pricePreview} aria-label={term("Quotation version")} value={viewVersion} onChange={e=>{setViewVersion(e.target.value);setApproved(false);setDiscountPercent(QUOTATION_DISCOUNTS_ENABLED?flow.quotation.discount?.percent??0:0);setReplaceContract(false);}} className={field}><option value="current">{term('Revision {number} · Current',{number:formatNumber(documentReferenceCopy(data.project,flow.quotation.referenceCopy,flow.quotation.version??1))})}</option>{documentRevisions.filter(row=>['skylight_removal','scope_addition'].includes(row.revision_reason??'')).map(row=><option key={row.id} value={`document-${row.id}`}>{term('Quotation amendment {number}',{number:formatNumber(contractReferenceCopy(row.contract,row.document_revision))})} · {term(row.superseded_at?'Superseded revision':row.status==='signed'?'Signed':row.status==='approved'?'Approved · Awaiting signature':'Awaiting approval')}</option>)}{data.history?.map(h=><option key={h.version} value={h.version}>{term('Revision {number} · Superseded',{number:formatNumber(documentReferenceCopy(data.project,h.quotation.referenceCopy,h.version))})}</option>)}</select></label>
    {canEdit?<div className="flex flex-wrap gap-3"><button disabled={busy||!!pricePreview} className={button} onClick={()=>{clearActionError();setEditing(true);setViewVersion('current');setApproved(false);}}>{term("Edit quotation")}</button>{canUpdatePrices&&<button disabled={busy||!!pricePreview||discountChanged} className={secondary} onClick={()=>void updatePrices()}>{term(previewLoading?'Loading prices…':'Update prices')}</button>}</div>:waiting?null:<p className="text-sm text-slate-600">{term("Signed contract · Quotation locked")}</p>}
   </div>}
   {sellingSuggestion&&suggestedPricing&&<div className={suggestionHidden?'mb-5 print:hidden':'mb-5 rounded-lg border border-green-200 bg-green-50 p-4 sm:p-5 print:hidden'}>
    <div className="flex flex-wrap items-center justify-between gap-3">
     {!suggestionHidden&&<h2 className="font-semibold text-slate-900">{term('Suggested average system rate')}</h2>}
     <button type="button" aria-expanded={!suggestionHidden} aria-controls={`quotation-suggestion-${projectId}`} onClick={toggleSuggestion} className={suggestionHidden?secondary:'min-h-11 shrink-0 rounded-md px-3 text-sm font-semibold text-green-900 underline underline-offset-4 hover:bg-green-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green-700'}>{term(suggestionHidden?'Show suggestion':'Hide suggestion')}</button>
    </div>
    <section id={`quotation-suggestion-${projectId}`} aria-label={term('Suggested average system rate')} hidden={suggestionHidden}>
    <p className="mt-2 text-2xl font-semibold text-green-900">{formatMoney(suggestedPricing.rate)} / {term('m²')}</p>
    {discountPercent===5&&<p className="mt-1 text-xs text-green-900">{term('Suggested prices before discount')}</p>}
    <p className="mt-1 text-xs text-green-900">{term('Approximate average; each opening keeps its own rate.')}</p>
    <p className="mt-2 text-sm leading-6 text-slate-700">{term('Each opening uses its own target rate. The overall rate is the area-weighted average, including quantities. Glass and add-ons are priced separately.')}</p>
    <p className="mt-1 text-xs leading-5 text-slate-600">{term('Based on {area} m² billable area across {count} Alumex openings.',{area:formatNumber(suggestedPricing.billableArea,4),count:formatNumber(suggestedPricing.openingCount)})}</p>
    <p className="mt-1 text-xs leading-5 text-slate-600">{term('Average system rate = system total ÷ billable area.')}</p>
    {sellingSuggestion.allGreen?<p role="status" className="mt-3 text-sm font-semibold text-green-900">{term('All Alumex openings meet their selling targets.')}</p>:<>
     {suggestedQuotation&&<p className="mt-3 text-sm text-slate-700">{term('Suggested quotation total')}: <strong>{quotationTotal(suggestedQuotation)}</strong></p>}
     {sellingSuggestion.canApply?<p className="mt-2 text-xs leading-5 text-slate-600">{term('Review the suggested opening prices and save a revision to apply them.')}</p>:<p role="status" className="mt-3 text-sm text-amber-900">{term('Review the opening measurements and prices before applying this suggestion.')}</p>}
     <button type="button" disabled={busy||addingOpening||!sellingSuggestion.canApply} className={`${button} mt-4`} onClick={applySuggestedRate}>{term('Apply suggested opening prices')}</button>
    </>}
    </section>
   </div>}
   {pricePreview&&!editing&&<section aria-label={term('Update quotation prices')} className="mb-5 rounded-lg border border-blue-200 bg-blue-50 p-4 sm:p-5 print:hidden">
    <h2 className="text-base font-semibold text-slate-900">{term('Update quotation prices')}</h2>
    <p className="mt-2 text-sm leading-6 text-slate-700">{term('Update prices for this quotation only. Quantities and specifications stay unchanged.')}</p>
    <dl className="mt-4 grid grid-cols-2 gap-4 rounded-md border border-blue-100 bg-white p-4"><div><dt className="text-xs text-slate-600">{term('Current total')}</dt><dd className="mt-1 break-words text-base font-semibold text-slate-900">{quotationTotal(flow.quotation)}</dd></div><div><dt className="text-xs text-slate-600">{term('Updated total')}</dt><dd className="mt-1 break-words text-base font-semibold text-blue-800">{quotationTotal(pricePreview.quotation)}</dd></div></dl>
    <p className="mt-3 text-xs leading-5 text-slate-600">{term('Saving creates a new revision and requires new client approval. Previous documents remain in history.')}</p>
    {flow.stage==='contract'&&<label className="mt-4 flex items-start gap-3 rounded-md bg-amber-50 p-4 text-sm leading-6 text-amber-900"><input type="checkbox" disabled={busy} checked={replaceContract} onChange={event=>setReplaceContract(event.target.checked)} className="mt-1"/>{term('Replace the unsigned contract. The previous document will be kept in history, and the revised quotation must be approved before a new contract can be generated.')}</label>}
    <div className="mt-4 flex flex-wrap gap-3"><button disabled={busy||(flow.stage==='contract'&&!replaceContract)} className={button} onClick={()=>void updatePrices(true)}>{term(busy?'Saving…':'Save updated prices')}</button><button disabled={busy} className={secondary} onClick={()=>{setPricePreview(null);setReplaceContract(false);setError('');clearActionError();}}>{term('Cancel')}</button></div>
   </section>}
   {editing&&<p className="mb-3 text-sm text-slate-500 print:hidden">{term("Saved quotation below. Your draft changes will appear after saving.")}</p>}
   {shownDocumentRevision&&<div className="mb-5 print:hidden"><Link href={`/contract/${projectId}`} className={`${secondary} inline-flex items-center`}>{term('Review and sign revised contract')}</Link></div>}
   {separateSkylights&&<aside className="mb-5 rounded-md border border-blue-200 bg-blue-50 p-4 text-sm leading-6 text-blue-950 print:hidden"><p className="font-semibold">{term('Skylight quotation: TBD')}</p><p>{term('The engineer prepares a separate skylight quotation. Skylight prices stay TBD in this quotation.')}</p><Link href={skylightQuotationPath} className="mt-2 inline-flex min-h-11 items-center font-semibold underline">{term('View skylight quotation')}</Link></aside>}
   {shown&&shownSchedule&&(!separateSkylights||hasOtherSystems)&&<DocumentPaper>
    <DocumentHeader kind="Quotation" number={reference} createdAt={shown.createdAt}/>
    {shownDocumentRevision&&<p className="my-4 rounded-md border border-slate-300 p-3 text-sm font-semibold">{term(shownDocumentRevision.superseded_at?'Superseded revision':shownDocumentRevision.status==='signed'?'Signed quotation amendment':shownDocumentRevision.status==='approved'?'Approved quotation amendment · Awaiting signature':'Draft quotation amendment · Awaiting approval')}</p>}
    {archived&&<p className="my-5 border border-amber-400 bg-amber-50 p-3 font-semibold text-amber-900">{term("SUPERSEDED — For reference only. This quotation cannot be approved or signed.")}{archived.contract?' '+term('Contract {number} was also superseded.',{number:archived.contract.number}):''}</p>}
    <DocumentParties client={shownDocumentRevision?.contract.client??data.client} project={shownDocumentRevision?{...shownDocumentRevision.contract.project,branch:shownDocumentRevision.contract.branch??shownDocumentRevision.contract.project.branch}:{name:data.project.project_name,number:data.project.project_number,address:data.project.address,governorate:shown.governorate === undefined ? data.project.governorate : shown.governorate,branch:shown.branch === undefined ? data.project.branch : shown.branch}}/>
    <OpeningSchedule quote={shownSchedule} areaBasis="billable" showAreaColors showOpeningAreaTotal colorDiscountPercent={QUOTATION_DISCOUNTS_ENABLED&&!archived&&!editing&&canUpdatePrices&&!pricePreview?discountPercent:undefined}/>{separateSkylights&&<p className="document-note" data-separate-skylight-reference>{term('Skylight quotation: TBD')}</p>}<p className="document-note">{term("Prepared from the recorded initial measurements and selected specifications. Contract terms are presented in the separate client contract.")}</p><DocumentFooter reference={reference}/>
    <QuotationCatalogSpecifications quote={shownSchedule} reference={reference}/>
   </DocumentPaper>}
   {separateSkylights&&!hasOtherSystems&&<p role="status" className={card}>{term('No other systems are included in this quotation.')}</p>}
   <div className="mt-6 flex flex-wrap gap-3 print:hidden">
    {(!separateSkylights||hasOtherSystems)&&<button disabled={printing||editing||discountChanged} onClick={()=>void printQuotation()} className={secondary}>{term(printing?'Preparing print…':'Print quotation')}</button>}
    {!editing&&!archived&&!shownDocumentRevision&&!needsRevision&&flow.stage==='quotation'&&<div className="w-full border-t border-slate-200 pt-5"><label className="mb-4 flex items-center gap-3 text-sm"><input type="checkbox" disabled={busy||!!pricePreview||discountChanged} checked={approved} onChange={e=>setApproved(e.target.checked)}/>{term("The client approved this saved quotation.")}</label><button disabled={busy||!!pricePreview||discountChanged||!approved} onClick={()=>void act('approve')} className={button}>{term("Record client approval")}</button></div>}
    {!editing&&!archived&&!shownDocumentRevision&&!needsRevision&&flow.stage==='approved'&&<section aria-label={term('Contract generation')} className={`${card} w-full space-y-4`}>
     <h2 className="font-semibold">{term('Choose the contract type')}</h2>
     <label className="block text-sm font-medium">{term('Contract type')}<select required disabled={busy||!!pricePreview} aria-label={term('Contract type')} aria-describedby={`contract-generation-help-${projectId}`} value={template} onChange={event=>setTemplate(event.target.value==='residential'||event.target.value==='commercial'||event.target.value==='hybered'?event.target.value:'')} className={`${field} block sm:max-w-sm`}>
      <option value="">{term('Choose contract type')}</option>
      <option value="residential">{term('Residential contract')}</option>
      <option value="commercial">{term('Commercial contract')}</option>
      <option value="hybered">{term('Hybered contract')}</option>
     </select></label>
     <p id={`contract-generation-help-${projectId}`} className="text-sm leading-6 text-slate-600">{term(template==='hybered'?'Hybered uses residential payments for other works and commercial payments for curtain wall.':'Choose a contract type before generating the contract.')}</p>
     {template&&<div className="space-y-2">
      <label className="block text-sm font-medium" htmlFor={`contract-delivery-days-${projectId}`}>{term('Delivery days')}</label>
      <input id={`contract-delivery-days-${projectId}`} type="text" inputMode="numeric" disabled={busy||!!pricePreview} value={deliveryDays} placeholder="60" onChange={event=>setDeliveryDays(event.target.value)} onBlur={()=>setDeliveryDaysTouched(true)} aria-invalid={deliveryDaysTouched&&invalidDeliveryDays} aria-describedby={`contract-delivery-help-${projectId}${deliveryDaysTouched&&invalidDeliveryDays?` contract-delivery-error-${projectId}`:''}`} className={`${field} block sm:max-w-sm`}/>
      <p id={`contract-delivery-help-${projectId}`} className="text-sm leading-6 text-slate-600">{term('Leave blank to use 60 working days.')}</p>
      {deliveryDaysTouched&&invalidDeliveryDays&&<p id={`contract-delivery-error-${projectId}`} role="alert" className="text-sm text-red-700">{term('Enter a positive whole number of delivery days.')}</p>}
     </div>}
     {hasPendingSkylightPrices(flow.quotation)&&<p role="status" className="text-sm leading-6 text-amber-800">{term('The engineer prepares a separate skylight quotation. Skylight prices stay TBD in this quotation.')}</p>}
     {!template&&hasPendingContractValues(flow.quotation)&&<p role="status" className="text-sm leading-6 text-amber-800">{term('The contract can be created with TBD quantities or prices. The total and payment amounts remain provisional until they are finalized.')}</p>}
     {template&&<ContractPaymentPreview total={flow.quotation.total} kind={template} quotation={flow.quotation}/>}
     <button disabled={busy||!!pricePreview||discountChanged||!template||invalidDeliveryDays} onClick={()=>void act('contract')} className={button}>{term('Generate contract')}</button>
    </section>}
    {!editing&&!busy&&!pricePreview&&!discountChanged&&flow.contract&&<Link href={`/contract/${projectId}`} className={button}>{term("Open contract →")}</Link>}
   </div>
  </section>}
  {(!!data.sizeHistory?.length||!!data.sizeHistoryError)&&<section aria-label={term('Opening size history')} className={`${card} mt-6 print:hidden`}>
   <h2 className="font-semibold text-slate-900">{term('Opening size history')}</h2>
   <p className="mt-2 text-sm leading-6 text-slate-600">{term('Original and revised dimensions are kept with the employee and date for each change.')}</p>
   {data.sizeHistoryError&&<p role="status" className="mt-3 text-sm text-amber-900">{errorMessage(data.sizeHistoryError)}</p>}
   <ol className="mt-4 divide-y divide-slate-200">{data.sizeHistory?.map(entry=>{
    const openingNumber=allOpenings.findIndex(opening=>opening.id===entry.opening_id);
    return <li key={entry.id} className="space-y-2 py-4 text-sm leading-6 text-slate-700">
     <p className="font-semibold text-slate-900">{openingNumber>=0?term('Opening {number}',{number:formatNumber(openingNumber+1)}):term('Opening')} · <bdi dir="ltr">{formatNumber(Number(entry.previous_width))} × {formatNumber(Number(entry.previous_height))} → {formatNumber(Number(entry.width))} × {formatNumber(Number(entry.height))}</bdi> {term('cm')}</p>
     <p>{term('Openings affected: {count}',{count:formatNumber(entry.quantity)})} · {term('Revision {number}',{number:formatNumber(entry.quotation_version)})}</p>
     {entry.reason&&entry.reason!==defaultOpeningSizeChangeReason&&<p className="whitespace-pre-wrap break-words">{term('Reason')}: {entry.reason}</p>}
     <p className="text-xs text-slate-600">{entry.changed_by_name??term('Employee')} · {formatDateTime(entry.changed_at)}</p>
    </li>;
   })}</ol>
  </section>}
 </>;
}
export function QuotationWorkspace({projectId}:{projectId:string}) {
 const { term } = useI18n();
 const resource=useResource<QuoteData>(`/api/sales-flow/${projectId}`);
 const [reset,setReset]=useState(0);
 const [actionError,setActionError]=useState('');
 async function reload(error=''){await resource.reload();setActionError(error);setReset(n=>n+1);}
 if(['Project not found.','This quotation is not downloaded or is no longer available on this device.','Sign in with the employee who saved this quotation.'].includes(resource.error))return <Workspace title={term('Quotation')} description={term('Connect and verify your quotation access.')}><Notice error={resource.error}/></Workspace>;
 if(resource.data?.quotationAccess==='prices')return <SharedQuotationPrices key={`${projectId}:${resource.data.flow?.revision??0}:${reset}`} projectId={projectId} data={resource.data} reload={reload} error={resource.error||actionError}/>;
 return <Workspace title={term("Quotation")} description={term("Prepare and revise the client’s quotation using measured openings and preset catalog prices.")}>{resource.data&&<><QuotationFollowUp projectId={projectId}/><ProjectRecord projectId={projectId}/><MeasurementReports projectId={projectId}/></>}<Notice error={resource.error||actionError}/>{resource.data?.offlineQuotation?.pending&&<aside role="status" className="mb-5 rounded-md border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-900"><p className="font-semibold">{term('Quotation saved on this device. It will sync when connected.')}</p>{resource.data.offlineQuotation.error&&<a className="mt-1 inline-block min-h-11 py-2 font-semibold text-blue-700 underline print:hidden" href={`#quotation-sync-review-${projectId}`}>{term('Review saved quotation')}</a>}</aside>}{resource.loading?<p>{term("Loading quotation…")}</p>:resource.data?<QuoteEditor key={`${projectId}:${resource.data.flow?.revision??0}:${reset}`} data={resource.data} projectId={projectId} reload={reload} clearActionError={()=>setActionError('')}/>:null}</Workspace>;
}
