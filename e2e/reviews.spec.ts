import { expect, type Page } from '@playwright/test';
import { test } from './support/test';
import fixture from './fixtures/catalog.json' with { type: 'json' };
import {
  E2E_REVIEWABLE,
  mockAccountApi,
  mockReviewsApi,
} from './support/accountApi';

/**
 * FC 094 F2 · Verified-purchase reviews in a real browser, against the emulated APIs: the product
 * page carries the summary and the latest reviews in its static HTML and filters them by stars
 * (T2.6), the buyer writes a review from a delivered order and it waits for moderation (T2.2), and
 * the owner approves and rejects without the stars deciding anything (T2.4). FC 125 T2.5: the owner
 * ticks several pending reviews and approves them in one request.
 */

const REVIEWED = 'e2e-arnes-alpino';
const CORS = { 'access-control-allow-origin': 'http://localhost:3100' };

/** The public catalog of the API, so the names of the products come from the fixture. */
async function mockCatalogApi(page: Page) {
  const products = fixture.products['es-MX'];
  await page.route('https://apiv1.yekora.mx/v1/catalog/*', (route) => {
    const path = new URL(route.request().url()).pathname;
    const one = products.find((product) => path.endsWith(`/${product.slug}`));
    return route.fulfill({
      status: one === undefined ? 404 : 200,
      contentType: 'application/json',
      headers: CORS,
      body: JSON.stringify(one ?? {}),
    });
  });
}

/** Opens the area signed in and then an address of it, as a person following a link does. */
async function openArea(page: Page, path: string) {
  await page.goto('/cuenta/');
  await expect(page.getByRole('main').getByText(/^Hola, /)).toBeVisible();
  await page.evaluate((target) => {
    globalThis.history.pushState(null, '', target);
    globalThis.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
}

test('the product page draws the summary and the latest reviews, and filters them by stars (FC 094 T2.6)', async ({
  page,
}) => {
  await mockReviewsApi(page);
  await page.goto(`/catalogo/${REVIEWED}/`);
  const reviews = page.getByRole('region', { name: 'Reseñas de clientes' });
  await expect(reviews.getByText('4.3 de 5')).toBeVisible();
  await expect(reviews.getByText('3 reseñas')).toBeVisible();
  await expect(reviews.getByText('Opinión 1')).toHaveCount(0);
  await expect(reviews.getByText(/Ana F\./)).toHaveCount(3);
  await expect(reviews.getByText('Compra verificada')).toHaveCount(3);
  await expect(
    reviews.getByRole('link', { name: 'Consulta nuestra política de reseñas' })
  ).toHaveAttribute('href', '/terminos/#politica-de-resenas');

  const filter = reviews.getByRole('group', {
    name: 'Filtrar por calificación',
  });
  const five = filter.getByRole('button', { name: '5 estrellas' });
  await expect(five).toBeEnabled();
  await five.click();
  await expect(five).toHaveAttribute('aria-pressed', 'true');
  await expect(reviews.getByText('Ligero y firme')).toBeVisible();
  await expect(reviews.getByText('Cumple', { exact: true })).toHaveCount(0);
  await filter.getByRole('button', { name: 'Todas' }).click();
  await expect(reviews.getByText('Cumple', { exact: true })).toBeVisible();
});

test('a product without reviews says so and still links the policy', async ({
  page,
}) => {
  await mockReviewsApi(page);
  await page.goto(`/catalogo/${E2E_REVIEWABLE}/`);
  const reviews = page.getByRole('region', { name: 'Reseñas de clientes' });
  await expect(reviews.getByText(/aún no tiene reseñas/)).toBeVisible();
  await expect(reviews.getByRole('group')).toHaveCount(0);
});

test('the policy is in the terms, at its anchor, in both languages', async ({
  page,
}) => {
  await page.goto('/terminos/');
  await expect(
    page.getByRole('heading', {
      name: 'Política de reseñas de compra verificada',
    })
  ).toBeVisible();
  await expect(page.locator('#politica-de-resenas')).toBeAttached();
  await page.goto('/en/terms/');
  await expect(page.locator('#review-policy')).toBeAttached();
});

test('the buyer writes a review from a delivered order and it waits for review (FC 094 T2.2)', async ({
  page,
}) => {
  await mockAccountApi(page, { signedIn: 'buyer', delivered: true });
  await mockCatalogApi(page);
  await mockReviewsApi(page);
  await openArea(page, '/cuenta/resenas/');
  await page.getByRole('button', { name: 'Escribir reseña' }).click();
  const form = page.getByRole('form', { name: /Mis reseñas/ });
  await form.getByLabel('Calificación').selectOption('5');
  await form.getByLabel('Título').fill('Muy cómoda');
  await form.getByLabel('Tu opinión').fill('La usé tres días y no molestó.');
  await form.getByRole('button', { name: 'Enviar reseña' }).click();
  await expect(
    page.getByText(/^Gracias\. Tu reseña de .+ quedó en revisión/)
  ).toBeVisible();
  await expect(page.getByText('En revisión').first()).toBeVisible();
  await expect(page.getByText('Muy cómoda')).toBeVisible();
});

test('a link in the text is refused by the API and the form stays', async ({
  page,
}) => {
  await mockAccountApi(page, { signedIn: 'buyer', delivered: true });
  await mockCatalogApi(page);
  await mockReviewsApi(page);
  await openArea(page, '/cuenta/resenas/');
  await page.getByRole('button', { name: 'Escribir reseña' }).click();
  const form = page.getByRole('form', { name: /Mis reseñas/ });
  await form.getByLabel('Calificación').selectOption('4');
  await form.getByLabel('Título').fill('Compra aquí');
  await form.getByLabel('Tu opinión').fill('Visita www.ejemplo.com ahora');
  await form.getByRole('button', { name: 'Enviar reseña' }).click();
  await expect(
    page.getByText('El texto no puede llevar enlaces', { exact: false })
  ).toBeVisible();
  await expect(form).toBeVisible();
});

test('the owner approves and rejects reviews whatever their stars (FC 094 T2.4)', async ({
  page,
}) => {
  await mockAccountApi(page, { signedIn: 'owner' });
  await mockCatalogApi(page);
  await mockReviewsApi(page, {
    pending: [
      { title: 'Una estrella', rating: 1 },
      { title: 'Spam', rating: 5 },
    ],
  });
  await openArea(page, '/cuenta/resenas/');
  const queue = page.getByRole('region', { name: 'Moderación de reseñas' });
  await expect(queue.getByText('Texto de Una estrella')).toBeVisible();

  const approve = queue
    .getByRole('listitem')
    .filter({ hasText: 'Texto de Una estrella' })
    .getByRole('button', { name: 'Aprobar' });
  await approve.click();
  await expect(
    queue.getByText(
      /^Listo\. La reseña «Una estrella» de .+ quedó publicada\. Las estrellas de la tienda se actualizan al usar «Publicar cambios» en el catálogo\.$/
    )
  ).toBeVisible();
  await expect(queue.getByText('Texto de Una estrella')).toHaveCount(0);

  await queue
    .getByRole('listitem')
    .filter({ hasText: 'Texto de Spam' })
    .getByRole('button', { name: 'Rechazar' })
    .click();
  await queue.getByLabel('Motivo del rechazo').selectOption('SPAM');
  await queue.getByRole('button', { name: 'Confirmar rechazo' }).click();
  await expect(
    queue.getByText(/^Listo\. La reseña «Spam» de .+ quedó rechazada\.$/)
  ).toBeVisible();
  await expect(queue.getByText('Texto de Spam')).toHaveCount(0);

  await queue.getByLabel('Estado').selectOption('REJECTED');
  await expect(queue.getByText('Texto de Spam')).toBeVisible();
  await expect(queue.getByText('Publicidad o spam')).toBeVisible();
});

test('the owner ticks the pending reviews and approves them in one request (FC 125 T2.5)', async ({
  page,
}) => {
  const bulkCalls: { key: string | undefined; ids: number[] }[] = [];
  await mockAccountApi(page, { signedIn: 'owner' });
  await mockCatalogApi(page);
  await mockReviewsApi(page, {
    pending: [
      { title: 'Muy cómoda', rating: 5 },
      { title: 'Regular', rating: 2 },
      { title: 'Se queda', rating: 4 },
    ],
    bulkCalls,
  });
  await openArea(page, '/cuenta/resenas/');
  const queue = page.getByRole('region', { name: 'Moderación de reseñas' });
  await expect(queue.getByText('Texto de Se queda')).toBeVisible();
  const approveSelected = (count: number) =>
    queue.getByRole('button', { name: `Aprobar seleccionadas (${count})` });
  await expect(approveSelected(0)).toBeDisabled();
  await queue
    .getByRole('checkbox', { name: /^Seleccionar «Muy cómoda»/ })
    .check();
  await queue.getByRole('checkbox', { name: /^Seleccionar «Regular»/ }).check();
  await approveSelected(2).click();
  await expect(
    queue.getByText(
      'Listo. Se publicaron 2 de 2 reseñas. Las estrellas de la tienda se actualizan al usar «Publicar cambios» en el catálogo.'
    )
  ).toBeVisible();
  await expect(queue.getByText('Texto de Muy cómoda')).toHaveCount(0);
  await expect(queue.getByText('Texto de Regular')).toHaveCount(0);
  await expect(queue.getByText('Texto de Se queda')).toBeVisible();
  expect(bulkCalls).toHaveLength(1);
  expect(bulkCalls[0].ids).toEqual([20, 21]);
  expect(bulkCalls[0].key).toBeTruthy();
});

test('the hub offers the moderation to whoever holds the permission', async ({
  page,
}) => {
  await mockAccountApi(page, { signedIn: 'owner' });
  await page.goto('/cuenta/');
  await expect(page.getByRole('main').getByText(/^Hola, /)).toBeVisible();
  await page.evaluate(() => {
    globalThis.history.pushState(null, '', '/cuenta/administracion/');
    globalThis.dispatchEvent(new PopStateEvent('popstate'));
  });
  await expect(page.getByRole('link', { name: /Reseñas/ })).toBeVisible();
});
