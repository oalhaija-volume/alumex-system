import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import * as jsx from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import { typeScriptModules } from './helpers/load-typescript-module.mjs';

const base = 'RA-202612-4053';
const quote = { version: 3, referenceCopy: 8, lines: [], additionalItems: [], total: 100000,
  currency: 'IQD', createdAt: '2026-12-14T09:00:00Z', preparedBy: 'author' };
const project = { id: 'synthetic-project', project_name: 'Synthetic project', project_number: base,
  reference_scheme: 'shared-v1', branch: 'Karkh', address: 'Synthetic address' };

function render({ locale = 'en', copy = 8, amendment = false, legacy = false } = {}) {
  const term = (key, values = {}) => String(key).replace(/\{(\w+)\}/g, (match, name) => values[name] ?? match);
  const translation = { locale, term, formatNumber: String, formatMoney: String, formatDate: String, formatDateTime: String };
  const dependencies = {
    react: React, 'react/jsx-runtime': jsx, 'next/link': ({ children, ...props }) => React.createElement('a', props, children),
    '@/components/i18n/I18nProvider': { useI18n: () => translation },
    '@/components/contracts/SavedContractDocument': { SavedContractDocument: () => null },
    '@/components/contracts/ContractPrintRestriction': { ContractPrintRestriction: () => null },
    '@/components/contracts/ContractRevisionActions': { ContractRevisionActions: () => null },
    '@/components/quotations/QuotationCatalogSpecifications': { QuotationCatalogSpecifications: () => null },
    './FinanceContractPrint': { FinanceContractPrintButton: () => null },
    './ui': { card: 'card', secondary: 'secondary', Notice: () => null },
  };
  const { ProjectDocuments } = typeScriptModules(dependencies)('components/workflow/ProjectOverviewDocuments');
  const data = { actor: { role: 'Admin' }, project: { ...project,
    ...(legacy ? { project_number: 'PRJ-202611-0038', reference_scheme: null } : {}) },
    client: { name: 'Synthetic client', mobile: null }, history: [], documentRevisions: [],
    flow: { quotation: { ...quote, referenceCopy: copy }, contract: null } };
  if (amendment) data.documentRevisions.push({ id: 'amendment', document_revision: 1, revision_reason: 'scope_addition',
    status: 'signed', superseded_at: null, contract: { number: legacy ? 'CT-SAVED-R1' : `${base}-R${copy}`,
      referenceCopy: copy, quotation: { ...quote, referenceCopy: copy }, client: data.client,
      project: { number: data.project.project_number, reference_scheme: data.project.reference_scheme, name: project.project_name, address: '' } } });
  const before = structuredClone(data);
  const html = renderToStaticMarkup(React.createElement(ProjectDocuments, { data, kind: 'quotation', onRevisionUpdated() {} }));
  assert.deepEqual(data, before, 'Displaying the saved copy must not mutate or allocate a reference.');
  return html;
}

for (const locale of ['en', 'ar']) {
  test(`${locale}: the original marked quotation prints its project base with no QT or R1 prefix`, () => {
    const html = render({ locale, copy: 1 });
    assert.match(html, /document-reference[\s\S]*?<bdi dir="ltr">RA-202612-4053<\/bdi>/);
    assert.match(html, /document-footer[\s\S]*?<bdi dir="ltr">RA-202612-4053<\/bdi>/);
    assert.doesNotMatch(html, /QT-RA-|RA-202612-4053-R1/);
  });
  test(`${locale}: saved quotation copies use persisted copy8 rather than raw quotation version3`, () => {
    const html = render({ locale });
    assert.match(html, /document-reference[\s\S]*?<bdi dir="ltr">RA-202612-4053-R8<\/bdi>/);
    assert.match(html, /document-footer[\s\S]*?<bdi dir="ltr">RA-202612-4053-R8<\/bdi>/);
    assert.doesNotMatch(html, /RA-202612-4053-R3|QT-RA-/);
    assert.match(html, /value="current"[^>]*>Revision 8 · Current/);
  });
  test(`${locale}: a signed amendment prints copy12 without deriving identity from document_revision1`, () => {
    const html = render({ locale, copy: 12, amendment: true });
    assert.match(html, /document-reference[\s\S]*?<bdi dir="ltr">RA-202612-4053-R12<\/bdi>/);
    assert.match(html, /document-footer[\s\S]*?<bdi dir="ltr">RA-202612-4053-R12<\/bdi>/);
    assert.doesNotMatch(html, /QT-RA-|-A1/);
    assert.match(html, /value="document-amendment"[^>]*>Quotation amendment 12 · Signed/);
  });
}

test('unmarked historical quotation and amendment references retain their existing overview format', () => {
  assert.match(render({ legacy: true }), />QT-PRJ-202611-0038-3<\/bdi>/);
  assert.match(render({ legacy: true, amendment: true }), />QT-PRJ-202611-0038-R3-A1<\/bdi>/);
  assert.match(render({ legacy: true, amendment: true }), />Quotation amendment 1 · Signed/);
});

test('contract banners and review notices show the filing copy while keeping internal IDs unchanged', () => {
  const term = (key, values = {}) => String(key).replace(/\{(\w+)\}/g, (match, name) => values[name] ?? match);
  const contract = { number: `${base}-R12`, referenceCopy: 12, quotation: { ...quote }, terms: [],
    createdAt: quote.createdAt, client: { name: 'Synthetic client', mobile: null },
    project: { number: base, reference_scheme: 'shared-v1', name: 'Synthetic project', address: '' } };
  const revision = { id: 'saved-internal-id', project_id: 'project', document_revision: 1, revision: 7,
    contract, status: 'signed', superseded_at: '2026-12-15T00:00:00Z',
    evidence: { method: 'hard_copy', historicalPaperSignature: true }, source_signed_at: null };
  const ui = { card: 'card', secondary: 'secondary', field: 'field', button: 'button', Notice: () => null };
  const loader = typeScriptModules({ react: React, 'react/jsx-runtime': jsx,
    '@/components/i18n/I18nProvider': { useI18n: () => ({ term, locale: 'en', formatNumber: String, formatMoney: String, formatDate: String, formatDateTime: String }) },
    './AgreementTypography.module.css': {}, './Agreement2027Document': { Agreement2027Document: () => null },
    './ContractPaymentSummary': { ContractPaymentSummary: () => null }, './SignaturePad': { SignaturePad: () => null },
    '@/components/workflow/ui': ui, '@/lib/workflow/workspaceEvents': { notifyWorkspaceChanged() {} },
  });
  const { SavedContractDocument } = loader('components/contracts/SavedContractDocument');
  const { ContractRevisionActions } = loader('components/contracts/ContractRevisionActions');
  const before = structuredClone(revision);
  const saved = renderToStaticMarkup(React.createElement(SavedContractDocument, { contract, documentRevision: revision }));
  const actions = renderToStaticMarkup(React.createElement(ContractRevisionActions, { documentRevision: revision, canManage: false, onUpdated() {} }));
  assert.match(saved, /Contract revision 12/);
  assert.match(actions, /<h2[^>]*>Contract revision 12<\/h2>/);
  if (actions.includes('data-historical-paper-notice')) {
    assert.match(actions, /paper signature was recorded for contract revision 12/);
  }
  assert.deepEqual(revision, before);
  const legacy = { ...contract, number: 'CT-LEGACY', project: { ...contract.project, reference_scheme: undefined } };
  const legacyHtml = renderToStaticMarkup(React.createElement(SavedContractDocument, { contract: legacy, documentRevision: { ...revision, contract: legacy } }));
  assert.match(legacyHtml, /Contract revision 1/);
});

test('the contract selector displays filing copy12 and retains the saved revision ID as its value', () => {
  const term = (key, values = {}) => String(key).replace(/\{(\w+)\}/g, (match, name) => values[name] ?? match);
  const contract = { number: `${base}-R12`, referenceCopy: 12, quotation: { ...quote },
    project: { number: base, reference_scheme: 'shared-v1' } };
  const revision = { id: 'internal-revision-id', document_revision: 1, contract, status: 'signed', superseded_at: null };
  const noop = () => null;
  const loader = typeScriptModules({ react: React, 'react/jsx-runtime': jsx, 'next/link': noop,
    '@/components/i18n/I18nProvider': { useI18n: () => ({ term, formatNumber: String }) },
    './ProjectRecord': { ProjectRecord: noop }, '@/components/contracts/SignaturePad': { SignaturePad: noop },
    '@/components/contracts/Agreement2027Document': { Agreement2027Document: noop },
    '@/components/contracts/SavedContractDocument': { SavedContractDocument: noop },
    '@/components/contracts/ContractRevisionActions': { ContractRevisionActions: noop },
    '@/components/contracts/ContractPaymentSummary': { ContractPaymentSummary: noop },
    '@/components/contracts/ContractPrintRestriction': { ContractPrintRestriction: noop },
    './FinanceContractPrint': { FinanceContractPrintButton: noop }, './SkylightContractAttachment': { SkylightContractAttachment: noop },
    './ui': { card: 'card', field: 'field', Notice: noop, Workspace: ({ children }) => React.createElement('section', null, children),
      useResource: endpoint => ({ data: endpoint.endsWith('contract-revisions') ? { documentRevisions: [revision] } : { flow: { contract }, project: {} }, loading: false }) },
  });
  const { ContractWorkspace } = loader('components/workflow/ContractWorkspace');
  const html = renderToStaticMarkup(React.createElement(ContractWorkspace, { projectId: 'project' }));
  assert.match(html, /value="internal-revision-id"[^>]*>Contract revision 12 · Signed/);
  assert.doesNotMatch(html, /value="12"|Contract revision 1 ·/);
});
