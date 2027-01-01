import { expect, type Page } from '@playwright/test';
import { test } from './support/test';
import fixture from './fixtures/catalog.json' with { type: 'json' };
import {
  E2E_CODE,
  E2E_ORDER,
  mockAccountApi,
  openAccountPath,
} from './support/accountApi';
import { mockLiveCatalog } from './support/liveCatalog';
import { mockQuoteApi } from './support/quoteApi';

/**
 * FC 093 F2 · The wishlist, «Avísame cuando vuelva» and «Volver a comprar» in a real browser,
 * against the emulated account, catalog and quote APIs: a visitor is taken to sign in and comes
 * back to the product with what they asked for already done (T2.4), the heart saves and the tab
 * shows the product at today's price (T2.5), and a past order goes back to the pack.
 */

const IN_STOCK = 'e2e-arnes-alpino';
const OUT_OF_STOCK = 'e2e-tenis-trail';
const CORS = { 'access-control-allow-origin': 'http://localhost:3100' };

/** The public catalog of the API, as the fixture has it: one product by slug, or all as of now. */
async function mockCatalogApi(page: Page) {
  const products = fixture.products['es-MX'];
  await page.route('https://apiv1.yekora.mx/v1/catalog**', (route) => {
    const path = new URL(route.request().url()).pathname;
    const one = products.find((product) => path.endsWith(`/${product.slug}`));
    return route.fulfill({
      status: one === undefined ? 404 : 200,
      contentType: 'application/json',
      headers: CORS,
      body: JSON.stringify(one ?? {}),
    });
  });
  await mockLiveCatalog(page);
}

/** Signs in through the form of `/cuenta/`, wherever its address is. */
async function signIn(page: Page) {
  await page.getByLabel('Correo electrónico').fill('ana@example.test');
  await page
    .getByLabel('Contraseña', { exact: true })
    .fill('correct horse battery');
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.getByLabel('Código').fill(E2E_CODE);
  await page.getByRole('button', { name: 'Confirmar' }).click();
}

/** Opens the area signed in, so the browser holds the hint of a session. */
async function withSession(page: Page) {
  await mockAccountApi(page, { signedIn: 'buyer' });
  await mockCatalogApi(page);
  await page.goto('/cuenta/');
  await expect(page.getByRole('main').getByText(/^Hola, /)).toBeVisible();
}

test('a visitor asks for the alert, signs in, and comes back with it on (FC 093 T2.4)', async ({
  page,
}) => {
  await mockAccountApi(page);
  await mockCatalogApi(page);
  await page.goto(`/catalogo/${OUT_OF_STOCK}/`);
  const ask = page.getByRole('button', { name: 'Avísame cuando vuelva' });
  await expect(ask).toBeEnabled();
  await ask.click();
  await expect(page).toHaveURL(
    new RegExp(
      `/cuenta/\\?next=%2Fcatalogo%2F${OUT_OF_STOCK}%2F&action=stock-alert$`
    )
  );
  await signIn(page);
  await expect(page).toHaveURL(new RegExp(`/catalogo/${OUT_OF_STOCK}/$`));
  await expect(
    page.getByRole('button', { name: 'Aviso activado (quitar)' })
  ).toBeVisible();
  await expect(
    page.getByText(
      'Te avisaremos por correo en cuanto vuelva a haber existencias.'
    )
  ).toBeVisible();
});

test('the product page offers the alert only when it is out of stock, and the heart always', async ({
  page,
}) => {
  await mockAccountApi(page);
  await page.goto(`/catalogo/${IN_STOCK}/`);
  await expect(
    page.getByRole('button', { name: 'Guardar en lista de deseos' })
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Avísame cuando vuelva' })
  ).toHaveCount(0);
});

test('a visitor who presses the heart is sent to sign in, never to an address of another site', async ({
  page,
}) => {
  await mockAccountApi(page);
  await page.goto(`/catalogo/${IN_STOCK}/`);
  const heart = page.getByRole('button', {
    name: 'Guardar en lista de deseos',
  });
  await expect(heart).toBeEnabled();
  await heart.click();
  await expect(page).toHaveURL(/\/cuenta\/\?next=%2Fcatalogo%2F/);
  // A hand-made address with a foreign `next` signs in and stays in the area.
  await page.goto(
    '/cuenta/?next=https%3A%2F%2Fevil.example%2F&action=wishlist'
  );
  await signIn(page);
  await expect(page.getByRole('main').getByText(/^Hola, /)).toBeVisible();
  await expect(page).toHaveURL(/\/cuenta\//);
});

test('the heart saves a product and the wishlist tab shows it at today’s price (FC 093 T2.5)', async ({
  page,
}) => {
  await withSession(page);
  await page.goto(`/catalogo/${IN_STOCK}/`);
  const heart = page.getByRole('button', {
    name: 'Guardar en lista de deseos',
  });
  await expect(heart).toBeEnabled();
  await heart.click();
  await expect(
    page.getByRole('button', { name: 'Quitar de lista de deseos' })
  ).toHaveAttribute('aria-pressed', 'true');

  await page.goto('/cuenta/');
  await expect(page.getByRole('main').getByText(/^Hola, /)).toBeVisible();
  await openAccountPath(page, '/cuenta/deseos/');
  const saved = page.getByRole('region', { name: 'Productos guardados' });
  await expect(saved.getByText('Arnés alpino (prueba E2E)')).toBeVisible();
  await expect(saved.getByText(/\$4,850\.00 MXN/)).toBeVisible();
  await saved.getByRole('button', { name: 'Quitar', exact: true }).click();
  await expect(saved.getByText('Arnés alpino (prueba E2E)')).toHaveCount(0);
});

test('the heart of a card of the catalog does not move the card, and saves', async ({
  page,
}) => {
  await withSession(page);
  await page.goto('/catalogo/');
  const card = page
    .getByRole('listitem')
    .filter({ hasText: 'Arnés alpino' })
    .first();
  const heart = card.getByRole('button', {
    name: 'Guardar en lista de deseos',
  });
  await expect(heart).toBeEnabled();
  const before = await card.boundingBox();
  const size = await heart.boundingBox();
  expect(size?.width).toBeGreaterThanOrEqual(44);
  expect(size?.height).toBeGreaterThanOrEqual(44);
  await heart.click();
  await expect(
    card.getByRole('button', { name: 'Quitar de lista de deseos' })
  ).toBeVisible();
  const after = await card.boundingBox();
  expect([after?.width, after?.height]).toEqual([
    before?.width,
    before?.height,
  ]);
});

test('«Volver a comprar» puts the order back in the pack at today’s price (FC 093 T2.5)', async ({
  page,
}) => {
  await mockQuoteApi(page);
  await withSession(page);
  await openAccountPath(page, `/cuenta/${E2E_ORDER}/`);
  await page.getByRole('button', { name: 'Volver a comprar' }).click();
  await expect(
    page.getByText(/Agregamos 1 producto\(s\) a tu mochila/)
  ).toBeVisible();
  const stored = await page.evaluate(() =>
    globalThis.localStorage.getItem('yekora_cart_v1')
  );
  expect(JSON.parse(stored ?? '[]')).toEqual([
    { sku: 'E2E-0001', quantity: 1 },
  ]);
});

test('a visitor who saves one variant of a family comes back with that one saved (FC 148 T1.3)', async ({
  page,
}) => {
  await mockAccountApi(page);
  await mockCatalogApi(page);
  await page.goto('/catalogo/e2e-bota-alpina/?sku=E2E-0006');
  const heart = page.getByRole('button', {
    name: 'Guardar en lista de deseos',
  });
  await expect(heart).toBeEnabled();
  await heart.click();
  await expect(page).toHaveURL(/&product=e2e-bota-alpina-cafe-26$/);
  const saved = page.waitForRequest(
    (request) =>
      request.method() !== 'GET' && request.url().includes('wishlist')
  );
  await signIn(page);
  expect(`${(await saved).url()} ${(await saved).postData() ?? ''}`).toContain(
    'e2e-bota-alpina-cafe-26'
  );
  await expect(page).toHaveURL(/\/catalogo\/e2e-bota-alpina\/\?sku=E2E-0006$/);
  await expect(
    page.getByRole('button', { name: 'Quitar de lista de deseos' })
  ).toBeVisible();
});
