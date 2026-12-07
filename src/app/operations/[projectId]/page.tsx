import { redirect } from 'next/navigation';
import { leadershipRoles } from '@/lib/auth/permissions';
import { requireRole } from '@/lib/auth/adminServer';
import { RegistrationShell } from '@/components/intake/RegistrationShell';
import { OperationsContractWorkspace } from '@/components/workflow/OperationsContractWorkspace';

export default async function Page({params}:{params:Promise<{projectId:string}>}){
 const auth=await requireRole([...leadershipRoles,'Operations Manager','Project Manager']);
 if(!auth.ok)redirect('/unauthorized');
 const {projectId}=await params;
 return <RegistrationShell role={auth.role}><OperationsContractWorkspace projectId={projectId}/></RegistrationShell>;
}
