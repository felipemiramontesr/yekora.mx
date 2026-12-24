import type { Page } from '@playwright/test';
import fixture from '../fixtures/catalog.json' with { type: 'json' };

/** One product of `GET /v1/catalog/live`, as the emulated API gives it. */
interface LiveProduct {
  slug: string;
  priceMxnCents: number;
  priceUsdCents: number | null;
  regularPriceMxnCents: number | null;
  promoEndsAt: string | null;
  availability: 'none' | 'low' | 'ok';
  reviewSummary?: { averageRating: number; reviewCount: number };
}

/**
 * Answers `GET /v1/catalog/live` (FC 128) with the products of the fixture as they are in the
 * build, changed by what the test says happened since. It is registered after any other route
 * of the catalog, so it answers first.
 *
 * @param page - The page.
 * @param changes - What is different now, by slug; null for a product that was retired.
 * @returns The address of every request the page made.
 */
export async function mockLiveCatalog(
  page: Page,
  changes: Record<string, Partial<LiveProduct> | null> = {}
): Promise<string[]> {
  const asked: string[] = [];
  const items = fixture.products['es-MX']
    .filter(({ slug }) => changes[slug] !== null)
    .map((product): LiveProduct => ({
      slug: product.slug,
      priceMxnCents: product.priceMxnCents,
      priceUsdCents: product.priceUsdCents,
      regularPriceMxnCents: null,
      promoEndsAt: null,
      availability: product.inStock ? 'ok' : 'none',
      ...('reviewSummary' in product && product.reviewSummary
        ? {
            reviewSummary: {
              averageRating: product.reviewSummary.averageRating,
              reviewCount: product.reviewSummary.reviewCount,
            },
          }
        : {}),
      ...changes[product.slug],
    }));
  await page.route(
    /^https:\/\/apiv1\.yekora\.mx\/v1\/catalog\/live(?:\?|$)/,
    (route) => {
      const url = new URL(route.request().url());
      asked.push(`${url.pathname}${url.search}`);
      const slug = url.searchParams.get('slug');
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': 'http://localhost:3100' },
        body: JSON.stringify({
          items:
            slug === null ? items : items.filter((one) => one.slug === slug),
          complete: true,
        }),
      });
    }
  );
  return asked;
}
