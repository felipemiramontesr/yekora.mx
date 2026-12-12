import { expect, type Page } from '@playwright/test';
import { test } from './support/test';
import { mockAccountApi } from './support/accountApi';

/**
 * FC 088 F2 · The e-mail campaigns in a real browser (T2.7, T0.2): the owner reads the health of
 * the sending domain, estimates the audience, saves a bilingual draft, launches it and cancels it,
 * each action in two steps. The unsubscribe page changes nothing on opening, takes the token out
 * of the address bar and only acts by POST on «Confirmar»; a forged link leads to the privacy
 * preferences. The English pages read their own words, and an address the area does not have is a
 * real 404.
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

/** Answers the public unsubscribe as the API does, and records every request that reaches it. */
async function mockUnsubscribe(page: Page, status = 200) {
  const seen: { method: string; body: unknown }[] = [];
  await page.route('**/v1/campaigns/unsubscribe**', async (route) => {
    const request = route.request();
    // WebKit sends the preflight of a JSON POST through the interception; it is not the request.
    if (request.method() === 'OPTIONS') {
      await route.fulfill({
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'POST',
          'Access-Control-Allow-Headers': 'content-type',
        },
      });
      return;
    }
    seen.push({
      method: request.method(),
      body: request.postDataJSON() as unknown,
    });
    await route.fulfill({
      status,
      contentType:
        status === 200 ? 'application/json' : 'application/problem+json',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: JSON.stringify(
        status === 200
          ? { unsubscribed: true }
          : { status, detail: 'UNSUBSCRIBE_TOKEN_EXPIRED' }
      ),
    });
  });
  return seen;
}

test('the owner checks the domain, drafts, launches and cancels a campaign in two steps (FC 088 T1.1, T1.2, T1.4, T2.7)', async ({
  page,
}) => {
  const writes: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith('/v1/admin/campaigns') && request.method() !== 'GET') {
      writes.push(`${request.method()} ${path}`);
    }
  });
  await openArea(page, '/cuenta/', '/cuenta/campanas/');
  const main = page.getByRole('main');
  await expect(
    main.getByRole('heading', { name: 'Campañas de correo', level: 2 })
  ).toBeVisible();
  await expect(
    main.getByText('Dominio listo para enviar campañas (yekora.mx).')
  ).toBeVisible();
  await expect(main.getByText(/DMARC está en modo observación/)).toBeVisible();
  await expect(
    main.getByText('Todavía no hay campañas creadas.')
  ).toBeVisible();

  await main.getByRole('button', { name: 'Calcular audiencia' }).click();
  await expect(
    main.getByText('Audiencia elegible actual: 1 clientes con consentimiento.')
  ).toBeVisible();

  const save = main.getByRole('button', { name: 'Guardar borrador' });
  await expect(save).toBeDisabled();
  await main.getByLabel('Nombre interno').fill('Temporada de montaña');
  await main.getByLabel('Asunto (español)').fill('Nuevas mochilas');
  await main
    .getByLabel('Mensaje (español)')
    .fill('Ya llegó la nueva colección de mochilas ligeras.');
  await main.getByLabel('Asunto (inglés)').fill('New backpacks');
  await main
    .getByLabel('Mensaje (inglés)')
    .fill('Our new lightweight daypack collection is here.');
  await main.getByLabel('Segmento (opcional)').selectOption('REPEAT');
  await save.click();
  await expect(
    main.getByText('Listo. El borrador Temporada de montaña quedó guardado.')
  ).toBeVisible();

  const table = main.getByRole('table', { name: 'Campañas de correo' });
  const row = table
    .getByRole('row')
    .filter({ hasText: 'Temporada de montaña' });
  await expect(row).toContainText('Borrador');
  await row.getByRole('button', { name: 'Lanzar campaña' }).click();
  await expect(
    row.getByText(
      '¿Lanzar «Temporada de montaña» ahora a los clientes elegibles con consentimiento?'
    )
  ).toBeVisible();
  await row.getByRole('button', { name: 'Volver' }).click();
  expect(writes).toEqual([
    'POST /v1/admin/campaigns/audience-preview',
    'POST /v1/admin/campaigns',
  ]);
  await row.getByRole('button', { name: 'Lanzar campaña' }).click();
  await row.getByRole('button', { name: 'Sí, lanzar ahora' }).click();
  await expect(
    main.getByText(
      'Listo. La campaña Temporada de montaña quedó en cola de envío para 1 destinatarios.'
    )
  ).toBeVisible();
  await expect(row).toContainText('En envío');

  await row.getByRole('button', { name: 'Cancelar' }).click();
  await row.getByRole('button', { name: 'Sí, cancelar' }).click();
  await expect(
    main.getByText('Listo. La campaña Temporada de montaña quedó cancelada.')
  ).toBeVisible();
  await expect(row).toContainText('Cancelada');
  await expect(row.getByRole('button')).toHaveCount(0);
  expect(writes.slice(2)).toEqual([
    'POST /v1/admin/campaigns/1/launch',
    'POST /v1/admin/campaigns/1/cancel',
  ]);
});

test('the English console reads its own words (FC 088 T2.7)', async ({
  page,
}) => {
  await openArea(page, '/en/account/', '/en/account/campanas/');
  const main = page.getByRole('main');
  await expect(
    main.getByRole('heading', { name: 'Email campaigns', level: 2 })
  ).toBeVisible();
  await expect(
    main.getByText('Domain is ready to send campaigns (yekora.mx).')
  ).toBeVisible();
  await expect(main.getByLabel('Internal name')).toBeVisible();
});

test('opening the unsubscribe link changes nothing; only «Confirmar» posts the token (FC 088 T0.2)', async ({
  page,
}) => {
  const seen = await mockUnsubscribe(page);
  await page.goto('/desuscribir/?token=v1.e2e-token');
  await expect(
    page.getByRole('heading', { name: 'Dejar de recibir correos comerciales' })
  ).toBeVisible();
  await expect(page).toHaveURL(/\/desuscribir\/$/);
  expect(seen).toEqual([]);
  await page
    .getByRole('button', { name: 'Confirmar baja de correos comerciales' })
    .click();
  await expect(
    page.getByText('Listo. Ya no recibirás correos comerciales de Yēkora.')
  ).toBeVisible();
  expect(seen).toEqual([{ method: 'POST', body: { token: 'v1.e2e-token' } }]);
});

test('an expired link leads to the privacy preferences, in English too (FC 088 T2.3)', async ({
  page,
}) => {
  await mockUnsubscribe(page, 400);
  await page.goto('/en/unsubscribe/?token=v1.old');
  await page
    .getByRole('button', { name: 'Confirm marketing e-mail opt-out' })
    .click();
  await expect(
    page.getByText(/This unsubscribe link is invalid or has expired/)
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Go to My account › Privacy' })
  ).toHaveAttribute('href', '/en/account/privacidad/');
  await page.goto('/desuscribir/');
  await expect(
    page.getByText(/Este enlace de baja está incompleto/)
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: /Confirmar baja/ })
  ).toHaveCount(0);
});

test('an address the area does not have is a real 404 (FC 088 T2.7)', async ({
  page,
}) => {
  for (const address of [
    '/cuenta/campanas/otra-cosa/',
    '/en/account/campanas/otra-cosa/',
  ]) {
    const response = await page.goto(address);
    expect(response?.status()).toBe(404);
  }
});
