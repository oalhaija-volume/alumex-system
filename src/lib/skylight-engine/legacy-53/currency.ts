export type CurrencyPreferences={currency:'USD'|'IQD';iqdPerUsd:string;showUsd?:boolean;showIqd?:boolean;showStandard?:boolean;showLaminated?:boolean};
export type IqdConversion={currency:'IQD';rate:number|null;total:number|null;error?:'rate'|'amount'};
export const glassQuoteVisibility=(p:CurrencyPreferences)=>({showStandard:p.showStandard??true,showLaminated:p.showLaminated??true});
export const currencyVisibility=(p:CurrencyPreferences)=>({showUsd:p.showUsd??true,showIqd:p.showIqd??true});
export const defaultCurrency=(saved?:CurrencyPreferences):CurrencyPreferences=>saved?{...saved,...glassQuoteVisibility(saved)}:{currency:'USD',iqdPerUsd:'',showStandard:true,showLaminated:true};
export function parseExchangeRate(raw:string):number|null{
 const value=raw.trim().replace(/[٠-٩]/g,c=>String(c.charCodeAt(0)-0x660)).replace(/[۰-۹]/g,c=>String(c.charCodeAt(0)-0x6f0)).replaceAll('٬',',').replaceAll('٫','.');
 if(!/^(?:(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{0,6})?|\.\d{1,6})$/.test(value))return null;
 const n=Number(value.replaceAll(',',''));return Number.isFinite(n)&&n>0&&n<=1e9?n:null;
}
export function validateCurrency(value:unknown):asserts value is CurrencyPreferences|undefined{
 if(value===undefined)return;
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('بيانات عملة المبلغ غير صالحة.');
 const v=value as CurrencyPreferences;
 if(!['USD','IQD'].includes(v.currency)||typeof v.iqdPerUsd!=='string'||v.iqdPerUsd.length>64)throw Error('اختر الدولار أو الدينار وأدخل سعر الصرف بصيغة صحيحة.');
 if(v.showUsd!==undefined&&typeof v.showUsd!=='boolean'||v.showIqd!==undefined&&typeof v.showIqd!=='boolean')throw Error('خيارات إظهار التسعيرة غير صالحة.');
 if(v.showStandard!==undefined&&typeof v.showStandard!=='boolean'||v.showLaminated!==undefined&&typeof v.showLaminated!=='boolean')throw Error('خيارات عرض تسعيرتي الزجاج غير صالحة.');
 // An empty rate is a valid unfinished draft; it never produces a converted amount.
 if(v.iqdPerUsd.trim()!==''&&parseExchangeRate(v.iqdPerUsd)===null)throw Error('سعر الصرف غير صالح؛ أدخل عدداً موجباً من الدنانير لكل دولار.');
}
export function convertUsdToIqd(usdTotal:number,rawRate:string):IqdConversion{
 const rate=parseExchangeRate(rawRate);if(rate===null)return{currency:'IQD',rate:null,total:null,error:'rate'};
 const usdCents=Math.round(usdTotal*100);
 if(!Number.isFinite(usdTotal)||usdTotal<0||!Number.isSafeInteger(usdCents))return{currency:'IQD',rate,total:null,error:'amount'};
 // Decimal cents × a six-decimal rate; round only the final IQD total.
 const rateUnits=BigInt(rate.toFixed(6).replace('.','')),divisor=BigInt(100_000_000),rounded=(BigInt(usdCents)*rateUnits+divisor/BigInt(2))/divisor;
 if(rounded>BigInt(Number.MAX_SAFE_INTEGER))return{currency:'IQD',rate,total:null,error:'amount'};
 return{currency:'IQD',rate,total:Number(rounded)};
}
