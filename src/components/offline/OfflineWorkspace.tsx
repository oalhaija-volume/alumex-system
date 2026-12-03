"use client";
import { OutdoorWorkspaceNav } from '@/components/workflow/OutdoorWorkspaceNav';
import { isPhoneRequest, isMobileWorkspaceRoute } from '@/lib/auth/mobileAccess';
import { MobileOutdoorProvider } from '@/components/workflow/MobileOutdoorContext';
import { OutdoorMobileWorkspace } from '@/components/workflow/OutdoorMobileWorkspace';
import { OutdoorProjectLog } from '@/components/workflow/OutdoorProjectLog';
import { OutdoorProjects } from '@/components/workflow/OutdoorProjects';
import { NotificationCenter } from '@/components/notifications/NotificationCenter';
import { canAccessCRM,isCRMRoute,canPrepareQuotation } from '@/lib/auth/permissions';
import { LanguageSwitcher } from '@/components/i18n/LanguageSwitcher';
import { useI18n } from '@/components/i18n/I18nProvider';
import { useEffect,useRef,useState } from 'react';
import { OutdoorIntake } from '@/components/intake/OutdoorIntake';
import { InitialMeasurements } from '@/components/measurements/InitialMeasurements';
import { FollowUpWorkspace } from '@/components/workflow/FollowUpWorkspace';
import { SalesReminders } from '@/components/workflow/SalesReminders';
import { SalesDashboard } from '@/components/workflow/SalesDashboard';
import { ProjectWorkspace } from '@/components/workflow/ProjectWorkspace';
import { SyncConflicts } from "./SyncConflicts";
import { OfflineStatus } from './OfflineStatus';
import { IndoorOnlineWorkspace } from './IndoorOnlineWorkspace';
import { readFieldState, type FieldChangeDetail } from '@/lib/offline/store';
import { isOfflineDevice } from '@/lib/offline/device';
import { canUseOfflineWorkspace, isIndoorOnlineUser } from '@/lib/offline/policy';
import { activeFieldUser } from '@/lib/offline/store';
import { offlineWorkspaceDestination, onlineWorkspaceUrl, readOfflineWorkspacePath } from '@/lib/offline/navigation';
import { createOfflineHistory } from '@/lib/offline/history';
import { QuotationWorkspace } from '@/components/workflow/QuotationWorkspace';
import type { FieldState } from '@/lib/offline/types';
import { useNow } from '@/components/workflow/ui';
export function OfflineWorkspace(){
 const [allowed,setAllowed]=useState(false);
 useEffect(()=>{if(!isOfflineDevice()){window.location.replace('/dashboard');return;}const timer=setTimeout(()=>setAllowed(true),0);return()=>clearTimeout(timer);},[]);
 return allowed?<DeviceWorkspace/>:null;
}
function DeviceWorkspace(){
 const { term,t,errorMessage } = useI18n();
 const now=useNow();
 const [state,setState]=useState<FieldState|null>(null);const [loaded,setLoaded]=useState(false);const [requestedPath,setPath]=useState('/intake');const [navigationVersion,setNavigationVersion]=useState(0);const [message,setMessage]=useState('');
 const [storageError,setStorageError]=useState('');
 const [storageRetry,setStorageRetry]=useState(0);
 const navigation=useRef<ReturnType<typeof createOfflineHistory>|null>(null);
 const [traversing,setTraversing]=useState(false);
 useEffect(()=>{
  const controller=createOfflineHistory(window,({path,kind})=>{setPath(path);setTraversing(kind==='traverse');setNavigationVersion(version=>version+1);setMessage('');});
  navigation.current=controller;
  return()=>{navigation.current=null;controller.dispose();};
 },[]);
 useEffect(()=>{
  let live=true,version=0;
  async function refresh(event?:Event){
   const current=++version;
   // Retain a failed refresh only for the current account. An account change
   // must remove the previous employee's workspace before reading another one.
   if((event as CustomEvent<FieldChangeDetail>|undefined)?.detail?.source==='account')setState(null);
   try{
    const saved=await readFieldState();
    if(live&&current===version){setState(saved);setStorageError('');}
   }catch(error){
    if(live&&current===version)setStorageError(error instanceof Error?error.message:'Unable to load saved workspace.');
   }finally{
    if(live&&current===version)setLoaded(true);
   }
  }
  const timer=setTimeout(()=>void refresh(),0);
  window.addEventListener('field-change',refresh);
  return()=>{live=false;clearTimeout(timer);window.removeEventListener('field-change',refresh);};
 },[storageRetry,now]);
 const outdoor = state?.actor.role === 'Outdoor Sales';
 const mobileOutdoor = state?.actor.role === 'Outdoor Sales' && isPhoneRequest(new Headers({'user-agent': navigator.userAgent}));
 const basePath=requestedPath.split(/[?#]/)[0];
 const path = mobileOutdoor && !isMobileWorkspaceRoute(basePath) ? '/dashboard' : basePath;
 const onlinePath=offlineWorkspaceDestination(requestedPath)??'/dashboard';
 const savedRoute=/^\/(?:dashboard|intake|projects|mini-crm)$/.test(path)||(outdoor&&path==='/project-log')||/^\/(?:initial-measurements|quotation)\/[0-9a-f-]{36}$/i.test(path)||/^\/projects\/[0-9a-f-]{36}\/follow-ups$/i.test(path);
 const commercialDenied=/^\/(?:quotation|contract)\//.test(path)&&!canPrepareQuotation(state?.actor.role);
 useEffect(()=>{
  if(traversing)return;
  const fragment=requestedPath.split('#')[1];
  if(!fragment||!/^project-[0-9a-f-]{36}$/i.test(fragment))return;
  function focusProject(){
   const target=document.getElementById(fragment);
   if(!target)return false;
   target.tabIndex=-1;target.scrollIntoView({block:'start'});target.focus({preventScroll:true});
   return true;
  }
  if(focusProject())return;
  const observer=new MutationObserver(()=>{if(focusProject())observer.disconnect();});
  observer.observe(document.body,{childList:true,subtree:true});
  const timer=setTimeout(()=>observer?.disconnect(),15000);
  return()=>{observer?.disconnect();clearTimeout(timer);};
 },[requestedPath,navigationVersion,traversing]);
 function navigate(next:string,newRegistration=false){
  const destination=offlineWorkspaceDestination(next);
  if(!destination)return;
  next=destination;
  let route=next.split(/[?#]/)[0];
  if(route==='/offline'){next=readOfflineWorkspacePath(new URL(next,location.origin));route=next.split(/[?#]/)[0];}
  if(/^\/(quotation|contract)\//.test(route)&&!canPrepareQuotation(state?.actor.role)){setMessage(term('Measurements submitted. Indoor Sales will prepare the quotation.'));return;}
  if(mobileOutdoor&&!isMobileWorkspaceRoute(route)){next='/dashboard';route=next;}
  if(isCRMRoute(route)&&!canAccessCRM(state?.actor.role)){setMessage(term('CRM access is limited to Indoor Sales and company leadership.'));return;}
  if(/^\/projects\/[0-9a-f-]{36}\/follow-ups$/i.test(route)||/^\/(dashboard|intake|project-log|projects|mini-crm)$/.test(route)||/^\/(?:initial-measurements|quotation)\/[0-9a-f-]{36}$/i.test(route)){
   navigation.current?.navigate(next,newRegistration);
  }else if(navigator.onLine&&!state?.queue.length)location.assign(next);
  else setMessage('Contract approval and signing require an internet connection. Your saved work stays on this laptop.');
 }
 const projectId=path.startsWith('/initial-measurements/')?path.split('/')[2]:null;
 if(!loaded)return <p className="p-8">{term('Loading saved workspace…')}</p>;
 if((state&&!canUseOfflineWorkspace(state.actor.role))||isIndoorOnlineUser(activeFieldUser()))return <div className="min-h-dvh bg-slate-50 text-slate-900"><header className="border-b border-slate-200 bg-white px-5 py-4"><div className="mx-auto flex max-w-5xl items-center justify-between gap-3"><span className="font-semibold">{term('Alumex')}</span><LanguageSwitcher/></div></header><IndoorOnlineWorkspace role={state?.actor.role==='Admin'?'Admin':'Indoor Sales'} recoveryOnly onlinePath={onlinePath}/></div>;
 return <MobileOutdoorProvider value={mobileOutdoor}><div className="min-h-dvh bg-slate-50 text-slate-900">{loaded&&!outdoor&&<header className="border-b border-slate-200 bg-white px-5 py-5"><div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4"><span className="text-xl font-semibold">{term("Alumex · Device workspace")}</span><a href={onlineWorkspaceUrl('/intake')} className="text-sm text-blue-600">{term("Open online system")}</a><div className="flex items-center gap-3"><NotificationCenter compact onNavigate={navigate}/><LanguageSwitcher/></div></div></header>}<OfflineStatus quiet={!loaded||outdoor}/><SalesReminders/>{storageError&&<div role="alert" className="mx-auto my-5 max-w-5xl rounded-md border border-red-200 bg-red-50 p-5 text-sm text-red-800"><p className="font-semibold">{term('Unable to load saved workspace.')}</p><p className="mt-2">{errorMessage(storageError)}</p><div className="mt-3 flex flex-wrap items-center gap-3"><button type="button" onClick={()=>{setStorageError('');setLoaded(false);setStorageRetry(value=>value+1);}} className="min-h-11 rounded-md border border-red-300 bg-white px-4 font-semibold">{t('common.retry')}</button><a href={onlineWorkspaceUrl(onlinePath)} className="inline-flex min-h-11 items-center px-2 font-semibold text-blue-700 underline">{term('Open online system')}</a></div></div>}{loaded&&!state&&storageError?null:loaded&&!state?<div className="mx-auto max-w-xl p-8"><h1 className="text-xl font-semibold">{term("Sign in online to prepare this device")}</h1><p className="mt-3 text-sm text-slate-600">{term("Offline work is available after an employee signs in and the device downloads its workspace.")}</p><a href="/login" className="mt-5 inline-block text-blue-600">{term("Sign in")}</a></div>:state?<>{outdoor?<OutdoorWorkspaceNav state={state} path={path} onNavigate={navigate}/>:<nav className="mx-auto flex max-w-5xl flex-wrap gap-2 px-5 pt-5">{[['/dashboard',mobileOutdoor?'Measurement assignments':'Dashboard'],['/intake','New project'],['/projects','Projects'],['/mini-crm','Follow-ups']].filter(([href])=>mobileOutdoor?isMobileWorkspaceRoute(href):href!=='/mini-crm'||canAccessCRM(state.actor.role)).map(([href,label])=><button key={href} onClick={()=>navigate(href)} className={`min-h-11 rounded-md px-4 text-sm font-semibold ${path===href?'bg-blue-600 text-white':'border border-slate-300 bg-white text-slate-700'}`}>{term(label)}</button>)}<span className="w-full py-2 text-xs text-slate-500">{term('Signed in as {name}. Saved changes sync when the app is open and connected. Don’t clear site data while changes are waiting to sync.',{name:state.actor.name==='Employee'?term('Employee'):state.actor.name})}</span></nav>}<SyncConflicts state={state}/>{message&&<p role="alert" className="mx-auto max-w-5xl px-5 pt-4 text-amber-800">{term(message)}</p>}<div onClickCapture={event=>{if(event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;const link=(event.target as Element).closest('a[href]');const href=link?.getAttribute('href');if(!link||link.hasAttribute('download')||link.getAttribute('target')&&link.getAttribute('target')!=='_self')return;if(href?.startsWith('/')&&offlineWorkspaceDestination(href)&&!href.startsWith('/api/')&&!new URL(href,location.origin).searchParams.has('__alumex_online')){event.preventDefault();event.stopPropagation();navigate(href);}}}>{commercialDenied?<p role="alert" className="mx-auto max-w-5xl p-5 text-sm text-red-700">{term('Measurements submitted. Indoor Sales will prepare the quotation.')}</p>:!savedRoute?<section role="alert" className="mx-auto my-5 max-w-xl space-y-4 rounded-lg border border-slate-200 bg-white p-5"><h1 className="text-lg font-semibold">{term('Open online system')}</h1>{/^\/contract\//.test(path)&&<p className="text-sm text-slate-600">{term('Contract approval and signing require an internet connection. Your saved work stays on this laptop.')}</p>}<a href={onlineWorkspaceUrl(onlinePath)} className="inline-flex min-h-11 items-center rounded-md bg-blue-600 px-4 text-sm font-semibold text-white">{term('Open online system')}</a></section>:isCRMRoute(path)&&!canAccessCRM(state.actor.role)?<p role="alert" className="mx-auto max-w-5xl p-5 text-sm text-red-700">{term('CRM access is limited to Indoor Sales and company leadership.')}</p>:path==='/dashboard'?(outdoor?<OutdoorMobileWorkspace/>:<SalesDashboard/>):path==='/project-log'&&outdoor?<OutdoorProjectLog/>:path==='/projects'&&outdoor?<OutdoorProjects/>:/^\/projects\/[^/]+\/follow-ups$/.test(path)?<FollowUpWorkspace key={path} projectId={path.split('/')[2]}/>:path.startsWith('/quotation/')?<QuotationWorkspace key={path} projectId={path.split('/')[2]}/>:projectId?<InitialMeasurements key={projectId} projectId={projectId} role={state.actor.role} actor={state.actor}/>:path==='/projects'||path==='/mini-crm'?<ProjectWorkspace key={`${requestedPath}:${navigationVersion}`} followUps={path==='/mini-crm'}/>:<OutdoorIntake key={path} onRegistered={projectId=>navigate('/initial-measurements/'+projectId,true)}/>}</div></>:<p className="p-8">{term("Loading saved workspace…")}</p>}</div></MobileOutdoorProvider>;
}
