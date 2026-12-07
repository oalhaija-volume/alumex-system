"use client";

import { useI18n } from '@/components/i18n/I18nProvider';

export function ContractPrintRestriction() {
 const { term } = useI18n();
 return <>
  <style>{'@media print { body:has([data-contract-screen-only]) { display: none !important; } }'}</style>
  <p data-contract-screen-only role="status" className="mb-5 rounded-md border border-blue-200 bg-blue-50 p-4 text-sm leading-6 text-blue-900 print:hidden">
   {term('Sign the contract on the iPad. Finance can print a copy after confirming the first payment.')}
  </p>
 </>;
}
