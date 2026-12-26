import { expect, type Page } from '@playwright/test';
import { isolatedContext, test } from './support/test';

// The static export as Hostinger serves it (FC 003): Spanish at the root, English under /en/
// with translated slugs and no locale redirect; the only language cookie is the one set by choosing
// a language (FC 092), never by the language of the browser.

/**
 * FC 133, FC 134: the language of the header. From `xl` up it closes the strip of disciplines, always in
 * view; below, it is a row of the account menu, a <details> that is opened first.
 */
async function headerNav(page: Page, name: string | RegExp) {
  const nav = page.getByRole('navigation', { name }).filter({ visible: true });
  // Out of sight means folded in the menu: opened once, since a second click would fold it again.
  if ((await nav.count()) === 0) {
    await page.getByRole('banner').locator('details > summary').click();
  }
  return nav.first();
}

test('the root is the Spanish home page, whatever the browser language', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/$/);
  await expect(page).toHaveTitle('YĒKORA | Tienda Outdoor');
  await expect(page.locator('html')).toHaveAttribute('lang', 'es-MX');
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    'Equipo adecuado'
  );
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    'href',
    'https://yekora.mx/'
  );
});

test('the English home page lives under /en/ with its hreflang pair', async ({
  page,
}) => {
  await page.goto('/en/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    'The right gear'
  );
  await expect(page.locator('link[hreflang="es-MX"]')).toHaveAttribute(
    'href',
    'https://yekora.mx/'
  );
  await expect(page.locator('link[hreflang="x-default"]')).toHaveAttribute(
    'href',
    'https://yekora.mx/'
  );
});

test('each discipline of the strip leads to its page, in the current language (FC 047 T2.1, FC 091 F2)', async ({
  page,
}) => {
  await page.goto('/');
  const strip = page.getByRole('navigation', { name: 'Disciplinas' }).first();
  await expect(strip.getByRole('link', { name: 'Escalada' })).toHaveAttribute(
    'href',
    '/disciplina/escalada/'
  );
  await strip.getByRole('link', { name: 'Escalada' }).click();
  await expect(page).toHaveURL(/\/disciplina\/escalada\/$/);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.goto('/en/');
  await expect(
    page
      .getByRole('navigation', { name: 'Disciplines' })
      .first()
      .getByRole('link', { name: 'Mountaineering' })
  ).toHaveAttribute('href', '/en/discipline/montana/');
  // The header has no «Catálogo» link any more: the disciplines are the way in.
  await expect(
    page.getByRole('banner').getByRole('link', { name: /^Catálogo$/ })
  ).toHaveCount(0);
});

test('the featured products come before the disciplines, and the hero button opens the catalog (FC 123 T1.1, FC 124 T1.1)', async ({
  page,
}) => {
  await page.goto('/');
  const top = async (selector: string) =>
    (await page.locator(selector).boundingBox())?.y ?? Number.NaN;
  const hero = await top('[data-hero]');
  const featured = await top('#destacados');
  const disciplines = await top('#disciplinas');
  expect(hero).toBeLessThan(featured);
  expect(featured).toBeLessThan(disciplines);
  await expect(
    page
      .locator('#disciplinas')
      .getByRole('heading', { name: 'Explora por disciplina' })
  ).toBeVisible();
  await page.getByRole('link', { name: 'Encuentra tu ruta' }).click();
  await expect(page).toHaveURL(/\/catalogo\/$/);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.goto('/en/');
  await page.getByRole('link', { name: 'Find your route' }).click();
  await expect(page).toHaveURL(/\/en\/catalog\/$/);
});

test('each discipline card leads to its page, and the featured products to theirs (FC 091 T2.5)', async ({
  page,
}) => {
  await page.goto('/');
  await page.locator('#escalada').click();
  await expect(page).toHaveURL(/\/disciplina\/escalada\/$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Escalada');
  await expect(
    page.getByRole('link', { name: /Arnés alpino \(prueba E2E\)/ })
  ).toBeVisible();

  await page.goto('/en/');
  const featured = page.locator('#destacados');
  await expect(
    featured.getByRole('heading', { name: 'Featured by discipline' })
  ).toBeVisible();
  await featured.getByRole('link', { name: 'View all in Hiking' }).click();
  await expect(page).toHaveURL(/\/en\/discipline\/senderismo\/$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Hiking');
});

test('switching language opens the same page in the other language and remembers the choice in one cookie (FC 092)', async ({
  page,
  context,
}) => {
  // FC 099 F2: each page reads the store's status once React owns it; until then a click on the
  // switcher is a plain link that remembers nothing, so every click waits for that read.
  const hydrated = (path: string) =>
    page.waitForRequest(
      (request) =>
        request.url().endsWith('/v1/status') && page.url().endsWith(path)
    );
  const spanishReady = hydrated('/nosotros/');
  await page.goto('/nosotros/');
  await spanishReady;
  expect(await context.cookies()).toEqual([]);
  const englishReady = hydrated('/en/about/');
  const switcher = await headerNav(page, 'Idioma');
  await switcher.getByRole('link', { name: 'EN, English' }).click();
  await expect(page).toHaveURL(/\/en\/about\/$/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('About us');
  const remembered = await context.cookies();
  expect(remembered.map((c) => [c.name, c.value])).toEqual([
    ['yekora_locale', 'en'],
  ]);

  await englishReady;
  await (
    await headerNav(page, 'Language')
  )
    .getByRole('link', { name: 'ES, Español' })
    .click();
  await expect(page).toHaveURL(/\/nosotros\/$/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'es-MX');
  expect((await context.cookies()).map((c) => c.value)).toEqual(['es-MX']);
});

test('the home page offers the remembered language as a link and never redirects (FC 092)', async ({
  page,
  context,
  baseURL,
}) => {
  await context.addCookies([
    { name: 'yekora_cookie_consent', value: '1', url: baseURL ?? '' },
    { name: 'yekora_locale', value: 'en', url: baseURL ?? '' },
  ]);
  const response = await page.goto('/');
  expect(response?.status()).toBe(200);
  const offer = page.getByRole('complementary', { name: 'Idioma recordado' });
  await expect(offer).toBeVisible();
  // The URL and the language of the page stay as they are: the cookie only offers.
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'es-MX');
  await offer.getByRole('button', { name: 'Seguir en español' }).click();
  await expect(offer).toBeHidden();
  await page.goto('/');
  await offer.getByRole('link', { name: 'Ver en English' }).click();
  await expect(page).toHaveURL(/\/en\/$/);
});

test('a browser that asks for English still gets no cookie and no offer until the person chooses (FC 092)', async ({
  browser,
  baseURL,
}) => {
  const context = await isolatedContext(browser, {
    baseURL,
    locale: 'en-US',
    extraHTTPHeaders: { 'Accept-Language': 'en-US,en;q=0.9' },
  });
  await context.addCookies([
    { name: 'yekora_cookie_consent', value: '1', url: baseURL ?? '' },
  ]);
  const page = await context.newPage();
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
  await expect(
    page.getByRole('complementary', { name: 'Idioma recordado' })
  ).toBeHidden();
  expect((await context.cookies()).map((c) => c.name)).toEqual([
    'yekora_cookie_consent',
  ]);
  await context.close();
});

test('the cookie policy lists the four technical cookies in both languages (FC 092, FC 122 T2.6)', async ({
  page,
  context,
  baseURL,
}) => {
  await context.addCookies([
    { name: 'yekora_cookie_consent', value: '1', url: baseURL ?? '' },
  ]);
  for (const path of ['/cookies/', '/en/cookies/']) {
    await page.goto(path);
    const names = await page
      .locator('main table tbody td:first-child')
      .allInnerTexts();
    for (const name of [
      'yekora_cookie_consent',
      'yekora_locale',
      '__Host-yekora_session',
      '__Host-yekora_device',
    ]) {
      expect(names).toContain(name);
    }
    expect(names).toHaveLength(4);
  }
});

test('the cookie notice describes its two technical cookies, sets only the one of the notice by default and stays dismissed', async ({
  page,
  context,
}) => {
  await page.goto('/');
  const banner = page.getByRole('region', { name: 'Aviso de cookies' });
  await expect(banner).toContainText('cookies técnicas propias');
  await banner.getByRole('button', { name: 'Entendido' }).click();
  await expect(banner).toBeHidden();
  const cookies = await context.cookies();
  expect(cookies.map((cookie) => cookie.name)).toEqual([
    'yekora_cookie_consent',
  ]);
  await page.reload();
  await expect(
    page.getByRole('region', { name: 'Aviso de cookies' })
  ).toBeHidden();
});

test('legal pages are reachable from the footer in both languages', async ({
  page,
}) => {
  await page.goto('/');
  await page
    .getByRole('contentinfo')
    .getByRole('link', { name: 'Aviso de privacidad' })
    .click();
  await expect(page).toHaveURL(/\/privacidad\/$/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    'Aviso de privacidad'
  );

  await page.goto('/en/');
  await page
    .getByRole('contentinfo')
    .getByRole('link', { name: 'Cookie policy' })
    .click();
  await expect(page).toHaveURL(/\/en\/cookies\/$/);
  await expect(page.getByRole('table')).toContainText('yekora_cookie_consent');
  // FC 122 T2.6: the location permission cookie is gone with the feature.
  await expect(page.getByRole('table')).not.toContainText(
    'yekora_location_consent'
  );
  await expect(page.getByRole('table')).toContainText('yekora_locale');

  await page.goto('/terminos/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    'Términos y condiciones'
  );
  await page.goto('/en/terms/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Terms and conditions of use'
  );
});

test('internal links change page without reloading the document (FC 043 T2.3)', async ({
  page,
}) => {
  await page.goto('/cuenta/');
  // The sign-in field turns enabled at hydration (FC 043 T2.2): from here links are client-side.
  await expect(page.getByLabel('Correo electrónico')).toBeEnabled();
  // A full reload would build a new window and lose this mark.
  await page.evaluate(() => {
    (window as Window & { sameDocument?: boolean }).sameDocument = true;
  });
  await page
    .getByRole('navigation', { name: 'Disciplinas' })
    .first()
    .getByRole('link', { name: 'Escalada' })
    .click();
  await expect(page).toHaveURL(/\/disciplina\/escalada\/$/);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  expect(
    await page.evaluate(
      () => (window as Window & { sameDocument?: boolean }).sameDocument
    )
  ).toBe(true);
  // The header stays mounted, so its menu is still closed after the click.
  const menu = page.getByRole('banner').locator('details');
  expect(await menu.evaluate((d) => (d as HTMLDetailsElement).open)).toBe(
    false
  );
});

test('the account menu opens without client JavaScript and holds the language (FC 047 T2.4)', async ({
  browser,
  baseURL,
}) => {
  const context = await isolatedContext(browser, {
    baseURL,
    javaScriptEnabled: false,
    viewport: { width: 360, height: 800 },
  });
  const page = await context.newPage();
  await page.goto('/');
  // Below xl the menu shows only its icon; its name stays for assistive technology.
  await page.getByRole('banner').locator('summary').click();
  const menu = page.getByRole('banner').locator('details');
  await expect(menu.getByRole('link', { name: 'Entrar' })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Crear cuenta' })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'EN, English' })).toBeVisible();
  // The strip of disciplines needs no menu at all.
  await expect(
    page.getByRole('link', { name: 'Cañonismo' }).first()
  ).toBeVisible();
  await context.close();
});

test('on a desktop the language is in the strip and works without client JavaScript (FC 133 T2.5)', async ({
  browser,
  baseURL,
}) => {
  const context = await isolatedContext(browser, {
    baseURL,
    javaScriptEnabled: false,
    viewport: { width: 1280, height: 800 },
  });
  const page = await context.newPage();
  await page.goto('/nosotros/');
  await page.getByRole('link', { name: 'EN, English' }).click();
  await expect(page).toHaveURL(/\/en\/about\/$/);
  await context.close();
});

test('the shipping and returns policy is one footer click away in both languages', async ({
  page,
  context,
  baseURL,
}) => {
  // On a phone the fixed cookie notice covers the end of the footer until it is answered.
  await context.addCookies([
    { name: 'yekora_cookie_consent', value: '1', url: baseURL ?? '' },
  ]);
  for (const [home, link, path, heading, window] of [
    [
      '/',
      'Envíos y devoluciones',
      /\/envios-y-devoluciones\/$/,
      'Envíos y devoluciones',
      '30 días naturales',
    ],
    [
      '/en/',
      'Shipping and returns',
      /\/en\/shipping-and-returns\/$/,
      'Shipping and returns',
      '30 calendar days',
    ],
  ] as const) {
    await page.goto(home);
    await page
      .getByRole('contentinfo')
      .getByRole('link', { name: link })
      .click();
    await expect(page).toHaveURL(path);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading);
    // FC 082: the return window the page states is the one the store applies.
    await expect(page.locator('main')).toContainText(window);
  }
});

// Ω's rule (FC 005, I-AntiPending): no page shows a placeholder or a draft notice.
test('legal pages show the real controller and nothing pending', async ({
  page,
}) => {
  for (const path of [
    '/privacidad/',
    '/terminos/',
    '/cookies/',
    '/envios-y-devoluciones/',
    '/en/privacy/',
    '/en/terms/',
    '/en/cookies/',
    '/en/shipping-and-returns/',
  ]) {
    const response = await page.goto(path);
    expect(response?.status()).toBe(200);
    const text = await page.locator('main').innerText();
    expect(text).not.toMatch(
      /Pendiente|Pending|revisión jurídica|legal review/
    );
  }
  await page.goto('/privacidad/');
  await expect(page.locator('main')).toContainText('Ana Karen Flores Baca');
  await expect(page.locator('main')).toContainText('contacto@yekora.mx');
});

test('an unknown path is a branded 404 that leads back home in both languages', async ({
  page,
}) => {
  const response = await page.goto('/no-existe/');
  expect(response?.status()).toBe(404);
  await expect(page.locator('html')).toHaveAttribute('lang', 'es-MX');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Ruta no encontrada'
  );
  await expect(
    page.getByRole('link', { name: 'Volver al sendero principal' })
  ).toHaveAttribute('href', '/');
  await expect(
    page.getByRole('link', { name: 'Back to the home trail' })
  ).toHaveAttribute('href', '/en/');
});

test('the tab shows the YĒKORA favicon', async ({ page, request }) => {
  await page.goto('/');
  const svgIcon = await page
    .locator('link[rel="icon"][type="image/svg+xml"]')
    .getAttribute('href');
  expect(svgIcon).toMatch(/^\/icon\.svg/);
  const svg = await request.get(svgIcon ?? '');
  expect(svg.status()).toBe(200);
  expect(await svg.text()).toContain('#213C41');
  const ico = await request.get('/favicon.ico');
  expect(ico.status()).toBe(200);
  // ICO header: reserved 0, type 1 (icon).
  expect([...(await ico.body()).subarray(0, 4)]).toEqual([0, 0, 1, 0]);
});

// FC 004 · T1.1 Named(Tx, Al) ⟺ Tx ∨ Al and T1.2 Dec(D, H) ⟺ ¬D ∨ H, on every icon-bearing page.
for (const path of ['/', '/en/', '/nosotros/', '/no-existe/']) {
  test(`${path}: every icon is hidden decoration and every control has a name`, async ({
    page,
  }) => {
    await page.goto(path);
    const icons = page.locator('main svg, header svg, footer svg');
    expect(await icons.count()).toBeGreaterThan(0);
    for (const hidden of await icons.evaluateAll((svgs) =>
      svgs.map((svg) => svg.getAttribute('aria-hidden'))
    )) {
      expect(hidden).toBe('true');
    }
    const unnamed = await page
      .locator('a[href], button, summary')
      .evaluateAll((controls) =>
        controls
          .filter(
            (control) =>
              !control.textContent?.trim() &&
              !control.getAttribute('aria-label')?.trim()
          )
          .map((control) => control.outerHTML.slice(0, 80))
      );
    expect(unnamed).toEqual([]);
  });
}
