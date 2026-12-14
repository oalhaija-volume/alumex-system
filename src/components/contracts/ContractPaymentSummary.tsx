"use client";
import type { ContractPaymentStatus } from '@/lib/contracts/paymentReceipt';
import type { ContractSnapshot } from '@/lib/workflow/types';
import { hasPendingContractValues } from '@/lib/contracts/pendingValues';
import { hasPendingQuantityItems } from '@/lib/quotations/pendingQuantities';

const number = (value: number) => new Intl.NumberFormat('en-GB', { maximumFractionDigits: 2 }).format(value);

// A saved schedule states what is due. Only a matching Finance receipt can
// establish what was received; a manually entered payment date cannot do so.
export function confirmedContractPayment(contract: ContractSnapshot, payment?: ContractPaymentStatus) {
 const receipt = payment?.status === 'confirmed' ? payment.receipt : null;
 return receipt && (receipt.contractNumber === contract.number || payment?.effectiveContractNumber === contract.number) && receipt.currency === contract.quotation.currency
  && Number.isFinite(receipt.amount) && receipt.amount > 0 && receipt.amount <= contract.quotation.total
  && Number.isFinite(new Date(receipt.confirmedAt).getTime()) ? receipt : null;
}

export function receivedPaymentPercent(amount: number, total: number): string {
 if (amount === total) return '100%';
 const percent = Math.min(99.99, amount / total * 100);
 return percent < 0.01 ? 'أقل من 0.01%' : `${number(percent)}%`;
}

export function ContractPaymentSummary({ contract, payment }: { contract: ContractSnapshot; payment?: ContractPaymentStatus }) {
 const receipt = confirmedContractPayment(contract, payment);
 const agreement = contract.agreement2027;
 const schedules = agreement?.paymentSchedules ?? (agreement ? [{ id: contract.template ?? 'residential', label: '', stages: agreement.paymentSchedule }] : []);
 const notConfirmed = payment?.status === 'unconfirmed';
 const money = (value: number) => `${number(value)} ${contract.quotation.currency === 'IQD' ? 'د.ع' : contract.quotation.currency}`;
 const totalPaid = receipt && Number.isFinite(payment?.totalPaid) && payment!.totalPaid! >= receipt.amount ? payment!.totalPaid! : receipt?.amount ?? null;
 const historical = totalPaid !== null && (totalPaid > contract.quotation.total || !!payment?.effectiveContractNumber && payment.effectiveContractNumber !== contract.number);
 const balance = totalPaid !== null && !historical ? Number((contract.quotation.total - totalPaid).toFixed(2)) : null;
 const pending = hasPendingContractValues(contract.quotation);
 const pendingQuantities = hasPendingQuantityItems(contract.quotation);
 const hybered = contract.template === 'hybered';
 const signingAmount = hybered ? schedules.reduce((sum, schedule) => sum + (schedule.stages.find(stage => stage.id === 'signing')?.amount ?? 0), 0) : null;
 const total = pending ? contract.quotation.total > 0 ? `${money(contract.quotation.total)} + TBD` : 'TBD' : money(contract.quotation.total);
 return <section lang="ar" dir="rtl" data-contract-payment-summary data-payment-status={receipt ? 'confirmed' : notConfirmed ? 'unconfirmed' : 'unavailable'} className="my-5 break-inside-avoid rounded border border-slate-300 bg-white p-4 text-sm leading-7 text-slate-950 [overflow-wrap:anywhere] print:rounded-none">
  <h3 className="mb-3 border-b border-slate-300 pb-2 text-base font-semibold">بيان الدفعات — المستحق والمستلم</h3>
  <p className="mb-3">رقم العقد: <bdi>{contract.number}</bdi></p>
  <dl className="grid gap-3 sm:grid-cols-2">
   <div><dt className="font-semibold">قيمة العقد الإجمالية</dt><dd><bdi>{total}</bdi></dd></div>
   <div><dt className="font-semibold">الدفعة المقدمة المتفق عليها والمستحقة عند توقيع العقد</dt><dd data-contract-payment-value="agreed-amount">{pending ? pendingQuantities ? 'TBD — تُحدد الدفعات بعد استكمال جميع الكميات والأسعار' : 'TBD — تُحدد الدفعات بعد تسعير جميع السكاي لايت' : schedules.length ? schedules.map(schedule => {
    const advance = schedule.stages.find(stage => stage.id === 'signing') ?? schedule.stages[0];
    return <p key={schedule.id} data-contract-signing-scope={hybered ? schedule.id : undefined}>{schedule.label && `${schedule.label}: `}{advance ? <><bdi>{number(advance.percent)}%</bdi>{hybered && 'subtotal' in schedule && typeof schedule.subtotal === 'number' && <> من <bdi>{money(schedule.subtotal)}</bdi></>} — <bdi>{money(advance.amount)}</bdi> مستحقة</> : 'حسب شروط العقد'}</p>;
   }) : 'حسب شروط العقد'}</dd></div>
   {hybered && !pending && <div><dt className="font-semibold">إجمالي الدفعة المستحقة عند توقيع العقد</dt><dd data-contract-payment-value="combined-signing-amount"><bdi>{money(signingAmount!)}</bdi></dd></div>}
   <div><dt className="font-semibold">مجموع الدفعات المستلمة فعلياً والمؤكدة من المالية</dt><dd data-contract-payment-value="received-amount">{totalPaid !== null ? <bdi>{money(totalPaid)}</bdi> : notConfirmed ? 'لم تؤكد المالية استلام دفعة لهذا العقد' : 'تعذر التحقق من سجل الدفعة لدى المالية'}</dd></div>
   <div><dt className="font-semibold">الرصيد بعد خصم جميع الدفعات المؤكدة</dt><dd data-contract-payment-value="balance">{pending ? 'TBD' : balance !== null ? <bdi>{money(balance)}</bdi> : historical ? 'يراجع الرصيد في أحدث نسخة معدلة من العقد لدى المالية' : 'لا يمكن تحديده دون تأكيد المالية'}</dd></div>
   {receipt && <div><dt className="font-semibold">تاريخ تأكيد استلام الدفعة لدى المالية</dt><dd><time dateTime={receipt.confirmedAt}>{new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Baghdad', dateStyle: 'short', timeStyle: 'short' }).format(new Date(receipt.confirmedAt))}</time></dd></div>}
  </dl>
  <p className="mt-4 border-t border-slate-300 pt-3 font-semibold">النسب والمبالغ المستحقة في جدول الدفعات وتوقيع هذا العقد لا تُعد إقراراً باستلامها أو بسداد كامل قيمة العقد. يُثبت السداد بموجب إيصالات المالية فقط.</p>
 </section>;
}
