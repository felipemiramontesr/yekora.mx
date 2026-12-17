/**
 * The whole active catalog as the API serves it (FC 107 F1, C1): every page of
 * `GET /v1/catalog` and the detail of each product in both languages, built by the same
 * functions as those routes (routes/catalog.ts) and validated by the site's contract
 * (lib/catalog/snapshot.ts). Only reads: parameterized statements, one short one per product,
 * no `IN (…)` (A03).
 *
 * @module
 */
import {
  parseSnapshot,
  type CatalogSnapshot,
} from '../../../../lib/catalog/snapshot';
import {
  catalogPage,
  catalogProduct,
  type CatalogDeps,
} from '../routes/catalog';

/** The largest page `GET /v1/catalog` serves. */
const PAGE_SIZE = 48;

/** One language of the catalog: every active product with its gallery, and the FIX. */
async function readLanguage(deps: CatalogDeps, lang: 'es-MX' | 'en') {
  const query = (page: number) => ({
    lang,
    page,
    pageSize: PAGE_SIZE,
    sort: 'name' as const,
  });
  const first = await catalogPage(deps, query(1));
  const more = Array.from(
    { length: Math.max(0, Math.ceil(first.total / PAGE_SIZE) - 1) },
    (_, index) => catalogPage(deps, query(index + 2))
  );
  const pages = [first, ...(await Promise.all(more))];
  const details = await Promise.all(
    pages
      .flatMap((page) => page.items)
      .map((item) => catalogProduct(deps, item.slug, lang))
  );
  // A product retired between the listing and its detail is simply not in this snapshot.
  return {
    exchangeRate: first.exchangeRate,
    products: details.filter((product) => product !== null),
  };
}

/**
 * The whole active catalog in both languages, as the site's build expects it.
 *
 * @param deps - Database and FIX provider.
 * @returns The validated snapshot.
 * @throws When the database fails, or the result breaks the site's contract.
 */
export async function assembleCatalogSnapshot(
  deps: CatalogDeps
): Promise<CatalogSnapshot> {
  const [es, en] = await Promise.all([
    readLanguage(deps, 'es-MX'),
    readLanguage(deps, 'en'),
  ]);
  return parseSnapshot({
    exchangeRate: es.exchangeRate,
    products: { 'es-MX': es.products, en: en.products },
  });
}
