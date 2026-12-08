"use client";

import { useState } from 'react';
import Link from 'next/link';
import { useI18n } from '@/components/i18n/I18nProvider';
import type { ContractDocumentRevision } from '@/lib/contracts/documentRevisions';
import type { SalesFlow } from '@/lib/workflow/types';
import type { SkylightProjectQuotation } from '@/lib/skylight-workflow/types';
import { hasAttachedSkylightQuotation } from '@/lib/contracts/skylightQuotationAddition';
import { notifyWorkspaceChanged } from '@/lib/workflow/workspaceEvents';
import { api, button, card, field, Notice, secondary } from './ui';

export function SkylightContractAttachment({ projectId, flow, revisions, closed, onCreated }: {
 projectId: string; flow: SalesFlow; revisions: ContractDocumentRevision[]; closed: boolean;
 onCreated: (revision: ContractDocumentRevision) => void;
}) {
 const { term, formatMoney, formatNumber } = useI18n();
 const [quotation, setQuotation] = useState<SkylightProjectQuotation | null>(null);
 const [signer, setSigner] = useState('');
 const [confirmed, setConfirmed] = useState(false);
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 const active = revisions.filter(row => !row.superseded_at);
 const pending = active.some(row => row.status !== 'signed');
 const sourceDocument = active.find(row => row.status === 'signed');
 const source = sourceDocument?.contract ?? flow.contract;
 if (!source || !flow.signed_at || closed || !flow.quotation.lines.some(line => line.opening.opening_type === 'Skylight')) return null;
 const versions = quotation?.items.flatMap(item => item.calculationId !== null && item.calculationRevision !== null && item.requestCycle !== null
  ? [{ id: item.calculationId, revision: item.calculationRevision, requestCycle: item.requestCycle }] : []) ?? [];
 const alreadyIncluded = !!quotation && quotation.items.some(item => item.calculationId !== null
  && hasAttachedSkylightQuotation(source.quotation, item.calculationId, item.opening.id));
 const legacyDiscount = !!source.quotation.discount;
 const ready = !!quotation && quotation.items.length > 0 && !quotation.hasPendingPrices && versions.length === quotation.items.length
  && !alreadyIncluded && !pending && !legacyDiscount;
 async function load() {
  if (busy || pending) return;
  setBusy(true); setError(''); setConfirmed(false); setSigner('');
  try { setQuotation(await api<SkylightProjectQuotation>(`/api/skylight-calculations?view=quotation&projectId=${encodeURIComponent(projectId)}`)); }
  catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to load the skylight quotation.'); }
  finally { setBusy(false); }
 }
 async function add() {
  if (!ready || busy || !confirmed || signer.trim().length < 2) return;
  setBusy(true); setError('');
  try {
   const result = await api<{ documentRevision: ContractDocumentRevision }>(`/api/projects/${projectId}/contract-revisions`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'add-skylight-quotation', sourceRevision: flow.revision, sourceDocumentId: sourceDocument?.id ?? null,
     calculationVersions: versions, signerName: signer.trim(), clientSignedQuotationConfirmed: true }),
   });
   setQuotation(null); setConfirmed(false); setSigner(''); onCreated(result.documentRevision); notifyWorkspaceChanged();
  } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to add the skylight quotation to the contract.'); }
  finally { setBusy(false); }
 }
 return <section aria-label={term('Add signed skylight quotation')} className={`${card} mb-5 space-y-4 print:hidden`}>
  <div><h2 className="font-semibold">{term('Add signed skylight quotation')}</h2><p className="mt-2 text-sm leading-6 text-slate-600">{term('After the client signs the separate skylight quotation, add its prices through a contract revision. The original contract and payments remain saved. The revised contract requires fresh client approval and signature.')}</p></div>
  <Notice error={error}/>
  {pending ? <p role="status" className="text-sm leading-6 text-amber-900">{term('Complete the existing contract revision before creating another.')}</p> : <>
   <div className="flex flex-wrap gap-3"><button type="button" disabled={busy} className={secondary} onClick={() => void load()}>{term(busy ? 'Loading…' : quotation ? 'Refresh skylight quotation' : 'Review signed skylight quotation')}</button><Link href={`/skylight?projectId=${encodeURIComponent(projectId)}&view=quotation`} target="_blank" rel="noopener noreferrer" className={`${secondary} inline-flex items-center`}>{term('View skylight quotation')}</Link></div>
   {quotation && <div className="space-y-4">
    <div className="rounded-md bg-slate-50 p-4"><p className="font-semibold"><bdi>{quotation.reference}</bdi></p><ul className="mt-3 space-y-2 text-sm">{quotation.items.map(item => <li key={item.opening.id} className="flex flex-wrap justify-between gap-2"><span>{term(item.opening.floor)} · {term(item.opening.room)} · {term('Quantity')}: {formatNumber(item.opening.quantity ?? 1)}</span><strong>{item.totalIqd === null ? 'TBD' : formatMoney(item.totalIqd)}</strong></li>)}</ul><p className="mt-4 border-t border-slate-200 pt-3 text-sm font-semibold">{term('Skylight quotation total')}: {formatMoney(quotation.pricedTotalIqd)}{quotation.hasPendingPrices ? ' + TBD' : ''}</p></div>
    {legacyDiscount ? <p role="status" className="text-sm leading-6 text-amber-900">{term('This older contract has a percentage discount. Review its pricing before attaching a separately signed quotation.')}</p> : alreadyIncluded ? <p role="status" className="text-sm leading-6 text-slate-600">{term('This skylight quotation is already included in the signed contract.')}</p> : quotation.hasPendingPrices || versions.length !== quotation.items.length ? <p role="status" className="text-sm leading-6 text-amber-900">{term('Complete all skylight calculations before adding the quotation to the contract.')}</p> : <fieldset disabled={busy} className="space-y-4">
     <label className="block text-sm font-medium">{term('Client signer’s full name')}<input maxLength={150} value={signer} onChange={event => { setSigner(event.target.value); setConfirmed(false); }} className={`${field} mt-2 block sm:max-w-md`}/></label>
     <label className="flex items-start gap-3 text-sm leading-6"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} className="mt-1 min-h-5 min-w-5"/>{term('I confirm the client signed the complete separate skylight quotation shown above.')}</label>
     <button type="button" disabled={!ready || busy || !confirmed || signer.trim().length < 2} className={button} onClick={() => void add()}>{term(busy ? 'Saving…' : 'Create contract revision with skylight quotation')}</button>
    </fieldset>}
   </div>}
  </>}
 </section>;
}
