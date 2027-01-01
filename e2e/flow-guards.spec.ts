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

/**
 * Holds the quotes of the page until told to let them go. The site gives up on a quote after 5 s, and
 * a slow machine may take longer than that to get ready to measure, so while a test holds one the
 * page waits a minute for it.
 */
async function holdQuote(page: Page) {
  await page.addInitScript(() => {
    const real = globalThis.setTimeout;
    globalThis.setTimeout = ((
      run: () => void,
      delay?: number,
      ...rest: unknown[]
    ) =>
      real(
        run,
        delay === 5000 ? 60_000 : delay,
        ...rest
      )) as typeof globalThis.setTimeout;
  });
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

/** The bar of the page of the cart. */
const barOf = (page: Page) => page.locator('main [data-cart-checkout-bar]');

/** Opens the page of the cart as someone who already read the cookie notice. */
async function openCartPage(
  page: Page,
  baseURL: string | undefined,
  lines = PACK,
  path = '/carrito/'
) {
  await page
    .context()
    .addCookies([
      { name: 'yekora_cookie_consent', value: '1', url: baseURL ?? '' },
    ]);
  await openWith(page, lines, path);
}

const toTheEnd = (page: Page) =>
  page.evaluate(() => globalThis.scrollTo(0, document.body.scrollHeight));

const ONE = [{ sku: 'E2E-0001', quantity: 1 }];

for (const [width, height, lines] of [
  [320, 640, PACK],
  [390, 664, PACK],
  // Taller than the content of one line: where the way to pay went up as the totals arrived.
  [768, 1024, ONE],
  [1366, 768, PACK],
  [1920, 1080, ONE],
] as const) {
  for (const [path, pay, state] of [
    ['/carrito/', 'Continuar al pago', 'Estado de entrega'],
    ['/en/cart/', 'Continue to payment', 'Delivery state'],
  ] as const) {
    test(`the page of the cart keeps the way to pay still and in sight, at ${width} × ${height} in ${path} (FC 137 T2.1)`, async ({
      page,
      baseURL,
    }) => {
      await page.setViewportSize({ width, height });
      await mockQuoteApi(page);
      const link = barOf(page).getByRole('link', { name: pay });
      const top = async () => (await link.boundingBox())?.y ?? Number.NaN;
      for (const atTheEnd of [false, true]) {
        const release = await holdQuote(page);
        await openCartPage(page, baseURL, [...lines], path);
        // The link is there only once the page hydrates, which a slow runner may take long to do:
        // that wait says nothing about what is measured below, so it has its own margin.
        await expect(link).toBeVisible({ timeout: 20_000 });
        await expect(link).toBeInViewport({ ratio: 1 });
        if (atTheEnd) await toTheEnd(page);
        const before = await top();
        release();
        await expect(page.locator('main [data-tax-note]')).toBeAttached();
        await page
          .locator('main li p')
          .first()
          .evaluate((node, name) => {
            node.textContent = name;
          }, LONG_NAME);
        expect(Math.abs((await top()) - before)).toBeLessThanOrEqual(2);
        const quoted = page.waitForResponse(
          (response) =>
            response.url().includes('/v1/cart/quote') &&
            response.request().method() === 'POST'
        );
        await page
          .locator('main')
          .getByLabel(state)
          .selectOption(atTheEnd ? 'JAL' : 'ZAC');
        await quoted;
        await expect(link).toBeInViewport({ ratio: 1 });
        expect(Math.abs((await top()) - before)).toBeLessThanOrEqual(2);
      }
    });
  }
}

test('on a first visit the bar of the cart rests on the cookie notice, and comes down with it (FC 137 T2.2)', async ({
  page,
}) => {
  await mockQuoteApi(page);
  await openWith(page, ONE, '/carrito/');
  const notice = page.getByRole('region', { name: /cookies/i });
  const understood = notice.getByRole('button', { name: 'Entendido' });
  const link = barOf(page).getByRole('link', { name: 'Continuar al pago' });
  await expect(understood).toBeEnabled();
  const edges = async () => ({
    bar: await barOf(page).evaluate((n) => n.getBoundingClientRect().bottom),
    notice: await notice.evaluate((n) => n.getBoundingClientRect().top),
  });
  await expect
    .poll(async () => {
      const { bar, notice: top } = await edges();
      return Math.abs(bar - top);
    })
    .toBeLessThanOrEqual(1);
  // Reachable: a trial click passes only when nothing covers it.
  await link.click({ trial: true });
  await understood.click();
  await expect(notice).toBeHidden();
  await expect
    .poll(() =>
      barOf(page).evaluate(
        (n) => globalThis.innerHeight - n.getBoundingClientRect().bottom
      )
    )
    .toBeLessThanOrEqual(1);
  await link.click();
  await expect(page).toHaveURL(/\/checkout\/$/);
});

test('nothing that takes the focus stays under the bar of the cart, down to the last link of the footer (FC 137 T2.3)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await mockQuoteApi(page);
  // With the cookie notice open: the least room there is.
  await openWith(page, ONE, '/carrito/');
  await expect(page.locator('main [data-tax-note]')).toBeAttached();
  await expect(page.getByRole('button', { name: 'Entendido' })).toBeEnabled();
  for (const target of [
    page.locator('main').getByLabel('Estado de entrega'),
    page.locator('footer a').last(),
  ]) {
    await page.evaluate(() => globalThis.scrollTo(0, 0));
    await target.focus();
    await expect
      .poll(async () => {
        const box = await target.boundingBox();
        const bar = await barOf(page).boundingBox();
        return (bar?.y ?? 0) - ((box?.y ?? 0) + (box?.height ?? 0));
      })
      .toBeGreaterThanOrEqual(0);
  }
});

test('a phone on its side keeps the way to pay under the summary, and an empty pack has no bar (FC 137 T2.4)', async ({
  page,
  baseURL,
}) => {
  await page.setViewportSize({ width: 800, height: 360 });
  await mockQuoteApi(page);
  await openCartPage(page, baseURL, ONE);
  await expect(page.locator('main [data-tax-note]')).toBeAttached();
  await expect(barOf(page)).toHaveCSS('position', 'static');
  await expect(page.locator('body')).toHaveCSS('padding-bottom', '0px');
  const summary = await page
    .locator('main')
    .getByRole('region', { name: 'Resumen' })
    .boundingBox();
  const bar = await barOf(page).boundingBox();
  expect(bar?.y ?? 0).toBeGreaterThanOrEqual(
    (summary?.y ?? 0) + (summary?.height ?? 0)
  );
  await page
    .locator('main')
    .getByRole('button', { name: /de la mochila$/ })
    .click();
  await expect(page.locator('main [data-cart-empty]')).toBeVisible();
  await expect(barOf(page)).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      document.documentElement.style.getPropertyValue('--cart-bar-height')
    )
  ).toBe('');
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
