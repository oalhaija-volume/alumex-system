import { redirect } from 'next/navigation';
import { canViewProjectOverview, quotationRoles } from '@/lib/auth/permissions';
import { requireRole } from '@/lib/auth/adminServer';
import { RegistrationShell } from '@/components/intake/RegistrationShell';
import { ContractWorkspace } from '@/components/workflow/ContractWorkspace';
import { canPrintSalesContract, canUseTemporaryPaperContract } from '@/lib/contracts/paperWorkflow';
export default async function Page({params}:{params:Promise<{projectId:string}>}){
 const auth=await requireRole(quotationRoles);if(!auth.ok)redirect('/unauthorized');const {projectId}=await params;
 return <RegistrationShell role={auth.role}><ContractWorkspace projectId={projectId} canReviewRevisions={canViewProjectOverview(auth.role)} allowPrinting={canPrintSalesContract(auth.role)} allowPaperSigning={canUseTemporaryPaperContract(auth.role)}/></RegistrationShell>;
}
