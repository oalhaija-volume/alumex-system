"use client";

/* eslint-disable @next/next/no-img-element -- Print the original catalog crops without an image optimization request. */
import { useI18n } from '@/components/i18n/I18nProvider';
import { DocumentFooter, DocumentHeader } from '@/components/workflow/CommercialDocument';
import catalogSpecificationData from '@/data/catalogSpecifications.json';
import { selectedCatalogSpecifications } from '@/lib/quotations/catalogSpecificationSelection';
import { savedQuotationSpecifications } from '@/lib/quotations/savedSpecificationSelection';
import type { QuoteSnapshot } from '@/lib/workflow/pricing';
import { QuotationSavedSpecifications } from './QuotationSavedSpecifications';
import styles from './QuotationCatalogSpecifications.module.css';

type CatalogText = { en: string; ar: string };
type CatalogSpecification = {
  id: string;
  name: CatalogText;
  category: CatalogText;
  summary: CatalogText;
  sourcePage: number;
  images: { file: string; kind: string; alt: CatalogText; width: number; height: number }[];
  specs: { label: CatalogText; value: CatalogText }[];
  features?: CatalogText[];
};

const catalogSpecifications: readonly CatalogSpecification[] = catalogSpecificationData;
const catalogById = new Map(catalogSpecifications.map(specification => [specification.id, specification]));

// Isolate dimensions, ranges and Latin model codes from surrounding Arabic so
// values such as 1.6–2.0 and 5 / 16 / 6 retain the catalog's reading order.
function ArabicSpecificationValue({ value }: { value: string }) {
  return value.split(/([A-Za-z0-9](?:[A-Za-z0-9 \t.,+×/–−:%°²³®()-]*[A-Za-z0-9%°²³®)+])?)/g)
    .map((part, index) => index % 2 === 1 ? <bdi key={index} dir="ltr">{part}</bdi> : part);
}

export function QuotationCatalogSpecifications({ quote, reference }: {
  quote: QuoteSnapshot;
  reference: string;
}) {
  const { locale, formatNumber } = useI18n();
  const language = locale === 'ar' ? 'ar' : 'en';
  const text = (value: CatalogText) => value[language];
  const selected = selectedCatalogSpecifications(quote).flatMap(selection => {
    const specification = catalogById.get(selection.id);
    return specification ? [{ ...selection, specification }] : [];
  });
  const saved = savedQuotationSpecifications(quote);
  const sheetCount = selected.length + saved.length;

  return <>{selected.map(({ specification, quotedNames }, index) => (
    <section
      key={specification.id}
      className={`catalog-specification-page ${styles.page}`}
      data-catalog-specification={specification.id}
      aria-label={`${language === 'ar' ? 'المواصفات الفنية' : 'Technical specifications'} · ${text(specification.name)}`}
    >
      <DocumentHeader kind="Quotation" number={reference} createdAt={quote.createdAt} />

      <div className={styles.content}>
        <div className={styles.heading}>
          <div>
            <p className={styles.eyebrow}>{language === 'ar' ? 'المواصفات الفنية' : 'TECHNICAL SPECIFICATIONS'}</p>
            <h3 dir="auto">{text(specification.name)}</h3>
            <p className={styles.category}>{text(specification.category)}</p>
          </div>
          <p className={styles.sheetNumber}>
            {language === 'ar' ? 'ورقة المواصفات' : 'Specification sheet'}
            <strong><bdi>{formatNumber(index + 1)} / {formatNumber(sheetCount)}</bdi></strong>
          </p>
        </div>

        <p className={styles.summary}>{text(specification.summary)}</p>
        <p className={styles.selection}>
          <span>{language === 'ar' ? 'البند في عرض السعر' : 'Quoted item'}</span>
          {quotedNames.map(name => <bdi key={name} dir="auto">{name}</bdi>)}
        </p>

        <div className={styles.details}>
          <div className={styles.images}>
            {specification.images.map((asset, imageIndex) => (
              <figure key={asset.file} className={`${styles.figure} ${imageIndex === 0 ? styles.primaryImage : ''}`}>
                <img
                  src={`/catalog/specifications/${asset.file}`}
                  alt={text(asset.alt)}
                  width={asset.width}
                  height={asset.height}
                />
                <figcaption>{text(asset.alt)}</figcaption>
              </figure>
            ))}
          </div>

          <div className={styles.technical}>
            <table className={styles.specifications}>
              <caption>{language === 'ar' ? 'تفاصيل المنتج' : 'Product details'}</caption>
              <tbody>{specification.specs.map(spec => (
                <tr key={spec.label.en}>
                  <th scope="row">{text(spec.label)}</th>
                  <td dir={language === 'ar' ? 'rtl' : 'ltr'}>{language === 'ar' ? <ArabicSpecificationValue value={spec.value.ar}/> : spec.value.en}</td>
                </tr>
              ))}</tbody>
            </table>
            {!!specification.features?.length && <section className={styles.features}>
              <h4>{language === 'ar' ? 'المميزات' : 'Features'}</h4>
              <ul>{specification.features.map(feature => <li key={feature.en}>{text(feature)}</li>)}</ul>
            </section>}
          </div>
        </div>
      </div>

      <div className={styles.footer}>
        <p className={styles.source}>
          {language === 'ar' ? 'المصدر: كتالوج الومكس · صفحة PDF رقم ' : 'Source: Alumex catalog · PDF page '}
          <bdi>{formatNumber(specification.sourcePage)}</bdi>
        </p>
        <DocumentFooter reference={reference} />
      </div>
    </section>
  ))}{saved.map((specification, index) => <QuotationSavedSpecifications
    key={specification.id}
    specification={specification}
    quote={quote}
    reference={reference}
    sheetNumber={selected.length + index + 1}
    sheetCount={sheetCount}
  />)}</>;
}
