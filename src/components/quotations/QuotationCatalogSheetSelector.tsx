"use client";

/* eslint-disable @next/next/no-img-element -- Preview the original catalog image attached to the quotation. */
import { useId } from 'react';
import { useI18n } from '@/components/i18n/I18nProvider';
import { card, field } from '@/components/workflow/ui';
import catalogSpecifications from '@/data/catalogSpecifications.json';
import { catalogSpecificationProducts, type CatalogSpecificationSelection } from '@/lib/quotations/catalogSpecificationSelection';
import type { QuoteSnapshot } from '@/lib/workflow/pricing';

type CatalogText = { en: string; ar: string };
type CatalogPreview = {
  id: string;
  name: CatalogText;
  sourcePage?: number;
  sourceLabel?: CatalogText;
  images: { file: string; alt: CatalogText; width: number; height: number }[];
};
const catalogById = new Map<string, CatalogPreview>(catalogSpecifications.map(specification => [specification.id, specification]));
const noMatchingSheet = 'none';

export function QuotationCatalogSheetSelector({ quote, selections, onChange }: {
  quote: QuoteSnapshot;
  selections: CatalogSpecificationSelection[];
  onChange: (next: CatalogSpecificationSelection[]) => void;
}) {
  const { locale, term, formatNumber } = useI18n();
  const prefix = useId();
  const language = locale === 'ar' ? 'ar' : 'en';
  const arabic = language === 'ar';
  const products = catalogSpecificationProducts(quote);
  const unmatchedKeys = new Set(products.filter(product => !product.specificationId || !catalogById.has(product.specificationId)).map(product => product.productKey));
  const choices = new Map(selections.filter(selection => unmatchedKeys.has(selection.productKey)).map(selection => [selection.productKey, selection]));
  const heading = arabic ? 'مواصفات الكتالوج وصور المنتجات' : 'Catalog specifications and images';

  function selectSheet(productKey: string, value: string) {
    // Product changes must not keep a sheet attached to an item that is no
    // longer selected, or override an exact model's automatic catalog match.
    const next = new Map(choices);
    if (value === noMatchingSheet) next.set(productKey, { productKey, specificationId: null });
    else if (catalogById.has(value)) next.set(productKey, { productKey, specificationId: value });
    else next.delete(productKey);
    onChange([...next.values()]);
  }

  if (!products.length) return null;

  return <section aria-label={heading} data-catalog-sheet-selector className={`${card} min-w-0 space-y-5`}>
    <div>
      <h2 className="text-base font-semibold text-slate-900">{heading}</h2>
      <p id={`${prefix}-help`} className="mt-2 text-sm leading-6 text-slate-600">{arabic
        ? 'تُدرج أوراق المنتجات المختارة فقط. اختر ورقة الكتالوج المطابقة تمامًا للبنود القديمة التي تحمل اسمًا عامًا.'
        : 'Only sheets for the selected products are included. Choose the exact catalog sheet for older items with a generic name.'}</p>
    </div>

    <div className="space-y-4">{products.map((product, index) => {
      const automatic = product.specificationId ? catalogById.get(product.specificationId) : undefined;
      const choice = choices.get(product.productKey);
      const value = choice?.specificationId === null ? noMatchingSheet
        : choice && catalogById.has(choice.specificationId) ? choice.specificationId : '';
      const specification = automatic ?? (value && product.systemModel === undefined ? catalogById.get(value) : undefined);
      const image = specification?.images[0];
      const productLabel = term(product.name) + (product.systemModel ? ` · ${product.systemModel}` : '');
      const operatingLabels = [product.openingType, product.openingDirection].filter((value): value is string => Boolean(value)).map(value => term(value)).filter(value => value !== productLabel);
      const contextualLabel = productLabel + (operatingLabels.length ? ` (${operatingLabels.join(' · ')})` : '');
      const label = arabic ? `ورقة مواصفات الكتالوج للمنتج: ${contextualLabel}` : `Catalog specification sheet for ${contextualLabel}`;
      const selectId = `${prefix}-${index}`;
      const helpId = `${selectId}-help`;

      return <div key={product.productKey} className="min-w-0 rounded-md border border-slate-200 bg-slate-50 p-4">
        <div className="flex min-w-0 flex-col gap-4 sm:flex-row sm:items-start">
          <div className="min-w-0 flex-1">
            <h3 className="break-words text-sm font-semibold text-slate-900"><bdi dir="auto">{productLabel}</bdi></h3>
            {(product.openingType || product.openingDirection) && <p className="mt-1 text-xs leading-5 text-slate-600">
              {[product.openingType, product.openingDirection].filter(Boolean).map(value => term(value)).join(' · ')}
            </p>}

            {automatic ? <div className="mt-3 text-sm leading-6">
              <p className="text-slate-600">{arabic ? 'ورقة الكتالوج المطابقة للموديل المختار' : 'Catalog sheet matching the selected model'}</p>
              <p className="font-medium text-slate-900"><bdi dir="auto">{automatic.name[language]}</bdi></p>
            </div> : <>
              <label htmlFor={selectId} className="mt-3 block text-sm text-slate-700">{label}</label>
              <select
                id={selectId}
                value={value}
                required
                aria-invalid={!value}
                aria-describedby={`${prefix}-help ${helpId}`}
                onChange={event => selectSheet(product.productKey, event.target.value)}
                className={field}
              >
                <option value="">{arabic ? 'اختر ورقة الكتالوج المطابقة' : 'Choose matching catalog sheet'}</option>
                {product.systemModel === undefined && catalogSpecifications.map(sheet => <option key={sheet.id} value={sheet.id}>{sheet.name[language]}</option>)}
                <option value={noMatchingSheet}>{arabic ? 'لا توجد ورقة مطابقة في الكتالوج' : 'No matching sheet in catalog'}</option>
              </select>
              <p id={helpId} role={value === noMatchingSheet ? 'status' : undefined} className={`mt-2 text-xs leading-5 ${value === noMatchingSheet ? 'text-amber-800' : 'text-slate-600'}`}>{value === noMatchingSheet
                ? arabic ? 'لم تُرفق مواصفات من الكتالوج أو صورة لهذا المنتج.' : 'This product has no catalog specification or product image attached.'
                : arabic ? 'اختر الورقة المطابقة لإرفاق المواصفات الأصلية وصورة المنتج من الكتالوج.' : 'Choose the matching sheet to attach the catalog specifications and product image.'}</p>
            </>}
          </div>

          {specification && image && <figure className="min-w-0 shrink-0 sm:w-36">
            <img
              src={`/catalog/specifications/${image.file}`}
              alt={image.alt[language]}
              width={image.width}
              height={image.height}
              className="h-28 w-36 max-w-full rounded-md border border-slate-200 bg-white p-2 object-contain"
            />
            <figcaption className="mt-2 max-w-64 text-xs leading-5 text-slate-600 sm:max-w-none">
              <span className="block"><bdi dir="auto">{specification.name[language]}</bdi></span>
              {specification.sourceLabel ? specification.sourceLabel[language] : specification.sourcePage !== undefined
                ? <>{arabic ? 'صفحة الكتالوج ' : 'Catalog page '}<bdi>{formatNumber(specification.sourcePage)}</bdi></> : null}
            </figcaption>
          </figure>}
        </div>
      </div>;
    })}</div>
  </section>;
}
