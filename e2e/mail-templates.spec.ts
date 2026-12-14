import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { test } from './support/test';
import { mockAccountApi, mockMailTemplatesApi } from './support/accountApi';

/**
 * FC 102 F2 (T2.4, T2.5) · «Enviarme una prueba» of the mail panel in a real browser. The API is
 * emulated here, so no test reaches production or sends mail. Any kind, rewritable or locked, is
 * sent as a test to the person's own e-mail: the request names no address, carries its own
 * `Idempotency-Key`, and the button waits while it goes. The sixth test of the hour is refused
 * and the console says why. The English panel speaks English, and axe finds nothing.
 */

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

/** Opens the mail panel as the owner, the way the area routes without reloading. */
async function openPanel(page: Page, home: string, address: string) {
  await mockAccountApi(page, { signedIn: 'owner' });
  const tests = await mockMailTemplatesApi(page);
  await page.goto(home);
  await expect(
    page.getByRole('main').getByText(/^(Hola|Hello), /)
  ).toBeVisible();
  await page.evaluate((target) => {
    globalThis.history.pushState(null, '', target);
    globalThis.dispatchEvent(new PopStateEvent('popstate'));
  }, address);
  return tests;
}

test('the owner sends a test of a rewritable and of a locked mail, five an hour, with no axe violation (FC 102 T1.3)', async ({
  page,
}) => {
  const tests = await openPanel(page, '/cuenta/', '/cuenta/correos/');
  const main = page.getByRole('main');
  await expect(
    main.getByRole('heading', { name: 'Correos de la tienda', level: 2 })
  ).toBeVisible();
  const send = main.getByRole('button', { name: 'Enviarme una prueba' });
  await expect(send).toHaveAccessibleDescription(
    'Llega solo a tu correo, con «[PRUEBA]» en el asunto, el texto guardado y datos de ejemplo. Hasta 5 pruebas por hora.'
  );

  await send.click();
  await expect(
    main.getByText(
      'La prueba de «Pedido confirmado» en Español va en camino a tu correo; puede tardar unos minutos.'
    )
  ).toBeVisible();

  await main
    .getByRole('navigation', { name: 'Correos' })
    .getByRole('button', { name: /Recuperar la contraseña/ })
    .click();
  await expect(
    main.getByRole('heading', { name: 'Recuperar la contraseña', level: 3 })
  ).toBeVisible();
  for (let sent = 2; sent <= 5; sent += 1) {
    await send.click();
    await expect(
      main.getByText(
        /^La prueba de «Recuperar la contraseña» en Español va en camino/
      )
    ).toBeVisible();
    await expect.poll(() => tests.length).toBe(sent);
  }
  await page.evaluate(() => document.fonts.ready);
  const { violations } = await new AxeBuilder({ page })
    .withTags(WCAG_TAGS)
    .analyze();
  expect(violations.map((v) => v.id)).toEqual([]);

  await send.click();
  await expect(
    main.getByText(
      'Ya enviaste 5 pruebas en la última hora. Espera un poco e intenta de nuevo.'
    )
  ).toBeVisible();
  await expect(send).toBeEnabled();

  expect(tests.map((one) => one.path)).toEqual([
    '/v1/admin/mail/templates/ORDER_CONFIRMED/es-MX/test-send',
    ...Array.from(
      { length: 5 },
      () => '/v1/admin/mail/templates/PASSWORD_RESET/es-MX/test-send'
    ),
  ]);
  // Each press is its own test, and none names where it goes: the API picks the asker's address.
  expect(new Set(tests.map((one) => one.key)).size).toBe(6);
  for (const one of tests) {
    expect(one.key).toBeTruthy();
    expect(one.body).toBe('{}');
  }
});

test('the English panel sends the English mail and says so in English', async ({
  page,
}) => {
  const tests = await openPanel(page, '/en/account/', '/en/account/correos/');
  const main = page.getByRole('main');
  await expect(
    main.getByRole('heading', { name: 'Store e-mails', level: 2 })
  ).toBeVisible();
  await main.getByRole('button', { name: 'Send me a test' }).click();
  await expect(
    main.getByText(
      'The test of “Order confirmed” in English is on its way to your e-mail; it may take a few minutes.'
    )
  ).toBeVisible();
  expect(tests.map((one) => one.path)).toEqual([
    '/v1/admin/mail/templates/ORDER_CONFIRMED/en/test-send',
  ]);
});
