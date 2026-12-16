import { expect, type Page } from '@playwright/test';
import { test } from './support/test';
import { mockAccountApi } from './support/accountApi';

/**
 * FC 087 F2 · The CRM in a real browser (T2.7): the owner finds a customer by the start of the
 * name and by consent, opens the 360° card, writes a note, gives a tag and takes it off (with a
 * POST, never a DELETE: 804_AN), then creates a tag and retires it. The English page reads its
 * own words, and an address the area does not have is a real 404.
 */

/** Opens a view of the signed-in area by its address, the way the area routes without reloading. */
async function openArea(page: Page, home: string, address: string) {
  await mockAccountApi(page, { signedIn: 'owner' });
  await page.goto(home);
  await expect(
    page.getByRole('main').getByText(/^(Hola|Hello), /)
  ).toBeVisible();
  await page.evaluate((target) => {
    globalThis.history.pushState(null, '', target);
    globalThis.dispatchEvent(new PopStateEvent('popstate'));
  }, address);
}

test('the owner finds a customer, writes a note, and gives and takes off a tag (FC 087 T1.2, T1.3, T2.7)', async ({
  page,
}) => {
  const writes: string[] = [];
  page.on('request', (request) => {
    if (
      request.url().includes('/v1/admin/crm/') &&
      request.method() !== 'GET'
    ) {
      writes.push(
        `${request.method()} ${new URL(request.url()).pathname.replace(/[0-9a-f-]{36}/, ':id')}`
      );
    }
  });
  await openArea(page, '/cuenta/', '/cuenta/clientes/');
  const main = page.getByRole('main');
  await expect(
    main.getByRole('heading', { name: 'Clientes (CRM)' })
  ).toBeVisible();
  const table = main.getByRole('table', { name: 'Listado de clientes' });
  await expect(
    table.getByText('Luis Cliente · luis.cliente@example.test')
  ).toBeVisible();

  // FC 105 F2: the box asks the server as the person types, with no button.
  const box = main.getByRole('searchbox', { name: 'Buscar clientes' });
  await box.fill('ana');
  await expect(table.getByText(/Luis Cliente/)).toHaveCount(0);
  await expect(table.getByText(/Ana Cliente/)).toBeVisible();
  await box.fill('zzz-nadie');
  await expect(
    main.getByText('No hay clientes con esas palabras.')
  ).toBeVisible();
  await main.getByRole('button', { name: 'Borrar la búsqueda' }).click();
  await expect(table.getByText(/Luis Cliente/)).toBeVisible();
  await main.getByLabel('Sin consentimiento').check();
  await main.getByRole('button', { name: 'Filtrar' }).click();
  await expect(table.getByText(/Ana Cliente/)).toHaveCount(0);
  await expect(table.getByText(/Luis Cliente/)).toBeVisible();
  await main.getByRole('button', { name: 'Limpiar' }).click();

  await main.getByRole('button', { name: 'Ver ficha: Ana Cliente' }).click();
  const heading = main.getByRole('heading', { name: 'Ficha de Ana Cliente' });
  await expect(heading).toBeVisible();
  const card = heading.locator('xpath=..');
  await expect(card.getByText('Recurrente')).toBeVisible();
  await expect(card.getByText('Sin teléfono registrado')).toBeVisible();

  await card
    .getByRole('textbox', { name: 'Nueva nota' })
    .fill('Prefiere DHL a domicilio laboral');
  await card.getByRole('button', { name: 'Guardar nota' }).click();
  await expect(
    card.getByText('Listo. La nota quedó guardada en la ficha de Ana Cliente.')
  ).toBeVisible();
  await expect(
    card.getByText('Prefiere DHL a domicilio laboral')
  ).toBeVisible();

  await card.getByRole('button', { name: 'Asignar' }).click();
  await expect(
    card.getByText(/^Listo\. Ana Cliente ahora tiene la etiqueta .+\.$/)
  ).toBeVisible();
  await card.getByRole('button', { name: 'Quitar Mayoreo' }).click();
  await expect(
    card.getByText('Listo. Quitamos la etiqueta Mayoreo a Ana Cliente.')
  ).toBeVisible();
  await expect(card.getByText('Sin etiquetas asignadas.')).toBeVisible();

  await card.getByRole('button', { name: 'Volver al directorio' }).click();
  await expect(table).toBeVisible();
  expect(writes).toEqual([
    'POST /v1/admin/crm/customers/:id/notes',
    'POST /v1/admin/crm/customers/:id/tags',
    'POST /v1/admin/crm/customers/:id/tags/1/remove',
  ]);
});

test('the owner finds customers by the figures their row shows and by ranges of orders and LTV (FC 105 F3b, T1.5)', async ({
  page,
}) => {
  const asked: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/v1/admin/crm/customers') {
      asked.push(request.url());
    }
  });
  await openArea(page, '/cuenta/', '/cuenta/clientes/');
  const main = page.getByRole('main');
  const table = main.getByRole('table', { name: 'Listado de clientes' });
  const ana = table.getByText(/Ana Cliente/);
  const luis = table.getByText(/Luis Cliente/);
  await expect(luis).toBeVisible();

  // Ana has two paid orders and $3,000.00 of value; Luis, none.
  const box = main.getByRole('searchbox', { name: 'Buscar clientes' });
  await box.fill('2');
  await expect(luis).toHaveCount(0);
  await expect(ana).toBeVisible();
  expect(asked.at(-1)).toContain('q=2');
  await box.fill('3000');
  await expect(ana).toBeVisible();
  await main.getByRole('button', { name: 'Borrar la búsqueda' }).click();
  await expect(luis).toBeVisible();

  const orders = main.getByRole('group', { name: 'Pedidos pagados' });
  const value = main.getByRole('group', {
    name: 'Valor del cliente (LTV, MXN)',
  });
  await orders.getByLabel('Mínimo').fill('5');
  await orders.getByLabel('Máximo').fill('2');
  const before = asked.length;
  await main.getByRole('button', { name: 'Filtrar' }).click();
  await expect(
    orders.getByText(/^Revisa el rango de pedidos/).first()
  ).toBeVisible();
  expect(asked).toHaveLength(before);

  await orders.getByLabel('Mínimo').fill('1');
  await orders.getByLabel('Máximo').fill('');
  await value.getByLabel('Máximo').fill('$3,000.00');
  await main.getByRole('button', { name: 'Filtrar' }).click();
  await expect(luis).toHaveCount(0);
  await expect(ana).toBeVisible();
  expect(asked.at(-1)).toContain('minOrders=1');
  expect(asked.at(-1)).toContain('maxLtvMxnCents=300000');
  await expect(orders.getByText(/^Revisa el rango/)).toHaveCount(0);

  await main.getByRole('button', { name: 'Limpiar' }).click();
  await expect(luis).toBeVisible();
  expect(asked.at(-1)).not.toContain('minOrders');
});

test('the owner creates a tag and retires it, never erasing it (FC 087 T1.1, T1.4)', async ({
  page,
}) => {
  await openArea(page, '/cuenta/', '/cuenta/clientes/');
  const main = page.getByRole('main');
  await main.getByRole('tab', { name: 'Etiquetas' }).click();
  await expect(main.getByText('Mayoreo · mayoreo · Activa')).toBeVisible();
  await main.getByLabel('Identificador (slug)').fill('senderismo-frecuente');
  await main.getByLabel('Nombre visible').fill('Senderismo frecuente');
  await main
    .getByLabel('Descripción (opcional)')
    .fill('Clientes con 2 o más compras de equipo de senderismo');
  await main.getByRole('button', { name: 'Crear etiqueta' }).click();
  await expect(
    main.getByText('Listo. La etiqueta Senderismo frecuente quedó creada.')
  ).toBeVisible();
  const created = main
    .getByRole('listitem')
    .filter({ hasText: 'Senderismo frecuente · senderismo-frecuente' });
  await expect(created).toContainText('Activa');
  await created.getByRole('button', { name: 'Desactivar' }).click();
  await expect(
    main.getByText('Listo. La etiqueta Senderismo frecuente quedó desactivada.')
  ).toBeVisible();
  await expect(created).toContainText('Inactiva');
  await expect(created.getByRole('button', { name: 'Activar' })).toBeVisible();
});

test('the English page reads its own words (FC 087 T2.7)', async ({ page }) => {
  await openArea(page, '/en/account/', '/en/account/clientes/');
  const main = page.getByRole('main');
  await expect(
    main.getByRole('heading', { name: 'Customers (CRM)' })
  ).toBeVisible();
  await expect(
    main.getByRole('table', { name: 'Customer list' })
  ).toBeVisible();
  await expect(
    main.getByRole('tab', { name: 'Customer directory' })
  ).toBeVisible();
});

test('an address the area does not have is a real 404 (FC 087 T2.7)', async ({
  page,
}) => {
  for (const address of [
    '/cuenta/clientes/otra-cosa/',
    '/en/account/clientes/otra-cosa/',
  ]) {
    const response = await page.goto(address);
    expect(response?.status()).toBe(404);
  }
});
