"use client";

import { useI18n } from '@/components/i18n/I18nProvider';
import { DocumentFooter, DocumentHeader } from '@/components/workflow/CommercialDocument';
import type { SavedQuotationSpecification } from '@/lib/quotations/savedSpecificationSelection';
import type { QuoteSnapshot } from '@/lib/workflow/pricing';
import styles from './QuotationCatalogSpecifications.module.css';

/** Use only recorded selections when a product has no matching catalog sheet. */
export function QuotationSavedSpecifications({ specification, quote, reference, sheetNumber, sheetCount }: {
  specification: SavedQuotationSpecification;
  quote: QuoteSnapshot;
  reference: string;
  sheetNumber: number;
  sheetCount: number;
}) {
  const { locale, term, formatNumber } = useI18n();
  const arabic = locale === 'ar';
  const rows = [
    { label: term('System / product'), values: [specification.name] },
    ...(specification.model ? [{ label: arabic ? 'الموديل' : 'Model', values: [specification.model] }] : []),
    { label: term('Structural type'), values: specification.openingTypes },
    { label: term('Opening direction'), values: specification.openingDirections },
    { label: term('Glass'), values: specification.glass },
    { label: term('Curtain Wall glass type'), values: specification.glazingTypes.map(type => type === 'single' ? 'Single Glass' : 'Double Glass') },
    { label: arabic ? 'الإضافات المختارة' : 'Selected accessories', values: specification.extras },
  ].filter(row => row.values.length > 0);

  return <section
    className={`catalog-specification-page ${styles.page}`}
    data-saved-specification={specification.id}
    aria-label={`${arabic ? 'المواصفات المسجلة' : 'Recorded specifications'} · ${specification.name}`}
  >
    <DocumentHeader kind="Quotation" number={reference} createdAt={quote.createdAt}/>
    <div className={styles.content}>
      <div className={styles.heading}>
        <div>
          <p className={styles.eyebrow}>{arabic ? 'المواصفات الفنية' : 'TECHNICAL SPECIFICATIONS'}</p>
          <h3 dir="auto">{specification.model ? `${specification.name} · ${specification.model}` : term(specification.name)}</h3>
          <p className={styles.category}>{arabic ? 'المواصفات المسجلة في عرض السعر' : 'Specifications recorded in the quotation'}</p>
        </div>
        <p className={styles.sheetNumber}>
          {arabic ? 'ورقة المواصفات' : 'Specification sheet'}
          <strong><bdi>{formatNumber(sheetNumber)} / {formatNumber(sheetCount)}</bdi></strong>
        </p>
      </div>
      <p className={styles.summary}>{arabic
        ? 'مواصفات المنتج المختار كما وردت في عرض السعر. أبعاد الفتحات وكمياتها مدرجة في جدول عرض السعر.'
        : 'Recorded specifications for the selected product. Opening dimensions and quantities are listed in the quotation schedule.'}</p>
      <div className={styles.savedDetails}>
        <table className={styles.specifications}>
          <caption>{arabic ? 'تفاصيل المنتج' : 'Product details'}</caption>
          <tbody>{rows.map(row => <tr key={row.label}>
            <th scope="row">{row.label}</th>
            <td><ul>{row.values.map(value => <li key={value}><bdi dir="auto">{term(value)}</bdi></li>)}</ul></td>
          </tr>)}</tbody>
        </table>
      </div>
    </div>
    <div className={styles.footer}>
      <p className={styles.source}>{arabic ? 'المصدر: عرض السعر المحفوظ' : 'Source: Saved quotation'}</p>
      <DocumentFooter reference={reference}/>
    </div>
  </section>;
}
