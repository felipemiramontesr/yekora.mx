/**
 * The wishlist and the stock alerts of an account (FC 093): the shapes of `/v1/account/wishlist`
 * and `/v1/account/stock-alerts`, shared by the API and the browser (ADR 0008).
 *
 * The lists carry the slug and when it was added, never a price or a stock: the page resolves
 * those from the live catalog, so a saved product always shows today's price (LFPC Art. 7 Bis).
 *
 * @module
 */
import { z } from 'zod';

/** A product slug as the catalog stores it. */
const productSlugSchema = z
  .string()
  .min(1)
  .max(120)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

/** The path parameter of the routes that add or remove one product. */
export const engagementParams = z.object({ slug: productSlugSchema });

/** One saved product or one alert. */
const engagementItemSchema = z.object({
  slug: z.string(),
  addedAt: z.string(),
});

/** Answer of the two lists. */
export const engagementListSchema = z.object({
  items: z.array(engagementItemSchema),
});

/** Answer of an addition: asking twice answers the same. */
export const engagementSavedSchema = z.object({ saved: z.literal(true) });

/** Answer of `POST /v1/stock-alerts/unsubscribe`. */
export const stockAlertsUnsubscribedSchema = z.object({
  unsubscribed: z.literal(true),
});
