/**
 * What the store shows of a product, confirmed against the API when the page loads: the price
 * (FC 085 T2.10, LFPC: the price shown binds), the availability and the stars (FC 128). The site is
 * static: it shows the ones of its build, and what changed since would stay stale until the next
 * one, so the page asks for the ones of now. If the API cannot answer, the page keeps its build:
 * the cart and the checkout quote on the server anyway.
 *
 * @module
 */
import { z } from 'zod';
import type { Locale } from '@/app/i18n';
import { API_URL } from '@/lib/api/http';
import {
  liveCatalogSchema,
  type Availability,
} from '@/lib/catalog/liveCatalog';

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

/** How long the page waits for the API before it keeps the price of its build. */
const TIMEOUT_MS = 8000;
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

/**
 * The availability of a product of the build; a snapshot made before FC 128 only says whether
 * there was any.
 *
 * @param product - A product of the snapshot.
 */
export function builtAvailability(product: {
  inStock: boolean;
  availability?: Availability;
}): Availability {
  return product.availability ?? (product.inStock ? 'ok' : 'none');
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

/** A product as it is right now: what its card and its page replace of the build (FC 128). */
interface LiveEntry {
  shown: ShownPrice;
  availability: Availability;
  /** Its published reviews; absent while it has none (T1.4). */
  rating?: { average: number; count: number };
}

/** What the API says is on sale now, by slug. */
export interface LiveView {
  entries: ReadonlyMap<string, LiveEntry>;
  /** Whether it is the whole catalog: only then a product it lacks is retired (T1.5). */
  complete: boolean;
}

/** The reads under way, by path: everyone who asks for the same waits for one request. */
const inFlight = new Map<string, Promise<LiveView | null>>();

/** One read of the live catalog, shared by whoever asks for it while it runs. */
function readLive(
  path: string,
  fetchImpl: typeof fetch
): Promise<LiveView | null> {
  const shared = inFlight.get(path);
  if (shared !== undefined) return shared;
  const mine = read(path, liveCatalogSchema, fetchImpl)
    .then((answer) =>
      answer === null
        ? null
        : {
            complete: answer.complete,
            entries: new Map(
              answer.items.map((item): [string, LiveEntry] => [
                item.slug,
                {
                  shown: shownPriceOf(item),
                  availability: item.availability,
                  ...(item.reviewSummary === undefined
                    ? {}
                    : {
                        rating: {
                          average: item.reviewSummary.averageRating,
                          count: item.reviewSummary.reviewCount,
                        },
                      }),
                },
              ])
            ),
          }
    )
    .finally(() => inFlight.delete(path));
  inFlight.set(path, mine);
  return mine;
}

/**
 * The whole catalog as it is right now, in one request however many lists the page has (FC 128).
 *
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns Every product on sale, or null when the API could not answer (T1.3).
 */
export function fetchLiveCatalog(
  fetchImpl: typeof fetch = fetch
): Promise<LiveView | null> {
  return readLive('/v1/catalog/live', fetchImpl);
}

/**
 * One product as it is right now (its page): the price box and the reviews share the request.
 *
 * @param slug - The product.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns A view with that product, without it when it is not on sale, or null when the API
 *   could not answer (T1.3).
 */
export function fetchLiveCatalogItem(
  slug: string,
  fetchImpl: typeof fetch = fetch
): Promise<LiveView | null> {
  return readLive(`/v1/catalog/live?slug=${slug}`, fetchImpl);
}

/** What a saved product shows today: its SKU for the bag, its name, its price in force and its stock. */
export interface LiveProduct {
  sku: string;
  slug: string;
  name: string;
  shown: ShownPrice;
  inStock: boolean;
  /** Its family and what tells it apart there (FC 148); absent for a loose product. */
  family?: {
    slug: string;
    name: string;
    /** «Negro, 26». */
    variant: string;
  };
}

const liveProductSchema = z.object({
  sku: z.string().min(1),
  slug: z.string(),
  name: z.string().min(1),
  inStock: z.boolean(),
  ...priceFields,
  familySlug: z.string().optional(),
  familyName: z.string().optional(),
  variantValues: z.array(z.object({ valueName: z.string() })).optional(),
});

/** The family of a product of the API, if it has one. */
function familyOf(
  answer: z.infer<typeof liveProductSchema>
): Pick<LiveProduct, 'family'> {
  const { familySlug: slug, familyName, variantValues } = answer;
  if (slug === undefined) return {};
  return {
    family: {
      slug,
      name: familyName ?? answer.name,
      variant: (variantValues ?? [])
        .map(({ valueName }) => valueName)
        .join(', '),
    },
  };
}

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
        ...familyOf(answer),
      };
}
