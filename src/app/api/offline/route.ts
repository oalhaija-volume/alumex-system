import { isHistoricalProject, loadMeasurementAttempts, loadWorkspaceProjects, loadWorkspaceRows } from '@/lib/measurements/visitHistory';
import { normalizeProjectBranch, normalizeProjectGovernorate } from '@/lib/intake/projectBranch';
import { normalizeOutdoorProjectBranch, outdoorSalesBranch } from '@/lib/intake/outdoorRotation';
import {normalizeMeasurementCompletion} from '@/lib/measurements/completion';
import { normalizeBuildingType } from '@/lib/intake/buildingType';
import { normalizeClientCancellation, normalizeMeasurementDelay } from '@/lib/measurements/measurementDelay';
import { normalizeReadinessNote } from '@/lib/intake/readinessNote';
import { normalizeLegacyOutdoorSalesId } from '@/lib/intake/legacyOutdoorSales';
import { NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth/adminServer';
import { createAdminClient } from '@/lib/supabase/admin';
import { normalizeFollowUp,normalizeMeasurementAssignment } from '@/lib/workflow/followUps';
import { canAccessCRM } from '@/lib/auth/permissions';
import { canAccessProjectRow, effectiveProjectBranch, hasGlobalProjectAccess, projectBranchesForActor } from '@/lib/auth/projectBranchAccess';
import { salesRoles } from '@/lib/workflow/access';
import { normalizeProjectName } from '@/lib/workflow/projectName';
import { canAccessOutdoorProject, isOutdoorAssignmentMember, outdoorAssignmentIds } from '@/lib/auth/outdoorTeams';
import { normalizeOpeningEdit,normalizeRegistrationOpening,registrationRoomTypes } from '@/lib/measurements/registrationOpening';
import { parseProjectLocation } from '@/lib/location/coordinates';
import type { Json } from '@/lib/supabase/database.types';
import { canUseOfflineWorkspace, indoorOnlineRequiredMessage } from '@/lib/offline/policy';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export async function GET(request:Request){
 const auth=await requireRole(salesRoles);if(!auth.ok)return NextResponse.json({error:auth.error},{status:auth.status});
 const parameters=new URL(request.url).searchParams;
 // Keep authenticated legacy recovery available without preparing a new
 // Indoor Sales workspace or querying business data for a denied download.
 if(!canUseOfflineWorkspace(auth.role)&&!parameters.has('session')&&parameters.get('recovery')!=='1')return NextResponse.json({error:indoorOnlineRequiredMessage,code:'INDOOR_ONLINE_REQUIRED'},{status:403,headers:{'Cache-Control':'private, no-store'}});
 const admin=createAdminClient(auth.user.id);
 const profileQuery=admin.from('profiles').select('full_name,username,branch,indoor_own_karkh_projects,outdoor_rotation_start_branch').eq('id',auth.user.id).single();
 const actorFromProfile=(profile:{full_name:string|null;username:string|null;branch:string|null;indoor_own_karkh_projects?:boolean;outdoor_rotation_start_branch:'Karkh'|'Rasafa'|null}|null)=>({id:auth.user.id,name:profile?.full_name??profile?.username??'Employee',role:auth.role,branch:profile?.branch??null,indoorOwnKarkhProjects:profile?.indoor_own_karkh_projects===true,outdoorRotationStartBranch:auth.role==='Outdoor Sales'?profile?.outdoor_rotation_start_branch??null:null,outdoorTeamMemberIds:auth.outdoorTeamMemberIds});
 if(parameters.has('session')){
  const profile=await profileQuery;
  if(profile.error)return NextResponse.json({error:'Unable to load your employee branch.'},{status:503});
  return NextResponse.json({actor:actorFromProfile(profile.data)},{headers:{'Cache-Control':'no-store'}});
 }
 let directoryQuery=admin.from('profiles').select('id,full_name,username,role,branch,indoor_own_karkh_projects,outdoor_rotation_start_branch').in('role',['Indoor Sales', 'Sales Manager','Outdoor Sales']).eq('is_active',true).eq('status','Active').order('full_name');
 if(!hasGlobalProjectAccess(auth.role))directoryQuery=auth.profile?.branch==='Karkh'||auth.profile?.branch==='Rasafa'
  ?directoryQuery.or(`branch.eq.${auth.profile.branch},and(role.eq."Outdoor Sales",branch.in.(Karkh,Rasafa))`)
  :directoryQuery.eq('branch',auth.profile?.branch??'');
 const [profile,projects,directory]=await Promise.all([profileQuery,loadWorkspaceProjects(admin,{id:auth.user.id,role:auth.role,branch:auth.profile?.branch,indoorOwnKarkhProjects:auth.profile?.indoor_own_karkh_projects===true,outdoorRotationStartBranch:auth.profile?.outdoor_rotation_start_branch,outdoorTeamMemberIds:auth.outdoorTeamMemberIds}),directoryQuery]);
 if(profile.error)return NextResponse.json({error:'Unable to load your employee branch.'},{status:503});
 const actor=actorFromProfile(profile.data);
 if(projects.error)return NextResponse.json({error:'Unable to download projects.'},{status:500});
 // A branch may have changed between authentication and the profile refresh.
 // Only download projects allowed by both snapshots of the employee profile.
 projects.data=projects.data.filter(project=>canAccessProjectRow(actor,project));
 directory.data=(directory.data??[]).filter(employee=>hasGlobalProjectAccess(actor.role)||employee.branch===actor.branch
  ||(employee.role==='Outdoor Sales'&&(actor.branch==='Karkh'||actor.branch==='Rasafa')&&(employee.branch==='Karkh'||employee.branch==='Rasafa')));
 const ids=projects.data.filter(p=>!isHistoricalProject(p,actor)).map(p=>p.id);const clientIds=[...new Set(projects.data.map(p=>p.client_id))];
 const peopleIds=[...new Set(projects.data.flatMap(p=>[p.created_by,p.legacy_outdoor_sales_id,p.assigned_outdoor_sales_id,p.follow_up_owner_id,p.measurement_delayed_by,p.client_cancelled_by]).filter((id):id is string=>!!id))];
 const [people,openings,clients,reports,attempts]=await Promise.all([
  loadWorkspaceRows(peopleIds,batch=>admin.from('profiles').select('id,full_name,username').in('id',batch)),
  loadWorkspaceRows(ids,(batch,offset)=>admin.from('openings').select('id,project_id,created_by,floor,room,width,height,quantity,work_area,facade_number,has_curtain_wall_capture,has_skylight_capture,has_arch,has_roller_shutter,opening_type,opening_direction').in('project_id',batch).order('id').range(offset,offset+999)),
  loadWorkspaceRows(clientIds,batch=>admin.from('clients').select('id,mobile,client_name').in('id',batch)),
  loadWorkspaceRows(ids,(batch,offset)=>admin.from('measurement_completion_reports').select('id,project_id,note,has_photo,recorded_by,recorded_by_name,recorded_at').in('project_id',batch).order('id').range(offset,offset+999)),
  loadMeasurementAttempts(admin,projects.data.map(project=>project.id))
 ]);
 if(attempts.error)return NextResponse.json({error:'Unable to load visit history.'},{status:500});
 if(directory.error||people.error)return NextResponse.json({error:'Unable to load employee assignments.'},{status:500});
 if(openings.error||clients.error||reports.error)return NextResponse.json({error:'Unable to download measurements.'},{status:500});
 const indoorSales=directory.data.filter(p=>(p.role === 'Indoor Sales' || p.role === 'Sales Manager')).map(p=>({id:p.id,name:p.full_name??p.username??'Employee',role:p.role,branch:p.branch,indoorOwnKarkhProjects:p.indoor_own_karkh_projects===true}));
 const outdoorSales=directory.data.filter(p=>p.role==='Outdoor Sales').map(p=>({id:p.id,name:p.full_name??p.username??'Employee',branch:p.branch,outdoorRotationStartBranch:p.outdoor_rotation_start_branch??null}));
 const employees=new Map((people.data??[]).map(p=>[p.id,p]));
 const contacts=new Map(clients.data.map(c=>[c.id,c]));
 const name=(id:string|null)=>id?(employees.get(id)?.full_name??employees.get(id)?.username):null;
 return NextResponse.json({measurementReports:reports.data??[],actor,outdoorSales,indoorSales,queue:[],syncedAt:null,projects:projects.data.map(p=>({...p,project_log_only:isHistoricalProject(p,actor),measurement_attempts:attempts.data?.get(p.id)??[],clientCancelledBy:name(p.client_cancelled_by)??null,measurementDelayedBy:name(p.measurement_delayed_by)??null,followUpOwner:name(p.follow_up_owner_id)??null,phone:contacts.get(p.client_id)?.mobile??null,client_name:contacts.get(p.client_id)?.client_name,registeredBy:name(p.created_by)??'Employee',legacyOutdoorSalesOwner:name(p.legacy_outdoor_sales_id)??null,assignedOutdoorSales:name(p.assigned_outdoor_sales_id)??null,assignedToYou:p.assigned_outdoor_sales_id===actor.id,assignedToTeam:isOutdoorAssignmentMember(p,actor),serverUpdatedAt:p.updated_at})),openings:openings.data.map(o=>({id:o.id,createdBy:o.created_by,projectId:o.project_id,floor:o.floor??'',room:registrationRoomTypes.some(r=>r===o.room&&r!=='Other')?o.room:'Other',otherRoom:registrationRoomTypes.some(r=>r===o.room&&r!=='Other')?'':o.room??'',width:Number(o.width),height:Number(o.height),quantity:o.quantity,hasArch:o.has_arch,hasRollerShutter:o.has_roller_shutter,...( o.work_area?{workArea:o.work_area,...(o.work_area==='facade'?{facadeNumber:o.facade_number}:{})}:{}),hasCurtainWallCapture:o.has_curtain_wall_capture,hasSkylightCapture:o.has_skylight_capture,structuralType:o.opening_type,openingType:o.opening_direction}))},{headers:{'Cache-Control':'private, no-store'}});
}
export async function POST(request:Request){
 const auth=await requireRole(salesRoles);if(!auth.ok)return NextResponse.json({error:auth.error},{status:auth.status});
 const body=await request.json().catch(()=>null);
 if(!body||body.userId!==auth.user.id||!uuid.test(body.id)||!uuid.test(body.projectId)||!body.payload||!Number.isFinite(Date.parse(body.recordedAt)))return NextResponse.json({error:'Invalid saved change or account. Sign in with the employee who recorded this work.'},{status:400});
 if(body.acknowledgeOnly===true&&auth.role!=='Outdoor Sales')return NextResponse.json({error:'This saved change cannot be acknowledged.'},{status:403,headers:{'Cache-Control':'private, no-store'}});
 if(['follow-up','ready','assign-measurements','request-openings'].includes(body.action)&&!canAccessCRM(auth.role))return NextResponse.json({error:'CRM access is limited to Indoor Sales and company leadership.'},{status:403});
 if(Object.hasOwn(body.payload,'measurementBranch')&&body.action!=='assign-measurements')return NextResponse.json({error:'Measurement area can be changed only when assigning a Baghdad project.'},{status:400});
 if(Object.hasOwn(body.payload,'measurementExceptionReason')){
  if(auth.role!=='Admin')return NextResponse.json({error:'Only Admin can approve a measurement rotation exception.'},{status:403});
  if(body.action!=='assign-measurements')return NextResponse.json({error:'A measurement rotation exception can be approved only when assigning a Baghdad project.'},{status:400});
 }
 let payload:Json={};
 if(body.action==='register'){
  const c=body.payload.client,p=body.payload.project;
  const name=typeof c?.clientName==='string'?c.clientName.trim():'';const phone=typeof c?.mobile==='string'?c.mobile.trim():'';
  const location=parseProjectLocation(p?.locationLatitude,p?.locationLongitude);const company=parseProjectLocation(c?.locationLatitude,c?.locationLongitude);
  const address=typeof p?.address==='string'?p.address.trim():'';
  const addressOnly=auth.role==='Outdoor Sales'&&p?.locationLatitude==null&&p?.locationLongitude==null;
  if(addressOnly&&(!address||address.length>2000))return NextResponse.json({error:'Enter the project site address.'},{status:400});
  if(!name||name.length>150||!phone||phone.length>80||!['individual','company'].includes(c?.clientType)||!['ready','not_ready'].includes(p?.structureReadiness)||(!location.isValid&&!addressOnly))return NextResponse.json({error:'Complete the client, phone, locations and site readiness.'},{status:400});
  let readinessNote:string|null;
  try{readinessNote=normalizeReadinessNote(auth.role,p.structureReadiness,p.readinessNote);}catch(error){return NextResponse.json({error:(error as Error).message},{status:400});}
  // Older installed clients can still deliver previously queued registrations without this field.
  let buildingType;
  try{buildingType=normalizeBuildingType(p.buildingType,auth.role==='Outdoor Sales'&&p.buildingType!==undefined);}catch(error){return NextResponse.json({error:(error as Error).message},{status:400});}
  // Retain compatibility with registrations already saved by older installed clients.
  const actor={id:auth.user.id,role:auth.role,branch:auth.profile?.branch,indoorOwnKarkhProjects:auth.profile?.indoor_own_karkh_projects===true,outdoorRotationStartBranch:auth.profile?.outdoor_rotation_start_branch,outdoorTeamMemberIds:auth.outdoorTeamMemberIds};
  let branch;
  try{branch=normalizeProjectBranch(p.branch===undefined?(outdoorSalesBranch(actor)??auth.profile?.branch):p.branch);}catch(error){return NextResponse.json({error:(error as Error).message},{status:400});}
  const karkhIndoorNajaf=actor.role==='Indoor Sales'&&actor.branch==='Karkh'&&branch==='Governorates'&&p.governorate==='النجف';
  const retiredNajaf=!karkhIndoorNajaf&&branch==='Governorates'&&effectiveProjectBranch({branch,governorate:p.governorate})==='Najaf';
  // An old receipt cannot grant access across Najaf's geographic boundary.
  if(retiredNajaf&&!canAccessProjectRow(actor,{branch,governorate:p.governorate,created_by:auth.user.id}))return NextResponse.json({error:'Choose the project governorate.'},{status:400});
  let creationError:string|null=null;
  try{normalizeOutdoorProjectBranch(actor,branch);}catch(error){creationError=(error as Error).message;}
  if(creationError||retiredNajaf){
   // Only a completed operation can be acknowledged outside today's creation
   // area. SQL also verifies its original payload and current row access.
   const receipt=await createAdminClient(auth.user.id).from('field_sync_receipts').select('operation_id')
    .eq('operation_id',body.id).eq('actor_id',auth.user.id).eq('project_id',body.projectId).eq('action','register').maybeSingle();
   if(receipt.error)return NextResponse.json({error:'Unable to verify the saved registration. Try again when connected.'},{status:503});
   if(!receipt.data)return NextResponse.json({error:retiredNajaf?'Choose the project governorate.':creationError},{status:400});
  }
  let governorate;
  if(retiredNajaf){
   governorate=p.governorate;
  }else{
   try{governorate=normalizeProjectGovernorate(branch,p.governorate,actor);}catch(error){return NextResponse.json({error:(error as Error).message},{status:400});}
  }
  let legacyOutdoorSalesId;
  try{legacyOutdoorSalesId=normalizeLegacyOutdoorSalesId(p.legacyOutdoorSalesId,auth.role);}catch(error){return NextResponse.json({error:(error as Error).message},{status:400});}
  const assignee=p?.assignedOutdoorSalesId;
  if(assignee && (typeof assignee!=='string'||!uuid.test(assignee)))return NextResponse.json({error:'Choose an Outdoor Sales employee.'},{status:400});
  if((auth.role === 'Indoor Sales' || auth.role === 'Sales Manager')&&!assignee)return NextResponse.json({error:'Choose yourself or an Outdoor Sales employee to collect the initial measurements.'},{status:400});
  payload={client:{clientName:name,mobile:phone,clientType:c.clientType,locationLatitude:c.clientType==='company'?company.latitude:null,locationLongitude:c.clientType==='company'?company.longitude:null},project:{...(p.branch===undefined?{}:{branch}),...(governorate?{governorate}:{}),...(p.buildingType===undefined?{}:{buildingType}),...(assignee?{assignedOutdoorSalesId:assignee}:{}),...(legacyOutdoorSalesId?{legacyOutdoorSalesId}:{}),address:address.slice(0,2000)||`${location.latitude}, ${location.longitude}`,locationLatitude:location.latitude,locationLongitude:location.longitude,structureReadiness:p.structureReadiness,readinessNote}};
 }else if(body.action==='rename-project'){
  if(!['Indoor Sales','Sales Manager'].includes(auth.role))return NextResponse.json({error:'Only Indoor Sales and Sales Managers can change project names.'},{status:403});
  if(typeof body.expectedUpdatedAt!=='string'||!Number.isFinite(Date.parse(body.expectedUpdatedAt)))return NextResponse.json({error:'Reload the project before changing its name.'},{status:400});
  try{payload=normalizeProjectName(body.payload);}catch(error){return NextResponse.json({error:(error as Error).message},{status:400});}
 }else if(body.action==='finish'){
  try{payload=body.payload.note===undefined&&body.payload.photo===undefined?{}:normalizeMeasurementCompletion(body.payload);}catch(error){return NextResponse.json({error:(error as Error).message},{status:400});}
 }else if(body.action==='opening'){
  const opening=normalizeRegistrationOpening(body.payload);if(!opening)return NextResponse.json({error:'Complete the opening dimensions, floor, room and types.'},{status:400});payload=opening as unknown as Json;
 }else if(body.action==='edit-opening'){
  const edit=normalizeOpeningEdit(body.payload);if(!edit)return NextResponse.json({error:'Complete the opening details.'},{status:400});payload=edit as unknown as Json;
 }else if(body.action==='follow-up'){
  try{payload=normalizeFollowUp(body.payload);}catch(error){return NextResponse.json({error:(error as Error).message},{status:400});}
 }else if(body.action==='request-openings'||body.action==='assign-measurements'||(body.action==='ready'&&body.payload.assignedOutdoorSalesId!==undefined)){
  try{payload=normalizeMeasurementAssignment(body.payload);}catch(error){return NextResponse.json({error:(error as Error).message},{status:400});}
 }else if(body.action==='cancel-project'){
  try{payload=normalizeClientCancellation(body.payload);}catch(error){return NextResponse.json({error:(error as Error).message},{status:400});}
 }else if(body.action==='delay-measurements'){
  try{payload=normalizeMeasurementDelay(body.payload);}catch(error){return NextResponse.json({error:(error as Error).message},{status:400});}
 }else if(!['finish','reopen','ready','resume-measurements'].includes(body.action))return NextResponse.json({error:'Unknown offline action.'},{status:400});
 if(body.acknowledgeOnly===true){
  // This read-only receipt check never replays a write or returns a hidden
  // project snapshot. SQL verifies the exact actor, action and normalized hash.
  try{
   const acknowledged=await createAdminClient(auth.user.id).rpc('acknowledge_hidden_field_receipt',{p_operation:body.id,p_actor:auth.user.id,p_project:body.projectId,p_action:body.action,p_payload:payload});
   if(acknowledged.error)return NextResponse.json({error:'Unable to verify the saved change. Try again when connected.'},{status:503,headers:{'Cache-Control':'private, no-store'}});
   return acknowledged.data===true
    ?NextResponse.json({acknowledged:true,operationId:body.id,projectId:body.projectId},{headers:{'Cache-Control':'private, no-store'}})
    :NextResponse.json({error:'Project not found.'},{status:404,headers:{'Cache-Control':'private, no-store'}});
  }catch{return NextResponse.json({error:'Unable to verify the saved change. Try again when connected.'},{status:503,headers:{'Cache-Control':'private, no-store'}});}
 }
 const admin=createAdminClient(auth.user.id);
 // SQL validates the active actor and creator/branch access before any replay.
 if(!hasGlobalProjectAccess(auth.role)||Object.hasOwn(body.payload,'measurementBranch')||Object.hasOwn(body.payload,'measurementExceptionReason')){
  const project=await admin.from('projects').select('structure_readiness,sales_status,branch,measurement_branch,measurement_exception_employee_id,measurement_exception_assignment_id,measurement_exception_reason,archived_at,governorate,governorate_office,created_by,measurement_assignment_id,assigned_outdoor_sales_id').eq('id',body.projectId).maybeSingle();
  if(project.error)return NextResponse.json({error:'Unable to verify project access.'},{status:503});
  if(Object.hasOwn(body.payload,'measurementBranch')&&project.data&&!['Karkh','Rasafa'].includes(project.data.branch??''))return NextResponse.json({error:'Measurement area can be changed only when assigning a Baghdad project.'},{status:400});
  if(Object.hasOwn(body.payload,'measurementExceptionReason')&&project.data&&!['Karkh','Rasafa'].includes(project.data.branch??''))return NextResponse.json({error:'A measurement rotation exception can be approved only when assigning a Baghdad project.'},{status:400});
  const actor={id:auth.user.id,role:auth.role,branch:auth.profile?.branch,indoorOwnKarkhProjects:auth.profile?.indoor_own_karkh_projects===true,outdoorRotationStartBranch:auth.profile?.outdoor_rotation_start_branch,outdoorTeamMemberIds:auth.outdoorTeamMemberIds};
  // Explain a deletion only to an employee who could access this project
  // before it was archived. Keep queued work on the device for review.
  if(project.data?.archived_at&&canAccessProjectRow(actor,{...project.data,archived_at:null})
   &&(auth.role!=='Outdoor Sales'||canAccessOutdoorProject(project.data,actor)))
   return NextResponse.json({code:'project_deleted',error:'This project was deleted. Saved work cannot be synced and will be kept on this device.'},{status:410,headers:{'Cache-Control':'private, no-store'}});
  if(project.data&&!canAccessProjectRow(actor,project.data))return NextResponse.json({error:'Project not found.'},{status:404});
 }
 const result=await admin.rpc('sync_field_change',{p_operation:body.id,p_actor:auth.user.id,p_project:body.projectId,p_action:body.action,p_payload:payload,p_recorded_at:body.recordedAt,p_expected_updated_at:typeof body.expectedUpdatedAt==='string'?body.expectedUpdatedAt:null});
 if(result.error&&['Project is not available to this employee','This project was deleted. Its saved offline work cannot be synced.'].includes(result.error.message)){
  // A missing project may have been deleted while the employee was offline.
  // Confirm deletion and the employee's former access before disclosing it.
  let deletion=admin.from('audit_events').select('id,previous_value').eq('action','project_deleted').eq('entity_type','project').eq('entity_id',body.projectId);
  const branches=projectBranchesForActor({id:auth.user.id,role:auth.role,branch:auth.profile?.branch,indoorOwnKarkhProjects:auth.profile?.indoor_own_karkh_projects===true,outdoorRotationStartBranch:auth.profile?.outdoor_rotation_start_branch});
  const archiveBranches=branches?.includes('Najaf')?[...branches,'Governorates']:branches;
  if(auth.role==='Outdoor Sales'){
   const ownEntry=`previous_value->>created_by.eq.${auth.user.id}`;
   const assignments=outdoorAssignmentIds({id:auth.user.id,role:auth.role,outdoorTeamMemberIds:auth.outdoorTeamMemberIds}).map(id=>`previous_value->>assigned_outdoor_sales_id.eq.${id}`).join(',');
   // Candidate archives are rechecked with geography below before disclosing
   // deletion; creator identity never bypasses Najaf isolation.
   deletion=deletion.or(archiveBranches?.length?`${ownEntry},and(previous_value->>branch.in.(${archiveBranches.join(',')}),or(${assignments}))`:ownEntry);
  }else if(archiveBranches!==null)deletion=archiveBranches.length?deletion.in('previous_value->>branch',archiveBranches):deletion.eq('previous_value->>branch','');
  const archived=await deletion.limit(1).maybeSingle();
  const previous=archived.data?.previous_value;
  const actor={id:auth.user.id,role:auth.role,branch:auth.profile?.branch,indoorOwnKarkhProjects:auth.profile?.indoor_own_karkh_projects===true,outdoorRotationStartBranch:auth.profile?.outdoor_rotation_start_branch,outdoorTeamMemberIds:auth.outdoorTeamMemberIds};
  const visibleArchive=hasGlobalProjectAccess(auth.role)||(previous&&typeof previous==='object'&&!Array.isArray(previous)
   &&canAccessProjectRow(actor,{branch:typeof previous.branch==='string'?previous.branch:null,governorate:typeof previous.governorate==='string'?previous.governorate:null,
    measurement_branch:previous.measurement_branch==='Karkh'||previous.measurement_branch==='Rasafa'?previous.measurement_branch:null,
    governorate_office:previous.governorate_office==='Karkh'?'Karkh':null,
    created_by:typeof previous.created_by==='string'?previous.created_by:null,assigned_outdoor_sales_id:typeof previous.assigned_outdoor_sales_id==='string'?previous.assigned_outdoor_sales_id:null}));
  if(!archived.error&&archived.data&&visibleArchive)return NextResponse.json({code:'project_deleted',error:'This project was deleted. Saved work cannot be synced and will be kept on this device.'},{status:410,headers:{'Cache-Control':'no-store'}});
 }
 return result.error?NextResponse.json({error:result.error.message},{status:409}):NextResponse.json({project:result.data},{headers:{'Cache-Control':'no-store'}});
}
