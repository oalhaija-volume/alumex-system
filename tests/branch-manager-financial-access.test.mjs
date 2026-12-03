import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture, project, projectId } from './project-overview-fixture.mjs';

const commercialTables = ['sales_workflows', 'quotation_revisions', 'contract_document_revisions'];

test('Branch Manager has no sales price, finance, document-management or sales report permission', () => {
 const x = fixture();
 const roles = x.load('src/lib/auth/roles');
 const capabilities = x.load('src/lib/auth/capabilities');
 const permissions = x.load('src/lib/auth/permissions');
 const reports = x.load('src/lib/reports/contractSales');
 assert.equal(roles.canViewSalesPrices('Branch Manager'), false);
 assert.equal(roles.canViewFinanceValues('Branch Manager'), false);
 for (const capability of ['quotations:manage', 'contracts:manage']) assert.equal(capabilities.roleHasCapability('Branch Manager', capability), false);
 for (const route of ['/contract-sales', '/signed-contracts', `/quotation/${projectId}`, `/contract/${projectId}`]) assert.equal(permissions.canAccessRoute(route, 'Branch Manager'), false, route);
 assert.equal(reports.canViewContractSalesRole('Branch Manager'), false);
 assert.equal(permissions.canViewProjectOverview('Branch Manager'), true);
 for (const role of ['Admin', 'Sales Director', 'CEO', 'Company Owner', 'Sales Manager', 'Indoor Sales']) assert.equal(roles.canViewSalesPrices(role), true, role);
});

for (const branch of ['Karkh', 'Rasafa', 'Najaf']) {
 for (const query of ['?section=quotation', '?section=contract', '?download=signed']) test(`${branch} Branch Manager cannot fetch commercial documents: ${query}`, async () => {
  const x = fixture({ branch, row: project({ branch }) });
  const response = await x.get(query);
  assert.equal(response.status, 403);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(x.reads.map(read => read.table), ['projects']);
  assert.deepEqual(x.downloads, []);
  assert.doesNotMatch(JSON.stringify(await response.json()), /CT-FROZEN|quotation|private-signed-file/);
 });

 test(`${branch} Branch Manager legacy overview preserves progress without any priced snapshots`, async () => {
  const x = fixture({ branch, row: project({ branch }) });
  const before = structuredClone(x.tables);
  const response = await x.get('');
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.project.sales_status, 'transferred_to_operations');
  assert.equal(data.project.status, 'Contract');
  assert.equal(data.client.name, 'Current client');
  assert.equal(data.openings.length, 1);
  assert.equal(data.flow, null);
  assert.deepEqual(data.history, []);
  assert.deepEqual(data.documentRevisions, []);
  assert.equal(data.signedCopyAvailable, false);
  assert.ok(x.reads.every(read => !commercialTables.includes(read.table)));
  assert.doesNotMatch(JSON.stringify(data), /CT-FROZEN|"total"|"currency"|private-signed-file/);
  assert.deepEqual(x.downloads, []);
  assert.deepEqual(x.tables, before);
 });
}

for (const section of ['quotation', 'contract']) test(`overview data loader also withholds ${section} snapshots from Branch Manager`, async () => {
 const x = fixture();
 const server = x.load('src/lib/workflow/projectOverviewServer');
 const access = await server.projectOverviewAccess(projectId);
 const data = await server.loadProjectOverview(access, section, true);
 assert.equal(data.flow, null);
 assert.deepEqual(data.history, []);
 assert.deepEqual(data.documentRevisions, []);
 assert.equal(data.signedCopyAvailable, false);
 assert.ok(x.reads.every(read => !commercialTables.includes(read.table)));
});
