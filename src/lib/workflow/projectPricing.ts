import { isPushout } from './catalogRules';
import type { CatalogItem } from './pricing';

// This agreed project price is a quotation projection. The shared catalog and
// prices for every other project retain their recorded values.
export function projectQuotationCatalog(
  project: { id: string; project_number: string },
  catalog: CatalogItem[],
): CatalogItem[] {
  if (project.id !== '8fa923dd-9156-4b3d-8a91-e0b56100b197'
    || project.project_number !== 'PRJ-202612-0038') return catalog;

  return catalog.map(product => product.id === 'd513bde1-3afb-44f7-80a9-6e2462e77043' && isPushout(product)
    ? { ...product, unit_price: 750_000 }
    : product);
}
