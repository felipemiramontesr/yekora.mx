import { expect, type Page } from '@playwright/test';
import { test } from './support/test';
import { mockAccountApi } from './support/accountApi';

/**
 * FC 095 F2 · The retention console in a real browser (T2.5): only the owner reaches it; the
 * preview lists the orders past their term; a legal hold takes one of them out; the permanent
 * purge stays off until the owner ticks that a recent backup exists and then says how many orders
 * went. Whoever lacks the permission sees no console, and the English page reads its own words.
 */

/** Opens a view of the signed-in area by its address, the way the area routes without reloading. */
async function openArea(
  page: Page,
  persona: 'owner' | 'admin',
  home: string,
  address: string
) {
  await mockAccountApi(page, { signedIn: persona });
  await page.goto(home);
  await expect(
    page.getByRole('main').getByText(/^(Hola|Hello), /)
  ).toBeVisible();
  await page.evaluate((target) => {
    globalThis.history.pushState(null, '', target);
    globalThis.dispatchEvent(new PopStateEvent('popstate'));
  }, address);
}

test('the owner opens the console from the hub, holds an order and erases the rest (FC 095 T2.5)', async ({
  page,
}) => {
  await openArea(page, 'owner', '/cuenta/', '/cuenta/administracion/');
  await page.getByRole('link', { name: /Retención de pedidos/ }).click();
  await expect(page).toHaveURL(/\/cuenta\/retencion\/$/);
  const console_ = page.getByRole('region', {
    name: 'Retención y supresión de pedidos',
  });
  await expect(console_.getByText('YEK-2015-E2E00001')).toBeVisible();
  await expect(console_.getByText('YEK-2015-E2E00002')).toBeVisible();

  // A legal hold takes the order out of the preview, and asks for its reason.
  await console_.getByLabel('Número de pedido').fill('yek-2015-e2e00001');
  await console_
    .getByRole('button', { name: 'Activar retención legal' })
    .click();
  await expect(
    console_.getByText('Escribe el motivo de la retención legal.')
  ).toBeVisible();
  await console_.getByLabel('Motivo').fill('Litigio abierto');
  await console_
    .getByRole('button', { name: 'Activar retención legal' })
    .click();
  await expect(
    console_.getByText(
      'Listo. El pedido YEK-2015-E2E00001 quedó con retención legal; no se suprimirá.'
    )
  ).toBeVisible();
  await expect(
    console_.getByRole('list').getByText('YEK-2015-E2E00001')
  ).toHaveCount(0);
  await expect(
    console_.getByRole('list').getByText('YEK-2015-E2E00002')
  ).toBeVisible();

  // The purge stays off until the backup is confirmed.
  const purge = console_.getByRole('button', {
    name: 'Ejecutar supresión definitiva',
  });
  await expect(purge).toBeDisabled();
  await console_
    .getByLabel(
      'Confirmo que existe un respaldo reciente y legible de la base de datos'
    )
    .check();
  await expect(purge).toBeEnabled();
  await purge.click();
  await expect(
    console_.getByText(
      'Listo. Se suprimieron los datos de los pedidos vencidos (pedidos: 1).'
    )
  ).toBeVisible();
  await expect(console_.getByText(/No hay pedidos vencidos/)).toBeVisible();
});

test('the English page reads its own words', async ({ page }) => {
  await openArea(page, 'owner', '/en/account/', '/en/account/retencion/');
  const console_ = page.getByRole('region', {
    name: 'Order retention & purge',
  });
  await expect(console_.getByText('YEK-2015-E2E00001')).toBeVisible();
  await expect(
    console_.getByRole('button', { name: 'Run permanent purge' })
  ).toBeDisabled();
});

test('whoever lacks the permission sees no console', async ({ page }) => {
  await openArea(page, 'admin', '/cuenta/', '/cuenta/retencion/');
  await expect(page.getByRole('main').getByText(/^Hola, /)).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Retención y supresión de pedidos' })
  ).toHaveCount(0);
});
