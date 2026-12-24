import { expect } from '@playwright/test';
import { test } from './support/test';
import { mockReviewsApi } from './support/accountApi';
import { mockLiveCatalog } from './support/liveCatalog';

/**
 * FC 128 · What changed since the site was built shows when a page loads, without publishing:
 * prices, availability in words and stars, on the cards and on the product page alike, with one
 * request for each page.
 */

const HARNESS = 'e2e-arnes-alpino';
const PACK = 'e2e-mochila-ligera-28l';
const SHOES = 'e2e-tenis-trail';

test('the catalog shows the price, the availability and the stars of now (FC 128)', async ({
  page,
}) => {
  const asked = await mockLiveCatalog(page, {
    [HARNESS]: {
      priceMxnCents: 399000,
      regularPriceMxnCents: 485000,
      availability: 'low',
    },
    [PACK]: null,
    [SHOES]: {
      availability: 'ok',
      reviewSummary: { averageRating: 5, reviewCount: 9 },
    },
  });
  await page.goto('/catalogo/');
  const card = (slug: string) =>
    page
      .getByRole('main')
      .getByRole('listitem')
      .filter({ has: page.locator(`a[href="/catalogo/${slug}/"]`) });
  await expect(card(HARNESS).getByText('Quedan pocas unidades')).toBeVisible();
  await expect(card(HARNESS).getByText(/\$3,990\.00 MXN/)).toBeVisible();
  await expect(card(PACK).getByText('Agotado')).toBeVisible();
  await expect(card(SHOES).getByText('Disponible')).toBeVisible();
  await expect(card(SHOES).getByText('★ 5 (9)')).toBeVisible();
  expect(asked).toEqual(['/v1/catalog/live']);
});

test('the home page asks once however many lists it has (FC 128 T2.4)', async ({
  page,
}) => {
  const asked = await mockLiveCatalog(page, {
    [HARNESS]: { availability: 'low' },
  });
  await page.goto('/');
  await expect(page.getByText('Quedan pocas unidades').first()).toBeVisible();
  expect(asked).toEqual(['/v1/catalog/live']);
});

test('a product page opens the purchase of what is back and reads its reviews of now (FC 128)', async ({
  page,
}) => {
  await mockReviewsApi(page);
  const asked = await mockLiveCatalog(page, {
    [HARNESS]: {
      availability: 'low',
      reviewSummary: { averageRating: 4.5, reviewCount: 4 },
    },
    [SHOES]: { availability: 'ok' },
  });
  await page.goto(`/catalogo/${HARNESS}/`);
  const main = page.getByRole('main');
  await expect(main.getByText('Quedan pocas unidades')).toBeVisible();
  const reviews = page.getByRole('region', { name: 'Reseñas de clientes' });
  await expect(reviews.getByText('4.5 de 5')).toBeVisible();
  await expect(reviews.getByText('4 reseñas')).toBeVisible();
  expect(asked).toEqual([`/v1/catalog/live?slug=${HARNESS}`]);

  await page.goto(`/catalogo/${SHOES}/`);
  await expect(
    main.getByRole('button', { name: 'Agregar a la mochila' })
  ).toBeEnabled();
  await expect(
    main.getByRole('button', { name: 'Avísame cuando vuelva' })
  ).toHaveCount(0);
});

test('a retired product shows as sold out, without the alert (FC 128 T1.5)', async ({
  page,
}) => {
  await mockLiveCatalog(page, { [HARNESS]: null });
  await page.goto(`/catalogo/${HARNESS}/`);
  const main = page.getByRole('main');
  await expect(main.getByRole('button', { name: 'Agotado' })).toBeDisabled();
  await expect(
    main.getByRole('button', { name: 'Avísame cuando vuelva' })
  ).toHaveCount(0);
});
