import { redirect } from 'next/navigation';
import { requireRole } from '@/lib/auth/adminServer';
import { RegistrationShell } from '@/components/intake/RegistrationShell';
import { ProjectEngineerDashboard } from '@/components/skylight/ProjectEngineerDashboard';

export default async function EngineeringPage() {
  const auth = await requireRole(['Admin', 'Sales Director', 'Company Owner', 'Project Engineer']);
  if (!auth.ok) redirect(auth.status === 401 ? '/login?redirectTo=%2Fengineering' : '/unauthorized');
  const userName = auth.profile?.full_name?.trim() || auth.profile?.username?.trim() || auth.user.email;
  return <RegistrationShell role={auth.role} userName={userName}><ProjectEngineerDashboard /></RegistrationShell>;
}
