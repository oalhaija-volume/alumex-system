import { normalizeProjectGovernorate } from '@/lib/intake/projectBranch';
import { normalizeOutdoorProjectBranch, outdoorSalesBranch } from '@/lib/intake/outdoorRotation';
import {normalizeMeasurementCompletion,retainMeasurementReport} from '@/lib/measurements/completion';
import { parseProjectLocation } from '@/lib/location/coordinates';
import { isOfflineDevice } from './device';
import { canUseOfflineWorkspace, indoorOnlineRequiredMessage, isIndoorOnlineUser } from './policy';
import { normalizeBuildingType } from '@/lib/intake/buildingType';
import { canCancelProject, normalizeClientCancellation, canDelayMeasurements, canResumeMeasurements, normalizeMeasurementDelay } from '@/lib/measurements/measurementDelay';
import { normalizeReadinessNote } from '@/lib/intake/readinessNote';
import { normalizeLegacyOutdoorSalesId } from '@/lib/intake/legacyOutdoorSales';
import { normalizeOldProjectDate } from '@/lib/intake/projectDate';
import { canAccessCRM } from '@/lib/auth/permissions';
import { canAccessProjectBranch, canAccessProjectRow, canOwnProjectFollowUp, effectiveProjectBranch, hasMeasurementRotationException } from '@/lib/auth/projectBranchAccess';
import { isOutdoorAssignmentMember } from '@/lib/auth/outdoorTeams';
import { canAccessFieldProject, visibleFieldState } from './projectAccess';
import { normalizeFollowUp,type FollowUpInput } from '@/lib/workflow/followUps';
import { needsSalesFollowUp } from '@/lib/workflow/stages';
import { canRenameProject, normalizeProjectName } from '@/lib/workflow/projectName';
import { canEditOpeningEntry } from '@/lib/measurements/openingOwnership';
import { normalizeOpeningEdit, sameOpeningMeasurements, normalizeRegistrationOpening, type RegistrationOpening } from '@/lib/measurements/registrationOpening';
import { activeFieldUser,readFieldState,readStoredFieldState,setFieldUser,updateFieldState,type FieldChangeDetail } from './store';
import type { FieldChange,FieldProject,FieldState,SalesWorkspaceData } from './types';
import { refreshQuotationIdentities } from './quotationIdentity';
// Captures are immutable after save. Keep downloaded media when refreshing lightweight metadata.
export function retainSkylightCapture<T extends RegistrationOpening & {projectId:string}>(opening:T,cached:FieldState['openings']):T {
 const previous=cached.find(o=>o.id===opening.id&&o.projectId===opening.projectId);
 return {...opening,...(opening.hasSkylightCapture&&previous?.skylight?{skylight:previous.skylight}:{}),...(opening.hasCurtainWallCapture&&previous?.curtainWall?{curtainWall:previous.curtainWall}:{})};
}
export function isDeviceWorkspace(){return typeof window!=='undefined'&&window.location?.pathname==='/offline';}
export async function updateSavedClientName(actorId:string,projectId:string,clientId:string|undefined,clientName:string,changedProjects:ReadonlyArray<Pick<FieldProject,'id'|'project_name'|'updated_at'>>=[]){
 if(activeFieldUser()!==actorId||!await readStoredFieldState(actorId))return;
 if(activeFieldUser()!==actorId)return;
 await updateFieldState(actorId,state=>{
  if(!state)throw new Error('Offline account unavailable.');
  if(activeFieldUser()!==actorId||state.actor.id!==actorId)throw new Error('Offline account changed.');
  const confirmed=new Map(changedProjects.map(project=>[project.id,project]));
  const related=new Set([projectId,...changedProjects.map(project=>project.id),...state.projects.filter(project=>clientId&&project.client_id===clientId).map(project=>project.id)]);
  const projects=state.projects.map(project=>{
   if(!related.has(project.id))return project;
   const saved=confirmed.get(project.id);
   if(saved&&Date.parse(project.updated_at)>Date.parse(saved.updated_at))return project;
   const pending=state.queue.some(change=>change.projectId===project.id);
   const localTitle=state.queue.some(change=>change.projectId===project.id&&change.action==='rename-project');
   return {...project,client_name:clientName,...(saved?{project_name:localTitle?project.project_name:saved.project_name,updated_at:saved.updated_at,
    ...(pending?{serverUpdatedAt:project.serverUpdatedAt??project.updated_at}:project.serverUpdatedAt?{serverUpdatedAt:saved.updated_at}:{})}: {})};
  });
  const identities=(state.quotations?.entries??[]).filter(entry=>related.has(entry.projectId)).map(entry=>({id:entry.projectId,project_name:confirmed.get(entry.projectId)?.project_name??entry.data.project.project_name,client_name:clientName,updated_at:confirmed.get(entry.projectId)?.updated_at}));
  return {...state,projects,...(state.quotations?{quotations:refreshQuotationIdentities(state.quotations,identities)}:{})};
 });
}
export async function updateSavedIndoorSales(actorId:string,assignment:Pick<FieldProject,'id'|'updated_at'|'follow_up_owner_id'|'followUpOwner'>){
 if(activeFieldUser()!==actorId||!await readStoredFieldState(actorId))return;
 await updateFieldState(actorId,state=>{
  if(!state)throw new Error('Offline account unavailable.');
  return {...state,projects:state.projects.map(project=>{
   if(project.id!==assignment.id||project.pending||state.queue.some(change=>change.projectId===project.id))return project;
   // A response must not rebase queued work or replace a newer server snapshot.
   if(Date.parse(project.serverUpdatedAt??project.updated_at)>Date.parse(assignment.updated_at))return project;
   return {...project,...assignment,serverUpdatedAt:assignment.updated_at};
  })};
 });
}
// Keep unsynced content, but refresh the current assignment before allowing a
// second local edit. A pending rename or opening must not retain a former team.
function withCurrentProjectAccess(local:FieldProject,remote:FieldProject,preserveTitle=false):FieldProject {
 const currentIdentity=!(Date.parse(local.updated_at)>Date.parse(remote.updated_at));
 return {...local,branch:remote.branch,governorate:remote.governorate,
  ...('measurement_branch' in remote?{measurement_branch:remote.measurement_branch}:{}),
  ...('governorate_office' in remote||'governorate_office' in local?{governorate_office:remote.governorate_office}:{}),project_log_only:remote.project_log_only,
  ...(currentIdentity?{...(!preserveTitle?{project_name:remote.project_name}:{}),...('client_name' in remote?{client_name:remote.client_name,client_id:remote.client_id}:{})}:{}),
  ...('assigned_outdoor_sales_id' in remote?{assigned_outdoor_sales_id:remote.assigned_outdoor_sales_id}:{}),
  ...('measurement_assignment_id' in remote||'measurement_assignment_id' in local?{measurement_assignment_id:remote.measurement_assignment_id??null}:{}),
  ...('measurement_exception_employee_id' in remote||'measurement_exception_employee_id' in local?{measurement_exception_employee_id:remote.measurement_exception_employee_id??null}:{}),
  ...('measurement_exception_assignment_id' in remote||'measurement_exception_assignment_id' in local?{measurement_exception_assignment_id:remote.measurement_exception_assignment_id??null}:{}),
  ...('measurement_exception_reason' in remote||'measurement_exception_reason' in local?{measurement_exception_reason:remote.measurement_exception_reason??null}:{}),
  ...('archived_at' in remote||'archived_at' in local?{archived_at:remote.archived_at??null}:{}),
  ...('assignedOutdoorSales' in remote?{assignedOutdoorSales:remote.assignedOutdoorSales}:{}),
  ...('assignedToYou' in remote?{assignedToYou:remote.assignedToYou}:{}),
  ...('assignedToTeam' in remote?{assignedToTeam:remote.assignedToTeam}:{})};
}
let connectionAvailable=true;
export function isFieldOnline(){return typeof navigator!=="undefined" && navigator.onLine && (!isOfflineDevice() || connectionAvailable);}
function connection(available:boolean){if(connectionAvailable!==available){connectionAvailable=available;window.dispatchEvent(new Event('field-connection'));}}
export function setFieldConnectionAvailable(available:boolean){connection(available);}
function notifyOfflinePolicy(role:string){
 if(typeof navigator!=='undefined'&&'serviceWorker' in navigator)navigator.serviceWorker.controller?.postMessage({type:'SET_OFFLINE_POLICY',onlineOnly:!canUseOfflineWorkspace(role)});
}
let initializing:Promise<FieldState>|null=null;
let initializationContext:{generation:number;force:boolean;downloaded:boolean}|null=null;
let syncing:Promise<void>|null=null;
let lastSnapshot:{actorId:string;downloadedAt:number}|null=null;
let accountGeneration=0;
const BACKGROUND_REFRESH_INTERVAL=60000;
// A full workspace includes project history and saved openings. Allow slower
// mobile connections to finish downloading it before falling back to storage.
const WORKSPACE_DOWNLOAD_TIMEOUT=30000;
if(typeof window!=='undefined')window.addEventListener?.('field-change',event=>{
 if((event as CustomEvent<FieldChangeDetail>).detail?.source==='account'){accountGeneration++;lastSnapshot=null;}
});
export async function prepareOffline({background=false,recovery=false}:{background?:boolean;recovery?:boolean}={}):Promise<FieldState>{
 if(isIndoorOnlineUser(activeFieldUser())&&(!recovery||!navigator.onLine))throw new Error(indoorOnlineRequiredMessage);
 if(initializing){
  const pending=initializing,context=initializationContext!;
  context.force ||= !background;
  let state:FieldState;
  try{state=await pending;}catch(error){if(context.generation!==accountGeneration)return prepareOffline({background,recovery});throw error;}
  if(!canUseOfflineWorkspace(state.actor.role)&&(!recovery||!navigator.onLine))throw new Error(indoorOnlineRequiredMessage);
  if(context.generation!==accountGeneration||(!background&&!context.downloaded&&navigator.onLine))return prepareOffline({background,recovery});
  return state;
 }
 const context={generation:accountGeneration,force:!background,downloaded:false};
 initializationContext=context;
 const requestedAccount=activeFieldUser();
 const checkAccount=()=>{if(context.generation!==accountGeneration||activeFieldUser()!==requestedAccount)throw new Error('Sign in with the employee who opened this registration form.');};
 initializing=(async()=>{
  if(!navigator.onLine){const state=await readFieldState();checkAccount();if(state&&!canUseOfflineWorkspace(state.actor.role))throw new Error(indoorOnlineRequiredMessage);if(!state)throw new Error('Sign in online once to prepare this device for offline work.');return state;}
  // Remember local progress before downloading. Registration and the first
  // opening can both finish syncing while this snapshot is still in flight.
  const stored=await readStoredFieldState();
  checkAccount();
  if(stored&&!canUseOfflineWorkspace(stored.actor.role)&&!recovery)throw new Error(indoorOnlineRequiredMessage);
  const age=lastSnapshot?Date.now()-lastSnapshot.downloadedAt:Infinity;
  if(!recovery&&!context.force&&stored&&lastSnapshot?.actorId===stored.actor.id&&activeFieldUser()===stored.actor.id&&age>=0&&age<BACKGROUND_REFRESH_INTERVAL)return visibleFieldState(stored);
  const snapshotBase=stored?{
   actorId:stored.actor.id,
   projectIds:new Set(stored.projects.map(project=>project.id)),
   registrationIds:new Set(stored.queue.filter(change=>change.action==='register').map(change=>change.projectId)),
   openingIds:new Set(stored.openings.map(opening=>opening.id)),
  }:null;
  let response:Response;
  try{response=await fetch(recovery?'/api/offline?recovery=1':'/api/offline',{cache:'no-store',signal:AbortSignal.timeout(WORKSPACE_DOWNLOAD_TIMEOUT)});checkAccount();connection(true);}catch{checkAccount();connection(false);const cached=await readFieldState();checkAccount();if(isIndoorOnlineUser(activeFieldUser())||cached&&!canUseOfflineWorkspace(cached.actor.role))throw new Error(indoorOnlineRequiredMessage);if(cached)return cached;throw new Error('Connect once to prepare this device for offline work.');}
  checkAccount();
  if(!response.ok){if([401,403].includes(response.status))setFieldUser(null);else if(response.status>=500){connection(false);const cached=await readFieldState();checkAccount();if(isIndoorOnlineUser(activeFieldUser())||cached&&!canUseOfflineWorkspace(cached.actor.role))throw new Error(indoorOnlineRequiredMessage);if(cached)return cached;}throw new Error('Sign in with an active sales account to use offline work.');}
  const remote=await response.json() as FieldState;
  checkAccount();
  notifyOfflinePolicy(remote.actor.role);
  if(!canUseOfflineWorkspace(remote.actor.role)&&(!recovery||!navigator.onLine))throw new Error(indoorOnlineRequiredMessage);
  const state=await updateFieldState(remote.actor.id,old=>{
   checkAccount();
   const remoteProjects=new Map(remote.projects.map(project=>[project.id,project]));
   const freshProjects=new Set<string>();
   if(snapshotBase?.actorId===remote.actor.id){
    const remoteOpenings=new Set(remote.openings.map(opening=>opening.id));
    const newOpeningProjects=new Set(old?.openings.filter(opening=>opening.createdBy===remote.actor.id&&!snapshotBase.openingIds.has(opening.id)&&!remoteOpenings.has(opening.id)).map(opening=>opening.projectId));
    for(const project of old?.projects??[]){
     if(project.created_by===remote.actor.id&&!old?.unavailableProjectIds?.includes(project.id)
      &&(!snapshotBase.projectIds.has(project.id)||snapshotBase.registrationIds.has(project.id)||newOpeningProjects.has(project.id)))freshProjects.add(project.id);
    }
   }
   // Keep progress made during this request even after its queue was drained.
   // The next fresh snapshot can still apply normal removal/access checks.
   const pending=new Set([...(old?.queue.map(c=>c.projectId)??[]),...freshProjects]);
   const registrations=new Set([...(old?.queue.filter(change=>change.action==='register').map(change=>change.projectId)??[]),...freshProjects]);
   const unavailableProjectIds=['Indoor Sales','Outdoor Sales'].includes(remote.actor.role)?[...pending].filter(id=>!remoteProjects.has(id)&&(!registrations.has(id)||old?.unavailableProjectIds?.includes(id))):[];
   return {...remote,quotations:refreshQuotationIdentities(old?.quotations,remote.projects),unavailableProjectIds,archivedProjects:old?.archivedProjects??[],measurementReports:[...(remote.measurementReports??[]).filter(r=>!pending.has(r.project_id)).map(r=>retainMeasurementReport(r,old?.measurementReports??[])),...(old?.measurementReports??[]).filter(r=>pending.has(r.project_id))],followUpHistories:canAccessCRM(remote.actor.role)?Object.fromEntries(Object.entries(old?.followUpHistories??{}).filter(([id])=>remoteProjects.has(id)||pending.has(id))):{},queue:old?.queue??[],projects:[...remote.projects.filter(p=>!pending.has(p.id)),...(old?.projects.filter(p=>pending.has(p.id)).map(p=>remoteProjects.has(p.id)?withCurrentProjectAccess(p,remoteProjects.get(p.id)!,old?.queue.some(change=>change.projectId===p.id&&change.action==='rename-project')):p)??[])],openings:[...remote.openings.filter(o=>!pending.has(o.projectId)).map(o=>retainSkylightCapture(o,old?.openings??[])),...(old?.openings.filter(o=>pending.has(o.projectId))??[])],syncedAt:new Date().toISOString()};
  },'snapshot');
  checkAccount();setFieldUser(remote.actor.id);context.generation=accountGeneration;context.downloaded=true;lastSnapshot={actorId:remote.actor.id,downloadedAt:Date.now()};return state;
 })();
 const pending=initializing;
 try{return await pending;}finally{if(initializing===pending){initializing=null;initializationContext=null;}}
}
async function stateForWrite(expectedActorId?:string){
 if(isIndoorOnlineUser(activeFieldUser()))throw new Error(indoorOnlineRequiredMessage);
 let state=await readFieldState();
 if(!state || (expectedActorId && state.actor.id!==expectedActorId))state=await prepareOffline();
 if(expectedActorId && state.actor.id!==expectedActorId)throw new Error('Sign in with the employee who opened this registration form.');
 if(!canUseOfflineWorkspace(state.actor.role))throw new Error(indoorOnlineRequiredMessage);
 return state;
}
export async function syncFieldChanges(){
 if(!navigator.onLine)return;
 if(syncing)return syncing;
 const run=async()=>{
  if(!navigator.onLine)return;
  const id=activeFieldUser();if(!id)return;
  if(!(await readStoredFieldState(id))?.queue.length)return;
  // Verify the currently signed-in account before sending any retained work.
  const session=await fetch('/api/offline?session=1',{cache:'no-store',signal:AbortSignal.timeout(8000)}).catch(()=>null);
  if(activeFieldUser()!==id)return;
  if(!session){connection(false);return;}
  connection(true);
  if(!session.ok){if([401,403].includes(session.status))setFieldUser(null);return;}
  const identity=await session.json();if(activeFieldUser()!==id)return;if(identity.actor.id!==id){setFieldUser(null);return;}
  notifyOfflinePolicy(identity.actor.role);
  await updateFieldState(id,s=>{if(!s)throw new Error('Offline account unavailable.');return {...s,actor:identity.actor};});
  const failed=new Set<string>();
  const attempted=new Set<string>();
  while(navigator.onLine){
   if(activeFieldUser()!==id)return;
   const current=await readStoredFieldState(id);
   if(activeFieldUser()!==id)return;
   // New openings can arrive while registration is being acknowledged. Drain
   // the current queue in order without retrying conflicts during this run.
   const change=current?.queue.find(change=>!attempted.has(change.id)&&!failed.has(change.projectId));
   if(!change)return;
   attempted.add(change.id);
   if(['follow-up','ready','assign-measurements','request-openings'].includes(change.action)&&!canAccessCRM(identity.actor.role)){await updateFieldState(id,s=>({...s!,queue:s!.queue.map(c=>c.id===change.id?{...c,error:'CRM access is limited to Indoor Sales and company leadership.'}:c)}));failed.add(change.projectId);continue;}
   const project=current?.projects.find(p=>p.id===change.projectId);
   if(change.action==='rename-project'&&(!project||!canRenameProject(project,identity.actor))){
    await updateFieldState(id,s=>({...s!,queue:s!.queue.map(c=>c.id===change.id?{...c,error:'Only Indoor Sales and Sales Managers can change project names.'}:c)}));
    failed.add(change.projectId);continue;
   }
   if(!current||!canAccessProjectRow(current.actor,project)){
    // Rotation hides the opposite area, including retained work. A lost
    // response may still leave an already committed operation in the queue.
    // Ask only for its exact receipt; never send it through the write path or
    // merge an opposite-area project snapshot back into the visible workspace.
    const branch=project&&effectiveProjectBranch(project);
    if(current?.actor.role==='Outdoor Sales'&&(branch==='Karkh'||branch==='Rasafa')){
     let acknowledgement:Response;
     try{acknowledgement=await fetch('/api/offline',{method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(20000),body:JSON.stringify({...change,acknowledgeOnly:true})});}
     catch{connection(false);return;}
     if(activeFieldUser()!==id)return;
     if([401,403].includes(acknowledgement.status)){setFieldUser(null);return;}
     const receipt=await acknowledgement.json().catch(()=>null);
     if(acknowledgement.ok&&receipt?.acknowledged===true&&receipt.operationId===change.id&&receipt.projectId===change.projectId){
      await updateFieldState(id,s=>({...s!,queue:s!.queue.filter(c=>c.id!==change.id)}));
      continue;
     }
    }
    failed.add(change.projectId);continue;
   }
   let response:Response;
   try{response=await fetch('/api/offline',{method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(20000),body:JSON.stringify({...change,expectedUpdatedAt:project?.serverUpdatedAt??project?.updated_at})});}catch{connection(false);return;}
   const result=await response.json().catch(()=>null);
   if(!response.ok){
    if(response.status===404&&change.measurementExceptionAssignmentId){
     // Completing the exception removes its access immediately. If only the
     // response was lost, acknowledge that exact committed operation without
     // restoring the old grant or returning its historical project snapshot.
     let acknowledgement:Response;
     try{acknowledgement=await fetch('/api/offline',{method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(20000),body:JSON.stringify({...change,acknowledgeOnly:true})});}
     catch{connection(false);return;}
     if(activeFieldUser()!==id)return;
     if([401,403].includes(acknowledgement.status)){setFieldUser(null);return;}
     const receipt=await acknowledgement.json().catch(()=>null);
     if(acknowledgement.ok&&receipt?.acknowledged===true&&receipt.operationId===change.id&&receipt.projectId===change.projectId){
      await updateFieldState(id,s=>{
       const queue=s!.queue.filter(c=>c.id!==change.id);
       return {...s!,queue,projects:s!.projects.map(p=>p.id===change.projectId&&p.measurement_exception_assignment_id===change.measurementExceptionAssignmentId
        ?{...p,pending:queue.some(c=>c.projectId===p.id),...(change.action==='finish'?{measurement_exception_employee_id:null,measurement_exception_assignment_id:null,measurement_exception_reason:null}:{})}:p)};
      });
      continue;
     }
    }
    if(response.status===410&&result?.code==='project_deleted'){
     // Preserve the complete local record, including notes and captured media.
     // Only server-confirmed deletions leave the retry queue; other conflicts stay.
     await updateFieldState(id,s=>{
      if(!s)throw new Error('Offline account unavailable.');
      const previous=s.archivedProjects?.find(p=>p.projectId===change.projectId);
      const changes=s.queue.filter(c=>c.projectId===change.projectId);
      const archived={projectId:change.projectId,project:s.projects.find(p=>p.id===change.projectId)??previous?.project,
       changes:[...(previous?.changes??[]),...changes.filter(c=>!previous?.changes.some(old=>old.id===c.id))],
       openings:[...new Map([...(previous?.openings??[]),...s.openings.filter(o=>o.projectId===change.projectId)].map(o=>[o.id,o])).values()],
       measurementReports:[...new Map([...(previous?.measurementReports??[]),...(s.measurementReports??[]).filter(r=>r.project_id===change.projectId)].map(r=>[r.id,r])).values()],
       followUpHistory:s.followUpHistories?.[change.projectId]??previous?.followUpHistory,archivedAt:new Date().toISOString()};
      return {...s,archivedProjects:[...(s.archivedProjects??[]).filter(p=>p.projectId!==change.projectId),archived],
       queue:s.queue.filter(c=>c.projectId!==change.projectId),projects:s.projects.filter(p=>p.id!==change.projectId),
       openings:s.openings.filter(o=>o.projectId!==change.projectId),measurementReports:(s.measurementReports??[]).filter(r=>r.project_id!==change.projectId)};
     });
     failed.add(change.projectId);continue;
    }
    if([401,403].includes(response.status)){if(activeFieldUser()===id)setFieldUser(null);return;}
    await updateFieldState(id,s=>({...s!,...(response.status===404?{unavailableProjectIds:[...new Set([...(s!.unavailableProjectIds??[]),change.projectId])]}:{}),queue:s!.queue.map(c=>c.id===change.id?{...c,error:result?.error??'Unable to sync. Your work is still saved on this device.'}:c)}));
    failed.add(change.projectId);continue;
   }
   await updateFieldState(id,s=>{
    const queue=s!.queue.filter(c=>c.id!==change.id);const stillPending=queue.some(c=>c.projectId===change.projectId);
    return {...s!,queue,projects:s!.projects.map(p=>p.id===change.projectId?{...p,...(!stillPending?result.project:{}),...('branch' in result.project?{branch:result.project.branch}:{}),...('governorate' in result.project?{governorate:result.project.governorate}:{}),...('governorate_office' in result.project?{governorate_office:result.project.governorate_office}:{}),measurement_attempts:(p.measurement_attempts??[]).map(entry=>entry.id===change.id?{...entry,pending:false}:entry),project_number:result.project.project_number,serverUpdatedAt:result.project.updated_at,pending:stillPending}:p),syncedAt:new Date().toISOString()};
   });
  }
 };
 // A suspended tab can own this lock indefinitely. Leave its queue intact
 // and let a later refresh retry instead of waiting with a disabled control.
 syncing=Promise.resolve('locks' in navigator?navigator.locks.request('alumex-field-sync',{ifAvailable:true},lock=>lock?run():undefined):run()).then(()=>undefined).finally(()=>{syncing=null;});return syncing;
}
export async function saveFieldChange(action:FieldChange['action'],projectId:string,payload:Record<string,unknown>,expectedActorId?:string){
 if(Object.hasOwn(payload,'measurementExceptionReason'))throw new Error('Rotation exceptions must be assigned online by an Admin.');
 const state=await stateForWrite(expectedActorId);if(['follow-up','ready','assign-measurements','request-openings'].includes(action)&&!canAccessCRM(state.actor.role))throw new Error('CRM access is limited to Indoor Sales and company leadership.');if(action==='follow-up')payload=normalizeFollowUp(payload);if(action==='finish')payload=normalizeMeasurementCompletion(payload);const change:FieldChange={id:crypto.randomUUID(),userId:state.actor.id,projectId,action,payload,recordedAt:new Date().toISOString()};
 await updateFieldState(state.actor.id,s=>{
  if(!s)throw new Error('Offline account unavailable.');
  if(!canUseOfflineWorkspace(s.actor.role))throw new Error(indoorOnlineRequiredMessage);
  const measurementReports=[...(s.measurementReports??[])];let projects=[...s.projects];const openings=[...s.openings];let p=projects.find(p=>p.id===projectId);
  if(action==='register'){
   const client=payload.client as Record<string,unknown>,project=payload.project as Record<string,unknown>;
   if(normalizeOldProjectDate(project,s.actor.role))throw new Error('Register old projects through the online system.');
   const branch=normalizeOutdoorProjectBranch(s.actor,project.branch??outdoorSalesBranch(s.actor)??s.actor.branch);
   const governorate=normalizeProjectGovernorate(branch,project.governorate,s.actor);
   const buildingType=normalizeBuildingType(project.buildingType,s.actor.role==='Outdoor Sales');
   const readinessNote=normalizeReadinessNote(s.actor.role,project.structureReadiness,project.readinessNote);
   const legacyOutdoorSalesId=normalizeLegacyOutdoorSalesId(project.legacyOutdoorSalesId,s.actor.role);
   const legacyOwner=legacyOutdoorSalesId?s.outdoorSales?.find(employee=>employee.id===legacyOutdoorSalesId):null;
   if(legacyOutdoorSalesId&&(!legacyOwner||!canAccessProjectBranch({role:'Outdoor Sales',branch:legacyOwner.branch},branch)))throw new Error('Choose an employee from the project branch.');
   // Omit the optional attribution when disabled and keep only its normalized ID
   // when enabled. The durable registration payload survives every sync retry.
   if(Object.hasOwn(project,'legacyOutdoorSalesId')){
    const normalizedProject={...project};delete normalizedProject.legacyOutdoorSalesId;
    change.payload={...payload,project:{...normalizedProject,...(legacyOutdoorSalesId?{legacyOutdoorSalesId}:{})}};
   }
   const assigned=typeof project.assignedOutdoorSalesId==='string'?project.assignedOutdoorSalesId:'';
   const selfAssigned=(s.actor.role === 'Indoor Sales' || s.actor.role === 'Sales Manager')&&assigned===s.actor.id;
   if((s.actor.role === 'Indoor Sales' || s.actor.role === 'Sales Manager')&&!assigned)throw new Error('Choose yourself or an Outdoor Sales employee to collect the initial measurements.');
   if(assigned&&!selfAssigned&&!s.outdoorSales?.some(e=>e.id===assigned&&canAccessProjectBranch({role:'Outdoor Sales',branch:e.branch},branch)))throw new Error('Choose an employee from the project branch.');
   const location=parseProjectLocation(project.locationLatitude,project.locationLongitude);
   p={location_latitude:location.latitude,location_longitude:location.longitude,building_type:buildingType,branch,governorate,...(branch==='Governorates'&&governorate==='النجف'?{governorate_office:'Karkh' as const}:{}),...(legacyOutdoorSalesId?{legacy_outdoor_sales_id:legacyOutdoorSalesId,owner_id:legacyOutdoorSalesId,sales_engineer_id:legacyOutdoorSalesId,legacyOutdoorSalesOwner:legacyOwner?.name??null}:{}),assigned_outdoor_sales_id:assigned||null,assignedOutdoorSales:selfAssigned?s.actor.name:s.outdoorSales?.find(e=>e.id===assigned)?.name??null,assignedToYou:assigned===s.actor.id,original_creator_role:s.actor.role,id:projectId,project_name:String(client.clientName),project_number:'Pending sync',address:String(project.address??''),phone:String(client.mobile),structure_readiness:String(project.structureReadiness),sales_status:'new_lead',next_follow_up_at:null,follow_up_type:null,follow_up_detail:null,follow_up_owner_id:(s.actor.role === 'Indoor Sales' || s.actor.role === 'Sales Manager')?s.actor.id:null,followUpOwner:(s.actor.role === 'Indoor Sales' || s.actor.role === 'Sales Manager')?s.actor.name:null,project_notes:null,readiness_note:readinessNote,created_at:change.recordedAt,created_by:s.actor.id,registeredBy:s.actor.name,updated_at:change.recordedAt,pending:true};projects.push(p);
  }else{
   if(p?.project_log_only)throw new Error('This project is available in your log for reference only.');
   if(!canAccessFieldProject(s,p))throw new Error('Project is not available to this employee.');
   if(!p)throw new Error('Open this project online once before working on it offline.');
   if(['opening','edit-opening','finish'].includes(action)&&p.measurement_exception_employee_id===s.actor.id
    &&hasMeasurementRotationException(p,s.actor))change.measurementExceptionAssignmentId=p.measurement_assignment_id??undefined;
   if(action==='reopen'&&p.measurement_exception_employee_id===s.actor.id
    &&p.measurement_exception_assignment_id&&p.measurement_exception_assignment_id===p.measurement_assignment_id)throw new Error('Ask Indoor Sales to assign a new measurement task after this rotation exception is completed.');
   if(action==='rename-project'){
    if(!canRenameProject(p,s.actor))throw new Error('Only Indoor Sales and Sales Managers can change project names.');
    if(payload.expectedUpdatedAt!==undefined&&payload.expectedUpdatedAt!==p.updated_at)throw new Error('This project changed on another device. Reload the project before changing its name.');
    const renamed=normalizeProjectName(payload);change.payload=renamed;
    p={...p,project_name:renamed.projectName};
   }
   if(p.additional_openings_state && ['opening','edit-opening','finish','reopen'].includes(action)){
    if(p.additional_openings_state!=='requested')throw new Error('Ask Indoor Sales to assign another additional-openings task.');
    if(s.actor.role==='Outdoor Sales'&&!isOutdoorAssignmentMember(p,s.actor))throw new Error('Only the assigned employee can complete this task.');
    if(action==='edit-opening'&&p.additional_openings_original_ids?.includes(String((payload.opening as Record<string,unknown>)?.id)))throw new Error('Existing measurements are preserved. Add the new openings separately.');
    if(action==='finish'&&!openings.some(o=>o.projectId===projectId&&!p!.additional_openings_original_ids?.includes(o.id)))throw new Error('Add at least one new opening before submitting this task.');
   }
   if(action==='request-openings'){
    if(!['ready_for_quotation','quotation_in_progress','quotation_approved','contract_generated'].includes(p.sales_status)||p.structure_readiness!=='ready')throw new Error('Additional openings can only be requested after measurements and before signing.');
    const employee=s.outdoorSales?.find(e=>e.id===payload.assignedOutdoorSalesId);
    if(!employee||!canAccessProjectBranch({role:'Outdoor Sales',branch:employee.branch},effectiveProjectBranch(p)))throw new Error('Choose an employee from the project branch.');
    p={...p,additional_openings_state:'requested',additional_openings_original_ids:openings.filter(o=>o.projectId===projectId).map(o=>o.id),sales_status:'new_lead',measurement_delayed:false,assigned_outdoor_sales_id:employee.id,assignedOutdoorSales:employee.name,assignedToYou:employee.id===s.actor.id,measurement_assignment_id:change.id};
   }
   if(['opening','edit-opening','finish','reopen'].includes(action)&&p.measurement_delayed)throw new Error('Resume measurements before recording or completing them.');
   if(['opening','edit-opening','finish','reopen'].includes(action)&&!['new_lead','ready_for_quotation'].includes(p.sales_status))throw new Error('Measurements are locked after quotation creation.');
   if(action==='cancel-project'){
    if(!canCancelProject(p,s.actor))throw new Error('This project cannot be cancelled by this employee at its current stage.');
    const cancellation=normalizeClientCancellation(payload);change.payload=cancellation;
    p={...p,sales_status:'cancelled',measurement_delayed:false,client_cancellation_note:cancellation.note,client_cancelled_at:change.recordedAt,client_cancelled_by:s.actor.id,clientCancelledBy:s.actor.name,next_follow_up_at:null};
   }
   if(action==='delay-measurements'||action==='resume-measurements'){
    if(!(action==='delay-measurements'?canDelayMeasurements(p,s.actor):canResumeMeasurements(p,s.actor)))throw new Error('Only the assigned Outdoor Sales employee can report a client delay.');
    if(p.structure_readiness!=='ready'||p.sales_status!=='new_lead')throw new Error('Client delays can only be recorded before measurements are completed.');
    if(action==='delay-measurements'){
     if(p.measurement_delayed)throw new Error('This project is already delayed by the client.');
     const delay=normalizeMeasurementDelay(payload);change.payload=delay;
     p={...p,next_follow_up_at:null,follow_up_type:null,follow_up_detail:null,measurement_delayed:true,measurement_delay_reason:delay.reason??'client_delay',measurement_delay_note:delay.note,measurement_delayed_at:change.recordedAt,measurement_delayed_by:s.actor.id,measurementDelayedBy:s.actor.name};
    }else{
     if(!p.measurement_delayed)throw new Error('This project is not delayed by the client.');
     p={...p,measurement_delayed:false};
    }
   }
   if(action==='opening'){
    if(p.structure_readiness!=='ready'||p.sales_status!=='new_lead')throw new Error('Reopen measurements before adding an opening.');
    const opening=normalizeRegistrationOpening(payload);if(!opening)throw new Error('Complete the opening details.');
    if(opening.workArea&&p.building_type!=='commercial_building')throw new Error('Facade and Internal works are only available for commercial buildings.');
    if(openings.some(o=>o.id===opening.id))return s;
    change.payload={...opening};delete change.payload.createdBy;
    openings.push({...opening,projectId,createdBy:s.actor.id});
   }
   if(action==='edit-opening'){
    if(p.structure_readiness!=='ready'||p.sales_status!=='new_lead')throw new Error('Reopen measurements before editing an opening.');
    if(!canAccessCRM(s.actor.role)&&!canAccessFieldProject(s,p))throw new Error('Project is not available to this employee');
    const edit=normalizeOpeningEdit(payload);if(!edit)throw new Error('Complete the opening details.');
    if(edit.opening.workArea&&p.building_type!=='commercial_building')throw new Error('Facade and Internal works are only available for commercial buildings.');
    const index=openings.findIndex(o=>o.id===edit.opening.id&&o.projectId===projectId);
    if(index<0)throw new Error('Opening not found in this project.');
    const existing=openings[index];
    if(!canEditOpeningEntry(existing,s.actor))throw new Error('You can edit only openings you recorded.');
    if(!sameOpeningMeasurements(existing,edit.previous))throw new Error('This opening changed on another device. Reload measurements before editing it again.');
    if((existing.hasCurtainWallCapture||existing.curtainWall)&&edit.opening.structuralType!=='Curtain Wall')throw new Error('A saved Curtain Wall photo and note must remain attached to a Curtain Wall.');
    if((existing.hasSkylightCapture||existing.skylight)&&edit.opening.structuralType!=='Skylight')throw new Error('A saved skylight shape must remain attached to a skylight.');
    openings[index]={...existing,...edit.opening,workArea:edit.opening.workArea,facadeNumber:edit.opening.facadeNumber};change.payload=edit;
   }
   if(action==='finish'){if(!openings.some(o=>o.projectId===projectId))throw new Error('Save at least one opening first.');if(payload.note||payload.photo)measurementReports.push({id:change.id,project_id:projectId,note:String(payload.note),photo:String(payload.photo)||null,has_photo:!!payload.photo,recorded_by:s.actor.id,recorded_by_name:s.actor.name,recorded_at:change.recordedAt});p={...p,sales_status:'ready_for_quotation',...(p.additional_openings_state==='requested'?{additional_openings_state:'submitted' as const}:{})};}
   if(action==='reopen')p={...p,sales_status:'new_lead'};
   if(action==='ready'||action==='assign-measurements'){
    if(p.sales_status!=='new_lead'||(action==='assign-measurements'&&p.structure_readiness!=='ready'))throw new Error('Measurement assignment is only available before measurements are completed.');
    const id=payload.assignedOutdoorSalesId??p.assigned_outdoor_sales_id;const employee=s.outdoorSales?.find(e=>e.id===id)??((p.original_creator_role === 'Indoor Sales' || p.original_creator_role === 'Sales Manager')&&id===p.created_by?s.indoorSales?.find(e=>e.id===id):undefined);
    if(!employee||!canAccessProjectBranch({role:'Outdoor Sales',branch:employee.branch},effectiveProjectBranch(p)))throw new Error('Choose an employee from the project branch.');
    if(action==='assign-measurements'&&Object.hasOwn(payload,'measurementBranch')){
     const area=payload.measurementBranch;
     if((area!=='Karkh'&&area!=='Rasafa')||(p.branch!=='Karkh'&&p.branch!=='Rasafa'))throw new Error('Choose Karkh or Rasafa as the measurement area.');
     const outdoor=s.outdoorSales?.find(person=>person.id===employee.id);
     if(outdoor){
      if(!Object.hasOwn(outdoor,'outdoorRotationStartBranch'))throw new Error('Connect and refresh projects to confirm the measurement team.');
      if(outdoorSalesBranch({role:'Outdoor Sales',branch:outdoor.branch,outdoorRotationStartBranch:outdoor.outdoorRotationStartBranch})!==area)throw new Error('Choose an Outdoor Sales employee covering the measurement area.');
     }
     p={...p,measurement_branch:area};
    }
    change.payload={...payload,assignedOutdoorSalesId:employee.id};
    p={...p,...('measurement_exception_employee_id' in p||'measurement_exception_assignment_id' in p||'measurement_exception_reason' in p
     ?{measurement_exception_employee_id:null,measurement_exception_assignment_id:null,measurement_exception_reason:null}:{}),
     measurement_delayed:false,assigned_outdoor_sales_id:employee.id,assignedOutdoorSales:employee.name,assignedToYou:employee.id===s.actor.id,measurement_assignment_id:change.id};
   }
   if(action==='ready'){if(p.structure_readiness!=='not_ready'||p.sales_status!=='new_lead')throw new Error('This project has already moved beyond site readiness.');p={...p,structure_readiness:'ready',sales_status:'new_lead',next_follow_up_at:null,follow_up_owner_id:p.follow_up_owner_id??((s.actor.role === 'Indoor Sales' || s.actor.role === 'Sales Manager')?s.actor.id:null),followUpOwner:p.followUpOwner??((s.actor.role === 'Indoor Sales' || s.actor.role === 'Sales Manager')?s.actor.name:null)};}
   if(action==='follow-up'&&!needsSalesFollowUp(p))throw new Error('Sales follow-up is complete for this project.');
   if(action==='follow-up'){
    const owner=s.indoorSales?.find(e=>e.id===payload.followUpOwnerId);
    if(!owner)throw new Error('Choose an Indoor Sales employee from the list. Connect online to refresh employees.');
    if(!canOwnProjectFollowUp(owner,effectiveProjectBranch(p)))throw new Error('Choose an employee from the project branch.');
    p={...p,next_follow_up_at:String(payload.nextFollowUp),project_notes:String(payload.note??''),follow_up_type:String(payload.followUpType),follow_up_detail:String(payload.followUpDetail),follow_up_owner_id:owner.id,followUpOwner:owner.name};
   }
   if(['delay-measurements','assign-measurements','ready','request-openings','resume-measurements','finish'].includes(action)){
    const entry={id:change.id,projectId,action:action as import('./types').MeasurementVisitEntry['action'],reason:action==='delay-measurements'?p.measurement_delay_reason:null,note:String(change.payload.note??''),recordedAt:change.recordedAt,recordedBy:s.actor.name,recordedById:s.actor.id,assignedOutdoorSales:['assign-measurements','ready','request-openings'].includes(action)?p.assignedOutdoorSales:null,pending:true};
    p={...p,measurement_attempts:[...(p.measurement_attempts??[]),entry]};
   }
   projects=projects.map(row=>row.id===projectId?{...p!,pending:true}:row);
  }
  return {...s,measurementReports,projects,openings,queue:[...s.queue,change]};
 });
 // Local durability is the save boundary. Network synchronization may finish later.
 void syncFieldChanges().catch(()=>{});
 return {projectId,pending:true};
}
export async function fieldFetch(url:string,init?:RequestInit):Promise<Response>{
 // Unsupported clients use the live application. Laptops and installed apps
 // use the same durable queue as the device workspace.
 if(!isOfflineDevice())return fetch(url,init);
 const indoor=isIndoorOnlineUser(activeFieldUser());
 const actor=await readFieldState().catch(error=>{if(indoor)return null;throw error;});
 // Historical imports must use the versioned server RPC. A queued registration
 // sent to an older server could otherwise lose its original project date.
 if(url==='/api/sales-intake'&&init?.method==='POST'){
  let project:Record<string,unknown>|null=null;
  let expectedActorId:string|undefined;
  try{const body=JSON.parse(String(init.body??'{}'));if(typeof body?.registrationActorId==='string')expectedActorId=body.registrationActorId;if(body?.project&&typeof body.project==='object'&&!Array.isArray(body.project))project=body.project;}catch{/* The existing transport validates malformed bodies below. */}
  if(project&&(Object.hasOwn(project,'isOldProject')||Object.hasOwn(project,'projectDate'))){
   if(expectedActorId&&((actor&&actor.actor.id!==expectedActorId)||(activeFieldUser()&&activeFieldUser()!==expectedActorId)))return Response.json({error:'Sign in with the employee who opened this registration form.'},{status:409});
   if(!navigator.onLine)return Response.json({error:'Connect to the internet before registering an old project.'},{status:503});
   try{const response=await fetch(url,{...init,cache:'no-store'});connection(true);return response;}
   catch(error){if(init.signal?.aborted)throw error;connection(false);return Response.json({error:'Connect to the internet before registering an old project.'},{status:503});}
  }
 }
 if(indoor||actor&&!canUseOfflineWorkspace(actor.actor.role)){
  // Indoor Sales always reads and writes the server. Legacy queued work is
  // handled only by the recovery flow and must never mask current server data.
  if(!navigator.onLine)return Response.json({error:indoorOnlineRequiredMessage},{status:503});
  if(init?.method&&init.method!=='GET'&&init.method!=='HEAD'){
   let body:Record<string,unknown>={};try{const parsed=JSON.parse(String(init.body??'{}'));if(parsed&&typeof parsed==='object'&&!Array.isArray(parsed))body=parsed;}catch{/* Let the server validate malformed requests. */}
   const projectId=typeof body.projectId==='string'?body.projectId:url.startsWith('/api/initial-measurements/')?url.split('/').pop():null;
   if(projectId&&actor?.queue.some(change=>change.projectId===projectId))return Response.json({error:'Review and sync the saved changes for this project before editing it online.'},{status:409});
  }
  try{const response=await fetch(url,{...init,cache:'no-store'});connection(true);return response;}
  catch(error){if(init?.signal?.aborted)throw error;connection(false);return Response.json({error:indoorOnlineRequiredMessage},{status:503});}
 }
 const method=init?.method??'GET';
 if(method==='PATCH'&&url==='/api/workspace'&&Object.hasOwn(JSON.parse(String(init?.body??'{}')),'measurementExceptionReason')){
  if(!isFieldOnline())return Response.json({error:'Connect to the internet before assigning a rotation exception.'},{status:409});
  const response=await fetch(url,init);
  if(response.ok)await prepareOffline();
  return response;
 }
 if(method==='PATCH' && url==='/api/workspace' && JSON.parse(String(init?.body??'{}')).action==='reactivate-project'){
  if(!isFieldOnline())return Response.json({error:'Connect to the internet before reactivating a project.'},{status:409});
  const body=JSON.parse(String(init?.body??'{}'));
  const state=await readFieldState();
  if(state?.queue.some(change=>change.projectId===body.projectId))return Response.json({error:'Sync this project’s saved changes before reactivating it.'},{status:409});
  const response=await fetch(url,init);
  if(response.ok)await prepareOffline();
  return response;
 }
 if(method==='GET'){
  const recordId=/^\/api\/workspace\?projectId=([0-9a-f-]{36})$/i.exec(url)?.[1];
  const workspace=url==='/api/workspace'||url==='/api/workspace?view=dashboard'||!!recordId;
  let s=await readFieldState();const id=recordId??url.split('/').pop();
  const pending=s?.queue.some(c=>workspace&&!recordId||c.projectId===id);
  // This explicit device workspace already owns an account-scoped snapshot.
  // OfflineStatus refreshes it in the background; reads need no second API call.
  const savedProject=s?.projects.find(p=>p.id===id);
  if(savedProject?.project_log_only&&url.startsWith('/api/initial-measurements/'))return Response.json({error:'This project is available in your log for reference only.'},{status:403});
  const useSaved=isDeviceWorkspace()&&s&&(workspace||savedProject);
  let attemptedNetwork=false;
  if(!useSaved && !pending && isFieldOnline()){
   attemptedNetwork=true;
   const controller=new AbortController();
   const abort=()=>controller.abort();
   const timeout=setTimeout(abort,8000);
   init?.signal?.addEventListener('abort',abort,{once:true});
   if(init?.signal?.aborted)abort();
   try{
   const response=await fetch(url,{...init,signal:controller.signal});connection(true);
   if(response.ok){
    const data=await response.clone().json();
    if(s && workspace && data.actor?.id===s.actor.id && activeFieldUser()===s.actor.id){
     const workspace=data as SalesWorkspaceData;
     const remoteProjects=new Map(workspace.projects.map(project=>[project.id,project]));
     await updateFieldState(s.actor.id,old=>{
      if(!old)throw new Error('Offline account unavailable.');
      const registrations=new Set(old.queue.filter(change=>change.action==='register').map(change=>change.projectId));
      const missing=old.projects.filter(project=>(!recordId||project.id===recordId)&&!remoteProjects.has(project.id)&&(!registrations.has(project.id)||old.unavailableProjectIds?.includes(project.id))).map(project=>project.id);
      const unavailableProjectIds=recordId?[...new Set([...(old.unavailableProjectIds??[]).filter(id=>id!==recordId),...missing])]:missing;
      return {...old,actor:workspace.actor,outdoorSales:workspace.outdoorSales??old.outdoorSales,indoorSales:workspace.indoorSales,unavailableProjectIds,projects:old.projects.map(project=>remoteProjects.has(project.id)?withCurrentProjectAccess(project,remoteProjects.get(project.id)!):project)};
     },'snapshot');
    }
    if(s && !workspace && data.project && data.openings && activeFieldUser()===s.actor.id)await updateFieldState(s.actor.id,old=>{
     if(!old)throw new Error('Offline account unavailable.');
     const pending=old.queue.some(change=>change.projectId===id);
     return {...old,unavailableProjectIds:(old.unavailableProjectIds??[]).filter(projectId=>projectId!==id),projects:old.projects.map(project=>project.id===id?(pending?withCurrentProjectAccess(project,data.project):{...project,...data.project}):project),openings:pending?old.openings:[...old.openings.filter(opening=>opening.projectId!==id),...data.openings.map((opening:RegistrationOpening)=>retainSkylightCapture({...opening,projectId:id!},old.openings))]};
    },'snapshot');
    return response;
   }
   if(response.status===404 && s && id && url.startsWith('/api/initial-measurements/') && activeFieldUser()===s.actor.id){
    await updateFieldState(s.actor.id,old=>{
     if(!old)throw new Error('Offline account unavailable.');
     return {...old,unavailableProjectIds:[...new Set([...(old.unavailableProjectIds??[]),id])]};
    },'snapshot');
   }
   if(response.status<500)return response;
   }catch{if(init?.signal?.aborted)throw new DOMException('Request cancelled','AbortError');connection(false);/* Read the last saved local copy below. */}
   finally{clearTimeout(timeout);init?.signal?.removeEventListener('abort',abort);}
  }
  // A slow request may have crossed the area boundary or a verified scope
  // refresh. Re-read the retained record instead of returning its old projection.
  if(attemptedNetwork){
   const requestedActor=s?.actor.id;
   s=await readFieldState();
   if(requestedActor&&s?.actor.id!==requestedActor)return Response.json({error:'Sign in with the employee who opened this workspace.'},{status:401});
  }
  if(!s)return Response.json({error:'Open this workspace online once before working offline.'},{status:503});
  if(workspace)return Response.json({actor:s.actor,outdoorSales:s.outdoorSales??[],indoorSales:s.indoorSales??[],projects:recordId?s.projects.filter(project=>project.id===recordId):s.projects});
  const p=s.projects.find(p=>p.id===id);
  return p?Response.json({project:p,canCancelProject:canCancelProject(p,s.actor),canDelayMeasurements:canDelayMeasurements(p,s.actor),canResumeMeasurements:canResumeMeasurements(p,s.actor),openings:s.openings.filter(o=>o.projectId===id)}):Response.json({error:'This project is not downloaded on this device.'},{status:404});
 }
 try{
  const body=JSON.parse(String(init?.body??'{}')) as Record<string,unknown>;
  if(url==='/api/sales-intake'){
   const projectId=crypto.randomUUID();
   const result=await saveFieldChange('register',projectId,body,typeof body.registrationActorId==='string'?body.registrationActorId:undefined);
   // The durable queue already starts background synchronization. Continue in the
   // device workspace without making the employee wait for the network round trip.
   return Response.json(result,{status:201});
  }
  const projectId=url==='/api/workspace'?String(body.projectId):url.split('/').pop()!;
  const action=method==='POST'?'opening':String(body.action) as FieldChange['action'];
  await saveFieldChange(action,projectId,body);
  return Response.json({id:body.id,ok:true,pending:true,salesStatus:action==='finish'?'ready_for_quotation':'new_lead'},{status:method==='POST'?201:200});
 }catch(e){return Response.json({error:e instanceof Error?e.message:'Unable to save on this device.'},{status:400});}
}
export async function pendingFieldChanges(){
 const id=activeFieldUser();if(!id)return 0;
 // Logout protects every retained operation, including work hidden by a new
 // assignment or branch. UI projections intentionally omit those records.
 const state=await readStoredFieldState(id);
 if(activeFieldUser()!==id)return 0;
 return (state?.queue.length??0)+(state?.quotations?.queue.length??0);
}
export type {FieldProject};

export async function reviewServerProject(projectId:string){
 if(!navigator.onLine)throw new Error('Connect and sign in to review the latest version.');
 const state=await readFieldState();
 const response=await fetch(isIndoorOnlineUser(activeFieldUser())||state&&!canUseOfflineWorkspace(state.actor.role)?'/api/offline?recovery=1':'/api/offline',{cache:'no-store'});if(!response.ok)throw new Error('Connect and sign in to review the latest version.');
 const data=await response.json() as FieldState;if(data.actor.id!==activeFieldUser())throw new Error('Sign in with the employee who saved this work.');
 const snapshot=data.projects.find(p=>p.id===projectId&&canAccessProjectRow(data.actor,p));
 const project=snapshot&&canAccessFieldProject({...data,unavailableProjectIds:[]},snapshot)?snapshot:undefined;
 await updateFieldState(data.actor.id,s=>{if(!s)throw new Error('Offline account unavailable.');return {...s,actor:data.actor,indoorSales:data.indoorSales??s.indoorSales,...(s.quotations?{quotations:refreshQuotationIdentities(s.quotations,data.projects)}:{}),unavailableProjectIds:snapshot?(s.unavailableProjectIds??[]).filter(id=>id!==projectId):[...new Set([...(s.unavailableProjectIds??[]),projectId])],projects:s.projects.map(p=>p.id===projectId&&snapshot?withCurrentProjectAccess(p,snapshot,s.queue.some(change=>change.projectId===p.id&&change.action==='rename-project')):p)};});
 if(!project)throw new Error('Project no longer available. Your saved work remains on this device.');
 return {project,openings:data.openings.filter(o=>o.projectId===projectId),measurementReports:(data.measurementReports??[]).filter(r=>r.project_id===projectId)};
}
export async function retryReviewedProject(projectId:string,updatedAt:string,correction?:{changeId:string;values:FollowUpInput}){
 const id=activeFieldUser();if(!id)return;
 const state=await readFieldState();if((isIndoorOnlineUser(id)||state&&!canUseOfflineWorkspace(state.actor.role))&&!navigator.onLine)throw new Error(indoorOnlineRequiredMessage);
 const corrected=correction?normalizeFollowUp(correction.values):null;
 await updateFieldState(id,s=>{
  if(!s)throw new Error('Offline account unavailable.');
  if(!canAccessFieldProject(s,s.projects.find(p=>p.id===projectId)))throw new Error('Project is not available to this employee.');
  if(corrected&&!canAccessCRM(s.actor.role))throw new Error('CRM access is limited to Indoor Sales and company leadership.');
  if(corrected){
   const owner=s.indoorSales?.find(e=>e.id===corrected.followUpOwnerId);
   if(!owner)throw new Error('Choose an Indoor Sales employee from the list. Connect online to refresh employees.');
   const project=s.projects.find(p=>p.id===projectId);
   if(!project||!canOwnProjectFollowUp(owner,effectiveProjectBranch(project)))throw new Error('Choose an employee from the project branch.');
  }
  const queue=s.queue.map(c=>c.projectId===projectId?{...c,error:undefined,...(corrected&&c.id===correction?.changeId&&c.action==='follow-up'?{id:crypto.randomUUID(),payload:corrected}:{})}:c);
  const latest=queue.filter(c=>c.projectId===projectId&&c.action==='follow-up').at(-1)?.payload;
  return {...s,queue,projects:s.projects.map(p=>p.id===projectId?{...p,serverUpdatedAt:updatedAt,...(corrected&&latest?{next_follow_up_at:String(latest.nextFollowUp),project_notes:String(latest.note??''),follow_up_type:String(latest.followUpType??''),follow_up_detail:String(latest.followUpDetail??''),follow_up_owner_id:String(latest.followUpOwnerId??''),followUpOwner:s.indoorSales?.find(e=>e.id===latest.followUpOwnerId)?.name??null}:{})}:p)};
 });
 await syncFieldChanges();
}

export async function keepReviewedServerVersion(review:Awaited<ReturnType<typeof reviewServerProject>>){
 const id=activeFieldUser();if(!id)throw new Error('Sign in before resolving saved work.');
 await updateFieldState(id,s=>{
  if(!s)throw new Error('Offline account unavailable.');
  if((isIndoorOnlineUser(id)||!canUseOfflineWorkspace(s.actor.role))&&!navigator.onLine)throw new Error(indoorOnlineRequiredMessage);
  if(!canAccessFieldProject(s,review.project)||!canAccessFieldProject(s,s.projects.find(p=>p.id===review.project.id)))throw new Error('Project is not available to this employee.');
  const projectId=review.project.id,previous=s.archivedProjects?.find(project=>project.projectId===projectId);
  const archived={projectId,project:s.projects.find(project=>project.id===projectId)??previous?.project,
   changes:[...(previous?.changes??[]),...s.queue.filter(change=>change.projectId===projectId&&!previous?.changes.some(old=>old.id===change.id))],
   openings:[...new Map([...(previous?.openings??[]),...s.openings.filter(opening=>opening.projectId===projectId)].map(opening=>[opening.id,opening])).values()],
   measurementReports:[...new Map([...(previous?.measurementReports??[]),...(s.measurementReports??[]).filter(report=>report.project_id===projectId)].map(report=>[report.id,report])).values()],
   followUpHistory:s.followUpHistories?.[projectId]??previous?.followUpHistory,archivedAt:new Date().toISOString()};
  return {...s,archivedProjects:[...(s.archivedProjects??[]).filter(project=>project.projectId!==projectId),archived],measurementReports:[...(s.measurementReports??[]).filter(r=>r.project_id!==review.project.id),...review.measurementReports.map(r=>retainMeasurementReport(r,s.measurementReports??[]))],queue:s.queue.filter(c=>c.projectId!==review.project.id),projects:s.projects.map(p=>p.id===review.project.id?{...review.project,pending:false}:p),openings:[...s.openings.filter(o=>o.projectId!==review.project.id),...review.openings.map(o=>retainSkylightCapture(o,s.openings))]};
 });
}

export async function deleteOnlineProject(projectId:string){
 if(!isFieldOnline())throw new Error('Connect to the internet before deleting a project.');
 const state=await readFieldState();
 if(state?.queue.some(change=>change.projectId===projectId))throw new Error('Sync this project’s saved changes before deleting it.');
 const response=await fetch('/api/workspace',{method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({projectId,confirmed:true})});
 const result=await response.json();if(!response.ok)throw new Error(result.error??'Unable to delete project.');
 const id=activeFieldUser();
 if(state&&id===state.actor.id)await updateFieldState(id,s=>({...s!,measurementReports:(s!.measurementReports??[]).filter(r=>r.project_id!==projectId),followUpHistories:Object.fromEntries(Object.entries(s!.followUpHistories??{}).filter(([key])=>key!==projectId)),projects:s!.projects.filter(p=>p.id!==projectId),openings:s!.openings.filter(o=>o.projectId!==projectId)}));
 return result as {ok:boolean;archived:boolean};
}
