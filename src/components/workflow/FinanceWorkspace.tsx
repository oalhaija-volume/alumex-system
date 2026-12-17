"use client";

import { lazy, Suspense, useEffect, useRef, useState, type FormEvent } from 'react';
import { useI18n } from '@/components/i18n/I18nProvider';
import { useNavigationState } from '@/components/navigation/useNavigationState';
import { financeExceptionPaymentAmount, financePaymentAmount, type FinanceContractValue, type FinanceExceptionApprover, type FinanceExceptionRequest, type FinancePayment, type FinancePaymentException, type FinanceProjectData, type FinanceProjectSummary, type FinanceQueueData, type FinanceReceipt, type FinanceFinalPaymentConfirmation } from '@/lib/finance/types';
import { api, button, card, field, Notice, secondary, useResource, Workspace } from './ui';
import { FinanceContractPrintButton } from './FinanceContractPrint';

const SavedContract = lazy(() => import('@/components/contracts/SavedContractDocument').then(module => ({ default: module.SavedContractDocument })));
const pageSize = 10;
type Status = FinanceProjectSummary['status'] | 'all' | 'action_required';
const statusLabels = {
  awaiting_payment: 'Awaiting first payment',
  exception_pending: 'Exception awaiting approval',
  received: 'Payment received · Sent to Operations',
  payment_deferred: 'Payment deferred · Sent to Operations',
  already_in_operations: 'Already in Operations',
  awaiting_final_payment: 'Awaiting final payment',
  final_payment_confirmed: 'Final payment confirmed',
} as const;
type FinanceConfirmation = { request: FinanceExceptionRequest } | { receipt: FinanceReceipt } | { exception: FinancePaymentException; receipt?: FinanceReceipt | null } | { finalConfirmation: FinanceFinalPaymentConfirmation };

function Money({ amount, currency }: { amount: number | null; currency: string | null }) {
  const { term, formatNumber, formatCurrency } = useI18n();
  return <bdi className="tabular-nums">{amount === null || !currency ? term('Not recorded') : currency === 'IQD' && Number.isInteger(amount) ? formatCurrency(amount) : `${formatNumber(amount, 2)} ${currency}`}</bdi>;
}

function RemainingBalance({ project }: { project: FinanceProjectSummary }) {
  const { term } = useI18n();
  const remaining = project.balance?.remainingAmount ?? null;
  return <div><dt className="text-slate-500">{term(remaining !== null && remaining < 0 ? 'Overpayment' : 'Remaining balance')}</dt><dd className="mt-1 font-semibold"><Money amount={remaining === null ? null : Math.abs(remaining)} currency={project.currency}/></dd></div>;
}

function ActualContractValue({ record, editing, onEdit, onCancel, onSaved }: {
  record: FinanceProjectData; editing: boolean; onEdit: () => void; onCancel: () => void; onSaved: () => Promise<void>;
}) {
  const { term, errorMessage, formatDateTime } = useI18n();
  const project = record.project;
  const saved = project.actualContractValue;
  const [amount, setAmount] = useState(String(saved?.amount ?? project.contractTotal ?? ''));
  const [note, setNote] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [revision] = useState(project.revision);
  const submitting = useRef(false);
  const valueId = useRef<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const errorSummary = useRef<HTMLParagraphElement>(null);
  const editable = record.canSetContractValue === true;
  const showForm = editable && (!saved || editing);

  function draftChanged() { setConfirmed(false); setError(''); valueId.current = null; }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const value = financePaymentAmount(amount);
    if (!value) { setError('Enter an actual contract value greater than zero with no more than two decimal places.'); input.current?.focus(); return; }
    if (!confirmed) { setError('Confirm the full actual contract value before saving.'); errorSummary.current?.focus(); return; }
    submitting.current = true; setBusy(true); setError('');
    valueId.current ??= crypto.randomUUID();
    try {
      await api<{ ok: true; value: FinanceContractValue }>('/api/finance/contract-value', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId: project.id, revision, valueId: valueId.current, amount: value, note: note.trim() || null, confirmed: true }),
      });
      await onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save the actual contract value.');
      requestAnimationFrame(() => errorSummary.current?.focus());
    } finally { submitting.current = false; setBusy(false); }
  }

  return <section aria-label={term('Actual contract value')} className={`mb-6 rounded-lg border p-5 sm:p-6 ${saved ? 'border-slate-200 bg-slate-50' : 'border-blue-200 bg-blue-50/50'}`}>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h3 className="text-lg font-semibold text-slate-950">{term('Actual contract value')}</h3><p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600">{term('Enter the full agreed value, including added sections and openings, before recording a payment.')}</p></div>
      {saved && editable && !editing && <button type="button" className={`${secondary} w-full sm:w-auto`} onClick={() => { onEdit(); requestAnimationFrame(() => input.current?.focus()); }}>{term('Update actual contract value')}</button>}
    </div>
    {saved && <div className="mt-4">
      <p className="text-xl font-semibold text-slate-950"><Money amount={saved.amount} currency={saved.currency}/></p>
      <p className="mt-2 text-sm text-slate-600" dir="auto">{term('Recorded by')}: {saved.recordedByName || term('Finance employee')} · <time dateTime={saved.recordedAt}>{formatDateTime(saved.recordedAt)}</time></p>
      {saved.note && <p className="mt-2 whitespace-pre-wrap break-words text-sm text-slate-700" dir="auto">{saved.note}</p>}
    </div>}
    {showForm && <form aria-label={term('Save actual contract value')} onSubmit={event => void save(event)} className="mt-5 max-w-xl" noValidate>
      <p id={`actual-contract-value-error-${project.id}`} ref={errorSummary} tabIndex={-1} role={error ? 'alert' : undefined} className={error ? 'mb-4 text-sm font-medium text-red-800' : 'sr-only'}>{error ? errorMessage(error) : ''}</p>
      <label htmlFor={`actual-contract-value-${project.id}`} className="block text-sm font-medium text-slate-800">{term('Total actual contract value')} · <bdi>{project.currency}</bdi></label>
      <input ref={input} id={`actual-contract-value-${project.id}`} className={`${field} max-w-sm tabular-nums`} type="text" inputMode="decimal" autoComplete="off" dir="ltr" maxLength={18} value={amount} disabled={busy}
        aria-invalid={!!error} aria-describedby={`actual-contract-value-hint-${project.id}${error ? ` actual-contract-value-error-${project.id}` : ''}`} onChange={event => { setAmount(event.target.value); draftChanged(); }}/>
      <p id={`actual-contract-value-hint-${project.id}`} className="mt-2 text-xs leading-5 text-slate-600">{term('Enter the complete total, not only the added cost. This value is used to calculate the remaining balance.')}</p>
      <label htmlFor={`contract-value-note-${project.id}`} className="mt-4 block text-sm font-medium text-slate-800">{term('Contract value note')} · {term('Optional')}</label>
      <textarea id={`contract-value-note-${project.id}`} className={field} maxLength={2000} rows={2} dir="auto" value={note} disabled={busy} onChange={event => { setNote(event.target.value); draftChanged(); }}/>
      <label className="mt-4 flex min-h-12 cursor-pointer items-start gap-3 text-sm leading-6 text-slate-800">
        <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-blue-700" checked={confirmed} disabled={busy} onChange={event => { setConfirmed(event.target.checked); setError(''); }}/>
        <span>{term('I confirm that this is the full actual contract value, including all additions.')}</span>
      </label>
      <div className="mt-4 flex flex-wrap gap-3"><button type="submit" className={`${button} w-full sm:w-auto`} disabled={busy || !confirmed}>{term(busy ? 'Saving contract value…' : 'Save actual contract value')}</button>{saved && <button type="button" className={`${secondary} w-full sm:w-auto`} disabled={busy} onClick={() => { setAmount(String(saved.amount)); setNote(''); draftChanged(); onCancel(); }}>{term('Cancel')}</button>}</div>
    </form>}
    {!!record.contractValues?.length && <details className="mt-5 rounded-md border border-slate-200 bg-white p-4">
      <summary className="cursor-pointer text-sm font-medium text-slate-800">{term('Contract value history')}</summary>
      <ol className="mt-3 space-y-4">{record.contractValues.map(value => <li key={value.id} className="border-t border-slate-100 pt-4 text-sm first:border-0 first:pt-0">
        <dl className="grid gap-3 sm:grid-cols-2"><div><dt className="text-slate-500">{term('Previous value')}</dt><dd className="mt-1 font-semibold"><Money amount={value.previousAmount} currency={value.currency}/></dd></div><div><dt className="text-slate-500">{term('Actual contract value')}</dt><dd className="mt-1 font-semibold"><Money amount={value.amount} currency={value.currency}/></dd></div></dl>
        <p className="mt-2 text-slate-600" dir="auto">{term('Recorded by')}: {value.recordedByName || term('Finance employee')} · <time dateTime={value.recordedAt}>{formatDateTime(value.recordedAt)}</time></p>
        {value.note && <p className="mt-2 whitespace-pre-wrap break-words text-slate-700" dir="auto">{value.note}</p>}
      </li>)}</ol>
    </details>}
  </section>;
}

function Receipt({ receipt }: { receipt: FinanceReceipt }) {
  const { term, formatDateTime } = useI18n();
  return <section aria-label={term('First payment receipt')} className="rounded-lg border border-green-200 bg-green-50 p-5">
    <h3 className="font-semibold text-green-900">{term('First payment confirmed')}</h3>
    <p className="mt-2 text-sm leading-6 text-green-900">{term('The project has been sent to Operations.')}</p>
    <dl className="mt-5 grid gap-4 text-sm sm:grid-cols-3">
      <div><dt className="text-green-800">{term('Amount received')}</dt><dd className="mt-1 break-words font-semibold text-green-950"><Money amount={receipt.amount} currency={receipt.currency}/></dd></div>
      <div><dt className="text-green-800">{term('Confirmed by')}</dt><dd className="mt-1 break-words font-medium text-green-950">{receipt.confirmedByName || term('Finance employee')}</dd></div>
      <div><dt className="text-green-800">{term('Confirmed on')}</dt><dd className="mt-1 font-medium text-green-950"><time dateTime={receipt.confirmedAt}>{formatDateTime(receipt.confirmedAt)}</time></dd></div>
    </dl>
  </section>;
}

function PaymentEditForm({ payment, project, onCancel, onSaved }: { payment: FinancePayment; project: FinanceProjectSummary; onCancel: () => void; onSaved: () => void }) {
  const { term, errorMessage } = useI18n();
  const [original] = useState(payment);
  const [revision] = useState(project.revision);
  const [amount, setAmount] = useState(String(payment.amount));
  const [note, setNote] = useState(payment.note ?? '');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submitting = useRef(false);
  const editId = useRef<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const errorSummary = useRef<HTMLParagraphElement>(null);
  useEffect(() => { input.current?.focus(); }, []);

  function draftChanged() {
    setConfirmed(false); setError(''); editId.current = null;
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const value = financePaymentAmount(amount);
    if (!value) { setError('Enter a payment amount greater than zero with no more than two decimal places.'); input.current?.focus(); return; }
    if (!confirmed) { setError('Confirm that the corrected amount is the payment actually received.'); errorSummary.current?.focus(); return; }
    submitting.current = true; setBusy(true); setError('');
    editId.current ??= crypto.randomUUID();
    try {
      await api<{ ok: true; payment: FinancePayment }>('/api/finance/payments', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId: project.id, paymentId: original.id, revision, editRevision: original.editRevision ?? 0,
          editId: editId.current, amount: value, note: note.trim() || null, confirmed: true }),
      });
      onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save the payment correction.');
      requestAnimationFrame(() => errorSummary.current?.focus());
    } finally { submitting.current = false; setBusy(false); }
  }

  return <form onSubmit={event => void save(event)} aria-label={term('Edit payment')} className="mt-4 max-w-xl rounded-lg border border-blue-200 bg-blue-50/50 p-4" noValidate>
    <h4 className="font-semibold text-slate-950">{term('Edit payment')}</h4>
    <p className="mt-2 text-sm leading-6 text-slate-600">{term('Correct the recorded amount or note. The original values remain in payment history.')}</p>
    <p ref={errorSummary} tabIndex={-1} role={error ? 'alert' : undefined} className={error ? 'mt-3 text-sm font-medium text-red-800' : 'sr-only'}>{error ? errorMessage(error) : ''}</p>
    <label htmlFor={`edit-payment-amount-${payment.id}`} className="mt-4 block text-sm font-medium text-slate-800">{term('Amount received')} · <bdi>{payment.currency}</bdi></label>
    <input ref={input} id={`edit-payment-amount-${payment.id}`} className={field} type="text" inputMode="decimal" autoComplete="off" dir="ltr" maxLength={18} value={amount} disabled={busy}
      onChange={event => { setAmount(event.target.value); draftChanged(); }}/>
    <label htmlFor={`edit-payment-note-${payment.id}`} className="mt-4 block text-sm font-medium text-slate-800">{term('Payment note')} · {term('Optional')}</label>
    <textarea id={`edit-payment-note-${payment.id}`} className={field} rows={2} maxLength={2000} dir="auto" value={note} disabled={busy}
      onChange={event => { setNote(event.target.value); draftChanged(); }}/>
    <label className="mt-4 flex min-h-12 cursor-pointer items-start gap-3 text-sm leading-6 text-slate-800">
      <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-blue-700" checked={confirmed} disabled={busy} onChange={event => { setConfirmed(event.target.checked); setError(''); }}/>
      <span>{term('I confirm that this corrected amount is the payment actually received.')}</span>
    </label>
    <div className="mt-4 flex flex-wrap gap-3"><button type="submit" className={`${button} w-full sm:w-auto`} disabled={busy || !confirmed}>{term(busy ? 'Saving payment changes…' : 'Save payment changes')}</button><button type="button" className={`${secondary} w-full sm:w-auto`} disabled={busy} onClick={onCancel}>{term('Cancel')}</button></div>
  </form>;
}

function PaymentHistoryItem({ payment, project, canEdit, onSaved }: { payment: FinancePayment; project: FinanceProjectSummary; canEdit: boolean; onSaved: () => void }) {
  const { term, formatDateTime } = useI18n();
  const [editing, setEditing] = useState(false);
  const editButton = useRef<HTMLButtonElement>(null);
  function closeEditor() {
    setEditing(false);
    requestAnimationFrame(() => editButton.current?.focus());
  }
  return <li className="p-4">
    <div className="flex flex-wrap items-start justify-between gap-2"><span className="font-semibold"><Money amount={payment.amount} currency={payment.currency}/></span><time className="text-sm text-slate-600" dateTime={payment.confirmedAt}>{formatDateTime(payment.confirmedAt)}</time></div>
    <p className="mt-2 text-sm text-slate-600" dir="auto">{term('Confirmed by')}: {payment.confirmedByName || term('Finance employee')}</p>
    {payment.note && <p className="mt-2 whitespace-pre-wrap break-words text-sm text-slate-700" dir="auto">{payment.note}</p>}
    {payment.editedAt && <p className="mt-2 text-sm text-slate-600" dir="auto">{term('Edited by')}: {payment.editedByName || term('Finance employee')} · <time dateTime={payment.editedAt}>{formatDateTime(payment.editedAt)}</time></p>}
    {!!payment.edits?.length && <details className="mt-3 rounded-md border border-slate-200 bg-slate-50 p-3">
      <summary className="cursor-pointer text-sm font-medium text-slate-800">{term('Payment correction history')}</summary>
      <ol className="mt-3 space-y-3">{payment.edits.map(edit => <li key={edit.id} className="border-t border-slate-200 pt-3 text-sm first:border-0 first:pt-0">
        <dl className="grid gap-3 sm:grid-cols-2"><div><dt className="text-slate-600">{term('Previous amount')}</dt><dd className="mt-1 font-semibold"><Money amount={edit.previousAmount} currency={payment.currency}/></dd></div><div><dt className="text-slate-600">{term('Corrected amount')}</dt><dd className="mt-1 font-semibold"><Money amount={edit.amount} currency={payment.currency}/></dd></div></dl>
        <p className="mt-2 text-slate-600" dir="auto">{term('Edited by')}: {edit.editedByName || term('Finance employee')} · <time dateTime={edit.editedAt}>{formatDateTime(edit.editedAt)}</time></p>
        {(edit.previousNote || edit.note) && <><p className="mt-2 whitespace-pre-wrap break-words text-slate-600" dir="auto">{term('Previous note')}: {edit.previousNote || term('Not recorded')}</p><p className="mt-2 whitespace-pre-wrap break-words text-slate-700" dir="auto">{term('Revised note')}: {edit.note || term('Not recorded')}</p></>}
      </li>)}</ol>
    </details>}
    {canEdit && !editing && <button ref={editButton} type="button" className={`${secondary} mt-3 w-full sm:w-auto`} onClick={() => setEditing(true)}>{term('Edit payment')}</button>}
    {canEdit && editing && <PaymentEditForm payment={payment} project={project} onCancel={closeEditor} onSaved={() => { closeEditor(); onSaved(); }}/>}
  </li>;
}

function PaymentHistory({ payments, project, canEdit, onSaved }: { payments: FinancePayment[]; project: FinanceProjectSummary; canEdit: boolean; onSaved: () => void }) {
  const { term } = useI18n();
  return <section className="mt-6" aria-label={term('Payment history')}>
    <h3 className="font-semibold text-slate-950">{term('Payment history')}</h3>
    {!payments.length ? <p className="mt-3 text-sm text-slate-600">{term('No payments have been recorded.')}</p> : <ol className="mt-3 divide-y divide-slate-200 rounded-lg border border-slate-200">{payments.map(payment => <PaymentHistoryItem key={payment.id} payment={payment} project={project} canEdit={canEdit} onSaved={onSaved}/>)}</ol>}
  </section>;
}

function AdditionalPayment({ project, onSaved }: { project: FinanceProjectSummary; onSaved: () => void }) {
  const { term, errorMessage } = useI18n();
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const paymentId = useRef<string | null>(null);
  const submitting = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  async function save(event: FormEvent) {
    event.preventDefault();
    if (submitting.current) return;
    const value = financePaymentAmount(amount);
    if (!value) { setError('Enter a payment amount greater than zero with no more than two decimal places.'); input.current?.focus(); return; }
    if (!confirmed) { setError('Confirm that this payment has actually been received.'); return; }
    submitting.current = true; setBusy(true); setError('');
    paymentId.current ??= crypto.randomUUID();
    try {
      await api('/api/finance/payments', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ projectId: project.id, revision: project.revision, paymentId: paymentId.current, amount: value, note: note.trim() || null, confirmed: true }) });
      paymentId.current = null; setAmount(''); setNote(''); setConfirmed(false); onSaved();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to record the payment.'); }
    finally { submitting.current = false; setBusy(false); }
  }
  return <section className="mt-6 rounded-lg border border-blue-200 bg-blue-50/50 p-5" aria-label={term('Record another payment')}>
    <h3 className="font-semibold text-slate-950">{term('Record another payment')}</h3>
    <p className="mt-2 text-sm leading-6 text-slate-600">{term('Record each amount actually received. Payments may exceed the actual contract value; the excess is shown as an overpayment.')}</p>
    <form onSubmit={event => void save(event)} className="mt-4 max-w-xl" noValidate>
      {error && <p role="alert" className="mb-4 text-sm font-medium text-red-800">{errorMessage(error)}</p>}
      <label className="block text-sm font-medium text-slate-800" htmlFor={`payment-amount-${project.id}`}>{term('Amount received')} · <bdi>{project.currency}</bdi></label>
      <input ref={input} id={`payment-amount-${project.id}`} className={field} type="text" inputMode="decimal" dir="ltr" autoComplete="off" maxLength={18} value={amount} disabled={busy} onChange={event => { setAmount(event.target.value); setConfirmed(false); }}/>
      <label className="mt-4 block text-sm font-medium text-slate-800" htmlFor={`payment-note-${project.id}`}>{term('Payment note')} · {term('Optional')}</label>
      <textarea id={`payment-note-${project.id}`} className={field} maxLength={2000} rows={2} dir="auto" value={note} disabled={busy} onChange={event => setNote(event.target.value)}/>
      <label className="mt-4 flex min-h-12 cursor-pointer items-start gap-3 text-sm font-medium text-slate-800"><input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-blue-700" checked={confirmed} disabled={busy} onChange={event => setConfirmed(event.target.checked)}/><span>{term('I confirm that this payment has actually been received.')}</span></label>
      <button type="submit" disabled={busy || !confirmed} className={`${button} mt-4 w-full sm:w-auto`}>{term(busy ? 'Recording payment…' : 'Record payment')}</button>
    </form>
  </section>;
}

function PaymentException({ exception, receipt }: { exception: FinancePaymentException; receipt: FinanceReceipt | null }) {
  const { term, formatDateTime } = useI18n();
  return <section aria-label={term('Payment exception record')} className="rounded-lg border border-amber-200 bg-amber-50 p-5">
    <h3 className="font-semibold text-amber-950">{term(receipt ? 'Payment exception recorded' : 'Payment deferred by exception')}</h3>
    <p className="mt-2 text-sm leading-6 text-amber-950">{term(receipt ? 'The actual first payment is recorded above. This project was sent to Operations with the authorized payment exception below.' : 'The project has been sent to Operations with its first payment deferred. No payment is recorded as received.')}</p>
    <dl className="mt-5 grid gap-4 text-sm sm:grid-cols-3">
      <div><dt className="text-amber-900">{term('Authorized by')}</dt><dd className="mt-1 break-words font-semibold text-amber-950" dir="auto">{exception.authorizedByName}<span className="mt-1 block font-normal">{term(exception.authorizedByRole)}</span></dd></div>
      <div><dt className="text-amber-900">{term('Recorded by')}</dt><dd className="mt-1 break-words font-medium text-amber-950" dir="auto">{exception.recordedByName || term('Finance employee')}</dd></div>
      <div><dt className="text-amber-900">{term('Recorded on')}</dt><dd className="mt-1 font-medium text-amber-950"><time dateTime={exception.recordedAt}>{formatDateTime(exception.recordedAt)}</time></dd></div>
    </dl>
    {exception.note && <div className="mt-5 border-t border-amber-200 pt-4 text-sm text-amber-950"><h4 className="font-medium">{term('Exception note')}</h4><p className="mt-2 whitespace-pre-wrap break-words leading-6" dir="auto">{exception.note}</p></div>}
  </section>;
}

function ExceptionRequest({ request }: { request: FinanceExceptionRequest }) {
  const { term, formatDateTime } = useI18n();
  const pending = request.status === 'pending';
  return <section aria-label={term(pending ? 'Exception awaiting approval' : 'Rejected payment exception')} className="rounded-lg border border-amber-200 bg-amber-50 p-5">
    <h3 className="font-semibold text-amber-950">{term(pending ? 'Exception awaiting approval' : 'Rejected payment exception')}</h3>
    <p className="mt-2 text-sm leading-6 text-amber-950">{term(pending ? 'This project stays in Finance until the selected person approves the exception.' : 'The exception was rejected. Review the decision before recording a payment or submitting another request.')}</p>
    <dl className="mt-5 grid gap-4 text-sm sm:grid-cols-3">
      <div><dt className="text-amber-900">{term('Exception from')}</dt><dd className="mt-1 break-words font-semibold text-amber-950" dir="auto">{request.authorizedByName}<span className="mt-1 block font-normal">{term(request.authorizedByRole)}</span></dd></div>
      <div><dt className="text-amber-900">{term('Submitted by')}</dt><dd className="mt-1 break-words font-medium text-amber-950" dir="auto">{request.recordedByName || term('Finance employee')}</dd></div>
      <div><dt className="text-amber-900">{term('Submitted on')}</dt><dd className="mt-1 font-medium text-amber-950"><time dateTime={request.recordedAt}>{formatDateTime(request.recordedAt)}</time></dd></div>
      <div><dt className="text-amber-900">{term('Amount submitted for review')}</dt><dd className="mt-1 break-words font-semibold text-amber-950"><Money amount={request.amount} currency={request.currency}/></dd></div>
    </dl>
    {request.note && <div className="mt-5 border-t border-amber-200 pt-4 text-sm text-amber-950"><h4 className="font-medium">{term('Exception note')}</h4><p className="mt-2 whitespace-pre-wrap break-words leading-6" dir="auto">{request.note}</p></div>}
    {request.decisionNote && <div className="mt-5 border-t border-amber-200 pt-4 text-sm text-amber-950"><h4 className="font-medium">{term('Decision note')}</h4><p className="mt-2 whitespace-pre-wrap break-words leading-6" dir="auto">{request.decisionNote}</p></div>}
  </section>;
}

function updatedProject(project: FinanceProjectSummary, result: FinanceConfirmation): FinanceProjectSummary {
  if ('finalConfirmation' in result) return { ...project, finalConfirmation: result.finalConfirmation, status: 'final_payment_confirmed', revision: result.finalConfirmation.revision + 1 };
  if ('request' in result) return { ...project, exceptionRequest: result.request, status: 'exception_pending' };
  if ('exception' in result) return { ...project, receipt: result.receipt ?? null, exception: result.exception, status: result.receipt ? 'received' : 'payment_deferred', acceptedAt: result.exception.recordedAt, revision: result.exception.revision };
  return { ...project, receipt: result.receipt, status: 'received', acceptedAt: result.receipt.confirmedAt, revision: result.receipt.revision };
}

function FinalPaymentReview({ record, onSaved }: { record: FinanceProjectData; onSaved: (result: FinanceConfirmation) => void }) {
  const { term, formatDateTime } = useI18n();
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submitting = useRef(false);
  const completion = record.finalReview;
  const saved = record.finalConfirmation;
  if (!completion) return null;

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || !confirmed || !record.canConfirmFinalPayment) return;
    submitting.current = true; setBusy(true); setError('');
    try {
      const result = await api<{ ok: true; finalConfirmation: FinanceFinalPaymentConfirmation }>('/api/finance/final-payment', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId: record.project.id, revision: record.project.revision, confirmed: true }),
      });
      onSaved(result);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to confirm the final payment.'); }
    finally { submitting.current = false; setBusy(false); }
  }

  return <section aria-label={term('Final payment review')} className={`mb-6 rounded-lg border p-5 ${saved ? 'border-green-200 bg-green-50' : 'border-amber-200 bg-amber-50'}`}>
    <h3 className="text-lg font-semibold text-slate-950">{term(saved ? 'Final payment confirmed' : 'Final payment review')}</h3>
    <p className="mt-2 text-sm leading-6 text-slate-700">{term('Operations completed this project and returned it to Finance for final payment confirmation.')}</p>
    <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-2">
      <div><dt className="text-slate-600">{term('Work completed by')}</dt><dd className="mt-1 font-semibold" dir="auto">{completion.completedByName || term('Operations')}</dd></div>
      <div><dt className="text-slate-600">{term('Work completed on')}</dt><dd className="mt-1"><time dateTime={completion.completedAt}>{formatDateTime(completion.completedAt)}</time></dd></div>
      {saved && <>
        <div><dt className="text-slate-600">{term('Confirmed by')}</dt><dd className="mt-1 font-semibold" dir="auto">{saved.confirmedByName || term('Finance employee')}</dd></div>
        <div><dt className="text-slate-600">{term('Confirmed on')}</dt><dd className="mt-1"><time dateTime={saved.confirmedAt}>{formatDateTime(saved.confirmedAt)}</time></dd></div>
        <div><dt className="text-slate-600">{term('Paid total at final confirmation')}</dt><dd className="mt-1 font-semibold"><Money amount={saved.totalPaid} currency={saved.currency}/></dd></div>
      </>}
    </dl>
    {!saved && <form onSubmit={event => void confirm(event)} className="mt-5 max-w-xl" noValidate>
      <Notice error={error}/>
      {!record.canConfirmFinalPayment && <p className="mb-3 text-sm leading-6 text-amber-950">{term(!record.project.actualContractValue
        ? 'Save the actual contract value before confirming the final payment.' : (record.project.balance?.remainingAmount ?? 0) > 0
          ? 'Record the remaining balance before confirming the final payment.' : 'Resolve pending contract changes and payment exceptions before confirming the final payment.')}</p>}
      <label className="flex min-h-12 cursor-pointer items-start gap-3 text-sm leading-6 text-slate-800">
        <input type="checkbox" name="finalPaymentConfirmed" checked={confirmed} disabled={busy || !record.canConfirmFinalPayment} onChange={event => { setConfirmed(event.target.checked); setError(''); }} className="mt-1 h-5 w-5 shrink-0 accent-blue-700"/>
        <span>{term('I confirm that all payments due for this project have been received.')}</span>
      </label>
      <button type="submit" disabled={busy || !confirmed || !record.canConfirmFinalPayment} className={`${button} mt-4 w-full sm:w-auto`}>{term(busy ? 'Confirming final payment…' : 'Confirm final payment')}</button>
    </form>}
  </section>;
}

function PaymentConfirmation({ project, approvers, onSaved }: { project: FinanceProjectSummary; approvers: FinanceExceptionApprover[]; onSaved: (result: FinanceConfirmation) => void }) {
  const { term, errorMessage } = useI18n();
  const [amount, setAmount] = useState('');
  const [exception, setException] = useState(false);
  const [authorizedBy, setAuthorizedBy] = useState('');
  const [note, setNote] = useState('');
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [amountError, setAmountError] = useState('');
  const [approverError, setApproverError] = useState('');
  const [error, setError] = useState('');
  const amountInput = useRef<HTMLInputElement>(null);
  const approverInput = useRef<HTMLSelectElement>(null);
  const errorSummary = useRef<HTMLDivElement>(null);
  const submitting = useRef(false);

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    setError('');
    const value = exception ? financeExceptionPaymentAmount(amount) : financePaymentAmount(amount);
    const invalid = value === null ? exception ? 'Enter a valid amount received, or leave it blank when no payment was received.' : 'Enter a payment amount greater than zero with no more than two decimal places.' : '';
    if (invalid) { setAmountError(invalid); amountInput.current?.focus(); return; }
    setAmountError('');
    if (exception) {
      if (!approvers.some(approver => approver.id === authorizedBy)) {
        setApproverError('Choose the person who authorized this payment exception.'); approverInput.current?.focus(); return;
      }
      setApproverError('');
    }
    if (!consent) { setError(exception ? 'Confirm that the selected person authorized this payment exception.' : 'Confirm that the first payment has actually been received.'); errorSummary.current?.focus(); return; }
    submitting.current = true; setBusy(true);
    try {
      const result = await api<({ ok: true } & FinanceConfirmation)>('/api/finance', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId: project.id, revision: project.revision, ...(exception ? { exception: true, authorizedBy, note: note.trim() || null, ...(Number(value) > 0 ? { amount: value } : {}) } : { amount: value }), confirmed: true }),
      });
      onSaved(result);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : exception ? 'Unable to save the payment exception.' : 'Unable to confirm the first payment.');
      requestAnimationFrame(() => errorSummary.current?.focus());
    } finally { submitting.current = false; setBusy(false); }
  }

  return <section className="rounded-lg border border-blue-200 bg-blue-50/50 p-5 sm:p-6" aria-label={term('Confirm first payment')}>
    <h3 className="text-lg font-semibold text-slate-950">{term(exception ? 'Record payment exception' : 'Confirm first payment')}</h3>
    <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600">{term('Enter any amount actually received, even if it exceeds the actual contract value. An authorized exception sends this project to Operations even if no payment was received.')}</p>
    <form onSubmit={event => void confirm(event)} className="mt-5 max-w-xl" noValidate>
      <div ref={errorSummary} tabIndex={-1} className="rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700">
        <Notice error={error}/>
      </div>
      <label className="mb-5 flex min-h-12 cursor-pointer items-center gap-3 text-sm font-semibold text-slate-800">
        <input type="checkbox" name="exception" checked={exception} disabled={busy} aria-describedby={exception ? `finance-exception-hint-${project.id}` : undefined} onChange={event => { setException(event.target.checked); setConsent(false); setAmountError(''); setApproverError(''); setError(''); }} className="h-5 w-5 shrink-0 accent-blue-700"/>
        <span>{term('Exception')}</span>
      </label>
      {exception && <p id={`finance-exception-hint-${project.id}`} className="mb-4 rounded-md border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-950">{term('Record an authorized payment exception and send this project to Operations. Enter any amount actually received; the remaining payment stays due.')}</p>}
      <label htmlFor={`finance-amount-${project.id}`} className="block text-sm font-medium text-slate-800">{term('First payment amount')} · <bdi>{project.currency}</bdi></label>
      <input ref={amountInput} id={`finance-amount-${project.id}`} name="amount" type="text" inputMode="decimal" autoComplete="off"
        required={!exception} maxLength={18} dir="ltr" value={amount} disabled={busy} placeholder="0.00"
        aria-invalid={!!amountError} aria-describedby={`finance-amount-hint-${project.id}${amountError ? ` finance-amount-error-${project.id}` : ''}`}
        onChange={event => { setAmount(event.target.value); setAmountError(''); setError(''); setConsent(false); }} className={`${field} max-w-sm tabular-nums disabled:bg-slate-100`}/>
      <p id={`finance-amount-hint-${project.id}`} className="mt-2 text-xs leading-5 text-slate-600">{term(exception ? 'Enter the amount actually received. Leave blank or enter zero if no payment was received.' : 'Use digits and a decimal point, for example 250000 or 250000.50.')}</p>
      {amountError && <p id={`finance-amount-error-${project.id}`} role="alert" className="mt-2 text-sm font-medium text-red-800">{errorMessage(amountError)}</p>}
      {exception && <div className="mt-5">
        <label htmlFor={`finance-authorizer-${project.id}`} className="block text-sm font-medium text-slate-800">{term('Exception from')} · {term('Required')}</label>
        <select ref={approverInput} id={`finance-authorizer-${project.id}`} name="authorizedBy" value={authorizedBy} disabled={busy} required
          aria-invalid={!!approverError} aria-describedby={`finance-authorizer-hint-${project.id}${approverError ? ` finance-authorizer-error-${project.id}` : ''}`} className={`${field} disabled:bg-slate-100`}
          onChange={event => { setAuthorizedBy(event.target.value); setConsent(false); setApproverError(''); setError(''); }}>
          <option value="">{term('Choose who authorized the exception')}</option>
          {approvers.map(approver => <option key={approver.id} value={approver.id}>{approver.name} · {term(approver.role)}</option>)}
        </select>
        <p id={`finance-authorizer-hint-${project.id}`} className="mt-2 text-xs leading-5 text-slate-600">{term('Choose the Sales Director, CFO or Company Owner who authorized the exception.')}</p>
        {approverError && <p id={`finance-authorizer-error-${project.id}`} role="alert" className="mt-2 text-sm font-medium text-red-800">{errorMessage(approverError)}</p>}
        {!approvers.length && <p className="mt-3 text-sm leading-6 text-amber-950">{term('No eligible authorizer is available. Ask Admin to review the leadership accounts.')}</p>}
        {authorizedBy && <div className="mt-5">
          <label htmlFor={`finance-exception-note-${project.id}`} className="block text-sm font-medium text-slate-800">{term('Exception note')} · {term('Optional')}</label>
          <textarea id={`finance-exception-note-${project.id}`} name="note" value={note} onChange={event => setNote(event.target.value)} maxLength={2000} rows={3} disabled={busy} dir="auto" aria-describedby={`finance-exception-note-hint-${project.id}`} className={`${field} resize-y disabled:bg-slate-100`}/>
          <p id={`finance-exception-note-hint-${project.id}`} className="mt-2 text-xs leading-5 text-slate-600">{term('Add any details about the authorized payment exception. Maximum 2,000 characters.')}</p>
        </div>}
      </div>}
      <label className="mt-5 flex min-h-12 cursor-pointer items-start gap-3 rounded-md py-2 text-sm leading-6 text-slate-800">
        <input type="checkbox" name="received" checked={consent} disabled={busy} onChange={event => { setConsent(event.target.checked); setError(''); }} className="mt-1 h-5 w-5 shrink-0 accent-blue-700"/>
        <span>{term(exception ? 'I confirm that the amount entered is what was actually received and that the selected person authorized this payment exception.' : 'I confirm that the first payment entered above has actually been received.')}</span>
      </label>
      <button type="submit" disabled={busy || !consent || (exception && !approvers.length)} className={`${button} mt-4 w-full sm:w-auto`}>{term(exception ? busy ? 'Saving exception…' : 'Save exception & send to Operations' : busy ? 'Confirming payment…' : 'Confirm payment & send to Operations')}</button>
      <p className="mt-3 text-xs leading-5 text-slate-600">{term(exception ? 'Your name, the authorizer, amount and note are saved. Only money actually received is recorded as a payment.' : 'Recorded payments can be corrected in Payment history. Every change is saved in the audit trail.')}</p>
    </form>
  </section>;
}

function FinanceProject({ projectId, onClose, onConfirmed, onPaymentRecorded }: { projectId: string; onClose: () => void; onConfirmed: (result: FinanceConfirmation) => void; onPaymentRecorded: () => void }) {
  const { term, formatDateTime } = useI18n();
  const endpoint = `/api/finance?projectId=${encodeURIComponent(projectId)}`;
  const { data, setData, error, loading, reload } = useResource<FinanceProjectData>(endpoint);
  const record = error ? null : data;
  const paymentReceipt = record?.receipt ?? record?.payments?.[0] ?? null;
  const payment = { status: paymentReceipt ? 'confirmed' as const : 'unconfirmed' as const, receipt: paymentReceipt, totalPaid: record?.project.balance?.totalPaid, paymentCount: record?.payments?.length, effectiveContractNumber: record?.contract.number };
  const [preview, setPreview] = useState(false);
  const [editingValue, setEditingValue] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (record?.project.id) heading.current?.focus(); }, [record?.project.id]);

  function saved(result: FinanceConfirmation) {
    setData(current => current ? {
      ...current, canConfirm: false, project: updatedProject(current.project, result),
      ...('finalConfirmation' in result ? { finalConfirmation: result.finalConfirmation, canConfirmFinalPayment: false }
        : 'request' in result ? { exceptionRequest: result.request } : 'exception' in result ? { receipt: result.receipt ?? null, exception: result.exception } : { receipt: result.receipt }),
    } : current);
    onConfirmed(result);
    void reload().catch(() => {});
  }

  async function contractValueSaved() {
    await reload();
    setEditingValue(false);
    onPaymentRecorded();
  }

  return <section id="finance-project-detail" data-finance-unpaid-contract={record && !record.canPrint ? '' : undefined} aria-label={term('Finance contract review')} className={`${card} mt-6 scroll-mt-5`}>
    {record && !record.canPrint && <style>{'@media print { body:has([data-finance-unpaid-contract]) { display: none !important; } }'}</style>}
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3 print:hidden">
      <h2 ref={heading} tabIndex={-1} className="min-w-0 break-words text-xl font-semibold text-slate-950 outline-none">{term(record?.finalReview ? 'Contract & final payment' : 'Contract & first payment')}</h2>
      <div className="flex flex-wrap gap-2"><button type="button" className={secondary} disabled={loading} onClick={() => void reload().catch(() => {})}>{term('Refresh records')}</button><button type="button" className={secondary} onClick={onClose}>{term('Close review')}</button></div>
    </div>
    <Notice error={error}/>
    {loading && !record ? <p role="status" className="text-sm text-slate-600">{term('Loading finance contract…')}</p> : record && <>
      <div className="mb-6 border-b border-slate-100 pb-6">
        <p className="break-words text-sm font-semibold text-blue-700"><bdi>{record.project.contractNumber}</bdi></p>
        <h3 className="mt-2 break-words text-lg font-semibold" dir="auto">{record.project.project_name}</h3>
        <p className="mt-1 break-words text-sm text-slate-500"><bdi>{record.project.project_number}</bdi></p>
        <dl className="mt-5 grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <div><dt className="text-slate-500">{term('Client name')}</dt><dd className="mt-1 break-words font-medium" dir="auto">{record.project.clientName || term('Not recorded')}</dd></div>
          <div><dt className="text-slate-500">{term('Branch')}</dt><dd className="mt-1 font-medium">{term(record.project.branch || 'Not assigned')}</dd></div>
          <div><dt className="text-slate-500">{term('Signed contract value')}</dt><dd className="mt-1 break-words font-semibold"><Money amount={record.project.contractTotal} currency={record.project.currency}/></dd></div>
          <div><dt className="text-slate-500">{term('Signed on')}</dt><dd className="mt-1"><time dateTime={record.project.signedAt}>{formatDateTime(record.project.signedAt)}</time></dd></div>
        </dl>
        {record.project.balance && <dl className="mt-5 grid gap-4 border-t border-slate-100 pt-5 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <div><dt className="text-slate-500">{term('Signed contract additions')}</dt><dd className="mt-1 font-semibold"><Money amount={record.project.balance.addedCost} currency={record.project.currency}/></dd></div>
          <div><dt className="text-slate-500">{term('Total paid')}</dt><dd className="mt-1 font-semibold text-green-800"><Money amount={record.project.balance.totalPaid} currency={record.project.currency}/></dd></div>
          <RemainingBalance project={record.project}/>
          <div><dt className="text-slate-500">{term('Scheduled installments')}</dt><dd className="mt-1 font-semibold">{record.project.balance.installmentCount}</dd></div>
        </dl>}
        {!!record.project.balance?.pendingAddedCost && <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">{term('Additional charges awaiting client signature')}: <Money amount={record.project.balance.pendingAddedCost} currency={record.project.currency}/></p>}
      </div>
      <ActualContractValue key={`value:${projectId}:${record.project.revision}:${record.project.actualContractValue?.id ?? ''}`} record={record} editing={editingValue} onEdit={() => setEditingValue(true)} onCancel={() => setEditingValue(false)} onSaved={contractValueSaved}/>
      {!record.project.actualContractValue && <p className="mb-6 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-950">{term('Save the actual contract value before recording a payment.')}</p>}
      {record.finalReview && !editingValue && <FinalPaymentReview key={`final:${projectId}:${record.project.revision}:${record.project.balance?.totalPaid}`} record={record} onSaved={saved}/>}
      {record.exceptionRequest?.status === 'pending' ? <ExceptionRequest request={record.exceptionRequest}/> : record.receipt || record.exception ? <div className="space-y-4">{record.receipt && <Receipt receipt={record.receipt}/>} {record.exception && <PaymentException exception={record.exception} receipt={record.receipt}/>}</div> : record.finalReview ? null : record.project.status === 'already_in_operations'
        ? <div className="rounded-lg border border-slate-200 bg-slate-50 p-5 text-sm leading-6 text-slate-700"><h3 className="font-semibold">{term('Already in Operations')}</h3><p className="mt-2">{term('This project entered Operations before first-payment confirmation was introduced. No first-payment receipt is recorded here.')}</p></div>
        : !record.project.actualContractValue || editingValue ? null
        : record.canConfirm && record.project.currency ? <div className="space-y-4">{record.exceptionRequest?.status === 'rejected' && <ExceptionRequest request={record.exceptionRequest}/>}<PaymentConfirmation key={`${projectId}:${record.project.revision}`} project={record.project} approvers={record.approvers ?? []} onSaved={saved}/></div>
          : <p className="rounded-lg border border-amber-200 bg-amber-50 p-5 text-sm leading-6 text-amber-900">{term('This contract cannot receive a payment confirmation. Refresh the records or ask Admin to review the signed contract.')}</p>}
      <PaymentHistory payments={record.payments ?? []} project={record.project} canEdit={record.canEditPayments === true && !editingValue} onSaved={() => { void reload().catch(() => {}); onPaymentRecorded(); }}/>
      {record.canRecordPayment && record.project.actualContractValue && !editingValue && <AdditionalPayment key={`payment:${projectId}:${record.project.revision}:${record.project.balance?.totalPaid}`} project={record.project} onSaved={() => { void reload().catch(() => {}); onPaymentRecorded(); }}/>}
      <section className="mt-6 border-t border-slate-100 pt-5">
        <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
          <button type="button" className={secondary} aria-expanded={preview} aria-controls={`finance-contract-${projectId}`} onClick={() => setPreview(current => !current)}>{term(preview ? 'Hide signed contract' : 'View signed contract')}</button>
          {record.canPrint && <FinanceContractPrintButton contract={record.contract} signedAt={record.project.signedAt} evidence={record.signedEvidence} payment={payment}/>}
          {record.canPrint && record.signedCopyAvailable && <a href={`${endpoint}&download=signed`} className={`${secondary} inline-flex items-center`}>{term('Download signed copy')}</a>}
        </div>
        {!record.canPrint && <p className="mt-3 text-sm leading-6 text-amber-900">{term('Finance must confirm a payment before printing or downloading the contract.')}</p>}
        {preview && <div id={`finance-contract-${projectId}`} className="mt-5 min-w-0 overflow-x-auto"><Suspense fallback={<p role="status" className="text-sm text-slate-600">{term('Loading contract…')}</p>}><SavedContract contract={record.contract} signedAt={record.project.signedAt} evidence={record.signedEvidence} payment={payment}/></Suspense></div>}
      </section>
    </>}
  </section>;
}

export function FinanceWorkspace({ initialProjectId = null }: { initialProjectId?: string | null }) {
  const { term, formatNumber } = useI18n();
  const { data, setData, error, loading, reload } = useResource<FinanceQueueData>('/api/finance');
  const report = error ? null : data;
  const [search, setSearch] = useNavigationState('finance.search', '');
  const [status, setStatus] = useNavigationState<Status>('finance.status', 'action_required');
  const [selected, setSelected] = useNavigationState<string | null>('finance.project', initialProjectId);
  const [page, setPage] = useNavigationState('finance.page', 1);
  const queueButtons = useRef<Record<string, HTMLButtonElement | null>>({});
  const projects = report?.projects ?? [];
  const query = search.trim().toLocaleLowerCase();
  const matches = projects.filter(project => (status === 'all' || (status === 'action_required' ? ['awaiting_payment', 'awaiting_final_payment'].includes(project.status) : project.status === status)) && (!query || [project.project_name, project.project_number, project.contractNumber, project.clientName, project.branch ?? '', term(project.branch)].some(value => value.toLocaleLowerCase().includes(query))))
    .sort((a, b) => Number(b.status === 'awaiting_final_payment') - Number(a.status === 'awaiting_final_payment'));
  const pageCount = Math.max(1, Math.ceil(matches.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const visible = matches.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  function confirmed(result: FinanceConfirmation) {
    const projectId = 'finalConfirmation' in result ? result.finalConfirmation.projectId : 'request' in result ? result.request.projectId : 'exception' in result ? result.exception.projectId : result.receipt.projectId;
    setData(current => current ? { ...current, projects: current.projects.map(project => project.id === projectId ? updatedProject(project, result) : project) } : current);
    void reload().catch(() => {});
  }

  return <Workspace title="Finance" description="Review contracts, record project payments and track the remaining balance." action={<button type="button" className={secondary} disabled={loading} onClick={() => void reload().catch(() => {})}>{term('Refresh records')}</button>}>
    <Notice error={error}/>
    {loading && !report ? <p role="status" className={card}>{term('Loading finance records…')}</p> : report && <>
      <section aria-label={term('Finance queue summary')} className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {(['awaiting_payment', 'awaiting_final_payment', 'exception_pending', 'received', 'payment_deferred', 'final_payment_confirmed', 'already_in_operations'] as const).map(value => <button key={value} type="button" aria-pressed={status === value} onClick={() => { setStatus(value); setPage(1); }} className={`min-h-28 rounded-lg border p-5 text-start focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 ${status === value ? 'border-blue-600 bg-blue-50' : 'border-slate-200 bg-white hover:bg-slate-50'}`}>
          <span className="block text-sm font-medium text-slate-600">{term(value === 'received' ? 'First payment received' : value === 'payment_deferred' ? 'Payment deferred by exception' : statusLabels[value])}</span><span className="mt-3 block text-3xl font-semibold tabular-nums text-slate-950">{formatNumber(projects.filter(project => project.status === value).length)}</span>
        </button>)}
      </section>
      <section className={card} aria-label={term('Finance contract queue')}>
        <h2 className="text-lg font-semibold">{term('Signed contracts')}</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <label className="min-w-0 text-sm font-medium text-slate-700">{term('Search finance contracts')}<input type="search" value={search} maxLength={200} dir="auto" placeholder={term('Client, project or contract number')} className={field} onChange={event => { setSearch(event.target.value); setPage(1); }}/></label>
          <label className="text-sm font-medium text-slate-700">{term('Payment status')}<select value={status} className={field} onChange={event => { setStatus(event.target.value as Status); setPage(1); }}><option value="action_required">{term('Action required')}</option><option value="all">{term('All signed contracts')}</option>{Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{term(label)}</option>)}</select></label>
        </div>
        <p role="status" aria-atomic="true" className="mt-4 text-sm text-slate-600">{term('Matching contracts: {count}', { count: formatNumber(matches.length) })}</p>
        {!matches.length ? <p className="mt-5 rounded-md bg-slate-50 p-5 text-sm leading-6 text-slate-600">{term('No contracts match this payment status and search.')}</p> : <div className="mt-5 divide-y divide-slate-100">{visible.map(project => <article key={project.id} data-finance-project={project.id} className="py-5 first:pt-0 last:pb-0">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0"><p className="break-words text-sm font-semibold text-blue-700"><bdi>{project.contractNumber}</bdi></p><h3 className="mt-1 break-words font-semibold text-slate-950" dir="auto">{project.project_name}</h3><p className="mt-1 break-words text-xs text-slate-500"><bdi>{project.project_number}</bdi> · {term(project.branch || 'Not assigned')}</p></div>
            <span className={`max-w-full rounded-md px-3 py-1.5 text-xs font-semibold ${['awaiting_payment', 'awaiting_final_payment', 'exception_pending', 'payment_deferred'].includes(project.status) ? 'bg-amber-50 text-amber-900' : ['received', 'final_payment_confirmed'].includes(project.status) ? 'bg-green-50 text-green-900' : 'bg-slate-100 text-slate-700'}`}>{term(statusLabels[project.status])}</span>
          </div>
          <div className="mt-4 flex flex-wrap items-end justify-between gap-4">
            <dl className="grid min-w-0 gap-x-8 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-4"><div><dt className="text-slate-500">{term('Client name')}</dt><dd className="mt-1 break-words font-medium" dir="auto">{project.clientName || term('Not recorded')}</dd></div><div><dt className="text-slate-500">{term('Signed contract value')}</dt><dd className="mt-1 break-words font-semibold"><Money amount={project.contractTotal} currency={project.currency}/></dd></div><div><dt className="text-slate-500">{term('Actual contract value')}</dt><dd className="mt-1 break-words font-semibold"><Money amount={project.actualContractValue?.amount ?? null} currency={project.currency}/></dd></div>{project.balance && <><div><dt className="text-slate-500">{term('Total paid')}</dt><dd className="mt-1 font-semibold"><Money amount={project.balance.totalPaid} currency={project.currency}/></dd></div><RemainingBalance project={project}/></>}</dl>
            <button ref={node => { queueButtons.current[project.id] = node; }} type="button" aria-expanded={selected === project.id} aria-controls="finance-project-detail" onClick={() => setSelected(project.id)} className={`${secondary} w-full sm:w-auto`}>{term('Review contract & payment')}</button>
          </div>
        </article>)}</div>}
        {pageCount > 1 && <nav aria-label={term('Finance contract pages')} className="mt-5 flex flex-wrap items-center justify-between gap-3"><button type="button" className={secondary} disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>{term('Previous')}</button><p className="text-sm text-slate-600">{term('Page {page} of {pages}', { page: formatNumber(currentPage), pages: formatNumber(pageCount) })}</p><button type="button" className={secondary} disabled={currentPage >= pageCount} onClick={() => setPage(currentPage + 1)}>{term('Next')}</button></nav>}
      </section>
      {selected && <FinanceProject key={selected} projectId={selected} onConfirmed={confirmed} onPaymentRecorded={() => { void reload().catch(() => {}); }} onClose={() => { const previous = selected; setSelected(null); requestAnimationFrame(() => queueButtons.current[previous]?.focus()); }}/>} 
    </>}
  </Workspace>;
}
