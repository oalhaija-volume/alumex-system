"use client";

import { ProjectPdfAttachments } from '@/components/projects/ProjectPdfAttachments';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useI18n } from '@/components/i18n/I18nProvider';
import { DocumentFooter, DocumentHeader, DocumentPaper, DocumentParties } from '@/components/workflow/CommercialDocument';
import type { SkylightProjectQuotation } from '@/lib/skylight-workflow/types';

const secondary = 'inline-flex min-h-11 items-center justify-center rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 disabled:cursor-not-allowed disabled:opacity-50';

export function SkylightQuotationWorkspace({ projectId }: { projectId: string }) {
  const { term, t, formatNumber, formatMoney, errorMessage } = useI18n();
  const [quotation, setQuotation] = useState<SkylightProjectQuotation | null>(null);
  const [loading, setLoading] = useState(true);
  const [printing, setPrinting] = useState(false);
  const [error, setError] = useState('');
  const [authRequired, setAuthRequired] = useState(false);
  const [reloadVersion, setReloadVersion] = useState(0);
  const returnPath = `/skylight?projectId=${encodeURIComponent(projectId)}&view=quotation`;

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(`/api/skylight-calculations?view=quotation&projectId=${encodeURIComponent(projectId)}`, { cache: 'no-store', signal: controller.signal });
        const result = await response.json();
        if (controller.signal.aborted) return;
        if (!response.ok) {
          setAuthRequired(response.status === 401);
          throw new Error(result.error || 'Unable to load skylight quotation.');
        }
        setQuotation(result as SkylightProjectQuotation);
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Unable to load skylight quotation.');
      } finally { if (!controller.signal.aborted) setLoading(false); }
    })();
    return () => controller.abort();
  }, [projectId, reloadVersion]);

  function refresh() {
    setError(''); setAuthRequired(false); setLoading(true); setQuotation(null);
    setReloadVersion(value => value + 1);
  }

  async function printQuotation() {
    if (!quotation?.items.length || printing || loading) return;
    setPrinting(true); setError('');
    try {
      await document.fonts.ready;
      await Promise.all(Array.from(document.querySelectorAll<HTMLImageElement>('.commercial-document img')).map(image => image.decode()));
      window.print();
    } catch { setError('Unable to prepare this document for printing.'); }
    finally { setPrinting(false); }
  }

  return <main className="min-h-screen bg-slate-50 px-4 py-6 text-slate-900 sm:px-8 sm:py-10 print:min-h-0 print:bg-white print:p-0">
    <div className="mx-auto max-w-6xl print:max-w-none">
      <header className="mb-6 flex flex-wrap items-start justify-between gap-4 print:hidden">
        <div>
          <Link href="/dashboard" prefetch={false} className="inline-flex min-h-11 items-center text-sm font-semibold text-blue-800 underline underline-offset-4">{term('Dashboard')}</Link>
          <h1 className="mt-2 text-2xl font-semibold">{term('Skylight quotation')}</h1>
          <p className="mt-2 text-sm text-slate-600">{term('This quotation includes skylights only.')}</p>
        </div>
        <div className="flex flex-wrap gap-3">
          <button type="button" disabled={loading || printing} onClick={refresh} className={secondary}>{term('Refresh skylight quotation')}</button>
          {quotation && quotation.items.length > 0 && <button type="button" disabled={printing || loading} onClick={() => void printQuotation()} className="inline-flex min-h-11 items-center justify-center rounded-md bg-blue-800 px-4 py-2 text-sm font-semibold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 disabled:cursor-not-allowed disabled:opacity-50">{term(printing ? 'Preparing print…' : 'Print skylight quotation')}</button>}
        </div>
      </header>
      {loading && <p role="status" className="rounded-lg border border-slate-200 bg-white p-5">{term('Loading skylight quotation…')}</p>}
      {error && <div role="alert" className="mb-5 rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-800 print:hidden">
        <p>{errorMessage(error)}</p>
        {authRequired && <Link href={`/login?redirectTo=${encodeURIComponent(returnPath)}`} className="mt-2 inline-flex min-h-11 items-center font-semibold underline">{term('Sign in')}</Link>}
      </div>}
      {quotation && <ProjectPdfAttachments key={projectId} projectId={projectId}/>}
      {quotation && quotation.items.length === 0 && <p className="rounded-lg border border-slate-200 bg-white p-5 text-sm">{term('No skylights are available for this quotation.')}</p>}
      {quotation && quotation.items.length > 0 && <section data-testid="skylight-quotation" aria-label={term('Skylight quotation')}>
        <DocumentPaper>
          <DocumentHeader kind="Quotation" number={quotation.reference} createdAt={quotation.issuedAt} />
          <DocumentParties client={quotation.client} project={quotation.project} />
          <section aria-label={term('Skylight quotation')}>
            <div className="document-section-heading"><h3>{term('Skylight quotation')}</h3><p>{term('This quotation includes skylights only.')}</p></div>
            <div className="document-schedule-scroll" tabIndex={0} role="region" aria-label={term('Skylight quotation')}>
              <table className="document-opening-table">
                <caption className="sr-only">{term('Skylight quotation')}</caption>
                <colgroup><col style={{ width: '30%' }} /><col style={{ width: '22%' }} /><col style={{ width: '10%' }} /><col style={{ width: '19%' }} /><col style={{ width: '19%' }} /></colgroup>
                <thead><tr>{['Location', 'Dimensions', 'Quantity', 'Rate · IQD', 'Amount · IQD'].map(label => <th key={label}>{term(label)}</th>)}</tr></thead>
                <tbody>{quotation.items.map((item, index) => <tr key={item.opening.id} data-skylight-opening={item.opening.id}>
                  <th scope="row"><strong>{term('Skylight')} {formatNumber(index + 1)}</strong><span className="document-table-detail"><bdi>{term(item.opening.floor)} · {term(item.opening.room)}</bdi></span></th>
                  <td><bdi>{formatNumber(item.opening.width)} × {formatNumber(item.opening.height)} {term('cm')}</bdi></td>
                  <td className="document-table-number">{formatNumber(item.opening.quantity ?? 1)}</td>
                  <td className="document-table-number">{item.status !== 'completed' || item.unitPriceIqd === null ? <bdi dir="ltr">TBD</bdi> : formatNumber(item.unitPriceIqd)}</td>
                  <td className="document-table-number">{item.status !== 'completed' || item.totalIqd === null ? <bdi dir="ltr">TBD</bdi> : formatNumber(item.totalIqd)}</td>
                </tr>)}</tbody>
              </table>
            </div>
            {quotation.hasPendingPrices && <p className="document-note">{term('Skylight prices marked TBD are not included in the total.')}</p>}
            <div className="document-total" data-skylight-total><div><span>{term(quotation.hasPendingPrices ? 'Priced skylight total' : 'Grand total')}</span><p>{term('All amounts in Iraqi dinars')}</p></div><strong><bdi>{formatMoney(quotation.pricedTotalIqd)}</bdi></strong></div>
          </section>
          <section aria-label={term('Client signature')} data-skylight-client-signature className="mt-8 break-inside-avoid">
            <dl className="grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-8 text-sm">
              <div><dt className="font-semibold">{term('Client signature')}</dt><dd data-paper-signature-line className="h-14 border-b border-slate-400" /></div>
              <div><dt className="font-semibold">{t('common.date')}</dt><dd data-paper-date-line className="h-14 border-b border-slate-400" /></div>
            </dl>
          </section>
          <DocumentFooter reference={quotation.reference} />
        </DocumentPaper>
      </section>}
    </div>
  </main>;
}
