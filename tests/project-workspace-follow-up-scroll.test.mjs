import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const projectId='11111111-1111-4111-8111-111111111111';
const otherId='22222222-2222-4222-8222-222222222222';
const project=id=>({id,project_number:`PRJ-${id.slice(0,4)}`,project_name:'Follow-up fixture',created_at:'2026-12-01T08:00:00Z',sales_status:'new_lead'});

function fixture(followUps=true) {
 const slots=[],commits=[],scrolls=[],focuses=[];
 let cursor=0,resource={data:null,error:'',loading:true},mode=followUps;
 const browser=new EventTarget();
 browser.location={pathname:followUps?'/mini-crm':'/projects',hash:`#project-${projectId}`};
 browser.scrollY=640;
 const document={activeElement:'follow-up-note',getElementById:id=>({
  scrollIntoView(options){scrolls.push({id,options});browser.scrollY=100;},
  focus(options){focuses.push({id,options});document.activeElement=id;},
 })};
 const hooks={
  useRef(initial){const index=cursor++;return slots[index]??={current:initial};},
  useState(initial){
   const index=cursor++;
   slots[index]??={value:typeof initial==='function'?initial():initial};
   slots[index].set??=value=>{slots[index].value=typeof value==='function'?value(slots[index].value):value;};
   return [slots[index].value,slots[index].set];
  },
  useEffect(callback,dependencies){
   const index=cursor++,previous=slots[index];
   if(!previous||dependencies.some((value,offset)=>value!==previous.dependencies[offset])){
    slots[index]={dependencies,cleanup:previous?.cleanup};
    commits.push(()=>{slots[index].cleanup?.();slots[index].cleanup=callback();});
   }
  },
 };
 const blank=()=>null;
 const dependencies={
  '@/components/navigation/useNavigationState':{useNavigationState:(_key,initial)=>hooks.useState(initial)},'@/lib/navigation/historyState':{hasNavigationState:()=>false},
    './ProjectRegistrationDate': { ProjectRegistrationDate: blank },
  react:hooks,'react/jsx-runtime':{jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props})},'next/link':blank,
  '@/components/i18n/I18nProvider':{useI18n:()=>({term:value=>value,formatDateTime:String,formatNumber:String})},
  '@/components/measurements/MeasurementDelayNotice':{MeasurementDelayNotice:blank},
  './FollowUpFields':{followUpFormValues:blank},'./ProjectFollowUps':{ProjectFollowUps:blank},'./MiniCRM':{MiniCRM:blank},
  './ReactivateProject':{ReactivateProject:blank},'./ProjectNameEditor':{ProjectNameEditor:blank},'./ClientNameEditor':{ClientNameEditor:blank},'./ClientPhoneEditor':{ClientPhoneEditor:blank},
  '@/lib/workflow/reactivation':{canReactivateProject:()=>false},'@/lib/clients/name':{applyClientNameUpdate:blank},'@/lib/clients/phone':{applyClientPhoneUpdate:blank},
  '@/lib/auth/permissions':{canAccessCRM:()=>true},'@/lib/workflow/stages':{stageDetails:()=>({label:'Awaiting measurements'}),projectLink:()=>'/projects'},
  '@/lib/offline/client':{deleteOnlineProject:blank,updateSavedClientName:blank},
  './useOutdoorSalesProjectFilters':{useOutdoorSalesProjectFilters:projects=>({filteredProjects:projects,reset:blank})},
  './OutdoorSalesProjectFilter':{OutdoorSalesProjectFilter:blank},'./SharedQuotationProjects':{SharedQuotationProjects:blank},
  '@/lib/dashboard/outdoorProjectFilters':{projectOutdoorSalesOrigin:()=>null},'@/lib/dashboard/projectSearch':{matchesProjectSearch:()=>true},
  '@/lib/workflow/projectList':{projectListPageSize:25,projectListURL:()=>'/api/workspace?view=projects'},
  './ui':{api:blank,Notice:blank,Workspace:blank,useNow:()=>Date.parse('2026-12-01T08:00:00Z'),useResource:()=>({...resource,setData:blank,setError:blank,reload:blank})},
 };
 const source=ts.transpileModule(readFileSync('src/components/workflow/ProjectWorkspace.tsx','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 const exports={};
 new Function('require','exports','window','document',source)(name=>{assert.ok(Object.hasOwn(dependencies,name),name);return dependencies[name];},exports,browser,document);
 return {
  browser,document,scrolls,focuses,
  mode(value){mode=value;},
  data(projects){resource={...resource,data:{actor:{role:'Indoor Sales'},projects,outdoorSales:[]},loading:false};},
  render(){cursor=0;const result=exports.ProjectWorkspace({followUps:mode});while(commits.length)commits.shift()();return result;},
  dispose(){for(const slot of slots)slot?.cleanup?.();},
 };
}

test('follow-up workspace delegates deep links and never scrolls or steals focus during polling and save reloads',()=>{
 const x=fixture(true);
 try{
  x.render();
  x.data([project(projectId)]);x.render();x.render();
  for(const note of ['server poll','saved follow-up','new background snapshot']){
   x.data([{...project(projectId),project_notes:note}]);x.render();
  }
  x.browser.location.hash=`#project-${otherId}`;
  x.browser.dispatchEvent(new Event('hashchange'));
  x.data([project(projectId),project(otherId)]);x.render();x.render();
  assert.deepEqual(x.scrolls,[],'MiniCRM alone should reveal the linked project');
  assert.deepEqual(x.focuses,[],'Workspace refresh must leave the active follow-up field focused');
  assert.equal(x.browser.scrollY,640);
  assert.equal(x.document.activeElement,'follow-up-note');
 }finally{x.dispose();}
});

test('ordinary Projects retains hash navigation when its matching project finishes loading',()=>{
 const x=fixture(false);
 try{
  x.render();assert.deepEqual(x.scrolls,[]);
  x.data([project(projectId),project(otherId)]);x.render();
  assert.deepEqual(x.scrolls,[{id:`project-${projectId}`,options:{block:'start'}}]);
  assert.deepEqual(x.focuses,[{id:`project-${projectId}`,options:{preventScroll:true}}]);
  x.browser.location.hash=`#project-${otherId}`;x.browser.dispatchEvent(new Event('hashchange'));x.render();
  assert.equal(x.scrolls.at(-1).id,`project-${otherId}`);
  assert.equal(x.focuses.at(-1).id,`project-${otherId}`);
 }finally{x.dispose();}
});

test('switching to follow-ups stops a previously selected Projects hash from reapplying on reload',()=>{
 const x=fixture(false);
 try{
  x.render();x.data([project(projectId)]);x.render();
  const count=x.scrolls.length;
  x.mode(true);x.render();
  x.browser.scrollY=900;x.document.activeElement='follow-up-note';
  x.data([{...project(projectId),updated_at:'after-save'}]);x.render();
  assert.equal(x.scrolls.length,count);
  assert.equal(x.browser.scrollY,900);
  assert.equal(x.document.activeElement,'follow-up-note');
 }finally{x.dispose();}
});
