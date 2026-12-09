import assert from 'node:assert/strict';
import test from 'node:test';
import { typeScriptModules } from './helpers/load-typescript-module.mjs';

const { quotationRoles } = typeScriptModules()('lib/auth/permissions');
const projectId = '11111111-1111-4111-8111-111111111111';
const actorId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const jsx = (type, props) => ({ type, props });

function pageFixture(role) {
 const allowedRoles = [];
 const { default: Page } = typeScriptModules({
  'react/jsx-runtime': { jsx, jsxs: jsx },
  'next/navigation': { redirect: path => { throw new Error(`REDIRECT:${path}`); } },
  '@/components/intake/RegistrationShell': { RegistrationShell: 'RegistrationShell' },
  '@/components/workflow/ContractWorkspace': { ContractWorkspace: 'ContractWorkspace' },
  '@/lib/auth/adminServer': { requireRole: async allowed => {
   allowedRoles.push([...allowed]);
   return allowed.includes(role) ? { ok: true, role, user: { id: actorId } } : { ok: false, status: 403 };
  } },
 })('app/contract/[projectId]/page');
 return { allowedRoles, render: () => Page({ params: Promise.resolve({ projectId }) }) };
}

test('the authenticated contract page permits Admin and Indoor Sales printing independently of paper-signing consent', async () => {
 for (const role of quotationRoles) {
  const x = pageFixture(role), rendered = await x.render(), workspace = rendered.props.children;
  assert.equal(workspace.type, 'ContractWorkspace');
  assert.equal(workspace.props.allowPrinting, role === 'Admin' || role === 'Indoor Sales', `${role} print access must follow the explicit Admin and Indoor Sales grant`);
  assert.equal(workspace.props.allowPaperSigning, role === 'Indoor Sales', 'Printing does not widen the Indoor Sales paper-signing exception');
  assert.deepEqual(x.allowedRoles, [[...quotationRoles]], 'Page access remains bound to authenticated quotation roles');
 }
 for (const role of ['Branch Manager', 'Outdoor Sales', 'Accountant', 'Finance Manager', 'Operations Manager', null]) {
  await assert.rejects(pageFixture(role).render(), /REDIRECT:\/unauthorized/);
 }
});

function overviewFixture({ role = 'Admin', withRevision = false, revisionReason = 'client_name_correction', empty = false, kind = 'contract' } = {}) {
 const original = { number: 'KH-PRJ-202612-0074-2', quotation: { version: 2, total: 1000000, lines: [], additionalItems: [] }, project: { number: 'PRJ-202612-0074' } };
 const revised = { ...original, number: original.number + '-R1', quotation: { ...original.quotation, total: 1250000, version: 3 } };
 const historical = { ...original, number: original.number + '-HISTORY', quotation: { ...original.quotation, total: 750000, version: 1 } };
 const evidence = { method: 'digital', signer: 'Original signer', signature: 'data:image/png;base64,SAVED' };
 const signedAt = '2026-12-08T08:00:00Z';
 const revision = { id: '22222222-2222-4222-8222-222222222222', document_revision: 1, revision: 1, status: 'pending_approval', revision_reason: revisionReason, contract: revised, signed_at: null, evidence: null, superseded_at: null };
 const data = {
  actor: { id: actorId, role }, project: { id: projectId, project_number: 'PRJ-202612-0074' },
  history: [{ version: 1, contract: historical, quotation: historical.quotation }],
  flow: empty ? null : { contract: original, quotation: original.quotation, signed_at: signedAt, evidence },
  documentRevisions: withRevision ? [revision] : [], contractPayment: { status: 'unconfirmed', receipt: null },
 };
 const states = []; let cursor = 0;
 const { ProjectDocuments } = typeScriptModules({
  react: { useState(initial) { const index = cursor++; if (!(index in states)) states[index] = initial; return [states[index], value => { states[index] = value; }]; } },
  'react/jsx-runtime': { jsx, jsxs: jsx },
  'next/link': { default: 'Link' },
  '@/components/i18n/I18nProvider': { useI18n: () => ({ term: value => value, formatNumber: String, formatDateTime: String }) },
  '@/components/contracts/SavedContractDocument': { SavedContractDocument: 'SavedContractDocument' },
  '@/components/contracts/ContractPrintRestriction': { ContractPrintRestriction: 'ContractPrintRestriction' },
  '@/components/contracts/ContractRevisionActions': { ContractRevisionActions: 'ContractRevisionActions' },
  './FinanceContractPrint': { FinanceContractPrintButton: 'ContractPrintButton' },
  './CommercialDocument': Object.fromEntries(['DocumentFooter', 'DocumentHeader', 'DocumentPaper', 'DocumentParties', 'OpeningSchedule'].map(name => [name, name])),
  './ui': { card: 'card', secondary: 'secondary', Notice: 'Notice' },
  '@/components/quotations/QuotationCatalogSpecifications': { QuotationCatalogSpecifications: 'QuotationCatalogSpecifications' },
 })('components/workflow/ProjectOverviewDocuments');
 const render = () => { cursor = 0; return ProjectDocuments({ data, kind, onRevisionUpdated() {} }); };
 function nodes(node) { if (!node || typeof node !== 'object') return []; if (Array.isArray(node)) return node.flatMap(nodes); return [node, ...nodes(node.props?.children)]; }
 const all = () => nodes(render());
 const one = type => all().find(node => node.type === type);
 const select = value => one('select').props.onChange({ target: { value } });
 return { data, original, revised, historical, evidence, signedAt, revision, all, one, select };
}

test('Admin and Indoor Sales project documents expose printing without the screen-only restriction', () => {
 for (const role of ['Admin', 'Indoor Sales']) {
  const x = overviewFixture({ role }), before = structuredClone(x.data);
  const print = x.one('ContractPrintButton');
  assert.ok(print, role);
  assert.equal(x.one('ContractPrintRestriction'), undefined, 'A permitted print portal cannot coexist with a rule that hides the whole body');
  assert.equal(print.props.contract, x.original);
  assert.equal(print.props.signedAt, x.signedAt);
  assert.equal(print.props.evidence, x.evidence);
  assert.deepEqual(x.data, before, 'Offering print must not alter contract status or signature evidence');
 }
});

test('an unsigned R1 revision prints its own saved snapshot before approval, signature, or payment', () => {
 const x = overviewFixture({ withRevision: true }), before = structuredClone(x.data);
 const print = x.one('ContractPrintButton');
 assert.ok(print);
 assert.equal(print.props.contract, x.revised);
 assert.equal(print.props.documentRevision, x.revision);
 assert.equal(print.props.signedAt, null);
 assert.equal(print.props.evidence, null, 'The original contract signature must not appear on an unsigned revised copy');
 assert.equal(print.props.payment, x.data.contractPayment);
 assert.equal(x.one('ContractRevisionActions').props.allowPaperSigning ?? false, false, 'Admin printing does not permit hard-copy attestation');
 assert.deepEqual(x.data, before);
});

test('switching between revision, original, and historical copies prints only the selected saved contract', () => {
 const x = overviewFixture({ withRevision: true });
 assert.equal(x.one('ContractPrintButton').props.contract, x.revised);
 x.select('current');
 assert.equal(x.one('ContractPrintButton').props.contract, x.original);
 assert.equal(x.one('ContractPrintButton').props.evidence, x.evidence);
 x.select('1');
 assert.equal(x.one('ContractPrintButton').props.contract, x.historical);
 assert.equal(x.one('ContractPrintButton').props.signedAt ?? null, null);
 assert.equal(x.one('ContractPrintButton').props.evidence ?? null, null);
 x.select(`document-${x.revision.id}`);
 assert.equal(x.one('ContractPrintButton').props.contract, x.revised);
 assert.equal(x.one('ContractPrintButton').props.evidence, null);
});

test('scope additions and skylight removals do not reuse the original contract payment summary', () => {
 for (const revisionReason of ['scope_addition', 'skylight_removal']) {
  const x = overviewFixture({ withRevision: true, revisionReason });
  assert.equal(x.one('ContractPrintButton').props.payment, undefined);
 }
});

test('other sales, management, and non-commercial roles retain the contract print restriction', () => {
 for (const role of ['Sales Manager', 'Sales Director', 'Company Owner', 'CEO', 'Branch Manager', 'Outdoor Sales', 'Project Engineer', 'Accountant', 'Finance Manager', 'Operations Manager']) {
  const x = overviewFixture({ role, withRevision: true });
  assert.equal(x.one('ContractPrintButton'), undefined, role);
  assert.ok(x.one('ContractPrintRestriction'), role);
 }
});

test('missing contracts and quotation documents do not expose a contract print action', () => {
 const empty = overviewFixture({ empty: true });
 assert.equal(empty.one('ContractPrintButton'), undefined);
 const quote = overviewFixture({ kind: 'quotation' });
 assert.equal(quote.one('ContractPrintButton'), undefined);
 assert.equal(quote.one('ContractPrintRestriction'), undefined);
 assert.ok(quote.all().find(node => node.type === 'button' && node.props.children === 'Print quotation'));
});
