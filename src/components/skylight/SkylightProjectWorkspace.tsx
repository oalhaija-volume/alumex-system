"use client";

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useI18n } from '@/components/i18n/I18nProvider';
import { NotificationCenter } from '@/components/notifications/NotificationCenter';
import { SkylightStudio } from '@/components/skylight-studio/SkylightStudio';
import { ProjectPdfAttachments } from '@/components/projects/ProjectPdfAttachments';
import { defaultSkylightSnapshot, type SkylightDesignSnapshot, type SkylightInputIssue } from '@/lib/skylight-engine/snapshot';
import type { SkylightCalculationContext, SkylightQueueItem } from '@/lib/skylight-workflow/types';

const actionClass = 'min-h-11 rounded-md bg-blue-800 px-4 py-3 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700';
const secondaryClass = 'inline-flex min-h-11 items-center justify-center rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700';

function isInputIssue(value: unknown): value is SkylightInputIssue {
  if (!value || typeof value !== 'object') return false;
  const issue = value as Partial<SkylightInputIssue>;
  return typeof issue.id === 'string' && /^[A-Za-z][A-Za-z0-9]*$/.test(issue.id)
    && (issue.kind === 'price' || issue.kind === 'quantity')
    && typeof issue.label === 'string' && typeof issue.labelAr === 'string';
}

export function SkylightProjectWorkspace({ projectId, openingId, requests = false }: {
  projectId?: string; openingId?: string; requests?: boolean;
}) {
  const { locale, term, formatMoney, formatNumber, errorMessage } = useI18n();
  const router = useRouter();
  const [context, setContext] = useState<SkylightCalculationContext | null>(null);
  const [queue, setQueue] = useState<SkylightQueueItem[] | null>(null);
  const [loading, setLoading] = useState(Boolean(projectId || openingId || requests));
  const [error, setError] = useState('');
  const [missingInputs, setMissingInputs] = useState<SkylightInputIssue[]>([]);
  const [authRequired, setAuthRequired] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [conflict, setConflict] = useState(false);
  const snapshot = useRef<SkylightDesignSnapshot | null>(null);
  const [hasSnapshot, setHasSnapshot] = useState(false);
  const [reloadVersion, setReloadVersion] = useState(0);
  const linked = Boolean(projectId || openingId);
  const returnPath = linked
    ? `/skylight?projectId=${encodeURIComponent(projectId ?? '')}&openingId=${encodeURIComponent(openingId ?? '')}`
    : '/skylight?requests=1';

  const receiveSnapshot = useCallback((next: SkylightDesignSnapshot) => {
    if (snapshot.current && snapshot.current !== next && !conflict) {
      setError(''); setMissingInputs([]); setNotice('');
    }
    snapshot.current = next;
    setHasSnapshot(true);
  }, [conflict]);

  useEffect(() => {
    if (!linked && !requests) return;
    const controller = new AbortController();
    const parameters = linked ? `?projectId=${encodeURIComponent(projectId ?? '')}&openingId=${encodeURIComponent(openingId ?? '')}` : '';
    void (async () => {
      try {
        const response = await fetch(`/api/skylight-calculations${parameters}`, { cache: 'no-store', signal: controller.signal });
        const result = await response.json();
        if (!response.ok) {
          if (response.status === 401) setAuthRequired(true);
          throw new Error(result.error || 'Unable to load skylight calculations.');
        }
        if (controller.signal.aborted) return;
        if (linked) setContext(result as SkylightCalculationContext);
        else setQueue((result as { calculations: SkylightQueueItem[] }).calculations);
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Unable to load skylight calculations.');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [linked, openingId, projectId, requests, reloadVersion]);

  function reload() {
    setError(''); setMissingInputs([]); setNotice(''); setConflict(false); setAuthRequired(false); setLoading(true); setContext(null);
    snapshot.current = null; setHasSnapshot(false); setReloadVersion(value => value + 1);
  }

  function downloadDraft() {
    if (!snapshot.current) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(snapshot.current, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url; link.download = `Alumex-skylight-${openingId ?? 'draft'}.json`; link.click();
    URL.revokeObjectURL(url);
  }

  function focusInput(issue: SkylightInputIssue) {
    const field = document.getElementById(`skylight-${issue.kind}-${issue.id}`);
    field?.scrollIntoView({ block: 'center', inline: 'nearest' });
    field?.focus({ preventScroll: true });
  }

  async function save(action: 'save' | 'complete', openQuotation = false) {
    if (!context?.calculation || busy || !snapshot.current || conflict || context.readOnly || !context.canCalculate) return;
    setBusy(true); setError(''); setMissingInputs([]); setNotice('');
    try {
      const response = await fetch('/api/skylight-calculations', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, projectId, openingId, calculationRevision: context.calculation.revision,
          quotationRevision: context.quotationRevision, snapshot: snapshot.current }),
      });
      const result = await response.json();
      if (!response.ok) {
        if (response.status === 409) setConflict(true);
        if (response.status === 400 && Array.isArray(result.missingInputs)) {
          setMissingInputs(result.missingInputs.filter(isInputIssue));
        }
        throw new Error(result.error || 'Unable to save skylight calculation.');
      }
      setContext(previous => previous ? { ...previous, calculation: result.calculation,
        quotationRevision: result.quotationRevision, readOnly: action === 'complete' || previous.readOnly } : previous);
      setNotice(action === 'complete' ? 'Skylight quotation saved. The sales quotation remains unchanged.' : 'Skylight calculation draft saved. The quotation remains TBD.');
      if (openQuotation && action === 'save') router.push(`/skylight?projectId=${encodeURIComponent(projectId ?? '')}&view=quotation`);
      if (action === 'complete') document.getElementById('skylight-project-context')?.scrollIntoView({ block: 'start' });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save skylight calculation.');
    } finally { setBusy(false); }
  }

  const savedSnapshot = context?.calculation?.snapshot as unknown as SkylightDesignSnapshot | null;
  const defaults = defaultSkylightSnapshot();
  const initialSnapshot: SkylightDesignSnapshot | null = savedSnapshot ?? (context ? {
    ...defaults, project: { ...defaults.project, length: context.opening.width / 100, width: context.opening.height / 100 },
  } : null);
  const finished = context?.calculation?.status === 'completed';

  return <div className="min-h-screen bg-slate-50 text-slate-900">
    <header className="border-b border-slate-200 bg-white px-4 py-3 print:hidden">
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <Link href="/skylight" className="inline-flex min-h-11 items-center font-semibold text-blue-900">{term('Skylight calculator')}</Link>
          <Link href="/engineering" className={secondaryClass}>{term('Project calculation requests')}</Link>
          <Link href="/dashboard" className="inline-flex min-h-11 items-center px-2 text-sm text-slate-700 underline">{term('Dashboard')}</Link>
        </div>
        {(context || queue) && <NotificationCenter compact />}
      </div>
    </header>
    {(linked || requests) && <section id="skylight-project-context" className="mx-auto max-w-[1600px] px-4 py-6" aria-label={term('Project skylight calculation')}>
      {loading && <p role="status">{term('Loading skylight calculations…')}</p>}
      {error && <div role="alert" className="mb-4 rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-800">
        <p>{errorMessage(error)}</p>
        {authRequired && <Link className="mt-2 inline-flex min-h-11 items-center font-semibold underline" href={`/login?redirectTo=${encodeURIComponent(returnPath)}`}>{term('Sign in')}</Link>}
        {conflict && <p className="mt-2">{term('Your calculation is still on this page. Reload the latest quotation before saving again.')}</p>}
        {conflict && hasSnapshot && <button type="button" onClick={downloadDraft} className={`${secondaryClass} me-3 mt-3`}>{term('Download calculation backup')}</button>}
        {!authRequired && (conflict || !context) && <button type="button" disabled={busy} onClick={reload} className={`${secondaryClass} mt-3`}>{term('Reload latest quotation')}</button>}
      </div>}
      {notice && <p role="status" className="mb-4 rounded-md border border-green-200 bg-green-50 p-4 text-sm text-green-900">{term(notice)}</p>}
      {context && <div className="rounded-lg border border-slate-200 bg-white p-4 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0"><h1 className="break-words text-xl font-semibold">{context.projectLabel}</h1>
            <p className="mt-2 text-sm text-slate-600">{term('Skylight')} · {context.opening.floor} · {context.opening.room} · {formatNumber(context.opening.width)} × {formatNumber(context.opening.height)} {term('cm')}</p>
          </div>
          <span className={`rounded-md px-3 py-2 text-sm font-semibold ${finished ? 'bg-green-50 text-green-900' : 'bg-amber-50 text-amber-900'}`}>
            {finished && context.calculation?.selling_price_iqd ? formatMoney(context.calculation.selling_price_iqd) : term(context.calculation ? 'Skylight total: TBD' : 'No engineer calculation recorded')}
          </span>
        </div>
        <p className="mt-4 text-sm leading-6 text-slate-700">{term('Calculate one skylight. The selected total is its selling price, with no additional markup.')}</p>
        {(context.opening.quantity ?? 1) > 1 && <p className="mt-2 text-sm text-slate-600">{term('The quotation applies this unit price to {count} identical skylights.', { count: formatNumber(context.opening.quantity ?? 1) })}</p>}
        {context.calculation && !context.calculation.assigned_to && !finished && <p className="mt-3 text-sm text-amber-800">{term('Awaiting Project Engineer assignment. The calculation request is saved.')}</p>}
        <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2">
          <Link href={`/skylight?projectId=${encodeURIComponent(projectId ?? '')}&view=quotation`} prefetch={false} className="inline-flex min-h-11 items-center text-sm font-semibold text-blue-800 underline">{term('View skylight quotation')}</Link>
          {context.canViewQuotation && <Link href={`/quotation/${projectId}`} className="inline-flex min-h-11 items-center text-sm font-semibold text-blue-800 underline">{term('View sales quotation')}</Link>}
        </div>
        {!context.canCalculate && !finished && <p className="mt-2 text-sm text-slate-600">{term('The assigned Project Engineer will calculate and update this skylight price.')}</p>}
        {projectId && <ProjectPdfAttachments key={projectId} projectId={projectId}/>}
      </div>}
      {requests && queue && <>
        <h1 className="mb-5 text-2xl font-semibold">{term('Project calculation requests')}</h1>
        {queue.length === 0 ? <p className="rounded-lg border border-slate-200 bg-white p-6 text-sm text-slate-600">{term('No pending skylight calculations.')}</p> : <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {queue.map(item => <article key={item.id} className="min-w-0 rounded-lg border border-slate-200 bg-white p-5">
            <h2 className="break-words font-semibold">{item.projectLabel || term('Project')}</h2>
            <p className="mt-2 text-sm text-slate-600">{item.openingLabel || term('Skylight')}</p>
            <p className="mt-3 text-sm font-medium text-amber-900">{term(item.status === 'draft' ? 'Calculation in progress' : 'Awaiting calculation')}</p>
            <Link className={`${secondaryClass} mt-4`} href={`/skylight?projectId=${encodeURIComponent(item.project_id)}&openingId=${encodeURIComponent(item.opening_id)}`}>{term('Open calculation')}</Link>
          </article>)}
        </div>}
      </>}
    </section>}
    {(!linked && !requests || context && (context.canCalculate && !context.readOnly || savedSnapshot)) && <div key={`${context?.calculation?.id ?? 'standalone'}:${reloadVersion}`}>
      <fieldset disabled={busy || Boolean(context?.readOnly) || Boolean(context && !context.canCalculate)} className="m-0 min-w-0 border-0 p-0">
        <SkylightStudio initialSnapshot={initialSnapshot} projectLabel={context?.projectLabel} onSnapshotChange={receiveSnapshot} inputIssues={missingInputs}
          completionSlot={context && context.canCalculate && !context.readOnly ? <div className="space-y-3 rounded-lg border border-blue-200 bg-blue-50 p-4 print:hidden">
            <p className="text-sm font-medium leading-6 text-blue-950">{term('Create a quotation now with unfinished prices marked TBD. You can complete the missing values later.')}</p>
            <p className="text-sm leading-6 text-slate-600">{term('Save a draft to continue later, or complete the skylight quotation. Enter the IQD exchange rate before completing.')}</p>
            {error && <p className="text-sm font-semibold text-red-800">{errorMessage(error)}</p>}
            {missingInputs.length > 0 && <ul aria-label={term('Missing calculation inputs')} className="space-y-1 text-sm text-red-800">
              {missingInputs.map(issue => <li key={`${issue.kind}:${issue.id}`} id={`skylight-issue-${issue.kind}-${issue.id}`}>
                <button type="button" onClick={() => focusInput(issue)} className="min-h-11 w-full rounded-md px-2 py-2 text-start font-semibold underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-800">
                  {term(issue.kind === 'price' ? 'Enter a unit price for {item}.' : 'Enter a quantity for {item}.', { item: locale === 'ar' ? issue.labelAr : issue.label })}
                </button>
              </li>)}
            </ul>}
            {notice && <p className="text-sm font-semibold text-green-900">{term(notice)}</p>}
            <div className="flex flex-wrap gap-3">
              <button type="button" className={actionClass} disabled={busy || !hasSnapshot || conflict} onClick={() => void save('save', true)}>{term(busy ? 'Saving…' : 'Create quotation (TBD)')}</button>
              <button type="button" className={secondaryClass} disabled={busy || !hasSnapshot || conflict} onClick={() => void save('save')}>{term(busy ? 'Saving…' : 'Save calculation draft')}</button>
              <button type="button" className={secondaryClass} disabled={busy || !hasSnapshot || conflict} onClick={() => void save('complete')}>{term(busy ? 'Saving…' : 'Complete skylight quotation')}</button>
            </div>
          </div> : undefined} />
      </fieldset>
    </div>}
  </div>;
}
