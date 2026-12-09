import { redirect } from 'next/navigation';
import { requireRole } from '@/lib/auth/adminServer';
import { appRoles } from '@/lib/auth/roles';
import { createClient } from '@/lib/supabase/server';
import { RegistrationShell } from '@/components/intake/RegistrationShell';
import { ChatAdministration } from '@/components/chat/ChatAdministration';

export default async function Page() {
  const auth = await requireRole(appRoles, { allowFinance: true });
  if (!auth.ok) redirect('/unauthorized');
  const client = await createClient();
  const { data, error } = await client.rpc('chat_bootstrap');
  const access = data as { canMonitor?: boolean; canManage?: boolean } | null;
  if (error || (!access?.canMonitor && !access?.canManage)) redirect('/unauthorized');
  const userName = auth.profile?.full_name?.trim() || auth.profile?.username?.trim() || auth.user.email;
  return <RegistrationShell role={auth.role} userName={userName}>
    <ChatAdministration canMonitor={access.canMonitor === true} canManage={access.canManage === true}/>
  </RegistrationShell>;
}
