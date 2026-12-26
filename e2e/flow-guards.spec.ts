import { expect, type Page } from '@playwright/test';
import { test } from './support/test';
import { mockAccountApi } from './support/accountApi';
import { mockQuoteApi } from './support/quoteApi';

/**
 * FC 062 F1 · The flow guards in a real browser: every page that depends on a previous step is
 * opened directly, and shows a useful state instead of a blank page, an empty form or a total of
 * $0.00. The cart, the quote and the account are the emulations of e2e/support. The sub-path
 * `/cuenta/{pedido}/` of an unknown order is covered in account.test.tsx: the local static
 * server has no Apache fallback for it.
 */

/** Opens a page with these lines already in the pack. */
async function openWith(
  page: Page,
  lines: { sku: string; quantity: number }[],
  path: string
) {
  await page.addInitScript((stored) => {
    if (!sessionStorage.getItem('seeded')) {
      localStorage.setItem('yekora_cart_v1', stored);
      sessionStorage.setItem('seeded', '1');
    }
  }, JSON.stringify(lines));
  await page.goto(path);
}

test('an empty pack opens /checkout/ as «Tu mochila está vacía», with no form and no total (K-92)', async ({
  page,
}) => {
  await mockQuoteApi(page);
  await page.goto('/checkout/');
  const main = page.getByRole('main');
  await expect(main.getByText('Tu mochila está vacía')).toBeVisible();
  await expect(main.getByRole('link', { name: 'Ver catálogo' })).toBeVisible();
  await expect(main.locator('form')).toHaveCount(0);
  await expect(main.getByText('$0.00')).toHaveCount(0);
});

test('a pack with only out-of-stock products opens /checkout/ as «ya no están disponibles», with links to the pack and the catalog (K-92)', async ({
  page,
}) => {
  await mockQuoteApi(page);
  await openWith(page, [{ sku: 'E2E-0003', quantity: 1 }], '/checkout/');
  const main = page.getByRole('main');
  await expect(
    main.getByText('Tus productos ya no están disponibles')
  ).toBeVisible();
  await expect(
    main.getByRole('link', { name: 'Ver mi mochila' })
  ).toHaveAttribute('href', '/carrito/');
  await expect(main.getByRole('link', { name: 'Ver catálogo' })).toBeVisible();
  await expect(main.locator('form')).toHaveCount(0);
  await expect(main.getByText('$0.00')).toHaveCount(0);
});

for (const [path, name] of [
  ['/checkout/exito/', 'success'],
  ['/checkout/cancelado/', 'cancel'],
] as const) {
  test(`${path} opened directly, with no order of this tab, shows the not-found state with its links (${name}, K-92)`, async ({
    page,
  }) => {
    await mockQuoteApi(page);
    await page.goto(path);
    const main = page.getByRole('main');
    await expect(main.getByText(/No encontramos/)).toBeVisible();
    await expect(main.getByRole('link').first()).toBeVisible();
    await expect(main.getByText('Cargando')).toHaveCount(0);
  });
}

test('a reset link with no token opens the form that asks for a new one, saying why, and the token-less address leaves the bar (K-92)', async ({
  page,
}) => {
  await mockAccountApi(page);
  await page.goto('/cuenta/?action=reset-password');
  await expect(
    page.getByRole('heading', { name: 'Restablecer tu contraseña' })
  ).toBeVisible();
  await expect(
    page.getByText(/enlace para cambiar tu contraseña está incompleto/)
  ).toBeVisible();
  await expect(page).toHaveURL(/\/cuenta\/$/);
});

/** Opens the pack panel from the header. */
async function openPanel(page: Page) {
  await page
    .getByRole('banner')
    .getByRole('link', { name: /mochila|pack/i })
    .click();
  const panel = page.getByRole('dialog');
  await expect(panel).toBeVisible();
  return panel;
}

/** A name of 96 letters, as the longest of the catalog may be. */
const LONG_NAME =
  'Mochila de expedición con respaldo ajustable y cubierta impermeable para travesías de varios días';

/** Holds the quotes of the page until told to let them go. */
async function holdQuote(page: Page) {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/v1/cart/quote**', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    await held;
    return route.fallback();
  });
  return release;
}

const PACK = [
  { sku: 'E2E-0001', quantity: 1 },
  // Two are left: the quote answers with a notice and a button under its line.
  { sku: 'E2E-0002', quantity: 5 },
];

for (const [width, height] of [
  [320, 640],
  [390, 664],
  [1366, 768],
] as const) {
  for (const [path, pay] of [
    ['/catalogo/', 'Continuar al pago'],
    ['/en/catalog/', 'Continue to payment'],
  ] as const) {
    test(`the way to pay stays where it is when the quote arrives, at ${width} × ${height} in ${path} (FC 135 T1.1)`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await mockQuoteApi(page);
      const release = await holdQuote(page);
      await openWith(page, PACK, path);
      const panel = await openPanel(page);
      const link = panel.getByRole('link', { name: pay });
      await expect(link).toBeInViewport({ ratio: 1 });
      const top = async () => (await link.boundingBox())?.y ?? Number.NaN;
      const before = await top();
      const body = panel.locator('[data-cart-body]');
      const heightOf = () => body.evaluate((node) => node.scrollHeight);
      const empty = await heightOf();
      release();
      await expect(panel.locator('[data-tax-note]')).toBeAttached();
      // The longest name wraps in several lines, as the quote of that product would bring it.
      await panel
        .locator('li p')
        .first()
        .evaluate((node, name) => {
          node.textContent = name;
        }, LONG_NAME);
      // What grew is the part that scrolls, and the way to pay did not move.
      expect(await heightOf()).toBeGreaterThan(empty);
      expect(Math.abs((await top()) - before)).toBeLessThanOrEqual(2);
      await expect(link).toBeInViewport({ ratio: 1 });
    });
  }
}

test('a phone on its side scrolls the whole panel, down to the way to pay (FC 135 T1.1)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 800, height: 360 });
  await mockQuoteApi(page);
  await openWith(page, PACK, '/catalogo/');
  const panel = await openPanel(page);
  await expect(panel.locator('[data-tax-note]')).toBeAttached();
  const { outer, inner } = await panel
    .locator('[data-cart-body]')
    .evaluate((node) => {
      const around = node.parentElement as HTMLElement;
      return {
        outer: around.scrollHeight - around.clientHeight,
        inner: node.scrollHeight - node.clientHeight,
      };
    });
  expect(outer).toBeGreaterThan(0);
  // The body keeps its full height: nothing squeezed, no scroll inside another.
  expect(inner).toBeLessThanOrEqual(0);
  const link = panel.getByRole('link', { name: 'Continuar al pago' });
  await link.scrollIntoViewIfNeeded();
  await expect(link).toBeInViewport({ ratio: 1 });
});

test('an empty pack offers no way to pay in its panel (FC 135 T2.2)', async ({
  page,
}) => {
  await mockQuoteApi(page);
  await page.goto('/catalogo/');
  const panel = await openPanel(page);
  await expect(panel.getByText('Tu mochila está vacía')).toBeVisible();
  await expect(
    panel.getByRole('link', { name: 'Ver mochila completa' })
  ).toBeVisible();
  await expect(
    panel.getByRole('link', { name: 'Continuar al pago' })
  ).toHaveCount(0);
});

test('«Continuar al pago» closes the pack panel as it goes to /checkout/ (K-86)', async ({
  page,
}) => {
  await mockQuoteApi(page);
  await openWith(page, [{ sku: 'E2E-0001', quantity: 1 }], '/catalogo/');
  const panel = await openPanel(page);
  await panel.getByRole('link', { name: 'Continuar al pago' }).click();
  await expect(page).toHaveURL(/\/checkout\/$/);
  await expect(panel).toBeHidden();
});
