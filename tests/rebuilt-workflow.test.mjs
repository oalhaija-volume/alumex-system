import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

// Keep unrelated workflow fixtures in the first half of Baghdad's month.
test.beforeEach(context => {
  context.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-14T08:00:00Z') });
});

function load(path,dependencies={}){
 const source=ts.transpileModule(readFileSync(new URL(path,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const exports={};new Function('require','exports',source)(name=>{if(name==='@/lib/auth/roles')return {...load('../src/lib/auth/roles.ts',{}),...(dependencies?.[name]??{})};if(['@/lib/workflow/projectList','@/lib/workflow/projectListServer','@/lib/dashboard/projectSearch','@/lib/dashboard/outdoorProjectFilters','@/lib/workflow/projectDate','@/lib/intake/projectDate'].includes(name))return load('../src/'+name.slice(2)+'.ts');if(name==='./projectList')return load('../src/lib/workflow/projectList.ts');if(name==='@/lib/intake/outdoorRotationSchedule')return load('../src/lib/intake/outdoorRotationSchedule.ts',{});if(name==='@/lib/workflow/openingSizeChanges')return openingSizeChanges;if(name==='@/lib/contracts/agreement2027Server')return agreementServer;if(name==='@/lib/contracts/numbering')return load('../src/lib/contracts/numbering.ts');if(name==='@/lib/intake/projectBranch')return load('../src/lib/intake/projectBranch.ts');if(name==='@/lib/auth/outdoorTeams')return load('../src/lib/auth/outdoorTeams.ts',{});if(name==='@/lib/workflow/projectName')return load('../src/lib/workflow/projectName.ts',{});if(name==='@/lib/measurements/visitHistory')return load('../src/lib/measurements/visitHistory.ts');if(name==='@/lib/auth/projectBranchAccess')return load('../src/lib/auth/projectBranchAccess.ts',{});if(name==='@/lib/workflow/reactivation')return load('../src/lib/workflow/reactivation.ts');if(name==='@/lib/offline/device')return load('../src/lib/offline/device.ts');if(name==='@/lib/measurements/measurementDelay')return load('../src/lib/measurements/measurementDelay.ts');if(name==='@/lib/auth/permissions')return load('../src/lib/auth/permissions.ts');if(!(name in dependencies))throw Error(name);return dependencies[name];},exports);return exports;
}
const termsData=JSON.parse(readFileSync(new URL('../src/lib/contracts/uploadedTerms.json',import.meta.url),'utf8'));
const uploadedTerms=load('../src/lib/contracts/uploadedTerms.ts',{'./uploadedTerms.json':{default:termsData}});
const agreementContent=load('../src/lib/contracts/agreement2027Content.ts');
const agreementTypes=load('../src/lib/contracts/agreement2027Types.ts');
const agreementModel=load('../src/lib/contracts/agreement2027.ts',{'./agreement2027Content':agreementContent,'./agreement2027Types':agreementTypes});
// Source lookups are covered by agreement-2027-server.test.mjs. These route
// fixtures retain their focus on canonical terms and issuing-branch attribution.
const agreementServer={...agreementContent,loadAgreement2027Snapshot:async(admin,projectId,quote,kind)=>agreementModel.buildAgreement2027Snapshot(quote,kind,{...agreementModel.emptyAgreement2027Fields(),clientLegalName:'Client',directPhone:'07000',clientClassification:'فرد'})};

const catalogRules=load('../src/lib/workflow/catalogRules.ts');
const alumexModels=load('../src/lib/workflow/alumexModels.ts',{'./catalogRules':catalogRules});
const pricing=load('../src/lib/workflow/pricing.ts',{'./catalogRules':catalogRules, './alumexModels': alumexModels});
const openingSizeChanges=load('../src/lib/workflow/openingSizeChanges.ts',{'./pricing':pricing});
const registration=load('../src/lib/measurements/registrationOpening.ts');
const quotationOpenings=load('../src/lib/workflow/quotationOpenings.ts',{'@/lib/measurements/registrationOpening':registration});
const opening={id:'opening',floor:'Ground',room:'Kitchen',width:120,height:150,opening_type:'Window',opening_direction:'Sliding'};
const catalog=[{id:'alumex',name:'Alumex System',category:'aluminum_system',unit:'sqm',unit_price:270000,is_active:true},{id:'glass',name:'Low-E Glass',category:'addon',unit:'sqm',unit_price:25000,is_active:true},{id:'closer',name:'Closer',category:'addon',unit:'item',unit_price:10000,is_active:true},{id:'unpriced',name:'Other System',category:'aluminum_system',unit:'sqm',unit_price:0,is_active:true}];
catalog.push({id:'swing',name:'A Swing Door',category:'addon',unit:'item',unit_price:10000,is_active:true});
const choice={openingId:'opening',systemId:'alumex',glassId:'glass',extras:[{id:'closer',quantity:2}]};
test('catalog rates and measured area determine each opening, glass and add-on total',()=>{
 const q=pricing.priceQuotation([opening],[{...choice,unit_price:1,total:1}],catalog,'actor');
 assert.equal(q.total,551000);assert.equal(q.lines[0].system.rate,270000);assert.equal(q.lines[0].area,1.8);assert.equal(q.preparedBy,'actor');
});
test('quote snapshot retains rate after catalog changes',()=>{
 const prices=structuredClone(catalog);const q=pricing.priceQuotation([opening],[choice],prices,'actor');prices[0].unit_price=1;assert.equal(q.lines[0].system.rate,270000);
});
test('zero, inactive, missing and incompatible system choices cannot be quoted',()=>{
 for(const systemId of ['unpriced','missing','glass'])assert.throws(()=>pricing.priceQuotation([opening],[{...choice,systemId}],catalog,'actor'));
 assert.throws(()=>pricing.priceQuotation([opening],[choice],catalog.map(x=>({...x,is_active:false})),'actor'));
 assert.throws(()=>pricing.priceQuotation([{...opening,opening_type:'Skylight'}],[choice],catalog,'actor'));
});
test('duplicate or missing openings/add-ons and invalid dimensions or quantities are rejected',()=>{
 for(const choices of [[],[choice,choice],[{...choice,extras:[choice.extras[0],choice.extras[0]]}],[{...choice,extras:[{id:'closer',quantity:-1}]}]])assert.throws(()=>pricing.priceQuotation([opening],choices,catalog,'actor'));
 for(const width of [0,-1,NaN,Infinity])assert.throws(()=>pricing.priceQuotation([{...opening,width}],[choice],catalog,'actor'));
});
test('default matches movement-specific Alumex when configured; structural products stay separate',()=>{
 assert.equal(pricing.defaultSystem(opening,catalog).id,'alumex');
 assert.equal(pricing.defaultSystem(opening,[...catalog,{...catalog[0],id:'specific',name:'Alumex Sliding Window'}]).id,'specific');
 assert.equal(pricing.defaultSystem({...opening,opening_type:'Louver'},catalog),undefined);
});
const permissions=load('../src/lib/auth/permissions.ts');
for(const role of ['Operations Manager','Project Manager'])test(`${role} cannot access HR, quotations, contracts or catalog`,()=>{
 assert.equal(permissions.defaultRouteForRole(role),'/dashboard');
 for(const path of ['/hr','/catalog','/projects','/quotation/11111111-1111-4111-8111-111111111111','/contract/11111111-1111-4111-8111-111111111111'])assert.equal(permissions.canAccessRoute(path,role),false);
 assert.equal(permissions.canAccessRoute('/operations',role),true);
});
test('HR has employee workspace only and legacy routes remain inaccessible',()=>{
 assert.equal(permissions.defaultRouteForRole('HR'),'/dashboard');assert.equal(permissions.canAccessRoute('/hr','HR'),true);
 for(const path of ['/factory','/contracts','/quotations'])assert.equal(permissions.canAccessRoute(path,'Admin'),false);
 assert.equal(permissions.canAccessRoute('/finance','HR'),false);assert.equal(permissions.canAccessRoute('/finance','Admin'),true);
});
const json={NextResponse:{json:(body,options)=>({body,status:options?.status??200})}};
for(const role of ['Operations Manager','Project Manager'])test(`${role} is rejected by commercial API before database access`,async()=>{
 const route=load('../src/app/api/sales-flow/[projectId]/route.ts',{'next/server':json,'@/lib/workflow/access':{salesProject:async()=>({response:{status:403}})},'@/lib/workflow/pricing':pricing,'@/lib/workflow/quotationOpenings':quotationOpenings,'@/lib/contracts/uploadedTerms':uploadedTerms});
 const context={params:Promise.resolve({projectId:'project'})};assert.equal((await route.GET(new Request('https://example.test'),context)).status,403);assert.equal((await route.POST(new Request('https://example.test',{method:'POST'}),context)).status,403);
});
test('operations acceptance never returns the commercial RPC record',async()=>{
 const route=load('../src/app/api/operations/route.ts',{'next/server':json,'@/lib/auth/adminServer':{requireRole:async()=>({ok:true,role:'Operations Manager',profile:{branch:'Karkh'},user:{id:'actor'}})},'@/lib/workflow/operations':load('../src/lib/workflow/operations.ts',{'./alumexModels':alumexModels}),'@/lib/supabase/admin':{createAdminClient:()=>({from:()=>({select(){return this;},is(){return this;},eq(){return this;},maybeSingle:async()=>({data:{branch:'Karkh'}})}),rpc:async()=>({data:{quotation:{total:9000},contract:{},evidence:{signature:'secret'}},error:null})})}});
 const result=await route.POST({json:async()=>({projectId:'project',revision:3})});assert.deepEqual(result.body,{ok:true});
});
test('stale quotation revision never reaches the transition RPC',async()=>{
 let calls=0;
 const admin={from(){return {select(){return this;},is(){return this;},eq(){return this;},maybeSingle:async()=>({data:{revision:4,stage:'quotation'},error:null})};},rpc:()=>{calls++;}};
 const route=load('../src/app/api/sales-flow/[projectId]/route.ts',{'next/server':json,'@/lib/workflow/access':{salesProject:async()=>({admin,auth:{user:{id:'actor'}},project:{id:'project'}})},'@/lib/workflow/pricing':pricing,'@/lib/workflow/quotationOpenings':quotationOpenings,'@/lib/contracts/uploadedTerms':uploadedTerms});
 const result=await route.POST(new Request('https://example.test',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'approve',revision:3,confirmed:true})}),{params:Promise.resolve({projectId:'project'})});
 assert.equal(result.status,409);assert.equal(calls,0);
});
for(const body of [{method:'digital',signature:''},{method:'upload'},{method:'digital',signature:'data:image/png;base64,forged'}])test(`unsigned/invalid ${body.method} evidence cannot trigger handoff`,async()=>{
 let calls=0;
 const admin={from(){return {select(){return this;},is(){return this;},eq(){return this;},maybeSingle:async()=>({data:{revision:4,stage:'contract'},error:null})};},rpc:()=>{calls++;}};
 const route=load('../src/app/api/sales-flow/[projectId]/route.ts',{'next/server':json,'@/lib/workflow/access':{salesProject:async()=>({admin,auth:{user:{id:'actor'}},project:{id:'project'}})},'@/lib/workflow/pricing':pricing,'@/lib/workflow/quotationOpenings':quotationOpenings,'@/lib/contracts/uploadedTerms':uploadedTerms});
 const result=await route.POST(new Request('https://example.test',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'sign',revision:4,signer:'Client',consent:true,...body})}),{params:Promise.resolve({projectId:'project'})});
 assert.equal(result.status,400);assert.equal(calls,0);
});
const username=load('../src/lib/auth/username.ts');
const roles=load('../src/lib/auth/roles.ts');
function employeeRoute(admin,actorRole='Admin'){
 return load('../src/app/api/admin/users/route.ts',{'next/server':json,'@/lib/auth/adminServer':{requireRole:async()=>({ok:true,user:{id:'verified-actor'},role:actorRole,profile:{branch:actorRole==='HR'?'Rasafa':'Karkh'}})},'@/lib/auth/roles':roles,'@/lib/auth/username':username,'@/lib/supabase/admin':{createAdminClient:()=>admin},'@/lib/supabase/config':{hasSupabaseServiceRoleKey:()=>true}});
}
test('HR requires manually entered credentials and cannot grant Admin',async()=>{
 const route=employeeRoute({},'HR');
 assert.equal((await route.POST({json:async()=>({fullName:'Employee',role:'Indoor Sales'})})).status,400);
 assert.equal((await route.POST({json:async()=>({fullName:'Employee',role:'Admin',username:'employee',password:'secure-example'})})).status,403);
});
test('manager provisioning fails closed when database privacy rules are absent',async()=>{
 let created=false;const route=employeeRoute({rpc:async()=>({error:{code:'missing'}}),auth:{admin:{createUser:()=>{created=true;}}}});
 for(const role of ['Operations Manager','Project Manager'])assert.equal((await route.POST({json:async()=>({fullName:'Employee',role,branch:'Karkh',username:'employee',password:'secure-example'})})).status,503);
 assert.equal(created,false);
});
test('employee creation passes password only to Auth, never profile or response',async()=>{
 let authInput,profileInput;const route=employeeRoute({from(){return {select(){return this;},is(){return this;},eq(){return this;},maybeSingle:async()=>({data:null,error:null}),upsert:async(value)=>{profileInput=value;return {error:null};}};},auth:{admin:{createUser:async(value)=>{authInput=value;return {data:{user:{id:'new-user'}},error:null};}}}});
 const result=await route.POST({json:async()=>({fullName:'New Employee',role:'Indoor Sales',branch:'Karkh',username:'New.User',password:' pass with spaces '})});
 assert.equal(result.status,201);assert.equal(authInput.password,' pass with spaces ');assert.equal(profileInput.username,'new.user');assert.equal(profileInput.full_name,'New Employee');assert.equal(profileInput.branch,'Karkh');assert.equal('password' in profileInput,false);assert.equal(JSON.stringify(result).includes('pass with spaces'),false);
});

test('operations specification projection excludes all monetary and contractual fields',()=>{
 const operations=load('../src/lib/workflow/operations.ts',{'./alumexModels':alumexModels});
 const quote=pricing.priceQuotation([opening],[choice],catalog,'actor');
 const safe=operations.operationalSpecifications(quote);
 assert.deepEqual(safe,[{openingId:'opening',system:'Alumex System',glass:'Low-E Glass',extras:[{name:'Closer',quantity:2,unit:'item'}]}]);
 assert.equal(/rate|price|total|signature|contract/i.test(JSON.stringify(safe)),false);
});

for(const template of ['residential','commercial'])test(`contract generation saves the selected ${template} terms and the approved amount`,async()=>{
 let input;
 const admin={from(){return {select(){return this;},is(){return this;},eq(){return this;},maybeSingle:async()=>({data:{revision:2,stage:'approved',quotation:pricing.priceQuotation([opening],[choice],catalog,'approved-author')},error:null}),single:async()=>({data:{name:'Client',mobile:'07000',client_type:'individual'},error:null})};},rpc:async(name,args)=>{input=args;return {data:{},error:null};}};
 const route=load('../src/app/api/sales-flow/[projectId]/route.ts',{'next/server':json,'@/lib/workflow/access':{salesProject:async()=>({admin,auth:{user:{id:'actor'}},project:{id:'project',client_id:'client',project_name:'Site',project_number:'PRJ-1',address:'Baghdad',branch:'Rasafa',sales_status:'quotation_approved'}})},'@/lib/workflow/pricing':pricing,'@/lib/workflow/quotationOpenings':quotationOpenings,'@/lib/contracts/uploadedTerms':uploadedTerms});
 const result=await route.POST(new Request('https://example.test',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'contract',revision:2,template})}),{params:Promise.resolve({projectId:'project'})});
 assert.equal(result.status,200);assert.equal(input.p_payload.template,template);assert.equal(input.p_payload.project.branch,'Rasafa');assert.equal(input.p_payload.branch,'Rasafa');assert.equal(input.p_payload.createdBy,'actor');assert.deepEqual(input.p_payload.terms,agreementContent.agreement2027Terms(template));assert.equal(input.p_payload.agreement2027.total,551000);assert.equal(input.p_payload.agreement2027.version,'agreement-2027');
 const payments=input.p_payload.terms[2].text;
 assert.match(payments,template==='residential'?/للمشاريع السكنية.*50%/s:/للمشاريع التجارية.*30%/s);
 assert.deepEqual(input.p_payload.agreement2027.paymentSchedule.map(stage=>stage.percent),[100]);
 assert.equal(Object.hasOwn(input.p_payload.agreement2027,'paymentSchedules'),false);
 assert.ok(input.p_payload.terms.some(x=>x.text.includes('عشرة سنوات')));
});
test('project deletion rejects unauthorized roles and missing confirmation before mutation',async()=>{
 const access={'@/lib/workflow/followUps':load('../src/lib/workflow/followUps.ts'),'@/lib/workflow/access':{salesRoles:['Admin','Indoor Sales','Outdoor Sales']}};
 let calls=0;const admin={rpc:()=>{calls++;}};
 function route(ok){return load('../src/app/api/workspace/route.ts',{'next/server':json,...access,'@/lib/auth/adminServer':{requireRole:async roles=>{assert.deepEqual(roles,['Admin','Indoor Sales']);return ok?{ok:true,user:{id:'actor'}}:{ok:false,status:403,error:'Denied'};}},'@/lib/supabase/admin':{createAdminClient:()=>admin}});}
 assert.equal((await route(false).DELETE({json:async()=>({})})).status,403);
 assert.equal((await route(true).DELETE({json:async()=>({projectId:'11111111-1111-4111-8111-111111111111'})})).status,400);
 assert.equal(calls,0);
});
test('follow-up history checks project access before reading receipts',async()=>{
 const route=load('../src/app/api/projects/[projectId]/follow-ups/route.ts',{'next/server':json,'@/lib/workflow/access':{salesProject:async()=>({response:{status:404}})}});
 assert.equal((await route.GET({}, {params:Promise.resolve({projectId:'other-project'})})).status,404);
});
test('follow-up history uses each saved note rather than the current overwritten project note',async()=>{
 const project={id:'project',project_name:'Client',project_number:'PRJ-1',structure_readiness:'not_ready',project_notes:'Latest note',next_follow_up_at:null};
 const rows=[{operation_id:'new',actor_id:'actor',action:'follow-up',recorded_at:'2026-10-07T10:00:00Z',result:{project_notes:'Latest note',next_follow_up_at:'2026-10-10T10:00:00Z',follow_up_type:'other',follow_up_detail:'Video call',follow_up_owner_name:'Indoor employee'}},{operation_id:'old',actor_id:'actor',action:'follow-up',recorded_at:'2026-10-06T10:00:00Z',result:{project_notes:'First call',next_follow_up_at:'2026-10-07T10:00:00Z'}}];
 const admin={from(table){return {select(){return this;},eq(column,id){assert.equal(id,'project');return this;},in(){return table==='profiles'?Promise.resolve({data:[{id:'actor',full_name:'Sales employee'}]}):this;},order(){return this;},range:async()=>({data:rows,error:null})};}};
 const route=load('../src/app/api/projects/[projectId]/follow-ups/route.ts',{'next/server':json,'@/lib/workflow/access':{salesProject:async()=>({project,admin})}});
 const result=await route.GET({}, {params:Promise.resolve({projectId:'project'})});assert.equal(result.status,200);assert.deepEqual(result.body.entries.map(e=>e.note),['Latest note','First call']);assert.equal(result.body.entries[1].recordedBy,'Sales employee');assert.equal(result.body.entries[0].followUpType,'other');assert.equal(result.body.entries[0].followUpDetail,'Video call');assert.equal(result.body.entries[0].followUpOwner,'Indoor employee');assert.equal(result.body.entries[1].followUpType,null);
});
for(const [role,id,allowed] of [['Outdoor Sales','assigned',true],['Outdoor Sales','other',false],['Indoor Sales','assigned',true],['Indoor Sales','creator',true],['Indoor Sales','followup-owner',true],['Indoor Sales','stranger',true],['Outdoor Sales','followup-owner',false]])test(`${role} ${id} project assignment access`,async()=>{
 const project={id:'project',branch:'Karkh',created_by:'creator',assigned_outdoor_sales_id:'assigned',follow_up_owner_id:'followup-owner'};
 const access=load('../src/lib/workflow/access.ts',{'next/server':json,'@/lib/auth/adminServer':{requireRole:async()=>({ok:true,role,profile:{branch:'Karkh'},user:{id}})},'@/lib/supabase/config':{hasSupabaseServiceRoleKey:()=>true},'@/lib/supabase/admin':{createAdminClient:()=>({from:()=>({select(){return this;},is(){return this;},eq(){return this;},maybeSingle:async()=>({data:project,error:null})})})}});
 const result=await access.salesProject('project');assert.equal(!result.response,allowed);
});
const stages=load('../src/lib/workflow/stages.ts');
for(const [sales_status,stage,open]of [['new_lead','measurements',true],['ready_for_quotation','quotation-preparation',true],['quotation_in_progress','quotation-response',true],['quotation_approved','contract-preparation',true],['contract_generated','contract-signature',true],['transferred_to_operations','handoff',false]])test(`${sales_status} appears in the correct dashboard stage and CRM queue`,()=>{
 const project={id:'project',structure_readiness:'ready',sales_status,status:'Draft'};assert.equal(stages.projectStage(project),stage);assert.equal(stages.needsSalesFollowUp(project),open);
});
test('Operations acceptance and site readiness remain separate dashboard stages',()=>{
 assert.equal(stages.projectStage({structure_readiness:'not_ready',sales_status:'new_lead'}),'site');assert.equal(stages.projectStage({structure_readiness:'ready',sales_status:'transferred_to_operations',status:'Production'}),'operations');
});

test('additional product and service rows use catalog rates and explicit quantities/areas',()=>{
 const items=[...catalog,{id:'install',name:'Installation',category:'service',unit:'project',unit_price:75000,is_active:true},{id:'product',name:'Cladding panel',category:'cladding_material',unit:'sqm',unit_price:12000,is_active:true}];
 const quote=pricing.priceQuotation([opening],[choice],items,'actor',[{id:'install',quantity:1,rate:1},{id:'product',quantity:999,total:1,measurements:[{label:'Front',width:1.75,height:2,quantity:1}]}]);
 assert.equal(quote.total,551000+75000+42000);
 assert.deepEqual(quote.additionalItems.map(item=>[item.rate,item.quantity,item.total]),[[75000,1,75000],[12000,3.5,42000]]);
 const safe=load('../src/lib/workflow/operations.ts',{'./alumexModels':alumexModels}).operationalAdditionalItems(quote);
 assert.deepEqual(safe,[{name:'Installation',quantity:1,unit:'project'},{name:'Cladding panel',quantity:3.5,unit:'sqm',measurements:[{label:'Front',width:1.75,height:2,quantity:1}]}]);
 assert.equal(/rate|price|total|contract/.test(JSON.stringify(safe)),false);
});
test('additional rows reject forged items, unsupported units, duplicate rows and invalid amounts',()=>{
 for(const rows of [[{id:'alumex',quantity:1}],[{id:'missing',quantity:1}],[{id:'closer',quantity:0}],[{id:'closer',quantity:NaN}],[{id:'closer',quantity:1000001}],[{id:'closer',quantity:1},{id:'closer',quantity:2}],{},[null]])assert.throws(()=>pricing.priceQuotation([opening],[choice],catalog,'actor',rows));
 assert.throws(()=>pricing.priceQuotation([opening],[choice],[...catalog,{id:'bad',name:'Bad unit',category:'product',unit:'unknown',unit_price:100,is_active:true}],'actor',[{id:'bad',quantity:1}]));
});
test('new quotation openings require complete individual measurements and preserve structural rules',()=>{
 const input={id:'11111111-1111-4111-8111-111111111111',floor:'2',room:'Other',otherRoom:'Atrium',width:150,height:100,structuralType:'Skylight',openingType:'Sliding'};
 const combined=quotationOpenings.quotationOpenings([opening],[input]);
 assert.equal(combined.length,2);assert.equal(combined[1].opening_direction,null);assert.equal(combined[1].room,'Atrium');
 assert.equal(quotationOpenings.quotationOpenings([],[{...input,quantity:8}])[0].quantity,8);
 assert.throws(()=>quotationOpenings.quotationOpenings([opening],[{...input,otherRoom:''}]));
 assert.throws(()=>quotationOpenings.quotationOpenings([opening],[input,input]));
 assert.throws(()=>quotationOpenings.quotationOpenings([combined[1]],[input]));
 assert.throws(()=>quotationOpenings.quotationOpenings([],[{...input,structuralType:'Window',openingType:null}]));
 assert.equal(quotationOpenings.quotationOpenings([],[{...input,structuralType:'Louver',openingType:'Sliding'}])[0].opening_direction,'Hinged');
});
function revisionRoute(flow,measured=[opening],priceCatalog=catalog,project={id:'project'}){
 const inputs=[];
 const savedFlow={quotation:pricing.priceQuotation([opening],[choice],catalog,'original-author'),...flow};
 const admin={from(table){return {select(){return this;},is(){return this;},eq(){return this;},order(){return this;},maybeSingle:async()=>({data:savedFlow,error:null}),then(resolve){return Promise.resolve({data:table==='openings'?measured:priceCatalog,error:null}).then(resolve);}};},rpc:async(name,args)=>{inputs.push(args);return {data:{},error:null};}};
 const route=load('../src/app/api/sales-flow/[projectId]/route.ts',{'next/server':json,'@/lib/workflow/access':{salesProject:async()=>({admin,auth:{user:{id:'actor'}},project})},'@/lib/workflow/pricing':pricing,'@/lib/workflow/quotationOpenings':quotationOpenings,'@/lib/contracts/uploadedTerms':uploadedTerms});
 return {inputs,post:body=>route.POST(new Request('https://example.test',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),{params:Promise.resolve({projectId:'project'})})};
}
test('unsigned contract revision requires confirmation and sends complete server-priced snapshot atomically',async()=>{
 const {post,inputs}=revisionRoute({revision:3,stage:'contract',signed_at:null});
 const newOpening={id:'11111111-1111-4111-8111-111111111111',floor:'1',room:'Bedroom',width:100,height:100,structuralType:'Window',openingType:'Hinged'};
 const body={action:'save',revision:3,choices:[choice,{openingId:newOpening.id,systemId:'alumex',extras:[]}],newOpenings:[newOpening],additionalItems:[{id:'swing',quantity:2,rate:1}],total:1};
 assert.equal((await post(body)).status,400);assert.equal(inputs.length,0);
 assert.equal((await post({...body,replaceUnsignedContract:true})).status,200);
 assert.equal(inputs.length,1);assert.equal(inputs[0].p_payload.lines.length,2);assert.equal(inputs[0].p_payload.total,551000+270000+20000);
});
for(const stage of ['signed','operations'])test(`${stage} quotation remains immutable`,async()=>{
 const {post,inputs}=revisionRoute({revision:4,stage,signed_at:'2026-10-07T01:00:00Z'});
 assert.equal((await post({action:'save',revision:4,choices:[choice],replaceUnsignedContract:true})).status,400);assert.equal(inputs.length,0);
});
test('invalid new opening or missing new opening price never triggers a save',async()=>{
 const {post,inputs}=revisionRoute({revision:1,stage:'quotation'});
 const row={id:'11111111-1111-4111-8111-111111111111',floor:'1',room:'Bedroom',width:100,height:100,structuralType:'Window',openingType:'Hinged'};
 assert.equal((await post({action:'save',revision:1,choices:[choice],newOpenings:[{...row,width:0}]})).status,400);
 assert.equal((await post({action:'save',revision:1,choices:[choice],newOpenings:[row]})).status,400);
 assert.equal(inputs.length,0);
});

const product=(id,name,unit='item',category='addon',unit_price=10000)=>({id,name,unit,category,unit_price,is_active:true});
const correctedCatalog=[...catalog,
 product('cladding','Cladding','sqm','service',50000),product('curtain','Curtain Wall','sqm','service',100000),
 product('pushout','Curtain Wall Pushout'),product('tilt','Tilt & Turn'),product('hydraulic','Hydraulic Door Closer - Small'),
 product('roller','Roller Shutters','sqm'),product('foam','Roller Shutter - Foam','sqm','service_variant'),product('box','Roller Shutter Box'),
 product('sand','Sandblasted Glass','sqm'),product('saint','Saint-Gobain Glass','sqm'),product('film','Glass Film Shading','sqm'),
 product('georgian','Georgian Bars','meter'),product('lift','Lift & Slide'),product('louver','Louver','sqm'),
 product('photocell','Photocell Door - GEZE'),product('photocell-turkey','Photocell Door - Turkey'),product('photocell-generic','Photocell Doors'),product('fiber','Fiber Cement','sqm','facade_service'),product('reynaers','Reynaers System','sqm','aluminum_system'),product('aluman','Aluman System','sqm','aluminum_system'),
 product('windows','Windows & Doors','sqm','aluminum_section'),product('skylight','Skylight','sqm','service'),
];
const plainChoice={openingId:opening.id,systemId:'alumex',extras:[]};
const surface={label:'Front elevation',width:10,height:3,quantity:2};

test('catalog classification overrides incorrect legacy categories and excludes retired or calculator products',()=>{
 for(const name of ['Cladding','Frontek','Swisspearl','Swiss Pearl','Spider System','Curtain Wall','Natural stones','Natural Stone','Porcelain']){
  assert.equal(catalogRules.catalogKind(product(name,name)), 'facade');
  assert.equal(catalogRules.normalizeCatalogItem(product(name,name)).unit,'sqm');
 }
 for(const name of ['Photocell Door','Photocell Door - GEZE','Photocell Door - Turkey','A Swing Door'])assert.equal(catalogRules.catalogKind(product(name,name)), 'standalone');
 for(const name of ['Louver','Lift & Slide'])assert.equal(catalogRules.catalogKind(product(name,name)), 'opening');
 const systems=pricing.systemOptions(opening,correctedCatalog).map(p=>p.id);
 assert.ok(systems.includes('lift')&&systems.includes('louver'));
 for(const id of ['reynaers','aluman','windows','skylight'])assert.ok(!systems.includes(id));
 const standalone=pricing.additionalOptions(correctedCatalog).map(p=>p.id);
 assert.deepEqual(standalone,['closer','swing','cladding','curtain','pushout','tilt','hydraulic','film','georgian','photocell','photocell-turkey','curtain-wall-arch']);
 assert.deepEqual(pricing.glassOptions(opening,correctedCatalog).map(p=>p.id),['glass','sand','saint']);
});

test('standalone facade pricing sums measured areas and snapshots measurements; client totals and quantities are ignored',()=>{
 const areas=[{...surface},{label:'Side',width:2.5,height:4,quantity:1}];
 const quote=pricing.priceQuotation([],[],correctedCatalog,'actor',[{id:'cladding',quantity:1,total:1,rate:1,measurements:areas}]);
 assert.equal(quote.lines.length,0);assert.equal(quote.total,3500000);
 assert.equal(quote.additionalItems[0].quantity,70);
 areas[0].width=999;assert.equal(quote.additionalItems[0].measurements[0].width,10);
 for(const measurements of [[],[{...surface,width:0}],[{...surface,height:NaN}],[{...surface,quantity:1.5}],[{...surface,label:''}]])assert.throws(()=>pricing.priceQuotation([],[],correctedCatalog,'actor',[{id:'cladding',quantity:100,measurements}]));
 assert.throws(()=>pricing.priceQuotation([],[],correctedCatalog,'actor',[]));
});

test('curtain wall pushouts are project quantities independent of measured openings and facade services',()=>{
 const additional=[{id:'curtain',quantity:1,measurements:[surface]},{id:'pushout',quantity:3}];
 const quote=pricing.priceQuotation([],[],correctedCatalog,'actor',additional);
 assert.equal(quote.additionalItems[0].total,6000000);assert.equal(quote.additionalItems[1].total,30000);assert.equal(quote.total,6030000);
 const curtainOpening={...opening,opening_type:'Curtain Wall',opening_direction:null,quantity:3};
 const openingQuote=pricing.priceQuotation([curtainOpening],[{...plainChoice,systemId:'curtain',extras:[]}],correctedCatalog,'actor',[{id:'pushout',quantity:4}]);
 assert.deepEqual(openingQuote.lines[0].extras,[]);
 assert.equal(openingQuote.additionalItems[0].quantity,4);
 assert.equal(openingQuote.additionalItems[0].total,40000);
 for(const quantity of [0,-1,1.5,NaN])assert.throws(()=>pricing.priceQuotation([],[],correctedCatalog,'actor',[{id:'pushout',quantity}]));
 assert.throws(()=>pricing.priceQuotation([],[],correctedCatalog,'actor',[{...additional[0],extras:[{id:'pushout',quantity:1}]}]),/compatible/);
});

test('window and door accessories enforce compatibility and shutter-box dependency on the server',()=>{
 const door={...opening,opening_type:'Door'};
 assert.ok(pricing.addonOptions(opening,correctedCatalog).some(p=>p.id==='tilt'));
 assert.ok(!pricing.addonOptions(door,correctedCatalog).some(p=>p.id==='tilt'));
 assert.ok(!pricing.addonOptions(opening,correctedCatalog).some(p=>p.id==='hydraulic'));
 assert.ok(pricing.addonOptions(door,correctedCatalog).some(p=>p.id==='hydraulic'));
 const valid=[{id:'roller',quantity:1,motorPrice:10000},{id:'box',quantity:1},{id:'film',quantity:1},{id:'georgian',quantity:2.5}];
 const quote=pricing.priceQuotation([opening],[{...plainChoice,glassId:'sand',extras:valid}],correctedCatalog,'actor');
 assert.deepEqual(quote.lines[0].extras.map(e=>e.total),[18000,10000,10000,18000,25000]);
 for(const extras of [[{id:'box',quantity:1}],[{id:'cladding',quantity:1}],[{id:'swing',quantity:1}],[{id:'skylight',quantity:1}],[{id:'hydraulic',quantity:1}],[{id:'pushout',quantity:1}],[{id:'roller',quantity:1},{id:'foam',quantity:1}]])assert.throws(()=>pricing.priceQuotation([opening],[{...plainChoice,extras}],correctedCatalog,'actor'));
 assert.throws(()=>pricing.priceQuotation([door],[{...plainChoice,extras:[{id:'tilt',quantity:1}]}],correctedCatalog,'actor'));
 assert.throws(()=>pricing.priceQuotation([opening],[{...plainChoice,extras:[{id:'saint',quantity:1}]}],correctedCatalog,'actor'));
 const glassQuote=pricing.priceQuotation([opening],[{...plainChoice,glassId:'saint'}],correctedCatalog,'actor');
 assert.equal(glassQuote.lines[0].glass.name,'Saint-Gobain Glass');assert.equal(glassQuote.lines[0].glass.total,18000);
 assert.ok(!pricing.addonOptions(opening,correctedCatalog).some(p=>p.id==='saint'));
 assert.equal(catalogRules.normalizeCatalogItem(product('saint','Saint-Gobain Glass','sqm')).category,'glass_option');
 assert.throws(()=>pricing.priceQuotation([opening],[{...plainChoice,systemId:'louver',glassId:'sand'}],correctedCatalog,'actor'));
});

test('standalone doors are independently priced and skylights are excluded from catalog quotation lines',()=>{
 const quote=pricing.priceQuotation([],[],correctedCatalog,'actor',[{id:'photocell',quantity:2},{id:'swing',quantity:1}]);assert.equal(quote.total,30000);
 const skylight={...opening,id:'sky',opening_type:'Skylight',opening_direction:null};
 const mixed=pricing.priceQuotation([opening,skylight],[plainChoice],correctedCatalog,'actor');assert.equal(mixed.lines.length,1);
 for(const id of ['skylight','reynaers','aluman','windows','sand','photocell-generic','fiber','roller','foam','box'])assert.throws(()=>pricing.priceQuotation([],[],correctedCatalog,'actor',[{id,quantity:1}]));
});

test('Operations receives facade measurements and pushout counts without monetary fields',()=>{
 const quote=pricing.priceQuotation([],[],correctedCatalog,'actor',[{id:'curtain',quantity:1,measurements:[surface]},{id:'pushout',quantity:3}]);
 const safe=load('../src/lib/workflow/operations.ts',{'./alumexModels':alumexModels}).operationalAdditionalItems(quote);
 assert.deepEqual(safe,[{name:'Curtain Wall',quantity:60,unit:'sqm',measurements:[surface]},{name:'Curtain Wall Pushout',quantity:3,unit:'item'}]);
 assert.equal(/rate|price|total|signature|contract/.test(JSON.stringify(safe)),false);
});

test('removed generic photocell and fiber cement cannot be offered even with legacy active flags',()=>{
 for(const name of ['Photocell Doors','Fiber Cement','Fibre Cement']){
  const item=product(name,name,'sqm','facade_service');
  assert.equal(catalogRules.catalogKind(item),'removed');
  assert.equal(catalogRules.isAvailable(item),false);
  assert.equal(catalogRules.normalizeCatalogItem(item).is_active,false);
 }
});

test('creating an Indoor Sales account requires a valid branch from Admin',async()=>{
 for(const [actorRole,branch,status] of [['Admin',undefined,400],['Admin','Unknown',400],['HR','Karkh',403]]){
  const route=employeeRoute({},actorRole);
  const result=await route.POST({json:async()=>({fullName:'Employee',role:'Indoor Sales',username:'employee',password:'secure-example',branch})});
  assert.equal(result.status,status);
 }
});

for(const branch of ['Karkh','Rasafa','Najaf',null,'invalid','lookup-error'])test(`contract uses the authenticated Indoor Sales creator branch: ${branch}`,async()=>{
 let input;const lookups=[];
 const admin={from(table){return {select(){return this;},eq(key,value){if(table==='profiles')lookups.push([key,value]);return this;},
  maybeSingle:async()=>({data:{revision:2,stage:'approved',quotation:pricing.priceQuotation([opening],[choice],catalog,'approved-author')},error:null}),
  single:async()=>table==='profiles'?{data:{branch},error:branch==='lookup-error'?{message:'failed'}:null}:{data:{name:'Client',mobile:'07000',client_type:'individual'},error:null}
 };},rpc:async(name,args)=>{input=structuredClone(args);return {data:{},error:null};}};
 const projectBranch=branch==='Karkh'?'Rasafa':'Karkh';
 const route=load('../src/app/api/sales-flow/[projectId]/route.ts',{'next/server':json,'@/lib/workflow/access':{salesProject:async()=>({admin,auth:{role:'Indoor Sales',user:{id:'creator'}},project:{id:'project',client_id:'client',project_name:'Site',project_number:'PRJ-1',address:'Baghdad',branch:projectBranch,sales_status:'quotation_approved'}})},'@/lib/workflow/pricing':pricing,'@/lib/workflow/quotationOpenings':quotationOpenings,'@/lib/contracts/uploadedTerms':uploadedTerms});
 const result=await route.POST(new Request('https://example.test',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'contract',revision:2,template:'residential',branch:projectBranch,createdBy:'forged'})}),{params:Promise.resolve({projectId:'project'})});
 assert.deepEqual(lookups,[['id','creator']]);
 if(branch==='Karkh'||branch==='Rasafa'||branch==='Najaf'){
  assert.equal(result.status,200);assert.equal(input.p_payload.branch,branch);assert.equal(input.p_payload.createdBy,'creator');
  assert.equal(input.p_payload.project.branch,projectBranch);assert.equal(input.p_actor,'creator');
 }else{assert.equal(result.status,400);assert.equal(input,undefined);assert.match(result.body.error,/branch/);}
});

for(const branch of ['Karkh','Rasafa','Najaf',undefined]) test(`Outdoor employee creation requires and retains an office branch: ${branch}`,async()=>{
 let profileInput;
 const route=employeeRoute({from(){return {select(){return this;},is(){return this;},eq(){return this;},maybeSingle:async()=>({data:null,error:null}),upsert:async(value)=>{profileInput=value;return {error:null};}};},auth:{admin:{createUser:async()=>({data:{user:{id:'new-user'}},error:null})}}});
 const result=await route.POST({json:async()=>({fullName:'Outdoor employee',role:'Outdoor Sales',branch,username:'outdoor.employee',password:'test-only-password'})});
 assert.equal(result.status,branch?201:400);
 if(branch){assert.equal(profileInput.branch,branch);assert.equal(result.body.user.branch,branch);}else assert.equal(profileInput,undefined);
});

test('repeated openings multiply system, glass and each per-opening add-on once',()=>{
 const q=pricing.priceQuotation([{...opening,quantity:8}],[choice],catalog,'actor');
 assert.equal(q.total,551000*8);assert.equal(q.lines[0].area,14.4);
 assert.equal(q.lines[0].opening.quantity,8);assert.equal(q.lines[0].extras[0].quantity,16);
 const itemCatalog=catalog.map(p=>p.id==='alumex'?{...p,unit:'item'}:p);
 const byItem=pricing.priceQuotation([{...opening,quantity:8}],[choice],itemCatalog,'actor');
 assert.equal(byItem.lines[0].system.quantity,8);
 for(const quantity of [0,-1,1.5,10001,null,NaN,Infinity,'8'])assert.throws(()=>pricing.priceQuotation([{...opening,quantity}],[choice],catalog,'actor'));
 assert.throws(()=>pricing.priceQuotation([{...opening,quantity:2}],[{...choice,extras:[{id:'closer',quantity:0.5}]}],catalog,'actor'));
 assert.throws(()=>pricing.priceQuotation([{...opening,quantity:2}],[{...choice,extras:[{id:'closer',quantity:'2'}]}],catalog,'actor'));
});

test('a requested roller shutter uses measured sqm with one motor for every repeated opening',()=>{
 const shutter={id:'shutter',name:'Roller Shutter - Foam',unit:'sqm',category:'addon',unit_price:90000,is_active:true};
 const measured={...opening,quantity:3,has_roller_shutter:true};
 assert.throws(()=>pricing.priceQuotation([measured],[choice],[...catalog,shutter],'actor'),/requires roller shutters/);
 const quote=pricing.priceQuotation([measured],[{...choice,extras:[{id:'shutter',quantity:1,motorPrice:10000}]}],[...catalog,shutter],'actor');
 assert.equal(quote.lines[0].opening.has_roller_shutter,true);
 assert.equal(quote.lines[0].extras[0].unit,'sqm');
 assert.equal(quote.lines[0].extras[0].quantity,5.4);assert.equal(quote.lines[0].extras[0].total,486000);
 assert.equal(quote.lines[0].extras[1].quantity,3);assert.equal(quote.lines[0].extras[1].total,30000);
 assert.throws(()=>pricing.priceQuotation([measured],[{...choice,extras:[{id:'shutter',quantity:1}]}],[...catalog,{...shutter,is_active:false}],'actor'));
 // Unticked legacy windows remain quotable without a shutter.
 assert.ok(pricing.priceQuotation([opening],[choice],catalog,'actor'));
});
test('whole facade dimensions are separate from priced openings, convert cm to metres and survive quotation snapshots',()=>{
 const facades=[1,2,3,4].map(n=>({...opening,id:'facade-'+n,opening_type:'Facade',opening_direction:null,work_area:'facade',facade_number:n,room:'Facade '+n,width:1200,height:2500}));
 assert.deepEqual(pricing.quotableOpenings([...facades,opening]),[opening]);
 const areas=pricing.recordedFacadeAreas([...facades,opening]);
 assert.equal(areas.length,4);assert.deepEqual(areas[0],{label:'Facade 1',width:12,height:25,quantity:1});
 const service={id:'facade',name:'Cladding',category:'facade_service',unit:'sqm',unit_price:1000,is_active:true};
 const q=pricing.priceQuotation([...facades,opening],[choice],[...catalog,service],'actor',[{id:'facade',quantity:1,measurements:areas}]);
 assert.equal(q.lines.length,1);assert.deepEqual(q.facadeMeasurements,facades);assert.equal(q.additionalItems[0].quantity,1200);assert.equal(q.additionalItems[0].total,1200000);
 const facadeOnly=pricing.priceQuotation(facades,[],[service],'actor',[{id:'facade',quantity:1,measurements:areas}]);
 assert.equal(facadeOnly.lines.length,0);assert.equal(facadeOnly.total,1200000);
 const added=quotationOpenings.quotationOpenings(facades,[{id:'11111111-1111-4111-8111-111111111111',structuralType:'Facade',workArea:'facade',facadeNumber:5,width:1200,height:2500}]);
 assert.equal(added.length,5);assert.equal(added[4].facade_number,5);assert.equal(pricing.recordedFacadeAreas(added).length,5);
});

const facadeDraft=(facadeNumber=5,id='11111111-1111-4111-8111-111111111111')=>({id,structuralType:'Facade',workArea:'facade',facadeNumber,width:1650,height:380});
const measuredFacade=(number)=>({id:`saved-facade-${number}`,floor:'Whole building',room:`Facade ${number}`,width:1650,height:number>2?390:380,quantity:1,opening_type:'Facade',opening_direction:null,work_area:'facade',facade_number:number});

test('quotation facade additions preserve the saved four facades and require no room or floor input',()=>{
 const existing=Object.freeze([1,2,3,4].map(number=>Object.freeze(measuredFacade(number))));
 const addition=Object.freeze({...facadeDraft(),openingType:'Sliding'});
 const before=structuredClone({existing,addition});
 const combined=quotationOpenings.quotationOpenings(existing,[addition]);
 assert.deepEqual(combined.slice(0,4),existing);
 assert.deepEqual(combined[4],{has_roller_shutter:false,has_arch:false,id:addition.id,floor:'Whole building',room:'Facade 5',width:1650,height:380,quantity:1,opening_type:'Facade',opening_direction:null,work_area:'facade',facade_number:5});
 assert.deepEqual(pricing.recordedFacadeAreas(combined).at(-1),{label:'Facade 5',width:16.5,height:3.8,quantity:1});
 assert.deepEqual({existing,addition},before,'Draft additions must not mutate saved or pending measurements');
});

test('facade numbers are unique among whole facades but may match a facade window number',()=>{
 const sameNumber=facadeDraft(5,'22222222-2222-4222-8222-222222222222');
 assert.throws(()=>quotationOpenings.quotationOpenings([measuredFacade(5)],[facadeDraft()]));
 assert.throws(()=>quotationOpenings.quotationOpenings([],[facadeDraft(),sameNumber]));
 const facadeWindow={...opening,work_area:'facade',facade_number:5};
 assert.equal(quotationOpenings.quotationOpenings([facadeWindow],[facadeDraft()]).length,2);
});

test('quotation facade additions reject invalid dimensions, numbering, repeated quantity, arch and shutter flags',()=>{
 const input=facadeDraft();
 const invalid=[
  ...[0,-1,1.5,1001,null,'5'].map(facadeNumber=>({...input,facadeNumber})),
  ...[0,-1,NaN,Infinity,100001].map(width=>({...input,width})),
  ...[0,-1,NaN,Infinity,100001].map(height=>({...input,height})),
  {...input,quantity:2},{...input,workArea:'internal'},{...input,hasArch:true},{...input,hasRollerShutter:true},
 ];
 for(const row of invalid)assert.throws(()=>quotationOpenings.quotationOpenings([],[row]));
 assert.throws(()=>quotationOpenings.quotationOpenings([{...measuredFacade(1),id:input.id}],[input]));
 assert.throws(()=>quotationOpenings.quotationOpenings([],[input,input]));
 const tooMany=Array.from({length:101},(_,index)=>facadeDraft(index+1,`00000000-0000-4000-8000-${(index+1).toString(16).padStart(12,'0')}`));
 assert.throws(()=>quotationOpenings.quotationOpenings([],tooMany),/100 openings/);
});

test('facade dimensions preserve up to three decimal places and reject values the database would round',()=>{
 for(const [width,height] of [[1650,380],[1650.1,380.12],[1650.125,380.123],[0.001,0.001]]){
  const [facade]=quotationOpenings.quotationOpenings([],[{...facadeDraft(),width,height}]);
  assert.equal(facade.width,width);assert.equal(facade.height,height);
 }
 for(const [width,height] of [[1650.1234,380],[1650,380.0001],[0.0001,380],[1650,0.12345]]){
  assert.throws(()=>quotationOpenings.quotationOpenings([],[{...facadeDraft(),width,height}]),/valid width and length/);
 }
 const [window]=quotationOpenings.quotationOpenings([],[{id:facadeDraft().id,floor:'GF',room:'Office',structuralType:'Window',openingType:'Sliding',width:120.1234,height:150.5678}]);
 assert.equal(window.width,120.1234);assert.equal(window.height,150.5678,'The facade precision restriction must not alter other opening measurements');
});

test('saving an added facade sends one complete server-priced snapshot with existing and draft facade measurements',async()=>{
 const facades=[1,2,3,4].map(measuredFacade);
 const addition=facadeDraft();
 const allMeasured=quotationOpenings.quotationOpenings([...facades,opening],[addition]);
 const service={id:'facade',name:'Cladding',category:'facade_service',unit:'sqm',unit_price:1000,is_active:true};
 const {post,inputs}=revisionRoute({revision:3,stage:'quotation'},[...facades,opening],[...catalog,service],{id:'project',building_type:'commercial_building'});
 const areas=pricing.recordedFacadeAreas(allMeasured);
 const response=await post({action:'save',revision:3,choices:[choice],newOpenings:[addition],additionalItems:[{id:service.id,quantity:1,rate:1,total:1,measurements:areas}],total:1});
 assert.equal(response.status,200);assert.equal(inputs.length,1);
 const snapshot=inputs[0].p_payload;
 assert.equal(snapshot.lines.length,1);assert.deepEqual(snapshot.lines[0].opening,opening);
 assert.deepEqual(snapshot.facadeMeasurements,allMeasured.filter(row=>row.opening_type==='Facade'));
 assert.deepEqual(snapshot.facadeMeasurements.map(row=>row.facade_number),[1,2,3,4,5]);
 assert.deepEqual(snapshot.additionalItems[0].measurements,areas);
 assert.equal(snapshot.additionalItems[0].rate,1000);
 assert.equal(snapshot.additionalItems[0].quantity,316.8);
 assert.equal(snapshot.additionalItems[0].total,316800);
 assert.equal(snapshot.total,551000+316800);
});

test('facade-only quotation revisions can add more recorded facades without a window choice',async()=>{
 const existing=[measuredFacade(1)];
 const addition=facadeDraft(2);
 const combined=quotationOpenings.quotationOpenings(existing,[addition]);
 const service={id:'facade',name:'Cladding',category:'facade_service',unit:'sqm',unit_price:1000,is_active:true};
 const {post,inputs}=revisionRoute({revision:1,stage:'quotation'},existing,[service],{id:'project',building_type:'commercial_building'});
 assert.equal((await post({action:'save',revision:1,choices:[],newOpenings:[addition],additionalItems:[{id:service.id,quantity:999,measurements:pricing.recordedFacadeAreas(combined)}]})).status,200);
 assert.equal(inputs.length,1);assert.deepEqual(inputs[0].p_payload.lines,[]);
 assert.equal(inputs[0].p_payload.facadeMeasurements.length,2);
 assert.equal(inputs[0].p_payload.total,125400);
});

test('invalid or duplicate facade additions never reach the quotation save transaction',async()=>{
 const {post,inputs}=revisionRoute({revision:2,stage:'quotation'},[measuredFacade(5),opening],catalog,{id:'project',building_type:'commercial_building'});
 for(const addition of [facadeDraft(),{...facadeDraft(6),width:0},{...facadeDraft(6),quantity:2}]){
  assert.equal((await post({action:'save',revision:2,choices:[choice],newOpenings:[addition]})).status,400);
 }
 assert.deepEqual(inputs,[]);
});

for(const building_type of ['residential_building',null])test(`${building_type??'unspecified'} projects reject new whole facades without blocking normal new openings`,async()=>{
 const {post,inputs}=revisionRoute({revision:2,stage:'quotation'},[opening],catalog,{id:'project',building_type});
 const rejected=await post({action:'save',revision:2,choices:[choice],newOpenings:[facadeDraft()]});
 assert.equal(rejected.status,400);
 assert.equal(rejected.body.error,'Facade and Internal works are only available for commercial buildings.');
 assert.deepEqual(inputs,[],'Noncommercial facade additions must be rejected before the transaction RPC');
 const newWindow={id:facadeDraft().id,floor:'1',room:'Bedroom',width:100,height:100,structuralType:'Window',openingType:'Hinged'};
 const accepted=await post({action:'save',revision:2,choices:[choice,{openingId:newWindow.id,systemId:'alumex',extras:[]}],newOpenings:[newWindow]});
 assert.equal(accepted.status,200);assert.equal(inputs.length,1);
 assert.equal(inputs[0].p_payload.lines.length,2);
});
