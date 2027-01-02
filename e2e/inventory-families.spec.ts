import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page } from '@playwright/test';
import {
  expectFitsPhone,
  mockAccountApi,
  openAccountPath,
} from './support/accountApi';
import { test } from './support/test';

/**
 * FC 148 F4 · Sizes and colors where the merchandise is counted, sold and moved, in a real browser and
 * against the emulated API (e2e/support/accountApi.ts: two stores and a boot of twelve combinations):
 * the stock in one row per family, its merchandise received in a grid, and the same choice of size and
 * color at the till and in a transfer.
 */

/** Opens a path of the area as the owner, as a click inside the page would. */
async function enter(page: Page, path: string): Promise<Locator> {
  await mockAccountApi(page, { signedIn: 'owner', families: true });
  await page.goto('/cuenta/');
  await openAccountPath(page, path);
  const main = page.getByRole('main');
  // The console arrives in its own chunk: the steps of the test start once it is on the screen.
  await expect(main.getByRole('heading', { level: 2 }).first()).toBeVisible({
    timeout: 20_000,
  });
  return main;
}

/** The view fits a phone, its controls can be tapped and it meets WCAG 2.1 AA. */
async function expectSound(page: Page, scope: Locator): Promise<void> {
  await expectFitsPhone(page, scope);
  const { violations } = await new AxeBuilder({ page })
    .include('main')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(
    violations.map(({ id, nodes }) => [id, nodes[0].target.join(' ')])
  ).toEqual([]);
}

/** Chooses a value of the size or the color, tapping it where a person does. */
async function choose(scope: Locator, name: string | RegExp): Promise<void> {
  const value = scope.page().getByRole('radio', { name });
  await scope.locator('label').filter({ has: value }).click();
  await expect(scope.getByRole('radio', { name })).toBeChecked();
}

test('the stock shows a boot in one row, its sizes and colors by store, and receives a whole grid (T1.5, T2.6, C3)', async ({
  page,
}) => {
  const main = await enter(page, '/cuenta/inventario/');
  // In the two stores: 24 pairs of store and combination, of which 15 run low.
  const row = main.getByRole('row').filter({ hasText: 'Bota E2E' });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('12 combinaciones');
  await expect(row).toContainText('Stock bajo en 15');
  await expect(main.getByText('E2E-0001')).toBeVisible();

  await main
    .getByRole('button', { name: 'Ver combinaciones: Bota E2E' })
    .click();
  const grid = main.getByRole('table', {
    name: 'Bota E2E en Bodega: piezas disponibles',
  });
  await expect(grid).toBeVisible();
  const cell = grid.getByRole('button', {
    name: 'Bota E2E — Negro, 23. Disponibles: 2 Stock bajo',
  });
  await expect(cell).toContainText('Stock bajo');
  await cell.click();
  await expect(main.getByText('BOTA-N-23')).toBeVisible();
  await expectSound(page, main);

  await main
    .getByRole('button', { name: 'Recibir mercancía: Bota E2E' })
    .click();
  await main.getByLabel('Tienda').last().selectOption({ label: 'Centro' });
  const form = main.getByRole('form', {
    name: 'Recibir mercancía de Bota E2E',
  });
  await form
    .getByLabel('Piezas que llegaron de Bota E2E — Negro, 26')
    .fill('6');
  await form.getByLabel('Piezas que llegaron de Bota E2E — Rojo, 27').fill('4');
  await form.getByLabel('Motivo del movimiento').fill('Factura F-104');
  await expect(
    form.getByText('Entran 10 piezas en 2 combinaciones.')
  ).toBeVisible();
  await expectSound(page, form);
  const [request] = await Promise.all([
    page.waitForRequest(/\/adjustments\/batch$/),
    form.getByRole('button', { name: 'Recibir mercancía' }).click(),
  ]);
  expect(request.postDataJSON()).toEqual({
    items: [
      { productId: 44, quantityDelta: 6 },
      { productId: 51, quantityDelta: 4 },
    ],
    reason: 'Factura F-104',
    locationId: 2,
  });
  await expect(
    main.getByText('Listo. Entraron 10 piezas de Bota E2E.')
  ).toBeVisible();
  // The family is still open, with what just entered.
  await expect(
    main.getByRole('button', {
      name: 'Bota E2E — Negro, 26. Disponibles: 6 Disponible',
    })
  ).toBeVisible();
});

test('the till finds the boot by its name and sells the size chosen, or the box scanned (T2.6)', async ({
  page,
}) => {
  const main = await enter(page, '/cuenta/pos/');
  await main.getByLabel('Tienda').selectOption({ label: 'Bodega' });
  const opening = main.getByRole('form', { name: 'La caja está cerrada' });
  await opening.getByLabel('¿Con cuánto efectivo abres? (MXN)').fill('500');
  await opening.getByRole('button', { name: 'Abrir turno' }).click();
  const search = main.getByRole('form', { name: 'Buscar producto' });
  await search.getByRole('textbox').fill('bota');
  await search.getByRole('button', { name: 'Buscar' }).click();
  await main
    .getByRole('button', { name: 'Elegir combinación: Bota E2E' })
    .click();
  await expect(main.getByText('Elige color y talla.')).toBeVisible();
  await choose(main, 'Rojo');
  // Red is not made in 22, and the black 22 is sold out.
  await expect(
    main.getByRole('radio', { name: '22 No existe' })
  ).toBeAttached();
  await choose(main, '26');
  await main.getByRole('button', { name: 'Agregar: BOTA-R-26' }).click();
  await expect(main.getByText('1 × Bota E2E — Rojo, 26')).toBeVisible();
  await expectSound(page, main);

  // The bar code of the black 24, as a scanner types it: the code and Enter.
  await search.getByRole('textbox').fill('750148000042');
  await search.getByRole('textbox').press('Enter');
  await main.getByRole('button', { name: 'Agregar: BOTA-N-24' }).click();
  await expect(main.getByText('1 × Bota E2E — Negro, 24')).toBeVisible();
});

test('a transfer asks for the size and the color of the boot (T2.6)', async ({
  page,
}) => {
  const main = await enter(page, '/cuenta/inventario/');
  await main.getByRole('tab', { name: 'Traspasos' }).click();
  await main.getByRole('button', { name: 'Pedir traspaso' }).click();
  const form = main.getByRole('form', { name: 'Pedir un traspaso' });
  await form.getByLabel('De qué tienda sale').selectOption('Bodega');
  await form.getByLabel('A qué tienda llega').selectOption('Centro');
  await form.getByRole('searchbox').fill('bota');
  // Nothing else was found: the choice is already open.
  await choose(form, 'Negro');
  await choose(form, '27');
  await form.getByRole('button', { name: 'Agregar: BOTA-N-27' }).click();
  await form.getByLabel('Piezas de BOTA-N-27').fill('3');
  await form.getByLabel('Motivo del traspaso').fill('Surtir la tienda');
  await expectSound(page, form);
  const [request] = await Promise.all([
    page.waitForRequest(
      (sent) =>
        sent.method() === 'POST' && sent.url().endsWith('/inventory/transfers')
    ),
    form.getByRole('button', { name: 'Pedir traspaso' }).click(),
  ]);
  expect(request.postDataJSON()).toMatchObject({
    fromLocationId: 1,
    toLocationId: 2,
    items: [{ productId: 45, quantity: 3 }],
  });
  await expect(main.getByText(/Quedó pedido el traspaso #1/)).toBeVisible();
});
