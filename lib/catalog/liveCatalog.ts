/**
 * What the store asks for every time a page loads (FC 128): the price in force, the availability
 * in one word and the published stars of each product, as `GET /v1/catalog/live` answers them.
 *
 * The API declares this shape in its contract and the site checks every answer against it, so the
 * two can never drift. It carries no language and never a number of units (T2.1).
 *
 * @module
 */
import { z } from 'zod';

/**
 * How much of a product is left to sell online, in one word: `none`, `low` (fewer than
 * `LOW_STOCK_BELOW` units) or `ok`. The number itself is never public.
 */
export const availabilitySchema = z.enum(['none', 'low', 'ok']);
/** One word of {@link availabilitySchema}. */
export type Availability = z.infer<typeof availabilitySchema>;

/** One active product as it is right now. */
const liveItemSchema = z.object({
  slug: z.string(),
  /** What the buyer pays now, VAT included. */
  priceMxnCents: z.number().int().positive(),
  priceUsdCents: z.number().int().nonnegative().nullable(),
  /** The regular price while an offer is in force, and when that offer ends; null without one. */
  regularPriceMxnCents: z.number().int().positive().nullable(),
  promoEndsAt: z.string().nullable(),
  availability: availabilitySchema,
  /** The published reviews; absent while there are none, so nothing ever shows zero stars. */
  reviewSummary: z
    .object({
      averageRating: z.number().min(1).max(5),
      reviewCount: z.number().int().positive(),
    })
    .optional(),
});

/** The answer of `GET /v1/catalog/live`. */
export const liveCatalogSchema = z.object({
  items: z.array(liveItemSchema),
  /**
   * Whether the API could read every active product (T1.5). Only then does a product missing from
   * `items` mean it was retired; otherwise it may simply not have fitted.
   */
  complete: z.boolean(),
});
/** The whole answer. */
export type LiveCatalog = z.infer<typeof liveCatalogSchema>;
