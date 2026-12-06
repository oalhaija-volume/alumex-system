import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

function modules() {
 const cache=new Map();
 const load=url=>{
  if(cache.has(url.href))return cache.get(url.href);
  const exports={};cache.set(url.href,exports);
  const code=ts.transpileModule(readFileSync(url,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  new Function('require','exports',code)(name=>load(name.startsWith('@/')?new URL(`../src/${name.slice(2)}.ts`,import.meta.url):new URL(`${name}.ts`,url)),exports);
  return exports;
 };
 return path=>load(new URL(`../src/${path}.ts`,import.meta.url));
}
const load=modules();
const {priceQuotation,repriceQuotation,quotationPriceKey,quotableOpenings,skylightCharge,isUnpricedSkylightPrice,isSkylightCharge,isPendingSkylightCharge,hasPendingSkylightPrices,applyQuotationDiscount}=load('lib/workflow/pricing');
const {priceQuotationWithSizeChanges}=load('lib/workflow/openingSizeChanges');
const {normalizeExcludedOpeningIds}=load('lib/workflow/quotationOpenings');
const skylight={id:'roof',floor:'F3',room:'Atrium',width:73,height:252,quantity:1,opening_type:'Skylight',opening_direction:null};
const selection={openingId:skylight.id,systemId:'',skylightUnitPrice:1_250_000,extras:[]};
const quote=(opening=skylight,choice=selection)=>priceQuotation([opening],[choice],[],'indoor-sales');

test('Indoor Sales enters a skylight price per physical item rather than per square metre',()=>{
 const before=structuredClone({skylight,selection});
 const saved=quote();
 assert.deepEqual(saved.lines,[{opening:skylight,area:1.8396,system:{id:'skylight:roof',name:'Skylight',unit:'item',rate:1_250_000,quantity:1,total:1_250_000,rateSource:'quotation'},glass:null,extras:[],total:1_250_000}]);
 assert.equal(saved.total,1_250_000);
 assert.equal(saved.skylightsPricedSeparately,undefined);
 assert.equal(quote({...skylight,width:730,height:2520}).total,saved.total);
 assert.deepEqual({skylight,selection},before);
 assert.equal(quote({...skylight,quantity:2}).total,2_500_000);
 assert.equal(quote({...skylight,quantity:undefined}).total,1_250_000);
});

test('each skylight has its own saved unit price and joins the quotation total with other work',()=>{
 const window={...skylight,id:'window',width:100,height:100,quantity:2,opening_type:'Window',opening_direction:'Sliding'};
 const second={...skylight,id:'second',quantity:3};
 const facade={...skylight,id:'facade',opening_type:'Facade'};
 const catalog=[{id:'system',name:'Alumex System',category:'aluminum_system',unit:'sqm',unit_price:270000,is_active:true}];
 const openings=[window,skylight,second,facade];
 const choices=[{openingId:window.id,systemId:'system',extras:[]},selection,{...selection,openingId:second.id,skylightUnitPrice:750_000}];
 const saved=priceQuotation(openings,choices,catalog,'indoor-sales');
 assert.deepEqual(quotableOpenings(openings),[window,skylight,second]);
 assert.deepEqual(saved.lines.map(line=>line.total),[540_000,1_250_000,2_250_000]);
 assert.equal(saved.total,4_040_000);
 assert.deepEqual(saved.facadeMeasurements,[facade]);
 const discounted=priceQuotation(openings,choices,catalog,'indoor-sales',[],5);
 assert.deepEqual(discounted.discount,{percent:5,subtotal:4_040_000,amount:202_000});
 assert.equal(discounted.total,3_838_000);
 assert.equal(discounted.lines[1].system.rate,1_250_000);
 assert.throws(()=>priceQuotation(openings,choices.slice(0,1),catalog,'indoor-sales'),/^Error: Select a system for every opening\.$/);
});

test('missing or duplicate window selections never ask for a skylight price',()=>{
 const window={...skylight,id:'window',opening_type:'Window',opening_direction:'Hinged'};
 const second={...window,id:'second'};
 const catalog=[{id:'system',name:'Alumex System',category:'aluminum_system',unit:'sqm',unit_price:270000,is_active:true}];
 const choice={openingId:window.id,systemId:'system',extras:[]};
 for(const choices of [[],[choice],[choice,choice]])assert.throws(()=>priceQuotation([window,second],choices,catalog,'indoor-sales'),/^Error: Select a system for every opening\.$/);
});

for(const rate of [-1,1.5,NaN,Infinity,Number.MAX_SAFE_INTEGER+1,'-1','0.5','1250000',' 1250000 ',true,false,{},[]])test(`invalid manual skylight prices cannot produce a quotation: ${String(rate)}`,()=>{
 assert.throws(()=>quote(skylight,{...selection,skylightUnitPrice:rate}),/skylight price greater than zero in whole IQD/);
});

for(const rate of [undefined,null,0,'',' \t\n ','0','0.00',' 0 ','-0'])test(`an absent Skylight price is normalized to TBD: ${JSON.stringify(rate)}`,()=>{
 assert.equal(isUnpricedSkylightPrice(rate),true);
 const saved=quote({...skylight,quantity:2},{...selection,skylightUnitPrice:rate});
 assert.deepEqual(saved.lines[0].system,{id:'skylight:roof',name:'Skylight',unit:'item',rate:0,quantity:2,total:0,rateSource:'quotation',pricePending:true});
 assert.equal(saved.total,0);
 assert.equal(hasPendingSkylightPrices(saved),true);
 assert.equal(repriceQuotation(saved,[],'indoor-sales').total,0);
 assert.deepEqual(repriceQuotation(saved,[],'indoor-sales').lines,saved.lines);
});

test('only missing values are classified as an unpriced Skylight',()=>{
 for(const rate of [1,750000,-1,1.5,NaN,Infinity,Number.MAX_SAFE_INTEGER+1,'-1','0.5','750000',' 750000 ',true,false,{},[]])assert.equal(isUnpricedSkylightPrice(rate),false);
});

test('an omitted Skylight price creates an explicit TBD charge and permits a pending-only quotation',()=>{
 const saved=quote({...skylight,quantity:2},{...selection,skylightUnitPrice:undefined});
 assert.deepEqual(saved.lines[0].system,{id:'skylight:roof',name:'Skylight',unit:'item',rate:0,quantity:2,total:0,rateSource:'quotation',pricePending:true});
 assert.equal(saved.total,0);
 assert.equal(saved.lines[0].total,0);
 assert.equal(hasPendingSkylightPrices(saved),true);
 assert.equal(isPendingSkylightCharge(saved.lines[0].system,saved.lines[0].opening),true);
 const before=structuredClone(saved);
 assert.deepEqual(repriceQuotation(saved,[],'another-indoor').lines,saved.lines);
 assert.equal(repriceQuotation(saved,[],'another-indoor').total,0);
 assert.deepEqual(applyQuotationDiscount(saved,5).discount,{percent:5,subtotal:0,amount:0});
 assert.deepEqual(saved,before);
});

test('TBD Skylights stay outside known totals while retaining their measured count and dimensions',()=>{
 const second={...skylight,id:'second',quantity:3};
 const saved=priceQuotation([skylight,second],[selection,{...selection,openingId:second.id,skylightUnitPrice:undefined}],[],'indoor-sales');
 assert.equal(saved.total,1_250_000);
 assert.equal(saved.lines[1].system.quantity,3);
 assert.deepEqual(saved.lines[1].opening,second);
 assert.equal(hasPendingSkylightPrices(saved),true);
 assert.equal(applyQuotationDiscount(saved,5).total,1_187_500);
});

test('only a canonical pending Skylight may carry a zero quotation amount',()=>{
 const pending=quote(skylight,{...selection,skylightUnitPrice:undefined});
 for(const patch of [{pricePending:undefined},{pricePending:false},{rate:1},{rate:null},{rate:''},{rate:' '},{rate:'0'},{rate:'0.00'},{total:1},{name:'Another product'},{id:'system'},{quantity:2},{motorFor:'motor'}]){
  const invalid=structuredClone(pending);Object.assign(invalid.lines[0].system,patch);
  assert.equal(isSkylightCharge(invalid.lines[0].system,invalid.lines[0].opening),false);
  assert.throws(()=>repriceQuotation(invalid,[],'indoor-sales'),/Review the skylight price/);
  assert.throws(()=>applyQuotationDiscount(invalid),/Invalid quotation amount/);
 }
 const forged=structuredClone(pending);forged.lines[0].opening.opening_type='Window';
 assert.throws(()=>applyQuotationDiscount(forged),/Invalid quotation amount/);
 const priced=quote();priced.lines[0].system.pricePending=true;
 assert.equal(isSkylightCharge(priced.lines[0].system,priced.lines[0].opening),false);
 assert.throws(()=>applyQuotationDiscount(priced),/Invalid quotation amount/);
 assert.throws(()=>applyQuotationDiscount({...pending,lines:[]}),/Add a measured opening/);
});

test('skylight count and total must be valid and safe whole numbers',()=>{
 for(const quantity of [0,-1,1.5,10001,NaN,Infinity,'2',null])assert.throws(()=>quote({...skylight,quantity}));
 assert.equal(quote(skylight,{...selection,skylightUnitPrice:1}).total,1);
 assert.throws(()=>quote({...skylight,quantity:2},{...selection,skylightUnitPrice:Number.MAX_SAFE_INTEGER}),/Invalid skylight quantity or total/);
});

test('manual skylight entry cannot masquerade as a catalog system, glass option, or add-on',()=>{
 for(const patch of [{systemId:'system'},{systemRate:270000},{systemModel:'A16'},{glassId:'glass'},{curtainWallGlassType:'single'},{extras:[{id:'addon',quantity:1}]},{hasCurtainWallArch:true}]){
  assert.throws(()=>quote(skylight,{...selection,...patch}),/only a unit price for each skylight/);
 }
 const window={...skylight,opening_type:'Window'};
 assert.throws(()=>quote(window),/only for skylight openings/);
 for(const skylightUnitPrice of [null,0,'',' ','0','0.00'])assert.throws(()=>quote(window,{...selection,skylightUnitPrice}),/only for skylight openings/);
});

test('catalog refresh retains entered skylight rates and validates the stored charge',()=>{
 const saved=quote({...skylight,quantity:2});
 const before=structuredClone(saved);
 const refreshed=repriceQuotation(saved,[],'sales-manager');
 assert.deepEqual(refreshed.lines,saved.lines);
 assert.equal(refreshed.total,2_500_000);
 assert.equal(refreshed.preparedBy,'sales-manager');
 assert.equal(quotationPriceKey(refreshed),quotationPriceKey(saved));
 assert.deepEqual(saved,before);
 assert.equal(isSkylightCharge(saved.lines[0].system,saved.lines[0].opening),true);
 for(const patch of [{id:'system'},{name:'Another product'},{unit:'sqm'},{quantity:1},{rate:0},{rateSource:undefined},{total:1},{motorFor:'shutter'}]){
  const invalid=structuredClone(saved);Object.assign(invalid.lines[0].system,patch);
  assert.equal(isSkylightCharge(invalid.lines[0].system,invalid.lines[0].opening),false);
  assert.throws(()=>repriceQuotation(invalid,[],'indoor-sales'),/Review the skylight price/);
 }
 for(const patch of [{glass:skylightCharge(skylight,1)},{extras:[skylightCharge(skylight,1)]},{systemModel:'A16'},{curtainWallGlassType:'single'}]){
  const invalid=structuredClone(saved);Object.assign(invalid.lines[0],patch);
  assert.throws(()=>repriceQuotation(invalid,[],'indoor-sales'),/Review the skylight price/);
 }
});

test('editing a saved quotation retains a newly entered skylight price instead of restoring the prior price',()=>{
 const saved=quote();
 const revised=priceQuotationWithSizeChanges([skylight],[{...selection,skylightUnitPrice:900_000}],[],'indoor-sales',[],0,saved);
 assert.equal(revised.lines[0].system.rate,900_000);
 assert.equal(revised.total,900_000);
 assert.notEqual(quotationPriceKey(revised),quotationPriceKey(saved));
});

test('Skylight prices can be cleared to TBD, reopened, and then priced without restoring a prior rate',()=>{
 const saved=quote(),choice={...selection,skylightUnitPrice:undefined};
 const cleared=priceQuotationWithSizeChanges([skylight],[choice],[],'indoor-sales',[],0,saved);
 assert.equal(cleared.total,0);
 assert.equal(cleared.lines[0].system.pricePending,true);
 assert.notEqual(quotationPriceKey(cleared),quotationPriceKey(saved));
 const reopened=priceQuotationWithSizeChanges([skylight],[choice],[],'indoor-sales',[],0,cleared);
 assert.deepEqual(reopened.lines,cleared.lines);
 const priced=priceQuotationWithSizeChanges([skylight],[selection],[],'indoor-sales',[],0,reopened);
 assert.equal(priced.total,1_250_000);
 assert.equal(Object.hasOwn(priced.lines[0].system,'pricePending'),false);
});

test('blank, null and zero Skylight selections clear a saved price without restoring it on revision',()=>{
 const saved=quote(),before=structuredClone(saved);
 for(const skylightUnitPrice of [undefined,null,0,'',' ','0','0.00',' 0 ']){
  const choice={...selection,skylightUnitPrice};
  const cleared=priceQuotationWithSizeChanges([skylight],[choice],[],'indoor-sales',[],0,saved);
  assert.equal(cleared.total,0);
  assert.equal(cleared.lines[0].system.pricePending,true);
  assert.equal(cleared.lines[0].system.rate,0);
  assert.equal(isSkylightCharge(cleared.lines[0].system,skylight),true);
 }
 assert.deepEqual(saved,before);
});

test('catalog refresh of a legacy quotation does not invent a skylight charge',()=>{
 const catalog=[{id:'system',name:'Alumex System',category:'aluminum_system',unit:'sqm',unit_price:270000,is_active:true}];
 const window={...skylight,opening_type:'Window',width:100,height:100};
 const saved=priceQuotation([window],[{openingId:window.id,systemId:'system',extras:[]}],catalog,'original-sales');
 saved.skylightsPricedSeparately=true;
 const refreshed=repriceQuotation(saved,catalog,'indoor-sales');
 assert.equal(refreshed.total,270000);
 assert.equal(refreshed.lines.length,1);
 assert.equal(refreshed.skylightsPricedSeparately,true);
});

test('recorded skylights support quotation-only exclusions without changing their measurements',()=>{
 assert.deepEqual(normalizeExcludedOpeningIds([skylight],[skylight.id]),[skylight.id]);
 assert.throws(()=>normalizeExcludedOpeningIds([{...skylight,opening_type:'Facade'}],[skylight.id]));
 assert.deepEqual(skylight,{id:'roof',floor:'F3',room:'Atrium',width:73,height:252,quantity:1,opening_type:'Skylight',opening_direction:null});
});
