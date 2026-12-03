"use client";
import { ProjectRegistrationDate } from './ProjectRegistrationDate';
import { useNavigationState } from '@/components/navigation/useNavigationState';
import { useProjectRegistrationFilters } from './useProjectRegistrationFilters';
import { MeasurementDelayNotice } from '@/components/measurements/MeasurementDelayNotice';
import { useI18n } from '@/components/i18n/I18nProvider';
import { ProjectFollowUps } from './ProjectFollowUps';
import { LeadershipDashboard, dashboardTones, dashboardStageTone } from './LeadershipDashboard';
import { deleteOnlineProject, updateSavedClientName, updateSavedIndoorSales } from '@/lib/offline/client';
import { notifyWorkspaceChanged } from '@/lib/workflow/workspaceEvents';
import { canAccessCRM } from '@/lib/auth/permissions';
import { applyClientNameUpdate } from '@/lib/clients/name';
import { applyClientPhoneUpdate } from '@/lib/clients/phone';
import { DashboardProjectFilters } from './DashboardProjectFilters';
import { matchesProjectSearch } from '@/lib/dashboard/projectSearch';
import Link from 'next/link';
import { useState } from 'react';
import type { FieldProject, SalesWorkspaceData } from '@/lib/offline/types';
import { needsSalesFollowUp,projectStage,projectStages,stageDetails,projectLink } from '@/lib/workflow/stages';
import { SalesTaskPanel } from './SalesTaskPanel';
import { SharedQuotationProjects } from './SharedQuotationProjects';
import { button,card,field,Notice,useResource,useNow,Workspace } from './ui';
export function SalesDashboard(){
 const { term,formatDateTime,formatNumber } = useI18n();
 const dashboardUrl=typeof window!=='undefined'&&window.location.pathname==='/offline'?'/api/workspace':'/api/workspace?view=dashboard';
 const {data,error,setError,setData,loading,reload}=useResource<SalesWorkspaceData>(dashboardUrl);const [stage,setStage]=useNavigationState('sales.stage','all');const [search,setSearch]=useNavigationState('sales.search','');const [due,setDue]=useNavigationState('sales.due','all');
 const [busy,setBusy]=useState('');const [notice,setNotice]=useState('');
 const registration=useProjectRegistrationFilters(data?.projects??[],'sales.registration');
 const projects=registration.filteredProjects;const now=useNow();const crm=canAccessCRM(data?.actor.role);const outdoor=data?.actor.role==='Outdoor Sales';
 const waiting=projects.filter(needsSalesFollowUp);const overdue=waiting.filter(p=>p.next_follow_up_at&&Date.parse(p.next_follow_up_at)<now);
 const overview=outdoor?[['Total projects',projects.length],['Measurement tasks',projects.filter(p=>projectStage(p)==='measurements').length],['Awaiting site readiness',projects.filter(p=>projectStage(p)==='site').length],['Measurements completed',projects.filter(p=>!['site','measurements','measurement-delayed','closed','client-cancelled'].includes(projectStage(p))).length]]:[['Total projects',projects.length],['Awaiting sales action',waiting.length],['Overdue follow-ups',overdue.length],['Signed / Operations',projects.filter(p=>['handoff','operations'].includes(projectStage(p))).length]];
 const selected=projects.filter(p=>(stage==='all'||projectStage(p)===stage)&&matchesProjectSearch(p,search)&&(due==='all'||(needsSalesFollowUp(p)&&(due==='unscheduled'?!p.next_follow_up_at:!!p.next_follow_up_at&&Date.parse(p.next_follow_up_at)<now))));
 async function remove(project:FieldProject){
  if(busy || !['Admin','Indoor Sales'].includes(data?.actor.role??''))return;
  if(!window.confirm(term('Delete {number} — {name}?\n\nThe project will be removed from active projects. Its data and files will be archived, and only an Admin can restore it.',{number:project.project_number,name:project.project_name})))return;
  setBusy(project.id);setError('');setNotice('');
  try{
   await deleteOnlineProject(project.id);
   setData(current=>current?{...current,projects:current.projects.filter(item=>item.id!==project.id)}:current);
   setNotice('Project deleted. An Admin can restore it from the activity log.');
   await reload();
  }catch(cause){setError(cause instanceof Error?cause.message:'Unable to delete project.');}finally{setBusy('');}
 }
 if(data && canAccessCRM(data.actor.role)) return <LeadershipDashboard data={data} error={error} now={now} notice={notice} busy={busy} sharedQuotations={data.actor.role==='Indoor Sales'?<SharedQuotationProjects key={data.actor.id}/>:undefined} onDelete={['Admin','Indoor Sales'].includes(data.actor.role)?remove:undefined} onProjectSaved={reload} onClientNameSaved={async(project,update)=>{
  setData(current=>current&&current.actor.id===data.actor.id?{...current,projects:current.projects.map(row=>applyClientNameUpdate(row,update))}:current);
  await updateSavedClientName(data.actor.id,project.id,project.client_id,update.client.client_name,update.projects).catch(()=>{/* A later device refresh can recover a successful server save. */});
 }} onClientPhoneSaved={async(_project,update)=>{
  setData(current=>current&&current.actor.id===data.actor.id?{...current,projects:current.projects.map(row=>applyClientPhoneUpdate(row,update))}:current);
 }} onIndoorSalesSaved={async assignment=>{
  setData(current=>current&&current.actor.id===data.actor.id?{...current,projects:current.projects.map(project=>project.id===assignment.id&&!project.pending&&Date.parse(project.updated_at)<=Date.parse(assignment.updated_at)?{...project,...assignment}:project)}:current);
  await updateSavedIndoorSales(data.actor.id,assignment).catch(()=>{/* A later device refresh can recover a successful server save. */});
  notifyWorkspaceChanged();
 }}/>;
 return <Workspace title={term(data?.actor?.role==='Outdoor Sales'?"My sales dashboard":"Dashboard")} description={term(outdoor?"Your assigned sites and initial measurement tasks.":"Your projects, measurement tasks and follow-up reminders.")}><Notice error={error}/><div className="mb-7 flex flex-wrap gap-3"><Link href="/intake" className={button}>{term("New client & project")}</Link>{canAccessCRM(data?.actor.role)&&<Link href="/mini-crm" className="min-h-12 rounded-md border border-slate-300 bg-white px-5 py-3 text-sm font-semibold text-slate-700">{term("Open CRM follow-ups")}</Link>}</div>{loading?<p>{term("Loading project stages…")}</p>:<>
 <DashboardProjectFilters registration={registration} search={search} onSearch={setSearch} filter={stage} onFilter={setStage} onClear={()=>{setStage('all');setDue('all');setSearch('');registration.reset();}} count={selected.length} total={data?.projects.length??0}>{crm&&<label className="text-sm">{term("Follow-up priority")}<select aria-label={term("Follow-up priority")} value={due} onChange={e=>setDue(e.target.value)} className={field}><option value="all">{term("All projects in this stage")}</option><option value="overdue">{term("Overdue follow-ups")}</option><option value="unscheduled">{term("Needs a follow-up date")}</option></select></label>}</DashboardProjectFilters>
 {data&&<SalesTaskPanel data={{...data,projects}} now={now}/>}
 <section aria-label={term("Project overview")} className="mb-7 grid grid-cols-2 gap-3 sm:grid-cols-4">{overview.map(([label,count])=><div key={label} className="rounded-lg border border-slate-200 bg-white p-4"><p className="text-xs font-medium text-slate-500">{term(String(label))}</p><p className={`mt-2 text-3xl font-semibold ${label==='Overdue follow-ups'&&Number(count)>0?'text-amber-700':'text-slate-900'}`}>{formatNumber(Number(count))}</p></div>)}</section>
 <section aria-label={term("Filter by project stage")}><div className="mb-3 flex items-center justify-between gap-3"><h2 className="text-lg font-semibold">{term("Project stages")}</h2><button type="button" onClick={()=>{setStage('all');setDue('all');setSearch('');registration.reset();}} className="min-h-11 px-2 text-sm font-semibold text-blue-600">{term("Show all projects")}</button></div><div className="grid grid-cols-2 gap-3 lg:grid-cols-3">{projectStages.filter(s=>s.id!=='closed'||projects.some(p=>projectStage(p)==='closed')).map(s=>{const count=projects.filter(p=>projectStage(p)===s.id).length;return <button key={s.id} type="button" aria-pressed={stage===s.id} onClick={()=>{setStage(stage===s.id?'all':s.id);setDue('all');}} className={`flex min-h-24 items-center justify-between gap-4 rounded-lg border p-4 text-start transition focus-visible:outline-2 focus-visible:outline-blue-600 ${stage===s.id?'border-blue-600 bg-blue-50 text-blue-900':dashboardTones[dashboardStageTone[s.id]].surface}`}><span><span className="block text-sm font-semibold">{term(s.label)}</span><span className="mt-1 block text-xs text-slate-500">{term(outdoor&&!['site','measurements','measurement-delayed','closed','client-cancelled'].includes(s.id)?'Indoor Sales handles the quotation':s.action)}</span></span><span className="text-2xl font-semibold tabular-nums">{formatNumber(count)}</span></button>;})}</div></section>
 <section className="mt-8"><h2 className="mb-4 text-lg font-semibold">{stage==='all'?term("All projects"):term(projectStages.find(s=>s.id===stage)?.label)} <span className="text-sm font-normal text-slate-500">· {formatNumber(selected.length)}</span></h2>{!selected.length?<p className={card}>{term("No projects match this view.")}</p>:<div className="space-y-3">{selected.map(p=><article key={p.id} className={`${card} border-t-4 ${dashboardTones[dashboardStageTone[projectStage(p)]].edge}`}><div className="flex flex-wrap justify-between gap-3"><div><p className="text-xs font-semibold text-blue-600">{term(p.project_number)}{p.pending?` · ${term('Saved on device')}`:''}</p><h3 className="mt-1 text-lg font-semibold">{p.project_name}</h3></div><span className={`h-fit rounded-md border px-3 py-2 text-xs font-medium ${dashboardTones[dashboardStageTone[projectStage(p)]].surface}`}>{term(stageDetails(p).label)}</span></div><p className="mt-3 text-xs text-slate-500">{term("Created by")} <bdi>{p.registeredBy==='Employee'?term('Employee'):p.registeredBy}</bdi> · <ProjectRegistrationDate project={p}/> · {term('Measurements by')}:  {p.assignedOutdoorSales??term("Not assigned")}</p><MeasurementDelayNotice project={p}/>{crm&&needsSalesFollowUp(p)&&<p className={`mt-3 text-sm ${p.next_follow_up_at&&Date.parse(p.next_follow_up_at)<now?'text-amber-800':'text-slate-600'}`}>{p.next_follow_up_at?term('Follow-up: {date}',{date:formatDateTime(p.next_follow_up_at)}):term("Follow-up date not set")}</p>}<details className="mt-4 rounded-md border border-slate-200 p-3 text-sm"><summary className="cursor-pointer font-medium text-slate-700">{term('Project details')}</summary><dl className="mt-4 grid gap-4 sm:grid-cols-2"><div><dt className="text-xs text-slate-500">{term('Address')}</dt><dd className="mt-1 break-words">{p.address??'—'}</dd></div><div><dt className="text-xs text-slate-500">{term('Phone')}</dt><dd className="mt-1" dir="ltr">{p.phone??'—'}</dd></div>{crm&&<div><dt className="text-xs text-slate-500">{term('Responsible Indoor Sales')}</dt><dd className="mt-1">{p.followUpOwner??term('Not assigned')}</dd></div>}<div><dt className="text-xs text-slate-500">{term('Last updated')}</dt><dd className="mt-1">{formatDateTime(p.updated_at)}</dd></div>{p.readiness_note&&<div className="sm:col-span-2"><dt className="text-xs text-slate-500">{term('Reason not ready for measurement')}</dt><dd dir="auto" className="mt-1 whitespace-pre-wrap break-words">{p.readiness_note}</dd></div>}{crm&&p.project_notes&&<div className="sm:col-span-2"><dt className="text-xs text-slate-500">{term('Latest follow-up note')}</dt><dd className="mt-1 whitespace-pre-wrap break-words">{p.project_notes}</dd></div>}</dl></details><div className="mt-4 flex flex-wrap gap-5 text-sm font-semibold text-blue-600"><Link href={projectLink(p,canAccessCRM(data?.actor.role))} className="min-h-11 py-2">{term("Open project →")}</Link>{canAccessCRM(data?.actor.role)&&<Link href={`/projects/${p.id}/follow-ups`} className="min-h-11 py-2">{term("Follow-up history")}</Link>}</div>{crm&&<ProjectFollowUps projectId={p.id}/>}</article>)}</div>}</section>
 </>}</Workspace>;
}
