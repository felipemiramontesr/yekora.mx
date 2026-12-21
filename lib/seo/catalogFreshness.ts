/**
 * Freshness of the published catalog (FC 091 T1.3): the build publishes a fingerprint of what
 * the structured data states about each product (`/catalog-hash.json`), and an hourly check
 * compares it with the live API, republishing the site when they differ. The JSON-LD a search
 * engine reads is therefore never more than an hour behind the price and stock of the store.
 *
 * @module
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { Product } from '@/lib/api/catalogClient';

/** Outcome codes of T1.3, one per row of its truth table. */
type CatalogFreshnessCode =
  | 'CATALOG_FRESH'
  | 'CATALOG_REBUILD_DISPATCHED'
  | 'CATALOG_PUBLISH_DISPATCH_FAILED'
  | 'CATALOG_UNREADABLE';

/** Inputs of T1.3, in the order the gate reads them. */
interface CatalogFreshnessInputs {
  /** R: both the live API and the published fingerprint were read and validated. */
  bothSourcesReadable: boolean;
  /** D: the live catalog differs from the published fingerprint. */
  catalogDrifted: boolean;
  /** P: GitHub accepted the `workflow_dispatch` of deploy.yml. */
  publishDispatched: boolean;
}

/** Verdict of T1.3. */
interface CatalogFreshnessVerdict {
  /** FreshnessHandled ⟺ R ∧ (¬D ∨ P). */
  handled: boolean;
  /** The effect of the row. */
  code: CatalogFreshnessCode;
}

/**
 * T1.3 · CatalogFreshnessGate(R, D, P), fail-closed: a side that could not be read is never
 * reported fresh.
 *
 * @param inputs - R, D and P.
 * @returns Whether the check is handled and its code.
 */
export function evaluateCatalogFreshness(
  inputs: CatalogFreshnessInputs
): CatalogFreshnessVerdict {
  const { bothSourcesReadable, catalogDrifted, publishDispatched } = inputs;
  if (!bothSourcesReadable)
    return { handled: false, code: 'CATALOG_UNREADABLE' };
  if (!catalogDrifted) return { handled: true, code: 'CATALOG_FRESH' };
  return publishDispatched
    ? { handled: true, code: 'CATALOG_REBUILD_DISPATCHED' }
    : { handled: false, code: 'CATALOG_PUBLISH_DISPATCH_FAILED' };
}

const itemSchema = z.object({
  sku: z.string().min(1),
  priceMxnCents: z.number().int().positive(),
  regularPriceMxnCents: z.number().int().positive().nullable(),
  promoEndsAt: z.string().nullable(),
  inStock: z.boolean(),
  allowsReturn: z.boolean(),
  discipline: z.string().min(1),
  /**
   * Present only while the product also belongs to secondary disciplines (FC 120 T1.3): the main
   * one, then the others sorted and once each, so a fingerprint from before keeps its shape.
   */
  disciplines: z.array(z.string().min(1)).optional(),
  /** Present only while the product has published reviews (FC 094): what its JSON-LD states. */
  reviews: z
    .object({
      averageRating: z.number(),
      reviewCount: z.number().int().positive(),
      recentIds: z.array(z.number().int().positive()),
    })
    .optional(),
});

/** What the structured data states about one product, the part T1.3 compares. */
type FingerprintItem = z.infer<typeof itemSchema>;

const fingerprintSchema = z.object({
  version: z.literal(1),
  sha256: z.string().regex(/^[0-9a-f]{64}$/u),
  items: z.array(itemSchema),
});

/** The published fingerprint: its items, sorted by SKU, and the SHA-256 of them. */
export type CatalogFingerprint = z.infer<typeof fingerprintSchema>;

/**
 * The secondary disciplines of a product, sorted and once each: the order or a repeat in
 * `product_categories` never moves the hash, only adding, removing or changing one does.
 *
 * @param product - A product of the catalog; one from before FC 114 has no list.
 */
function secondaryDisciplinesOf(product: Product): string[] {
  return [...new Set(product.disciplines ?? [])]
    .filter((slug) => slug !== product.discipline)
    .sort((a, b) => a.localeCompare(b));
}

/**
 * Fingerprint of a catalog: price, regular price, end of offer, stock, return policy and
 * discipline of each product, its secondary disciplines while it has any (FC 120), and the rating
 * and latest reviews while it has any, sorted by SKU so the order of the API never matters.
 *
 * @param products - The active products in one language (prices are the same in both).
 */
export function catalogFingerprint(
  products: readonly Product[]
): CatalogFingerprint {
  const items = products
    .map((product): FingerprintItem => {
      const secondary = secondaryDisciplinesOf(product);
      return {
        sku: product.sku,
        priceMxnCents: product.priceMxnCents,
        regularPriceMxnCents: product.regularPriceMxnCents ?? null,
        promoEndsAt: product.promoEndsAt ?? null,
        inStock: product.inStock,
        allowsReturn: product.allowsReturn,
        discipline: product.discipline,
        // Only a product with secondary disciplines gains the field: the others keep their hash.
        ...(secondary.length === 0
          ? {}
          : { disciplines: [product.discipline, ...secondary] }),
        ...(product.reviewSummary === undefined
          ? {}
          : {
              reviews: {
                averageRating: product.reviewSummary.averageRating,
                reviewCount: product.reviewSummary.reviewCount,
                recentIds: product.reviewSummary.recentReviews.map(
                  ({ id }) => id
                ),
              },
            }),
      };
    })
    .sort((a, b) => a.sku.localeCompare(b.sku));
  const sha256 = createHash('sha256')
    .update(JSON.stringify(items))
    .digest('hex');
  return { version: 1, sha256, items };
}

/**
 * Reads a published fingerprint; anything that does not match its shape, or whose hash does not
 * match its items, is unreadable (T1.3 R).
 *
 * @param data - The parsed body of /catalog-hash.json.
 * @returns The fingerprint, or null.
 */
export function parseCatalogFingerprint(
  data: unknown
): CatalogFingerprint | null {
  const parsed = fingerprintSchema.safeParse(data);
  if (!parsed.success) return null;
  const sha256 = createHash('sha256')
    .update(JSON.stringify(parsed.data.items))
    .digest('hex');
  return sha256 === parsed.data.sha256 ? parsed.data : null;
}

/**
 * The SKUs whose published facts differ from the live ones, added or removed ones included.
 *
 * @param published - The fingerprint the site serves.
 * @param live - The fingerprint of the live API.
 */
export function driftedSkus(
  published: CatalogFingerprint,
  live: CatalogFingerprint
): string[] {
  const before = new Map(
    published.items.map((item) => [item.sku, JSON.stringify(item)])
  );
  const after = new Map(
    live.items.map((item) => [item.sku, JSON.stringify(item)])
  );
  const skus = new Set([...before.keys(), ...after.keys()]);
  return [...skus]
    .filter((sku) => before.get(sku) !== after.get(sku))
    .sort((a, b) => a.localeCompare(b));
}
