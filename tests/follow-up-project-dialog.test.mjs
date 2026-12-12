import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

function all(node,predicate,result=[]) {
 if(!node||typeof node!=='object')return result;
 if(Array.isArray(node)){node.forEach(child=>all(child,predicate,result));return result;}
 if(predicate(node))result.push(node);
 all(node.props?.children,predicate,result);return result;
}
function fixture(options={}) {
 const slots=[],effects=[],calls=[],focuses=[],scrolls=[];
 let cursor=0;
 const project={id:'project',project_name:'Project fixture',project_number:'PRJ-FIXTURE',branch:'Karkh',sales_status:'new_lead',structure_readiness:'ready',stage:'measurements',created_at:'2026-12-01T08:00:00Z',created_by:'outdoor',registeredBy:'Outdoor employee',assigned_outdoor_sales_id:'collector',assignedOutdoorSales:'Collector',...options.project};
 const data={actor:{id:'indoor',role:'Indoor Sales'},indoorSales:[],outdoorSales:[{id:'collector',name:'Collector',branch:'Karkh'}]};
 const opener={isConnected:true,focus:value=>focuses.push({target:'opener',...value})};
 const root={style:{overflow:'clip'},clientWidth:1180};
 const body={style:{overflow:'auto',paddingInlineEnd:'4px'}};
 const window={scrollX:0,scrollY:640,innerWidth:1200,location:{pathname:'/mini-crm'},getComputedStyle:()=>({paddingInlineEnd:'4px'}),scrollTo(value){scrolls.push(value);this.scrollX=value.left;this.scrollY=value.top;}};
 const document={documentElement:root,body,getElementById:()=>({focus:value=>focuses.push({target:'queue',...value})})};
 const panel={open:false,showModal(){this.open=true;window.scrollY=1000;},close(){this.open=false;}};
 const hooks={
  useId:()=>':dialog:',
  useRef(initial){const index=cursor++;return slots[index]??=( {current:initial} );},
  useState(initial){const index=cursor++;slots[index]??={value:initial};return [slots[index].value,value=>{slots[index].value=typeof value==='function'?value(slots[index].value):value;}];},
  useEffect(callback,dependencies){const index=cursor++,previous=slots[index];if(!previous||dependencies.some((value,offset)=>value!==previous.dependencies[offset])){slots[index]={dependencies,cleanup:previous?.cleanup};effects.push(()=>{slots[index].cleanup?.();slots[index].cleanup=callback();});}},
 };
 const blank=()=>null;
 const History=()=>null;
 const Notice=()=>null;
 const dependencies={
    './ProjectRegistrationDate': { ProjectRegistrationDate: blank },
  react:hooks,'react/jsx-runtime':{jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props})},'next/link':blank,
  '@/components/i18n/I18nProvider':{useI18n:()=>({term:value=>value,formatDateTime:String,direction:options.direction??'ltr'})},
  '@/components/measurements/ClientCancellation':{ClientCancellation:blank},'@/components/measurements/MeasurementDelayNotice':{MeasurementDelayNotice:blank},
  '@/components/projects/ProjectPdfAttachments':{ProjectPdfAttachments:blank},
  '@/lib/auth/projectBranchAccess':{effectiveProjectBranch:p=>p.branch,effectiveMeasurementBranch:p=>p.measurement_branch??p.branch,canAccessProjectBranch:(actor,branch)=>actor.branch===branch},
  '@/lib/measurements/measurementDelay':{canCancelProject:()=>true},'@/lib/workflow/reactivation':{canReactivateProject:()=>false},
  '@/lib/workflow/salesTasks':{measurementAreaForActor:actor=>actor.branch},'@/lib/workflow/stages':{stageDetails:p=>({id:p.stage,label:'Awaiting measurements'}),projectLink:()=>'/initial-measurements/project'},
  './FollowUpFields':{FollowUpFields:blank},'./ProjectFollowUps':{ProjectFollowUps:History},'./ReactivateProject':{ReactivateProject:blank},'./ui':{button:'',field:'',Notice},
 };
 const code=ts.transpileModule(readFileSync('src/components/workflow/FollowUpProjectDialog.tsx','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 const exports={};new Function('require','exports','window','document',code)(name=>{assert.ok(Object.hasOwn(dependencies,name),name);return dependencies[name];},exports,window,document);
 const props={project,data,initialTab:'followup',opener,busy:'',error:'',notice:'',now:Date.parse('2026-12-01T08:00:00Z'),canDelete:true,onUpdate:async(p,action,form)=>calls.push({project:p.id,action,form}),onDelete:async p=>calls.push({delete:p.id}),onClose:()=>calls.push({close:true}),...options.props};
 return {
  props,project,data,window,root,body,opener,panel,calls,focuses,scrolls,
  Notice:dependencies['./ui'].Notice,History:dependencies['./ProjectFollowUps'].ProjectFollowUps,
  render(patch={}){Object.assign(props,patch);cursor=0;const tree=exports.FollowUpProjectDialog(props);all(tree,node=>node.type==='dialog')[0].props.ref.current=panel;const close=all(tree,node=>node.type==='button'&&node.props['aria-label']==='Close follow-up panel')[0];close.props.ref.current={focus:value=>focuses.push({target:'close',...value})};all(tree,node=>node.props?.role==='tab').forEach(node=>node.props.ref({focus:value=>focuses.push({target:node.props.id,...value})}));return tree;},
  commit(){while(effects.length)effects.shift()();},
  dispose(){for(const slot of slots)slot?.cleanup?.();},
 };
}

test('native dialog locks the background without moving it, then restores exact scroll, styles and opener focus',()=>{
 const x=fixture();x.render();x.commit();
 assert.equal(x.panel.open,true);assert.equal(x.root.style.overflow,'hidden');assert.equal(x.body.style.overflow,'hidden');assert.equal(x.body.style.paddingInlineEnd,'24px');
 assert.equal(x.window.scrollY,640);assert.deepEqual(x.focuses[0],{target:'close',preventScroll:true});
 x.window.scrollY=900;x.dispose();
 assert.equal(x.panel.open,false);assert.equal(x.root.style.overflow,'clip');assert.equal(x.body.style.overflow,'auto');assert.equal(x.body.style.paddingInlineEnd,'4px');
 assert.equal(x.window.scrollY,640);assert.deepEqual(x.focuses.at(-1),{target:'opener',preventScroll:true});
});

test('removed opener falls back to the queue heading, while route navigation does not force the old page scroll',()=>{
 const x=fixture();x.render();x.commit();x.opener.isConnected=false;x.dispose();
 assert.deepEqual(x.focuses.at(-1),{target:'queue',preventScroll:true});
 const y=fixture();y.render();y.commit();y.window.location.pathname='/projects/project/follow-ups';y.window.scrollY=0;const before=y.focuses.length;y.dispose();
 assert.equal(y.window.scrollY,0);assert.equal(y.focuses.length,before);assert.equal(y.root.style.overflow,'clip');
});

test('all form panels remain mounted across tabs and history loads only when requested',()=>{
 const x=fixture();let tree=x.render();
 assert.equal(all(tree,node=>node.type==='form').length,2);
 assert.equal(all(tree,node=>node.type===x.History).length,0);
 all(tree,node=>node.props?.role==='tab'&&node.props.children==='History')[0].props.onClick();tree=x.render();
 assert.equal(all(tree,node=>node.type==='form').length,2);
 assert.equal(all(tree,node=>node.props?.role==='tabpanel'&&node.props.id.endsWith('followup'))[0].props.hidden,true);
 assert.equal(all(tree,node=>node.type===x.History).length,1);
 all(tree,node=>node.props?.role==='tab'&&node.props.children==='Follow up')[0].props.onClick();tree=x.render();
 assert.equal(all(tree,node=>node.type==='form').length,2);assert.equal(all(tree,node=>node.type===x.History).length,0);
});

test('save remains in the dialog and exposes its result inside the panel without losing form nodes',()=>{
 const x=fixture();let tree=x.render();
 assert.equal(all(tree,node=>node.type===x.Notice).length,0);
 const form=all(tree,node=>node.type==='form'&&node.props['aria-label']==='Record follow-up')[0];
 form.props.onSubmit({preventDefault(){},currentTarget:'followup-form'});
 assert.deepEqual(x.calls,[{project:'project',action:'follow-up',form:'followup-form'}]);
 tree=x.render({notice:'Follow-up saved.'});
 assert.equal(all(tree,node=>node.props?.role==='status')[0].props.children,'Follow-up saved.');
 assert.equal(all(tree,node=>node.type==='form').length,2);assert.equal(x.calls.some(call=>call.close),false);
 tree=x.render({notice:'',error:'Network error'});
 assert.equal(all(tree,node=>node.type===x.Notice)[0].props.error,'Network error');
 assert.equal(all(tree,node=>node.type==='form').length,2);
});

test('Escape prevents native dismissal while busy and requests close only when idle',()=>{
 const x=fixture();let prevented=0;let tree=x.render({busy:'project'});
 tree.props.onCancel({preventDefault(){prevented++;}});assert.equal(prevented,1);assert.deepEqual(x.calls,[]);
 tree=x.render({busy:''});tree.props.onCancel({preventDefault(){prevented++;}});assert.equal(prevented,2);assert.deepEqual(x.calls,[{close:true}]);
});

for(const direction of ['ltr','rtl'])test(`${direction}: tab arrow keys follow visual direction and Home/End navigate all sections`,()=>{
 const x=fixture({direction});let tree=x.render();
 const first=all(tree,node=>node.props?.role==='tab')[0];let prevented=false;
 first.props.onKeyDown({key:'ArrowRight',preventDefault(){prevented=true;}});tree=x.render();assert.equal(prevented,true);
 assert.equal(all(tree,node=>node.props?.role==='tab'&&node.props['aria-selected'])[0].props.children,direction==='rtl'?'Details':'Measurements');
 let selected=all(tree,node=>node.props?.role==='tab'&&node.props['aria-selected'])[0];selected.props.onKeyDown({key:'Home',preventDefault(){}});tree=x.render();
 assert.equal(all(tree,node=>node.props?.role==='tab'&&node.props['aria-selected'])[0].props.children,'Follow up');
 selected=all(tree,node=>node.props?.role==='tab'&&node.props['aria-selected'])[0];selected.props.onKeyDown({key:'End',preventDefault(){}});tree=x.render();
 assert.equal(all(tree,node=>node.props?.role==='tab'&&node.props['aria-selected'])[0].props.children,'Details');
});
