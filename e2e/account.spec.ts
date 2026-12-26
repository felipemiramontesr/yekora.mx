import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { PERF_MAX_CLS } from '../lib/seo/seoGate';
import { test } from './support/test';
import {
  E2E_BACKUP_CODES,
  E2E_CARD_SETUP_PAGE,
  E2E_CODE,
  E2E_ORDER,
  E2E_VISA,
  mockAccountApi,
  openAccountMenu,
  openLanguage,
  openAccountPath,
} from './support/accountApi';

/**
 * FC 028 F2 · The account area in a real browser, against the emulated account API
 * (e2e/support/accountApi.ts): signing in with the mailed code, the buyer's orders, the panel for
 * staff, and the sub-paths the area writes as it navigates. The Apache fallback of those
 * sub-paths on a fresh load is checked in htaccess.spec.ts (CI httpd only).
 */

test('a buyer signs in with the mailed code and opens an order', async ({
  page,
}) => {
  await mockAccountApi(page);
  await page.goto('/cuenta/');
  await page.getByLabel('Correo electrónico').fill('ana@example.test');
  await page
    .getByLabel('Contraseña', { exact: true })
    .fill('correct horse battery');
  await page.getByRole('button', { name: 'Continuar' }).click();
  await expect(
    page.getByRole('heading', { name: 'Revisa tu correo' })
  ).toBeVisible();
  await page.getByLabel('Código').fill('000000');
  await page.getByRole('button', { name: 'Confirmar' }).click();
  // Next.js keeps its own route announcer (also an alert) outside main.
  await expect(page.locator('main').getByRole('alert')).toContainText(
    'no es correcto'
  );
  await page.getByLabel('Código').fill(E2E_CODE);
  await page.getByRole('button', { name: 'Confirmar' }).click();
  await expect(page.getByText('Hola, Ana E2E')).toBeVisible();
  // A buyer is offered no console: not in the menu, and no «Administración» either (FC 052 T1.1).
  await openAccountMenu(page);
  await expect(
    page.getByRole('banner').getByRole('link', { name: 'Administración' })
  ).toHaveCount(0);
  await expect(
    page.getByRole('banner').getByRole('link', { name: 'Panel: pedidos' })
  ).toHaveCount(0);
  // Fold the menu again: it is a <details>, and an open one would cover the table.
  await page.getByRole('banner').locator('summary').click();
  await page
    .getByRole('link', { name: `Ver detalle del pedido ${E2E_ORDER}` })
    .click();
  await expect(page).toHaveURL(new RegExp(`/cuenta/${E2E_ORDER}/$`));
  await expect(
    page.getByRole('heading', { name: `Pedido ${E2E_ORDER}` })
  ).toBeVisible();
  // FC 111 A4: the product reads by its name, with its SKU under it.
  await expect(page.getByText('Arnés alpino E2E')).toBeVisible();
  await expect(page.getByText('E2E-0001')).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/cuenta\/$/);
  await expect(page.getByRole('table')).toBeVisible();
  await openAccountMenu(page);
  await page.getByRole('button', { name: 'Salir' }).click();
  await expect(page.getByRole('heading', { name: 'Entrar' })).toBeVisible();
});

test('a buyer searches their orders on the server, by a piece of the number, and clears the search (FC 105 F2)', async ({
  page,
}) => {
  await mockAccountApi(page, { signedIn: 'buyer' });
  const asked: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname.endsWith('/v1/account/orders')) asked.push(url.search);
  });
  await page.goto('/cuenta/');
  const table = page.getByRole('table', {
    name: 'Pedidos, del más reciente al más antiguo',
  });
  await expect(table).toBeVisible();
  const box = page.getByRole('searchbox', { name: 'Buscar pedidos' });
  await box.fill('e2e0');
  await expect.poll(() => asked.at(-1)).toBe('?q=e2e0&lang=es-MX');
  await expect(table.getByText(E2E_ORDER)).toBeVisible();
  await box.fill('zzz');
  await expect(
    page.getByText('No hay pedidos con esas palabras.')
  ).toBeVisible();
  await expect(box).toBeFocused();
  await page.getByRole('button', { name: 'Borrar la búsqueda' }).click();
  await expect(table.getByText(E2E_ORDER)).toBeVisible();
  await expect.poll(() => asked.at(-1)).toBe('');
});

test('a buyer remembers this device, signs in again without a code, then forgets it (Enmienda 1, E2)', async ({
  page,
}) => {
  await mockAccountApi(page);
  await page.goto('/cuenta/');
  const signIn = async () => {
    await page.getByLabel('Correo electrónico').fill('ana@example.test');
    await page
      .getByLabel('Contraseña', { exact: true })
      .fill('correct horse battery');
    await page.getByRole('button', { name: 'Continuar' }).click();
  };
  await signIn();
  await page.getByLabel('Recordar este dispositivo 30 días').check();
  await page.getByLabel('Código').fill(E2E_CODE);
  await page.getByRole('button', { name: 'Confirmar' }).click();
  await expect(page.getByText('Hola, Ana E2E')).toBeVisible();
  await openAccountMenu(page);
  await page.getByRole('button', { name: 'Salir' }).click();
  await signIn();
  await expect(page.getByText('Hola, Ana E2E')).toBeVisible();
  await openAccountMenu(page);
  await page.getByRole('button', { name: 'Olvidar este dispositivo' }).click();
  await expect(page.getByText('te pediremos el código')).toBeVisible();
  await openAccountMenu(page);
  await page.getByRole('button', { name: 'Salir' }).click();
  await signIn();
  await expect(
    page.getByRole('heading', { name: 'Revisa tu correo' })
  ).toBeVisible();
});

test('a buyer keeps their data and up to five addresses, and the header follows the default one (FC 051 T1.4, T2.6)', async ({
  page,
}) => {
  await mockAccountApi(page, { signedIn: 'buyer' });
  await page.goto('/cuenta/');
  await expect(page.getByText('Hola, Ana E2E')).toBeVisible();
  // FC 122 T1.1: with no address the header links to where the addresses are kept.
  await expect(
    page.getByRole('banner').getByRole('link', { name: /Agrega tu dirección/ })
  ).toBeVisible();
  const delivery = page
    .getByRole('banner')
    .getByRole('button', { name: /Enviar a/ });
  await openAccountMenu(page);
  await page.getByRole('link', { name: 'Mi información' }).click();
  await expect(page).toHaveURL(/\/cuenta\/datos\/$/);
  // The e-mail is shown, never a field to change.
  await expect(page.getByText('ana@example.test')).toBeVisible();
  await expect(page.getByLabel('Correo electrónico')).toHaveCount(0);

  const profile = page.getByRole('form', { name: 'Tus datos' });
  await profile.getByLabel('Teléfono').fill('4929421780');
  await profile.getByRole('button', { name: 'Guardar datos' }).click();
  await expect(
    page.getByText(/^Listo\. Guardamos los datos de .+\.$/)
  ).toBeVisible();

  const addAddress = async (label: string, street: string, postal: string) => {
    await page.getByRole('button', { name: 'Agregar domicilio' }).click();
    const form = page.getByRole('form', { name: 'Nuevo domicilio' });
    await form.getByLabel('Nombre del domicilio').fill(label);
    await form.getByLabel('Calle').fill(street);
    await form.getByLabel('Número exterior').fill('12');
    await form.getByLabel('Colonia').fill('Centro');
    await form.getByLabel('Municipio o alcaldía').fill('Municipio');
    await form.getByLabel('Código postal').fill(postal);
    await form.getByRole('button', { name: 'Guardar domicilio' }).click();
    await expect(
      page.getByText(`Listo. El domicilio ${label} quedó guardado.`)
    ).toBeVisible();
  };
  await addAddress('Casa', 'Av. Barones', '98612');
  await expect(delivery).toContainText('Zac. 98612');
  await expect(page.getByText('Predeterminado', { exact: true })).toHaveCount(
    1
  );

  await addAddress('Oficina', 'Calle Reforma', '06600');
  await expect(page.getByText('2 de 5 domicilios')).toBeVisible();
  await page
    .getByRole('button', { name: 'Hacer predeterminado: Oficina' })
    .click();
  await expect(
    page.getByText(/^Listo\. .+ es ahora tu domicilio predeterminado\.$/)
  ).toBeVisible();
  await expect(delivery).toContainText('CDMX 06600');
  // The browser keeps the state of the default address and nothing else of it.
  const stored = await page.evaluate(() => ({
    state: localStorage.getItem('yekora_shipping_state_v1'),
    all: Object.values({ ...localStorage }).join(' '),
  }));
  expect(stored.state).toBe('CMX');
  expect(stored.all).not.toMatch(/98612|06600|Barones|Reforma|4929421780/);

  await page.getByRole('button', { name: 'Eliminar: Oficina' }).click();
  await expect(page.getByText('¿Eliminar este domicilio?')).toBeVisible();
  await page.getByRole('button', { name: 'Conservar' }).click();
  await expect(page.getByText('2 de 5 domicilios')).toBeVisible();
  await page.getByRole('button', { name: 'Eliminar: Oficina' }).click();
  await page.getByRole('button', { name: 'Sí, eliminar' }).click();
  await expect(
    page.getByText('Listo. Eliminamos el domicilio Oficina.')
  ).toBeVisible();
  await expect(page.getByText('1 de 5 domicilios')).toBeVisible();
  await expect(delivery).toContainText('Zac. 98612');
});

/**
 * FC 053 · What the person sees, frame by frame. A page samples the screen on every animation frame
 * from the first one of each document and keeps a note of any frame in which a screen made for a
 * visitor is visible: the sign-in form of the area, and «Entrar» in the header.
 */
const WATCH_VISITOR_SCREENS = () => {
  const visible = (element: Element | null) => {
    if (!element) return false;
    // The content of a closed <details> has boxes but is not on screen.
    const closed = element.closest('details:not([open])');
    if (closed && !closed.querySelector('summary')?.contains(element)) {
      return false;
    }
    const style = getComputedStyle(element);
    return (
      style.display !== 'none' &&
      style.visibility !== 'hidden' &&
      element.getClientRects().length > 0
    );
  };
  const words = /^(Entrar|Sign in)$/;
  const seen: string[] = JSON.parse(sessionStorage.getItem('__seen') ?? '[]');
  let frames = Number(sessionStorage.getItem('__frames') ?? '0');
  const sample = () => {
    frames += 1;
    sessionStorage.setItem('__frames', String(frames));
    const offenders: string[] = [];
    for (const heading of document.querySelectorAll('main h2')) {
      if (words.test(heading.textContent?.trim() ?? '') && visible(heading)) {
        offenders.push('sign-in form');
      }
    }
    for (const word of document.querySelectorAll('header summary span')) {
      if (words.test(word.textContent?.trim() ?? '') && visible(word)) {
        offenders.push('header «Entrar»');
      }
    }
    if (offenders.length > 0) {
      seen.push(...offenders);
      sessionStorage.setItem('__seen', JSON.stringify(seen));
    }
    requestAnimationFrame(sample);
  };
  requestAnimationFrame(sample);
};

test('a buyer sees their saved cards, adds one at Stripe’s page and removes one after confirming (FC 054 F1, T2.4, T2.6)', async ({
  page,
}) => {
  await mockAccountApi(page, { signedIn: 'buyer', cards: [E2E_VISA] });
  await page.route('https://checkout.stripe.com/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<h1>Stripe setup</h1>' })
  );
  await page.goto('/cuenta/');
  await expect(page.getByText('Hola, Ana E2E')).toBeVisible();
  await openAccountMenu(page);
  await page.getByRole('link', { name: 'Métodos de pago' }).click();
  await expect(page).toHaveURL(/\/cuenta\/metodos-pago\/$/);
  const crumbs = page.getByRole('navigation', {
    name: 'Dónde estás en tu cuenta',
  });
  await expect(crumbs.getByText('Métodos de pago')).toHaveAttribute(
    'aria-current',
    'page'
  );
  await expect(
    page.getByRole('heading', { name: 'Visa terminada en 4242' })
  ).toBeVisible();
  await expect(page.getByText('Vence 03/2031')).toBeVisible();
  // Mercado Pago manages its own methods: only a note, no card, no button (T2.4).
  await expect(
    page.getByRole('region', { name: 'Mercado Pago' })
  ).toContainText('se administran directamente dentro de Mercado Pago');
  // Every control is a 44 × 44 px target and says which card it acts on (T2.6).
  for (const control of [
    page.getByRole('button', {
      name: 'Eliminar tarjeta: Visa terminada en 4242',
    }),
    page.getByRole('button', { name: 'Reemplazar tarjeta' }),
  ]) {
    const box = await control.boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(44);
    expect(box?.height).toBeGreaterThanOrEqual(44);
  }
  // Nothing is removed until the person confirms. Axe sees the page with its dialog open (T2.6).
  await page
    .getByRole('button', { name: 'Eliminar tarjeta: Visa terminada en 4242' })
    .click();
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(violations.map((violation) => violation.id)).toEqual([]);
  await page.getByRole('button', { name: 'Conservar' }).click();
  await expect(
    page.getByRole('heading', { name: 'Visa terminada en 4242' })
  ).toBeVisible();
  await page
    .getByRole('button', { name: 'Eliminar tarjeta: Visa terminada en 4242' })
    .click();
  await page.getByRole('button', { name: 'Sí, eliminar' }).click();
  await expect(
    page.getByText('Eliminamos la tarjeta de tu cuenta.')
  ).toBeVisible();
  await expect(
    page.getByText('Todavía no tienes tarjetas guardadas.')
  ).toBeVisible();
  // The card is typed on Stripe's own page, never here.
  await page.getByRole('button', { name: 'Agregar tarjeta' }).click();
  await expect(page).toHaveURL(E2E_CARD_SETUP_PAGE);
});

test('a new card typed at Stripe replaces the one saved: back from Stripe the account keeps only the newest (FC 057 T2.1, T2.9, T2.10)', async ({
  page,
}) => {
  await mockAccountApi(page, { signedIn: 'buyer', cards: [E2E_VISA] });
  await page.route('https://checkout.stripe.com/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<h1>Stripe setup</h1>' })
  );
  await page.goto('/cuenta/');
  await expect(page.getByText('Hola, Ana E2E')).toBeVisible();
  await openAccountMenu(page);
  await page.getByRole('link', { name: 'Métodos de pago' }).click();
  await expect(
    page.getByRole('heading', { name: 'Visa terminada en 4242' })
  ).toBeVisible();
  // Stripe's own page takes the new card; there is no list and no «default» selector.
  await page.getByRole('button', { name: 'Reemplazar tarjeta' }).click();
  await expect(page).toHaveURL(E2E_CARD_SETUP_PAGE);

  // Stripe sends the person back to the page of the cards with the mark of a card just added.
  await page.goto('/cuenta/');
  await openAccountPath(page, '/cuenta/metodos-pago/?setup=done');
  await expect(
    page.getByText('Tu tarjeta nueva reemplazó a la anterior.')
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Mastercard terminada en 5100' })
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Visa terminada en 4242' })
  ).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 3 })).toHaveCount(1);
  // The mark leaves the address at once, so a reload would not settle twice.
  await expect(page).toHaveURL(/\/cuenta\/metodos-pago\/$/);
  // The result is announced through a live region (T2.10).
  await expect(
    page
      .getByText('Tu tarjeta nueva reemplazó a la anterior.')
      .locator('xpath=ancestor-or-self::output')
  ).toHaveAttribute('aria-live', 'polite');
});

test('the saved cards are there in English too, at their own address (FC 054 F1)', async ({
  page,
}) => {
  await mockAccountApi(page, { signedIn: 'buyer', cards: [E2E_VISA] });
  await page.goto('/en/account/');
  await expect(page.getByText('Hello, Ana E2E')).toBeVisible();
  await openAccountMenu(page);
  await page.getByRole('link', { name: 'Payment methods' }).click();
  await expect(page).toHaveURL(/\/en\/account\/metodos-pago\/$/);
  await expect(
    page.getByRole('heading', { name: 'Visa ending in 4242' })
  ).toBeVisible();
  await expect(page.getByText('Expires 03/2031')).toBeVisible();
  // One card per account: with one saved, the button replaces it (FC 057).
  await expect(
    page.getByRole('button', { name: 'Replace card' })
  ).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'Stripe Link and digital wallets' })
  ).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'Mercado Pago' })
  ).toBeVisible();
});

test('the header takes a visitor from «Crear cuenta» and «Olvidé mi contraseña» to «Entrar», and from «Olvidé» to «Crear cuenta» (FC 056 T2.1, T2.2)', async ({
  page,
}) => {
  await mockAccountApi(page);
  await page.goto('/cuenta/');
  const header = page.getByRole('banner');
  const main = page.getByRole('main');

  await page
    .getByRole('button', { name: '¿No tienes cuenta? Crea una' })
    .click();
  await expect(
    main.getByRole('heading', { name: 'Crear cuenta' })
  ).toBeVisible();
  await openAccountMenu(page);
  await header.getByRole('link', { name: 'Entrar' }).click();
  await expect(main.getByRole('heading', { name: 'Entrar' })).toBeVisible();

  await page.getByRole('button', { name: '¿Olvidaste tu contraseña?' }).click();
  await expect(
    main.getByRole('heading', { name: 'Restablecer tu contraseña' })
  ).toBeVisible();
  await openAccountMenu(page);
  await header.getByRole('link', { name: 'Entrar' }).click();
  await expect(main.getByRole('heading', { name: 'Entrar' })).toBeVisible();

  await page.getByRole('button', { name: '¿Olvidaste tu contraseña?' }).click();
  await openAccountMenu(page);
  await header.getByRole('link', { name: 'Crear cuenta' }).click();
  await expect(
    main.getByRole('heading', { name: 'Crear cuenta' })
  ).toBeVisible();
  await expect(page).toHaveURL(/\/cuenta\/$/);
});

test('the header never takes away the backup codes of the authenticator before they are saved (FC 056 T2.3)', async ({
  page,
}) => {
  await mockAccountApi(page, { persona: 'staff', enrollment: true });
  await page.goto('/cuenta/');
  const main = page.getByRole('main');
  await page.getByLabel('Correo electrónico').fill('luis@example.test');
  await page
    .getByLabel('Contraseña', { exact: true })
    .fill('correct horse battery');
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.getByLabel('Código').fill(E2E_CODE);
  await page.getByRole('button', { name: 'Confirmar' }).click();
  await expect(
    main.getByRole('heading', { name: 'Activa la verificación en dos pasos' })
  ).toBeVisible();
  await page.getByLabel('Código que muestra tu app').fill(E2E_CODE);
  await page.getByRole('button', { name: 'Activar', exact: true }).click();
  const codes = main.getByRole('list', {
    name: 'Códigos de respaldo',
  });
  await expect(codes).toContainText(E2E_BACKUP_CODES[0]);
  for (const link of ['Entrar', 'Crear cuenta']) {
    await openAccountMenu(page);
    await page.getByRole('banner').getByRole('link', { name: link }).click();
    await expect(codes).toContainText(E2E_BACKUP_CODES[7]);
    await expect(
      main.getByRole('heading', { name: 'Guarda tus códigos de respaldo' })
    ).toBeVisible();
  }
});

test('with a session, switching language never shows the sign-in form nor the visitor header, in any frame (FC 053 T1.1, T2.1)', async ({
  page,
}) => {
  // A slow API, as Hostinger's sleeping one: the worst case for the flash.
  await mockAccountApi(page, { signedIn: 'buyer', latencyMs: 900 });
  await page.addInitScript(() => {
    localStorage.setItem('yekora_session_first_name_v1', 'Ana');
  });
  await page.addInitScript(WATCH_VISITOR_SCREENS);
  await page.goto('/cuenta/');
  await expect(page.getByText('Hola, Ana E2E')).toBeVisible();
  for (const [from, to, greeting] of [
    ['EN, English', /\/en\/account\/$/, 'Hello, Ana E2E'],
    ['ES, Español', /\/cuenta\/$/, 'Hola, Ana E2E'],
  ] as const) {
    await page.evaluate(() => {
      sessionStorage.setItem('__seen', '[]');
      sessionStorage.setItem('__frames', '0');
    });
    await (await openLanguage(page)).getByRole('link', { name: from }).click();
    await expect(page).toHaveURL(to);
    // Two chained 900 ms session reads plus a cold page under three parallel
    // browsers can pass 5 s; the promise under test is the frames, not the clock.
    await expect(page.getByText(greeting)).toBeVisible({ timeout: 15_000 });
    const watched = await page.evaluate(() => ({
      seen: JSON.parse(sessionStorage.getItem('__seen') ?? '[]') as string[],
      frames: Number(sessionStorage.getItem('__frames')),
    }));
    // The whole wait was watched, and no frame of it showed a visitor's screen.
    expect(watched.frames).toBeGreaterThan(20);
    expect(watched.seen).toEqual([]);
  }
});

test('a visitor still sees the sign-in form and «Entrar» at once, and a stale hint gives way to the form once the API says there is no session (FC 053 T2.1, T2.4)', async ({
  page,
}) => {
  await mockAccountApi(page);
  await page.goto('/cuenta/');
  await expect(page.getByRole('heading', { name: 'Entrar' })).toBeVisible();
  await expect(page.locator('html')).not.toHaveAttribute('data-session', '');
  // A hint with no session behind it: grey skeleton first, then the form, and the mark is gone.
  await page.unrouteAll({ behavior: 'wait' });
  await mockAccountApi(page, { latencyMs: 600 });
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('stale-done')) {
      localStorage.setItem('yekora_session_first_name_v1', 'Ana');
      sessionStorage.setItem('stale-done', '1');
    }
  });
  await page.goto('/cuenta/');
  await expect(page.locator('html')).toHaveAttribute('data-session', '');
  await expect(page.getByRole('heading', { name: 'Entrar' })).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Entrar' })).toBeVisible();
  await expect(page.locator('html')).not.toHaveAttribute('data-session', '');
  expect(
    await page.evaluate(() =>
      localStorage.getItem('yekora_session_first_name_v1')
    )
  ).toBeNull();
});

/** The layout shift of the page so far; 0 where the engine does not measure it (WebKit). */
const layoutShift = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        if (!PerformanceObserver.supportedEntryTypes.includes('layout-shift')) {
          resolve(0);
          return;
        }
        let total = 0;
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            total += (entry as PerformanceEntry & { value: number }).value;
          }
        }).observe({ type: 'layout-shift', buffered: true });
        setTimeout(() => resolve(total), 500);
      })
  );

for (const width of [360, 768, 1024, 1279, 1280, 1366]) {
  const inStrip = width >= 1280;
  const inBar = width >= 1024;
  test(`at ${width} px the one language in view is in the ${inStrip ? 'strip' : 'account menu'}, and the orders and returns in the ${inBar ? 'bar' : 'menu'} (FC 134 T1.2, T1.3, T1.5)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/nosotros/');
    const banner = page.getByRole('banner');
    const switches = page.getByRole('navigation', { name: 'Idioma' });
    const orders = page.getByRole('link', { name: 'Devoluciones y pedidos' });
    // Closed, the menu hides its own; only the strip and the bar show one.
    await expect(switches).toHaveCount(inStrip ? 1 : 0);
    await expect(orders).toHaveCount(inBar ? 1 : 0);
    await openAccountMenu(page);
    // Hidden with `display: none`, the other one has no role, no focus and no place.
    await expect(switches).toHaveCount(1);
    await expect(orders).toHaveCount(1);
    await expect(banner.locator(switches)).toHaveCount(inStrip ? 0 : 1);
    await expect(banner.locator('details').locator(orders)).toHaveCount(
      inBar ? 0 : 1
    );
    await expect(switches.getByRole('link')).toHaveCount(2);
    // Never inside the nav of the disciplines, which keeps its 44 px.
    const disciplines = page
      .getByRole('navigation', { name: 'Disciplinas' })
      .first();
    await expect(disciplines.getByRole('navigation')).toHaveCount(0);
    expect(Math.round((await disciplines.boundingBox())?.height ?? 0)).toBe(44);
    expect(await layoutShift(page)).toBeLessThanOrEqual(PERF_MAX_CLS);
  });
}

/** Where the strip and the bar stand: the ends of the language and of the magnifier, and the start of the account. */
const edges = (page: Page) =>
  page.evaluate(() => {
    const box = (selector: string) =>
      [...document.querySelectorAll(selector)]
        .map((node) => node.getBoundingClientRect())
        .find(({ width }) => width > 0) as DOMRect;
    return {
      language: box('nav[aria-label="Idioma"], nav[aria-label="Language"]')
        .right,
      magnifier: box('header form[role="search"] button[type="submit"]').right,
      account: box('header details > summary').left,
      overflow:
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    };
  });

for (const width of [1280, 1366, 1920]) {
  for (const path of ['/nosotros/', '/en/about/']) {
    test(`at ${width} px the language of ${path} ends under the magnifier and clear of the account, with or without a session (FC 134 T1.4)`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(path);
      const visitor = await edges(page);
      // A session with a name that does not fit: nothing of the bar may move for it. The API is
      // slow, so the name kept by the browser stays while the bar is measured.
      await mockAccountApi(page, { signedIn: 'buyer', latencyMs: 4000 });
      await page.evaluate(() =>
        localStorage.setItem(
          'yekora_session_first_name_v1',
          'Maximilianoalejandro'
        )
      );
      await page.goto(path);
      await expect(page.getByRole('banner').locator('summary')).toContainText(
        'Maximilianoalejandro'
      );
      const session = await edges(page);
      for (const seen of [visitor, session]) {
        expect(Math.abs(seen.language - seen.magnifier)).toBeLessThanOrEqual(2);
        expect(seen.account - seen.language).toBeGreaterThanOrEqual(16);
        expect(seen.overflow).toBeLessThanOrEqual(0);
      }
      expect(session.magnifier).toBe(visitor.magnifier);
      expect(await layoutShift(page)).toBeLessThanOrEqual(PERF_MAX_CLS);
    });
  }
}

test('a visitor follows «Devoluciones y pedidos», signs in and reads both lists in one panel (FC 134)', async ({
  page,
}) => {
  await mockAccountApi(page, { seedReturns: true });
  await page.goto('/nosotros/');
  const orders = page
    .getByRole('banner')
    .getByRole('link', { name: 'Devoluciones y pedidos' });
  if ((await orders.count()) === 0) await openAccountMenu(page);
  await orders.click();
  await expect(page).toHaveURL(/\/cuenta\/$/);
  await page.getByLabel('Correo electrónico').fill('ana@example.test');
  await page
    .getByLabel('Contraseña', { exact: true })
    .fill('correct horse battery');
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.getByLabel('Código').fill(E2E_CODE);
  await page.getByRole('button', { name: 'Confirmar' }).click();
  const main = page.getByRole('main');
  await expect(
    main.getByRole('heading', { name: 'Pedidos y devoluciones' })
  ).toBeVisible();
  await expect(main.getByRole('tab', { name: 'Pedidos' })).toHaveAttribute(
    'aria-selected',
    'true'
  );
  await main.getByRole('tab', { name: 'Devoluciones' }).click();
  const rows = main.getByRole('row').filter({ hasText: E2E_ORDER });
  await expect(rows.first()).toContainText('En revisión');
  await expect(rows.first()).toContainText('Por definir');
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(violations.map((violation) => violation.id)).toEqual([]);
  await rows.first().getByRole('link').click();
  await expect(page).toHaveURL(new RegExp(`/cuenta/${E2E_ORDER}/$`));
});

test('the language switch is not in the footer, and each code is a target of 44 × 44 px (FC 052 T2.3, FC 133)', async ({
  page,
}) => {
  await page.goto('/nosotros/');
  // Not in the footer, for anyone.
  await expect(
    page.getByRole('contentinfo').getByRole('navigation', { name: 'Idioma' })
  ).toHaveCount(0);
  const switcher = await openLanguage(page);
  // Each code, as drawn, is at least 44 × 44 px: what can be pressed is what is seen.
  for (const name of ['ES, Español', 'EN, English']) {
    const box = await switcher.getByRole('link', { name }).boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(44);
    expect(box?.width).toBeGreaterThanOrEqual(44);
  }
  await switcher.getByRole('link', { name: 'EN, English' }).click();
  await expect(page).toHaveURL(/\/en\/about\/$/);
});

test('the search box takes 85 % of its cell on a tablet bar, all of it from xl up and the whole row on a phone (FC 052 T2.5, FC 134 T1.4)', async ({
  page,
}) => {
  const share = async () =>
    page.evaluate(() => {
      const form = document.querySelector('header form[role="search"]');
      const cell = form?.closest('div.md\\:mx-auto')?.parentElement;
      const inner = form?.getBoundingClientRect().width ?? 0;
      return inner / (cell?.getBoundingClientRect().width ?? 1);
    });
  await page.setViewportSize({ width: 1200, height: 900 });
  await page.goto('/');
  expect(await share()).toBeGreaterThan(0.83);
  expect(await share()).toBeLessThan(0.87);
  await page.setViewportSize({ width: 1440, height: 900 });
  expect(await share()).toBeGreaterThan(0.98);
  await page.setViewportSize({ width: 390, height: 800 });
  expect(await share()).toBeGreaterThan(0.98);
});

test('staff see the panel’s orders, in English too', async ({ page }) => {
  await mockAccountApi(page, { signedIn: 'staff' });
  await page.goto('/en/account/');
  await expect(page.getByText('Hello, Luis E2E')).toBeVisible();
  await openAccountMenu(page);
  await page.getByRole('link', { name: 'Administration' }).click();
  await expect(page).toHaveURL(/\/en\/account\/administracion\/$/);
  await page.getByRole('link', { name: /^Orders/ }).click();
  await expect(page).toHaveURL(/\/en\/account\/panel\/$/);
  await expect(page.getByLabel('Status')).toBeVisible();
  await page
    .getByRole('link', { name: `See the details of order ${E2E_ORDER}` })
    .click();
  await expect(page).toHaveURL(new RegExp(`/en/account/panel/${E2E_ORDER}/$`));
  await expect(page.getByText('Payment events')).toBeVisible();
});

test('the header menu leads a visitor to sign in or to create an account (FC 047)', async ({
  page,
}) => {
  await mockAccountApi(page);
  await page.goto('/');
  const header = page.getByRole('banner');
  await header.locator('summary').click();
  await header.getByRole('link', { name: 'Entrar' }).click();
  await expect(page).toHaveURL(/\/cuenta\/$/);
  await expect(page.getByRole('heading', { name: 'Entrar' })).toBeVisible();
  await page.goto('/');
  await header.locator('summary').click();
  await header.getByRole('link', { name: 'Crear cuenta' }).click();
  await expect(
    page.getByRole('heading', { name: 'Crear cuenta' })
  ).toBeVisible();
  // The request leaves the address bar at once.
  await expect(page).toHaveURL(/\/cuenta\/$/);
});

/**
 * FC 046 F0 · The header knows who is signed in (T1.1, T2.2): its first name, kept as a local hint,
 * shown from xl up with a menu, only the icon below, and never asked of the API without a hint.
 */
const HINT = 'yekora_session_first_name_v1';

test('signing in makes the header greet by first name, and signing out from its menu ends the session (FC 046)', async ({
  page,
}) => {
  await mockAccountApi(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/cuenta/');
  await page.getByLabel('Correo electrónico').fill('ana@example.test');
  await page
    .getByLabel('Contraseña', { exact: true })
    .fill('correct horse battery');
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.getByLabel('Código').fill(E2E_CODE);
  await page.getByRole('button', { name: 'Confirmar' }).click();
  await expect(page.getByText('Hola, Ana E2E')).toBeVisible();
  const header = page.getByRole('banner');
  // Only the first name: not the surname, not the e-mail.
  await expect(header.getByText('Hola, Ana', { exact: true })).toBeVisible();
  expect(await page.evaluate((key) => localStorage.getItem(key), HINT)).toBe(
    'Ana'
  );
  await header.locator('summary').click();
  await header.getByRole('button', { name: 'Salir' }).click();
  // The area of the account reacts to the same change: no session is left to show.
  await expect(page.getByRole('heading', { name: 'Entrar' })).toBeVisible();
  await expect(header.locator('summary')).toContainText('Entrar');
  expect(
    await page.evaluate((key) => localStorage.getItem(key), HINT)
  ).toBeNull();
});

test('below xl the header shows only the icon, named by its label (FC 046 T2.2)', async ({
  page,
}) => {
  await mockAccountApi(page, { signedIn: 'buyer' });
  await page.addInitScript((key) => localStorage.setItem(key, 'Ana'), HINT);
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('/');
  const header = page.getByRole('banner');
  // Only the icon shows, and the words that name it are still read.
  const trigger = header.locator('summary');
  await expect(trigger).toHaveAccessibleName(/Hola, Ana\s*Mi cuenta/);
  expect((await trigger.boundingBox())?.width).toBeLessThan(60);
});

test('a visitor without the hint never asks the API who is signed in (FC 046 T2.2)', async ({
  page,
}) => {
  await mockAccountApi(page);
  const asked: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/v1/account/me')) asked.push(request.url());
  });
  for (const path of ['/', '/catalogo/', '/en/']) {
    await page.goto(path);
    await expect(page.getByRole('banner').locator('summary')).toContainText(
      /Entrar|Sign in/
    );
  }
  expect(asked).toEqual([]);
});

/**
 * FC 047 T2.5 · The area has no navigation of its own: the sections, sign-out and the language are
 * in the account menu of the header, and the area only says where you are.
 */
test('the area shows only a breadcrumb: the sections are in the header menu (FC 047 T2.5)', async ({
  page,
}) => {
  await mockAccountApi(page, { signedIn: 'staff' });
  await page.goto('/cuenta/');
  const crumbs = page.getByRole('navigation', {
    name: 'Dónde estás en tu cuenta',
  });
  await expect(crumbs).toContainText('Mi cuenta');
  await expect(crumbs.getByText('Pedidos y devoluciones')).toHaveAttribute(
    'aria-current',
    'page'
  );
  await expect(page.getByRole('complementary')).toHaveCount(0);
  await expect(
    page.getByRole('main').getByRole('button', { name: 'Salir' })
  ).toHaveCount(0);
  await openAccountMenu(page);
  const header = page.getByRole('banner');
  await expect(header.getByText('Luis E2E', { exact: true })).toBeVisible();
  await expect(header.getByText('luis@example.test')).toHaveCount(0);
  // The consoles are cards of «Administración», one click from the menu (FC 052 T1.1).
  await header.getByRole('link', { name: 'Administración' }).click();
  await expect(page).toHaveURL(/\/cuenta\/administracion\/$/);
  await page
    .getByRole('main')
    .getByRole('link', { name: /^Pedidos/ })
    .click();
  await expect(page).toHaveURL(/\/cuenta\/panel\/$/);
  // Mi cuenta › Administración › Pedidos, with «Administración» leading back to the cards.
  await expect(crumbs.getByText('Pedidos')).toHaveAttribute(
    'aria-current',
    'page'
  );
  await crumbs.getByRole('link', { name: 'Administración' }).click();
  await expect(page).toHaveURL(/\/cuenta\/administracion\/$/);
  // The same area, no reload: the menu follows the page it is on.
  await openAccountMenu(page);
  await expect(
    header.getByRole('link', { name: 'Administración' })
  ).toHaveAttribute('aria-current', 'page');
});

test('pointing at the other language warms its page up, and the header opens the API connection early (FC 053 T1.2)', async ({
  page,
}) => {
  await mockAccountApi(page, { signedIn: 'buyer' });
  await page.addInitScript(() => {
    localStorage.setItem('yekora_session_first_name_v1', 'Ana');
  });
  await page.goto('/cuenta/');
  await expect(page.getByText('Hola, Ana E2E')).toBeVisible();
  await expect(
    page.locator('head link[rel="preconnect"][href="https://apiv1.yekora.mx"]')
  ).toHaveCount(1);
  await expect(page.locator('head link[rel="prefetch"]')).toHaveCount(0);
  await (
    await openLanguage(page)
  )
    .getByRole('link', { name: 'EN, English' })
    .hover();
  await expect(
    page.locator('head link[rel="prefetch"][href="/en/account/"]')
  ).toHaveCount(1);
});

test('a new document of the tab greets by name before the API answers, and the cache holds no contact data (FC 053 F2, T2.2, T2.3)', async ({
  page,
}) => {
  await mockAccountApi(page, { signedIn: 'buyer', latencyMs: 1500 });
  await page.addInitScript(() => {
    localStorage.setItem('yekora_session_first_name_v1', 'Ana');
  });
  await page.goto('/cuenta/');
  await expect(page.getByText('Hola, Ana E2E')).toBeVisible();
  const cache = await page.evaluate(() =>
    sessionStorage.getItem('yekora_session_cache_v1')
  );
  expect(cache).toContain('"firstName":"Ana"');
  expect(cache).not.toContain('E2E');
  expect(cache).not.toMatch(/ana@example|email|phone|postal|state|address/i);
  // Another document of the same tab: the name is there while the API is still being waited for.
  const slow = page.waitForResponse(/\/v1\/account\/me/);
  await page.goto('/en/account/');
  await expect(page.locator('[data-session-skeleton]')).toContainText(
    'Hello, Ana',
    { timeout: 900 }
  );
  await slow;
  await expect(page.getByText('Hello, Ana E2E')).toBeVisible();
  await expect(page.locator('[data-session-skeleton]')).toHaveCount(0);
});
