import AxeBuilder from '@axe-core/playwright';
import { expect, type Browser } from '@playwright/test';
import { footerLanguage } from './support/accountApi';
import { isolatedContext, test } from './support/test';

// The static export as Hostinger serves it (FC 003): Spanish at the root, English under /en/
// with translated slugs and no locale redirect; the only language cookie is the one set by choosing
// a language or by closing the offer of one (FC 092, FC 143), never by the language of the browser.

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

test('the featured products go four to a row on a wide screen, none twice, each card readable (FC 144 T2.4)', async ({
  page,
}) => {
  for (const [width, columns] of [
    [360, 1],
    [768, 2],
    // The narrowest card there is: four to a row on the smallest wide screen.
    [1024, 4],
    [1280, 4],
  ]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/');
    const lists = page.locator('#destacados [data-featured] ul');
    for (const list of await lists.all()) {
      const tracks = await list.evaluate(
        (one) => getComputedStyle(one).gridTemplateColumns.split(' ').length
      );
      expect(tracks, `${width} px`).toBe(columns);
    }
    const cards = page.locator('#destacados li');
    const links = await cards
      .locator('a')
      .evaluateAll((all) => all.map((one) => one.getAttribute('href')));
    expect(links.length).toBeGreaterThan(1);
    expect(new Set(links).size).toBe(links.length);
    for (const card of await cards.all()) {
      await expect(card.getByRole('heading')).toBeVisible();
      await expect(card.getByText(/\$[\d,]+\.\d{2} MXN/).first()).toBeVisible();
      // Nothing of the card is cut or leaves it.
      expect(
        await card.evaluate((one) =>
          [one, ...one.querySelectorAll('*')]
            .filter((part) => part instanceof HTMLElement)
            .every((part) => {
              const inner = part.getBoundingClientRect();
              const outer = one.getBoundingClientRect();
              return (
                inner.left >= outer.left - 1 && inner.right <= outer.right + 1
              );
            })
        ),
        `${width} px`
      ).toBe(true);
      // A family has no heart: what is saved is one of its variants (FC 148 T1.3).
      if ((await card.locator('a[href*="bota"]').count()) > 0) {
        await expect(card.getByRole('button')).toHaveCount(0);
        continue;
      }
      const heart = await card.getByRole('button').boundingBox();
      expect(heart?.width).toBeGreaterThanOrEqual(44);
      expect(heart?.height).toBeGreaterThanOrEqual(44);
    }
    const { violations } = await new AxeBuilder({ page })
      .include('#destacados')
      .analyze();
    expect(violations).toEqual([]);
  }
});

test('switching language opens the same page in the other language and remembers the choice in one cookie (FC 092)', async ({
  page,
  context,
}) => {
  const language = async () =>
    (await context.cookies())
      .filter((c) => c.name === 'yekora_locale')
      .map((c) => c.value);
  await page.goto('/nosotros/');
  expect(await context.cookies()).toEqual([]);
  await (await footerLanguage(page)).click();
  await expect(page).toHaveURL(/\/en\/about\/$/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('About us');
  expect(await language()).toEqual(['en']);
  // A browser in Spanish that chose English is not asked again: the cookie wins.
  await expect(page.getByRole('complementary')).toHaveCount(0);

  await (await footerLanguage(page)).click();
  await expect(page).toHaveURL(/\/nosotros\/$/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'es-MX');
  expect(await language()).toEqual(['es-MX']);
});

/** A visitor whose browser is in another language, with the cookie notice already read. */
async function visitorIn(
  browser: Browser,
  baseURL: string | undefined,
  locale: string
) {
  const context = await isolatedContext(browser, { baseURL, locale });
  await context.addCookies([
    { name: 'yekora_cookie_consent', value: '1', url: baseURL ?? '' },
  ]);
  return { context, page: await context.newPage() };
}
const PRODUCT = 'e2e-arnes-alpino';

for (const locale of ['en-US', 'fr-FR']) {
  test(`a browser in ${locale} is offered English on every public page, and never redirected (FC 143 T2.3)`, async ({
    browser,
    baseURL,
  }) => {
    const { context, page } = await visitorIn(browser, baseURL, locale);
    const offer = page.getByRole('complementary', { name: 'Store language' });
    for (const path of ['/', `/catalogo/${PRODUCT}/`]) {
      expect((await page.goto(path))?.status()).toBe(200);
      await expect(offer).toBeVisible();
      await expect(page).toHaveURL(new RegExp(`${path}$`));
      await expect(page.locator('html')).toHaveAttribute('lang', 'es-MX');
    }
    // Every control of the offer can be pressed: nothing covers it, and it is large enough.
    for (const control of await offer.locator('a, button').all()) {
      await control.click({ trial: true });
      expect((await control.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    }
    // Having been offered is not a choice.
    expect((await context.cookies()).map((c) => c.name)).toEqual([
      'yekora_cookie_consent',
    ]);
    const { violations } = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(violations.map((violation) => violation.id)).toEqual([]);
    // Neither paying nor the account is interrupted, and an English page has nothing to offer.
    for (const path of ['/checkout/', '/cuenta/', '/en/']) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await footerLanguage(page);
      await expect(page.getByRole('complementary')).toHaveCount(0);
    }
    await page.goto(`/catalogo/${PRODUCT}/`);
    await offer.getByRole('link', { name: 'View in English' }).click();
    await expect(page).toHaveURL(new RegExp(`/en/catalog/${PRODUCT}/$`));
    await footerLanguage(page);
    await expect(page.getByRole('complementary')).toHaveCount(0);
    await context.close();
  });
}

test('closing the offer is remembered: no other page repeats it (FC 143 T2.3)', async ({
  browser,
  baseURL,
}) => {
  const { context, page } = await visitorIn(browser, baseURL, 'en-US');
  await page.goto('/');
  await page.getByRole('button', { name: 'Stay in Spanish' }).click();
  await expect(page.getByRole('complementary')).toHaveCount(0);
  const kept = (await context.cookies()).find(
    (c) => c.name === 'yekora_locale'
  );
  expect(kept?.value).toBe('es-MX');
  for (const path of ['/nosotros/', '/']) {
    await page.goto(path);
    await footerLanguage(page);
    await expect(page.getByRole('complementary')).toHaveCount(0);
  }
  await context.close();
});

test('a browser in Spanish is offered nothing in Spanish, and Spanish on an English page (FC 143 T2.1)', async ({
  page,
}) => {
  for (const path of ['/', `/catalogo/${PRODUCT}/`]) {
    await page.goto(path);
    await footerLanguage(page);
    await expect(page.getByRole('complementary')).toHaveCount(0);
  }
  await page.goto('/en/');
  await page
    .getByRole('complementary', { name: 'Idioma de la tienda' })
    .getByRole('link', { name: 'Ver en español' })
    .click();
  await expect(page).toHaveURL(/:\d+\/$/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'es-MX');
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

test('the account menu opens without client JavaScript (FC 047 T2.4)', async ({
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
  // The strip of disciplines needs no menu at all.
  await expect(
    page.getByRole('link', { name: 'Cañonismo' }).first()
  ).toBeVisible();
  await context.close();
});

test('the language works without client JavaScript, from the footer (FC 143 T2.2)', async ({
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
  await page
    .getByRole('contentinfo')
    .getByRole('link', { name: 'English' })
    .click();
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
