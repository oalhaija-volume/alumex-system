import type { ProjectBranch, ProjectGovernorate } from '@/lib/intake/projectBranch';
import type { OpeningSizeChange } from './openingSizeChanges';
import { catalogKind, compatibleAddon, compatibleGlass, isAvailable, isCurtainWall, isCurtainWallArch, isLouver, isPushout, isRollerShutter, isShutterBox, normalizeCatalogItem } from './catalogRules';
import { alumexSystemLabel, validateAlumexSystemModel, type AlumexSystemModel } from './alumexModels';
export { alumexSystemLabel, isLouver };
export type CatalogItem = {id:string;name:string;category:string|null;unit:string;unit_price:number;is_active:boolean};
export type MeasuredOpening = {has_roller_shutter?:boolean;work_area?:"facade"|"internal"|null;facade_number?:number|null;has_arch?:boolean;id:string;floor:string|null;room:string|null;width:number;height:number;quantity?:number;opening_type:string|null;opening_direction:string|null};
export type ExtraChoice = {id:string;quantity:number;motorPrice?:number};
export type CurtainWallGlassType = 'single'|'double';
export type OpeningChoice = {openingId:string;systemId:string;systemRate?:number;skylightUnitPrice?:number;systemModel?:AlumexSystemModel;glassId?:string;curtainWallGlassType?:CurtainWallGlassType;extras:ExtraChoice[];hasCurtainWallArch?:boolean;hasSubframe?:boolean};
export type SurfaceMeasurement = {label:string;width:number;height:number;quantity:number};
export type AdditionalChoice = {id:string;quantity:number;areaInput?:'total';unitRate?:number;curtainWallGlassType?:CurtainWallGlassType;measurements?:SurfaceMeasurement[];extras?:ExtraChoice[];hasCurtainWallArch?:boolean};
export type Charge = {id:string;name:string;unit:string;rate:number;quantity:number;total:number;rateSource?:'quotation';motorFor?:string;pricePending?:true};
export type StandaloneCharge = Charge & {areaInput?:'total';curtainWallGlassType?:CurtainWallGlassType;measurements?:SurfaceMeasurement[];extras?:Charge[];projectAddon?:true};
export type QuoteLine = {opening:MeasuredOpening;system:Charge;systemModel?:AlumexSystemModel;glass:Charge|null;curtainWallGlassType?:CurtainWallGlassType;extras:Charge[];area:number;total:number};
export type QuotationPricingPolicy = {curtainWallMinimumRate:number};
export type QuoteSnapshot = {pricingPolicy?:QuotationPricingPolicy;openingSizeChanges?:OpeningSizeChange[];excludedOpeningIds?:string[];facadeMeasurements?:MeasuredOpening[];branch?:ProjectBranch|null;governorate?:ProjectGovernorate|null;lines:QuoteLine[];additionalItems?:StandaloneCharge[];skylightsPricedSeparately?:boolean;version?:number;discount?:{percent:5;subtotal:number;amount:number};total:number;currency:"IQD";createdAt:string;preparedBy:string};
// Keep charge rates intact and deduct the discount once from the whole quotation.
// Reconstructing the subtotal also makes removal and repeated edits non-stacking.
export function applyQuotationDiscount(snapshot:QuoteSnapshot,discountPercent:unknown=0):QuoteSnapshot {
 if(discountPercent!==0&&discountPercent!==5)throw new Error('Choose either no discount or the 5% quotation discount.');
 const charges=[...snapshot.lines.flatMap(line=>[line.system,...(line.glass?[line.glass]:[]),...line.extras]),...(snapshot.additionalItems??[]).flatMap(item=>[item,...(item.extras??[])])];
 const pending=new Set(snapshot.lines.filter(line=>isPendingSkylightCharge(line.system,line.opening)&&line.glass===null&&line.extras.length===0&&line.total===0).map(line=>line.system));
 if(charges.some(charge=>!Number.isSafeInteger(charge.total)||(charge.pricePending!==undefined?!pending.has(charge):charge.total<=0)))throw new Error('Invalid quotation amount.');
 const subtotal=charges.reduce((sum,charge)=>sum+charge.total,0);
 if(!Number.isSafeInteger(subtotal)||subtotal<0||subtotal===0&&pending.size===0)throw new Error('Add a measured opening, facade service or standalone product before quoting.');
 const quotation=structuredClone(snapshot);
 delete quotation.discount;
 quotation.total=subtotal;
 if(discountPercent===5){
  const amount=Math.round(subtotal/20);
  quotation.discount={percent:5,subtotal,amount};
  quotation.total=subtotal-amount;
 }
 return quotation;
}
export const money = (n:number) => new Intl.NumberFormat('en-IQ',{maximumFractionDigits:0}).format(n)+' IQD';
export const QUOTATION_SYSTEM_RATE_MIN = 240_000;
// Exceptions belong to a saved quotation and are supplied by trusted server
// state. Normal sales requests cannot create or lower this authorization.
export function normalizeQuotationPricingPolicy(input:unknown):QuotationPricingPolicy|undefined {
 if(input===undefined)return undefined;
 if(!input||typeof input!=='object'||Array.isArray(input))throw new Error('The saved quotation pricing authorization is invalid.');
 const rate=(input as Record<string,unknown>).curtainWallMinimumRate;
 if(typeof rate!=='number'||!Number.isSafeInteger(rate)||rate<1||rate>QUOTATION_SYSTEM_RATE_MIN)throw new Error('The saved quotation pricing authorization is invalid.');
 return {curtainWallMinimumRate:rate};
}
export function quotationCurtainMinimumRate(policy?:QuotationPricingPolicy) {
 return normalizeQuotationPricingPolicy(policy)?.curtainWallMinimumRate??QUOTATION_SYSTEM_RATE_MIN;
}
// Pause new discount choices while retaining calculations for saved documents.
export const QUOTATION_DISCOUNTS_ENABLED = false;
// Recommended selling targets are separate from the sales override minimum.
const SELLING_GUIDANCE_RATE_MIN = 265_000;
export const CURTAIN_WALL_ARCH_PRICE = 150_000;
export const CURTAIN_WALL_ARCH_ID = 'curtain-wall-arch';
export const OPENING_SUBFRAME_RATE = 50_000;
const openingSubframeReview = 'Review the subframe in Edit quotation before updating prices.';
export function supportsOpeningSubframe(opening:Pick<MeasuredOpening,'opening_type'|'opening_direction'>) {
 return opening.opening_type==='Window'&&opening.opening_direction==='Sliding'||opening.opening_type==='Louver';
}
export function isOpeningSubframeCharge(charge:Pick<Charge,'id'>) {
 return charge.id.startsWith('opening-subframe:');
}
export function isSubframe(product:Pick<Charge,'id'|'name'>) {
 const name=product.name.trim().toLowerCase().replace(/[^a-z0-9]/g,'');
 return isOpeningSubframeCharge(product)||['subframe','coverframe','subframeorcoverframe','orcoverframesubframe','subframecoverframe','coverframesubframe'].includes(name);
}
// Use the actual dimensions around each physical opening. Window and louver
// square-metre minimums apply only to their systems, never to this perimeter.
export function openingSubframeCharge(opening:MeasuredOpening):Charge {
 if(!supportsOpeningSubframe(opening))throw new Error('Subframes are available only for sliding windows and louvers.');
 const copies=opening.quantity??1;
 if(typeof opening.width!=='number'||!Number.isFinite(opening.width)||opening.width<=0||typeof opening.height!=='number'||!Number.isFinite(opening.height)||opening.height<=0||!Number.isSafeInteger(copies)||copies<1||copies>10000)throw new Error('Complete all opening measurements first.');
 const quantity=Math.round(2*(opening.width+opening.height)/100*copies*1_000_000)/1_000_000;
 const total=Math.round(quantity*OPENING_SUBFRAME_RATE);
 if(!Number.isFinite(quantity)||quantity<=0||!Number.isSafeInteger(total)||total<=0)throw new Error('Invalid subframe length or total.');
 return {id:`opening-subframe:${opening.id}`,name:'Subframe',unit:'meter',rate:OPENING_SUBFRAME_RATE,quantity,total};
}
function priceOpeningSubframe(selected:unknown,opening:MeasuredOpening):Charge[] {
 if(selected!==undefined&&typeof selected!=='boolean')throw new Error('Choose a valid subframe option.');
 return selected?[openingSubframeCharge(opening)]:[];
}
const curtainWallArchReview = 'Review the curtain wall arch in Edit quotation before updating prices.';
export function isCurtainWallArchCharge(charge:Pick<Charge,'id'>) {
 return charge.id===CURTAIN_WALL_ARCH_ID;
}
function curtainWallArchCharge(quantity:number):Charge {
 if(!Number.isSafeInteger(quantity)||quantity<1||quantity>1000000)throw new Error('Enter a whole-number arch quantity between 1 and 1,000,000.');
 return {id:CURTAIN_WALL_ARCH_ID,name:'Curtain Wall Arch',unit:'item',rate:CURTAIN_WALL_ARCH_PRICE,quantity,total:CURTAIN_WALL_ARCH_PRICE*quantity};
}
function priceCurtainWallArch(selected:unknown,curtain:boolean,quantity:number):Charge[] {
 if(selected!==undefined&&typeof selected!=='boolean')throw new Error('Choose a valid curtain wall arch option.');
 if(!selected)return [];
 if(!curtain)throw new Error('The arch option is available only for curtain walls.');
 return [curtainWallArchCharge(quantity)];
}
function curtainWallGlassType(selected:unknown,curtain:boolean):CurtainWallGlassType|undefined {
 if(selected===undefined)return undefined;
 if(selected!=='single'&&selected!=='double')throw new Error('Choose Single Glass or Double Glass for the curtain wall.');
 if(!curtain)throw new Error('The curtain wall glass type is available only for curtain walls.');
 return selected;
}
type OpeningSellingDetails = Pick<MeasuredOpening,'opening_type'|'opening_direction'>;
export function isAlumexSqmSystem(product:Pick<CatalogItem,'name'|'unit'>|null|undefined) {
 return !!product&&product.unit==='sqm'&&/^alumex\b/i.test(product.name.trim());
}
export function isQuotationSystemRateEditable(product:CatalogItem|null|undefined) {
 return !!product&&isAvailable(product)&&catalogKind(product)==='system'&&isAlumexSqmSystem(product);
}
export function isQuotationCurtainRateEditable(product:CatalogItem|null|undefined) {
 return !!product&&isAvailable(product)&&catalogKind(product)==='facade'&&product.unit==='sqm'&&isCurtainWall(product);
}
export function isFrontek(product:Pick<CatalogItem,'name'>|null|undefined):boolean {
 return !!product&&product.name.trim().toLowerCase()==='frontek';
}
// The marker distinguishes an entered total from historical measured areas.
// Never manufacture width/height values for a total-area quotation.
function usesTotalFacadeArea(item:Pick<AdditionalChoice,'quantity'|'areaInput'|'measurements'>,product:CatalogItem|undefined):boolean {
 if(item.areaInput===undefined)return false;
 if(item.areaInput!=='total')throw new Error('Choose a supported facade area input.');
 if(!product||!isFrontek(product)||catalogKind(product)!=='facade'||product.unit!=='sqm')throw new Error('Total area entry is available only for Frontek priced per m².');
 if(item.measurements!==undefined)throw new Error('Enter Frontek as either total area or measured areas, not both.');
 if(!Number.isFinite(item.quantity)||item.quantity<=0||item.quantity>1000000)throw new Error('Enter a total Frontek area greater than zero and no more than 1,000,000 m².');
 return true;
}
export function measuredOpeningArea(opening:Pick<MeasuredOpening,'width'|'height'>) {
 return Number(opening.width)*Number(opening.height)/10000;
}
export function billableOpeningArea(opening:Pick<MeasuredOpening,'width'|'height'|'opening_type'>,product?:Pick<CatalogItem,'name'>) {
 const area=measuredOpeningArea(opening);
 if(opening.opening_type==='Louver'||product&&isLouver(product))return Math.max(Number(opening.width),100)*Math.max(Number(opening.height),100)/10000;
 return opening.opening_type==='Window'?Math.max(area,1):area;
}
export function openingAreaBand(area:number):'red'|'orange'|'yellow'|'green' {
 if(area<=3)return 'red';
 if(area<4)return 'orange';
 if(area<6)return 'yellow';
 return 'green';
}
export function openingMinimumSellingRate(area:number,opening?:OpeningSellingDetails) {
 if(!Number.isFinite(area)||area<=0)throw new Error('Complete all opening measurements first.');
 const minimum=Math.max(SELLING_GUIDANCE_RATE_MIN,QUOTATION_SYSTEM_RATE_MIN);
 if(opening?.opening_direction==='Hinged'){
  if(opening.opening_type==='Window')return Math.max(260_000,minimum);
  if(opening.opening_type==='Door')return Math.max(305_000,minimum);
 }
 if(area<=3)return Math.max(278_000,minimum);
 if(area<4)return Math.max(265_000,minimum);
 if(area<6)return Math.max(250_000,minimum);
 return Math.max(240_000,minimum);
}
export function openingSellingBand(area:number,rate:number,opening?:OpeningSellingDetails):ReturnType<typeof openingAreaBand> {
 if(!Number.isFinite(area)||area<=0||!Number.isFinite(rate)||rate<=0)return 'red';
 if(rate>=openingMinimumSellingRate(area,opening))return 'green';
 const band=openingAreaBand(area);
 return band==='green'?'red':band;
}
export function discountedSystemRate(rate:number,discountPercent:0|5=0) {
 // Selling targets use the unrounded net rate; whole-IQD rounding happens only
 // once when calculating the quotation's overall discount amount.
 return rate*(100-discountPercent)/100;
}
export function quotationSellingSuggestion(snapshot:QuoteSnapshot,rawCatalog:CatalogItem[]):{rate:number;openingCount:number;allGreen:boolean;canApply:boolean;billableArea:number;systemTotal:number;openingRates:{openingId:string;rate:number}[]}|null {
 const catalog=rawCatalog.map(normalizeCatalogItem);
 const discountPercent=snapshot.discount?.percent??0;
 let openingCount=0,billableArea=0,systemTotal=0,allGreen=true,canApply=true;
 const openingRates:{openingId:string;rate:number}[]=[];
 for(const line of snapshot.lines){
  if(!['Window','Door'].includes(line.opening.opening_type??'')||line.system.unit!=='sqm'||!isQuotationSystemRateEditable(catalog.find(product=>product.id===line.system.id)))continue;
  const area=measuredOpeningArea(line.opening);
  const minimum=openingMinimumSellingRate(area,line.opening);
  const requiredRate=Math.ceil(minimum*100/(100-discountPercent));
  // Saved system quantities include repetitions and the window billing minimum.
  // Average the actual charges, keeping each opening's own target selling rate.
  if(!Number.isFinite(line.system.quantity)||line.system.quantity<=0)return null;
  billableArea+=line.system.quantity;
  const requiredTotal=Math.round(line.system.quantity*requiredRate);
  systemTotal+=requiredTotal;
  openingRates.push({openingId:line.opening.id,rate:requiredRate});
  openingCount+=line.opening.quantity??1;
  allGreen=allGreen&&openingSellingBand(area,discountedSystemRate(line.system.rate,discountPercent),line.opening)==='green';
  canApply=canApply&&Number.isSafeInteger(requiredRate)&&requiredRate>=QUOTATION_SYSTEM_RATE_MIN&&Number.isSafeInteger(requiredTotal)&&requiredTotal>0&&Number.isSafeInteger(systemTotal);
 }
 return openingCount?{rate:systemTotal/billableArea,openingCount,allGreen,canApply,billableArea,systemTotal,openingRates}:null;
}
export function quotableOpenings(openings:MeasuredOpening[]) { return openings.filter(opening=>opening.opening_type!=='Facade'); }
export function recordedFacadeAreas(openings:MeasuredOpening[]):SurfaceMeasurement[] {
 return openings.filter(o=>o.opening_type==='Facade').map(o=>({label:`Facade ${o.facade_number}`,width:o.width/100,height:o.height/100,quantity:1}));
}
export function defaultSystem(opening:MeasuredOpening,catalog:CatalogItem[]) {
 const options=systemOptions(opening,catalog);
 const name=['Window','Door'].includes(opening.opening_type??'')?'Alumex System':opening.opening_type;
 return options.find(p=>p.name.toLowerCase()===`alumex ${opening.opening_direction} ${opening.opening_type}`.toLowerCase()) ?? options.find(p=>p.name===name);
}
export function systemOptions(opening:MeasuredOpening,catalog:CatalogItem[]) {
 return catalog.filter(p=>{
  if(!isAvailable(p))return false;
  const kind=catalogKind(p);
  if(['Window','Door'].includes(opening.opening_type??''))return kind==='system'||kind==='opening'||opening.opening_type==='Door'&&kind==='standalone'&&/door/i.test(p.name);
  if(opening.opening_type==='Curtain Wall')return isCurtainWall(p);
  if(opening.opening_type==='Louver')return isLouver(p);
  return false;
 });
}
export function glassOptions(opening:MeasuredOpening,catalog:CatalogItem[],systemId?:string) { return catalog.filter(p=>compatibleGlass(p,opening.opening_type,catalog.find(s=>s.id===systemId))); }
export function addonOptions(opening:MeasuredOpening,catalog:CatalogItem[],systemId?:string) { return catalog.filter(p=>!isOpeningSubframeCharge(p)&&!(supportsOpeningSubframe(opening)&&isSubframe(p))&&compatibleAddon(p,opening.opening_type,catalog.find(s=>s.id===systemId))); }
export function additionalOptions(catalog:CatalogItem[]):CatalogItem[] {
 // Arch has a fixed quotation price; legacy catalog rows must not override it.
 // Roller shutters remain on openings so their motors and boxes stay linked.
 return [...catalog.filter(p=>!isCurtainWallArch(p)&&p.id!==CURTAIN_WALL_ARCH_ID&&isAvailable(p)&&(['facade','standalone'].includes(catalogKind(p))||catalogKind(p)==='addon'&&!isRollerShutter(p)&&!isShutterBox(p))).map(normalizeCatalogItem),{id:CURTAIN_WALL_ARCH_ID,name:'Curtain Wall Arch',category:'standalone_product',unit:'item',unit_price:CURTAIN_WALL_ARCH_PRICE,is_active:true}];
}
// Edit old quotations using their saved absolute add-on counts. In particular,
// never multiply a pushout count by repeated walls for a second time.
export function quotationAdditionalChoices(snapshot:Pick<QuoteSnapshot,'lines'|'additionalItems'>):AdditionalChoice[] {
 const items:AdditionalChoice[]=[];
 const projectAddon=(charge:Charge)=>isCurtainWallArchCharge(charge)||isCurtainWallArch(charge)||isPushout(charge);
 const addProjectAddon=(charge:Charge)=>{
  const id=isCurtainWallArchCharge(charge)||isCurtainWallArch(charge)?CURTAIN_WALL_ARCH_ID:charge.id;
  const existing=items.find(item=>item.id===id);
  if(existing)existing.quantity+=charge.quantity;
  else items.push({id,quantity:charge.quantity});
 };
 for(const item of snapshot.additionalItems??[]){
  if(projectAddon(item))addProjectAddon(item);
  else items.push({id:item.id,quantity:item.quantity,...(item.areaInput!==undefined?{areaInput:item.areaInput}:{}),...(item.rateSource==='quotation'&&item.unit==='sqm'&&isCurtainWall(item)?{unitRate:item.rate}:{}),...(item.curtainWallGlassType!==undefined?{curtainWallGlassType:item.curtainWallGlassType}:{}),...(item.measurements?{measurements:item.measurements.map(surface=>({...surface}))}:{}),extras:(item.extras??[]).filter(extra=>!projectAddon(extra)).map(extra=>({id:extra.id,quantity:extra.quantity}))});
 }
 for(const extra of [...snapshot.lines.flatMap(line=>line.extras),...(snapshot.additionalItems??[]).flatMap(item=>item.extras??[])]){
  if(projectAddon(extra))addProjectAddon(extra);
 }
 return items;
}
export function facadeAddonOptions(product:CatalogItem,catalog:CatalogItem[]) { return catalog.filter(p=>compatibleAddon(p,null,product)); }
function catalogCharge(id:string,quantity:number,catalog:CatalogItem[]):Charge {
 const item=catalog.find(p=>p.id===id && isAvailable(p));
 if(!item || !Number.isFinite(Number(item.unit_price)) || Number(item.unit_price)<=0)throw new Error(`Set a catalog price for ${item?.name ?? 'the selected product'} before quoting.`);
 if(!['sqm','item','meter','project'].includes(item.unit))throw new Error(`Unsupported unit for ${item.name}.`);
 if(!Number.isFinite(quantity) || quantity<=0 || quantity>1000000 || item.unit==='item'&&!Number.isInteger(quantity))throw new Error('Enter a valid quantity, area or length. Use whole numbers for items.');
 const total=Math.round(quantity*Number(item.unit_price));
 if(!Number.isSafeInteger(total)||total<=0)throw new Error(`Invalid amount for ${item.name}.`);
 return {id:item.id,name:item.name,unit:item.unit,rate:Number(item.unit_price),quantity,total};
}
function quotationSystemCharge(charge:Charge,product:CatalogItem|undefined,rate:unknown,policy?:QuotationPricingPolicy):Charge {
 const curtain=isQuotationCurtainRateEditable(product);
 if(!isQuotationSystemRateEditable(product)&&!curtain)throw new Error('Quotation-specific rates are available only for active Alumex systems or Curtain Wall priced per m².');
 const minimum=curtain?quotationCurtainMinimumRate(policy):QUOTATION_SYSTEM_RATE_MIN;
 if(typeof rate!=='number'||!Number.isSafeInteger(rate)||rate<minimum)throw new Error(`Enter ${curtain?'a Curtain Wall':'an Alumex system'} rate of at least ${minimum.toLocaleString('en-US')} IQD, using whole IQD.`);
 const total=Math.round(charge.quantity*rate);
 if(!Number.isSafeInteger(total)||total<=0)throw new Error(`Invalid amount for ${charge.name}.`);
 return {...charge,rate,total,rateSource:'quotation'};
}
export function isRollerShutterMotor<T extends Pick<Charge,'motorFor'>>(charge:T):charge is T & {motorFor:string} {
 return typeof charge.motorFor==='string'&&charge.motorFor.length>0;
}
function rollerShutterMotorCharge(shutterId:string,rate:unknown,quantity:number):Charge {
 if(typeof rate!=='number'||!Number.isSafeInteger(rate)||rate<=0)throw new Error('Enter a motor price greater than zero in whole IQD for each roller shutter.');
 const total=rate*quantity;
 if(!Number.isSafeInteger(quantity)||quantity<=0||quantity>10000||!Number.isSafeInteger(total)||total<=0)throw new Error('Enter a motor price greater than zero in whole IQD for each roller shutter.');
 return {id:`roller-shutter-motor:${shutterId}`,name:'Roller shutter motor',unit:'item',rate,quantity,total,motorFor:shutterId};
}

// Skylights use an agreed price for one physical skylight. Their recorded area
// remains available for documents, but never multiplies the entered price.
export function isUnpricedSkylightPrice(rate:unknown):boolean {
 return rate===undefined||rate===null||rate===0||typeof rate==='string'&&(rate.trim()===''||Number(rate)===0);
}
export function skylightCharge(opening:Pick<MeasuredOpening,'id'|'quantity'>,rate:unknown):Charge {
 const quantity=opening.quantity??1;
 if(!Number.isSafeInteger(quantity)||quantity<1||quantity>10000)throw new Error('Invalid skylight quantity or total.');
 if(isUnpricedSkylightPrice(rate))return {id:`skylight:${opening.id}`,name:'Skylight',unit:'item',rate:0,quantity,total:0,rateSource:'quotation',pricePending:true};
 if(typeof rate!=='number'||!Number.isSafeInteger(rate)||rate<=0)throw new Error('Enter a skylight price greater than zero in whole IQD for each skylight.');
 const total=rate*quantity;
 if(!Number.isSafeInteger(quantity)||quantity<1||quantity>10000||!Number.isSafeInteger(total)||total<=0)throw new Error('Invalid skylight quantity or total.');
 return {id:`skylight:${opening.id}`,name:'Skylight',unit:'item',rate,quantity,total,rateSource:'quotation'};
}
export function isSkylightCharge(charge:Charge,opening:Pick<MeasuredOpening,'id'|'quantity'|'opening_type'>):boolean {
 if(opening.opening_type!=='Skylight')return false;
 try{
  const expected=skylightCharge(opening,charge.pricePending===true?undefined:charge.rate);
  return charge.id===expected.id&&charge.name===expected.name&&charge.unit===expected.unit&&charge.rate===expected.rate&&charge.quantity===expected.quantity&&charge.total===expected.total&&charge.rateSource===expected.rateSource&&charge.pricePending===expected.pricePending&&charge.motorFor===undefined;
 }catch{return false;}
}
export function isPendingSkylightCharge(charge:Charge,opening:Pick<MeasuredOpening,'id'|'quantity'|'opening_type'>):boolean {
 return charge.pricePending===true&&isSkylightCharge(charge,opening);
}
export function hasPendingSkylightPrices(snapshot:Pick<QuoteSnapshot,'lines'>):boolean {
 return snapshot.lines.some(line=>isPendingSkylightCharge(line.system,line.opening));
}

// Recalculate louver and shutter sqm quantities from their opening dimensions.
// Louvers use pricing minimums; shutters use the measured area. Keep other
// saved quantities and the recorded measurements unchanged.
export function repriceQuotation(snapshot:QuoteSnapshot,rawCatalog:CatalogItem[],actor:string):QuoteSnapshot {
 const pricingPolicy=normalizeQuotationPricingPolicy(snapshot.pricingPolicy);
 const catalog=rawCatalog.map(normalizeCatalogItem);
 const quotation=structuredClone(snapshot);
 const refresh=<T extends Charge>(charge:T,opening?:MeasuredOpening,standaloneCurtain=false):T=>{
  if(isOpeningSubframeCharge(charge))throw new Error(openingSubframeReview);
  if(isCurtainWallArchCharge(charge)||isCurtainWallArch(charge))throw new Error(curtainWallArchReview);
  if(charge.motorFor!==undefined)throw new Error('Review the roller shutter motor in Edit quotation before updating prices.');
  const item=catalog.find(item=>item.id===charge.id&&isAvailable(item));
  if(item&&item.unit!==charge.unit)throw new Error('A catalog unit changed. Use Edit quotation to review the affected items before updating prices.');
  const louver=!!opening&&charge.unit==='sqm'&&(opening.opening_type==='Louver'||isLouver(charge)||!!item&&isLouver(item));
  const shutter=!!opening&&(isRollerShutter(charge)||!!item&&isRollerShutter(item));
  let quantity=charge.quantity;
  if((louver||shutter)&&opening){
   if(!Number.isFinite(Number(opening.width))||Number(opening.width)<=0||!Number.isFinite(Number(opening.height))||Number(opening.height)<=0||!Number.isInteger(opening.quantity??1)||(opening.quantity??1)<1||(opening.quantity??1)>10000)throw new Error('Complete all opening measurements first.');
   quantity=(shutter?measuredOpeningArea(opening):billableOpeningArea(opening,item&&isLouver(item)?item:charge))*(opening.quantity??1);
  }
  let current=catalogCharge(charge.id,quantity,catalog);
  if(charge.rateSource!==undefined){
   const curtain=isQuotationCurtainRateEditable(item);
   if(charge.rateSource!=='quotation'||(!opening&&!(standaloneCurtain&&curtain))||curtain&&opening&&opening.opening_type!=='Curtain Wall')throw new Error('Quotation-specific rates can only be applied to the opening system or standalone Curtain Wall.');
   current=quotationSystemCharge(current,item,charge.rate,pricingPolicy);
  }
  return {...charge,...(louver||shutter?{quantity:current.quantity}:{}),rate:current.rate,total:current.total};
 };
 const refreshArch=(charge:Charge,curtain:boolean,quantity:number,extras:Charge[]):Charge=>{
  if(!curtain||charge.name!=='Curtain Wall Arch'||charge.unit!=='item'||charge.quantity!==quantity||charge.rateSource!==undefined||charge.motorFor!==undefined||extras.filter(isCurtainWallArchCharge).length!==1)throw new Error(curtainWallArchReview);
  return curtainWallArchCharge(quantity);
 };
 quotation.lines=quotation.lines.map(line=>{
  if(line.opening.opening_type==='Skylight'){
   if(!isSkylightCharge(line.system,line.opening)||line.glass!==null||line.extras.length||line.systemModel!==undefined||line.curtainWallGlassType!==undefined)throw new Error('Review the skylight price in Edit quotation before updating prices.');
   const system=skylightCharge(line.opening,line.system.pricePending?undefined:line.system.rate);
   return {...line,system,total:system.total};
  }
  validateAlumexSystemModel(line.systemModel,line.opening,catalog.find(product=>product.id===line.system.id));
  curtainWallGlassType(line.curtainWallGlassType,line.opening.opening_type==='Curtain Wall'&&isCurtainWall(line.system));
  const system=refresh(line.system,line.opening);
  const glass=line.glass?refresh(line.glass):null;
  const extras=line.extras.map(extra=>{
   if(isOpeningSubframeCharge(extra)){
    const expected=openingSubframeCharge(line.opening);
    if(extra.id!==expected.id||extra.name!==expected.name||extra.unit!==expected.unit||extra.rate!==expected.rate||extra.quantity!==expected.quantity||extra.total!==expected.total||extra.rateSource!==undefined||extra.motorFor!==undefined||line.extras.filter(isSubframe).length!==1)throw new Error(openingSubframeReview);
    return expected;
   }
   if(supportsOpeningSubframe(line.opening)&&isSubframe(extra))throw new Error(openingSubframeReview);
   if(isCurtainWallArchCharge(extra))return refreshArch(extra,line.opening.opening_type==='Curtain Wall'&&isCurtainWall(line.system),line.opening.quantity??1,line.extras);
   if(extra.motorFor===undefined){
    const shutter=isRollerShutter(extra)||catalog.some(product=>product.id===extra.id&&isRollerShutter(product));
    return refresh(extra,shutter?line.opening:undefined);
   }
   const shutter=line.extras.find(item=>item.id===extra.motorFor&&item.motorFor===undefined&&isRollerShutter(item));
   if(!isRollerShutterMotor(extra)||!shutter||extra.id!==`roller-shutter-motor:${extra.motorFor}`||extra.unit!=='item'||extra.rateSource!==undefined||extra.quantity!==(line.opening.quantity??1)||line.extras.filter(item=>item.motorFor===extra.motorFor).length!==1)throw new Error('Review the roller shutter motor in Edit quotation before updating prices.');
   const motor=rollerShutterMotorCharge(extra.motorFor,extra.rate,extra.quantity);
   return {...extra,rate:motor.rate,total:motor.total};
  });
  return {...line,system,glass,extras,total:system.total+(glass?.total??0)+extras.reduce((sum,extra)=>sum+extra.total,0)};
 });
 if(quotation.additionalItems)quotation.additionalItems=quotation.additionalItems.map(item=>{
  usesTotalFacadeArea(item,catalog.find(product=>product.id===item.id));
  curtainWallGlassType(item.curtainWallGlassType,isCurtainWall(item));
  if(isCurtainWallArchCharge(item)){
   if(item.name!=='Curtain Wall Arch'||item.unit!=='item'||item.rateSource!==undefined||item.motorFor!==undefined||item.measurements!==undefined||(item.extras?.length??0)>0||quotation.additionalItems!.filter(isCurtainWallArchCharge).length!==1)throw new Error(curtainWallArchReview);
   return curtainWallArchCharge(item.quantity);
  }
  return {...refresh(item,undefined,true),...(item.extras?{extras:item.extras.map(extra=>isCurtainWallArchCharge(extra)?refreshArch(extra,isCurtainWall(item),1,item.extras!):refresh(extra))}:{})};
 });
 quotation.total=quotation.lines.reduce((sum,line)=>sum+line.total,0)+(quotation.additionalItems??[]).reduce((sum,item)=>sum+item.total+(item.extras??[]).reduce((extraSum,extra)=>extraSum+extra.total,0),0);
 if(!Number.isSafeInteger(quotation.total)||quotation.total<0||quotation.total===0&&!hasPendingSkylightPrices(quotation))throw new Error('Add a measured opening, facade service or standalone product before quoting.');
 quotation.createdAt=new Date().toISOString();
 quotation.preparedBy=actor;
 return applyQuotationDiscount(quotation,snapshot.discount?.percent??0);
}

export function quotationPriceKey(snapshot:QuoteSnapshot) {
 const charge=(item:Charge)=>({id:item.id,unit:item.unit,rate:item.rate,quantity:item.quantity,...(item.rateSource?{rateSource:item.rateSource}:{}),...(item.motorFor!==undefined?{motorFor:item.motorFor}:{}),...(item.pricePending?{pricePending:item.pricePending}:{})});
 return JSON.stringify({
  lines:snapshot.lines.map(line=>({system:charge(line.system),...(line.systemModel!==undefined?{systemModel:line.systemModel}:{}),glass:line.glass?charge(line.glass):null,...(line.curtainWallGlassType!==undefined?{curtainWallGlassType:line.curtainWallGlassType}:{}),extras:line.extras.map(charge)})),
  additionalItems:(snapshot.additionalItems??[]).map(item=>({...charge(item),...(item.areaInput!==undefined?{areaInput:item.areaInput}:{}),...(item.curtainWallGlassType!==undefined?{curtainWallGlassType:item.curtainWallGlassType}:{}),extras:(item.extras??[]).map(charge)})),
  ...(snapshot.discount?{discount:snapshot.discount}:{}),
 });
}

export function measuredFacadeArea(measurements:SurfaceMeasurement[]) {
 if(!Array.isArray(measurements)||!measurements.length||measurements.length>100)throw new Error('Enter the measured areas for this facade service.');
 let area=0;
 for(const surface of measurements){
  if(!surface||typeof surface.label!=='string'||!surface.label.trim()||surface.label.length>100||!Number.isFinite(surface.width)||surface.width<=0||surface.width>1000||!Number.isFinite(surface.height)||surface.height<=0||surface.height>1000||!Number.isInteger(surface.quantity)||surface.quantity<1||surface.quantity>10000)throw new Error('Enter a name, width, height and whole-number quantity for each facade area.');
  area+=surface.width*surface.height*surface.quantity;
 }
 if(area>1000000)throw new Error('Facade area exceeds the supported limit.');
 return Math.round(area*1000000)/1000000;
}
function priceExtras(extras:ExtraChoice[],allowed:CatalogItem[],catalog:CatalogItem[],area:number,excludedIds:string[]=[],openingQuantity=1,measuredArea=area){
 if(!Array.isArray(extras)||extras.length>30||extras.some(e=>!e||typeof e.id!=='string')||new Set(extras.map(e=>e.id)).size!==extras.length)throw new Error('Each add-on can be selected once per opening or facade service.');
 const products=extras.map(extra=>{
  const product=allowed.find(p=>p.id===extra.id);
  if(!product||excludedIds.includes(extra.id))throw new Error('Choose an add-on compatible with this opening or facade service.');
  return product;
 });
 if(products.some(isShutterBox)&&!products.some(isRollerShutter))throw new Error('A shutter box requires roller shutters on the same opening.');
 if(products.filter(isRollerShutter).length>1)throw new Error('Choose one roller shutter type per opening.');
 return extras.flatMap((extra,index)=>{
  const product=products[index];
  const shutter=isRollerShutter(product);
  if(!shutter&&extra.motorPrice!==undefined)throw new Error('Motor prices can only be entered for roller shutter add-ons.');
  if(!shutter&&product.unit!=='sqm'&&(!Number.isFinite(extra.quantity)||extra.quantity<=0||(product.unit==='item'&&!Number.isInteger(extra.quantity))))throw new Error('Enter a valid quantity, area or length. Use whole numbers for items.');
  const charge=catalogCharge(extra.id,shutter?measuredArea:product.unit==='sqm'?area:extra.quantity*openingQuantity,catalog);
  return shutter?[charge,rollerShutterMotorCharge(product.id,extra.motorPrice,openingQuantity)]:[charge];
 });
}
export function priceQuotation(openings:MeasuredOpening[],choices:OpeningChoice[],rawCatalog:CatalogItem[],actor:string,additionalItems:AdditionalChoice[]=[],discountPercent:unknown=0,policy?:QuotationPricingPolicy):QuoteSnapshot {
 const pricingPolicy=normalizeQuotationPricingPolicy(policy);
 const catalog=rawCatalog.map(normalizeCatalogItem);
 const measured=quotableOpenings(openings);
 if(!Array.isArray(choices)||choices.some(c=>!c)||choices.length!==measured.length||new Set(choices.map(c=>c.openingId)).size!==measured.length)throw new Error('Select a system for every opening.');
 const lines=measured.map(opening=>{
  const quantity=opening.quantity===undefined?1:opening.quantity;
  if(!Number.isInteger(quantity)||quantity<1||quantity>10000)throw new Error("Enter a whole-number opening quantity between 1 and 10,000.");
  if(!opening.floor || !opening.room || !Number.isFinite(Number(opening.width)) || !Number.isFinite(Number(opening.height)) || opening.width<=0 || opening.height<=0)throw new Error('Complete all opening measurements first.');
  const choice=choices.find(c=>c.openingId===opening.id);
  if(!choice || !Array.isArray(choice.extras))throw new Error('Invalid opening selections.');
  const area=measuredOpeningArea(opening)*quantity;
  const subframe=priceOpeningSubframe(choice.hasSubframe,opening);
  if(supportsOpeningSubframe(opening)&&choice.extras.some(extra=>extra&&catalog.some(product=>product.id===extra.id&&isSubframe(product))))throw new Error('Use With subframe instead of selecting a catalog subframe for this opening.');
  if(opening.opening_type==='Skylight'){
   if(choice.systemId!==''||choice.systemRate!==undefined||choice.systemModel!==undefined||choice.glassId||choice.curtainWallGlassType!==undefined||choice.extras.length||choice.hasCurtainWallArch)throw new Error('Enter only a unit price for each skylight.');
   const system=skylightCharge(opening,choice.skylightUnitPrice);
   return {opening,area,system,glass:null,extras:[],total:system.total};
  }
  if(choice.skylightUnitPrice!==undefined)throw new Error('Manual skylight prices are available only for skylight openings.');
  // Apply pricing minimums to each physical opening before repetitions.
  // Keep measured area in the snapshot for dimensions and operational use.
  const billableArea=billableOpeningArea(opening,catalog.find(product=>product.id===choice.systemId))*quantity;
  const charge=(id:string)=>catalogCharge(id,catalog.find(p=>p.id===id)?.unit==='sqm'?billableArea:quantity,catalog);
  if(!systemOptions(opening,catalog).some(p=>p.id===choice.systemId))throw new Error('Choose a compatible system for this structural type.');
  const catalogSystem=charge(choice.systemId);
  const system=choice.systemRate===undefined?catalogSystem:quotationSystemCharge(catalogSystem,catalog.find(product=>product.id===choice.systemId),choice.systemRate,pricingPolicy);
  const systemModel=validateAlumexSystemModel(choice.systemModel,opening,catalog.find(product=>product.id===choice.systemId));
  if(choice.glassId&&!glassOptions(opening,catalog,choice.systemId).some(p=>p.id===choice.glassId))throw new Error('Choose a compatible glass option.');
  const glass=choice.glassId?charge(choice.glassId):null;
  const glassType=curtainWallGlassType(choice.curtainWallGlassType,opening.opening_type==='Curtain Wall'&&isCurtainWall(system));
  const arch=choice.hasCurtainWallArch;
  const extras=[...priceExtras(choice.extras,addonOptions(opening,catalog,choice.systemId),catalog,billableArea,[choice.systemId,choice.glassId??''],quantity,area),...priceCurtainWallArch(arch,opening.opening_type==='Curtain Wall',quantity),...subframe];
  if(opening.has_roller_shutter&&!extras.some(isRollerShutter))throw new Error('This window requires roller shutters. Choose a roller shutter add-on.');
  return {opening,area,system,...(systemModel!==undefined?{systemModel}:{}),glass,...(glassType!==undefined?{curtainWallGlassType:glassType}:{}),extras,total:system.total+(glass?.total??0)+extras.reduce((s,p)=>s+p.total,0)};
 });
 if(!Array.isArray(additionalItems)||additionalItems.length>100||additionalItems.some(item=>!item)||new Set(additionalItems.map(item=>item.id)).size!==additionalItems.length)throw new Error('Select each standalone product or service once and enter its measurements or quantity.');
 const additional=additionalItems.map((item:AdditionalChoice)=>{
  const product=additionalOptions(catalog).find(p=>p.id===item.id);
  if(!product)throw new Error('Choose an active standalone product or facade service from the catalog.');
  const facade=catalogKind(product)==='facade';
  const totalArea=usesTotalFacadeArea(item,product);
  const quantity=facade&&!totalArea?measuredFacadeArea(item.measurements??[]):item.quantity;
  const catalogBase=item.id===CURTAIN_WALL_ARCH_ID?curtainWallArchCharge(quantity):catalogCharge(item.id,quantity,catalog);
  if(item.unitRate!==undefined&&!isQuotationCurtainRateEditable(product))throw new Error('Standalone quotation rates are available only for active Curtain Wall priced per m².');
  const base=item.unitRate===undefined?catalogBase:quotationSystemCharge(catalogBase,product,item.unitRate,pricingPolicy);
  const glassType=curtainWallGlassType(item.curtainWallGlassType,isCurtainWall(product));
  const extras=[...priceExtras(item.extras??[],facadeAddonOptions(product,catalog),catalog,quantity),...priceCurtainWallArch(item.hasCurtainWallArch,isCurtainWall(product),1)];
  return {...base,...(totalArea?{areaInput:'total' as const}:{}),...(glassType!==undefined?{curtainWallGlassType:glassType}:{}),...(catalogKind(product)==='addon'?{projectAddon:true as const}:{}),...(facade&&!totalArea?{measurements:item.measurements!.map(s=>({label:s.label.trim(),width:s.width,height:s.height,quantity:s.quantity}))}:{}),...(extras.length?{extras}:{} )};
 });
 const total=lines.reduce((sum,line)=>sum+line.total,0)+additional.reduce((sum,item)=>sum+item.total+(item.extras?.reduce((s,e)=>s+e.total,0)??0),0);
 if(!Number.isSafeInteger(total)||total<0||total===0&&!hasPendingSkylightPrices({lines}))throw new Error('Add a measured opening, facade service or standalone product before quoting.');
 return applyQuotationDiscount({...(pricingPolicy?{pricingPolicy}:{}),lines,additionalItems:additional,...(openings.some(o=>o.opening_type==='Facade')?{facadeMeasurements:openings.filter(o=>o.opening_type==='Facade')}:{ }),total,currency:'IQD',createdAt:new Date().toISOString(),preparedBy:actor},discountPercent);
}
