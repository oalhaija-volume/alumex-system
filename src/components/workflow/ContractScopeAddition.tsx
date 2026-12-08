"use client";
import { useState } from 'react';
import Link from 'next/link';
import { useI18n } from '@/components/i18n/I18nProvider';
import type { ContractDocumentRevision } from '@/lib/contracts/documentRevisions';
import { appendContractScope } from '@/lib/contracts/scopeAddition';
import { priceQuotation, defaultSystem, systemOptions, glassOptions, addonOptions, supportsOpeningSubframe, type CatalogItem, type MeasuredOpening, type OpeningChoice, type AdditionalChoice } from '@/lib/workflow/pricing';
import { alumexSystemModelOptions } from '@/lib/workflow/alumexModels';
import { isCurtainWall, isRollerShutter } from '@/lib/workflow/catalogRules';
import { quotationOpenings } from '@/lib/workflow/quotationOpenings';
import type { RegistrationOpening } from '@/lib/measurements/registrationOpening';
import type { SalesFlow } from '@/lib/workflow/types';
import { notifyWorkspaceChanged } from '@/lib/workflow/workspaceEvents';
import { QuotationOpeningForm } from './QuotationOpeningForm';
import { StandaloneItems } from './StandaloneItems';
import { AlumexSystemModelField } from './AlumexSystemModelField';
import { CurtainWallGlassTypeField } from './CurtainWallGlassTypeField';
import { api, button, card, field, Notice, secondary } from './ui';

export function ContractScopeAddition({ projectId, flow, revisions, measured, catalog, closed, onCreated }: {
 projectId: string; flow: SalesFlow; revisions: ContractDocumentRevision[]; measured: MeasuredOpening[]; catalog: CatalogItem[]; closed: boolean;
 onCreated: (revision: ContractDocumentRevision) => void;
}) {
 const { term, formatMoney, formatNumber } = useI18n();
 const [editing, setEditing] = useState(false), [addingOpening, setAddingOpening] = useState(false);
 const [newOpenings, setNewOpenings] = useState<RegistrationOpening[]>([]), [measuredIds, setMeasuredIds] = useState<string[]>([]);
 const [choices, setChoices] = useState<OpeningChoice[]>([]), [products, setProducts] = useState<AdditionalChoice[]>([]);
 const [busy, setBusy] = useState(false), [error, setError] = useState('');
 const active = revisions.filter(row => !row.superseded_at), pending = active.find(row => row.status !== 'signed');
 const sourceRevision = active.find(row => row.status === 'signed'), source = sourceRevision?.contract ?? flow.contract;
 if (!source || !flow.signed_at || closed) return null;
 const quoted = new Set(source.quotation.lines.map(line => line.opening.id));
 const available = measured.filter(opening => !quoted.has(opening.id) && !(source.quotation.excludedOpeningIds ?? []).includes(opening.id) && !['Facade','Skylight'].includes(opening.opening_type??''));
 const openings = [...measured.filter(opening => measuredIds.includes(opening.id)), ...quotationOpenings(measured, newOpenings).slice(measured.length)].filter(opening=>opening.opening_type!=='Skylight');
 const choiceFor = (opening: MeasuredOpening): OpeningChoice => choices.find(choice => choice.openingId === opening.id) ?? { openingId: opening.id, systemId: defaultSystem(opening, catalog)?.id ?? '', glassId: '', extras: [] };
 const update = (opening: MeasuredOpening, patch: Partial<OpeningChoice>) => setChoices(current => [...current.filter(choice => choice.openingId !== opening.id), { ...choiceFor(opening), ...patch }]);
 let updatedTotal: number | null = null, pricingError = '';
 if (editing && (openings.length || products.length)) {
  try { const addition = priceQuotation(openings, openings.map(choiceFor), catalog, 'preview', products, 0, source.quotation.pricingPolicy); updatedTotal = appendContractScope(source.quotation, addition, 'preview', new Date().toISOString()).total; }
  catch (cause) { pricingError = cause instanceof Error ? cause.message : 'Check the added scope.'; }
 }
 async function save() {
  if (busy || pending || updatedTotal === null) return;
  setBusy(true); setError('');
  try {
   const result = await api<{ documentRevision: ContractDocumentRevision }>(`/api/projects/${projectId}/contract-revisions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'add-scope', sourceRevision: flow.revision, sourceDocumentId: sourceRevision?.id ?? null, measuredOpeningIds: measuredIds, newOpenings, choices: openings.map(choiceFor), additionalItems: products }) });
   setEditing(false); setNewOpenings([]); setMeasuredIds([]); setChoices([]); setProducts([]); onCreated(result.documentRevision); notifyWorkspaceChanged();
  } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to save the scope addition.'); }
  finally { setBusy(false); }
 }
 return <section aria-label={term('Add work to signed contract')} className={`${card} mb-5 space-y-4 print:hidden`}>
  <div><h2 className="font-semibold">{term('Add work to signed contract')}</h2><p className="mt-2 text-sm leading-6 text-slate-600">{term('Add openings or products through a contract revision. Existing prices, payments and Operations progress remain saved. Obtain fresh client approval and a digital signature for the additions.')}</p></div>
  {measured.some(opening=>opening.opening_type==='Skylight')&&<p className="text-sm leading-6 text-blue-900">{term('Price skylights through the client-signed standalone skylight quotation.')} <Link href={`/skylight?projectId=${encodeURIComponent(projectId)}&view=quotation`} className="inline-flex min-h-11 items-center font-semibold underline">{term('View skylight quotation')}</Link></p>}
  <Notice error={error}/>
  {pending ? <div className="rounded-md bg-amber-50 p-4 text-sm leading-6 text-amber-900"><p>{term('Complete the existing contract revision before creating another.')}</p><Link href={`/contract/${projectId}`} className={`${secondary} mt-3 inline-flex`}>{term('Review existing revision')}</Link></div> : !editing ? <button type="button" className={secondary} onClick={() => setEditing(true)}>{term('Add openings or products')}</button> : <div className="space-y-5">
   <fieldset disabled={busy} className="min-w-0 space-y-5">
    {!!available.length && <div className="space-y-3"><h3 className="font-medium">{term('Additional measured openings')}</h3>{available.map(opening => <label key={opening.id} className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" checked={measuredIds.includes(opening.id)} onChange={event => setMeasuredIds(ids => event.target.checked ? [...ids, opening.id] : ids.filter(id => id !== opening.id))} className="size-5"/>{term(opening.floor)} · {term(opening.room)} · {formatNumber(opening.width)} × {formatNumber(opening.height)} {term('cm')}</label>)}</div>}
    {addingOpening ? <QuotationOpeningForm allowSkylight={false} onAdd={opening => { setNewOpenings(current => [...current, opening]); setAddingOpening(false); }} onCancel={() => setAddingOpening(false)}/> : <button type="button" className={secondary} onClick={() => setAddingOpening(true)}>{term('Add an opening')}</button>}
    {openings.map((opening, index) => {
     const choice = choiceFor(opening), system = catalog.find(product => product.id === choice.systemId), models = alumexSystemModelOptions(opening, system);
     return <section key={opening.id} className="space-y-4 rounded-md border border-slate-200 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3"><h3 className="text-sm font-semibold">{term('Opening {number}', { number: formatNumber(index + 1) })} · {term(opening.floor)} · {term(opening.room)} · {formatNumber(opening.width)} × {formatNumber(opening.height)} {term('cm')} · {term('Quantity')}: {formatNumber(opening.quantity ?? 1)}</h3><button type="button" className="min-h-11 px-3 text-sm text-red-700" onClick={() => { setNewOpenings(current => current.filter(row => row.id !== opening.id)); setMeasuredIds(ids => ids.filter(id => id !== opening.id)); }}>{term('Remove')}</button></div>
      <>
       <label className="block text-sm">{term('System')}<select className={field} value={choice.systemId} onChange={event => update(opening, { systemId: event.target.value, systemModel: undefined, glassId: '', extras: [] })}><option value="">{term('Choose system')}</option>{systemOptions(opening, catalog).map(product => <option key={product.id} value={product.id}>{term(product.name)}</option>)}</select></label>
       {!!models.length && <AlumexSystemModelField options={models} value={choice.systemModel} onChange={systemModel => update(opening, { systemModel })}/>}
       <label className="block text-sm">{term('Unit price')}<input type="number" min="1" step="1" className={field} value={choice.systemRate ?? system?.unit_price ?? ''} onChange={event => update(opening, { systemRate: event.target.value ? Number(event.target.value) : undefined })}/></label>
       <label className="block text-sm">{term('Glass')}<select className={field} value={choice.glassId ?? ''} onChange={event => update(opening, { glassId: event.target.value })}><option value="">{term('Not specified')}</option>{glassOptions(opening, catalog, choice.systemId).map(product => <option key={product.id} value={product.id}>{term(product.name)} · {formatMoney(product.unit_price)}</option>)}</select></label>
       {system && isCurtainWall(system) && <CurtainWallGlassTypeField value={choice.curtainWallGlassType} onChange={curtainWallGlassType => update(opening, { curtainWallGlassType })}/>}
       {supportsOpeningSubframe(opening) && <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" checked={choice.hasSubframe ?? false} onChange={event => update(opening, { hasSubframe: event.target.checked })} className="size-5"/>{term('With subframe')}</label>}
       <label className="block text-sm">{term('Add-on')}<select className={field} value="" onChange={event => { if (event.target.value) update(opening, { extras: [...choice.extras, { id: event.target.value, quantity: 1 }] }); }}><option value="">{term('Choose add-on')}</option>{addonOptions(opening, catalog, choice.systemId).filter(product => !choice.extras.some(extra => extra.id === product.id)).map(product => <option key={product.id} value={product.id}>{term(product.name)}</option>)}</select></label>
       {choice.extras.map(extra => { const product = catalog.find(product => product.id === extra.id); return <div key={extra.id} className="flex flex-wrap items-end gap-3 rounded-md bg-slate-50 p-3"><label className="min-w-0 flex-1 text-sm">{term(product?.name)}<input type="number" min="0.01" step="any" className={field} value={extra.quantity} onChange={event => update(opening, { extras: choice.extras.map(row => row.id === extra.id ? { ...row, quantity: Number(event.target.value) } : row) })}/></label>{product && isRollerShutter(product) && <label className="text-sm">{term('Motor unit price (IQD per motor)')}<input type="number" min="1" step="1" className={field} value={extra.motorPrice ?? ''} onChange={event => update(opening, { extras: choice.extras.map(row => row.id === extra.id ? { ...row, motorPrice: Number(event.target.value) } : row) })}/></label>}<button type="button" className="min-h-11 px-3 text-sm text-red-700" onClick={() => update(opening, { extras: choice.extras.filter(row => row.id !== extra.id) })}>{term('Remove')}</button></div>; })}
      </>
     </section>;
    })}
    <StandaloneItems items={products} catalog={catalog} onChange={setProducts}/>
   </fieldset>
   {pricingError && <p role="status" className="text-sm leading-6 text-amber-900">{term(pricingError)}</p>}
   <dl aria-live="polite" aria-atomic="true" className="grid gap-4 rounded-md bg-slate-50 p-4 sm:grid-cols-3">{[['Current total', source.quotation.total], ['Additional charges', updatedTotal === null ? null : updatedTotal - source.quotation.total], ['Updated contract total', updatedTotal]].map(([label, value]) => <div key={String(label)}><dt className="text-sm text-slate-600">{term(String(label))}</dt><dd className="mt-1 font-semibold">{value === null ? '—' : formatMoney(Number(value))}</dd></div>)}</dl>
   <div className="flex flex-wrap gap-3"><button type="button" disabled={busy || updatedTotal === null || addingOpening} onClick={() => void save()} className={button}>{term(busy ? 'Saving…' : 'Create contract addition revision')}</button><button type="button" disabled={busy} className={secondary} onClick={() => { setEditing(false); setError(''); }}>{term('Cancel')}</button></div>
  </div>}
 </section>;
}
