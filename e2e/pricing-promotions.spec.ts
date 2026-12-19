import { expect, type Page } from '@playwright/test';
import { test } from './support/test';
import { mockAccountApi } from './support/accountApi';

/**
 * FC 085 F2 · Offers and coupons in a real browser. The store is static, so a product page and
 * the grid confirm the price in force against the public catalog once they load (T2.10): the
 * emulated catalog here says the harness is on offer, which the build did not know. The pricing
 * console creates a coupon with its window typed in Mexico City's time and sent in UTC (T2.11).
 */

const SLUG = 'e2e-arnes-alpino';
const OFFER = {
  slug: SLUG,
  priceMxnCents: 399000,
  priceUsdCents: null,
  regularPriceMxnCents: 485000,
};
const CORS = { 'access-control-allow-origin': 'http://localhost:3100' };

/** The public catalog of the API, with the harness on offer. */
async function catalogWithOffer(page: Page) {
  await page.route('https://apiv1.yekora.mx/v1/catalog**', (route) => {
    const url = new URL(route.request().url());
    const body = url.pathname.endsWith(`/${SLUG}`)
      ? OFFER
      : { items: [OFFER], total: 1 };
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: CORS,
      body: JSON.stringify(body),
    });
  });
}

/** The pricing console of the owner, with every coupon it sends to the API. */
async function openConsole(page: Page) {
  await mockAccountApi(page, { signedIn: 'owner' });
  const sent: Record<string, unknown>[] = [];
  page.on('request', (request) => {
    if (
      request.method() === 'POST' &&
      request.url().endsWith('/v1/admin/pricing/coupons')
    ) {
      sent.push(request.postDataJSON() as Record<string, unknown>);
    }
  });
  await page.goto('/cuenta/');
  await expect(page.getByRole('main').getByText(/^Hola, /)).toBeVisible();
  await page.evaluate(() =>
    globalThis.history.pushState(null, '', '/cuenta/promociones/')
  );
  await page.evaluate(() =>
    globalThis.dispatchEvent(new PopStateEvent('popstate'))
  );
  return { main: page.getByRole('main'), sent };
}

test('a product page shows the offer in force from the API, the regular price struck through (FC 085 T2.10)', async ({
  page,
}) => {
  await catalogWithOffer(page);
  await page.goto(`/catalogo/${SLUG}/`);
  const main = page.getByRole('main');
  await expect(main.getByText('Oferta', { exact: true })).toBeVisible();
  await expect(main.getByText('Precio regular $4,850.00 MXN')).toBeVisible();
  await expect(main.getByText(/\$3,990\.00 MXN/)).toBeVisible();
});

test('the catalog grid shows the offer in force on its card (FC 085 T2.10)', async ({
  page,
}) => {
  await catalogWithOffer(page);
  await page.goto('/catalogo/');
  const card = page.getByRole('link').filter({ hasText: 'Precio regular' });
  await expect(card).toHaveCount(1);
  await expect(card).toContainText('Oferta');
  await expect(card).toContainText('$3,990.00 MXN');
});

test('the owner creates a coupon, its window typed in Mexico City time and sent in UTC (FC 085 T2.7, T2.11)', async ({
  page,
}) => {
  const { main, sent } = await openConsole(page);
  await expect(
    main.getByRole('heading', { name: 'Precios y promociones' })
  ).toBeVisible();
  await main.getByRole('tab', { name: 'Cupones' }).click();
  await expect(main.getByText('No hay cupones registrados.')).toBeVisible();
  await main.getByRole('button', { name: 'Nuevo cupón' }).click();
  await main.getByLabel('Código del cupón').fill('bienvenida10');
  await main.getByLabel('Valor del descuento').fill('10');
  await main.getByLabel('Usos por cliente (opcional)').fill('1');
  await main
    .getByLabel('Inicio de vigencia (hora de México)')
    .fill('2026-12-05T00:00');
  await main
    .getByLabel('Fin de vigencia (hora de México)')
    .fill('2026-12-31T23:59');
  await main.getByRole('button', { name: 'Guardar' }).click();
  await expect(
    main.getByText('Listo. El cupón BIENVENIDA10 quedó guardado.')
  ).toBeVisible();
  await expect(main.getByText('Código del cupón: BIENVENIDA10')).toBeVisible();
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({
    code: 'BIENVENIDA10',
    discountType: 'PERCENT',
    discountValue: 10,
    maxUsesPerCustomer: 1,
    startsAt: '2026-12-05T06:00:00.000Z',
    endsAt: '2027-01-01T05:59:00.000Z',
  });
});

test('the owner creates a coupon for one discipline that starts later, and the card says so (FC 113 T1.2)', async ({
  page,
}) => {
  const { main, sent } = await openConsole(page);
  await main.getByRole('tab', { name: 'Cupones' }).click();
  await main.getByRole('button', { name: 'Nuevo cupón' }).click();
  await main.getByLabel('Código del cupón').fill('CAMPO10');
  await main.getByLabel('Aplica a').selectOption('DISCIPLINE');
  await main.getByLabel('Disciplina del cupón').selectOption('campismo');
  await main.getByLabel('Valor del descuento').fill('10');
  await main
    .getByLabel('Inicio de vigencia (hora de México)')
    .fill('2098-01-01T00:00');
  await main
    .getByLabel('Fin de vigencia (hora de México)')
    .fill('2099-01-01T00:00');
  await main.getByRole('button', { name: 'Guardar' }).click();
  await expect(
    main.getByText(/CAMPO10 quedó guardado, pero aún no se puede usar/)
  ).toBeVisible();
  await expect(
    main.getByText('Programado (empieza el 2098-01-01 00:00)')
  ).toBeVisible();
  await expect(main.getByText('Aplica a: Campismo')).toBeVisible();
  expect(sent[0]).toMatchObject({
    scopeProductId: null,
    scopeDiscipline: 'campismo',
  });
});

test('a path the area does not have is a real 404 (FC 085 T2.7)', async ({
  page,
}) => {
  const response = await page.goto('/cuenta/promociones/otra-cosa/');
  expect(response?.status()).toBe(404);
});
