import assert from 'node:assert/strict';
import test from 'node:test';
import { typeScriptModules } from './helpers/load-typescript-module.mjs';

const load = typeScriptModules();
const { offlineQuotationProject, offlineQuotationProjectColumns, offlineQuotationFlow } = load('lib/offline/quotationSnapshots');
const { projectDocumentReference } = load('lib/projects/sharedReference');
const base = {
  id: 'synthetic-project', project_number: 'RA-202612-4052', reference_scheme: 'shared-v1',
  project_name: 'Synthetic project', address: 'Synthetic address', building_type: 'residential',
  branch: 'Karkh', governorate: null, sales_status: 'quotation_in_progress', additional_openings_state: null,
  created_by: 'synthetic-creator', project_notes: 'Private note', client_id: 'synthetic-client',
};

test('offline full and shared-price projections retain the authoritative filing marker', () => {
  assert(offlineQuotationProjectColumns.split(',').includes('reference_scheme'));
  for (const access of ['full', 'prices']) {
    const projected = offlineQuotationProject(base, access);
    assert.equal(projected.reference_scheme, 'shared-v1');
    assert.equal(projectDocumentReference(projected, 4, 'LEGACY'), 'RA-202612-4052-R4');
  }
  const prices = offlineQuotationProject(base, 'prices');
  assert.equal(prices.created_by, undefined);
  assert.equal(prices.project_notes, undefined);
  assert.equal(prices.client_id, undefined);
});

test('legacy shared-price projections retain their exact prior shape and reference', () => {
  for (const marker of [undefined, null]) {
    const legacy = { ...base, project_number: 'PRJ-202612-0038', reference_scheme: marker };
    const projected = offlineQuotationProject(legacy, 'prices');
    assert.deepEqual(projected, {
      id: base.id, project_number: legacy.project_number, project_name: base.project_name,
      address: base.address, building_type: base.building_type, branch: base.branch,
      governorate: null, sales_status: base.sales_status, additional_openings_state: null,
    });
    assert.equal(projectDocumentReference(projected, undefined, 'QT-PRJ-202612-0038-R2'), 'QT-PRJ-202612-0038-R2');
  }
});

test('offline quote transport preserves the saved copy while keeping contract evidence private', () => {
  const quote = { version: 2, referenceCopy: 7, number: 'RA-202612-4052-R7', total: 1000000 };
  const result = offlineQuotationFlow({ project_id: base.id, revision: 9, quotation: quote,
    contract: { private: true }, evidence: { signature: 'private' }, stage: 'contract', signed_at: null });
  assert.equal(result.quotation, quote);
  assert.equal(result.quotation.referenceCopy, 7);
  assert.equal(result.contract, null);
  assert.deepEqual(result.evidence, { recorded: true });
});
