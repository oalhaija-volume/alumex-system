import { redirect } from 'next/navigation';
import { requireRole } from '@/lib/auth/adminServer';
import { financeAccessRoles } from '@/lib/auth/roles';
import { RegistrationShell } from '@/components/intake/RegistrationShell';
import { FinanceWorkspace } from '@/components/workflow/FinanceWorkspace';

export default async function Page({ searchParams }: { searchParams?: Promise<{ projectId?: string | string[] }> }) {
  const auth = await requireRole(financeAccessRoles, { allowFinance: true });
  if (!auth.ok) redirect('/unauthorized');
  const requested = (await searchParams)?.projectId;
  const projectId = typeof requested === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requested) ? requested : null;
  return <RegistrationShell role={auth.role} userName={auth.profile?.full_name || auth.profile?.username || auth.user.email}><FinanceWorkspace initialProjectId={projectId}/></RegistrationShell>;
}
