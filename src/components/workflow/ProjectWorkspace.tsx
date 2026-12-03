"use client";
import { ProjectRegistrationDate } from './ProjectRegistrationDate';
import { useNavigationState } from '@/components/navigation/useNavigationState';
import { hasNavigationState } from '@/lib/navigation/historyState';
import { MeasurementDelayNotice } from '@/components/measurements/MeasurementDelayNotice';
import { useI18n } from '@/components/i18n/I18nProvider';
import type { FieldProject } from '@/lib/offline/types';
import { followUpFormValues } from './FollowUpFields';
import { ProjectFollowUps } from './ProjectFollowUps';
import { MiniCRM } from './MiniCRM';
import { ReactivateProject } from './ReactivateProject';
import { ProjectNameEditor } from './ProjectNameEditor';
import { ClientNameEditor } from './ClientNameEditor';
import { ClientPhoneEditor } from './ClientPhoneEditor';
import { canReactivateProject } from '@/lib/workflow/reactivation';
import { applyClientNameUpdate } from '@/lib/clients/name';
import { applyClientPhoneUpdate } from '@/lib/clients/phone';
import { canAccessCRM } from '@/lib/auth/permissions';
import Link from 'next/link';
import { stageDetails,projectLink } from '@/lib/workflow/stages';
import { deleteOnlineProject, updateSavedClientName } from '@/lib/offline/client';
import { useRef, useState } from 'react';
import { useOutdoorSalesProjectFilters } from './useOutdoorSalesProjectFilters';
import { OutdoorSalesProjectFilter } from './OutdoorSalesProjectFilter';
import { SharedQuotationProjects } from './SharedQuotationProjects';
import { projectOutdoorSalesOrigin } from '@/lib/dashboard/outdoorProjectFilters';
import { matchesProjectSearch } from '@/lib/dashboard/projectSearch';
import { projectListPageSize, projectListURL, type ProjectListData } from '@/lib/workflow/projectList';
import { useEffect } from 'react';
import { api,button,card,field,secondary,Notice,useResource,useNow,Workspace } from './ui';
type Project=FieldProject;
export function ProjectWorkspace({followUps=false,canDelete=false}:{followUps?:boolean;canDelete?:boolean}){
 const { term,formatNumber } = useI18n();
 const [restoredNavigation]=useState(()=>hasNavigationState('projects.search'));
 const [page,setPage]=useNavigationState('projects.page',1);const [search,setSearch]=useNavigationState('projects.search','');const [query,setQuery]=useNavigationState('projects.query','');const [salesperson,setSalesperson]=useNavigationState('projects.salesperson','');const [order,setOrder]=useNavigationState<'newest'|'oldest'>('projects.order','newest');const [focus,setFocus]=useNavigationState('projects.focus','');
 const revealedFocus=useRef<string|null>(restoredNavigation?null:'');
 const [focusRequest,setFocusRequest]=useState(0);
 const paginated=!followUps&&!(typeof window!=='undefined'&&window.location.pathname==='/offline');
 useEffect(()=>{if(search===query)return;const timer=setTimeout(()=>{setQuery(search);setPage(1);},300);return()=>clearTimeout(timer);},[search,query,setQuery,setPage]);
 useEffect(()=>{
  // Mini CRM owns its notification links. Its open follow-up panel must keep
  // focus and position when the shared workspace polls or reloads.
  if(followUps)return;
  const reveal=(hash=window.location.hash)=>{const match=/^#project-([0-9a-f-]{36})$/i.exec(hash);if(match){revealedFocus.current='';setFocus(match[1]);setSearch('');setQuery('');setSalesperson('');setPage(1);setFocusRequest(current=>current+1);}};
  const hashChanged=()=>{if(hasNavigationState('projects.search')){revealedFocus.current=null;return;}reveal();};
  const linkClicked=(event:MouseEvent)=>{if(event.button!==0||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;const link=(event.target as HTMLElement).closest<HTMLAnchorElement>('a[href]');const href=link?.getAttribute('href');if(!href||link?.target&&link.target!=='_self'||link?.hasAttribute('download'))return;const target=new URL(href,window.location.href);if(target.origin===window.location.origin&&target.pathname===window.location.pathname)reveal(target.hash);};
  if(!restoredNavigation)reveal();window.addEventListener('hashchange',hashChanged);window.addEventListener('click',linkClicked);return()=>{window.removeEventListener('hashchange',hashChanged);window.removeEventListener('click',linkClicked);};
 },[followUps,restoredNavigation,setFocus,setSearch,setQuery,setSalesperson,setPage]);
 const url=paginated?projectListURL({page,pageSize:projectListPageSize,q:query,salesperson,order,focus}):'/api/workspace';
 const {data,setData,error,setError,loading,reload}=useResource<ProjectListData>(url);const [busy,setBusy]=useState('');const [notice,setNotice]=useState('');const now=useNow();
 useEffect(()=>{if(followUps||!focus||revealedFocus.current===focus||!data?.projects.some(project=>project.id===focus))return;if(revealedFocus.current===null){revealedFocus.current=focus;return;}const target=document.getElementById(`project-${focus}`);if(target){revealedFocus.current=focus;target.scrollIntoView({block:'start'});target.tabIndex=-1;target.focus({preventScroll:true});}},[data,focus,followUps,focusRequest]);
 const outdoorFilter=useOutdoorSalesProjectFilters(data?.projects??[],data?.outdoorSales);
 async function update(p:Project,action:string,form?:HTMLFormElement){setBusy(p.id);setError('');setNotice('');const fields=form?new FormData(form):null;const values=fields?(['cancel-project','reactivate-project'].includes(action)?{note:fields.get('note'),confirmed:true,expectedUpdatedAt:p.updated_at}:action==='follow-up'?followUpFormValues(form!):{assignedOutdoorSalesId:fields.get('assignedOutdoorSalesId'),...(action==='assign-measurements'&&fields.has('measurementBranch')?{measurementBranch:fields.get('measurementBranch')}:{})}):{};try{const result=await api<{pending?:boolean}>('/api/workspace',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({projectId:p.id,action,...values})});await reload();setNotice(action==='reactivate-project'?'Project reactivated.':action==='cancel-project'?'Project marked cancelled by client.':action==='ready'||action==='assign-measurements'||action==='request-openings'?result.pending?'Measurement assignment saved on this device. The employee will be notified after sync.':'Measurements assigned. The employee will see the task in their mobile workspace.':'Follow-up saved.');}catch(e){setError((e as Error).message);}finally{setBusy('');}}
 async function remove(p:Project){
  if(busy||!canDelete||!['Admin','Indoor Sales'].includes(data?.actor.role??''))return;
  if(!window.confirm(term('Delete {number} — {name}?\n\nThe project will be removed from active projects. Its data and files will be archived, and only an Admin can restore it.',{number:p.project_number,name:p.project_name})))return;
  setBusy(p.id);setError('');setNotice('');
  try{await deleteOnlineProject(p.id);setData(current=>current?{...current,projects:current.projects.filter(project=>project.id!==p.id)}:current);await reload();setNotice('Project deleted. An Admin can restore it from the activity log.');}catch(e){setError((e as Error).message);}finally{setBusy('');}
 }
 if(followUps&&!loading&&data&&!canAccessCRM(data.actor.role))return <Notice error="CRM access is limited to Indoor Sales and company leadership."/>;
 if(followUps)return <MiniCRM data={data} error={error} notice={notice} loading={loading} busy={busy} now={now} canDelete={canDelete} onUpdate={update} onDelete={remove}/>;
 const projects=paginated?data?.projects??[]:outdoorFilter.filteredProjects.filter(project=>matchesProjectSearch(project,search));
 const pagination=paginated?data?.pagination:undefined;
 const filter=paginated?{options:data?.outdoorOptions??[],salesperson,setSalesperson:(id:string)=>{setSalesperson(id);setPage(1);setFocus('');},order,setOrder:(value:'newest'|'oldest')=>{setOrder(value);setPage(1);setFocus('');},total:pagination?.totalProjects??0}:outdoorFilter;
 return <Workspace title="Projects" description="Every client project, its current step, and the employee who registered it.">
  <Notice error={error}/>
  {notice&&<p role="status" className="mb-5 text-green-700">{term(notice)}</p>}
  <Link href="/intake" className={`${button} mb-6 inline-block`}>{term("New client & project")}</Link>
  {data?.actor.role==='Indoor Sales'&&<SharedQuotationProjects key={data.actor.id}/>}
  <label className="mb-5 block text-sm font-medium text-slate-700">{term('Find a project')}<input type="search" value={search} maxLength={200} onChange={event=>{setSearch(event.target.value);setFocus('');}} placeholder={term('Name, project number, phone or address')} className={field}/></label>
  {!loading&&<OutdoorSalesProjectFilter filter={filter}/>}
  {!loading&&<div className="mb-5 flex flex-wrap items-center justify-between gap-3"><p role="status" className="text-sm text-slate-600">{term('Showing {count} of {total} projects',{count:formatNumber(projects.length),total:formatNumber(pagination?.total??outdoorFilter.total)})}</p><button type="button" className="min-h-11 px-2 text-sm font-semibold text-blue-700" onClick={()=>{setSearch('');setQuery('');setSalesperson('');setOrder('newest');setPage(1);setFocus('');outdoorFilter.reset();}}>{term('Clear filters')}</button></div>}
  {loading?<p>{term("Loading projects…")}</p>:!projects.length?<div className={card}>{term(data?.projects.length?"No projects match this view.":"No projects yet. Start by registering a client.")}</div>:<div className="space-y-4">{projects.map(p=>{const broughtInBy=projectOutdoorSalesOrigin(p,data?.outdoorSales);return <article key={p.id} id={`project-${p.id}`} className={`${card} scroll-mt-5`}>
   <div className="flex flex-wrap justify-between gap-4"><div><p className="text-xs font-semibold text-blue-600">{term(p.project_number)}{p.pending?` · ${term('Saved on device')}`:''}</p><h2 className="mt-2 text-xl font-semibold">{p.project_name}</h2><p className="mt-2 text-sm text-slate-600">{p.address}</p>{p.governorate&&<p className="mt-1 text-sm font-medium text-slate-700">{term('Governorates')} · <bdi>{p.governorate}</bdi></p>}</div><span className="h-fit rounded-full bg-slate-100 px-3 py-1 text-xs font-medium">{term(stageDetails(p).label)}</span></div>
   {data&&<ProjectNameEditor project={p} actor={data.actor} onSaved={reload}/>}
   {data&&<ClientNameEditor project={p} actor={data.actor} onSaved={async update=>{
    setData(current=>current&&current.actor.id===data.actor.id?{...current,projects:current.projects.map(row=>applyClientNameUpdate(row,update))}:current);
    await updateSavedClientName(data.actor.id,p.id,p.client_id,update.client.client_name,update.projects).catch(()=>{/* The server saved the name; the next device refresh will update its cache. */});
   }}/>}
   <MeasurementDelayNotice project={p}/>
   {canReactivateProject(p,data?.actor.role)&&<ReactivateProject busy={!!busy||!!p.pending} onSubmit={form=>void update(p,'reactivate-project',form)}/>}
   {p.readiness_note&&<p className="mt-3 whitespace-pre-wrap break-words text-sm text-slate-700"><span className="font-semibold">{term('Reason not ready for measurement')}: </span><span dir="auto">{p.readiness_note}</span></p>}
   {p.phone&&<a dir="ltr" href={`tel:${p.phone}`} className="mt-3 inline-block text-sm font-medium text-blue-600">{p.phone}</a>}
   {data&&<ClientPhoneEditor project={p} actor={data.actor} onSaved={async update=>{
    setData(current=>current&&current.actor.id===data.actor.id?{...current,projects:current.projects.map(row=>applyClientPhoneUpdate(row,update))}:current);
   }}/>}
   <p className="mt-4 text-xs text-slate-500">{term("Created by")} {p.registeredBy==='Employee'?term('Employee'):p.registeredBy}{p.original_creator_role?` (${term(p.original_creator_role)})`:""} · {term('Registered on')}: <ProjectRegistrationDate project={p}/></p>
   {broughtInBy&&<p className="mt-2 break-words text-sm text-slate-700">{term('Brought in by')}: <bdi className="font-semibold">{broughtInBy.name==='Employee'?term('Employee'):broughtInBy.name}</bdi></p>}
   {p.legacy_outdoor_sales_id&&<p className="mt-2 break-words text-sm text-red-800">{term('Original Outdoor Sales owner')}: <bdi className="font-semibold">{p.legacyOutdoorSalesOwner??term('Employee')}</bdi></p>}
   <p className="mt-2 text-sm text-slate-600">{term('Outdoor Sales')}: {p.assignedOutdoorSales??term("Not assigned")}</p>
   {p.assignedToYou&&<p className="mt-3 rounded-md bg-blue-50 px-3 py-2 text-sm font-medium text-blue-800">{term('Assigned to you')} · {term(stageDetails(p).action)}</p>}
   <Link href={projectLink(p,canAccessCRM(data?.actor.role))} className="mt-5 inline-block py-2 text-sm font-semibold text-blue-600">{term("Open project →")}</Link>
   <div className="mt-3 flex flex-wrap gap-5">{canAccessCRM(data?.actor.role)&&<Link href={`/projects/${p.id}/follow-ups`} className="inline-block min-h-11 py-2 text-sm font-semibold text-blue-600">{term("View follow-up history →")}</Link>}</div>
   {canDelete&&<div className="mt-4 border-t border-slate-100 pt-3"><button type="button" disabled={!!busy||p.pending} onClick={()=>void remove(p)} className="min-h-11 rounded-md px-3 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-50">{busy===p.id?term("Please wait…"):term("Delete project")}</button>{p.pending&&<span className="block text-xs text-slate-500">{term("Sync saved changes before deleting.")}</span>}</div>}
   {canAccessCRM(data?.actor.role)&&<ProjectFollowUps projectId={p.id}/>}
  </article>;})}</div>}
  {pagination&&pagination.totalPages>1&&<nav aria-label={term('Project pages')} className="mt-6 flex flex-wrap items-center justify-between gap-3"><button type="button" className={secondary} disabled={loading||pagination.page<=1} onClick={()=>{setPage(pagination.page-1);setFocus('');}}>{term('Previous')}</button><p className="text-sm text-slate-600">{term('Page {page} of {pages}',{page:formatNumber(pagination.page),pages:formatNumber(pagination.totalPages)})}</p><button type="button" className={secondary} disabled={loading||pagination.page>=pagination.totalPages} onClick={()=>{setPage(pagination.page+1);setFocus('');}}>{term('Next')}</button></nav>}
 </Workspace>;
}
