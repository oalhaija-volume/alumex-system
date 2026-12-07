import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const project='11111111-1111-4111-8111-111111111111', actor='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const sky='22222222-2222-4222-8222-222222222222', window='33333333-3333-4333-8333-333333333333', revisionId='44444444-4444-4444-8444-444444444444';
const charge=total=>({id:'saved',name:'Saved price',unit:'item',rate:total,quantity:1,total});
function fixture({role='Indoor Sales',branch='Karkh',signed=true,rows=[],workflowRevision=8,rpcError=null,projectStatus='transferred_to_operations'}={}) {
 const quotation={lines:[{opening:{id:sky,opening_type:'Skylight'},system:charge(150000),glass:null,extras:[],area:1,total:150000},{opening:{id:window,opening_type:'Window'},system:charge(400000),glass:null,extras:[],area:1,total:400000}],additionalItems:[charge(150000)],total:700000,currency:'IQD',createdAt:'2026-12-01T08:00:00Z',preparedBy:actor,version:3};
 const contract={number:'CT-001',createdAt:quotation.createdAt,quotation,client:{name:'Saved client',mobile:null,client_type:'individual'},project:{name:'Saved project',number:'PRJ-001',address:null},terms:[{title:'Delivery',text:'45 working days'}],privateDocument:{storagePath:'DO_NOT_EXPOSE'}};
 const flow={revision:workflowRevision,contract,signed_at:signed?'2026-12-01T09:00:00Z':null};
 const calls=[],reads=[],cache=new Map();
 const tables={projects:[{id:project,branch:'Karkh',governorate:null,governorate_office:null,archived_at:null,project_number:'PRJ-001',building_type:'residential_house',sales_status:projectStatus}],openings:[],product_price_settings:[{id:'added-system',name:'Alumex System',category:'aluminum_system',unit:'sqm',unit_price:250000,is_active:true}],sales_workflows:[{project_id:project,...flow}],contract_document_revisions:rows};
 const admin={from(table){assert.ok(table in tables,table);reads.push(table);let single=false;const predicates=[];return {select(){return this;},eq(key,value){predicates.push(row=>row[key]===value);return this;},order(){return this;},maybeSingle(){single=true;return this;},single(){single=true;return this;},then(resolve,reject){const found=tables[table].filter(row=>predicates.every(predicate=>predicate(row)));return Promise.resolve({data:single?found[0]??null:found,error:null}).then(resolve,reject);}};},async rpc(name,args){calls.push({name,args});return {data:rpcError?null:{id:revisionId,project_id:project,document_revision:1,source_workflow_revision:8,source_contract:contract,contract:args.p_contract??contract,format_version:'billable-opening-schedule-v1',revision_reason:name==='create_contract_scope_addition'?'scope_addition':'skylight_removal',superseded_at:null,status:'pending_approval',revision:1,source_signed_at:flow.signed_at,created_by:actor,created_at:new Date().toISOString(),approved_by:null,approved_at:null,signed_at:null,evidence:null},error:rpcError};}};
 function load(path) {if(cache.has(path))return cache.get(path);const exports={};cache.set(path,exports);const code=ts.transpileModule(readFileSync(new URL(`../${path}.ts`,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;new Function('require','exports',code)(name=>{if(name==='server-only')return {};if(name==='next/server')return {NextResponse:{json:(body,options)=>Response.json(body,options)}};if(name==='@/lib/auth/adminServer')return {requireRole:async allowed=>allowed.includes(role)?{ok:true,user:{id:actor},role,profile:{branch}}:{ok:false,status:403,error:'Access denied.'}};if(name==='@/lib/supabase/admin')return {createAdminClient:()=>admin};if(name==='@/lib/supabase/config')return {hasSupabaseServiceRoleKey:()=>true};if(name.startsWith('@/'))return load(`src/${name.slice(2)}`);if(name.startsWith('./'))return load(path.slice(0,path.lastIndexOf('/'))+'/'+name.slice(2));throw Error(`Unexpected dependency ${name}`);},exports);return exports;}
 const route=load('src/app/api/projects/[projectId]/contract-revisions/route');
 const request={action:'remove-skylights',sourceRevision:8,sourceDocumentId:null,removedOpeningIds:[sky]};
 return {calls,reads,flow,contract,request,post:body=>route.POST(new Request(`http://localhost:3003/api/projects/${project}/contract-revisions`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body??request)}),{params:Promise.resolve({projectId:project})})};
}

test('Indoor Sales creates a fresh revision from saved scope and prices, without modifying signed source',async()=>{
 const x=fixture(),before=structuredClone(x.contract);
 const response=await x.post(),body=await response.json();
 assert.equal(response.status,200);assert.equal(body.documentRevision.status,'pending_approval');
 assert.equal(body.documentRevision.contract.quotation.total,550000);
 assert.deepEqual(body.documentRevision.contract.quotation.lines.map(line=>line.opening.id),[window]);
 assert.equal(body.documentRevision.contract.quotation.additionalItems[0].total,150000);
 assert.equal(body.documentRevision.contract.number,'CT-001-R1');
 assert.deepEqual(body.documentRevision.contract.terms,before.terms);
 assert.equal(body.documentRevision.approved_at,null);assert.equal(body.documentRevision.signed_at,null);
 assert.equal(x.calls.length,1);assert.equal(x.calls[0].name,'create_skylight_removal_revision');
 assert.equal(x.calls[0].args.p_source_document,null);assert.deepEqual(x.contract,before);
 assert.doesNotMatch(JSON.stringify(body),/DO_NOT_EXPOSE|source_contract/);
 assert.equal(response.headers.get('Cache-Control'),'private, no-store');
});

test('server ignores forged quotation/contract/total inputs and derives saved scope',async()=>{
 const x=fixture();const response=await x.post({...x.request,contract:{quotation:{total:1}},total:1,quotation:{lines:[]}});
 assert.equal(response.status,200);assert.equal(x.calls[0].args.p_contract.quotation.total,550000);
});

test('branch privacy and commercial roles remain enforced for signed revisions',async()=>{
 for(const role of ['Outdoor Sales','Branch Manager','Operations Manager']){const x=fixture({role});assert.equal((await x.post()).status,403);assert.deepEqual(x.calls,[]);}
 const foreign=fixture({branch:'Rasafa'});assert.equal((await foreign.post()).status,404);assert.deepEqual(foreign.calls,[]);assert.deepEqual(foreign.reads,['projects']);
});

test('unsigned, stale and unfinished sources cannot create a competing revision',async()=>{
 for(const options of [{signed:false},{workflowRevision:9},{rows:[{id:revisionId,project_id:project,document_revision:1,status:'pending_approval',superseded_at:null}]},{rows:[{id:revisionId,project_id:project,document_revision:1,status:'approved',superseded_at:null}]}]){const x=fixture(options);assert.equal((await x.post()).status,409);assert.deepEqual(x.calls,[]);}
});

test('subsequent removal must explicitly identify the latest signed revision',async()=>{
 const source=fixture().contract;source.quotation.version=4;source.quotation.additionalItems[0].total=200000;source.quotation.total=750000;
 const rows=[{id:revisionId,project_id:project,document_revision:2,status:'signed',superseded_at:null,contract:source}];
 const stale=fixture({rows});assert.equal((await stale.post()).status,409);assert.deepEqual(stale.calls,[]);
 const current=fixture({rows});const response=await current.post({...current.request,sourceDocumentId:revisionId});assert.equal(response.status,200);assert.equal(current.calls[0].args.p_contract.quotation.total,600000);assert.equal(current.calls[0].args.p_contract.number,'CT-001-R3');
});

test('only an explicit nonempty distinct selection of saved Skylights is accepted',async()=>{
 for(const patch of [{removedOpeningIds:[]},{removedOpeningIds:[sky,sky]},{removedOpeningIds:[window]},{removedOpeningIds:['55555555-5555-4555-8555-555555555555']},{removedOpeningIds:['bad-id']},{sourceDocumentId:undefined},{sourceRevision:0}]){const x=fixture();assert.equal((await x.post({...x.request,...patch})).status,400,JSON.stringify(patch));assert.deepEqual(x.calls,[]);}
});

test('database optimistic conflict becomes a reload response, without retrying business writes',async()=>{
 const x=fixture({rpcError:{code:'40001'}});assert.equal((await x.post()).status,409);assert.equal(x.calls.length,1);
});

test('only an unsigned Skylight revision in the authorized project can be discarded',async()=>{
 const discard={action:'discard-skylight-revision',id:revisionId,revision:2};
 for(const status of ['pending_approval','approved']) {
  const x=fixture({rows:[{id:revisionId,project_id:project,revision_reason:'skylight_removal',status,superseded_at:null}]});
  assert.equal((await x.post(discard)).status,200);assert.equal(x.calls.length,1);
  assert.deepEqual(x.calls[0],{name:'discard_skylight_removal_revision',args:{p_id:revisionId,p_revision:2,p_actor:actor}});
 }
 for(const patch of [{status:'signed'},{revision_reason:'client_name_correction'},{revision_reason:'opening_schedule'},{superseded_at:'2026-12-01T00:00:00Z'}]) {
  const x=fixture({rows:[{id:revisionId,project_id:project,revision_reason:'skylight_removal',status:'pending_approval',superseded_at:null,...patch}]});
  assert.equal((await x.post(discard)).status,409);assert.deepEqual(x.calls,[]);
 }
 const wrongProject=fixture({rows:[{id:revisionId,project_id:sky,revision_reason:'skylight_removal',status:'pending_approval',superseded_at:null}]});
 assert.equal((await wrongProject.post(discard)).status,404);assert.deepEqual(wrongProject.calls,[]);
 const foreign=fixture({branch:'Rasafa'});assert.equal((await foreign.post(discard)).status,404);assert.deepEqual(foreign.calls,[]);
});


const extraOpening='55555555-5555-4555-8555-555555555555';
const scopeRequest=()=>({action:'add-scope',sourceRevision:8,sourceDocumentId:null,measuredOpeningIds:[],newOpenings:[{id:extraOpening,floor:'First',room:'Office',width:100,height:100,quantity:1,structuralType:'Window',openingType:'Hinged',hasArch:false}],choices:[{openingId:extraOpening,systemId:'added-system',extras:[]}],additionalItems:[]});

test('Indoor Sales appends server-priced scope to an Operations contract without changing original evidence',async()=>{
 const x=fixture(),before=structuredClone(x.contract),flowBefore=structuredClone(x.flow);
 const response=await x.post({...scopeRequest(),total:1,contract:{quotation:{total:1}},quotation:{lines:[]}}),body=await response.json();
 assert.equal(response.status,200);assert.equal(body.documentRevision.revision_reason,'scope_addition');assert.equal(body.documentRevision.status,'pending_approval');
 assert.equal(x.calls.length,1);assert.equal(x.calls[0].name,'create_contract_scope_addition');
 const candidate=x.calls[0].args.p_contract;assert.equal(candidate.quotation.total,950000);assert.equal(candidate.quotation.lines.length,3);
 assert.deepEqual(candidate.quotation.lines.slice(0,2),before.quotation.lines);assert.deepEqual(candidate.quotation.additionalItems,before.quotation.additionalItems);
 assert.deepEqual(candidate.terms,before.terms);assert.equal(candidate.number,'CT-001-R1');assert.deepEqual(x.contract,before);assert.deepEqual(x.flow,flowBefore);
 assert.doesNotMatch(JSON.stringify(body),/DO_NOT_EXPOSE|source_contract/);
});

test('scope additions enforce active signed source, optimistic revision and one unfinished amendment',async()=>{
 for(const options of [{signed:false},{workflowRevision:9},{projectStatus:'closed'},{rows:[{id:revisionId,project_id:project,document_revision:1,status:'pending_approval',superseded_at:null}]},{rows:[{id:revisionId,project_id:project,document_revision:1,status:'approved',superseded_at:null}]}]){
  const x=fixture(options);assert.equal((await x.post(scopeRequest())).status,409);assert.deepEqual(x.calls,[]);
 }
 for(const role of ['Outdoor Sales','Branch Manager','Operations Manager','Accountant']){const x=fixture({role});assert.equal((await x.post(scopeRequest())).status,403);assert.deepEqual(x.calls,[]);}
 const foreign=fixture({branch:'Rasafa'});assert.equal((await foreign.post(scopeRequest())).status,404);assert.deepEqual(foreign.calls,[]);
});

test('scope additions reject unknown measured IDs, duplicate openings and invalid catalog choices',async()=>{
 for(const patch of [{measuredOpeningIds:[extraOpening]},{newOpenings:[{...scopeRequest().newOpenings[0],id:sky}],choices:[{openingId:sky,systemId:'added-system',extras:[]}]},{choices:[{openingId:extraOpening,systemId:'forged-catalog',extras:[]}]},{newOpenings:[]},{measuredOpeningIds:[extraOpening,extraOpening]}]){
  const x=fixture();const response=await x.post({...scopeRequest(),...patch});assert.equal(response.status,400);assert.deepEqual(x.calls,[]);
 }
});

test('later additions use the newest signed revision and independently save new quoted prices',async()=>{
 const source=fixture().contract;source.quotation.total=900000;source.quotation.additionalItems[0].total=350000;
 const rows=[{id:revisionId,project_id:project,document_revision:2,status:'signed',superseded_at:null,contract:source}];
 const stale=fixture({rows});assert.equal((await stale.post(scopeRequest())).status,409);assert.deepEqual(stale.calls,[]);
 const x=fixture({rows});const response=await x.post({...scopeRequest(),sourceDocumentId:revisionId});assert.equal(response.status,200);
 assert.equal(x.calls[0].args.p_contract.quotation.total,1150000);assert.equal(x.calls[0].args.p_contract.number,'CT-001-R3');
 assert.equal(x.calls[0].args.p_source_document,revisionId);assert.equal(x.calls[0].args.p_contract.quotation.additionalItems[0].total,350000);
});
