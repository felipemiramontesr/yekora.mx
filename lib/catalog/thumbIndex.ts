/**
 * The index of product thumbnails (FC 105 F0, T1.2): for each SKU of the published catalog, the
 * path of its first photo on the API and its discipline. `scripts/buildCatalog.ts` writes it next
 * to the site as `/catalog/thumbs.json` on every build, from the same snapshot the pages are made
 * of, so any screen that names a product (the pack, an order, a console of the panel) can show its
 * photo without asking the API. A product that is not published, or has no photo, is not in it or
 * has no path: its thumbnail is the pictogram of its discipline.
 *
 * @module
 */
import { z } from 'zod';
import type { CatalogSnapshot } from './snapshot';

/** Where the site serves the index. */
export const THUMBS_URL = '/catalog/thumbs.json';

/** The only shape of a photo path: a blob of the API by its digest. */
export const MEDIA_PATH = /^\/v1\/media\/[0-9a-f]{64}$/;

/** One product of the index. */
const thumbSchema = z.strictObject({
  /** Its first photo, or null when it has none. */
  path: z.string().regex(MEDIA_PATH).nullable(),
  /** Its discipline, for the pictogram in place of a photo. */
  discipline: z.string().max(100),
});

/** The index as the site serves it: SKU → its thumbnail. */
const thumbIndexSchema = z.record(z.string().max(64), thumbSchema);

/** The thumbnails of the published catalog, by SKU. */
export type ThumbIndex = z.infer<typeof thumbIndexSchema>;

/**
 * The index of a snapshot: the first photo of each product, from its Spanish entry (both
 * languages list the same products with the same photos).
 *
 * @param snapshot - The catalog the build publishes.
 * @returns SKU → first photo and discipline.
 */
export function buildThumbIndex(snapshot: CatalogSnapshot): ThumbIndex {
  return Object.fromEntries(
    snapshot.products['es-MX'].map((product) => [
      product.sku,
      {
        path: product.images[0]?.path ?? null,
        discipline: product.discipline,
      },
    ])
  );
}

/**
 * A reader of the index that asks the site once and shares the answer with every thumbnail of the
 * page. Offline, a failed answer or one outside its shape leave an empty index: every thumbnail
 * shows its pictogram and nothing breaks.
 *
 * @param fetchImpl - How to ask the site.
 * @returns A function that gives the index, the same promise each time.
 */
export function createThumbLoader(
  fetchImpl: typeof fetch
): () => Promise<ThumbIndex> {
  let pending: Promise<ThumbIndex> | null = null;
  return () => {
    pending ??= fetchImpl(THUMBS_URL)
      .then(async (answer) => {
        if (!answer.ok) return {};
        const parsed = thumbIndexSchema.safeParse(await answer.json());
        return parsed.success ? parsed.data : {};
      })
      .catch(() => ({}));
    return pending;
  };
}
