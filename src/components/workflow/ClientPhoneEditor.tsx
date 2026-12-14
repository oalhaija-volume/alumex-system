'use client';

import { useId, useState } from 'react';
import { useI18n } from '@/components/i18n/I18nProvider';
import { canEditClientPhone, normalizeClientPhone, type ClientPhoneUpdate } from '@/lib/clients/phone';
import type { FieldProject } from '@/lib/offline/types';
import { notifyWorkspaceChanged } from '@/lib/workflow/workspaceEvents';
import { api, button, field, Notice, secondary } from './ui';

export function ClientPhoneEditor({ project, actor, onSaved }: {
  project: FieldProject;
  actor: { id?: string; role: string; branch?: string | null; indoorOwnKarkhProjects?: boolean };
  onSaved: (update: ClientPhoneUpdate) => Promise<void>;
}) {
  const { term, t } = useI18n();
  const id = useId();
  const [editing, setEditing] = useState(false);
  const [mobile, setMobile] = useState('');
  const [expectedMobile, setExpectedMobile] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  // Device workspaces read saved contacts; phone edits require the live record.
  if (!canEditClientPhone(project, actor) || (typeof window !== 'undefined' && window.location.pathname === '/offline')) return null;

  async function save() {
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const payload = normalizeClientPhone({ mobile });
      if (!navigator.onLine) throw new Error('Connect to the internet before changing the client phone number.');
      const result = await api<ClientPhoneUpdate>(`/api/projects/${project.id}/client-phone`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, expectedMobile }),
      });
      await onSaved(result);
      notifyWorkspaceChanged();
      setEditing(false);
      setNotice('Client phone number updated.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to complete this action. Please try again or contact the administrator.');
    } finally { setBusy(false); }
  }

  return <div className="mt-3 text-sm print:hidden">
    {editing ? <form aria-label={term('Edit client phone number')} aria-busy={busy} onSubmit={event => { event.preventDefault(); void save(); }} className="max-w-xl rounded-md border border-slate-200 bg-slate-50 p-4">
      <fieldset disabled={busy} className="min-w-0">
        <label htmlFor={`${id}-mobile`} className="block font-medium text-slate-700">{term('Client phone number')}</label>
        <input id={`${id}-mobile`} name="mobile" type="tel" inputMode="tel" autoComplete="tel" value={mobile} onChange={event => setMobile(event.target.value)} required maxLength={50} dir="ltr" aria-invalid={error ? true : undefined} aria-describedby={`${id}-help${error ? ` ${id}-error` : ''}`} className={field}/>
        <p id={`${id}-help`} className="mt-2 text-xs leading-5 text-slate-600">{term('This updates the client phone number on all their projects.')}</p>
        <div className="mt-3 flex flex-wrap gap-3">
          <button type="submit" className={button}>{busy ? t('common.saving') : t('common.saveChanges')}</button>
          <button type="button" className={secondary} onClick={() => { setEditing(false); setError(''); }}>{t('common.cancel')}</button>
        </div>
      </fieldset>
    </form> : <button type="button" className="min-h-11 rounded-md py-2 font-semibold text-blue-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700" onClick={() => { setMobile(project.phone ?? ''); setExpectedMobile(project.phone ?? null); setError(''); setNotice(''); setEditing(true); }}>{term('Edit client phone number')}</button>}
    {error && <div id={`${id}-error`} className="mt-3"><Notice error={error}/></div>}
    {notice && <p role="status" className="mt-2 leading-6 text-green-700">{term(notice)}</p>}
  </div>;
}
