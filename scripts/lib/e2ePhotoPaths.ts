/**
 * The photo a product page of the E2E catalog must download (FC 118 T1.1): Lighthouse is told
 * its path instead of trusting that some image arrived.
 *
 * @module
 */
import type { CatalogSnapshot } from '@/lib/catalog/snapshot';

/**
 * The path of a product's lead photo: the 800 px version of its first photo. Its thumbnail is
 * left out because the gallery strip downloads it even when the photo itself answers 404, and
 * its zoom version because a page must not download it before the viewer opens.
 *
 * @param snapshot - The catalog the measured build was made with.
 * @param slug - The product, in the language of the site's root.
 * @returns The path, or none when the product or its photo is missing: the budget then fails.
 */
export function leadPhotoPaths(
  snapshot: CatalogSnapshot,
  slug: string
): string[] {
  return snapshot.products['es-MX']
    .filter((product) => product.slug === slug)
    .flatMap((product) => product.images.slice(0, 1))
    .map((photo) => photo.path);
}
