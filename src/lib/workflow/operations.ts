import type { QuoteSnapshot } from './pricing';
import { alumexSystemLabel } from './alumexModels';
import type { ContractSnapshot } from './types';
// Construct an explicit allowlist. Never spread a commercial snapshot into a manager response.
export function operationalSpecifications(quotation:QuoteSnapshot){
 return quotation.lines.map(line=>({
  openingId:line.opening.id,
  system:alumexSystemLabel(line.system.name,line.systemModel),
  glass:line.glass?.name??'Standard glass',
  extras:line.extras.map(extra=>({name:extra.name,quantity:extra.quantity,unit:extra.unit})),
 }));
}
export function operationalAdditionalItems(quotation:QuoteSnapshot){
 return (quotation.additionalItems??[]).map(item=>({name:item.name,quantity:item.quantity,unit:item.unit,...(item.measurements?{measurements:item.measurements.map(area=>({label:area.label,width:area.width,height:area.height,quantity:area.quantity}))}:{}),...(item.extras?.length?{extras:item.extras.map(extra=>({name:extra.name,quantity:extra.quantity,unit:extra.unit}))}:{})}));
}

// Build an operations copy from the effective signed contract. Financial
// terms, totals, schedules, prices, payment evidence and free-text legal fields
// never cross this boundary.
export function operationalContract(contract:ContractSnapshot,signedAt:string,documentRevision:number|null=null){
 const quotation=contract.quotation;
 return {
  number:contract.number,createdAt:contract.createdAt,signedAt,documentRevision,
  template:contract.template,
  client:{name:contract.client.name,mobile:contract.client.mobile},
  project:{name:contract.project.name,number:contract.project.number,address:contract.project.address},
  openings:quotation.lines.map(line=>({
   id:line.opening.id,floor:line.opening.floor,room:line.opening.room,
   width:line.opening.width,height:line.opening.height,quantity:line.opening.quantity??1,
   opening_type:line.opening.opening_type,opening_direction:line.opening.opening_direction,
  })),
  specifications:operationalSpecifications(quotation),additionalItems:operationalAdditionalItems(quotation),
  openingSpecifications:(contract.agreement2027?.openingSpecifications??[]).map(row=>({
   openingId:row.openingId,aluminumColor:row.aluminumColor,glassColor:row.glassColor,bottomFrame:row.bottomFrame,
  })),
 };
}

export type OperationalContract=ReturnType<typeof operationalContract>;
