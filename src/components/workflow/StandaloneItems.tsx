"use client";
import { useEffect, useRef } from 'react';
import { useI18n } from '@/components/i18n/I18nProvider';
import { catalogKind, isCurtainWall, isCurtainWallArch, isDiecut, isPushout } from '@/lib/workflow/catalogRules';
import { additionalOptions, facadeAddonOptions, isFrontek, isQuotationProductRateEditable, quotationChargeTotal, CURTAIN_WALL_ARCH_PRICE, type AdditionalChoice, type SurfaceMeasurement, type CatalogItem, type QuotationPricingPolicy } from '@/lib/workflow/pricing';
import { card, field, secondary } from './ui';
import { CurtainWallGlassTypeField } from './CurtainWallGlassTypeField';
import { QuotationUnitPriceField } from './QuotationUnitPriceField';

export function StandaloneItems({items,catalog,onChange,recordedAreas=[],focusRequest=0}:{recordedAreas?:SurfaceMeasurement[];focusRequest?:number;items:AdditionalChoice[];catalog:CatalogItem[];onChange:(items:AdditionalChoice[])=>void;pricingPolicy?:QuotationPricingPolicy}){
 const {term,formatMoney,formatNumber}=useI18n();
 const productPicker=useRef<HTMLSelectElement>(null);
 const products=additionalOptions(catalog);
 useEffect(()=>{
  if(!focusRequest)return;
  productPicker.current?.focus({preventScroll:true});
  productPicker.current?.scrollIntoView({block:'center'});
 },[focusRequest]);
 const update=(id:string,patch:Partial<AdditionalChoice>)=>onChange(items.map(item=>item.id===id?{...item,...patch}:item));
 const rateLabel=(product:CatalogItem)=>product.unit_price>0?`${formatMoney(product.unit_price)} / ${term(product.unit)}`:term('Price required');
 return <section className={`${card} space-y-5`}>
  <div><h2 className="font-semibold">{term('Standalone products, project add-ons & facade services')}</h2><p className="mt-2 text-sm text-slate-500">{term('Enter total m² for Frontek, measured dimensions for other facade services, and the appropriate quantity for project products and add-ons.')}</p></div>
  <label className="block text-sm">{term('Add product or service')}<select ref={productPicker} aria-label={term('Add product or service')} className={field} value="" onChange={e=>{const product=products.find(p=>p.id===e.target.value);if(product)onChange([...items,{id:product.id,quantity:isFrontek(product)||isDiecut(product)?0:1,...(isFrontek(product)?{areaInput:'total' as const}:catalogKind(product)==='facade'?{measurements:recordedAreas.length?recordedAreas.map(a=>({...a})):[{label:'',width:0,height:0,quantity:1}]}:{}),extras:[]}]);}}><option value="">{term('Choose from the price catalog')}</option>{products.filter(p=>!items.some(item=>item.id===p.id)).map(p=><option key={p.id} value={p.id}>{term(p.name)} · {rateLabel(p)}</option>)}</select></label>
  {items.map(item=>{
   const product=products.find(p=>p.id===item.id)??catalog.find(p=>p.id===item.id);
   const facade=product&&catalogKind(product)==='facade';
   const frontek=isFrontek(product);
   const diecut=isDiecut(product);
   const validCount=Number.isSafeInteger(item.quantity)&&item.quantity>0&&item.quantity<=1000000;
   const validArea=Number.isFinite(item.quantity)&&item.quantity>0&&item.quantity<=1000000;
   const areas=item.measurements??[];
   const extras=item.extras??[];
   const allowed=product?facadeAddonOptions(product,catalog):[];
   const editableRate=isQuotationProductRateEditable(product);
   const unitRate=item.unitRate??product?.unit_price;
   const displayTotal=(quantity:number)=>{try{return unitRate===undefined?null:quotationChargeTotal(quantity,unitRate);}catch{return null;}};
   return <section key={item.id} aria-label={term(product?.name??'Unavailable item')} className="space-y-4 rounded-lg border border-slate-200 p-4">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="font-semibold">{term(product?.name??'Unavailable item')}</h3>{product&&<p className="mt-1 text-xs text-slate-500">{item.unitRate===undefined?rateLabel(product):`${formatMoney(item.unitRate)} / ${term(product.unit==='sqm'?'m²':product.unit==='meter'?'m':product.unit)}`}</p>}</div><button type="button" aria-label={term('Remove {name}',{name:term(product?.name)})} className="min-h-11 px-3 text-sm text-red-700" onClick={()=>onChange(items.filter(x=>x.id!==item.id))}>{term('Remove')}</button></div>
    {product&&isCurtainWall(product)&&<CurtainWallGlassTypeField value={item.curtainWallGlassType} onChange={value=>update(item.id,{curtainWallGlassType:value})}/>}
    {editableRate&&product&&<QuotationUnitPriceField label={term(isCurtainWall(product)?'Curtain Wall service rate (IQD / m²)':'Unit price for {name}',{name:term(product.name)})} value={unitRate} unit={product.unit} onChange={unitRate=>update(item.id,{unitRate})}/>}
    {item.hasCurtainWallArch&&<QuotationUnitPriceField label={term('Curtain Wall Arch unit price')} value={item.curtainWallArchRate??CURTAIN_WALL_ARCH_PRICE} unit="item" onChange={curtainWallArchRate=>update(item.id,{curtainWallArchRate})}/>}
    {frontek?<div>
     <label className="block text-sm">{term('Total area (m²)')}<input required aria-label={term('Total area (m²)')} aria-describedby={`frontek-area-help-${item.id}`} aria-invalid={!validArea} className={`${field} block sm:max-w-xs`} type="number" inputMode="decimal" min="0.000001" max="1000000" step="any" value={item.quantity||''} onChange={event=>update(item.id,{quantity:Number(event.target.value),areaInput:'total',measurements:undefined})}/></label>
     <p id={`frontek-area-help-${item.id}`} className="mt-2 text-xs leading-5 text-slate-600">{term('Enter the total Frontek area for the project.')}</p>
     {validArea&&displayTotal(item.quantity)!==null&&<p className="mt-2 text-sm font-semibold text-slate-900" role="status">{term('Frontek total: {area} m² × {price} = {total}',{area:formatNumber(item.quantity,4),price:formatMoney(unitRate!),total:formatMoney(displayTotal(item.quantity)!)})}</p>}
    </div>:facade?<>
     {recordedAreas.length>0&&<button type="button" className={secondary} onClick={()=>update(item.id,{measurements:recordedAreas.map(a=>({...a}))})}>{term('Use recorded facade dimensions')}</button>}
     {!areas.length&&<p className="text-sm text-amber-800">{term('Enter the measured areas for this facade service.')}</p>}
     {areas.map((area,index)=><fieldset key={index} className="rounded-md bg-slate-50 p-3">
      <legend className="px-1 text-sm font-medium">{term('Facade area {number}',{number:formatNumber(index+1)})}</legend>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-[2fr_1fr_1fr_1fr_auto]">
       <label className="text-sm">{term('Area / elevation name')}<input className={field} maxLength={100} value={area.label} onChange={e=>update(item.id,{measurements:areas.map((a,i)=>i===index?{...a,label:e.target.value}:a)})}/></label>
       {(['width','height','quantity'] as const).map(dimension=><label key={dimension} className="text-sm">{term(dimension==='width'?'Width (m)':dimension==='height'?'Height (m)':'Quantity')}<input type="number" min={dimension==='quantity'?1:0.001} max={dimension==='quantity'?10000:1000} step={dimension==='quantity'?1:0.001} className={field} value={area[dimension]||''} onChange={e=>update(item.id,{measurements:areas.map((a,i)=>i===index?{...a,[dimension]:Number(e.target.value)}:a)})}/></label>)}
       <button type="button" className="min-h-11 self-end px-2 text-sm text-red-700" aria-label={term('Remove facade area {number}',{number:formatNumber(index+1)})} onClick={()=>update(item.id,{measurements:areas.filter((_,i)=>i!==index)})}>{term('Remove')}</button>
      </div>
     </fieldset>)}
     <div className="flex flex-wrap items-center justify-between gap-3"><button type="button" disabled={areas.length>=100} className={secondary} onClick={()=>update(item.id,{measurements:[...areas,{label:'',width:0,height:0,quantity:1}]})}>{term('+ Add measured area')}</button><p className="text-sm font-semibold">{term('Total area')}: {formatNumber(areas.reduce((sum,a)=>sum+a.width*a.height*a.quantity,0),3)} {term('m²')}</p></div>
    </>:<label className="block text-sm">{term(product&&isPushout(product)?'Number of pushouts':product?.unit==='sqm'?'Area (m²)':product?.unit==='meter'?'Length (m)':'Quantity')}<input required={diecut} aria-invalid={diecut?!validCount:undefined} aria-describedby={diecut?`diecut-quantity-help-${item.id}`:undefined} aria-label={term('{name} project quantity',{name:term(product?.name)})} className={`${field} block max-w-40`} type="number" inputMode={product?.unit==='item'?'numeric':'decimal'} min={product?.unit==='item'?1:0.01} max="1000000" step={product?.unit==='item'?1:0.01} value={item.quantity||''} onChange={e=>update(item.id,{quantity:Number(e.target.value)})}/></label>}
    {diecut&&<div className="space-y-2 text-sm text-slate-700"><p id={`diecut-quantity-help-${item.id}`}>{term('Enter the Diecut quantity in whole pieces.')}</p>{validCount&&displayTotal(item.quantity)!==null&&<p role="status" className="font-semibold text-slate-900">{term('Diecut total: {count} × {price} = {total}',{count:formatNumber(item.quantity),price:formatMoney(unitRate!),total:formatMoney(displayTotal(item.quantity)!)})}</p>}</div>}
    {product&&(isCurtainWallArch(product)||isPushout(product))&&<p className="text-xs leading-5 text-slate-600">{term('Enter the total quantity for the whole project. This quantity is independent of curtain wall counts and areas.')}</p>}
    {product&&isPushout(product)&&<div className="space-y-1 text-sm text-blue-900"><p>{term('Pushouts are priced per piece, independently of the curtain wall area.')}</p>{Number.isSafeInteger(item.quantity)&&item.quantity>0&&item.quantity<=1000000&&displayTotal(item.quantity)!==null&&<p className="font-semibold">{term('Pushout total: {count} × {price} = {total}',{count:formatNumber(item.quantity),price:formatMoney(unitRate!),total:formatMoney(displayTotal(item.quantity)!)})}</p>}</div>}
    {!!allowed.length&&<label className="block text-sm">{term('Facade add-on')}<select aria-label={term('Facade add-on')} className={field} value="" onChange={e=>{if(e.target.value)update(item.id,{extras:[...extras,{id:e.target.value,quantity:1}]});}}><option value="">{term('Choose add-on')}</option>{allowed.filter(p=>!extras.some(e=>e.id===p.id)).map(p=><option key={p.id} value={p.id}>{term(p.name)} · {rateLabel(p)}</option>)}</select></label>}
    {extras.map(extra=>{const p=catalog.find(p=>p.id===extra.id);return <div key={extra.id} className="flex flex-wrap items-end gap-3 rounded-md bg-slate-50 p-3"><div className="min-w-0 flex-1 space-y-3 text-sm">{p?.unit==='sqm'?<><p>{term(p.name)}</p><p className="mt-1 text-xs text-slate-500">{term(frontek?'Uses the total Frontek area':'Uses the total measured facade area')}</p></>:<label>{term(p?.name??'Unavailable item')}<input aria-label={term('{name} quantity',{name:term(p?.name)})} type="number" min={p?.unit==='item'?1:0.01} step={p?.unit==='item'?1:0.01} max="1000000" className={field} value={extra.quantity||''} onChange={e=>update(item.id,{extras:extras.map(x=>x.id===extra.id?{...x,quantity:Number(e.target.value)}:x)})}/></label>}{p&&<QuotationUnitPriceField label={term('Unit price for {name}',{name:term(p.name)})} value={extra.unitRate??p.unit_price} unit={p.unit} onChange={unitRate=>update(item.id,{extras:extras.map(x=>x.id===extra.id?{...x,unitRate}:x)})}/>}</div><button type="button" className="min-h-11 px-3 text-sm text-red-700" onClick={()=>update(item.id,{extras:extras.filter(x=>x.id!==extra.id)})}>{term('Remove')}</button>{p&&isPushout(p)&&<p className="w-full text-xs text-slate-500">{term('Each pushout is charged separately at the quotation unit price.')}</p>}</div>;})}
   </section>;
  })}
 </section>;
}
