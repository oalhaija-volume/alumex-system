import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import * as dates from '../src/lib/dates.ts';

const en = JSON.parse(readFileSync(new URL('../messages/en.json', import.meta.url)));
const ar = JSON.parse(readFileSync(new URL('../messages/ar.json', import.meta.url)));
const cache = new Map();
function load(url) {
  if (cache.has(url.href)) return cache.get(url.href);
  const exports = {};
  cache.set(url.href, exports);
  const source = ts.transpileModule(readFileSync(url, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  new Function('require', 'exports', source)(name => {
    if (name === './i18n') return { messagesByLocale: { en, ar } };
    if (name === './dates') return dates;
    return load(new URL(`${name}.ts`, url));
  }, exports);
  return exports;
}

const { defaultSkylightSnapshot, validateSkylightSnapshot, calculateSnapshotSellingPrice } = load(new URL('../src/lib/skylight-engine/snapshot.ts', import.meta.url));
const { translateError } = load(new URL('../src/lib/i18nFormatting.ts', import.meta.url));
const genericArabic = ar.terms['Unable to complete this action. Please try again or contact the administrator.'];

function calculation() {
  const snapshot = defaultSkylightSnapshot();
  snapshot.project = { ...snapshot.project, length: 4, width: 3, screwCount: 0 };
  snapshot.prices = { ...snapshot.prices, curbConcrete: '0', curbCapping: '0', curbFlashing: '0' };
  snapshot.currency.iqdPerUsd = '1540';
  return snapshot;
}

function localizedFailure(run, expectedEnglish, expectedArabic) {
  assert.throws(run, error => {
    assert.equal(error.message, expectedEnglish);
    const message = translateError('ar', error.message);
    assert.equal(message, expectedArabic);
    assert.notEqual(message, genericArabic);
    assert.equal(translateError('en', message), expectedEnglish);
    return true;
  });
}

test('an unfinished draft stays saveable while completion explains the missing exchange rate in Arabic', () => {
  const snapshot = calculation();
  snapshot.currency.iqdPerUsd = '';
  assert.equal(validateSkylightSnapshot(snapshot).currency.iqdPerUsd, '');
  localizedFailure(() => calculateSnapshotSellingPrice(snapshot),
    'Enter a valid IQD exchange rate before updating the quotation.',
    'أدخل سعر صرف صحيحاً للدينار العراقي قبل تحديث عرض السعر.');
});

test('incomplete quantities and prices explain what the engineer must complete', () => {
  for (const missing of ['quantity', 'price']) {
    const snapshot = calculation();
    if (missing === 'quantity') delete snapshot.project.screwCount;
    else delete snapshot.prices.curbConcrete;
    assert.ok(validateSkylightSnapshot(snapshot));
    localizedFailure(() => calculateSnapshotSellingPrice(snapshot),
      'Complete all skylight quantities and prices before updating the quotation.',
      'أكمل جميع كميات السكايلايت وأسعاره قبل تحديث عرض السعر.');
  }
});

test('invalid prices and unsupported calculator versions remain actionable in Arabic', () => {
  const snapshot = calculation();
  snapshot.prices.other = '-1';
  localizedFailure(() => validateSkylightSnapshot(snapshot),
    'Enter valid nonnegative skylight prices.',
    'أدخل أسعاراً رقمية صحيحة للسكايلايت تساوي صفراً أو أكثر.');
  localizedFailure(() => validateSkylightSnapshot({ ...calculation(), engineVersion: 'unsupported' }),
    'Invalid skylight design or calculator version.',
    'تصميم السكايلايت أو إصدار الحاسبة غير صالح. أعد تحميل الحاسبة وحدّث التصميم.');
});

test('the server save failure wording is localized while unknown diagnostics stay hidden', () => {
  assert.equal(translateError('ar', 'Unable to save the skylight calculation.'), 'تعذر حفظ حساب السكايلايت.');
  assert.equal(translateError('ar', 'Opaque internal database error'), genericArabic);
});
