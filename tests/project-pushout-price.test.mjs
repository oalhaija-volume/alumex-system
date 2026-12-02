import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

function modules() {
  const cache = new Map();
  function load(url) {
    if (cache.has(url.href)) return cache.get(url.href);
    const exports = {};
    cache.set(url.href, exports);
    const code = ts.transpileModule(readFileSync(url, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    new Function('require', 'exports', code)(name => load(name.startsWith('@/')
      ? new URL(`../src/${name.slice(2)}.ts`, import.meta.url)
      : new URL(`${name}.ts`, url)), exports);
    return exports;
  }
  return path => load(new URL(`../src/${path}.ts`, import.meta.url));
}

const load = modules();
const { projectQuotationCatalog } = load('lib/workflow/projectPricing');
const { priceQuotation, repriceQuotation } = load('lib/workflow/pricing');
const project = { id: '8fa923dd-9156-4b3d-8a91-e0b56100b197', project_number: 'PRJ-202612-0038' };
const pushoutId = 'd513bde1-3afb-44f7-80a9-6e2462e77043';
const catalog = [
  { id: pushoutId, name: 'Curtain Wall Pushout', category: 'standalone_product', unit: 'item', unit_price: 800000, is_active: true },
  { id: 'other-pushout', name: 'Curtain Wall Pushout', category: 'standalone_product', unit: 'item', unit_price: 800000, is_active: true },
  { id: 'door', name: 'Swing Door', category: 'standalone_product', unit: 'item', unit_price: 250000, is_active: true },
];

test('PRJ-202612-0038 uses 750,000 IQD for only its agreed Pushout product without changing catalog records', () => {
  const before = structuredClone({ project, catalog });
  const projected = projectQuotationCatalog(project, catalog);
  assert.deepEqual(projected, [{ ...catalog[0], unit_price: 750000 }, catalog[1], catalog[2]]);
  assert.notEqual(projected[0], catalog[0]);
  assert.equal(projected[0].unit, 'item');
  assert.deepEqual({ project, catalog }, before);
});

for (const patch of [
  { id: 'another-project' },
  { project_number: 'PRJ-202612-0039' },
  { id: 'another-project', project_number: 'PRJ-202612-0039' },
  { project_number: 'prj-202612-0038' },
]) test(`both exact project identifiers are required: ${JSON.stringify(patch)}`, () => {
  assert.deepEqual(projectQuotationCatalog({ ...project, ...patch }, catalog), catalog);
  assert.equal(projectQuotationCatalog({ ...project, ...patch }, catalog)[0].unit_price, 800000);
});

test('the matching product ID cannot apply a Pushout discount to a renamed product', () => {
  for (const name of ['Curtain Wall', 'Curtain Wall Arch', 'Other product', 'Pushout']) {
    const renamed = catalog.map(product => product.id === pushoutId ? { ...product, name } : product);
    assert.deepEqual(projectQuotationCatalog(project, renamed), renamed);
  }
  const normalizedName = [{ ...catalog[0], name: '  curtain-wall  pushout ' }];
  assert.equal(projectQuotationCatalog(project, normalizedName)[0].unit_price, 750000);
});

test('two project Pushouts cost 1,500,000 IQD while other products retain their original prices', () => {
  const projected = projectQuotationCatalog(project, catalog);
  const quote = priceQuotation([], [], projected, 'indoor', [{ id: pushoutId, quantity: 2 }, { id: 'door', quantity: 3 }]);
  assert.deepEqual(quote.additionalItems.map(item => [item.id, item.unit, item.rate, item.quantity, item.total]), [
    [pushoutId, 'item', 750000, 2, 1500000],
    ['door', 'item', 250000, 3, 750000],
  ]);
  assert.equal(quote.total, 2250000);
  assert.equal(priceQuotation([], [], projectQuotationCatalog({ ...project, id: 'another-project' }, catalog), 'indoor', [{ id: pushoutId, quantity: 2 }]).total, 1600000);
});

test('catalog refresh uses the agreed project rate and preserves quantities and unrelated charges', () => {
  const original = priceQuotation([], [], catalog, 'indoor', [{ id: pushoutId, quantity: 2 }, { id: 'door', quantity: 3 }]);
  const before = structuredClone(original);
  const refreshed = repriceQuotation(original, projectQuotationCatalog(project, catalog), 'indoor');
  assert.deepEqual(refreshed.additionalItems[0], { ...original.additionalItems[0], rate: 750000, total: 1500000 });
  assert.deepEqual(refreshed.additionalItems[1], original.additionalItems[1]);
  assert.equal(refreshed.total, 2250000);
  assert.equal(repriceQuotation(refreshed, projectQuotationCatalog(project, catalog), 'indoor').total, 2250000);
  assert.deepEqual(original, before);
  assert.equal(catalog[0].unit_price, 800000);
});
