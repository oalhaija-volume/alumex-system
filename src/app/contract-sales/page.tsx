import { redirect } from 'next/navigation';
import { RegistrationShell } from '@/components/intake/RegistrationShell';
import { ContractSalesWorkspace } from '@/components/workflow/ContractSalesWorkspace';
import { requireContractSalesAccess } from '@/lib/reports/contractSalesServer';

export default async function Page() {
  const auth = await requireContractSalesAccess();
  if (!auth.ok) redirect('/unauthorized');
  const userName = auth.profile?.full_name?.trim() || auth.profile?.username?.trim() || auth.user.email;
  return <RegistrationShell role={auth.role} userName={userName}><ContractSalesWorkspace/></RegistrationShell>;
}
