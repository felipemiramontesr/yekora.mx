import { expect, type Locator, type Page } from '@playwright/test';
import { test } from './support/test';
import {
  mockAccountApi,
  mockCatalogApi,
  openAccountMenu,
} from './support/accountApi';

/** Goes to the centre of the emulated catalog, as the owner does. */
async function openCatalogCentre(page: Page, typed = false): Promise<Locator> {
  await mockAccountApi(page, { signedIn: 'owner' });
  await mockCatalogApi(page, { typed });
  await page.goto('/cuenta/');
  await openAccountMenu(page);
  await page
    .getByRole('banner')
    .getByRole('link', { name: 'Administración' })
    .click();
  const main = page.getByRole('main');
  await main.getByRole('link', { name: /^Productos/ }).click();
  return main;
}

/** Goes on to its list of products. */
async function openProductList(page: Page, typed = false): Promise<Locator> {
  const main = await openCatalogCentre(page, typed);
  await main.getByRole('link', { name: /^Catálogo de productos/ }).click();
  return main;
}

/** Opens the one product of that list in its form. */
async function openProductForm(page: Page, typed = false): Promise<Locator> {
  const main = await openProductList(page, typed);
  await main
    .getByRole('button', { name: /^Editar/ })
    .first()
    .click();
  return page.getByRole('form', { name: 'Editar producto' });
}

/** Opens the gallery of the one product and its panel to add a photo. */
async function openPhotoPanel(page: Page): Promise<Locator> {
  const main = await openProductList(page);
  await main.getByRole('button', { name: 'Galería: Tenis trail E2E' }).click();
  await page.getByRole('button', { name: 'Agregar foto' }).click();
  return page.getByRole('dialog', { name: 'Nueva foto' });
}

/**
 * FC 078 F3 · The bilingual blocks of the catalog in a real browser: a required English field
 * folded away and empty opens itself when the form is sent, instead of failing without a word.
 */
test('a folded and empty required English name opens itself when saving (FC 078 T2.7)', async ({
  page,
}) => {
  const form = await openProductForm(page);
  const english = form.getByLabel('Nombre en inglés');
  const summary = form.getByText('Inglés (obligatorio)');
  // It holds text, so it starts open; emptied and folded, saving opens it again.
  await english.fill('');
  await summary.click();
  await expect(english).toBeHidden();
  await form.getByRole('button', { name: 'Guardar' }).click();
  await expect(english).toBeVisible();
  await expect(form).toBeVisible();
});

/**
 * FC 114 F1 · A product may belong to several disciplines: each one is a box, and one of the
 * chosen is the main one. What is saved comes back checked.
 */
test('a product is put in a second discipline, which becomes its main one, and is saved (FC 114 T2.4)', async ({
  page,
}) => {
  const form = await openProductForm(page);
  const disciplines = form.getByRole('group', { name: 'Disciplinas' });
  const main = (name: string) =>
    disciplines.getByRole('radio', { name: `Principal: ${name}` });
  await expect(main('Trail running')).toBeChecked();
  await expect(main('Montaña')).toHaveCount(0);
  await disciplines
    .getByRole('checkbox', { name: 'Montaña', exact: true })
    .check();
  await expect(main('Trail running')).toBeChecked();
  await main('Montaña').check();
  const sent = page.waitForRequest(
    (request) =>
      request.method() === 'PATCH' && /\/products\/7$/.test(request.url())
  );
  await form.getByRole('button', { name: 'Guardar' }).click();
  expect((await sent).postDataJSON()).toMatchObject({
    discipline: 'montana',
    disciplines: ['trail-running', 'montana'],
  });
  await page
    .getByRole('main')
    .getByRole('button', { name: /^Editar/ })
    .first()
    .click();
  await expect(main('Montaña')).toBeChecked();
  await disciplines
    .getByRole('checkbox', { name: 'Montaña', exact: true })
    .uncheck();
  await expect(main('Trail running')).toBeChecked();
});

/**
 * FC 144 · «Destacar aquí»: one discipline at most, with an optional last day, and what the person
 * should know before saving.
 */
test('a product is featured in one of its disciplines until a day, and stops being so (FC 144 T2.5)', async ({
  page,
}) => {
  const form = await openProductForm(page);
  const disciplines = form.getByRole('group', { name: 'Disciplinas' });
  const here = (name: string) =>
    disciplines.getByRole('checkbox', { name: `Destacar aquí: ${name}` });
  const until = form.getByLabel('Destacar hasta (opcional)');
  const saved = async () => {
    const sent = page.waitForRequest(
      (request) =>
        request.method() === 'PATCH' && /\/products\/7$/.test(request.url())
    );
    await form.getByRole('button', { name: 'Guardar' }).click();
    return (await sent).postDataJSON();
  };
  const reopen = () =>
    page
      .getByRole('main')
      .getByRole('button', { name: /^Editar/ })
      .first()
      .click();
  await disciplines
    .getByRole('checkbox', { name: 'Montaña', exact: true })
    .check();
  await expect(until).toBeHidden();
  await here('Trail running').check();
  await here('Montaña').check();
  await expect(here('Trail running')).not.toBeChecked();
  await expect(
    form.getByText(/no aparecerá en los destacados de Trail running/)
  ).toBeVisible();
  await until.fill('2027-01-31');
  expect(await saved()).toMatchObject({
    featuredDiscipline: 'montana',
    featuredUntil: '2027-01-31',
  });
  await reopen();
  await expect(here('Montaña')).toBeChecked();
  await expect(until).toHaveValue('2027-01-31');
  await here('Montaña').uncheck();
  await expect(until).toBeHidden();
  expect(await saved()).toMatchObject({
    featuredDiscipline: null,
    featuredUntil: null,
  });
});

/**
 * FC 115 · A photo comes from a supplier's link: a product offers its photos to choose from, a
 * direct link opens at once, and a forbidden one says so. Only the crop is uploaded.
 */
test('a photo is brought from a product page or a direct link, cropped and added (FC 115 T2.3)', async ({
  page,
}) => {
  const panel = await openPhotoPanel(page);
  const link = panel.getByLabel('Traer desde un enlace');
  const bring = panel.getByRole('button', { name: 'Traer foto' });
  const preview = panel.getByRole('application', {
    name: 'Encuadre de la foto',
  });
  await link.fill('https://prohibido.example.com/a.png');
  await bring.click();
  await expect(
    panel.getByText(/^De ese enlace no se pueden traer fotos/)
  ).toBeVisible();
  await link.fill('https://tienda.example.com/products/mosqueton');
  await bring.click();
  const photos = panel.getByRole('group', {
    name: 'Elige una de las fotos del producto',
  });
  // Both thumbnails come through the API as blobs, which the CSP of the site allows.
  await expect(photos.locator('img[src^="blob:"]')).toHaveCount(2);
  await expect(preview).toBeHidden();
  await photos.getByRole('button', { name: 'Foto 2' }).click();
  await expect(preview).toBeVisible();
  // Another link drops the photos of the previous one.
  await link.fill('https://fotos.example.com/a.png');
  await expect(photos).toHaveCount(0);
  await link.press('Enter');
  await expect(bring).toBeEnabled();
  await expect(preview).toBeVisible();
  await panel.getByRole('button', { name: 'Usar esta foto' }).click();
  await expect(page.locator('ol img')).toHaveCount(1);
  // FC 117: a second photo, made primary at once, goes first.
  await page.getByRole('button', { name: 'Agregar foto' }).click();
  await panel
    .getByLabel('Traer desde un enlace')
    .fill('https://fotos.example.com/b.png');
  await panel.getByRole('button', { name: 'Traer foto' }).click();
  await expect(preview).toBeVisible();
  await panel.getByRole('button', { name: 'Usar esta foto' }).click();
  await expect(page.locator('ol img')).toHaveCount(2);
  const second = await page.locator('ol img').nth(1).getAttribute('src');
  await page.getByRole('button', { name: 'Hacer principal' }).click();
  await expect(page.locator('ol img').first()).toHaveAttribute(
    'src',
    second as string
  );
});

/**
 * FC 116 · Publishing by hand and at hand: a saved product waits in the bar over the screen, the
 * notice of the save offers «Publicar ahora», and while it publishes there is nothing to press.
 */
test('a saved product waits in the bar and is published from the notice of its save (FC 116 T2.6)', async ({
  page,
}) => {
  const form = await openProductForm(page);
  const bar = page.getByRole('region', { name: 'Estado de la publicación' });
  await expect(bar).toHaveCount(0);
  await form.getByRole('button', { name: 'Guardar' }).click();
  await expect(bar.getByText('1 cambio sin publicar')).toBeVisible();
  await expect(
    bar.getByText('Los precios y las ofertas ya se actualizan al instante')
  ).toBeVisible();
  await page
    .locator('[data-notice="success"]')
    .getByRole('button', { name: 'Publicar ahora' })
    .click();
  await expect(bar.getByText('Publicando cambios…')).toBeVisible();
  await expect(bar.getByRole('button')).toHaveCount(0);
  await page.getByRole('main').getByRole('tab', { name: 'Publicar' }).click();
  await expect(bar).toHaveCount(0);
  await expect(
    page.getByText('déjalo retirado', { exact: false })
  ).toBeVisible();
  await expect(page.getByText('Publicando cambios…')).toBeVisible();
});

/** Nothing sticks out of a phone, and every control of a form can be tapped (44 px, or its label). */
async function expectFitsPhone(page: Page, scope: Locator): Promise<void> {
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth
  );
  expect(overflow).toBeLessThanOrEqual(0);
  const small = await scope.evaluate((form) =>
    [...form.querySelectorAll('button, select, input, summary')]
      .map((control) => control.closest('label') ?? control)
      .filter((target) => {
        const { width, height } = target.getBoundingClientRect();
        return width > 0 && (height < 43.5 || width < 43.5);
      })
      .map((target) => target.outerHTML.slice(0, 120))
  );
  expect(small).toEqual([]);
}

/**
 * FC 147 F1 · The type of a product says what to ask for: one size, added on the spot when it is
 * missing, and the document of a certificate. What was typed is never lost.
 */
test('a product takes its type, a size added on the spot and the document of its certificate (FC 147 T2.5)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const form = await openProductForm(page, true);
  const save = form.getByRole('button', { name: 'Guardar', exact: true });
  await form.getByLabel('Nombre en español').fill('Tenis con talla');
  await form.getByLabel('Tipo de producto').selectOption('Calzado');
  await expect(form.getByText('Falta elegir: Talla de calzado.')).toBeVisible();
  await expect(save).toBeDisabled();
  await form
    .getByRole('button', { name: 'Agregar un valor a Talla de calzado' })
    .click();
  await form.getByLabel('Valor nuevo').fill('27.5');
  await expectFitsPhone(page, form);
  await form.getByLabel('Valor nuevo').press('Enter');
  await expect(
    page.getByText('Listo. 27.5 quedó agregado y elegido.')
  ).toBeVisible();
  await expect(
    form.getByLabel('Talla de calzado', { exact: true })
  ).toHaveValue('100');
  await expect(form.getByLabel('Nombre en español')).toHaveValue(
    'Tenis con talla'
  );
  await form.getByLabel('UIAA 105', { exact: true }).check();
  const document = form.getByLabel('Enlace del documento de UIAA 105');
  await document.fill('http://maker.example/a.pdf');
  await save.click();
  // The browser stops an address that is not https, and the form stays.
  await expect(form).toBeVisible();
  await document.fill('https://maker.example/a.pdf');
  await expectFitsPhone(page, form);
  const [request] = await Promise.all([
    page.waitForRequest(
      (one) => one.method() === 'PATCH' && /\/products\/7$/.test(one.url())
    ),
    save.click(),
  ]);
  expect(request.postDataJSON()).toMatchObject({
    nameEs: 'Tenis con talla',
    productTypeId: 1,
    facetValueIds: [100, 21],
    facetEvidences: [
      { valueId: 21, evidenceUrl: 'https://maker.example/a.pdf' },
    ],
  });
});

test('a product type is created with its properties in order, on a phone (FC 147 T2.5)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const main = await openCatalogCentre(page, true);
  await main.getByRole('link', { name: /^Tipos de producto/ }).click();
  await expect(page).toHaveURL(/\/cuenta\/catalogo\/tipos\/$/);
  await expect(main.getByRole('article', { name: 'Calzado' })).toBeVisible();
  const form = main.getByRole('form', { name: 'Nuevo tipo' });
  await form.getByLabel('Identificador').fill('mochila');
  await form.getByLabel('Nombre en español').fill('Mochila');
  await form.getByText('Inglés (obligatorio)').click();
  await form.getByLabel('Nombre en inglés').fill('Backpack');
  await form.getByRole('button', { name: 'Agregar Norma' }).click();
  await expect(form.getByLabel('Norma: obligatorio')).toBeDisabled();
  await form.getByRole('button', { name: 'Agregar Material' }).click();
  await form.getByLabel('Material: obligatorio').check();
  await form.getByRole('button', { name: 'Subir Material' }).click();
  await expectFitsPhone(page, form);
  await form.getByRole('button', { name: 'Crear tipo' }).click();
  await expect(
    page.getByText('Listo. El tipo Mochila quedó creado.')
  ).toBeVisible();
  await expect(
    main.getByRole('article', { name: 'Mochila' }).getByRole('listitem')
  ).toHaveText(['Material · Obligatorio', 'Norma']);
});

test('a property tells how many products would stop showing it before it asks for a document (FC 147 P6)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const main = await openCatalogCentre(page, true);
  await main.getByRole('link', { name: /^Propiedades de producto/ }).click();
  await main.getByRole('button', { name: 'Editar: Material' }).click();
  const form = main.getByRole('form', { name: 'Editar: Material' });
  await expect(form.getByLabel('Obligatorio')).toHaveCount(0);
  await form.getByLabel('Exige documento de respaldo').check();
  await expect(form.getByText(/2 productos dejarán de mostrar/)).toBeVisible();
  await expectFitsPhone(page, form);
  await form.getByLabel('Para qué sirve').selectOption('variant_axis');
  await expect(form.getByLabel('Exige documento de respaldo')).toBeDisabled();
});
