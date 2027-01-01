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
import { mexicoDateOf } from '../../../../lib/account/mexicoTime';
import { listPublicFamilies, type PublicFamilies } from './catalog';
import { validFamilyRedirects } from './familyReads';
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

/** What the assembly reads of a product to know its family. */
interface Variant {
  slug: string;
  familySlug?: string;
}

/**
 * The families in one language, each with the variants the snapshot lists; one whose variants are
 * all retired has no page, so it is left out. A family stops being featured as a product does (FC
 * 144).
 */
function presentFamilies(
  { families, axes, values }: PublicFamilies,
  products: readonly Variant[],
  lang: 'es-MX' | 'en',
  today: string
) {
  const english = lang === 'en';
  return families
    .map((family) => {
      const until = family.featured_until;
      const featured = until === null || until >= today;
      return {
        slug: family.slug,
        name: english ? family.name_en : family.name_es,
        description: english ? family.description_en : family.description_es,
        featuredDiscipline: featured ? family.featured_discipline : null,
        featuredUntil: featured ? until : null,
        axes: axes
          .filter((axis) => axis.family_id === family.id)
          .map((axis) => ({
            groupCode: axis.code,
            groupName: english ? axis.name_en : axis.name_es,
            isVisual: Number(axis.is_visual_axis) === 1,
            values: values
              .filter(
                (value) =>
                  value.family_id === family.id &&
                  value.group_code === axis.code
              )
              .map((value) => ({
                valueCode: value.code,
                valueName: english ? value.value_en : value.value_es,
              })),
          })),
        variants: products
          .filter((product) => product.familySlug === family.slug)
          .map(({ slug }) => slug),
      };
    })
    .filter(({ variants }) => variants.length > 0);
}

/**
 * What the families add to the snapshot (FC 148): nothing while no product has one, so the catalog
 * and its hash stay as they were; else the families and the redirects that hold T1.2.
 */
function familyBlock(
  found: PublicFamilies | null,
  es: readonly Variant[],
  en: readonly Variant[],
  today: string
) {
  if (found === null) return {};
  const families = {
    'es-MX': presentFamilies(found, es, 'es-MX', today),
    en: presentFamilies(found, en, 'en', today),
  };
  const alive = new Set(families['es-MX'].map(({ slug }) => slug));
  return {
    families,
    redirects: validFamilyRedirects(
      found.redirects.filter(({ to }) => alive.has(to)),
      new Set(found.taken)
    ),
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
  const [es, en, families] = await Promise.all([
    readLanguage(deps, 'es-MX'),
    readLanguage(deps, 'en'),
    listPublicFamilies(deps.db),
  ]);
  return parseSnapshot({
    exchangeRate: es.exchangeRate,
    products: { 'es-MX': es.products, en: en.products },
    ...familyBlock(
      families,
      es.products,
      en.products,
      mexicoDateOf(deps.now())
    ),
  });
}
