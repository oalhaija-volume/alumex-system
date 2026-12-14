import {orderQuantity,type Quantity} from './skylight';
import {convertUsdToIqd,type CurrencyPreferences,type IqdConversion} from './currency';
import {isOptionalBasePrice} from '../optional-prices';
export type Prices=Record<string,string>;
export type GlassPricePreset='standard'|'laminated'|'custom';
export const glassPriceRows=['glassRoof','glassSides','glassFacades'] as const;
// USD rates and units transcribed from the user's supplied price sheet.
export const catalogPrices:Readonly<Prices>=Object.freeze({connector:'1.73',mullion:'38.30',transom:'29.80',fix:'15.30',cap:'11.50',cwGasket:'3.00',fixGasket:'1.50',pressureGasket:'1.50',glassRoof:'120.00',glassSides:'120.00',glassFacades:'120.00',brackets:'15.00',sealant:'1.50',screws:'50.00'});
export const defaultPrices=(saved:Prices={}):Prices=>({other:'0',steel:'0',...catalogPrices,...saved});
// Older saved connector rates were USD/metre; never reuse them as USD/piece.
export function pricesForSavedProject(saved:Prices,engineVersion?:string):Prices{return defaultPrices(Number(engineVersion)>=50?saved:{...saved,connector:catalogPrices.connector});}
export function glassPricePreset(prices:Prices):GlassPricePreset{
 if(glassPriceRows.every(id=>prices[id]?.trim()!==''&&Number(prices[id])===120))return 'standard';
 if(glassPriceRows.every(id=>prices[id]?.trim()!==''&&Number(prices[id])===175))return 'laminated';
 return 'custom';
}
export function setGlassPrice(prices:Prices,preset:Exclude<GlassPricePreset,'custom'>):Prices{return{...prices,...Object.fromEntries(glassPriceRows.map(id=>[id,preset==='laminated'?'175.00':'120.00']))};}
export function applyCatalogPrices(prices:Prices):Prices{return setGlassPrice({...prices,...catalogPrices},glassPricePreset(prices)==='laminated'?'laminated':'standard');}
export type QuoteLine={id:string;label:string;unit:Quantity['unit'];quantity:number|null;rate:number|null;amount:number|null};
export type Quote={currency:'USD';conversion?:IqdConversion;lines:QuoteLine[];total:number;complete:boolean;unpriced:string[]};
const cents=(n:number)=>Math.round((n+Number.EPSILON*Math.max(1,Math.abs(n)))*100);
export function quoteQuantities(rows:Quantity[],prices:Prices,waste:number,currency?:CurrencyPreferences):Quote{
 const lines=rows.map(r=>{const raw=prices[r.id],parsed=raw===undefined||raw.trim()===''?(isOptionalBasePrice(r.id)?0:NaN):Number(raw),rate=Number.isFinite(parsed)&&parsed>=0&&parsed<=1e12?parsed:null,quantity=r.unit==='USD'?1:orderQuantity(r,waste),amount=quantity===0?0:rate===null||quantity===null?null:cents(quantity*rate)/100;return{id:r.id,label:r.label,unit:r.unit,quantity,rate,amount};});
 const unpriced=lines.filter(r=>r.amount===null).map(r=>r.id),total=lines.reduce((sum,r)=>sum+(r.amount===null?0:cents(r.amount)),0)/100;
 return{currency:'USD',lines,total,complete:unpriced.length===0,unpriced,...(currency?.currency==='IQD'?{conversion:convertUsdToIqd(total,currency.iqdPerUsd)}:{})};
}

export type GlassQuoteComparison={standard:Quote;laminated:Quote};
// Compare the supplied catalogue glass choices against identical quantities and
// identical non-glass prices; 175 already includes the 55 USD lamination addition.
export function compareGlassQuotes(rows:Quantity[],prices:Prices,waste:number,currency?:CurrencyPreferences):GlassQuoteComparison{
 return{standard:quoteQuantities(rows,setGlassPrice(prices,'standard'),waste,currency),laminated:quoteQuantities(rows,setGlassPrice(prices,'laminated'),waste,currency)};
}
