import { expect, type Page } from '@playwright/test';
import { test } from './support/test';
import { E2E_HOME, mockAccountApi } from './support/accountApi';

/**
 * FC 078 and FC 122 · Where the store delivers, in the header. A visitor sees no place at all and
 * the browser is never asked for its position; a signed-in account sees its default address, can
 * choose another of its saved ones in a dialog that only opens when asked for, and its box is held
 * from the first paint, so nothing jumps.
 */

/** The hint a signed-in browser keeps, so the document is marked before the first paint. */
const HINT_KEY = 'yekora_session_first_name_v1';

/** The indicator of the header: a button that opens «Where do we deliver?». */
const indicator = (page: Page) =>
  page.getByRole('banner').getByRole('button', { name: /Enviar a|Deliver to/ });

/** The strip of the indicator, rendered only for an account. */
const strip = (page: Page) => page.locator('header [data-session-only]');

test('a visitor sees no delivery place, and neither the browser nor a geocoder is ever asked (FC 122 T1.1, T2.1)', async ({
  page,
  baseURL,
}) => {
  await page.addInitScript(() => {
    const calls = { count: 0 };
    Object.assign(globalThis, { __geolocationCalls: calls });
    const count = () => {
      calls.count += 1;
    };
    globalThis.navigator.geolocation.getCurrentPosition = count;
    globalThis.navigator.geolocation.watchPosition = () => {
      count();
      return 0;
    };
  });
  const site = new URL(baseURL ?? 'http://localhost').host;
  const elsewhere: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).host !== site) elsewhere.push(request.url());
  });
  await page.goto('/nosotros/');
  const notice = page.getByRole('region', { name: 'Aviso de cookies' });
  // FC 122: one button only, since there is no location to allow.
  await expect(notice.getByRole('button')).toHaveCount(1);
  await notice.getByRole('button', { name: 'Entendido' }).click();
  await expect(notice).toBeHidden();
  await expect(strip(page)).toHaveCount(0);
  await expect(
    page.getByRole('banner').getByText(/Enviar a|Ingresa tu C\.P\./)
  ).toHaveCount(0);
  const asked = await page.evaluate(
    () =>
      (globalThis as unknown as { __geolocationCalls: { count: number } })
        .__geolocationCalls.count
  );
  expect(asked).toBe(0);
  // Only the site and its API (the store status, FC 099) are ever reached: no geocoder at all.
  expect(
    elsewhere.filter((url) => new URL(url).host !== 'apiv1.yekora.mx')
  ).toEqual([]);
});

test('a browser keeping what the retired location feature left has it erased (FC 122 T2.6)', async ({
  page,
  context,
  baseURL,
}) => {
  await context.addCookies([
    { name: 'yekora_location_consent', value: '1', url: `${baseURL}/` },
  ]);
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('seeded')) {
      sessionStorage.setItem('yekora_delivery_place_v1', '98612');
      sessionStorage.setItem('seeded', '1');
    }
  });
  await page.goto('/nosotros/');
  await expect(
    page.getByRole('region', { name: 'Aviso de cookies' }).getByRole('button')
  ).toBeEnabled();
  await expect
    .poll(async () => (await context.cookies()).map((cookie) => cookie.name))
    .not.toContain('yekora_location_consent');
  expect(
    await page.evaluate(() =>
      sessionStorage.getItem('yekora_delivery_place_v1')
    )
  ).toBeNull();
});

test('an account chooses another of its addresses from the header (FC 078 T2.6)', async ({
  page,
}) => {
  await mockAccountApi(page, { signedIn: 'buyer' });
  // The static server has no fallback for the paths of the area: they are opened in the page.
  await page.goto('/cuenta/');
  await expect(page.getByRole('main').getByText(/^Hola, /)).toBeVisible();
  // An account with no address is sent to keep one (FC 122 T1.1 ⊤⊥).
  await expect(
    page.getByRole('banner').getByRole('link', { name: /Agrega tu dirección/ })
  ).toBeVisible();
  await page.evaluate(() =>
    globalThis.history.pushState(null, '', '/cuenta/datos/')
  );
  await page.evaluate(() =>
    globalThis.dispatchEvent(new PopStateEvent('popstate'))
  );
  // An address takes the name and phone of the account: they are saved first.
  const profile = page.getByRole('form', { name: 'Tus datos' });
  await profile.getByLabel('Teléfono').fill('4929421780');
  await profile.getByRole('button', { name: 'Guardar datos' }).click();
  await expect(
    page.getByText(/^Listo\. Guardamos los datos de .+\.$/)
  ).toBeVisible();
  const add = async (label: string, postal: string) => {
    await page.getByRole('button', { name: 'Agregar domicilio' }).click();
    const form = page.getByRole('form', { name: 'Nuevo domicilio' });
    await form.getByLabel('Nombre del domicilio').fill(label);
    await form.getByLabel('Calle').fill('Av. Barones');
    await form.getByLabel('Número exterior').fill('12');
    await form.getByLabel('Colonia').fill('Centro');
    await form.getByLabel('Municipio o alcaldía').fill('Municipio');
    await form.getByLabel('Código postal').fill(postal);
    await form.getByRole('button', { name: 'Guardar domicilio' }).click();
    await expect(
      page.getByText(`Listo. El domicilio ${label} quedó guardado.`)
    ).toBeVisible();
  };
  await add('Casa', '98612');
  await add('Oficina', '06600');
  await expect(indicator(page)).toContainText('Zac. 98612');
  // The dialog never opens by itself, and no postal code is typed in it.
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await indicator(page).click();
  const dialog = page.getByRole('dialog', { name: '¿A dónde enviamos?' });
  await expect(dialog.getByRole('textbox')).toHaveCount(0);
  await dialog.getByRole('button', { name: /Oficina/ }).click();
  await expect(dialog).toBeHidden();
  await expect(indicator(page)).toContainText('CDMX 06600');
});

for (const width of [320, 360, 768, 1280, 1920]) {
  test(`at ${width} px a visitor's header has no empty strip and an account's box holds while it is confirmed (FC 078 T2.8, FC 122 T1.1)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 720 });
    // A visitor: the strip is out of the layout from the first paint, not only after hydration.
    await page.goto('/nosotros/');
    await expect(strip(page)).toHaveCount(0);
    const fits = () =>
      page
        .locator('header')
        .evaluate((header) => header.scrollWidth - header.clientWidth);
    expect(await fits()).toBeLessThanOrEqual(0);

    // An account whose confirmation is held until the box is measured: the held box, then its
    // place, in one size. The answer waits on the test, not on a timer, so no runner can race it.
    await mockAccountApi(page, { signedIn: 'buyer', addresses: [E2E_HOME] });
    let release: () => void = () => undefined;
    const measured = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route('**/v1/account/me', async (route) => {
      await measured;
      await route.fallback();
    });
    await page.addInitScript(
      (key) => localStorage.setItem(key, 'Ana'),
      HINT_KEY
    );
    await page.goto('/nosotros/');
    await expect(indicator(page)).toBeDisabled();
    const before = await indicator(page).boundingBox();
    release();
    await expect(indicator(page)).toContainText('Zac. 98612');
    const after = await indicator(page).boundingBox();
    expect(after?.height).toBe(before?.height);
    expect(after?.width).toBe(before?.width);
    expect(after?.y).toBe(before?.y);
    expect(after?.height).toBeGreaterThanOrEqual(44);
    expect(await fits()).toBeLessThanOrEqual(0);
    // A wider fallback font (Linux) must shrink the search, never widen the bar.
    await page.addStyleTag({
      content: 'header input { font-size: 30px !important; }',
    });
    const stressed = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    );
    expect(stressed).toBeLessThanOrEqual(0);
  });
}

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('the prerendered strip is hidden for a visitor by the stylesheet alone (FC 122 T1.1)', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto('/nosotros/');
    await expect(strip(page)).toHaveCount(1);
    await expect(strip(page)).toBeHidden();
  });
});
