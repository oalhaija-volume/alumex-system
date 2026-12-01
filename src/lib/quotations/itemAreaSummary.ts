import type { Charge, QuoteSnapshot } from '../workflow/pricing';
import { alumexSystemLabel, type AlumexSystemModel } from '../workflow/alumexModels';

export type QuotationItemAreaSummary = {
 key:string;
 name:string;
 unit:string;
 quantity:number;
};

// Quantities already contain the saved billable basis and repetitions. Rows
// describe each product independently: glazing and add-ons may cover the same
// space as a system, so these rows must not supply a summed project area.
export function quotationItemAreaSummary(quote:Pick<QuoteSnapshot,'lines'|'additionalItems'>):QuotationItemAreaSummary[] {
 const rows=new Map<string,QuotationItemAreaSummary>();
 function add(charge:Charge,systemModel?:AlumexSystemModel,openingSystem=false):void {
  if(!Number.isFinite(charge.quantity)||charge.quantity<=0)return;
  const key=JSON.stringify([charge.id,charge.name,systemModel??'',charge.unit]);
  const existing=rows.get(key);
  if(existing){existing.quantity+=charge.quantity;return;}
  rows.set(key,{key,name:openingSystem?alumexSystemLabel(charge.name,systemModel):charge.name,unit:charge.unit,quantity:charge.quantity});
 }
 for(const line of quote.lines){
  add(line.system,line.systemModel,true);
  if(line.glass)add(line.glass);
  for(const extra of line.extras)add(extra);
 }
 for(const item of quote.additionalItems??[]){
  add(item);
  for(const extra of item.extras??[])add(extra);
 }
 return [...rows.values()];
}
