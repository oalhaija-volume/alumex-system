"use client";

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useI18n } from '@/components/i18n/I18nProvider';
import { useNavigationState } from '@/components/navigation/useNavigationState';
import type { ExceptionsQueueData, FinanceExceptionRequest } from '@/lib/finance/types';
import { api, card, field, Notice, secondary, useResource, Workspace } from './ui';

const statusLabels = { pending: 'Pending approval', approved: 'Approved', rejected: 'Rejected' } as const;
type Status = keyof typeof statusLabels | 'all';
type Decision = 'approve' | 'reject';
const pageSize = 10;

function Money({ amount, currency }: { amount: number | null; currency: string | null }) {
  const { term, formatCurrency, formatNumber } = useI18n();
  return <bdi className="tabular-nums">{amount === null || !currency ? term('Not recorded') : currency === 'IQD' && Number.isInteger(amount) ? formatCurrency(amount) : `${formatNumber(amount, 2)} ${currency}`}</bdi>;
}

function RequestReview({ request, actorId, onClose, onDecided }: { request: FinanceExceptionRequest; actorId: string; onClose: () => void; onDecided: (request: FinanceExceptionRequest) => void }) {
  const { term, formatDateTime } = useI18n();
  const [decision, setDecision] = useState<Decision | null>(null);
  const [note, setNote] = useState('');
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submitting = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const errorSummary = useRef<HTMLDivElement>(null);
  const canDecide = request.status === 'pending' && request.authorizedBy === actorId;

  useEffect(() => { heading.current?.focus(); }, [request.id]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || !canDecide) return;
    setError('');
    if (!decision || !consent) { setError('Confirm that you reviewed this exception before submitting your decision.'); errorSummary.current?.focus(); return; }
    submitting.current = true; setBusy(true);
    try {
      const result = await api<{ ok: true; request: FinanceExceptionRequest }>('/api/finance/exceptions', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId: request.id, action: decision, note: note.trim() || null }),
      });
      onDecided(result.request);
      setDecision(null); setConsent(false); setNote('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save the exception decision.');
      requestAnimationFrame(() => errorSummary.current?.focus());
    } finally { submitting.current = false; setBusy(false); }
  }

  return <section id="exception-request-review" className={`${card} mt-6 scroll-mt-5`} aria-label={term('Exception review')}>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0"><h2 ref={heading} tabIndex={-1} className="text-xl font-semibold text-slate-950 outline-none">{term('Review payment exception')}</h2><p className="mt-2 break-words text-sm font-semibold text-blue-700"><bdi>{request.contractNumber}</bdi></p></div>
      <button type="button" className={secondary} onClick={onClose} disabled={busy}>{term('Close review')}</button>
    </div>
    <h3 className="mt-5 break-words text-lg font-semibold text-slate-950" dir="auto">{request.projectName}</h3>
    <p className="mt-1 break-words text-sm text-slate-500"><bdi>{request.projectNumber}</bdi> · {term(request.branch || 'Not assigned')}</p>
    <dl className="mt-5 grid gap-5 border-b border-slate-200 pb-6 text-sm sm:grid-cols-2 lg:grid-cols-3">
      <div><dt className="text-slate-500">{term('Client name')}</dt><dd className="mt-1 break-words font-medium" dir="auto">{request.clientName || term('Not recorded')}</dd></div>
      <div><dt className="text-slate-500">{term('Signed contract value')}</dt><dd className="mt-1 break-words font-semibold"><Money amount={request.contractTotal} currency={request.currency}/></dd></div>
      <div><dt className="text-slate-500">{term('Amount submitted for review')}</dt><dd className="mt-1 break-words font-semibold"><Money amount={request.amount} currency={request.currency}/></dd></div>
      <div><dt className="text-slate-500">{term('Submitted by')}</dt><dd className="mt-1 break-words font-medium" dir="auto">{request.recordedByName || term('Finance employee')}</dd></div>
      <div><dt className="text-slate-500">{term('Submitted on')}</dt><dd className="mt-1"><time dateTime={request.recordedAt}>{formatDateTime(request.recordedAt)}</time></dd></div>
      <div><dt className="text-slate-500">{term('Exception from')}</dt><dd className="mt-1 break-words font-medium" dir="auto">{request.authorizedByName}<span className="mt-1 block font-normal text-slate-600">{term(request.authorizedByRole)}</span></dd></div>
    </dl>
    {request.note && <div className="mt-5 rounded-md border border-slate-200 bg-slate-50 p-4"><h3 className="text-sm font-semibold text-slate-800">{term('Exception note')}</h3><p className="mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-slate-700" dir="auto">{request.note}</p></div>}
    {request.status === 'pending' ? <>
      <p className="mt-5 rounded-md border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-950">{term('This project stays in Finance until the selected person approves the exception.')}</p>
      {canDecide && <form onSubmit={event => void submit(event)} className="mt-6 max-w-2xl" noValidate>
        <div ref={errorSummary} tabIndex={-1} className="rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"><Notice error={error}/></div>
        <fieldset disabled={busy}>
          <legend className="text-sm font-semibold text-slate-800">{term('Your decision')}</legend>
          <div className="mt-3 flex flex-wrap gap-3">
            <button type="button" aria-pressed={decision === 'approve'} onClick={() => { setDecision('approve'); setConsent(false); setError(''); }} className={`min-h-12 rounded-md border px-4 py-2 text-sm font-semibold disabled:opacity-50 ${decision === 'approve' ? 'border-blue-600 bg-blue-50 text-blue-800' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}>{term('Approve exception')}</button>
            <button type="button" aria-pressed={decision === 'reject'} onClick={() => { setDecision('reject'); setConsent(false); setError(''); }} className={`min-h-12 rounded-md border px-4 py-2 text-sm font-semibold disabled:opacity-50 ${decision === 'reject' ? 'border-red-600 bg-red-50 text-red-800' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}>{term('Reject exception')}</button>
          </div>
          {decision && <div className="mt-5 rounded-lg border border-slate-200 p-4 sm:p-5">
            <p className="text-sm leading-6 text-slate-700">{term(decision === 'approve' ? 'Approving this exception sends the project to Operations with the submitted payment amount. The remaining payment stays due.' : 'Rejecting this exception keeps the project in Finance. The accountant can review your decision and submit a new request.')}</p>
            <label htmlFor={`exception-decision-note-${request.id}`} className="mt-5 block text-sm font-medium text-slate-800">{term('Decision note')} · {term('Optional')}</label>
            <textarea id={`exception-decision-note-${request.id}`} name="decisionNote" rows={3} maxLength={2000} value={note} onChange={event => setNote(event.target.value)} dir="auto" className={`${field} resize-y disabled:bg-slate-100`}/>
            <label className="mt-4 flex min-h-12 cursor-pointer items-start gap-3 py-2 text-sm leading-6 text-slate-800">
              <input type="checkbox" name="decisionConfirmed" checked={consent} onChange={event => { setConsent(event.target.checked); setError(''); }} className="mt-1 h-5 w-5 shrink-0 accent-blue-700"/>
              <span>{term('I have reviewed this exception and confirm my decision.')}</span>
            </label>
            <button type="submit" disabled={busy || !consent} className={`mt-4 min-h-12 w-full rounded-md px-5 py-3 text-sm font-semibold text-white disabled:opacity-50 sm:w-auto ${decision === 'reject' ? 'bg-red-700 hover:bg-red-800' : 'bg-blue-600 hover:bg-blue-700'}`}>{term(busy ? 'Saving decision…' : decision === 'approve' ? 'Approve & send to Operations' : 'Confirm rejection')}</button>
          </div>}
        </fieldset>
      </form>}
    </> : <div className={`mt-5 rounded-md border p-4 text-sm leading-6 ${request.status === 'approved' ? 'border-green-200 bg-green-50 text-green-950' : 'border-slate-200 bg-slate-50 text-slate-800'}`}>
      <h3 className="font-semibold">{term(request.status === 'approved' ? 'Exception approved' : 'Exception rejected')}</h3>
      <p className="mt-2">{term(request.status === 'approved' ? 'The project has been sent to Operations.' : 'The project stays in Finance. No release to Operations was made.')}</p>
      {request.decidedAt && <p className="mt-3">{term('Decided on')}: <time dateTime={request.decidedAt}>{formatDateTime(request.decidedAt)}</time></p>}
      {request.decisionNote && <p className="mt-3 whitespace-pre-wrap break-words" dir="auto">{request.decisionNote}</p>}
    </div>}
  </section>;
}

export function ExceptionsWorkspace({ initialRequestId = null }: { initialRequestId?: string | null }) {
  const { term, formatNumber, formatDateTime } = useI18n();
  const { data, setData, error, loading, reload } = useResource<ExceptionsQueueData>('/api/finance/exceptions');
  const [search, setSearch] = useNavigationState('exceptions.search', '');
  const [status, setStatus] = useNavigationState<Status>('exceptions.status', 'pending');
  const [selected, setSelected] = useNavigationState<string | null>('exceptions.request', initialRequestId);
  const [page, setPage] = useNavigationState('exceptions.page', 1);
  const [saved, setSaved] = useState('');
  const queueButtons = useRef<Record<string, HTMLButtonElement | null>>({});
  const report = error ? null : data;
  const requests = report?.requests ?? [];
  const query = search.trim().toLocaleLowerCase();
  const matches = requests.filter(request => (status === 'all' || request.status === status) && (!query || [request.projectName, request.projectNumber, request.contractNumber, request.clientName, request.recordedByName ?? '', request.branch ?? '', term(request.branch)].some(value => value.toLocaleLowerCase().includes(query))));
  const pageCount = Math.max(1, Math.ceil(matches.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const visible = matches.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const active = requests.find(request => request.id === selected);

  function decided(request: FinanceExceptionRequest) {
    setData(current => current ? { ...current, requests: current.requests.map(previous => previous.id === request.id ? {
      ...previous, ...request,
      projectName: previous.projectName, projectNumber: previous.projectNumber,
      clientName: previous.clientName, branch: previous.branch, recordedByName: previous.recordedByName,
    } : previous) } : current);
    setSaved(request.status === 'approved' ? 'Exception approved. The project has been sent to Operations.' : 'Exception rejected. The project stays in Finance.');
    void reload().catch(() => {});
  }

  return <Workspace title="Exceptions" description="Review payment exceptions assigned to you. Projects stay in Finance until you approve their requests." action={<button type="button" className={secondary} disabled={loading} onClick={() => void reload().catch(() => {})}>{term('Refresh records')}</button>}>
    <Notice error={error}/>
    {saved && <p role="status" aria-atomic="true" className="mb-5 rounded-md border border-blue-200 bg-blue-50 p-4 text-sm leading-6 text-blue-950">{term(saved)}</p>}
    {loading && !report ? <p role="status" className={card}>{term('Loading exception requests…')}</p> : report && <>
      <section aria-label={term('Exception queue summary')} className="mb-6 grid gap-3 sm:grid-cols-3">
        {(Object.keys(statusLabels) as (keyof typeof statusLabels)[]).map(value => <button key={value} type="button" aria-pressed={status === value} onClick={() => { setStatus(value); setPage(1); }} className={`min-h-28 rounded-lg border p-5 text-start focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 ${status === value ? 'border-blue-600 bg-blue-50' : 'border-slate-200 bg-white hover:bg-slate-50'}`}>
          <span className="block text-sm font-medium text-slate-600">{term(statusLabels[value])}</span><span className="mt-3 block text-3xl font-semibold tabular-nums text-slate-950">{formatNumber(requests.filter(request => request.status === value).length)}</span>
        </button>)}
      </section>
      <section className={card} aria-label={term('Assigned payment exceptions')}>
        <h2 className="text-lg font-semibold text-slate-950">{term('Assigned payment exceptions')}</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <label className="min-w-0 text-sm font-medium text-slate-700">{term('Search exceptions')}<input type="search" value={search} maxLength={200} dir="auto" placeholder={term('Client, project or contract number')} className={field} onChange={event => { setSearch(event.target.value); setPage(1); }}/></label>
          <label className="text-sm font-medium text-slate-700">{term('Exception status')}<select value={status} className={field} onChange={event => { setStatus(event.target.value as Status); setPage(1); }}><option value="all">{term('All exception requests')}</option>{Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{term(label)}</option>)}</select></label>
        </div>
        <p role="status" aria-atomic="true" className="mt-4 text-sm text-slate-600">{term('Matching exceptions: {count}', { count: formatNumber(matches.length) })}</p>
        {!matches.length ? <p className="mt-5 rounded-md bg-slate-50 p-5 text-sm leading-6 text-slate-600">{term('No exception requests match this status and search.')}</p> : <div className="mt-5 divide-y divide-slate-100">{visible.map(request => <article key={request.id} data-exception-request={request.id} className="py-5 first:pt-0 last:pb-0">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0"><p className="break-words text-sm font-semibold text-blue-700"><bdi>{request.contractNumber}</bdi></p><h3 className="mt-1 break-words font-semibold text-slate-950" dir="auto">{request.projectName}</h3><p className="mt-1 break-words text-xs text-slate-500"><bdi>{request.projectNumber}</bdi> · {term(request.branch || 'Not assigned')}</p></div>
            <span className={`max-w-full rounded-md px-3 py-1.5 text-xs font-semibold ${request.status === 'pending' ? 'bg-amber-50 text-amber-950' : request.status === 'approved' ? 'bg-green-50 text-green-950' : 'bg-slate-100 text-slate-700'}`}>{term(statusLabels[request.status])}</span>
          </div>
          <div className="mt-4 flex flex-wrap items-end justify-between gap-4">
            <dl className="grid min-w-0 gap-x-8 gap-y-3 text-sm sm:grid-cols-2"><div><dt className="text-slate-500">{term('Submitted by')}</dt><dd className="mt-1 break-words font-medium" dir="auto">{request.recordedByName || term('Finance employee')}</dd></div><div><dt className="text-slate-500">{term('Amount submitted for review')}</dt><dd className="mt-1 break-words font-semibold"><Money amount={request.amount} currency={request.currency}/></dd></div><div><dt className="text-slate-500">{term('Submitted on')}</dt><dd className="mt-1"><time dateTime={request.recordedAt}>{formatDateTime(request.recordedAt)}</time></dd></div></dl>
            <button ref={node => { queueButtons.current[request.id] = node; }} type="button" aria-expanded={selected === request.id} aria-controls="exception-request-review" onClick={() => { setSelected(request.id); setSaved(''); }} className={`${secondary} w-full sm:w-auto`}>{term('Review exception')}</button>
          </div>
        </article>)}</div>}
        {pageCount > 1 && <nav aria-label={term('Exception pages')} className="mt-5 flex flex-wrap items-center justify-between gap-3"><button type="button" className={secondary} disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>{term('Previous')}</button><p className="text-sm text-slate-600">{term('Page {page} of {pages}', { page: formatNumber(currentPage), pages: formatNumber(pageCount) })}</p><button type="button" className={secondary} disabled={currentPage >= pageCount} onClick={() => setPage(currentPage + 1)}>{term('Next')}</button></nav>}
      </section>
      {active && <RequestReview key={`${active.id}:${active.status}`} request={active} actorId={report.actor.id} onDecided={decided} onClose={() => { const previous = active.id; setSelected(null); requestAnimationFrame(() => queueButtons.current[previous]?.focus()); }}/>}
    </>}
  </Workspace>;
}
