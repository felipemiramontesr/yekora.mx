import { expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { isolatedContext, test } from './support/test';

/**
 * FC 008 F3 · Catalog. The suite builds from e2e/fixtures/catalog.json (CATALOG_FIXTURE): three
 * fictitious products, including the FC's canonical row 485000 MXN cents / FIX 18.5000 →
 * 26216 USD cents. Production never receives them (deploy.yml refuses any e2e- product page).
 */

// Content-Security-Policy violations the browser reports while the page loads and runs.
function cspViolations(page: Page): string[] {
  const violations: string[] = [];
  page.on('console', (message) => {
    if (
      message.type() === 'error' &&
      message.text().includes('Content Security Policy')
    ) {
      violations.push(message.text());
    }
  });
  return violations;
}

// The breadcrumbs (FC 078) are an ordered list; the products are not.
const cards = (page: Page) => page.locator('main :not(ol) > li');

/**
 * FC 047: the navigation that lives in the account menu of the header (the language, and the
 * sections of the account), a <details> that is opened first. The disciplines are not here: they
 * are the strip under the bar, always in view.
 */
async function headerNav(page: Page, name: string | RegExp) {
  const menu = page.getByRole('banner').locator('details');
  const closed = await menu.evaluate((d) => !(d as HTMLDetailsElement).open);
  // Opened only when closed: a second click on the summary would fold it again.
  if (closed) await menu.locator('summary').click();
  return page
    .getByRole('navigation', { name })
    .filter({ visible: true })
    .first();
}
// The catalog's selects, by their exact name (the footer also has a «Disciplinas» nav).
const filter = (page: Page, name: string) =>
  page.getByRole('combobox', { name, exact: true });

test('the Spanish catalog lists every product in pesos only', async ({
  page,
}) => {
  await page.goto('/catalogo/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Catálogo');
  await expect(page.locator('main').getByRole('status')).toHaveText(
    '3 productos'
  );
  await expect(cards(page)).toHaveCount(3);
  await expect(page.locator('main')).toContainText('$4,850.00 MXN');
  await expect(page.locator('main')).toContainText(
    'Precios en pesos mexicanos (MXN).'
  );
  // Ω: pesos are what Spanish pages show; the USD reference is for English pages.
  await expect(page.locator('main')).not.toContainText('USD');
  await expect(page.locator('main')).toContainText('Agotado');
});

test('the English catalog adds the USD reference with its Banxico FIX', async ({
  page,
}) => {
  await page.goto('/en/catalog/');
  const harness = cards(page).filter({ hasText: 'Alpine harness' });
  await expect(harness).toContainText('$4,850.00 MXN');
  // Canonical row of the FC: Math.round(485000 / 18.5000) = 26216 cents.
  await expect(harness).toContainText('≈ $262.16 USD');
  await expect(page.locator('main')).toContainText(
    "Banxico's FIX exchange rate of October 16, 2026 (18.5000 MXN per USD)"
  );
});

test('filters by discipline, sorts by price and recovers from an empty search', async ({
  page,
}) => {
  await page.goto('/catalogo/');
  await filter(page, 'Disciplina').selectOption({ label: 'Escalada' });
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page)).toContainText('Arnés alpino');
  await expect(page.locator('main').getByRole('status')).toHaveText(
    '1 producto'
  );

  // There is no level filter any more (FC 048); an empty result now comes from a search.
  await expect(page.getByLabel('Nivel')).toHaveCount(0);
  await page.goto('/catalogo/?q=zzzz');
  await expect(page.getByText('Ningún producto coincide')).toBeVisible();
  await page.getByRole('button', { name: 'Quitar filtros' }).click();
  await expect(cards(page)).toHaveCount(3);

  await filter(page, 'Ordenar por').selectOption('price_desc');
  await expect(cards(page).locator('h2')).toHaveText([
    'Arnés alpino (prueba E2E)',
    'Tenis de trail (prueba E2E)',
    'Mochila ligera 28 L (prueba E2E)',
  ]);
  await filter(page, 'Ordenar por').selectOption('price_asc');
  await expect(cards(page).locator('h2').first()).toHaveText(
    'Mochila ligera 28 L (prueba E2E)'
  );
});

test('the cards show their stars, and the catalog filters and sorts by rating (FC 125 T1.1, T1.2, T2.3)', async ({
  page,
}) => {
  await page.goto('/catalogo/');
  const card = (name: string) => cards(page).filter({ hasText: name });
  await expect(
    card('Arnés alpino').getByRole('img', { name: '4.3 de 5, 3 reseñas' })
  ).toHaveText('★ 4.3 (3)');
  await expect(
    card('Tenis de trail').getByRole('img', { name: '3.5 de 5, 2 reseñas' })
  ).toHaveText('★ 3.5 (2)');
  // A product without reviews shows no star at all, never «0» (LFPC art. 32).
  await expect(card('Mochila ligera')).not.toContainText('★');

  await filter(page, 'Calificación').selectOption({ label: '4★ o más' });
  await expect(cards(page).locator('h2')).toHaveText([
    'Arnés alpino (prueba E2E)',
  ]);
  await filter(page, 'Calificación').selectOption({ label: '3★ o más' });
  await expect(cards(page)).toHaveCount(2);
  await filter(page, 'Calificación').selectOption({ label: 'Cualquiera' });
  await filter(page, 'Ordenar por').selectOption({
    label: 'Mejor calificados',
  });
  await expect(cards(page).locator('h2')).toHaveText([
    'Arnés alpino (prueba E2E)',
    'Tenis de trail (prueba E2E)',
    'Mochila ligera 28 L (prueba E2E)',
  ]);

  // The threshold travels in the address, with the other filters (T2.2).
  await page.goto('/catalogo/?estrellas=4');
  await expect(cards(page)).toHaveCount(1);
  await page.goto('/en/catalog/?estrellas=3');
  await expect(cards(page)).toHaveCount(2);
  await expect(
    cards(page)
      .filter({ hasText: 'Alpine harness' })
      .getByRole('img', { name: '4.3 out of 5, 3 reviews' })
  ).toHaveText('★ 4.3 (3)');
});

test('a card opens its product page, which switches language and leads back', async ({
  page,
}) => {
  // The canonical link search engines read is the one of the served page: exactly one.
  await page.goto('/catalogo/e2e-arnes-alpino/');
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    'href',
    'https://yekora.mx/catalogo/e2e-arnes-alpino/'
  );
  await page.goto('/catalogo/');
  // FC 043: a card is a next/link. Clicked while React still hydrates (WebKit, run 42521281000),
  // the client navigation leaves the catalog's canonical link behind in the open page only; the
  // served HTML above is unaffected. The selects turn enabled at hydration (FC 035 T1.1).
  await expect(filter(page, 'Disciplina')).toBeEnabled();
  await cards(page)
    .filter({ hasText: 'Arnés alpino' })
    .getByRole('link')
    .click();
  await expect(page).toHaveURL(/\/catalogo\/e2e-arnes-alpino\/$/);
  await expect(page).toHaveTitle('Arnés alpino (prueba E2E) | YĒKORA');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Arnés alpino (prueba E2E)'
  );
  await expect(page.locator('main')).toContainText('Escalada');
  // Its properties, as the store set them (FC 048): «group: value», and no level.
  await expect(page.locator('main')).toContainText('Material:');
  await expect(page.locator('main')).toContainText('Nailon');
  await expect(page.locator('main')).not.toContainText('Nivel');
  await expect(page.locator('main')).toContainText('Disponible');
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    'href',
    'https://yekora.mx/catalogo/e2e-arnes-alpino/'
  );

  await (
    await headerNav(page, 'Idioma')
  )
    .getByRole('link', { name: 'EN, English' })
    .click();
  await expect(page).toHaveURL(/\/en\/catalog\/e2e-arnes-alpino\/$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Alpine harness (E2E test)'
  );
  await expect(page.locator('main')).toContainText('≈ $262.16 USD');

  await page.getByRole('link', { name: 'Back to the catalog' }).click();
  await expect(page).toHaveURL(/\/en\/catalog\/$/);
});

test('the product page shows its gallery: the page photo, thumbnails, and the zoom only in the viewer (FC 117)', async ({
  page,
}) => {
  const fixture = JSON.parse(
    readFileSync('e2e/fixtures/catalog.json', 'utf8')
  ) as { products: { 'es-MX': { images: { zoomPath: string }[] }[] } };
  const [harness] = fixture.products['es-MX'];
  const requested: string[] = [];
  page.on('request', (request) => requested.push(request.url()));
  await page.goto('/catalogo/e2e-arnes-alpino/');
  const thumbs = page.getByRole('button', { name: /^Ver la foto \d$/ });
  await expect(thumbs).toHaveCount(5);
  const counter = page.getByRole('status').filter({ hasText: '/ 5' });
  await expect(counter).toHaveText('1 / 5');
  // The buttons answer once React hydrates the gallery.
  await expect(async () => {
    await page.getByRole('button', { name: 'Foto siguiente' }).click();
    await expect(counter).toHaveText('2 / 5', { timeout: 1_000 });
  }).toPass();
  await thumbs.nth(4).click();
  await expect(counter).toHaveText('5 / 5');
  await expect(thumbs.nth(4)).toHaveAttribute('aria-current', 'true');
  // WebKit does not focus a button on click: the key goes to the thumbnail itself.
  await thumbs.nth(4).press('ArrowRight');
  await expect(counter).toHaveText('1 / 5');
  // No zoom is asked for before the viewer opens; opening it asks for the first one.
  const zooms = harness.images.map((image) => image.zoomPath);
  expect(
    requested.filter((url) => zooms.some((zoom) => url.endsWith(zoom)))
  ).toEqual([]);
  const zoomed = page.waitForRequest((request) =>
    request.url().endsWith(zooms[0])
  );
  await page.getByRole('button', { name: 'Ampliar la foto' }).click();
  const viewer = page.getByRole('dialog', { name: /^Fotos de Arnés alpino/ });
  await expect(viewer).toBeVisible();
  await zoomed;
  await viewer.getByRole('button', { name: 'Acercar' }).click();
  await expect(viewer.locator('img')).toHaveAttribute(
    'style',
    /scale\(1\.25\)/
  );
  await page.keyboard.press('Escape');
  await expect(viewer).toBeHidden();
});

test('the header searches the catalog of each language (FC 047 T1.2)', async ({
  page,
}) => {
  for (const [home, label, path] of [
    ['/', 'Buscar en la tienda', /\/catalogo\/\?q=arn/],
    ['/en/', 'Search the store', /\/en\/catalog\/\?q=arn/],
  ] as const) {
    await page.goto(home);
    const box = page.getByRole('combobox', { name: label });
    await box.fill('arn');
    await box.press('Enter');
    await expect(page).toHaveURL(path);
  }
});

test('the search of the header suggests products and opens the one chosen with the keyboard (FC 047 T1.2, T2.2)', async ({
  page,
}) => {
  await page.goto('/');
  const box = page.getByRole('combobox', { name: 'Buscar en la tienda' });
  // Nothing is fetched until the box takes the focus.
  const asked = page.waitForRequest('**/search-index.json');
  await box.focus();
  await asked;
  await box.fill('arnes');
  await expect(page.getByRole('option')).toHaveCount(1);
  await expect(box).toHaveAttribute('aria-expanded', 'true');
  await box.press('ArrowDown');
  await expect(page.getByRole('option').first()).toHaveAttribute(
    'aria-selected',
    'true'
  );
  await box.press('Enter');
  await expect(page).toHaveURL(/\/catalogo\/e2e-arnes-alpino\/$/);
});

test('the properties of the products become filters, one per filterable group (FC 048 T1.2, T2.4)', async ({
  page,
}) => {
  await page.goto('/catalogo/');
  await expect(filter(page, 'Color')).toBeVisible();
  await filter(page, 'Color').selectOption({ label: 'Rojo' });
  await expect(cards(page)).toHaveCount(2);
  await filter(page, 'Material').selectOption({ label: 'Nailon' });
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page)).toContainText('Arnés alpino');
  await filter(page, 'Material').selectOption({ label: 'Cualquiera' });
  await filter(page, 'Color').selectOption({ label: 'Cualquiera' });
  await expect(cards(page)).toHaveCount(3);
  // In English, with the names the store gave in that language.
  await page.goto('/en/catalog/');
  await filter(page, 'Color').selectOption({ label: 'Blue' });
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page)).toContainText('Light backpack');
});

test('the search of the header finds a product by its brand alone, and says the brand (FC 047 T1.2)', async ({
  page,
}) => {
  await page.goto('/');
  const box = page.getByRole('combobox', { name: 'Buscar en la tienda' });
  await box.focus();
  await box.fill('marca e2e');
  const option = page.getByRole('option');
  await expect(option).toHaveCount(1);
  await expect(option).toContainText('Tenis de trail');
  await expect(option).toContainText('Marca E2E · Trail running');
  await page.goto('/catalogo/?q=marca');
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page)).toContainText('Tenis de trail');
});

test('the catalog shows only the results of the search and of the discipline in the address (FC 047 T1.2, T2.1)', async ({
  page,
}) => {
  await page.goto('/catalogo/?q=mochila');
  await expect(
    page.getByRole('status').filter({ hasText: 'Resultados para' })
  ).toContainText('Resultados para «mochila» · 1 producto');
  await page.getByRole('button', { name: 'Quitar la búsqueda' }).click();
  await expect(page).toHaveURL(/\/catalogo\/$/);
  await page.goto('/catalogo/?disciplina=escalada');
  await expect(cards(page)).toHaveCount(1);
  await expect(page.locator('main')).toContainText('Arnés alpino');
});

test('an unknown product is a 404', async ({ page }) => {
  const response = await page.goto('/catalogo/no-existe/');
  expect(response?.status()).toBe(404);
});

test('without JavaScript the full catalog still shows', async ({
  browser,
  baseURL,
}) => {
  const context = await isolatedContext(browser, {
    baseURL,
    javaScriptEnabled: false,
  });
  const page = await context.newPage();
  await page.goto('/en/catalog/');
  await expect(cards(page)).toHaveCount(3);
  await context.close();
});

test('catalog and product pages run under the CSP without a single violation', async ({
  page,
}) => {
  const violations = cspViolations(page);
  for (const path of [
    '/catalogo/',
    '/en/catalog/',
    '/catalogo/e2e-tenis-trail/',
    '/en/catalog/e2e-mochila-ligera-28l/',
  ]) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  }
  await page.goto('/catalogo/');
  await filter(page, 'Disciplina').selectOption({ label: 'Senderismo' });
  await expect(cards(page)).toHaveCount(1);
  expect(violations).toEqual([]);
});

test('product pages fit a phone and keep 44 px targets', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  for (const path of [
    '/catalogo/e2e-arnes-alpino/',
    '/en/catalog/e2e-tenis-trail/',
  ]) {
    await page.goto(path);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    );
    expect(overflow).toBeLessThanOrEqual(1);
    const back = await page
      .getByRole('link', { name: /Volver al catálogo|Back to the catalog/ })
      .boundingBox();
    expect(back?.height).toBeGreaterThanOrEqual(44);
  }
});
