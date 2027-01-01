import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page } from '@playwright/test';
import {
  expectFitsPhone,
  mockAccountApi,
  mockCatalogApi,
  openAccountMenu,
} from './support/accountApi';
import { solidPng } from './support/imageFixtures';
import { test } from './support/test';

/**
 * FC 148 F3 · The products that come in sizes or colors, in a real browser and on a phone: one is
 * captured in a grid with photos by color, two loose ones are joined, and retiring one asks first
 * about the units someone counts on.
 */
async function openProducts(page: Page, baseURL?: string): Promise<Locator> {
  await page
    .context()
    .addCookies([
      { name: 'yekora_cookie_consent', value: '1', url: baseURL ?? '' },
    ]);
  await page.setViewportSize({ width: 390, height: 844 });
  await mockAccountApi(page, { signedIn: 'owner' });
  await mockCatalogApi(page, { families: true });
  await page.goto('/cuenta/');
  await openAccountMenu(page);
  await page
    .getByRole('banner')
    .getByRole('link', { name: 'Administración' })
    .click();
  const main = page.getByRole('main');
  await main.getByRole('link', { name: /^Productos/ }).click();
  await main.getByRole('link', { name: /^Catálogo de productos/ }).click();
  await expect(
    main.getByRole('table', {
      name: 'Productos con tallas o colores, activos y retirados',
    })
  ).toBeVisible();
  return main;
}

/** It fits a phone, and axe finds nothing in it. */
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

/** Adds one photo to the gallery in sight. */
async function addPhoto(page: Page, form: Locator): Promise<void> {
  const photos = form.locator('ol img');
  const before = await photos.count();
  await form.getByRole('button', { name: 'Agregar foto' }).click();
  await page.getByLabel('Elige una foto (JPG, PNG o WebP)').setInputFiles({
    name: 'foto.png',
    mimeType: 'image/png',
    buffer: solidPng(1200, 1200),
  });
  await page.getByRole('button', { name: 'Usar esta foto' }).click();
  await expect(photos).toHaveCount(before + 1);
}

/** What a button sends. */
async function sentBy(page: Page, path: RegExp, press: () => Promise<void>) {
  const [request] = await Promise.all([
    page.waitForRequest(
      (one) => one.method() !== 'GET' && path.test(new URL(one.url()).pathname)
    ),
    press(),
  ]);
  return request.postDataJSON();
}

test('a product is captured in a grid of sizes and colors, with photos by color (FC 148 F3)', async ({
  page,
  baseURL,
}) => {
  const main = await openProducts(page, baseURL);
  await main
    .getByRole('button', { name: 'Nuevo producto con tallas o colores' })
    .click();
  const form = main.getByRole('form', {
    name: 'Nuevo producto con tallas o colores',
  });
  await form.getByLabel('Tipo de producto').selectOption('Calzado');
  for (const name of ['26', '27', 'Negro', 'Rojo'])
    await form.getByRole('checkbox', { name, exact: true }).check();
  for (const [label, typed] of [
    ['Inicio del SKU', 'TENIS'],
    ['Precio con IVA (MXN)', '2500'],
    ['Peso (g)', '800'],
    ['Largo (mm)', '300'],
    ['Ancho (mm)', '200'],
    ['Alto (mm)', '120'],
  ])
    await form.getByLabel(label, { exact: true }).first().fill(typed);
  await form
    .getByRole('button', { name: 'Quitar: 27, Rojo', exact: true })
    .click();
  await form
    .getByLabel('Precio con IVA (MXN): 27, Negro', { exact: true })
    .fill('2700');
  await form.getByLabel('Identificador de la página').fill('tenis');
  await form.getByLabel('Nombre en español').fill('Tenis');
  await form.getByText('Inglés (obligatorio)').click();
  await form.getByLabel('Nombre en inglés').fill('Shoes');
  await form.getByRole('checkbox', { name: 'Montaña', exact: true }).check();
  await form.getByLabel('Clase de envío').selectOption('estandar');
  const create = form.getByRole('button', { name: 'Crear producto' });
  await expect(form.getByText('Poner fotos en: Negro · Rojo.')).toBeVisible();
  await expect(create).toBeDisabled();
  await addPhoto(page, form);
  await form.getByRole('radio', { name: 'Rojo: 0 de 5' }).check();
  await addPhoto(page, form);
  await expectSound(page, form);
  const body = await sentBy(page, /\/families$/, () => create.click());
  expect(body).toMatchObject({
    slug: 'tenis',
    axes: [
      { groupId: 1, isVisual: false },
      { groupId: 4, isVisual: true },
    ],
    variants: [
      { sku: 'TENIS-V-11-V-41', axisValueIds: [11, 41], priceMxnCents: 250000 },
      { sku: 'TENIS-V-11-V-42', axisValueIds: [11, 42], priceMxnCents: 250000 },
      { sku: 'TENIS-V-12-V-41', axisValueIds: [12, 41], priceMxnCents: 270000 },
    ],
  });
  expect(body.galleries.map((one: { valueId: number }) => one.valueId)).toEqual(
    [41, 42]
  );
  await expect(
    page.getByText('Listo. Tenis quedó creado con 3 combinaciones.', {
      exact: false,
    })
  ).toBeVisible();
  await expect(
    main.getByRole('button', { name: 'Editar: Tenis', exact: true })
  ).toBeVisible();
});

test('two loose products become one, and the page says where theirs will lead (FC 148 F3)', async ({
  page,
  baseURL,
}) => {
  const main = await openProducts(page, baseURL);
  await main
    .getByRole('button', { name: 'Unir productos sueltos', exact: true })
    .click();
  for (const name of ['Casco negro E2E', 'Casco rojo E2E'])
    await main.getByRole('checkbox', { name: `Unir: ${name}` }).check();
  const form = main.getByRole('form', {
    name: 'Unir productos sueltos en uno',
  });
  await expect(form.getByRole('checkbox', { name: 'Color' })).toBeChecked();
  await form.getByLabel('Identificador de la página').fill('casco');
  await form.getByLabel('Nombre en español').fill('Casco');
  await expect(
    form.getByText('/catalogo/e2e-casco-negro/ → /catalogo/casco/')
  ).toBeVisible();
  await expect(
    form.getByRole('radio', { name: 'Negro: 1 de 5' })
  ).toBeVisible();
  await expectSound(page, form);
  const body = await sentBy(page, /\/families\/merge$/, () =>
    form.getByRole('button', { name: 'Unir productos' }).click()
  );
  expect(body).toMatchObject({
    productIds: [70, 71],
    family: {
      slug: 'casco',
      // Both have the same size, which their type demands.
      axes: [
        { groupId: 1, isVisual: false },
        { groupId: 4, isVisual: true },
      ],
    },
    galleries: [{ valueId: 41 }, { valueId: 42 }],
  });
  await expect(
    main.getByRole('button', { name: 'Editar: Casco', exact: true })
  ).toBeVisible();
  await expect(main.getByText('Casco negro E2E')).toHaveCount(0);
});

test('one is edited, and retiring it asks about the units someone counts on (FC 148 T1.4)', async ({
  page,
  baseURL,
}) => {
  const main = await openProducts(page, baseURL);
  await main
    .getByRole('button', { name: 'Ver combinaciones: Bota E2E' })
    .click();
  await expect(main.getByText('E2E-BOTA-26', { exact: true })).toBeVisible();
  await expectSound(page, main);
  await main.getByRole('button', { name: 'Editar: Bota E2E' }).click();
  const form = main.getByRole('form', { name: 'Datos del producto' });
  await form.getByLabel('Nombre en español').fill('Bota alta');
  const price = main.getByLabel('Precio con IVA (MXN): 26, Negro', {
    exact: true,
  });
  await price.fill('3300');
  await main.getByRole('button', { name: 'Más datos: 26, Negro' }).click();
  await expect(main.getByLabel('Peso (g): 26, Negro')).toBeVisible();
  await expectSound(page, main);
  await form
    .getByRole('button', { name: 'Guardar datos del producto' })
    .click();
  await expect(
    page.getByText('Listo. Bota alta quedó guardado.', { exact: false })
  ).toBeVisible();
  // What was typed in the other part of the screen is still there.
  await expect(price).toHaveValue('3300');
  await main.getByRole('button', { name: 'Volver a la lista' }).click();
  await main.getByRole('button', { name: 'Retirar: Bota alta' }).click();
  const panel = main.getByRole('region', {
    name: 'Antes de retirar Bota alta',
  });
  await expect(panel.getByRole('listitem')).toHaveText([
    'Apartadas en pedidos: 1',
    'En tiendas y bodega: 8',
    'En camino entre tiendas: 2',
  ]);
  const retire = panel.getByRole('button', { name: 'Retirar', exact: true });
  await expect(retire).toBeDisabled();
  await panel.getByRole('checkbox').check();
  await expectSound(page, panel);
  expect(await sentBy(page, /\/families\/1$/, () => retire.click())).toEqual({
    isActive: false,
    confirmRetire: { reservedUnits: 1, stockUnits: 8, inTransitUnits: 2 },
  });
  await expect(panel).toHaveCount(0);
  await expect(
    main.getByRole('button', { name: 'Reactivar: Bota alta' })
  ).toBeVisible();
});
