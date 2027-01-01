/**
 * A product as a card of a listing shows it: the catalog grid (FC 008), a discipline page and the
 * featured sections of the home page (FC 091 F2) all build their cards here, on the server, so the
 * same product reads the same everywhere. A family of products (FC 148) is one card, whatever its
 * variants.
 *
 * @module
 */
import type { Locale } from '@/app/i18n';
import type { Family, Product } from '@/lib/api/catalogClient';
import { familyPriceSummary } from '@/lib/catalog/familyRules';
import type { Availability } from '@/lib/catalog/liveCatalog';
import {
  builtAvailability,
  shownPriceOf,
  type LiveView,
  type ShownPrice,
} from '@/lib/catalog/livePrice';
import { productPath } from '@/lib/routes';

/** One property of a product, as the page shows it. */
interface GridProperty {
  groupCode: string;
  groupName: string;
  valueCode: string;
  valueName: string;
  isFilterable: boolean;
}

/** A variant of a family as its card needs it: what it costs, whether there is any, and its name. */
interface GridVariant {
  slug: string;
  name: string;
  shown: ShownPrice;
  availability: Availability;
}

/** What a family shows while none of its variants is chosen. */
interface FamilyOffer {
  shown: ShownPrice;
  /** Whether that is the lowest of several prices: «Desde $…». */
  isFrom: boolean;
  availability: Availability;
}

/** A product of a listing, or a family as if it were one. */
export interface ListedProduct extends Product {
  /** The variants of the family; absent for a loose product. */
  variants?: readonly Product[];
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
  /** Whether it can be bought now, in one word (FC 128). */
  availability: Availability;
  /** First photo, or null for the pictogram. */
  image: { path: string; alt: string } | null;
  /**
   * Its published reviews (FC 125 T1.1): the average and how many. Absent while it has none, so a
   * card never shows «0 stars». Those of the build at first, then the ones of now (FC 128), which
   * the product page shows too.
   */
  rating?: { average: number; count: number };
  /** Whether the price is the lowest of its variants (FC 148 T0.4). */
  isFrom?: boolean;
  /** The variants of a family; absent for a loose product. */
  variants?: readonly GridVariant[];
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

/** The best word of several availabilities: what is left of a family is what is left of any of it. */
function bestOf(all: readonly Availability[]): Availability {
  return (['ok', 'low'] as const).find((word) => all.includes(word)) ?? 'none';
}

/**
 * What a family shows before a variant is chosen (T0.4): its price, «desde» the lowest when they
 * differ, and whether any is left.
 *
 * @param variants - Its variants, one at least.
 */
export function familyOffer(
  variants: readonly Pick<GridVariant, 'shown' | 'availability'>[]
): FamilyOffer {
  const { isFrom, ...shown } = familyPriceSummary(
    variants.map(({ shown: price, availability }) => ({
      ...price,
      inStock: availability !== 'none',
    }))
  );
  return {
    shown,
    isFrom,
    availability: bestOf(variants.map(({ availability }) => availability)),
  };
}

/** A family as one product of a listing, out of its variants and, when given, of the family itself. */
function listedFamily(
  slug: string,
  variants: readonly Product[],
  family: Family | undefined
): ListedProduct {
  const [first] = variants;
  const properties = new Map(
    variants
      .flatMap((variant) => variant.properties)
      .map((one) => [`${one.groupCode}:${one.valueCode}`, one])
  );
  return {
    ...first,
    slug,
    // The name of the family comes with its slug.
    name: first.familyName as string,
    description: family?.description ?? first.description,
    properties: [...properties.values()],
    inStock: variants.some(({ inStock }) => inStock),
    // A family is as new as its last variant.
    createdAt: variants
      .map(({ createdAt }) => createdAt ?? '')
      .reduce((a, b) => (a > b ? a : b), ''),
    featuredDiscipline: family?.featuredDiscipline ?? null,
    featuredUntil: family?.featuredUntil ?? null,
    variants,
  };
}

/**
 * The products as a listing shows them (FC 148 T2.4): each loose one, and each family once, where
 * its first variant was.
 *
 * @param products - Products of one language, variants included.
 * @param families - Their families, for what only the family says: its description and where it is
 *   featured.
 */
export function listedProducts(
  products: readonly Product[],
  families: readonly Family[] = []
): ListedProduct[] {
  const pages = new Map<string, Product[]>();
  for (const product of products) {
    const slug = product.familySlug ?? product.slug;
    pages.set(slug, [...(pages.get(slug) ?? []), product]);
  }
  return [...pages].map(([slug, members]) =>
    members[0].familySlug === undefined
      ? members[0]
      : listedFamily(
          slug,
          members,
          families.find((family) => family.slug === slug)
        )
  );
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

/** What a card says of price and stock: its own, or the ones of its family. */
function offerOf(
  product: ListedProduct
): Pick<
  GridItem,
  'priceMxnCents' | 'shown' | 'availability' | 'isFrom' | 'variants'
> {
  if (product.variants === undefined)
    return {
      priceMxnCents: product.priceMxnCents,
      shown: shownPriceOf(product),
      availability: builtAvailability(product),
    };
  const variants = product.variants.map((variant) => ({
    slug: variant.slug,
    name: variant.name,
    shown: shownPriceOf(variant),
    availability: builtAvailability(variant),
  }));
  const offer = familyOffer(variants);
  return { ...offer, priceMxnCents: offer.shown.priceMxnCents, variants };
}

/**
 * The card of a product of the snapshot, or of a family ({@link listedProducts}).
 *
 * @param product - The product, in the language of the page.
 * @param locale - Language of the page.
 */
export function gridItem(product: ListedProduct, locale: Locale): GridItem {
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
    ...offerOf(product),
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

/** The card of a family with what the API says of each of its variants now. */
function familyWithLive(
  item: GridItem,
  built: readonly GridVariant[],
  live: LiveView
): GridItem {
  const variants = built.map((variant) => ({
    ...variant,
    ...liveOffer(variant, live),
  }));
  const offer = familyOffer(variants);
  const now = built
    .map(({ slug }) => live.entries.get(slug))
    .find((entry) => entry !== undefined);
  return {
    ...item,
    ...offer,
    priceMxnCents: offer.shown.priceMxnCents,
    variants,
    // Every variant carries the stars of the whole family.
    rating: now === undefined ? item.rating : now.rating,
  };
}

/**
 * The price and the availability of a product now (T1.5): one the whole catalog lacks was retired
 * and has none left; one that a catalog cut short lacks stays as it was.
 *
 * @param built - The ones of the build.
 * @param live - What is on sale now.
 */
export function liveOffer(
  built: Pick<GridVariant, 'slug' | 'shown' | 'availability'>,
  live: LiveView | null
): Pick<GridVariant, 'shown' | 'availability'> {
  const now = live?.entries.get(built.slug);
  if (now !== undefined)
    return { shown: now.shown, availability: now.availability };
  return {
    shown: built.shown,
    availability: live?.complete ? 'none' : built.availability,
  };
}

/**
 * A card with what the API says of its product now (FC 128): price, offer, availability and stars.
 *
 * @param item - The card of the build.
 * @param live - What is on sale now.
 * @returns The card to show. One the whole catalog lacks was retired and shows as sold out; one
 *   that a catalog cut short lacks stays as it was (T1.5).
 */
export function withLive(item: GridItem, live: LiveView): GridItem {
  if (item.variants !== undefined)
    return familyWithLive(item, item.variants, live);
  const now = live.entries.get(item.slug);
  if (now === undefined)
    return live.complete ? { ...item, availability: 'none' } : item;
  return {
    ...item,
    shown: now.shown,
    priceMxnCents: now.shown.priceMxnCents,
    availability: now.availability,
    rating: now.rating,
  };
}
