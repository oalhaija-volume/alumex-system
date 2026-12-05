"use client";

import { useId } from 'react';
import { useI18n } from '@/components/i18n/I18nProvider';
import { QUOTATION_SYSTEM_RATE_MIN } from '@/lib/workflow/pricing';
import { field } from './ui';

export function QuotationUnitPriceField({ label, value, unit, onChange, disabled = false }: {
  label: string;
  value: number | undefined;
  unit: string;
  onChange: (value: number) => void;
  disabled?: boolean;
}) {
  const { term, locale } = useI18n();
  const id = useId();
  const invalid = value !== undefined && (!Number.isSafeInteger(value) || value < QUOTATION_SYSTEM_RATE_MIN);
  const displayUnit = term(unit === 'sqm' ? 'm²' : unit === 'meter' ? 'm' : unit);
  return <div className="min-w-0">
    <label htmlFor={id} className="block text-sm font-medium">
      {label}<span className="ms-2 text-xs font-normal text-slate-500"><bdi>{locale === 'ar' ? 'د.ع' : 'IQD'} / {displayUnit}</bdi></span>
    </label>
    <input id={id} aria-label={label} aria-invalid={invalid || undefined} aria-describedby={invalid ? `${id}-error` : undefined}
      type="number" inputMode="numeric" min={QUOTATION_SYSTEM_RATE_MIN} max={Number.MAX_SAFE_INTEGER} step={1}
      value={value || ''} disabled={disabled} onChange={event => onChange(Number(event.target.value))}
      className={`${field} block sm:max-w-xs`}/>
    {invalid && <p id={`${id}-error`} className="mt-1 text-xs text-red-700">{term('Enter a price greater than zero in whole IQD.')}</p>}
  </div>;
}
