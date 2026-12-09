import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as jsxRuntime from 'react/jsx-runtime';
import { typeScriptModules } from './helpers/load-typescript-module.mjs';

const signatureLine = 'Name: ____________________ Date: ____________________';
const signedAt = '2026-12-09T10:00:00Z';
const contract = {
 number: 'CT-PAPER-0187', createdAt: '2026-12-09T08:00:00Z', template: 'residential',
 client: { name: 'Paper client', mobile: null }, project: { name: 'Saved project', number: 'PRJ-0187', branch: 'Karkh' },
 quotation: { version: 1, lines: [], additionalItems: [], total: 1000000, currency: 'IQD' },
 terms: [{ title: 'Saved contract terms', text: 'The complete saved agreement.' }],
};

function fixture(locale) {
 const { terms } = JSON.parse(readFileSync(new URL(`../messages/${locale}.json`, import.meta.url), 'utf8'));
 const term = key => terms[key] ?? key;
 const { SavedContractDocument } = typeScriptModules({
  'react/jsx-runtime': jsxRuntime,
  '@/components/i18n/I18nProvider': { useI18n: () => ({ term, formatDateTime: value => `SAVED DATE ${value}` }) },
  './AgreementTypography.module.css': { body: 'agreement-body' },
  './Agreement2027Document': { Agreement2027Document: () => React.createElement('section', { 'data-source-agreement': true }) },
  './ContractPaymentSummary': { ContractPaymentSummary: () => null },
  '@/components/workflow/CommercialDocument': {
   DocumentPaper: ({ children }) => React.createElement('article', null, children),
   DocumentHeader: ({ number }) => React.createElement('header', null, number),
   DocumentParties: ({ client }) => React.createElement('p', null, client.name),
   ContractTerms: ({ terms }) => React.createElement('p', null, terms.map(row => row.text).join(' ')),
   OpeningSchedule: () => null,
   DocumentFooter: () => null,
  },
 })('components/contracts/SavedContractDocument');
 return { term, render: props => renderToStaticMarkup(React.createElement(SavedContractDocument, { contract, ...props })) };
}

for (const locale of ['en', 'ar']) {
 test(`${locale}: an unsigned saved contract provides a blank space for the client's paper signature`, () => {
  const { render, term } = fixture(locale), before = structuredClone(contract);
  for (const props of [{}, { signedAt: null, evidence: null }]) {
   const html = render(props);
   assert.match(html, /data-contract-signature-space/);
   assert.ok(html.includes(term(signatureLine)), 'The printed name and date fields use the selected language');
   assert.ok(html.includes(term('Client signature')));
   assert.ok(html.includes('Paper client'));
   assert.ok(html.includes('The complete saved agreement.'));
   assert.equal(html.includes('SAVED DATE'), false);
   assert.equal(html.includes('<img'), false, 'Printing an unsigned contract must not invent signature evidence');
  }
  assert.deepEqual(contract, before, 'Preparing the hard copy preserves the saved contract');
 });

 test(`${locale}: a digitally signed saved contract preserves its signature without an empty signing block`, () => {
  const { render } = fixture(locale);
  const evidence = { method: 'digital', signer: 'Original digital signer', signature: 'data:image/png;base64,ORIGINAL' };
  const html = render({ signedAt, evidence });
  assert.doesNotMatch(html, /data-contract-signature-space/);
  assert.ok(html.includes('Original digital signer'));
  assert.ok(html.includes(`SAVED DATE ${signedAt}`));
  assert.ok(html.includes('src="data:image/png;base64,ORIGINAL"'));
 });

 test(`${locale}: a recorded hard-copy signature keeps its signer and date without another blank signing block`, () => {
  const { render, term } = fixture(locale);
  const html = render({ signedAt, evidence: { method: 'hard_copy', signer: 'Original paper signer' } });
  assert.doesNotMatch(html, /data-contract-signature-space/);
  assert.ok(html.includes('Original paper signer'));
  assert.ok(html.includes(`SAVED DATE ${signedAt}`));
  assert.ok(html.includes(term('Client signed hard copy')));
  assert.equal(html.includes('<img'), false);
 });
}

test('source-pdf agreement stationery keeps its own signature section without a duplicate blank block', () => {
 const { render } = fixture('en');
 const html = render({ contract: { ...contract, agreement2027: { documentLayout: 'source-pdf-2027', fields: {} } }, signedAt: null, evidence: null });
 assert.match(html, /data-source-agreement/);
 assert.doesNotMatch(html, /data-contract-signature-space/);
});
