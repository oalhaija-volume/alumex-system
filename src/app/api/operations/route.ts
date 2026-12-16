import { leadershipRoles } from '@/lib/auth/permissions';
import { operationalContract } from '@/lib/workflow/operations';
import type { ContractSnapshot } from '@/lib/workflow/types';
import { NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth/adminServer';
import { createAdminClient } from '@/lib/supabase/admin';
import { canAccessProjectRow, projectBranchesForActor } from '@/lib/auth/projectBranchAccess';
import type { AppRole } from '@/lib/auth/roles';
const operationsMutators:readonly AppRole[]=['Admin','CEO','Company Owner','Operations Manager'];
// Select only operational fields. Never send contract snapshots, evidence, catalog or totals.
export async function GET(){
 const auth=await requireRole([...leadershipRoles,'Operations Manager','Project Manager']);if(!auth.ok)return NextResponse.json({error:auth.error},{status:auth.status});
 const admin=createAdminClient(auth.user.id);
 const actor={role:auth.role,branch:auth.profile?.branch};
 const canComplete=operationsMutators.includes(auth.role);
 let projectQuery=admin.from('projects').select('id,branch,governorate,governorate_office,project_number,project_name,address,location_latitude,location_longitude,client_id').is('archived_at',null);
 const branches=projectBranchesForActor(actor);
 if(branches!==null)projectQuery=projectQuery.in('branch',branches.includes('Najaf')?[...branches,'Governorates']:branches);
 const available=await projectQuery;
 if(available.error)return NextResponse.json({error:'Unable to load operations projects.'},{status:500});
 const allowedProjects=(available.data??[]).filter(project=>canAccessProjectRow(actor,project));
 if(!allowedProjects.length)return NextResponse.json({projects:[],canAccept:false,canComplete},{headers:{'Cache-Control':'private, no-store'}});
 // Finance transfers the project atomically after a payment or authorized exception.
 const flows=await admin.from('sales_workflows').select('project_id,stage,revision,signed_at,accepted_at,contract').in('project_id',allowedProjects.map(project=>project.id)).in('stage',['operations']).not('signed_at','is',null).not('contract','is',null).neq('contract','null').order('signed_at',{ascending:false});
 if(flows.error)return NextResponse.json({error:'The operations database update is required.'},{status:503});
 const candidates=(flows.data??[]).filter(flow=>flow.stage==='operations'&&allowedProjects.some(project=>project.id===flow.project_id));
 if(!candidates.length)return NextResponse.json({projects:[],canAccept:false,canComplete},{headers:{'Cache-Control':'private, no-store'}});
 const candidateIds=candidates.map(flow=>flow.project_id);
 const [payments,ledger,exceptions,pending,completions,revisions]=await Promise.all([
  admin.from('finance_first_payments').select('project_id,contract_number,amount,confirmed_at').in('project_id',candidateIds).gt('amount',0).not('confirmed_at','is',null),
  admin.from('finance_project_payments').select('project_id,contract_number,amount,confirmed_at').in('project_id',candidateIds).gt('amount',0).not('confirmed_at','is',null),
  admin.from('finance_first_payment_exceptions').select('project_id,contract_number,recorded_at').in('project_id',candidateIds),
  admin.from('finance_payment_exception_requests').select('project_id').in('project_id',candidateIds).eq('status','pending'),
  admin.from('operations_project_completions').select('project_id').in('project_id',candidateIds),
  admin.from('contract_document_revisions').select('project_id,document_revision,contract,signed_at,status,superseded_at').in('project_id',candidateIds).eq('status','signed').is('superseded_at',null).not('signed_at','is',null).order('document_revision',{ascending:false}),
 ]);
 if(payments.error||ledger.error||exceptions.error||pending.error||completions.error||revisions.error)return NextResponse.json({error:'Unable to verify the signed contract and Finance handover.'},{status:503,headers:{'Cache-Control':'private, no-store'}});
 const pendingIds=new Set((pending.data??[]).map(request=>request.project_id));
 const completedIds=new Set((completions.data??[]).map(completion=>completion.project_id));
 const released=candidates.filter(flow=>!pendingIds.has(flow.project_id)&&!completedIds.has(flow.project_id)&&(
  [...(payments.data??[]),...(ledger.data??[])].some(payment=>payment.project_id===flow.project_id&&Number.isFinite(Number(payment.amount))&&Number(payment.amount)>0&&payment.confirmed_at&&Number.isFinite(Date.parse(payment.confirmed_at))&&payment.contract_number===(flow.contract as unknown as ContractSnapshot)?.number)
  ||(exceptions.data??[]).some(exception=>exception.project_id===flow.project_id&&exception.contract_number===(flow.contract as unknown as ContractSnapshot)?.number&&Number.isFinite(Date.parse(exception.recorded_at)))
 ));
 const ids=released.map(flow=>flow.project_id);
 if(!ids.length)return NextResponse.json({projects:[],canAccept:false,canComplete},{headers:{'Cache-Control':'private, no-store'}});
 const projects=allowedProjects.filter(project=>ids.includes(project.id));
 const clients=await admin.from('clients').select('id,name:client_name,mobile').in('id',[...new Set(projects.map(project=>project.client_id))]);
 if(clients.error)return NextResponse.json({error:'Unable to load client contacts.'},{status:500});
 try{
  return NextResponse.json({canAccept:false,canComplete,projects:projects.map(project=>{
   const flow=released.find(flow=>flow.project_id===project.id)!;
   const latest=revisions.data?.find(revision=>revision.project_id===project.id&&revision.status==='signed'&&!revision.superseded_at&&revision.signed_at);
   const contract=operationalContract((latest?.contract??flow.contract) as unknown as ContractSnapshot,latest?.signed_at??flow.signed_at!,latest?.document_revision??null);
   return {...project,client:clients.data.find(client=>client.id===project.client_id),handoff:{project_id:flow.project_id,stage:flow.stage,revision:flow.revision,signed_at:contract.signedAt,accepted_at:flow.accepted_at,specifications:contract.specifications,additionalItems:contract.additionalItems},openings:contract.openings,contract};
  })},{headers:{'Cache-Control':'private, no-store'}});
 }catch{return NextResponse.json({error:'Unable to load the signed project scope.'},{status:503,headers:{'Cache-Control':'private, no-store'}});}
}
export async function POST(request:Request){
 const auth=await requireRole(['Admin','CEO','Company Owner','Operations Manager']);if(!auth.ok)return NextResponse.json({error:auth.error},{status:auth.status});
 const body=await request.json().catch(()=>null);if(typeof body?.projectId!=='string'||!Number.isInteger(body.revision))return NextResponse.json({error:'Invalid project.'},{status:400});
 const admin=createAdminClient(auth.user.id);
 const project=await admin.from('projects').select('branch,governorate,governorate_office').eq('id',body.projectId).is('archived_at',null).maybeSingle();
 if(project.error||!project.data||!canAccessProjectRow({role:auth.role,branch:auth.profile?.branch},project.data))return NextResponse.json({error:'Project not found.'},{status:404});
 const pending=await admin.from('finance_payment_exception_requests').select('id').eq('project_id',body.projectId).eq('status','pending').maybeSingle();
 if(pending.error)return NextResponse.json({error:'Unable to verify payment exception approval.'},{status:['42P01','PGRST205'].includes(pending.error.code)?503:500,headers:{'Cache-Control':'private, no-store'}});
 if(pending.data)return NextResponse.json({error:'The selected exception approver must approve this payment exception before the project can move to Operations.'},{status:409,headers:{'Cache-Control':'private, no-store'}});
 const receipt=await admin.from('finance_first_payments').select('project_id,amount,confirmed_at').eq('project_id',body.projectId).maybeSingle();
 if(receipt.error)return NextResponse.json({error:'Unable to verify the Finance payment confirmation.'},{status:['42P01','PGRST205'].includes(receipt.error.code)?503:500,headers:{'Cache-Control':'private, no-store'}});
 if(!receipt.data||!Number.isFinite(Number(receipt.data.amount))||Number(receipt.data.amount)<=0||!receipt.data.confirmed_at){
  const exception=await admin.from('finance_first_payment_exceptions').select('project_id,contract_number,recorded_at').eq('project_id',body.projectId).maybeSingle();
  if(exception.error)return NextResponse.json({error:'Unable to verify the Finance payment exception.'},{status:['42P01','PGRST205'].includes(exception.error.code)?503:500,headers:{'Cache-Control':'private, no-store'}});
  if(!exception.data||exception.data.project_id!==body.projectId||!exception.data.contract_number||!Number.isFinite(Date.parse(exception.data.recorded_at)))return NextResponse.json({error:'Finance must confirm a payment or record an authorized exception before the project can move to Operations.'},{status:409,headers:{'Cache-Control':'private, no-store'}});
 }
 const result=await admin.rpc('advance_sales_flow',{p_project:body.projectId,p_action:'accept',p_revision:body.revision,p_payload:{},p_actor:auth.user.id});
 // The RPC returns commercial data internally; the response deliberately does not.
 return result.error?NextResponse.json({error:'Unable to start work. Reload and check the Finance payment confirmation.'},{status:409}):NextResponse.json({ok:true});
}

export async function PATCH(request:Request){
 const auth=await requireRole(operationsMutators);
 const headers={'Cache-Control':'private, no-store'};
 if(!auth.ok)return NextResponse.json({error:auth.error},{status:auth.status,headers});
 const body=await request.json().catch(()=>null) as Record<string,unknown>|null;
 if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(key=>!['action','projectId','revision','confirmed'].includes(key))
  ||body.action!=='complete'||typeof body.projectId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.projectId)
  ||!Number.isSafeInteger(body.revision)||Number(body.revision)<1||Number(body.revision)>2147483646||body.confirmed!==true){
  return NextResponse.json({error:'Choose a valid project and confirm that its work is completed.'},{status:400,headers});
 }
 const admin=createAdminClient(auth.user.id);
 let mutationAttempted=false;
 try{
  const project=await admin.from('projects').select('branch,governorate,governorate_office').eq('id',body.projectId).is('archived_at',null).maybeSingle();
  if(project.error)return NextResponse.json({error:'Unable to verify Operations project access.'},{status:['42P01','PGRST205'].includes(project.error.code)?503:500,headers});
  if(!project.data||!canAccessProjectRow({role:auth.role,branch:auth.profile?.branch},project.data))return NextResponse.json({error:'Project not found.'},{status:404,headers});
  mutationAttempted=true;
  const result=await admin.rpc('complete_operations_project',{p_project:body.projectId,p_revision:body.revision as number,p_actor:auth.user.id});
  if(result.error){
   const code=result.error.code;
   const failure=['42P01','42883','PGRST202','PGRST205'].includes(code)?{status:503,error:'The Operations completion database update is required.'}
    :['40001','23505','PT409'].includes(code)?{status:409,error:'The project changed or was already completed. Refresh Operations before continuing.'}
    :code==='42501'?{status:403,error:'You do not have permission to complete this project.'}
    :code==='P0002'?{status:404,error:'Project not found.'}
    :['22023','23514','P0001'].includes(code)?{status:400,error:'Only released Operations projects with a current signed contract can be completed.'}
    :{status:500,error:'Project completion could not be verified. Refresh Operations before trying again.'};
   return NextResponse.json({error:failure.error},{status:failure.status,headers});
  }
  const saved=result.data as unknown as Record<string,unknown>|null;
  if(!saved||Array.isArray(saved)||saved.project_id!==body.projectId||saved.completed_by!==auth.user.id
   ||typeof saved.completed_at!=='string'||!Number.isFinite(Date.parse(saved.completed_at))
   ||typeof saved.contract_number!=='string'||!saved.contract_number.trim()
   ||saved.source_workflow_revision!==body.revision||saved.workflow_revision!==Number(body.revision)+1){
   throw new Error('Invalid Operations completion result.');
  }
  return NextResponse.json({ok:true,completion:{projectId:saved.project_id,completedBy:saved.completed_by,completedAt:saved.completed_at,revision:saved.workflow_revision}},{headers});
 }catch{
  return NextResponse.json({error:mutationAttempted?'Project completion could not be verified. Refresh Operations before trying again.':'Unable to verify Operations project access.'},{status:500,headers});
 }
}
