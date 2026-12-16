"use client";

import { useRef, useState } from 'react';
import { useI18n } from '@/components/i18n/I18nProvider';
import { api, button, Notice } from './ui';

export function OperationsCompletion({ projectId, revision, onCompleted }: {
  projectId: string;
  revision: number;
  onCompleted: () => void;
}) {
  const { term } = useI18n();
  const [confirmation, setConfirmation] = useState<{ projectId: string; revision: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submitting = useRef(false);
  const consent = confirmation?.projectId === projectId && confirmation.revision === revision;

  async function complete() {
    if (!consent || submitting.current) return;
    submitting.current = true; setBusy(true); setError('');
    try {
      await api('/api/operations', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'complete', projectId, revision, confirmed: true }),
      });
      setConfirmation(null); onCompleted();
    } catch (cause) {
      setConfirmation(null);
      setError(cause instanceof Error ? cause.message : 'Project completion could not be verified. Refresh Operations before trying again.');
    } finally { submitting.current = false; setBusy(false); }
  }

  return <section aria-label={term('Complete project work')} className="rounded-lg border border-blue-200 bg-blue-50/50 p-5">
    <h2 className="text-lg font-semibold text-slate-950">{term('Complete project work')}</h2>
    <p className="mt-2 text-sm leading-6 text-slate-600">{term('Mark this project as completed and send it to Finance for final payment confirmation.')}</p>
    <div className="mt-4"><Notice error={error}/></div>
    <label className="flex min-h-12 cursor-pointer items-start gap-3 text-sm leading-6 text-slate-800">
      <input type="checkbox" checked={consent} disabled={busy} onChange={event => setConfirmation(event.target.checked ? { projectId, revision } : null)} className="mt-1 h-5 w-5 shrink-0 accent-blue-700"/>
      <span>{term('I confirm that all project work is completed and ready for Finance to confirm the final payment.')}</span>
    </label>
    <button type="button" disabled={busy || !consent} onClick={() => void complete()} className={`${button} mt-4 w-full sm:w-auto`}>{term(busy ? 'Sending to Finance…' : 'Completed')}</button>
  </section>;
}
