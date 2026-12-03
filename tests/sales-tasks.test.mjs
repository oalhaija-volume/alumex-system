import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import * as React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import {renderToStaticMarkup} from 'react-dom/server';

// Assignment and stage tests use a verified default seed during its Karkh half.
test.beforeEach(context=>{context.mock.timers.enable({apis:['Date'],now:new Date('2026-11-14T08:00:00Z')});});
function load(path,deps={}){const output=ts.transpileModule(readFileSync(new URL(path,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;const exports={};new Function('require','exports',output)(name=>{if(name==='@/lib/auth/roles')return {...load('../src/lib/auth/roles.ts',{}),...(deps?.[name]??{})};if(['@/lib/workflow/projectList','@/lib/workflow/projectListServer','@/lib/dashboard/projectSearch','@/lib/dashboard/outdoorProjectFilters'].includes(name))return load('../src/'+name.slice(2)+'.ts');if(name==='./projectList')return load('../src/lib/workflow/projectList.ts');if(name==='@/lib/intake/outdoorRotationSchedule')return load('../src/lib/intake/outdoorRotationSchedule.ts',{});if(name==='@/lib/auth/outdoorTeams')return load('../src/lib/auth/outdoorTeams.ts',{});if(name==='@/lib/workflow/projectName')return load('../src/lib/workflow/projectName.ts',{});if(name==='@/lib/auth/projectBranchAccess')return load('../src/lib/auth/projectBranchAccess.ts');if(name==='@/lib/measurements/visitHistory')return load('../src/lib/measurements/visitHistory.ts');if(name==='@/lib/workflow/reactivation')return load('../src/lib/workflow/reactivation.ts');if(name==='@/lib/offline/device')return load('../src/lib/offline/device.ts');if(name==='@/lib/measurements/measurementDelay')return load('../src/lib/measurements/measurementDelay.ts');if(name==='@/lib/auth/permissions')return load('../src/lib/auth/permissions.ts');assert.ok(name in deps,name);return deps[name];},exports);return exports;}
const followUps=load('../src/lib/workflow/followUps.ts');
const branchAccess=load('../src/lib/auth/projectBranchAccess.ts');
const stages=load('../src/lib/workflow/stages.ts');
const tasks=load('../src/lib/workflow/salesTasks.ts',{'./stages':stages});
const indoor={id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',role:'Indoor Sales',name:'Indoor'};
const outdoor={id:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',role:'Outdoor Sales',name:'Outdoor',branch:'Karkh',outdoorRotationStartBranch:null};
const schedule={nextFollowUp:'2026-10-08T10:00:00+03:00',note:'Called the client',followUpType:'call',followUpDetail:'ignored',followUpOwnerId:indoor.id};
const base={id:'one',branch:'Karkh',created_by:outdoor.id,structure_readiness:'ready',sales_status:'new_lead',follow_up_owner_id:indoor.id,next_follow_up_at:'2026-10-08T07:00:00Z',assigned_outdoor_sales_id:outdoor.id};
test('scheduling requires a contact type, valid owner and date, and a description for Other',()=>{
 assert.deepEqual(followUps.normalizeFollowUp(schedule),{...schedule,nextFollowUp:'2026-10-08T07:00:00.000Z',followUpDetail:''});
 for(const patch of [{followUpType:''},{followUpType:'invented'},{followUpOwnerId:''},{followUpOwnerId:'not-a-uuid'},{nextFollowUp:'invalid'},{followUpType:'other',followUpDetail:''},{followUpType:'other',followUpDetail:'x'.repeat(121)},{note:'x'.repeat(2001)}])assert.throws(()=>followUps.normalizeFollowUp({...schedule,...patch}));
 assert.equal(followUps.normalizeFollowUp({...schedule,followUpType:'other',followUpDetail:'  Video call  '}).followUpDetail,'Video call');
});

test('follow-up owners must have the project office, including Karkh Governorates',()=>{
 for(const [employee,eligible] of [
  [{role:'Indoor Sales',branch:'Karkh'},true],
  [{role:'Indoor Sales',branch:'Rasafa'},false],
  [{role:'Indoor Sales',branch:null},false],
  [{role:'Indoor Sales'},false],
  [{role:'Sales Manager',branch:'Rasafa'},false],
  [{role:'Sales Manager',branch:'Karkh'},true],
  [{role:'Sales Manager'},false],
  [{role:'Admin',branch:'Karkh'},false],
  [{branch:'Karkh'},false],
  [{},false],
 ]){
  assert.equal(branchAccess.canOwnProjectFollowUp(employee,'Governorates'),eligible,JSON.stringify(employee));
  for(const branch of ['Karkh','Rasafa','Najaf',null,undefined])assert.equal(branchAccess.canOwnProjectFollowUp(employee,branch),['Indoor Sales','Sales Manager'].includes(employee.role)&&!!branch&&employee.branch===branch,'Every owner must match the project office');
 }
});

test('the Governorates owner dropdown excludes stale Rasafa and metadata-free entries and clears their selection',()=>{
 const directory=[
  {id:indoor.id,name:'Karkh employee',role:'Indoor Sales',branch:'Karkh'},
  {id:'22222222-2222-4222-8222-222222222222',name:'Rasafa employee',role:'Indoor Sales',branch:'Rasafa'},
  {id:'33333333-3333-4333-8333-333333333333',name:'Sales manager',role:'Sales Manager',branch:'Karkh'},
  {id:'44444444-4444-4444-8444-444444444444',name:'Legacy employee'},
 ];
 const {FollowUpFields}=load('../src/components/workflow/FollowUpFields.tsx',{
  react:React,'react/jsx-runtime':jsxRuntime,
  '@/components/i18n/I18nProvider':{useI18n:()=>({term:value=>value})},
  '@/lib/workflow/followUps':followUps,'./ui':{field:'field'},
 });
 const ownerSelect=(branch,owner)=>{
  const markup=renderToStaticMarkup(React.createElement(FollowUpFields,{project:{...base,branch,follow_up_owner_id:owner},actor:{...indoor,branch:'Karkh'},indoorSales:directory}));
  const select=markup.match(/<select\b[^>]*name="followUpOwnerId"[^>]*>([\s\S]*?)<\/select>/);
  assert.ok(select);
  return [...select[1].matchAll(/<option\b([^>]*)>/g)].map(([,attributes])=>({value:attributes.match(/value="([^"]*)"/)[1],selected:/\bselected(?:=|\s|$)/.test(attributes)}));
 };
 for(const staleOwner of [directory[1].id,directory[3].id]){
  const options=ownerSelect('Governorates',staleOwner);
  assert.deepEqual(options.map(option=>option.value),['',directory[0].id,directory[2].id]);
  assert.deepEqual(options.filter(option=>option.selected).map(option=>option.value),['']);
 }
 const eligible=ownerSelect('Governorates',directory[2].id);
 assert.deepEqual(eligible.filter(option=>option.selected).map(option=>option.value),[directory[2].id]);
 for(const branch of ['Karkh','Rasafa']){
  const options=ownerSelect(branch,directory[1].id);
  assert.deepEqual(options.map(option=>option.value),['',...directory.filter(employee=>employee.branch===branch).map(employee=>employee.id)]);
  assert.deepEqual(options.filter(option=>option.selected).map(option=>option.value),branch==='Rasafa'?[directory[1].id]:['']);
 }
});
test('reminders become due exactly at the scheduled instant and stay assigned to Indoor Sales',()=>{
 const time=Date.parse(base.next_follow_up_at);
 assert.equal(tasks.dueFollowUps([base],indoor,time-1).length,0);
 assert.equal(tasks.dueFollowUps([base],indoor,time).length,1);
 assert.equal(tasks.dueFollowUps([base],indoor,time+86400000).length,1);
 assert.equal(tasks.dueFollowUps([base],{...indoor,id:'someone-else'},time).length,0);
 assert.equal(tasks.dueFollowUps([base],outdoor,time).length,0);
 assert.equal(tasks.dueFollowUps([{...base,next_follow_up_at:'2026-10-09T07:00:00Z'}],indoor,time).length,0);
});
test('quotation and unsigned contract reminders remain active; signed and closed projects leave the queue',()=>{
 const now=Date.parse('2026-10-10T00:00:00Z');
 for(const sales_status of ['new_lead','ready_for_quotation','quotation_in_progress','quotation_approved','contract_generated'])assert.equal(tasks.dueFollowUps([{...base,sales_status}],indoor,now).length,1,sales_status);
 for(const sales_status of ['contract_signed','transferred_to_operations','cancelled','lost','closed'])assert.equal(tasks.dueFollowUps([{...base,sales_status}],indoor,now).length,0,sales_status);
});
test('measurement tasks require an explicit assignment and a ready site, and clear on completion',()=>{
 assert.equal(tasks.measurementTasks([base],outdoor).length,1);
 assert.equal(tasks.measurementTasks([{...base,assigned_outdoor_sales_id:null}],outdoor).length,0);
 assert.equal(tasks.measurementTasks([{...base,assigned_outdoor_sales_id:'another'}],outdoor).length,0);
 assert.equal(tasks.measurementTasks([{...base,structure_readiness:'not_ready'}],outdoor).length,0);
 assert.equal(tasks.measurementTasks([{...base,sales_status:'ready_for_quotation'}],outdoor).length,0);
 assert.equal(tasks.measurementTasks([base],indoor).length,0);
});
test('the follow-up API rejects incomplete scheduling before calling the database',async()=>{
 let calls=0;let payload;
 const route=load('../src/app/api/workspace/route.ts',{
  'next/server':{NextResponse:{json:(body,options)=>({body,status:options?.status??200})}},
  '@/lib/auth/adminServer':{},'@/lib/supabase/admin':{},'@/lib/workflow/followUps':followUps,
  '@/lib/workflow/access':{salesProject:async()=>({auth:{user:indoor},project:{updated_at:'version'},admin:{rpc:async(name,args)=>{calls++;payload=args.p_payload;return {error:null};}}})},
 });
 const incomplete=await route.PATCH({json:async()=>({projectId:'project',action:'follow-up',nextFollowUp:schedule.nextFollowUp})});assert.equal(incomplete.status,400);assert.equal(calls,0);
 const result=await route.PATCH({json:async()=>({projectId:'project',action:'follow-up',...schedule})});assert.equal(result.status,200);assert.equal(calls,1);assert.equal(payload.followUpOwnerId,indoor.id);assert.equal(payload.followUpType,'call');
});

test('not-ready sites and unassigned registrations never become tasks or badge counts',()=>{
 for(const actor of [outdoor,{id:'admin',role:'Admin'}]){
  for(const structure_readiness of ['not_ready','partially_ready','unknown','']){
   for(const assigned_outdoor_sales_id of [outdoor.id,null]){
    assert.equal(tasks.measurementTasks([{...base,structure_readiness,assigned_outdoor_sales_id}],actor).length,0);
   }
  }
  assert.equal(tasks.measurementTasks([{...base,assigned_outdoor_sales_id:null}],actor).length,0);
 }
 assert.equal(tasks.measurementTasks([{...base,sales_status:'unexpected'}],outdoor).length,0);
});
