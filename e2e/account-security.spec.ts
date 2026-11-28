import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import {
  E2E_BACKUP_CODES,
  E2E_CODE,
  E2E_TYPED,
  E2E_SESSIONS,
  e2eSecurity,
  mockAccountApi,
} from './support/accountApi';

/**
 * FC 079 F4 · «Seguridad» of the account in a real browser, against the emulated account API
 * (e2e/support/accountApi.ts): the change of password, closing the session of another phone, the
 * second factor with its codes, the keyboard in its dialogs and WCAG 2.1 AA.
 */

const NEXT = 'Cumbre-Alta9$Norte';

/** Opens «Seguridad» from «Mi información», as a person does. */
async function openSecurity(page: Page) {
  await page.goto('/cuenta/');
  await expect(page.getByRole('main').getByText(/^Hola, /)).toBeVisible();
  await page.evaluate(() => {
    globalThis.history.pushState(null, '', '/cuenta/datos/');
    globalThis.dispatchEvent(new PopStateEvent('popstate'));
  });
  await page.getByRole('main').getByRole('link', { name: 'Seguridad' }).click();
  await expect(page).toHaveURL(/\/cuenta\/seguridad\/$/);
  await expect(page.getByText('Sesión actual')).toBeVisible();
}

const card = (page: Page, name: string) =>
  page.getByRole('region', { name, exact: true });

test('changes the password, and the other phone is signed out (FC 079 T2.1)', async ({
  page,
  context,
}) => {
  const security = e2eSecurity();
  await mockAccountApi(page, { signedIn: 'buyer', security });
  const phone = await context.newPage();
  await mockAccountApi(phone, {
    signedIn: 'buyer',
    security,
    session: E2E_SESSIONS[1],
  });
  await phone.goto('/cuenta/');
  await expect(phone.getByRole('main').getByText(/^Hola, /)).toBeVisible();
  await openSecurity(page);

  const password = card(page, 'Contraseña');
  const submit = password.getByRole('button', { name: 'Cambiar contraseña' });
  await expect(submit).toBeDisabled();
  await password
    .getByLabel('Contraseña actual', { exact: true })
    .fill(E2E_TYPED);
  await password.getByLabel('Contraseña nueva', { exact: true }).fill(NEXT);
  await password
    .getByLabel('Repetir contraseña nueva', { exact: true })
    .fill(NEXT);
  await submit.click();
  await expect(page.getByText('Tu contraseña cambió.')).toBeVisible();
  await expect(
    card(page, 'Sesiones abiertas').getByRole('listitem')
  ).toHaveCount(1);
  await expect(page.getByText('No hay dispositivos recordados.')).toBeVisible();

  await phone.reload();
  await expect(
    phone.getByRole('main').getByRole('heading', { name: 'Entrar' })
  ).toBeVisible();
});

test('closes the session of another phone and forgets a device (FC 079 T1.2)', async ({
  page,
}) => {
  const security = e2eSecurity();
  await mockAccountApi(page, { signedIn: 'buyer', security });
  await openSecurity(page);

  await card(page, 'Sesiones abiertas')
    .getByRole('button', { name: /^Cerrar sesión:/ })
    .click();
  await expect(page.getByText('Cerramos esa sesión.')).toBeVisible();
  expect(security.sessions).toEqual([E2E_SESSIONS[0]]);

  await card(page, 'Dispositivos recordados')
    .getByRole('button', { name: /^Olvidar:/ })
    .click();
  await expect(page.getByText('Olvidamos ese dispositivo.')).toBeVisible();
  expect(security.devices).toEqual([]);
});

test('turns the second factor on, shows the codes once and turns it off (FC 079 T1.3, T1.4)', async ({
  page,
}) => {
  const security = e2eSecurity();
  await mockAccountApi(page, { signedIn: 'buyer', security });
  await openSecurity(page);
  const factor = card(page, 'Verificación en dos pasos');
  await expect(factor.getByText(/durante 30 días/)).toBeVisible();
  await expect(factor.getByText(/contacto@yekora\.mx/)).toBeVisible();

  const open = factor.getByRole('button', { name: 'Activar', exact: true });
  // With the keyboard: Safari does not focus a button that is only clicked.
  await open.press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('img')).toBeVisible();
  // Escape closes it and the focus goes back to what opened it (T0.5).
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(open).toBeFocused();

  await open.click();
  await dialog.getByLabel('Código que muestra tu app').fill(E2E_CODE);
  await dialog.getByRole('button', { name: 'Activar' }).click();
  const codes = dialog.getByRole('list', { name: 'Códigos de respaldo' });
  await expect(codes.getByRole('listitem')).toHaveCount(8);
  await dialog.getByRole('button', { name: 'Ya los guardé' }).click();
  await expect(factor.getByText('Está activada.')).toBeVisible();

  await factor.getByRole('button', { name: 'Desactivar' }).click();
  await dialog.getByLabel('Contraseña actual', { exact: true }).fill(E2E_TYPED);
  await dialog
    .getByLabel('Código de tu app o código de respaldo')
    .fill(E2E_BACKUP_CODES[0]);
  await dialog.getByRole('button', { name: 'Sí, desactivar' }).click();
  await expect(factor.getByText('Está desactivada.')).toBeVisible();
});

test('meets WCAG 2.1 AA, with and without a dialog, and never scrolls sideways (FC 079 T0.5)', async ({
  page,
}) => {
  await mockAccountApi(page, { signedIn: 'buyer' });
  await openSecurity(page);
  const violations = async () =>
    (
      await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze()
    ).violations.map((found) => ({
      rule: found.id,
      targets: found.nodes.slice(0, 3).map((node) => node.target.join(' ')),
    }));
  const overflow = () =>
    page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth
    );
  expect(await violations()).toEqual([]);
  expect(await overflow()).toBeLessThanOrEqual(0);
  await card(page, 'Verificación en dos pasos')
    .getByRole('button', { name: 'Activar', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(await violations()).toEqual([]);
  expect(await overflow()).toBeLessThanOrEqual(0);
});

test('has the section in English at its address (FC 079 T2.5)', async ({
  page,
}) => {
  await mockAccountApi(page, { signedIn: 'buyer' });
  await page.goto('/en/account/');
  await expect(page.getByRole('main').getByText(/^Hello, /)).toBeVisible();
  await page.evaluate(() => {
    globalThis.history.pushState(null, '', '/en/account/seguridad/');
    globalThis.dispatchEvent(new PopStateEvent('popstate'));
  });
  await expect(page.getByText('Current session')).toBeVisible();
  await expect(card(page, 'Two-step verification')).toBeVisible();
});
