import { expect, type Page } from '@playwright/test';
import { test } from './support/test';
import {
  E2E_INVENTORY_PAGE,
  E2E_ORDER,
  mockAccountApi,
  mockCatalogApi,
  openAccountMenu,
} from './support/accountApi';

/**
 * FC 084 F3 · The inventory and its ledger in a real browser, against the emulated account API
 * (e2e/support/accountApi.ts, which keeps the stock above zero and above what pending orders
 * hold, and answers the same key with the same movement): the owner reads the stock, filters the
 * low units, records a movement from a row with its product fixed, follows the ledger by cursor
 * and finds the stock read-only where the catalog edits a product.
 */

/** Opens a path of the area without reloading, as a click inside the page would. */
async function goTo(page: Page, path: string) {
  await page.goto('/cuenta/');
  await expect(page.getByRole('main').getByText(/^Hola, /)).toBeVisible();
  await page.evaluate(
    (target) => globalThis.history.pushState(null, '', target),
    path
  );
  await page.evaluate(() =>
    globalThis.dispatchEvent(new PopStateEvent('popstate'))
  );
}

/** The row of the list (or the card of it on a narrow screen) that mentions `text`. */
const rowOf = (page: Page, text: string) =>
  page.getByRole('main').locator('tr, li').filter({ hasText: text }).first();

test('the owner reads the stock and filters the products that run low (FC 084 T2.8)', async ({
  page,
}) => {
  await mockAccountApi(page, { signedIn: 'owner' });
  await goTo(page, '/cuenta/inventario/');
  const main = page.getByRole('main');
  await expect(
    main.getByRole('heading', { name: 'Inventario y Kardex' })
  ).toBeVisible();
  await expect(rowOf(page, 'E2E-0001')).toContainText('Disponible');
  await expect(rowOf(page, 'E2E-0002')).toContainText('Stock bajo');
  await expect(rowOf(page, 'E2E-0003')).toContainText('Agotado');
  await main.getByLabel('Solo stock bajo (menos de 5 disponibles)').check();
  await main.getByRole('button', { name: 'Filtrar' }).click();
  await expect(rowOf(page, 'E2E-0002')).toBeVisible();
  await expect(rowOf(page, 'E2E-0003')).toBeVisible();
  await expect(main.getByText('E2E-0001')).toHaveCount(0);
  // FC 105 F2: the box of the table asks the API, and the filter of the low ones stays.
  const box = main.getByRole('searchbox', { name: 'Buscar existencias' });
  await box.fill('e2e-0003');
  await expect(main.getByText('E2E-0002')).toHaveCount(0);
  await expect(rowOf(page, 'E2E-0003')).toBeVisible();
  await main.getByRole('button', { name: 'Borrar la búsqueda' }).click();
  await expect(rowOf(page, 'E2E-0002')).toBeVisible();
  await expect(box).toBeVisible();
});

test('a movement is recorded from a row with its product fixed, under one key, and lands in the ledger (FC 084 T1.1, T2.8)', async ({
  page,
}) => {
  await mockAccountApi(page, { signedIn: 'owner' });
  const keys: (string | undefined)[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().includes('/inventory/')) {
      keys.push(request.headers()['idempotency-key']);
    }
  });
  await goTo(page, '/cuenta/inventario/');
  const main = page.getByRole('main');
  await rowOf(page, 'E2E-0001')
    .getByRole('button', { name: /Registrar movimiento/ })
    .click();
  // The product is the row's, shown and not editable.
  await expect(
    main.locator('p').filter({ hasText: 'Producto seleccionado:' })
  ).toContainText('E2E-0001');
  await main.getByLabel('Tipo de movimiento').selectOption('STOCK_IN');
  await main.getByLabel('Unidades que entran').fill('4');
  await expect(
    main.getByText(/Saldo proyectado: 12 → 16 piezas/)
  ).toBeVisible();
  await main
    .getByLabel('Motivo del movimiento')
    .fill('Recepción de pedido de proveedor F-104');
  await main.getByRole('button', { name: 'Registrar movimiento' }).click();
  await expect(
    main.getByText(
      'Listo. Quedó registrado el movimiento de E2E-0001. Nuevo saldo físico: 16 piezas.'
    )
  ).toBeVisible();
  expect(keys).toHaveLength(1);
  expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
  // The ledger shows the entry, the new one first.
  await main.getByRole('tab', { name: 'Kardex' }).click();
  await expect(
    rowOf(page, 'Recepción de pedido de proveedor F-104')
  ).toContainText('12 → 16');
});

test('a movement that would leave less than zero, or less than the pending orders hold, is refused with the explanation (FC 084 T1.1)', async ({
  page,
}) => {
  await mockAccountApi(page, { signedIn: 'owner' });
  await goTo(page, '/cuenta/inventario/');
  const main = page.getByRole('main');
  await rowOf(page, 'E2E-0001')
    .getByRole('button', { name: /Registrar movimiento/ })
    .click();
  await main.getByLabel('Tipo de movimiento').selectOption('SHRINKAGE');
  await main.getByLabel('Unidades de merma').fill('11');
  await main
    .getByLabel('Motivo del movimiento')
    .fill('Conteo físico de la bodega');
  await main.getByRole('button', { name: 'Registrar movimiento' }).click();
  await expect(
    main.getByText(/no puede quedar por debajo de las unidades reservadas/)
  ).toBeVisible();
  await main.getByLabel('Unidades de merma').fill('13');
  await main.getByRole('button', { name: 'Registrar movimiento' }).click();
  await expect(
    main.getByText(/dejaría las existencias por debajo de cero/)
  ).toBeVisible();
});

test('the ledger moves by cursor, forward and back, and narrows to a product (FC 084 T2.6, T2.8)', async ({
  page,
}) => {
  await mockAccountApi(page, { signedIn: 'owner' });
  await goTo(page, '/cuenta/inventario/');
  const main = page.getByRole('main');
  await main.getByRole('tab', { name: 'Kardex' }).click();
  // Six movements, three to a page: the newest first.
  expect(E2E_INVENTORY_PAGE).toBe(3);
  await expect(main.getByText('Pedido ' + E2E_ORDER)).toBeVisible();
  await expect(main.getByText('Página 1')).toBeVisible();
  await main.getByRole('button', { name: 'Siguiente' }).click();
  await expect(main.getByText('Página 2')).toBeVisible();
  await expect(main.getByText('Pedido ' + E2E_ORDER)).toHaveCount(0);
  await main.getByRole('button', { name: 'Anterior' }).click();
  await expect(main.getByText('Página 1')).toBeVisible();
  await expect(main.getByText('Pedido ' + E2E_ORDER)).toBeVisible();
  // From the stock, "Ver Kardex" keeps only that product's history.
  await main.getByRole('tab', { name: 'Existencias' }).click();
  await rowOf(page, 'E2E-0003')
    .getByRole('button', { name: /Ver Kardex/ })
    .click();
  await expect(main.getByText('Lote dañado en bodega')).toBeVisible();
  await expect(main.getByText('Pedido ' + E2E_ORDER)).toHaveCount(0);
});

test('the catalog shows the stock of an existing product read-only and points to the inventory (FC 084 T2.8)', async ({
  page,
}) => {
  await mockAccountApi(page, { signedIn: 'owner' });
  await mockCatalogApi(page);
  await page.goto('/cuenta/');
  await openAccountMenu(page);
  await page
    .getByRole('banner')
    .getByRole('link', { name: 'Administración' })
    .click();
  const main = page.getByRole('main');
  await main.getByRole('link', { name: /^Productos/ }).click();
  await main.getByRole('link', { name: /^Catálogo de productos/ }).click();
  await main
    .getByRole('button', { name: /^Editar/ })
    .first()
    .click();
  const form = page.getByRole('form', { name: 'Editar producto' });
  await expect(form.getByText(/modifican mediante movimientos/)).toBeVisible();
  await expect(form.getByLabel(/^Existencias/)).toHaveCount(0);
  await expect(
    form.getByRole('link', { name: 'Ir a Inventario y Kardex' })
  ).toHaveAttribute('href', /\/cuenta\/inventario\/$/);
});

test('a path the area does not have is a real 404 (FC 084 T2.8)', async ({
  page,
}) => {
  const response = await page.goto('/cuenta/inventario/otra-cosa/');
  expect(response?.status()).toBe(404);
});
