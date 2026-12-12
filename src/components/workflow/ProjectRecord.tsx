"use client";
import { ProjectRegistrationDate } from './ProjectRegistrationDate';
import {buildingTypeLabels} from '@/lib/intake/buildingType';
import {projectBranchLabels} from '@/lib/intake/projectBranch';
import { useI18n } from '@/components/i18n/I18nProvider';
import { useEffect,useState } from 'react';
import type { FieldProject } from '@/lib/offline/types';
import { fieldFetch } from '@/lib/offline/client';
import { SavedProjectLocation } from '@/components/projects/SavedProjectLocation';
import { ProjectPdfAttachments } from '@/components/projects/ProjectPdfAttachments';
export function ProjectRecord({projectId,project:loadedProject,inactive=false,loadError=false}:{projectId:string;project?:FieldProject|null;inactive?:boolean;loadError?:boolean}){
 const { term } = useI18n();
 const [fetchedProject,setProject]=useState<FieldProject|null>(null);const [error,setError]=useState(false);
 const project=loadedProject===undefined?fetchedProject:loadedProject;
 useEffect(()=>{if(loadedProject!==undefined)return;const controller=new AbortController();fieldFetch(`/api/workspace?projectId=${encodeURIComponent(projectId)}`,{signal:controller.signal}).then(async response=>{if(!response.ok)throw new Error();const data=await response.json();if(!controller.signal.aborted){setProject(data.projects.find((p:FieldProject)=>p.id===projectId)??null);setError(false);}}).catch(()=>{if(!controller.signal.aborted)setError(true);});return()=>controller.abort();},[projectId,loadedProject]);
 if(loadError||(loadedProject===undefined&&error))return <p className="mb-5 text-sm text-amber-800 print:hidden">{term("Unable to load the project creator and assignment. Refresh to try again.")}</p>;
 if(!project || project.id!==projectId)return null;
 return <><section aria-label={term("Project record")} className="my-5 grid gap-4 rounded-lg border border-slate-200 bg-white p-5 text-sm sm:grid-cols-2 print:hidden"><div><h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">{term("Created by")}</h2><p className="mt-2 font-semibold text-slate-900">{project.registeredBy==='Employee'?term('Employee'):project.registeredBy}</p>{project.branch&&<p className="mt-1 font-medium text-slate-700">{term(projectBranchLabels[project.branch])}{project.governorate&&<> · <bdi>{project.governorate}</bdi></>}</p>}{project.original_creator_role&&<p className="mt-1 text-slate-600">{term(project.original_creator_role)}</p>}<ProjectRegistrationDate project={project} className="mt-1 block text-xs text-slate-500 w-fit max-w-full"/></div><div><h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">{term(inactive||project.measurement_delayed||project.client_cancelled_at?'Last assigned for measurements':'Measurements by')}</h2><p className="mt-2 font-semibold text-slate-900">{project.assignedOutdoorSales??term("Not assigned")}</p>{project.assignedToYou&&!inactive&&!project.measurement_delayed&&!project.client_cancelled_at&&<p className="mt-1 text-blue-700">{term("Assigned to you for measurements")}</p>}</div>{project.building_type&&<div><h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">{term('Building type')}</h2><p className="mt-2 font-semibold text-slate-900">{term(buildingTypeLabels[project.building_type])}</p></div>}{project.legacy_outdoor_sales_id&&<div className="sm:col-span-2"><h2 className="text-xs font-semibold text-red-800">{term('Original Outdoor Sales owner')}</h2><p className="mt-2 break-words font-semibold text-red-900"><bdi>{project.legacyOutdoorSalesOwner??term('Employee')}</bdi></p></div>}<SavedProjectLocation project={project}/></section><ProjectPdfAttachments key={projectId} projectId={projectId}/></>;
}
