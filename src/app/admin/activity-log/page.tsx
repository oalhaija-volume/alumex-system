import { redirect } from 'next/navigation';
import { requireRole } from '@/lib/auth/adminServer';
import { RegistrationShell } from '@/components/intake/RegistrationShell';
import { AdminActivityLog } from '@/components/workflow/AdminActivityLog';

export default async function Page() {
  const auth = await requireRole(['Admin']);
  if (!auth.ok) redirect('/unauthorized');
  const userName = auth.profile?.full_name?.trim() || auth.profile?.username?.trim() || auth.user.email;
  return <RegistrationShell role={auth.role} userName={userName}><AdminActivityLog/></RegistrationShell>;
}
