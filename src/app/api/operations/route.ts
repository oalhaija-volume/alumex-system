import { leadershipRoles } from '@/lib/auth/permissions';
import { operationalSpecifications,operationalAdditionalItems } from '@/lib/workflow/operations';
import type { QuoteSnapshot } from '@/lib/workflow/pricing';
import { NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth/adminServer';
import { createAdminClient } from '@/lib/supabase/admin';
import { canAccessProjectRow, projectBranchesForActor } from '@/lib/auth/projectBranchAccess';
// Select only operational fields. Never send contract snapshots, evidence, catalog or totals.
export async function GET(){
 const auth=await requireRole([...leadershipRoles,'Operations Manager','Project Manager']);if(!auth.ok)return NextResponse.json({error:auth.error},{status:auth.status});
 const admin=createAdminClient(auth.user.id);
 const actor={role:auth.role,branch:auth.profile?.branch};
 let projectQuery=admin.from('projects').select('id,branch,governorate,governorate_office,project_number,project_name,address,location_latitude,location_longitude,client_id').is('archived_at',null);
 const branches=projectBranchesForActor(actor);
 if(branches!==null)projectQuery=projectQuery.in('branch',branches.includes('Najaf')?[...branches,'Governorates']:branches);
 const available=await projectQuery;
 if(available.error)return NextResponse.json({error:'Unable to load operations projects.'},{status:500});
 const allowedProjects=(available.data??[]).filter(project=>canAccessProjectRow(actor,project));
 if(!allowedProjects.length)return NextResponse.json({projects:[],canAccept:false},{headers:{'Cache-Control':'private, no-store'}});
 // Finance confirmation transfers the project atomically. A signed contract
 // awaiting payment must never appear in Operations before that transaction.
 const flows=await admin.from('sales_workflows').select('project_id,stage,revision,signed_at,accepted_at,quotation').in('project_id',allowedProjects.map(project=>project.id)).in('stage',['operations']).not('signed_at','is',null).not('contract','is',null).neq('contract','null').order('signed_at',{ascending:false});
 if(flows.error)return NextResponse.json({error:'The operations database update is required.'},{status:503});
 const safeFlows=(flows.data??[]).filter(flow=>flow.stage==='operations'&&allowedProjects.some(project=>project.id===flow.project_id)).map(f=>({project_id:f.project_id,stage:f.stage,revision:f.revision,signed_at:f.signed_at,accepted_at:f.accepted_at,specifications:operationalSpecifications(f.quotation as unknown as QuoteSnapshot),additionalItems:operationalAdditionalItems(f.quotation as unknown as QuoteSnapshot)}));
 const ids=safeFlows.map(f=>f.project_id);
 if(!ids.length)return NextResponse.json({projects:[],canAccept:false},{headers:{'Cache-Control':'private, no-store'}});
 const projects=allowedProjects.filter(project=>ids.includes(project.id));
 const openings=await admin.from('openings').select('id,project_id,floor,room,width,height,quantity,opening_type,opening_direction').in('project_id',ids);
 if(openings.error)return NextResponse.json({error:'Unable to load operations projects.'},{status:500});
 const clients=await admin.from('clients').select('id,name:client_name,mobile').in('id',[...new Set(projects.map(p=>p.client_id))]);
 if(clients.error)return NextResponse.json({error:'Unable to load client contacts.'},{status:500});
 return NextResponse.json({canAccept:false,projects:projects.map(p=>({...p,client:clients.data.find(c=>c.id===p.client_id),handoff:safeFlows.find(f=>f.project_id===p.id),openings:openings.data.filter(o=>o.project_id===p.id)}))},{headers:{'Cache-Control':'private, no-store'}});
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
 const receipt=await admin.from('finance_first_payments').select('project_id').eq('project_id',body.projectId).maybeSingle();
 if(receipt.error)return NextResponse.json({error:'Unable to verify the Finance payment confirmation.'},{status:['42P01','PGRST205'].includes(receipt.error.code)?503:500,headers:{'Cache-Control':'private, no-store'}});
 if(!receipt.data){
  const exception=await admin.from('finance_first_payment_exceptions').select('project_id').eq('project_id',body.projectId).maybeSingle();
  if(exception.error)return NextResponse.json({error:'Unable to verify the Finance release.'},{status:['42P01','PGRST205'].includes(exception.error.code)?503:500,headers:{'Cache-Control':'private, no-store'}});
  if(!exception.data)return NextResponse.json({error:'Finance must confirm the first payment or record an authorized exception before the project can move to Operations.'},{status:409,headers:{'Cache-Control':'private, no-store'}});
 }
 const result=await admin.rpc('advance_sales_flow',{p_project:body.projectId,p_action:'accept',p_revision:body.revision,p_payload:{},p_actor:auth.user.id});
 // The RPC returns commercial data internally; the response deliberately does not.
 return result.error?NextResponse.json({error:'Unable to start work. Reload and check the Finance payment confirmation.'},{status:409}):NextResponse.json({ok:true});
}
