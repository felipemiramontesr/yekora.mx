/**
 * A product as a card of a listing shows it: the catalog grid (FC 008), a discipline page and the
 * featured sections of the home page (FC 091 F2) all build their cards here, on the server, so the
 * same product reads the same everywhere.
 *
 * @module
 */
import type { Locale } from '@/app/i18n';
import type { Product } from '@/lib/api/catalogClient';
import { shownPriceOf, type ShownPrice } from '@/lib/catalog/livePrice';
import { productPath } from '@/lib/routes';

/** One property of a product, as the page shows it. */
interface GridProperty {
  groupCode: string;
  groupName: string;
  valueCode: string;
  valueName: string;
  isFilterable: boolean;
}

/** A product card, prepared on the server (prices already formatted). */
export interface GridItem {
  /** Product slug, React key. */
  slug: string;
  /** Product page in this language. */
  href: string;
  /** Product name. */
  name: string;
  /** Its main discipline: slug and localized name. */
  discipline: string;
  disciplineName: string;
  /** Every discipline it belongs to and their names (FC 114); see {@link disciplinesOf}. */
  disciplines?: readonly string[];
  disciplineNames?: readonly string[];
  /** Name of its brand, or null: the search finds a product by it too. */
  brandName: string | null;
  /** Its properties (FC 048): the filterable ones become filters of the grid. */
  properties: readonly GridProperty[];
  /** Price in MXN cents, for sorting. */
  priceMxnCents: number;
  /** The price it shows (FC 085: with the offer in force), confirmed against the API on load. */
  shown: ShownPrice;
  /** Whether it can be bought now. */
  inStock: boolean;
  /** First photo, or null for the pictogram. */
  image: { path: string; alt: string } | null;
  /**
   * The published reviews of the build (FC 125 T1.1): the average and how many. Absent while it
   * has none, so a card never shows «0 stars». It comes from the snapshot alone and the live
   * prices never touch it, so the card says what the product page and its JSON-LD say.
   */
  rating?: { average: number; count: number };
}

/**
 * The disciplines of a product with their names, the main one first, none twice (FC 114 T2.2). One
 * from before they were a list belongs to its main discipline alone.
 *
 * @param item - A card, or a product of the snapshot.
 */
export function disciplinesOf(
  item: Pick<
    GridItem,
    'discipline' | 'disciplineName' | 'disciplines' | 'disciplineNames'
  >
): { slug: string; name: string }[] {
  const names = new Map([[item.discipline, item.disciplineName]]);
  for (const [index, slug] of (item.disciplines ?? []).entries()) {
    if (!names.has(slug))
      names.set(slug, item.disciplineNames?.[index] ?? slug);
  }
  return [...names].map(([slug, name]) => ({ slug, name }));
}

/**
 * The photo of a card: the 300 px version of the first photo (FC 117), or the photo itself when
 * it has none; null without photos.
 */
function cardImageOf(
  image: Product['images'][number] | undefined
): GridItem['image'] {
  return image ? { path: image.thumbPath ?? image.path, alt: image.alt } : null;
}

/**
 * The card of a product of the snapshot.
 *
 * @param product - The product, in the language of the page.
 * @param locale - Language of the page.
 */
export function gridItem(product: Product, locale: Locale): GridItem {
  return {
    slug: product.slug,
    href: productPath(product.slug, locale),
    name: product.name,
    discipline: product.discipline,
    disciplineName: product.disciplineName,
    disciplines: product.disciplines,
    disciplineNames: product.disciplineNames,
    brandName: product.brandName,
    properties: product.properties,
    priceMxnCents: product.priceMxnCents,
    shown: shownPriceOf(product),
    inStock: product.inStock,
    image: cardImageOf(product.images[0]),
    ...(product.reviewSummary === undefined
      ? {}
      : {
          rating: {
            average: product.reviewSummary.averageRating,
            count: product.reviewSummary.reviewCount,
          },
        }),
  };
}
