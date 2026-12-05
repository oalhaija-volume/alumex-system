"use client";
import { useI18n } from "@/components/i18n/I18nProvider";
import { fieldFetch,isDeviceWorkspace } from '@/lib/offline/client';
import { isOfflineDevice } from '@/lib/offline/device';
import type { FieldChangeDetail } from '@/lib/offline/store';
import { createResourceLoader } from '@/lib/workflow/resourceLoader';
import { notifyWorkspaceChanged,subscribeWorkspaceChanges } from '@/lib/workflow/workspaceEvents';
import { useCallback,useEffect,useRef,useState } from 'react';
export const field='mt-2 min-h-12 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100';
export const button='min-h-12 rounded-md bg-blue-600 px-5 py-3 text-sm font-semibold text-white disabled:opacity-50 hover:bg-blue-700';
export const secondary='min-h-11 rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 disabled:opacity-50';
export const card='rounded-lg border border-slate-200 bg-white p-5 sm:p-7';
export async function api<T>(url:string,init?:RequestInit):Promise<T>{
 const commercial=url==='/api/shared-quotations'||/^\/api\/sales-flow\/[0-9a-f-]{36}(?:\?|$)/i.test(url);
 const workspaceRecord=/^\/api\/workspace\?projectId=[0-9a-f-]{36}$/i.test(url);
 const transport=commercial&&isOfflineDevice()?(await import('@/lib/offline/quotations')).quotationFetch:url==='/api/workspace'||url==='/api/workspace?view=dashboard'||workspaceRecord?fieldFetch:fetch;
 const response=await transport(url,{cache:'no-store',...init});const data=await response.json();if(!response.ok)throw new Error(data.error??'Unable to complete request.');
 if(url==='/api/workspace'&&init?.method?.toUpperCase()==='PATCH')notifyWorkspaceChanged(data?.pending!==true);
 return data;
}
export function useResource<T>(url:string){
 const [data,setData]=useState<T|null>(null);
 const [error,setError]=useState('');
 const [loading,setLoading]=useState(true);
 const [settledUrl,setSettledUrl]=useState<string|null>(null);
 const [dataUrl,setDataUrl]=useState<string|null>(null);
 const reloadResource=useRef<(()=>Promise<void>)|null>(null);
 useEffect(()=>{
  let timer:ReturnType<typeof setTimeout>;
  let pendingForce=false;
  let actorId:string|null=null;
  let hasData=false;
  const quotationDetail=/^\/api\/sales-flow\//.test(url);
  const commercial=quotationDetail||url==='/api/shared-quotations';
  const loader=createResourceLoader<T>({
   load:signal=>api<T>(url,{signal}),
   onData:result=>{
     setData(result);
     setDataUrl(url);
     hasData=true;
     setError('');
     if(result&&typeof result==='object'&&'actor' in result){
      const actor=result.actor;
      if(actor&&typeof actor==='object'&&'id' in actor&&typeof actor.id==='string')actorId=actor.id;
     }
   },
   onError:cause=>setError(cause instanceof Error?cause.message:'Unable to complete request.'),
   onSettled:()=>{setLoading(false);setSettledUrl(url);},
  });
  async function reload(){
   clearTimeout(timer);pendingForce=false;
   await loader.refresh(true,true);
  }
  reloadResource.current=reload;
  function changed(event?:Event){
   const detail=(event as CustomEvent<FieldChangeDetail>|undefined)?.detail;
   if(detail?.actorScopeChanged){
    actorId=null;hasData=false;setData(null);loader.invalidate();pendingForce=true;
   }
   // Online pages poll their API; the device workspace renders its refreshed snapshot.
   if(detail?.source==='snapshot'&&!detail.actorScopeChanged&&(!isDeviceWorkspace()||quotationDetail&&hasData))return;
   if(detail?.source==='account'){
    if(actorId!==null&&detail.userId===actorId)return;
    actorId=null;
    hasData=false;
    setData(null);
   }
   // Real local edits must supersede a request that started before the edit.
   pendingForce ||= event?.type==='field-change';
   if(pendingForce)loader.invalidate();
   clearTimeout(timer);
   timer=setTimeout(()=>{const force=pendingForce;pendingForce=false;void loader.refresh(force);},150);
  }
  function workspaceChanged(){
   // Invalidate immediately, before the debounce, so an older poll cannot
   // restore the previous overdue date while the new read is being scheduled.
   loader.invalidate();pendingForce=true;
   clearTimeout(timer);
   timer=setTimeout(()=>{pendingForce=false;void loader.refresh(true);},150);
  }
  void loader.refresh();
  const pathname=url.split('?')[0];
  const live=commercial||pathname==='/api/workspace'||pathname==='/api/dashboard'||pathname==='/api/outdoor-sales-coverage'||pathname==='/api/signed-contracts'||pathname==='/api/contract-sales'||pathname==='/api/finance'||pathname==='/api/finance/exceptions'||/^\/api\/projects\/[0-9a-f-]{36}(?:\/contract-revisions)?$/i.test(pathname);
  // Saved quotation acknowledgments refresh their view, while background polls
  // cannot replace a form the employee is still editing.
  const interval=live&&!commercial?setInterval(()=>{if(document.visibilityState==='visible')changed();},30000):undefined;
  if(live){window.addEventListener('field-change',changed);if(!commercial)window.addEventListener('focus',changed);}
  const unsubscribe=live?subscribeWorkspaceChanges(workspaceChanged):()=>{};
  return()=>{
   loader.dispose();clearTimeout(timer);clearInterval(interval);unsubscribe();
   if(reloadResource.current===reload)reloadResource.current=null;
   window.removeEventListener('field-change',changed);window.removeEventListener('focus',changed);
  };
 },[url]);
 const reload=useCallback(async()=>{await reloadResource.current?.();},[]);
 // A search, page or tab change must never render the previous URL's records
 // while its new request is still in flight.
 return {data:dataUrl===url?data:null,setData,error:settledUrl===url?error:'',setError,loading:loading||settledUrl!==url,reload};
}
export function Workspace({title,description,children,action}:{title:string;description:string;children:React.ReactNode;action?:React.ReactNode}){const {term}=useI18n();return <section className="sales-document mx-auto max-w-5xl px-5 py-9 sm:px-8 sm:py-12 print:max-w-none print:p-0">{action?<header className="flex items-start justify-between gap-3 print:hidden"><h1 className="min-w-0 max-sm:break-words text-2xl font-semibold tracking-tight">{term(title)}</h1>{action}</header>:<h1 className="max-sm:break-words text-3xl font-semibold tracking-tight print:hidden">{term(title)}</h1>}<p className="mt-3 mb-8 text-sm leading-6 text-slate-500 print:hidden">{term(description)}</p>{children}</section>;}
export function Notice({error}:{error:string}){const {errorMessage}=useI18n();return error?<div role="alert" className="mb-5 rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-800">{errorMessage(error)}</div>:null;}
export function useNow(){
 const [now,setNow]=useState(0);
 useEffect(()=>{const refresh=()=>setNow(Date.now());const first=setTimeout(refresh,0);const timer=setInterval(refresh,60000);window.addEventListener('focus',refresh);return()=>{clearTimeout(first);clearInterval(timer);window.removeEventListener('focus',refresh);};},[]);
 return now;
}
