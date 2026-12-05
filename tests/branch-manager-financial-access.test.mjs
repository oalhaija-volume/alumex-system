import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture, project, projectId } from './project-overview-fixture.mjs';

const commercialTables = ['sales_workflows', 'quotation_revisions', 'contract_document_revisions'];

test('Branch Manager can read project commercial documents without Finance, editing or sales report permissions', () => {
 const x = fixture();
 const roles = x.load('src/lib/auth/roles');
 const capabilities = x.load('src/lib/auth/capabilities');
 const permissions = x.load('src/lib/auth/permissions');
 const reports = x.load('src/lib/reports/contractSales');
 assert.equal(roles.canViewSalesPrices('Branch Manager'), false);
 assert.equal(roles.canViewFinanceValues('Branch Manager'), false);
 assert.equal(permissions.canViewProjectCommercialDocuments('Branch Manager'), true);
 assert.equal(permissions.canViewProjectCommercialDocuments(null), false);
 for (const capability of ['quotations:manage', 'contracts:manage']) assert.equal(capabilities.roleHasCapability('Branch Manager', capability), false);
 for (const route of ['/finance', '/contract-sales', '/signed-contracts', `/quotation/${projectId}`, `/contract/${projectId}`]) assert.equal(permissions.canAccessRoute(route, 'Branch Manager'), false, route);
 assert.equal(reports.canViewContractSalesRole('Branch Manager'), false);
 assert.equal(permissions.canViewProjectOverview('Branch Manager'), true);
 for (const role of ['Admin', 'Sales Director', 'CEO', 'Company Owner', 'Sales Manager', 'Indoor Sales']) assert.equal(roles.canViewSalesPrices(role), true, role);
});

for (const branch of ['Karkh', 'Rasafa', 'Najaf']) {
 for (const section of ['quotation', 'contract']) test(`${branch} Branch Manager reads only saved own-branch ${section} records`, async () => {
  const x = fixture({ branch, row: project({ branch }) });
  const before=structuredClone(x.tables);
  const response = await x.get('?section='+section), data=await response.json();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(data.flow.quotation.total,111);
  assert.equal(data.flow.contract.number,'CT-FROZEN');
  assert.equal(data.flow.contract.quotation.total,222,'Frozen contract prices remain independent of the current quotation.');
  assert.equal(data.history[0].quotation.total,99);
  assert.equal(data.history[0].contract.number,'CT-FROZEN');
  assert.equal(data.actor.role,'Branch Manager');
  assert.equal(x.reads[0].table,'projects');
  assert(x.reads.some(read=>read.table==='sales_workflows'));
  assert(x.reads.some(read=>read.table==='quotation_revisions'));
  assert.equal(x.reads.some(read=>read.table==='contract_document_revisions'),section==='contract');
  assert(x.reads.every(read=>!['finance_first_payments','finance_payment_exceptions','project_finance','project_costings'].includes(read.table)));
  assert.equal(Object.hasOwn(data,'contractPayment'),false);
  assert.deepEqual(x.downloads, []);
  assert.doesNotMatch(JSON.stringify(data), /private-path|private-signed-file/);
  assert.deepEqual(x.tables,before);
 });

 test(`${branch} Branch Manager legacy overview keeps own-branch saved snapshots without changing them`, async () => {
  const x = fixture({ branch, row: project({ branch }) });
  const before = structuredClone(x.tables);
  const response = await x.get('');
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.project.sales_status, 'transferred_to_operations');
  assert.equal(data.project.status, 'Contract');
  assert.equal(data.client.name, 'Current client');
  assert.equal(data.openings.length, 1);
  assert.equal(data.flow.contract.number,'CT-FROZEN');
  assert.equal(data.flow.quotation.total,111);
  assert.equal(data.history[0].quotation.total,99);
  assert.deepEqual(data.documentRevisions, []);
  assert.equal(data.signedCopyAvailable, true);
  for(const table of commercialTables)assert(x.reads.some(read=>read.table===table));
  assert.doesNotMatch(JSON.stringify(data), /private-path|private-signed-file/);
  assert.deepEqual(x.downloads, []);
  assert.deepEqual(x.tables, before);
 });

 test(`${branch} Branch Manager downloads its saved signed contract without exposing a storage path`,async()=>{
  const x=fixture({branch,row:project({branch})}),before=structuredClone(x.tables);
  const response=await x.get('?download=signed');
  assert.equal(response.status,200);assert.equal(await response.text(),'%PDF-saved-file');
  assert.equal(response.headers.get('Cache-Control'),'private, no-store');
  assert.equal(response.headers.get('X-Content-Type-Options'),'nosniff');
  assert.deepEqual(x.reads.map(read=>read.table),['projects','sales_workflows']);
  assert.deepEqual(x.downloads,[`${projectId}/private-signed-file`]);assert.deepEqual(x.tables,before);
 });

 for(const query of ['?section=quotation','?section=contract','?download=signed'])test(`${branch} Branch Manager cannot read cross-branch commercial records: ${query}`,async()=>{
  const x=fixture({branch,row:project({branch:branch==='Karkh'?'Rasafa':'Karkh'})});
  const response=await x.get(query);assert.equal(response.status,404);
  assert.deepEqual(x.reads.map(read=>read.table),['projects']);assert.deepEqual(x.downloads,[]);
  assert.doesNotMatch(JSON.stringify(await response.json()),/CT-FROZEN|private-/);
 });
}

for (const section of ['quotation', 'contract']) test(`overview data loader exposes saved own-branch ${section} snapshots to Branch Manager`, async () => {
 const x = fixture();
 const server = x.load('src/lib/workflow/projectOverviewServer');
 const access = await server.projectOverviewAccess(projectId);
 const data = await server.loadProjectOverview(access, section, true);
 assert.equal(data.flow.contract.number,'CT-FROZEN');
 assert.equal(data.flow.quotation.total,111);
 assert.equal(data.history[0].quotation.total,99);
 assert.deepEqual(data.documentRevisions, []);
 assert.equal(data.signedCopyAvailable, true);
 assert(x.reads.some(read=>read.table==='sales_workflows'));
 assert.doesNotMatch(JSON.stringify(data),/private-path|private-signed-file/);
});
