import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as jsx from 'react/jsx-runtime';
import { typeScriptModules } from './helpers/load-typescript-module.mjs';

const sourceLabel = { en: 'Supplied Turkish curtain wall specification sheet', ar: 'ورقة مواصفات الكيرتن التركي المرفقة' };
const styles = Object.fromEntries([...readFileSync(new URL('../src/components/quotations/QuotationCatalogSpecifications.module.css', import.meta.url), 'utf8').matchAll(/\.([a-zA-Z_][\w-]*)/g)].map(([, name]) => [name, name]));
const sheet = {
  id: 'attachment', name: { en: 'Turkish Curtain Wall', ar: 'كيرتن تركي' },
  category: { en: 'Curtain wall', ar: 'كيرتن وول' }, summary: { en: 'Supplied specifications', ar: 'المواصفات المرفقة' },
  images: [{ file: 'supplied-photo.webp', kind: 'photo', alt: { en: 'Supplied product photograph', ar: 'صورة المنتج المرفقة' }, width: 640, height: 480 }],
  specs: [{ label: { en: 'Section dimensions', ar: 'أبعاد المقطع' }, value: { en: 'Width 5 cm; length 10 cm; thickness 1.8 mm', ar: 'العرض 5 سم؛ الطول 10 سم؛ السمك 1.8 ملم' } }],
};
function render(specification, locale) {
  const load = typeScriptModules({
    'react/jsx-runtime': jsx,
    '@/components/i18n/I18nProvider': { useI18n: () => ({ locale, formatNumber: value => String(value) }) },
    '@/components/workflow/CommercialDocument': {
      DocumentHeader: () => React.createElement('header', null, 'Alumex'),
      DocumentFooter: ({ reference }) => React.createElement('footer', null, reference),
    },
    '@/data/catalogSpecifications.json': [specification],
    '@/lib/quotations/catalogSpecificationSelection': { selectedCatalogSpecifications: () => [{ id: specification.id, quotedNames: ['Turkish Curtain Wall'] }] },
    './QuotationCatalogSpecifications.module.css': styles,
  });
  const { QuotationCatalogSpecifications } = load('components/quotations/QuotationCatalogSpecifications');
  return renderToStaticMarkup(React.createElement(QuotationCatalogSpecifications, { quote: { createdAt: '2026-12-16T08:00:00Z' }, reference: 'QT-SOURCE-TEST' }));
}
for (const locale of ['en', 'ar']) {
  test(`${locale}: supplied specifications keep their actual source and one product photograph`, () => {
    const html = render({ ...sheet, sourceLabel }, locale);
    assert.ok(html.includes(sourceLabel[locale]));
    assert.doesNotMatch(html, /Alumex catalog|PDF page|كتالوج الومكس|صفحة PDF/);
    assert.equal((html.match(/<img\b/g) ?? []).length, 1);
    assert.ok(html.includes('/catalog/specifications/supplied-photo.webp'));
    assert.ok(html.includes('QT-SOURCE-TEST'));
  });
  test(`${locale}: a supplied-source label takes precedence over an unrelated PDF page`, () => {
    const html = render({ ...sheet, sourceLabel, sourcePage: 99 }, locale);
    assert.ok(html.includes(sourceLabel[locale]));
    assert.doesNotMatch(html, /PDF|99/);
  });
  test(`${locale}: original catalog specifications retain the established PDF attribution`, () => {
    const html = render({ ...sheet, sourcePage: 8 }, locale);
    assert.ok(html.includes(locale === 'ar' ? 'المصدر: كتالوج الومكس · صفحة PDF رقم ' : 'Source: Alumex catalog · PDF page '));
    assert.ok(html.includes('<bdi>8</bdi>'));
  });
}
test('a sheet without source metadata never invents a PDF citation or page number', () => {
  const html = render(sheet, 'en');
  assert.doesNotMatch(html, /Source:|PDF|NaN|undefined/);
});
