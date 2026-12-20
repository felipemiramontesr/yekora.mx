import { expect, type Locator, type Page } from '@playwright/test';
import { test } from './support/test';
import {
  mockAccountApi,
  mockCatalogApi,
  openAccountMenu,
} from './support/accountApi';

/** Opens the one product of the emulated catalog in its form, as the owner does. */
async function openProductForm(page: Page): Promise<Locator> {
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
  return page.getByRole('form', { name: 'Editar producto' });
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
  await disciplines.getByRole('checkbox', { name: 'Montaña' }).check();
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
  await disciplines.getByRole('checkbox', { name: 'Montaña' }).uncheck();
  await expect(main('Trail running')).toBeChecked();
});
