import test from 'node:test';
import assert from 'node:assert/strict';
import { typeScriptModules } from './helpers/load-typescript-module.mjs';

const projectId='11111111-1111-4111-8111-111111111111';
const required='This account requires an internet connection. Reconnect to continue.';
const opening={id:'22222222-2222-4222-8222-222222222222',width:100,height:200};

function fixture(network,{online=true,blockedAccountStorage=false}={}){
 const hooks=[],effects=[],calls=[];let cursor=0,account='employee';
 const previous=new Map(['navigator','window','fetch'].map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]));
 Object.defineProperty(globalThis,'navigator',{configurable:true,value:{onLine:online}});
 Object.defineProperty(globalThis,'window',{configurable:true,value:{addEventListener(){},removeEventListener(){}}});
 Object.defineProperty(globalThis,'fetch',{configurable:true,value:async(...args)=>{calls.push(args);return network(...args);}});
 const jsx=(type,props)=>({type,props});
 const load=typeScriptModules({
  react:{
   useState(initial){const index=cursor++;if(!hooks[index])hooks[index]={kind:'state',value:typeof initial==='function'?initial():initial};return[hooks[index].value,value=>{hooks[index].value=typeof value==='function'?value(hooks[index].value):value;}];},
   useEffect(effect){const index=cursor++;if(!hooks[index]){hooks[index]={kind:'effect'};effects.push(effect);}},
  },
  'react/jsx-runtime':{jsx,jsxs:jsx},
  '@/components/i18n/I18nProvider':{useI18n:()=>({term:value=>value,formatNumber:String,formatDateTime:String})},
  '@/lib/offline/store':{
   activeFieldUser:()=>{if(blockedAccountStorage)throw Error('Browser storage unavailable');return account;},
   readFieldState:()=>{throw Error('A live capture must not read a saved device record.');},
   updateFieldState:()=>{throw Error('A live capture must not write a device record.');},
  },
  '@/lib/offline/client':{isFieldOnline:()=>online},
  '@/lib/offline/policy':{indoorOnlineRequiredMessage:required},
  '@/lib/measurements/registrationOpening':{normalizeSkylightCapture:value=>value,normalizeCurtainWallCapture:value=>value},
 });
 return{
  calls,load,
  render(component,props){cursor=0;return component(props);},
  states:()=>hooks.filter(hook=>hook.kind==='state').map(hook=>hook.value),
  effects:async()=>{for(const effect of effects.splice(0))effect();await settle();},
  switchAccount:()=>{account='another-employee';},
  restore(){for(const[key,descriptor]of previous){if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];}},
 };
}
async function settle(){await new Promise(resolve=>setImmediate(resolve));await new Promise(resolve=>setImmediate(resolve));}
function find(node,predicate){if(!node||typeof node!=='object')return null;if(predicate(node))return node;for(const child of [node.props?.children].flat(Infinity)){const found=find(child,predicate);if(found)return found;}return null;}

for(const[type,key,path]of[
 ['SkylightCapturePreview','skylight','skylight-capture'],
 ['CurtainWallCapturePreview','curtainWall','curtain-wall-capture'],
]){
 test(`${type} loads authorized server capture without device storage, including when local storage is blocked`,async()=>{
  const capture={photo:'data:image/png;base64,c2VydmVy',note:'Current server capture',sections:[]};
  const f=fixture(async()=>Response.json({[key]:capture}),{blockedAccountStorage:true});
  try{
   const component=f.load(`components/measurements/${type}`)[type];
   find(f.render(component,{projectId,opening,number:1}),node=>node.type==='button').props.onClick();await settle();
   assert.equal(f.calls[0][0],`/api/${path}/${projectId}/${opening.id}`);
   assert.equal(f.calls[0][1].cache,'no-store');
   assert.deepEqual(f.states()[0],capture);
   assert.equal(f.states()[3],'');
  }finally{f.restore();}
 });

 test(`${type} cannot open a cached capture without a connection`,async()=>{
  const f=fixture(async()=>{throw Error('No network call is expected offline.');},{online:false});
  try{
   const component=f.load(`components/measurements/${type}`)[type];
   find(f.render(component,{projectId,opening,number:1}),node=>node.type==='button').props.onClick();await settle();
   assert.equal(f.calls.length,0);
   assert.equal(f.states()[0],undefined);
   assert.equal(f.states()[3],required);
  }finally{f.restore();}
 });

 test(`${type} reports network failure without using a device fallback`,async()=>{
  const f=fixture(async()=>{throw Error('Network unavailable');});
  try{
   const component=f.load(`components/measurements/${type}`)[type];
   find(f.render(component,{projectId,opening,number:1}),node=>node.type==='button').props.onClick();await settle();
   assert.equal(f.calls.length,1);
   assert.equal(f.states()[0],undefined);
   assert.match(f.states()[3],/^Unable to load/);
  }finally{f.restore();}
 });
}

test('measurement reports and site photos use live responses without offline storage warnings',async()=>{
 const report={id:'report',project_id:projectId,note:'Latest server note',recorded_at:'2026-12-03T10:00:00Z',recorded_by_name:'Employee',has_photo:true};
 const photo='data:image/png;base64,c2VydmVy';
 const f=fixture(async url=>Response.json(url.includes('?report=')?{photo}:{reports:[report]}),{blockedAccountStorage:true});
 try{
  const component=f.load('components/measurements/MeasurementReports').MeasurementReports;
  f.render(component,{projectId});await f.effects();
  assert.deepEqual(f.states()[0],[report]);
  const button=find(f.render(component,{projectId}),node=>node.type==='button');assert.ok(button);
  button.props.onClick();await settle();
  assert.deepEqual(f.calls.map(call=>call[0]),[`/api/measurement-reports/${projectId}`,`/api/measurement-reports/${projectId}?report=report`]);
  assert.ok(f.calls.every(call=>call[1].cache==='no-store'));
  assert.equal(f.states()[0][0].photo,photo);
  assert.equal(f.states()[1],'');
 }finally{f.restore();}
});

test('failed report reads do not display retained notes from the device',async()=>{
 const f=fixture(async()=>Response.json({error:'Unavailable'},{status:500}));
 try{
  const component=f.load('components/measurements/MeasurementReports').MeasurementReports;
  f.render(component,{projectId});await f.effects();
  assert.deepEqual(f.states()[0],[]);
  assert.equal(f.states()[1],'Unable to load measurement notes.');
 }finally{f.restore();}
});

test('a capture response from the previous account is ignored after account switching',async()=>{
 let complete;
 const pending=new Promise(resolve=>{complete=resolve;});
 const f=fixture(()=>pending);
 try{
  const component=f.load('components/measurements/SkylightCapturePreview').SkylightCapturePreview;
  find(f.render(component,{projectId,opening,number:1}),node=>node.type==='button').props.onClick();
  f.switchAccount();complete(Response.json({skylight:{photo:'private-previous-account-photo'}}));await settle();
  assert.equal(f.states()[0],undefined);
 }finally{f.restore();}
});
