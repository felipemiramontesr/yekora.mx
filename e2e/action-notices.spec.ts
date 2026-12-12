import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page } from '@playwright/test';
import { test } from './support/test';
import {
  mockAccountApi,
  mockReviewsApi,
  openAccountMenu,
} from './support/accountApi';

/**
 * FC 100 F2 · the one notice of an action in a real browser, one flow per family: what the
 * notice says names the entity, it speaks through `<output>` or `role="alert"` by its tone, it is
 * closed by its button, and axe finds nothing against WCAG 2.1 AA while it is on screen.
 */

/** What axe finds against WCAG 2.1 AA: nothing, or the rule and where. */
const violations = async (page: Page) =>
  (
    await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze()
  ).violations.map((found) => ({
    rule: found.id,
    targets: found.nodes.slice(0, 3).map((node) => node.target.join(' ')),
  }));

/** The notice that holds the text, by its tone. */
const notice = (scope: Page | Locator, tone: string, text: string | RegExp) =>
  scope.locator(`[data-notice="${tone}"]`).filter({ hasText: text });

/**
 * Checks a notice on screen: its tone and words, its live region, a clean axe report and the
 * button that closes it.
 */
async function checkAndClose(
  page: Page,
  tone: 'success' | 'error',
  text: string | RegExp
) {
  const shown = notice(page, tone, text);
  await expect(shown).toBeVisible();
  const live =
    tone === 'error' ? shown.getByRole('alert') : shown.locator('output');
  await expect(live).toHaveText(text);
  expect(await violations(page)).toEqual([]);
  await shown.getByRole('button', { name: 'Cerrar aviso' }).click();
  await expect(shown).toHaveCount(0);
}

/** Opens a view of the signed-in area by its address, the way the area routes without reloading. */
async function openArea(page: Page, address: string) {
  await page.goto('/cuenta/');
  await expect(page.getByRole('main').getByText(/^Hola, /)).toBeVisible();
  await page.evaluate((target) => {
    globalThis.history.pushState(null, '', target);
    globalThis.dispatchEvent(new PopStateEvent('popstate'));
  }, address);
}

test('the buyer: a refusal of the sign-in and the profile saved, each named (FC 100 F2 · account)', async ({
  page,
}) => {
  await mockAccountApi(page);
  await page.goto('/cuenta/');
  const form = page.getByRole('main');
  await expect(form.getByRole('heading', { name: 'Entrar' })).toBeVisible();
  await form.getByRole('button', { name: 'Continuar' }).click();
  await checkAndClose(page, 'error', 'Completa todos los campos.');

  await mockAccountApi(page, { signedIn: 'buyer' });
  await page.goto('/cuenta/');
  await expect(page.getByText('Hola, Ana E2E')).toBeVisible();
  await openAccountMenu(page);
  await page.getByRole('link', { name: 'Mi información' }).click();
  const profile = page.getByRole('form', { name: 'Tus datos' });
  await profile.getByLabel('Teléfono').fill('4929421780');
  await profile.getByRole('button', { name: 'Guardar datos' }).click();
  await checkAndClose(page, 'success', /^Listo\. Guardamos los datos de .+\.$/);
});

test('money and operation: the shipping rates saved, with how many states (FC 100 F1 family)', async ({
  page,
}) => {
  await mockAccountApi(page, { signedIn: 'owner' });
  await openArea(page, '/cuenta/envios/');
  await page.getByLabel('Tarifa de envío a Zacatecas').fill('99.50');
  await page.getByRole('button', { name: 'Guardar tarifas' }).click();
  await checkAndClose(
    page,
    'success',
    'Listo. Quedaron guardadas las tarifas de envío de los 3 estados.'
  );
});

test('the CRM: a tag created, by its name (FC 100 F2 · CRM)', async ({
  page,
}) => {
  await mockAccountApi(page, { signedIn: 'owner' });
  await openArea(page, '/cuenta/clientes/');
  const main = page.getByRole('main');
  await main.getByRole('tab', { name: 'Etiquetas' }).click();
  await main.getByLabel('Identificador (slug)').fill('senderismo-frecuente');
  await main.getByLabel('Nombre visible').fill('Senderismo frecuente');
  await main.getByRole('button', { name: 'Crear etiqueta' }).click();
  await checkAndClose(
    page,
    'success',
    'Listo. La etiqueta Senderismo frecuente quedó creada.'
  );
});

test('the moderation: a review approved, by its title (FC 100 F2 · moderation)', async ({
  page,
}) => {
  await mockAccountApi(page, { signedIn: 'owner' });
  await mockReviewsApi(page, {
    pending: [{ title: 'Una estrella', rating: 1 }],
  });
  await openArea(page, '/cuenta/resenas/');
  const queue = page.getByRole('region', { name: 'Moderación de reseñas' });
  await queue
    .getByRole('listitem')
    .filter({ hasText: 'Texto de Una estrella' })
    .getByRole('button', { name: 'Aprobar' })
    .click();
  await checkAndClose(
    page,
    'success',
    /^Listo\. La reseña «Una estrella» de .+ quedó publicada\.$/
  );
});
