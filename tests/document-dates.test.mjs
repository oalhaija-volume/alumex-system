import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as jsx from 'react/jsx-runtime';
import { formatBusinessDate } from '../src/lib/dates.ts';
import * as projectBranches from '../src/lib/intake/projectBranch.ts';

function load(path, dependencies = {}) {
  const source = ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  new Function('require', 'exports', source)(name => {
    assert.ok(name in dependencies, `Unexpected dependency: ${name}`);
    return dependencies[name];
  }, exports);
  return exports;
}
const catalogRules = load('../src/lib/workflow/catalogRules.ts');
const alumexModels = load('../src/lib/workflow/alumexModels.ts', { './catalogRules': catalogRules });
const itemAreaSummary = load('../src/lib/quotations/itemAreaSummary.ts', { '../workflow/alumexModels': alumexModels });

for (const locale of ['en', 'ar']) for (const kind of ['Quotation', 'Contract']) test(`${locale} ${kind} issue date uses English digits and DD/MM/YYYY`, () => {
  const exports = {};
  const source = ts.transpileModule(readFileSync(new URL('../src/components/workflow/CommercialDocument.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  new Function('require', 'exports', source)(name => {
    if (name === 'react/jsx-runtime') return jsx;
    if (name === '@/lib/intake/projectBranch') return projectBranches;
    if (name === '@/components/i18n/I18nProvider') return { useI18n: () => ({ locale, term: value => value, formatDate: formatBusinessDate }) };
    if (name === '@/lib/quotations/clientPricing') return {};
    if (name === '@/lib/quotations/itemGroups') return {};
    if (name === '@/lib/quotations/itemAreaSummary') return itemAreaSummary;
    if (name === '@/lib/workflow/pricing' || name === './OpeningAreaIndicator') return {};
    throw Error(name);
  }, exports);
  const html = renderToStaticMarkup(React.createElement(exports.DocumentHeader, { kind, number: 'DATE-TEST', createdAt: '2026-12-31T21:05:00Z' }));
  assert.match(html, /<bdi dir="ltr">01\/01\/2027<\/bdi>/);
});
