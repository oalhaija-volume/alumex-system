"use client";
import { useI18n } from '@/components/i18n/I18nProvider';
import { agreement2027PaymentSchedule } from '@/lib/contracts/agreement2027Content';
import { hyberedPaymentSchedules } from '@/lib/contracts/hybered';
import { hasPendingContractValues } from '@/lib/contracts/pendingValues';
import type { QuoteSnapshot } from '@/lib/workflow/pricing';
import type { AgreementPaymentStage } from '@/lib/contracts/agreement2027Types';

export function ContractPaymentPreview({total,kind,quotation}:{total:number;kind:'residential'|'commercial'|'hybered';quotation?:QuoteSnapshot}) {
 const {term,formatMoney,formatNumber}=useI18n();
 if(kind==='hybered'&&(!quotation||quotation.total!==total))throw new Error('Quotation details are required for the Hybered payment schedule.');
 if(hasPendingContractValues(quotation))return <section aria-label={term('Payment schedule preview')} data-payment-pending="true" className="space-y-4 rounded-md border border-slate-200 bg-slate-50 p-4 sm:p-5">
  <div className="flex flex-wrap items-baseline justify-between gap-3">
   <h3 className="font-semibold text-slate-900">{term('Payment schedule preview')}</h3>
   <p className="text-sm text-slate-600">{term('Approved quotation total')}: <strong className="text-slate-900"><bdi>{total>0?`${formatMoney(total)} + TBD`:'TBD'}</bdi></strong></p>
  </div>
  <p className="text-sm leading-6 text-slate-600">{term('The contract can be created with TBD quantities or prices. The total and payment amounts remain provisional until they are finalized.')}</p>
 </section>;
 const schedules=kind==='hybered'?hyberedPaymentSchedules(quotation!):null;
 const stages=kind==='hybered'?[]:agreement2027PaymentSchedule(total,kind);
 const fullAdvance=kind==='commercial'&&stages.length===1&&stages[0].percent===100;
 const stageList=(items:AgreementPaymentStage[])=><ol className="space-y-3">{items.map(stage=><li key={stage.id} data-contract-payment-stage={stage.id} data-percent={stage.percent} data-amount={stage.amount} className="rounded-md border border-slate-200 bg-white p-4">
   <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm font-semibold text-slate-900">
    <span>{term(stage.label)} · <bdi>{formatNumber(stage.percent)}%</bdi></span>
    <bdi>{formatMoney(stage.amount)}</bdi>
   </div>
   <p className="mt-2 text-sm leading-6 text-slate-600">{term(stage.trigger)}</p>
  </li>)}</ol>;
 return <section aria-label={term('Payment schedule preview')} className="space-y-4 rounded-md border border-slate-200 bg-slate-50 p-4 sm:p-5">
  <div className="flex flex-wrap items-baseline justify-between gap-3">
   <h3 className="font-semibold text-slate-900">{term('Payment schedule preview')}</h3>
   <p className="text-sm text-slate-600">{term('Approved quotation total')}: <strong className="text-slate-900">{formatMoney(total)}</strong></p>
  </div>
  {fullAdvance&&<p className="rounded-md border border-blue-200 bg-blue-50 p-3 text-sm leading-6 text-blue-900">{term('Commercial contracts below 15,000,000 IQD require 100% at signing.')}</p>}
  {schedules?<>
   <p className="text-sm leading-6 text-slate-600">{term('Each payment schedule applies to its own subtotal.')}</p>
   {schedules.map(schedule=><section key={schedule.id} data-payment-schedule={schedule.id} data-schedule-subtotal={schedule.subtotal} className="space-y-3 border-t border-slate-200 pt-4">
    <div className="flex flex-wrap items-baseline justify-between gap-2"><h4 className="font-semibold">{term(schedule.id==='residential'?'Other works — residential terms':'Curtain wall — commercial terms')}</h4><p className="text-sm font-semibold"><span>{term('Scope subtotal')}: </span><bdi>{formatMoney(schedule.subtotal!)}</bdi></p></div>
    {stageList(schedule.stages)}
   </section>)}
  </>:stageList(stages)}
 </section>;
}
