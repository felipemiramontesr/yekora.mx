/**
 * Typed client of the YĒKORA catalog API (FC 008 F3, ADR 0006), used at build time only.
 *
 * The site is a static export, so it reads the catalog while building (scripts/buildCatalog.ts)
 * and never from the browser. Every answer is validated with Zod before it reaches a page: an
 * API that drifts from its contract fails the build instead of publishing a broken catalog.
 * Native `fetch`, no client library (FC 008). Errors are thrown on purpose: a failed build keeps
 * the previous deploy online, which is safer than shipping an empty or partial catalog.
 * FC 101 F0: a passing failure (a timeout, the network, 502/503/504) is tried again a few times,
 * because the API on Hostinger sleeps and may take longer than one request to wake up.
 * FC 104 T2.2: when the attempts run out on the network, the error says so
 * ({@link CatalogNetExhausted}), so the deploy may ask for a re-run on another runner.
 *
 * @module
 */
import { z } from 'zod';
import type { Locale } from '@/app/i18n';
import { publicReviewSchema } from '@/lib/account/reviewTypes';
import {
  CATALOG_MAX_ATTEMPTS,
  CATALOG_WAITS_MS,
  decideCatalogAttempt,
} from '@/lib/catalog/catalogRetryGate';
import { availabilitySchema } from '@/lib/catalog/liveCatalog';
import { FACET_ROLES } from '@/lib/catalog/productTypeRules';

/** Largest page the API serves (apps/api/src/routes/catalog.ts). */
const PAGE_SIZE = 48;
/**
 * Per-attempt budget. A warm API answers in milliseconds; a sleeping one on Hostinger took more
 * than 10 s to wake (FC 101), so each attempt waits longer and a few attempts follow.
 */
const TIMEOUT_MS = 15_000;

/** The answers of a gateway that may come back by itself: the API is starting or restarting. */
const PASSING_STATUS = new Set([502, 503, 504]);

/** How the build waits between attempts and says so; injectable for tests. */
export interface RetryOptions {
  /** Waits a number of milliseconds; a real timer by default. */
  sleep?: (ms: number) => Promise<void>;
  /** Hears each wait, to print it; silent by default. */
  onWait?: (line: string) => void;
}

/**
 * A failure that may pass by itself, so another attempt is worth it (FC 101 T1.1 R). `network`
 * tells a gateway that answered 502/503/504 from an API that answered but is not ready yet.
 */
class PassingFailure extends Error {
  constructor(
    message: string,
    readonly network: boolean
  ) {
    super(message);
  }
}

/**
 * The attempts ran out on the network (FC 104 T2.2): a timeout, a connection that failed, or a
 * gateway that answered 502/503/504 every time. Never a 4xx, a payload outside the contract or a
 * forbidden origin; the build writes the network marker only for this one.
 */
export class CatalogNetExhausted extends Error {}

/**
 * Whether a failure came from reaching the API, not from its answer: an aborted or timed-out
 * request, the network, or a gateway 502/503/504. Node's fetch reports the network as a
 * `TypeError`; Bun's, which runs the build, as an `Error` with a system code such as
 * `ConnectionRefused` or `ECONNRESET`.
 */
function isNetwork(error: unknown): boolean {
  if (error instanceof PassingFailure) return error.network;
  if (error instanceof TypeError) return true;
  const { name, code } = error as Error & { code?: unknown };
  return (
    name === 'TimeoutError' || name === 'AbortError' || typeof code === 'string'
  );
}

/** Whether a failure may pass by itself: the network, or an API that is not ready yet. */
function isPassing(error: unknown): boolean {
  return error instanceof PassingFailure || isNetwork(error);
}

/** A real wait of `ms` milliseconds. */
function realSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * One attempt of a read and, when FC 101 T1.1 allows it, the next one after its wait: a failure
 * that may pass is tried again after 2, 4 and 8 s; anything else, or the last failure, stops.
 */
async function attemptRead<T>(
  what: string,
  read: () => Promise<T>,
  { sleep = realSleep, onWait }: RetryOptions,
  attempt: number
): Promise<T> {
  let failure: unknown;
  try {
    return await read();
  } catch (error) {
    failure = error;
  }
  const verdict = decideCatalogAttempt(
    true,
    isPassing(failure),
    attempt < CATALOG_MAX_ATTEMPTS
  );
  const reason = (failure as Error).message;
  if (verdict === 'CATALOG_RETRIES_EXHAUSTED') {
    const [Exhausted, code] = isNetwork(failure)
      ? [CatalogNetExhausted, 'CATALOG_NET_EXHAUSTED']
      : [Error, 'CATALOG_RETRIES_EXHAUSTED'];
    throw new Exhausted(
      `${code}: ${reason} (${CATALOG_MAX_ATTEMPTS} attempts)`
    );
  }
  if (verdict !== 'CATALOG_RETRY_WAIT') throw failure;
  const wait = CATALOG_WAITS_MS[attempt - 1];
  onWait?.(
    `${what}: ${reason}; attempt ${attempt + 1} of ${CATALOG_MAX_ATTEMPTS} in ${wait / 1000} s`
  );
  await sleep(wait);
  return attemptRead(what, read, { sleep, onWait }, attempt + 1);
}

/**
 * Runs one read of the catalog API with the budget of FC 101 T1.1: an origin outside
 * `isAllowedApiBase` is never asked; the attempts follow {@link attemptRead}.
 */
function withRetries<T>(
  base: string,
  what: string,
  read: () => Promise<T>,
  retry: RetryOptions
): Promise<T> {
  const origin = decideCatalogAttempt(isAllowedApiBase(base), true, true);
  if (origin === 'CATALOG_ORIGIN_FORBIDDEN') {
    return Promise.reject(
      new Error(
        `CATALOG_ORIGIN_FORBIDDEN: ${base} is not an allowed API origin`
      )
    );
  }
  return attemptRead(what, read, retry, 1);
}

const slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

/** Banxico FIX the API used for the USD reference. */
export const exchangeRateSchema = z.object({
  series: z.string(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  rate: z.string().regex(/^\d+\.\d{4}$/),
});

/** A product as the listing returns it, in one language. */
const itemSchema = z.object({
  sku: z.string().min(1),
  slug,
  name: z.string().min(1),
  description: z.string(),
  discipline: slug,
  disciplineName: z.string().min(1),
  /**
   * Every discipline it belongs to and their names in the language of the read, the main one first
   * (FC 114); a snapshot or an API from before has neither: it belongs to `discipline` alone.
   */
  disciplines: z.array(z.string()).optional(),
  disciplineNames: z.array(z.string()).optional(),
  /** Its active brand (FC 047), or null; a snapshot made before this field existed has none. */
  brand: slug.nullable().default(null),
  brandName: z.string().min(1).nullable().default(null),
  /** Its active type (FC 147), or null; a snapshot made before it existed has none. */
  productType: slug.nullable().optional(),
  productTypeName: z.string().min(1).nullable().optional(),
  /**
   * Its properties (FC 048): the values of its active groups, in the language of the read. A
   * snapshot made before this field existed has none.
   */
  properties: z
    .array(
      z.object({
        groupCode: slug,
        groupName: z.string().min(1),
        valueCode: slug,
        valueName: z.string().min(1),
        isFilterable: z.boolean(),
        /** What it is and whether its values have an order (FC 147); none in an older snapshot. */
        role: z.enum(FACET_ROLES).optional(),
        isOrdered: z.boolean().optional(),
      })
    )
    .default([]),
  priceMxnCents: z.number().int().positive(),
  priceUsdCents: z.number().int().nonnegative().nullable(),
  /**
   * While an offer is in force (FC 085): the regular price it lowers and when it ends, in UTC.
   * Null without one; a snapshot or an API from before offers has neither.
   */
  regularPriceMxnCents: z.number().int().positive().nullable().optional(),
  promoEndsAt: z.string().nullable().optional(),
  inStock: z.boolean(),
  /** The same in one word (FC 128); a snapshot made before it existed has none. */
  availability: availabilitySchema.optional(),
  /** Whether it may be returned after delivery (FC 071); a snapshot made before it existed allows it. */
  allowsReturn: z.boolean().default(true),
  /**
   * When it was added, and the discipline the home page features it in by hand until a day of
   * Mexico City (FC 144); null without one. A snapshot made before they existed has none of them.
   */
  createdAt: z.iso.datetime().optional(),
  featuredDiscipline: slug.nullable().optional(),
  featuredUntil: z.iso.date().nullable().optional(),
  /**
   * The family it is a variant of, and what tells it apart there, in the order of its axes, in the
   * language of the read (FC 148). A loose product has none of them.
   */
  familySlug: slug.optional(),
  familyName: z.string().min(1).optional(),
  variantValues: z
    .array(
      z.object({
        groupCode: slug,
        groupName: z.string().min(1),
        valueCode: slug,
        valueName: z.string().min(1),
      })
    )
    .optional(),
});

/** A family of products told apart by size or color (FC 148), in one language. */
export const familySchema = z.object({
  slug,
  name: z.string().min(1),
  description: z.string(),
  /** Where the home page features it by hand, and until which day of Mexico City. */
  featuredDiscipline: slug.nullable(),
  featuredUntil: z.iso.date().nullable(),
  /** What its variants differ by, in order; the visual one decides the photos. */
  axes: z
    .array(
      z.object({
        groupCode: slug,
        groupName: z.string().min(1),
        isVisual: z.boolean(),
        /** The values its variants have of it, in the order the store set: S before M before L. */
        values: z
          .array(z.object({ valueCode: slug, valueName: z.string().min(1) }))
          .min(1),
      })
    )
    .min(1),
  /** The slug of each variant of the snapshot. */
  variants: z.array(slug).min(1),
});

/** The path of one image on the API: its digest (FC 029 F1). */
const mediaPath = z.string().regex(/^\/v1\/media\/[0-9a-f]{64}$/);

/**
 * A product with its gallery, as the detail route returns it. Each image is addressed by the
 * SHA-256 of its bytes on the API (FC 029 F1); the page loads it from the API origin.
 */
export const productSchema = itemSchema.extend({
  images: z.array(
    z.object({
      /** The page photo, up to 800 px a side (FC 117). */
      path: mediaPath,
      /** Its 300 px thumbnail, for cards and the strip; absent when the photo itself is that small. */
      thumbPath: mediaPath.optional(),
      /** Its zoom, up to 2000 px, loaded only by the viewer; absent when the photo has none larger. */
      zoomPath: mediaPath.optional(),
      alt: z.string(),
    })
  ),
  /**
   * The published reviews of the product (FC 094): the average with one decimal, the count and the
   * three most recent. Absent while it has none, and in a snapshot made before reviews existed.
   */
  reviewSummary: z
    .object({
      averageRating: z.number().min(1).max(5),
      reviewCount: z.number().int().positive(),
      recentReviews: z.array(publicReviewSchema).max(3),
    })
    .optional(),
});

const pageSchema = z.object({
  items: z.array(itemSchema),
  total: z.number().int().nonnegative(),
  exchangeRate: exchangeRateSchema.nullable(),
});

/** Banxico FIX the API used for the USD reference. */
export type ExchangeRate = z.infer<typeof exchangeRateSchema>;
/** A product with its gallery, in one language. */
export type Product = z.infer<typeof productSchema>;

/** A family of products, in one language. */
export type Family = z.infer<typeof familySchema>;

/** The whole active catalog in one language. */
export interface LocaleCatalog {
  /** FIX of the USD reference, or null when the API has none. */
  exchangeRate: ExchangeRate | null;
  /** Every active product with its images, in the API's order (by name). */
  products: Product[];
}

/**
 * Whether a catalog API origin is acceptable for a build: HTTPS anywhere, plain HTTP only on
 * this machine (the local API during development). Prices must not travel unencrypted.
 *
 * @param base - Value of `CATALOG_API_URL`.
 */
export function isAllowedApiBase(base: string): boolean {
  let url: URL;
  try {
    url = new URL(base);
  } catch {
    return false;
  }
  if (url.protocol === 'https:') return true;
  return (
    url.protocol === 'http:' &&
    (url.hostname === 'localhost' || url.hostname === '127.0.0.1')
  );
}

/** Reads one path of the API, validated; a 502, 503 or 504 may pass, any other error does not. */
function getJson<T>(
  base: string,
  path: string,
  schema: z.ZodType<T>,
  fetchImpl: typeof fetch,
  retry: RetryOptions
): Promise<T> {
  return withRetries(
    base,
    path,
    async () => {
      const answer = await fetchImpl(new URL(path, base), {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!answer.ok) {
        const message = `Catalog API answered ${answer.status} for ${path}`;
        throw PASSING_STATUS.has(answer.status)
          ? new PassingFailure(message, true)
          : new Error(message);
      }
      return schema.parse(await answer.json());
    },
    retry
  );
}

/**
 * Waits until the API is awake before the catalog is read (FC 101 F0): `/health` must answer 200
 * with `status: 'ok'` and `db: 'connected'`. Any other answer, a timeout or the network may pass
 * and is asked again within the budget; a 4xx, or an origin that is not allowed, stops at once.
 *
 * @param base - API origin, e.g. `https://apiv1.yekora.mx`.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @param retry - How to wait and report each wait.
 * @throws When the API never woke within the budget, or refused for good.
 */
export function warmCatalogApi(
  base: string,
  fetchImpl: typeof fetch = fetch,
  retry: RetryOptions = {}
): Promise<void> {
  return withRetries(
    base,
    '/health',
    async () => {
      const answer = await fetchImpl(new URL('/health', base), {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (answer.status >= 400 && answer.status < 500) {
        throw new Error(`Catalog API answered ${answer.status} for /health`);
      }
      const health = (await answer.json().catch(() => null)) as {
        status?: unknown;
        db?: unknown;
      } | null;
      if (
        answer.status !== 200 ||
        health?.status !== 'ok' ||
        health.db !== 'connected'
      ) {
        throw new PassingFailure(
          `API not ready: /health answered ${answer.status} (status ${String(health?.status)}, db ${String(health?.db)})`,
          PASSING_STATUS.has(answer.status)
        );
      }
    },
    retry
  );
}

/**
 * Reads the whole active catalog of one language: every listing page, then each product's
 * detail for its gallery.
 *
 * @param base - API origin, e.g. `https://apiv1.yekora.mx`.
 * @param locale - Language of names, descriptions and image alt texts.
 * @param fetchImpl - `fetch`, injectable for tests.
 * @param retry - How to wait between attempts and report each wait (FC 101 F0).
 * @returns The products and the FIX the API reported.
 * @throws On a refusal or a payload outside the contract, or a passing failure that outlasted
 *   every attempt.
 */
export async function fetchCatalog(
  base: string,
  locale: Locale,
  fetchImpl: typeof fetch = fetch,
  retry: RetryOptions = {}
): Promise<LocaleCatalog> {
  const items: z.infer<typeof itemSchema>[] = [];
  let exchangeRate: ExchangeRate | null = null;
  for (let page = 1; ; page++) {
    const answer = await getJson(
      base,
      `/v1/catalog?lang=${locale}&page=${page}&pageSize=${PAGE_SIZE}`,
      pageSchema,
      fetchImpl,
      retry
    );
    items.push(...answer.items);
    exchangeRate = answer.exchangeRate;
    // An empty page also ends the loop, so a total that drifts mid-read cannot spin forever.
    if (items.length >= answer.total || answer.items.length === 0) break;
  }
  const products = await Promise.all(
    items.map((item) =>
      getJson(
        base,
        `/v1/catalog/${item.slug}?lang=${locale}`,
        productSchema,
        fetchImpl,
        retry
      )
    )
  );
  return { exchangeRate, products };
}
