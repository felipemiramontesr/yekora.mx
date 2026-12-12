import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { test } from './support/test';
import { E2E_ORDER, E2E_TYPED, mockAccountApi } from './support/accountApi';

/**
 * FC 080 F4 · «Privacidad» of the account in a real browser, against the emulated account API
 * (e2e/support/accountApi.ts): the copy of the data as a file, the consent that starts off, the
 * cancellation and what refuses it, the keyboard in its dialog and WCAG 2.1 AA.
 */

/** Opens «Privacidad» from «Mi información», as a person does. */
async function openPrivacy(page: Page) {
  await page.goto('/cuenta/');
  await expect(page.getByRole('main').getByText(/^Hola, /)).toBeVisible();
  await page.evaluate(() => {
    globalThis.history.pushState(null, '', '/cuenta/datos/');
    globalThis.dispatchEvent(new PopStateEvent('popstate'));
  });
  await page
    .getByRole('main')
    .getByRole('link', { name: 'Privacidad', exact: true })
    .click();
  await expect(page).toHaveURL(/\/cuenta\/privacidad\/$/);
  await expect(page.getByRole('switch')).toBeVisible();
}

const card = (page: Page, name: string) =>
  page.getByRole('region', { name, exact: true });

/** Opens the dialog of the cancellation and fills what it asks. */
async function fillCancellation(page: Page) {
  await card(page, 'Cancelar mi cuenta')
    .getByRole('button', { name: 'Cancelar mi cuenta' })
    .click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Contraseña actual', { exact: true }).fill(E2E_TYPED);
  await dialog
    .getByLabel('Escribe ELIMINAR MI CUENTA')
    .fill('ELIMINAR MI CUENTA');
  return dialog;
}

test('downloads the copy of the data and gives the consent (FC 080 T1.1, T1.2)', async ({
  page,
}) => {
  await mockAccountApi(page, { signedIn: 'buyer' });
  await openPrivacy(page);

  const waiting = page.waitForEvent('download');
  await page
    .getByRole('button', { name: 'Descargar mis datos personales' })
    .click();
  const download = await waiting;
  expect(download.suggestedFilename()).toBe('yekora-datos-personales.json');
  const copy = JSON.parse(readFileSync(await download.path(), 'utf8')) as {
    orders: { orderNumber: string }[];
  };
  expect(copy.orders[0].orderNumber).toBe(E2E_ORDER);
  await expect(
    page.getByText(
      'Listo. Tus datos personales se descargaron en yekora-datos-personales.json.'
    )
  ).toBeVisible();

  const consent = page.getByRole('switch', {
    name: 'Recibir promociones y novedades',
  });
  await expect(consent).toHaveAttribute('aria-checked', 'false');
  await consent.click();
  await expect(consent).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByText(/Aceptaste recibirlas\./)).toBeVisible();
});

test('cancels the account and leaves the person signed out (FC 080 T1.3b)', async ({
  page,
}) => {
  await mockAccountApi(page, { signedIn: 'buyer' });
  await openPrivacy(page);
  const dialog = await fillCancellation(page);
  await expect(
    dialog.getByText(
      /se bloquean y conservan durante el plazo mínimo de 10 años/
    )
  ).toBeVisible();
  await dialog.getByRole('button', { name: 'Sí, cancelar mi cuenta' }).click();
  await expect(
    page.getByText('Cancelamos tu cuenta y te enviamos un correo')
  ).toBeVisible();
  await page.getByRole('button', { name: 'Ir al inicio' }).click();
  await expect(page).toHaveURL(/localhost:\d+\/$/);
});

test('says what is still open instead of cancelling (FC 080 T2.7)', async ({
  page,
}) => {
  await mockAccountApi(page, {
    signedIn: 'buyer',
    stillOpen: {
      hasActiveOrders: true,
      hasOpenReturns: false,
      hasPendingInvoices: true,
    },
  });
  await openPrivacy(page);
  const dialog = await fillCancellation(page);
  await dialog.getByRole('button', { name: 'Sí, cancelar mi cuenta' }).click();
  await expect(dialog.getByRole('alert')).toContainText(
    'pedidos sin entregar, una factura pendiente'
  );
});

test('meets WCAG 2.1 AA, works with the keyboard and never scrolls sideways (FC 080 T0.5)', async ({
  page,
}) => {
  await mockAccountApi(page, { signedIn: 'buyer' });
  await openPrivacy(page);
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

  const open = card(page, 'Cancelar mi cuenta').getByRole('button', {
    name: 'Cancelar mi cuenta',
  });
  await open.press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  expect(await violations()).toEqual([]);
  expect(await overflow()).toBeLessThanOrEqual(0);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(open).toBeFocused();
});

test('has the section in English at its address (FC 080 T2.5)', async ({
  page,
}) => {
  await mockAccountApi(page, { signedIn: 'buyer' });
  await page.goto('/en/account/');
  await expect(page.getByRole('main').getByText(/^Hello, /)).toBeVisible();
  await page.evaluate(() => {
    globalThis.history.pushState(null, '', '/en/account/privacidad/');
    globalThis.dispatchEvent(new PopStateEvent('popstate'));
  });
  await expect(card(page, 'Your data')).toBeVisible();
  await expect(card(page, 'Cancel my account')).toBeVisible();
});
