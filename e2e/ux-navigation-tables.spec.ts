import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Response } from '@playwright/test';
import {
  evaluatePerformanceBudget,
  PERF_MAX_CLS,
  PERF_MAX_INP_MS,
} from '../lib/seo/seoGate';
import { mockAccountApi, openAccountMenu } from './support/accountApi';
import { mockQuoteApi } from './support/quoteApi';
import { test } from './support/test';

/**
 * FC 103 F2 · T2.5, in a real browser: a change of view in the account area opens at the top with
 * the focus on its heading, clear of the sticky header; Back brings the place back; the tables
 * are cards on a phone with nothing scrolling sideways, and the permissions matrix scrolls in a
 * region the keyboard reaches; and the area keeps its layout still and answers a touch in time
 * (CLS and INP measured with PerformanceObserver, FC 103 T1.3).
 */

/**
 * Signs the owner in and opens the area on its orders. With `accountDelayMs` the API takes that long
 * to say who is signed in: well after the first paint, as on a slow network.
 */
async function signedInOwner(page: Page, accountDelayMs = 0) {
  await mockAccountApi(page, { signedIn: 'owner' });
  if (accountDelayMs > 0) {
    await page.route('https://apiv1.yekora.mx/v1/account/me', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, accountDelayMs));
      await route.fallback();
    });
  }
  await page.goto('/cuenta/');
  await expect(
    page
      .getByRole('main')
      .getByText(/^Hola, /)
      .first()
  ).toBeVisible();
}

/** Opens a section of the area from the account menu of the header. */
async function fromMenu(page: Page, name: string) {
  await openAccountMenu(page);
  await page.getByRole('banner').getByRole('link', { name }).click();
}

/** The bottom edge of the sticky header. */
async function headerBottom(page: Page): Promise<number> {
  const box = await page.getByRole('banner').boundingBox();
  return (box?.y ?? 0) + (box?.height ?? 0);
}

test('a view opens at the top with the focus on its heading below the header, and Back brings the place back (T1.1)', async ({
  page,
}) => {
  await signedInOwner(page);
  await fromMenu(page, 'Administración');
  await expect(page).toHaveURL(/\/cuenta\/administracion\/$/);
  const heading = page
    .getByRole('main')
    .getByRole('heading', { level: 2, name: 'Administración' });
  await expect(heading).toBeFocused();
  expect((await heading.boundingBox())?.y).toBeGreaterThanOrEqual(
    await headerBottom(page)
  );

  // Down to the last card of «Administración», then away through the menu.
  await page.evaluate(() =>
    globalThis.scrollTo({
      top: document.body.scrollHeight,
      behavior: 'instant',
    })
  );
  await expect
    .poll(() => page.evaluate(() => globalThis.scrollY))
    .toBeGreaterThan(100);
  // The place to come back to is the one at the moment of leaving: opening the menu answers the
  // cookie notice first (the page loses the room it kept for it), and on a phone the entry of the
  // menu has to be scrolled to before it can be touched.
  await openAccountMenu(page);
  const orders = page
    .getByRole('banner')
    .getByRole('link', { name: 'Mis pedidos' });
  await orders.scrollIntoViewIfNeeded();
  const left = await page.evaluate(() => globalThis.scrollY);
  await orders.click();
  await expect(page).toHaveURL(/\/cuenta\/$/);
  await expect.poll(() => page.evaluate(() => globalThis.scrollY)).toBe(0);
  const focused = page.locator(':focus');
  expect(await focused.evaluate((node) => node.tagName)).toMatch(/^H[12]$/);
  expect((await focused.boundingBox())?.y).toBeGreaterThanOrEqual(
    await headerBottom(page)
  );

  // A real Back: the hub comes back where it was left, not at the top.
  await page.goBack();
  await expect(page).toHaveURL(/\/cuenta\/administracion\/$/);
  await expect
    .poll(() => page.evaluate(() => globalThis.scrollY))
    .toBeGreaterThan(Math.max(left - 40, 100));
});

test('the tables are cards on a phone with nothing scrolling sideways, and rows on a wide screen (T2.3)', async ({
  page,
  isMobile,
}) => {
  await signedInOwner(page);
  await fromMenu(page, 'Administración');
  await page
    .getByRole('main')
    .getByRole('link', { name: /^Usuarios, roles y permisos/ })
    .click();
  await page.getByRole('tab', { name: 'Roles' }).click();
  const table = page.getByRole('table', { name: 'Roles de la tienda' });
  await expect(table).toBeVisible();
  const row = table.locator('tbody tr').first();
  await expect(row).toHaveCSS('display', isMobile ? 'block' : 'table-row');
  const sideways = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth
  );
  expect(sideways).toBeLessThanOrEqual(0);
});

test('a table fills its section and its box finds any value it shows, without accents (FC 105 F1, T2.3)', async ({
  page,
}) => {
  await signedInOwner(page);
  await fromMenu(page, 'Administración');
  await page
    .getByRole('main')
    .getByRole('link', { name: /^Usuarios, roles y permisos/ })
    .click();
  await page.getByRole('tab', { name: 'Roles' }).click();
  const table = page.getByRole('table', { name: 'Roles de la tienda' });
  await expect(table).toBeVisible();
  const [tableWidth, sectionWidth] = await table.evaluate((node) => [
    node.getBoundingClientRect().width,
    (node.closest('section') as HTMLElement).getBoundingClientRect().width,
  ]);
  expect(Math.abs(tableWidth - sectionWidth)).toBeLessThanOrEqual(2);

  const rows = table.locator('tbody tr');
  const all = await rows.count();
  const box = page.getByRole('searchbox', { name: 'Buscar roles' });
  await box.fill('CATALOGO');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Staff · Catálogo');
  await box.fill('zzz-nada');
  await expect(page.getByText('No hay roles con esas palabras.')).toBeVisible();
  await page.getByRole('button', { name: 'Borrar la búsqueda' }).click();
  await expect(rows).toHaveCount(all);
});

test('a list paged by cursor asks the API for any word it shows, and says when the search was partial and the channel of each request (FC 105 F2 and F3b, T2.3)', async ({
  page,
}) => {
  await mockAccountApi(page, { signedIn: 'owner', seedReturns: true });
  await page.goto('/cuenta/');
  await expect(page.getByRole('main').getByText(/^Hola, /)).toBeVisible();
  await page.evaluate(() =>
    globalThis.history.pushState(null, '', '/cuenta/devoluciones/')
  );
  await page.evaluate(() =>
    globalThis.dispatchEvent(new PopStateEvent('popstate'))
  );
  const first = page
    .getByRole('listitem')
    .filter({ hasText: 'Pedido YEK-2026-E2E00001' });
  const second = page
    .getByRole('listitem')
    .filter({ hasText: 'Pedido YEK-2026-E2E00002' });
  await expect(second).toBeVisible();
  const asked: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/v1/admin/returns') {
      asked.push(request.url());
    }
  });
  const box = page.getByRole('searchbox', { name: 'Buscar devoluciones' });
  await box.fill('ROTO');
  await expect(first).toBeVisible();
  await expect(second).toHaveCount(0);
  expect(asked.at(-1)).toContain('q=ROTO');
  expect(asked.at(-1)).toContain('lang=es-MX');

  await box.fill('zzz-nadie');
  await expect(
    page.getByText('No hay devoluciones con esas palabras.')
  ).toBeVisible();
  await expect(page.getByText(/^Búsqueda parcial/)).toBeVisible();
  await page.getByRole('button', { name: /^Seguir buscando/ }).click();
  await expect.poll(() => asked.at(-1)).toContain('cursor=scan-more');
  await expect(page.getByText(/^Búsqueda parcial/)).toHaveCount(0);

  await page.getByRole('button', { name: 'Borrar la búsqueda' }).click();
  await expect(second).toBeVisible();
  await expect.poll(() => asked.at(-1)).not.toContain('q=');

  // FC 105 F3b: every request shows its channel; «mostrador» finds only the counter's.
  const counter = page
    .getByRole('listitem')
    .filter({ hasText: 'Pedido YEK-2026-E2E00003' });
  await expect(counter.getByText('Canal: Mostrador')).toBeVisible();
  await expect(first.getByText('Canal: Tienda en línea')).toBeVisible();
  await box.fill('mostrador');
  await expect(counter).toBeVisible();
  await expect(first).toHaveCount(0);
  await expect(second).toHaveCount(0);
  await page.getByRole('button', { name: 'Borrar la búsqueda' }).click();
  await page.getByLabel('Canal').selectOption('online');
  await expect.poll(() => asked.at(-1)).toContain('channel=online');
  await expect(counter).toHaveCount(0);
  await expect(first).toBeVisible();
});

test('a product with a photo shows it as a lazy thumbnail in a fixed box, in the pack and in the search, within its weight (FC 105 F3, T1.2, T2.4)', async ({
  page,
}) => {
  await mockQuoteApi(page);
  const photos: number[] = [];
  const types: string[] = [];
  const reading: Promise<void>[] = [];
  const weigh = async (response: Response) => {
    photos.push((await response.body()).length);
    types.push(response.headers()['content-type'] ?? '');
  };
  const onResponse = (response: Response) => {
    if (response.url().includes('/v1/media/')) reading.push(weigh(response));
  };
  page.on('response', onResponse);
  await page.goto('/');
  const box = page.getByRole('combobox', { name: 'Buscar en la tienda' });
  await box.fill('e2e');
  const arnes = page
    .getByRole('option')
    .filter({ hasText: 'Arnés alpino (prueba E2E)' });
  const photo = arnes.locator('img');
  // RENDER_PRODUCT_PHOTO: the fixture's WebP, served by the site itself (FC 105 F3b), loaded, in
  // its 40 × 40 box.
  await expect(photo).toHaveAttribute('src', /^\/v1\/media\/[0-9a-f]{64}$/);
  await expect
    .poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
  await expect(photo).toHaveAttribute('loading', 'lazy');
  await expect(photo).toHaveAttribute('decoding', 'async');
  expect(await photo.boundingBox()).toMatchObject({ width: 40, height: 40 });
  // A product without a photo shows the pictogram of its discipline instead.
  await expect(
    page
      .getByRole('option')
      .filter({ hasText: 'Mochila ligera 28 L (prueba E2E)' })
      .locator('img')
  ).toHaveCount(0);

  // The browser drops the bodies of a page it leaves (FC 130 F1): every photo is read before.
  page.off('response', onResponse);
  await Promise.all(reading);
  expect(photos.length).toBeGreaterThan(0);
  page.on('response', onResponse);
  await page.goto('/catalogo/e2e-arnes-alpino/');
  await page.getByRole('button', { name: 'Agregar a la mochila' }).click();
  const thumb = page.getByRole('dialog').locator('li img').first();
  await expect(thumb).toBeVisible();
  expect(await thumb.boundingBox()).toMatchObject({ width: 48, height: 48 });
  // The index of thumbnails stays light and the pack's thumbnail moves nothing.
  const index = await page.request.get('/catalog/thumbs.json');
  expect((await index.body()).length).toBeLessThan(2_048);
  const shift = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        let total = 0;
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries() as (PerformanceEntry & {
            value: number;
            hadRecentInput: boolean;
          })[]) {
            if (!entry.hadRecentInput) total += entry.value;
          }
        }).observe({ type: 'layout-shift', buffered: true });
        setTimeout(() => resolve(total), 500);
      })
  );
  expect(shift).toBeLessThanOrEqual(PERF_MAX_CLS);
  await Promise.all(reading);
  expect(Math.max(...photos)).toBeLessThan(50_000);
  expect(new Set(types)).toEqual(new Set(['image/webp']));
});

test('the permissions matrix keeps its grid in a region the keyboard reaches, with no axe violation (T2.3)', async ({
  page,
  isMobile,
}) => {
  await signedInOwner(page);
  await fromMenu(page, 'Administración');
  await page
    .getByRole('main')
    .getByRole('link', { name: /^Usuarios, roles y permisos/ })
    .click();
  await page.getByRole('tab', { name: 'Permisos' }).click();
  const region = page.getByRole('region', {
    name: 'Matriz de permisos por rol',
  });
  await expect(region).toBeVisible();
  const scrolls = await region.evaluate(
    (node) => node.scrollWidth > node.clientWidth
  );
  // On a phone the grid is wider than the screen: the region scrolls and takes a Tab stop.
  if (isMobile) expect(scrolls).toBe(true);
  if (scrolls) await expect(region).toHaveAttribute('tabindex', '0');
  else await expect(region).not.toHaveAttribute('tabindex', /.*/);
  const { violations } = await new AxeBuilder({ page })
    .include('main')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(violations.map((violation) => violation.id)).toEqual([]);
});

test('the area keeps still and answers in time: CLS ≤ 0.05 and INP ≤ 200 ms with PerformanceObserver (T1.3)', async ({
  page,
}) => {
  // FC 129: a browser that comes back with its session keeps the hint of the first name, so the
  // header holds the place of «Enviar a» before the first paint (FC 053). The late answer makes
  // the test fail on any machine, not only on a slow one, if that place is no longer held.
  await page.addInitScript(() => {
    globalThis.localStorage.setItem('yekora_session_first_name_v1', 'GrayMan');
    const vitals = { cls: 0, inp: 0, supported: false };
    (globalThis as unknown as { __vitals: typeof vitals }).__vitals = vitals;
    const types = PerformanceObserver.supportedEntryTypes;
    if (!types.includes('layout-shift') || !types.includes('event')) return;
    vitals.supported = true;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as (PerformanceEntry & {
        value: number;
        hadRecentInput: boolean;
      })[]) {
        if (!entry.hadRecentInput) vitals.cls += entry.value;
      }
    }).observe({ type: 'layout-shift', buffered: true });
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as (PerformanceEntry & {
        interactionId: number;
      })[]) {
        if (entry.interactionId > 0) {
          vitals.inp = Math.max(vitals.inp, entry.duration);
        }
      }
    }).observe({
      type: 'event',
      buffered: true,
      durationThreshold: 16,
    } as PerformanceObserverInit);
  });
  await signedInOwner(page, 1_200);
  await fromMenu(page, 'Administración');
  await page
    .getByRole('main')
    .getByRole('link', { name: /^Usuarios, roles y permisos/ })
    .click();
  await page.getByRole('tab', { name: 'Roles' }).click();
  await page.getByRole('tab', { name: 'Permisos' }).click();
  await expect(
    page.getByRole('region', { name: 'Matriz de permisos por rol' })
  ).toBeVisible();
  await fromMenu(page, 'Mis pedidos');
  await expect(page).toHaveURL(/\/cuenta\/$/);

  const vitals = await page.evaluate(
    () =>
      (
        globalThis as unknown as {
          __vitals: { cls: number; inp: number; supported: boolean };
        }
      ).__vitals
  );
  // WebKit has neither entry type: there the walk above still runs, and nothing is measured.
  test.skip(!vitals.supported, 'this browser exposes no layout-shift or event');
  const verdict = evaluatePerformanceBudget({
    lcpMs: 0,
    cls: vitals.cls,
    responsiveness: { metric: 'INP', ms: vitals.inp },
  });
  expect(
    verdict,
    `CLS ${vitals.cls.toFixed(3)} (≤ ${PERF_MAX_CLS}) · INP ${Math.round(vitals.inp)} ms (≤ ${PERF_MAX_INP_MS})`
  ).toEqual({ certified: true, code: 'WEB_VITALS_PASSED' });
});

test('without the hint of a session, «Enviar a» shows once the API says who is signed in (FC 129 T2.3)', async ({
  page,
}) => {
  await signedInOwner(page, 1_200);
  // The owner of the emulated account has no address yet, so the strip links to where it is added.
  await expect(
    page.getByRole('banner').getByRole('link', { name: /^Enviar a GrayMan/ })
  ).toBeVisible();
});
