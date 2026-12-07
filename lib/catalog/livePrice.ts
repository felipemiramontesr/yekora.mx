/**
 * The price the store shows, confirmed against the API when the page loads (FC 085 T2.10, LFPC:
 * the price shown binds). The site is static: its prices are the ones of the build. An offer
 * that starts or ends between two builds would leave a stale price on the page, so the page asks
 * the public catalog for the price in force and shows that one. If the API cannot answer, the
 * page keeps the price of its build: the cart and the checkout quote on the server anyway.
 *
 * @module
 */
import { z } from 'zod';
import type { Locale } from '@/app/i18n';
import { API_URL } from '@/lib/api/http';

/** What a price shows: what the buyer pays now, its USD reference and the regular price it lowers. */
export interface ShownPrice {
  priceMxnCents: number;
  priceUsdCents: number | null;
  /** The regular price while an offer is in force; null without one. */
  regularPriceMxnCents: number | null;
}

/** The price fields of a catalog item, old snapshots included (no offer fields before FC 085). */
const priceFields = {
  priceMxnCents: z.number().int().positive(),
  priceUsdCents: z.number().int().nonnegative().nullable(),
  regularPriceMxnCents: z.number().int().positive().nullable().optional(),
};

const itemSchema = z.object({ slug: z.string(), ...priceFields });
const pageSchema = z.object({
  items: z.array(itemSchema),
  total: z.number().int().nonnegative(),
});

/** How long the page waits for the API before it keeps the price of its build. */
const TIMEOUT_MS = 8000;
/** The largest page of the public catalog. */
const PAGE_SIZE = 48;
/** At most this many pages are read: the catalog of the store fits many times over. */
const MAX_PAGES = 20;

/**
 * The price a product shows, from any catalog item.
 *
 * @param product - A product of the snapshot or of the API.
 * @returns Its price, its USD reference and its regular price while on offer.
 */
export function shownPriceOf(product: {
  priceMxnCents: number;
  priceUsdCents: number | null;
  regularPriceMxnCents?: number | null;
}): ShownPrice {
  const regular = product.regularPriceMxnCents ?? null;
  return {
    priceMxnCents: product.priceMxnCents,
    priceUsdCents: product.priceUsdCents,
    regularPriceMxnCents:
      regular !== null && regular > product.priceMxnCents ? regular : null,
  };
}

/** One answer of the public catalog, or null when it did not come within the contract. */
async function read<T>(
  path: string,
  schema: z.ZodType<T>,
  fetchImpl: typeof fetch
): Promise<T | null> {
  try {
    const answer = await fetchImpl(`${API_URL}${path}`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!answer.ok) return null;
    const parsed = schema.safeParse(await answer.json());
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * The prices in force of the whole catalog, by slug, read page by page (the grid, T2.10).
 *
 * @param locale - Language of the catalog.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The prices, or null when the API could not give all of them.
 */
export async function fetchShownPrices(
  locale: Locale,
  fetchImpl: typeof fetch = fetch
): Promise<Map<string, ShownPrice> | null> {
  const prices = new Map<string, ShownPrice>();
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const answer = await read(
      `/v1/catalog?lang=${locale}&page=${page}&pageSize=${PAGE_SIZE}`,
      pageSchema,
      fetchImpl
    );
    if (answer === null) return null;
    for (const item of answer.items) prices.set(item.slug, shownPriceOf(item));
    if (prices.size >= answer.total || answer.items.length === 0) break;
  }
  return prices;
}

/**
 * The price in force of one product (its page, T2.10).
 *
 * @param slug - The product.
 * @param locale - Language of the page.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns Its price, or null when the API could not give it.
 */
export async function fetchShownPrice(
  slug: string,
  locale: Locale,
  fetchImpl: typeof fetch = fetch
): Promise<ShownPrice | null> {
  const answer = await read(
    `/v1/catalog/${slug}?lang=${locale}`,
    z.object(priceFields),
    fetchImpl
  );
  return answer === null ? null : shownPriceOf(answer);
}

/** What a saved product shows today: its SKU for the bag, its name, its price in force and its stock. */
export interface LiveProduct {
  sku: string;
  slug: string;
  name: string;
  shown: ShownPrice;
  inStock: boolean;
}

const liveProductSchema = z.object({
  sku: z.string().min(1),
  slug: z.string(),
  name: z.string().min(1),
  inStock: z.boolean(),
  ...priceFields,
});

/**
 * A product as the public catalog has it now (the wishlist, FC 093 F2): never as it was when it was
 * saved, so the price and the availability shown are the ones in force (LFPC Art. 7 Bis).
 *
 * @param slug - The product.
 * @param locale - Language of the page.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The product, or null when the catalog no longer has it or could not answer.
 */
export async function fetchLiveProduct(
  slug: string,
  locale: Locale,
  fetchImpl: typeof fetch = fetch
): Promise<LiveProduct | null> {
  const answer = await read(
    `/v1/catalog/${slug}?lang=${locale}`,
    liveProductSchema,
    fetchImpl
  );
  return answer === null
    ? null
    : {
        sku: answer.sku,
        slug: answer.slug,
        name: answer.name,
        shown: shownPriceOf(answer),
        inStock: answer.inStock,
      };
}
