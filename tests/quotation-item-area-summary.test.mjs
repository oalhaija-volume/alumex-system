import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

function load(path, dependencies = {}) {
 const source=ts.transpileModule(readFileSync(new URL(path,import.meta.url),'utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
 }).outputText;
 const exports={};
 new Function('require','exports',source)(name=>{
  assert.ok(name in dependencies,`Unexpected dependency: ${name}`);
  return dependencies[name];
 },exports);
 return exports;
}
const rules=load('../src/lib/workflow/catalogRules.ts');
const models=load('../src/lib/workflow/alumexModels.ts',{'./catalogRules':rules});
const {quotationItemAreaSummary}=load('../src/lib/quotations/itemAreaSummary.ts',{'../workflow/alumexModels':models});
const {quotationItemGroups}=load('../src/lib/quotations/itemGroups.ts');
const charge=(id,name,quantity,unit='sqm',rate=280000)=>({id,name,quantity,unit,rate,total:Math.round(quantity*rate)});
function line(id,system,{model,glass=null,extras=[],width=50,height=50,count=3,type='Window',direction='Sliding'}={}) {
 return {opening:{id,floor:'GF',room:'Office',width,height,quantity:count,opening_type:type,opening_direction:direction},system,...(model===undefined?{}:{systemModel:model}),glass,extras,area:width*height/10000*count,total:system.total+(glass?.total??0)+extras.reduce((sum,extra)=>sum+extra.total,0)};
}
function freeze(value) {
 if(value&&typeof value==='object'){Object.values(value).forEach(freeze);Object.freeze(value);}
 return value;
}
const named=(rows,name,unit='sqm')=>rows.find(row=>row.name===name&&row.unit===unit);

test('a mixed 57-line quotation summarizes every saved product and retains the physical area calculation',()=>{
 const windows=Array.from({length:50},(_,index)=>line(`window-${index}`,charge('alumex','Alumex System',3.75),{
  model:index%2===0?'A16':'A16 Pro',width:100,height:125,count:3,
  glass:charge('glass','Low-E Glass',3.75,'sqm',20000),
  extras:[charge('film','Glass film',3.75,'sqm',5000),charge('handle','Handle',3,'item',10000)],
 }));
 const louvers=Array.from({length:5},(_,index)=>line(`louver-${index}`,charge('louver','Louver',2),{type:'Louver',direction:'Hinged',count:2}));
 const curtain=Array.from({length:2},(_,index)=>line(`curtain-${index}`,charge('curtain','Curtain Wall',6.5),{type:'Curtain Wall',direction:null,count:1}));
 const quote={lines:[...windows,...louvers,...curtain],additionalItems:[
  {...charge('frontek','Frontek',6500,'sqm',200000),areaInput:'total'},
  {...charge('curtain','Curtain Wall',10),extras:[charge('film','Glass film',10,'sqm',5000)]},
  {...charge('sub-frame','Sub Frame',5,'item',38000),projectAddon:true},
  charge('arch','Curtain Wall Arch',4,'item',150000),
 ]};
 const before=structuredClone(quote),physicalBefore=quotationItemGroups(quote).reduce((sum,group)=>sum+group.billableArea,0);
 freeze(quote);
 const rows=quotationItemAreaSummary(quote);
 assert.equal(quote.lines.length,57);
 assert.equal(named(rows,'ALUMEX A16').quantity,93.75);
 assert.equal(named(rows,'ALUMEX A16 Pro').quantity,93.75);
 assert.equal(named(rows,'Low-E Glass').quantity,187.5);
 assert.equal(named(rows,'Glass film').quantity,197.5);
 assert.equal(named(rows,'Handle','item').quantity,150);
 assert.equal(named(rows,'Louver').quantity,10);
 assert.equal(named(rows,'Curtain Wall').quantity,23);
 assert.equal(named(rows,'Frontek').quantity,6500);
 assert.equal(named(rows,'Sub Frame','item').quantity,5);
 assert.equal(named(rows,'Curtain Wall Arch','item').quantity,4);
 assert.equal(rows.length,10);
 assert.equal(physicalBefore,6720.5);
 assert.equal(quotationItemGroups(quote).reduce((sum,group)=>sum+group.billableArea,0),physicalBefore);
 assert.deepEqual(quote,before,'Display summaries cannot change saved prices, counts, or dimensions');
});

test('minimum areas and repeated openings use saved quantities without repricing or multiplying twice',()=>{
 const quote={lines:[
  line('small-window',charge('alumex','Alumex System',3),{model:'A16 Pro+',width:50,height:50,count:3}),
  line('small-louver',charge('louver','Louver',1),{type:'Louver',direction:'Hinged',width:50,height:50,count:1}),
  line('historical-louver',charge('louver','Louver',0.4),{type:'Louver',direction:'Hinged',width:40,height:100,count:5}),
 ]};
 const rows=quotationItemAreaSummary(quote);
 assert.equal(named(rows,'ALUMEX A16 Pro+').quantity,3);
 assert.equal(named(rows,'Louver').quantity,1.4,'A historical saved billing basis must not be replaced with current minimums');
});

test('different model variants remain separate while rates do not split the same product area',()=>{
 const quote={lines:[
  line('a16-one',charge('alumex','Alumex System',1,'sqm',280000),{model:'A16'}),
  line('a16-other-price',charge('alumex','Alumex System',2,'sqm',260000),{model:'A16'}),
  line('pro',charge('alumex','Alumex System',4,'sqm',295000),{model:'A16 Pro'}),
  line('plus',charge('alumex','Alumex System',8,'sqm',300000),{model:'A16 Pro+'}),
  line('legacy',charge('alumex','Alumex System',16)),
 ]};
 const rows=quotationItemAreaSummary(quote);
 assert.deepEqual(rows.map(row=>[row.name,row.quantity]),[['ALUMEX A16',3],['ALUMEX A16 Pro',4],['ALUMEX A16 Pro+',8],['Alumex System',16]]);
});

test('saved product IDs, exact names and units cannot collapse into one misleading row',()=>{
 const quote={lines:[],additionalItems:[
  charge('first','Custom product',1),charge('second','Custom product',2),
  charge('first','Custom product Ex',4),charge('first','Custom product',8,'item'),
  charge('first','Custom product',16,'meter'),charge('first','Custom product',32,'project'),
 ]};
 const rows=quotationItemAreaSummary(quote);
 assert.equal(rows.length,6);
 assert.equal(new Set(rows.map(row=>row.key)).size,6);
 assert.deepEqual(rows.map(row=>[row.name,row.unit,row.quantity]),[
  ['Custom product','sqm',1],['Custom product','sqm',2],['Custom product Ex','sqm',4],
  ['Custom product','item',8],['Custom product','meter',16],['Custom product','project',32],
 ]);
});

test('standalone counts, metre lengths and project quantities never acquire an invented square-metre value',()=>{
 const rows=quotationItemAreaSummary({lines:[],additionalItems:[
  {...charge('sub-frame','Sub Frame',5,'item'),projectAddon:true},
  charge('bars','Georgian bars',12.75,'meter'),charge('install','Installation',1,'project'),
 ]});
 assert.deepEqual(rows.map(row=>[row.name,row.unit,row.quantity]),[['Sub Frame','item',5],['Georgian bars','meter',12.75],['Installation','project',1]]);
 assert.equal(rows.some(row=>row.unit==='sqm'),false);
 assert.equal(rows.some(row=>Object.hasOwn(row,'area')),false);
});

test('raw saved decimal quantities retain their precision until document formatting',()=>{
 const quote={lines:[line('one',charge('system','Alumex System',1.23456789)),line('two',charge('system','Alumex System',2.00000001))]};
 const row=quotationItemAreaSummary(quote)[0];
 assert.ok(Math.abs(row.quantity-3.2345679)<1e-12);
 assert.notEqual(row.quantity,Number(row.quantity.toFixed(4)),'The domain helper must not round saved m² before rendering');
});

test('the contract summary reads the saved contract quotation independently of newer project revisions',()=>{
 const quotation={lines:[line('old',charge('louver','Louver',1))]};
 const contract={quotation:structuredClone(quotation),number:'CT-OLD'};
 const revised={lines:[line('old',charge('louver','Louver',2))]};
 assert.equal(quotationItemAreaSummary(contract.quotation)[0].quantity,1);
 assert.equal(quotationItemAreaSummary(revised)[0].quantity,2);
 assert.equal(contract.quotation.lines[0].system.quantity,1);
});

test('empty documents and unused zero-quantity placeholders do not manufacture item totals',()=>{
 assert.deepEqual(quotationItemAreaSummary({lines:[]}),[]);
 const rows=quotationItemAreaSummary({lines:[],additionalItems:[
  charge('unused','Optional glass',0),charge('invalid','Invalid placeholder',NaN),
  charge('negative','Cancelled placeholder',-1),charge('free','Included service',2,'sqm',0),
 ]});
 assert.deepEqual(rows.map(row=>[row.name,row.quantity]),[['Included service',2]]);
});
