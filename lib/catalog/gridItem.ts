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
  /** Discipline slug (filter value) and its localized name. */
  discipline: string;
  disciplineName: string;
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
    brandName: product.brandName,
    properties: product.properties,
    priceMxnCents: product.priceMxnCents,
    shown: shownPriceOf(product),
    inStock: product.inStock,
    image: product.images[0] ?? null,
  };
}
