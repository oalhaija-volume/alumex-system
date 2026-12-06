"use client";
import { useState } from 'react';
import Link from 'next/link';
import { useI18n } from '@/components/i18n/I18nProvider';
import type { ContractDocumentRevision } from '@/lib/contracts/documentRevisions';
import { revisedSkylightQuotation } from '@/lib/contracts/skylightRemoval';
import type { SalesFlow } from '@/lib/workflow/types';
import { notifyWorkspaceChanged } from '@/lib/workflow/workspaceEvents';
import { api, button, card, Notice, secondary } from './ui';

export function SkylightRemovalRevision({ projectId, flow, revisions, onCreated }: {
 projectId: string;
 flow: SalesFlow;
 revisions: ContractDocumentRevision[];
 onCreated: (revision: ContractDocumentRevision) => void;
}) {
 const { term, formatNumber, formatMoney } = useI18n();
 const [editing, setEditing] = useState(false);
 const [selected, setSelected] = useState<string[]>([]);
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 const active = revisions.filter(row => !row.superseded_at);
 const pending = active.find(row => row.status !== 'signed');
 const sourceRevision = active.find(row => row.status === 'signed');
 const source = sourceRevision?.contract ?? flow.contract;
 if (!flow.signed_at || !source) return null;
 const skylights = source.quotation.lines.map((line, index) => ({ line, number: index + 1 })).filter(({ line }) => line.opening.opening_type === 'Skylight');
 if (!skylights.length && !pending) return null;
 let updatedTotal: number | null = null;
 if (selected.length) {
  try { updatedTotal = revisedSkylightQuotation(source.quotation, selected, 'preview', new Date().toISOString()).total; }
  catch { /* A source change requires the employee to select the openings again. */ }
 }
 async function createRevision() {
  if (busy || pending || !selected.length || updatedTotal === null) return;
  setBusy(true); setError('');
  try {
   const result = await api<{ documentRevision: ContractDocumentRevision }>(`/api/projects/${projectId}/contract-revisions`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'remove-skylights', sourceRevision: flow.revision, sourceDocumentId: sourceRevision?.id ?? null, removedOpeningIds: selected }),
   });
   setSelected([]); setEditing(false); onCreated(result.documentRevision); notifyWorkspaceChanged();
  } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to create the skylight removal revision.'); }
  finally { setBusy(false); }
 }
 return <section aria-label={term('Remove skylights through a revision')} className={`${card} mb-5 space-y-4 print:hidden`}>
  <div><h2 className="font-semibold text-slate-900">{term('Remove skylights through a revision')}</h2><p className="mt-2 text-sm leading-6 text-slate-600">{term('Create a revised quotation and unsigned contract. Review the new total and obtain fresh client approval and signature. The original signed documents remain saved.')}</p></div>
  <Notice error={error}/>
  {pending ? <div className="rounded-md bg-amber-50 p-4 text-sm leading-6 text-amber-900"><p>{term('Complete the existing contract revision before creating another.')}</p><Link href={`/contract/${projectId}`} className={`${secondary} mt-3 inline-flex items-center`}>{term('Review existing revision')}</Link></div> : !editing ? <button type="button" className={secondary} onClick={() => { setSelected([]); setError(''); setEditing(true); }}>{term('Select skylights to remove')}</button> : <fieldset disabled={busy} className="min-w-0 space-y-4">
   <legend className="mb-3 text-sm font-medium">{term('Select skylights to remove')}</legend>
   <div className="divide-y divide-slate-200 rounded-md border border-slate-200">{skylights.map(({ line, number }) => <label key={line.opening.id} className="flex min-h-12 cursor-pointer items-start gap-3 p-4">
    <input type="checkbox" checked={selected.includes(line.opening.id)} onChange={event => { setSelected(ids => event.target.checked ? [...ids, line.opening.id] : ids.filter(id => id !== line.opening.id)); setError(''); }} className="mt-1 size-5 shrink-0 accent-blue-600"/>
    <span className="min-w-0 text-sm leading-6"><span className="font-semibold">{term('Opening {number}', { number: formatNumber(number) })} · {term('Skylight')}</span><span className="block break-words text-slate-600">{term(line.opening.floor)} · {term(line.opening.room)} · {formatNumber(line.opening.width)} × {formatNumber(line.opening.height)} {term('cm')} · {term('Quantity')}: {formatNumber(line.opening.quantity ?? 1)}</span><span className="block font-medium">{formatMoney(line.total)}</span></span>
   </label>)}</div>
   <dl aria-live="polite" aria-atomic="true" className="grid grid-cols-1 gap-4 rounded-md bg-slate-50 p-4 sm:grid-cols-2"><div><dt className="text-sm text-slate-600">{term('Current total')}</dt><dd className="mt-1 font-semibold">{formatMoney(source.quotation.total)}</dd></div><div><dt className="text-sm text-slate-600">{term('Revised quotation total')}</dt><dd className="mt-1 font-semibold text-blue-800">{updatedTotal === null ? '—' : formatMoney(updatedTotal)}</dd></div></dl>
   <div className="flex flex-wrap gap-3"><button type="button" disabled={busy || !selected.length || updatedTotal === null} className={button} onClick={() => void createRevision()}>{term(busy ? 'Saving…' : 'Create skylight removal revision')}</button><button type="button" disabled={busy} className={secondary} onClick={() => { setEditing(false); setSelected([]); setError(''); }}>{term('Cancel')}</button></div>
  </fieldset>}
 </section>;
}
