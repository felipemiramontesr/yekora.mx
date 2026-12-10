import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { test } from './support/test';
import { mockQuoteApi } from './support/quoteApi';

/**
 * FC 099 F2 (T2.5) · The maintenance window on the static site. The public status
 * (`GET /v1/status`) is intercepted here, so no test reaches production. During a window every
 * page still answers 200 with its content, the notice speaks the page's language with the time
 * the store expects to be back, axe finds nothing, and the cart and the checkout keep the pack
 * but hold the way to pay, saying why. With the store open, or its status unreadable, nothing
 * changes.
 */

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const STATUS = 'https://apiv1.yekora.mx/v1/status';
const MESSAGE = {
  es: 'Estamos acomodando el inventario.',
  en: 'We are restocking.',
};

/** Serves the public status: a window of half an hour, or the store open. */
async function storeStatus(page: Page, active: boolean) {
  await page.route(STATUS, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': 'http://localhost:3100' },
      body: JSON.stringify({
        maintenance: active
          ? {
              active: true,
              endsAt: new Date(Date.now() + 30 * 60_000).toISOString(),
              message: MESSAGE,
            }
          : { active: false, endsAt: null, message: { es: '', en: '' } },
      }),
    })
  );
}

/** Opens a page with one harness in the pack, delivered to Zacatecas. */
async function withPack(page: Page, path: string) {
  await page.addInitScript(() => {
    localStorage.setItem(
      'yekora_cart_v1',
      JSON.stringify([{ sku: 'E2E-0001', quantity: 1 }])
    );
    localStorage.setItem('yekora_shipping_state_v1', 'ZAC');
  });
  return page.goto(path);
}

const banner = (page: Page) => page.locator('[data-maintenance-banner]');

test.beforeEach(async ({ page, context, baseURL }) => {
  await mockQuoteApi(page);
  // The cookie notice is audited on its own; here it would cover what axe reads.
  await context.addCookies([
    { name: 'yekora_cookie_consent', value: '1', url: baseURL ?? '' },
  ]);
});

test('a window keeps the home at 200 and announces itself in Spanish, with no axe violation', async ({
  page,
}) => {
  await storeStatus(page, true);
  const response = await page.goto('/');
  expect(response?.status()).toBe(200);
  await expect(banner(page)).toContainText('Tienda en mantenimiento.');
  await expect(banner(page)).toContainText(MESSAGE.es);
  await expect(banner(page)).toContainText('Volvemos hacia las');
  await expect(banner(page)).toContainText('hora del centro de México');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const { violations } = await new AxeBuilder({ page })
    .withTags(WCAG_TAGS)
    .analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
});

test('the English site announces it in English', async ({ page }) => {
  await storeStatus(page, true);
  const response = await page.goto('/en/');
  expect(response?.status()).toBe(200);
  await expect(banner(page)).toContainText('The store is under maintenance.');
  await expect(banner(page)).toContainText(MESSAGE.en);
  await expect(banner(page)).toContainText('Mexico City time');
  await expect(banner(page)).not.toContainText(MESSAGE.es);
});

test('the cart keeps the pack but holds the way to pay, and says why', async ({
  page,
}) => {
  await storeStatus(page, true);
  const response = await withPack(page, '/carrito/');
  expect(response?.status()).toBe(200);
  const main = page.locator('main');
  await expect(main).toContainText('$4,850.00 MXN');
  const toCheckout = main.getByRole('button', { name: 'Continuar al pago' });
  await expect(toCheckout).toBeDisabled();
  await expect(main).toContainText(
    'Puedes seguir armando tu mochila; el pago se abre en cuanto terminemos.'
  );
  await expect(
    main.getByRole('link', { name: 'Continuar al pago' })
  ).toHaveCount(0);
  const { violations } = await new AxeBuilder({ page })
    .withTags(WCAG_TAGS)
    .analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
});

test('the checkout stays readable but cannot pay, and says why', async ({
  page,
}) => {
  await storeStatus(page, true);
  const response = await withPack(page, '/en/checkout/');
  expect(response?.status()).toBe(200);
  const pay = page.getByRole('button', { name: /^Pay / });
  await expect(pay).toBeDisabled();
  await expect(page.locator('main form')).toContainText(
    'The store is under maintenance and cannot open payments right now.'
  );
  await expect(
    page.locator('main form').getByLabel('Full name')
  ).toBeEditable();
});

test('with the store open, or its status unreadable, nothing changes', async ({
  page,
}) => {
  await storeStatus(page, false);
  await withPack(page, '/carrito/');
  await expect(
    page.locator('main').getByRole('link', { name: 'Continuar al pago' })
  ).toBeVisible();
  await expect(banner(page)).toHaveCount(0);

  await page.unroute(STATUS);
  await page.route(STATUS, (route) => route.abort('failed'));
  await page.goto('/checkout/');
  await expect(page.getByRole('button', { name: /^Ir a pagar/ })).toBeEnabled();
  await expect(banner(page)).toHaveCount(0);
});
