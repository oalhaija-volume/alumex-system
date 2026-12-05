import { redirect } from 'next/navigation';
import { RegistrationShell } from '@/components/intake/RegistrationShell';
import { ExceptionsWorkspace } from '@/components/workflow/ExceptionsWorkspace';
import { exceptionsAccess, financeUuid } from '@/lib/finance/server';

export default async function Page({ searchParams }: { searchParams?: Promise<{ requestId?: string | string[] }> }) {
  const access = await exceptionsAccess();
  if (access.response) redirect(access.response.status === 401 ? '/login' : '/unauthorized');
  const requested = (await searchParams)?.requestId;
  const requestId = typeof requested === 'string' && financeUuid.test(requested) ? requested : null;
  return <RegistrationShell role={access.auth.role} userName={access.auth.profile?.full_name || access.auth.profile?.username || access.auth.user.email}>
    <ExceptionsWorkspace key={requestId ?? 'queue'} initialRequestId={requestId} />
  </RegistrationShell>;
}
