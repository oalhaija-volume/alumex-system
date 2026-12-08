import type { Metadata } from "next";
import { SkylightProjectWorkspace } from "@/components/skylight/SkylightProjectWorkspace";
import { SkylightQuotationWorkspace } from "@/components/skylight/SkylightQuotationWorkspace";

export const metadata: Metadata = {
  title: "Skylight Calculator | Alumex Experts",
  description: "Alumex skylight design, calculation and project pricing.",
  robots: { index: false, follow: false, noarchive: true },
  referrer: "no-referrer",
};

export default async function SkylightPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  if (query.view === 'quotation') return <SkylightQuotationWorkspace key={String(query.projectId ?? '')} projectId={typeof query.projectId === 'string' ? query.projectId : ''} />;
  return <SkylightProjectWorkspace
    key={`${String(query.projectId ?? '')}:${String(query.openingId ?? '')}:${query.requests === '1'}`}
    projectId={typeof query.projectId === 'string' ? query.projectId : undefined}
    openingId={typeof query.openingId === 'string' ? query.openingId : undefined}
    requests={query.requests === '1'} />;
}
