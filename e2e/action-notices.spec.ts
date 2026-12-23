import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page } from '@playwright/test';
import { test } from './support/test';
import {
  E2E_ORDER,
  mockAccountApi,
  mockCatalogApi,
  mockReviewsApi,
  openAccountMenu,
} from './support/accountApi';
import { solidPng } from './support/imageFixtures';

/**
 * FC 100 F2 · the one notice of an action in a real browser, one flow per family of the contract
 * (staff, orders, refunds, invoices, catalog, prices, counter, CRM, campaigns, moderation,
 * privacy and the buyer's account): what the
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

/**
 * The notice that says the text, by its tone. The words are those of its live region: beside a
 * confirmation the notice may offer what to do next (FC 116), which is not part of what it says.
 */
const notice = (scope: Page | Locator, tone: string, text: string | RegExp) =>
  scope.locator(`[data-notice="${tone}"]`).filter({
    // A locator inside `has` is matched within the notice, so it starts from the page.
    has: ('page' in scope ? scope.page() : scope)
      .locator('output, [role="alert"]')
      .filter({ hasText: text }),
  });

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
  // A confirmation closes itself after 8 s unless the focus rests on it (T2.2), and axe can take
  // longer than that on a busy phone: the focus holds it while it is checked, as a reader would.
  const close = shown.getByRole('button', { name: 'Cerrar aviso' });
  await close.focus();
  expect(await violations(page)).toEqual([]);
  await close.click();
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
    // FC 125: an approval also says that the stars show once the catalog is published.
    /^Listo\. La reseña «Una estrella» de .+ quedó publicada\. Las estrellas de la tienda se actualizan al usar «Publicar cambios» en el catálogo\.$/
  );
});

test('the staff: an invitation and its resend, by name and e-mail (FC 100 F0 · staff)', async ({
  page,
}) => {
  await mockAccountApi(page, { signedIn: 'owner' });
  await openArea(page, '/cuenta/usuarios/');
  const invite = page
    .getByRole('heading', { name: 'Invitar a una persona al personal' })
    .locator('xpath=ancestor::form');
  await page.getByLabel('Nombre').fill('Leo Nuevo');
  await page.getByLabel('Correo').fill('leo@example.test');
  await invite.getByLabel('Vendedor').check();
  await page
    .getByRole('button', { name: 'Enviar invitación', exact: true })
    .click();
  await checkAndClose(
    page,
    'success',
    'Listo. Invitamos a Leo Nuevo (leo@example.test) con los roles: Vendedor. El enlace dura 24 horas.'
  );
  await page
    .getByRole('button', { name: 'Reenviar invitación: Leo Nuevo' })
    .click();
  await checkAndClose(
    page,
    'success',
    'Listo. Enviamos una invitación nueva a Leo Nuevo (leo@example.test). Dura 24 horas y el enlace anterior ya no sirve.'
  );
});

test('the orders: a step of the fulfilment, by order number (FC 100 F1 · orders)', async ({
  page,
}) => {
  await mockAccountApi(page, { signedIn: 'owner' });
  await openArea(page, `/cuenta/panel/${E2E_ORDER}/`);
  await page.getByRole('button', { name: 'Empezar a preparar' }).click();
  await checkAndClose(
    page,
    'success',
    `Listo. El pedido ${E2E_ORDER} quedó «En preparación».`
  );
});

test('the refunds: a refund prepared and a refusal, by order and amount (FC 100 F1 · refunds)', async ({
  page,
}) => {
  await mockAccountApi(page, { signedIn: 'owner', seedReturns: true });
  await openArea(page, '/cuenta/devoluciones/');
  const request = page
    .getByRole('listitem')
    .filter({ hasText: 'Pedido YEK-2026-E2E00001' });
  await request.getByRole('button', { name: 'Preparar reembolso' }).click();
  await request.getByLabel('Monto a reembolsar (MXN)').fill('4850.00');
  await request
    .getByRole('form')
    .getByRole('button', { name: 'Preparar reembolso' })
    .click();
  await checkAndClose(
    page,
    'success',
    /El reembolso de \$4,850\.00 MXN del pedido YEK-2026-E2E00001 quedó preparado/
  );
  // Whoever prepared a refund cannot confirm it: the refusal is said and closed the same way.
  await request.getByRole('button', { name: 'Confirmar reembolso' }).click();
  await request
    .getByRole('form')
    .getByRole('button', { name: 'Confirmar reembolso' })
    .click();
  await checkAndClose(
    page,
    'error',
    'Otra persona debe confirmar lo que tú preparaste.'
  );
});

test('the invoices: the fiscal data saved (FC 100 F1 · invoices)', async ({
  page,
}) => {
  await mockAccountApi(page, { signedIn: 'owner' });
  await openArea(page, '/cuenta/datos-fiscales/');
  const profile = page.getByRole('form', { name: 'Datos para factura' });
  await profile.getByLabel('RFC', { exact: true }).fill('XAXX010101000');
  await profile.getByLabel('Nombre o razón social').fill('La Rosa');
  await profile.getByLabel('Régimen fiscal').selectOption('612');
  await profile.getByLabel('Código postal fiscal').fill('98612');
  await profile.getByRole('button', { name: 'Guardar datos fiscales' }).click();
  await checkAndClose(
    page,
    'success',
    'Listo. Tus datos fiscales quedaron guardados para tus próximas facturas.'
  );
});

test('the catalog: a gallery saved, by product and photos (FC 100 F2 · catalog)', async ({
  page,
}) => {
  await mockAccountApi(page, { signedIn: 'owner' });
  await mockCatalogApi(page);
  await openArea(page, '/cuenta/catalogo/productos/');
  await page.getByRole('button', { name: 'Galería: Tenis trail E2E' }).click();
  await page.getByRole('button', { name: 'Agregar foto' }).click();
  await page.getByLabel('Elige una foto (JPG, PNG o WebP)').setInputFiles({
    name: 'foto.png',
    mimeType: 'image/png',
    buffer: solidPng(600, 400),
  });
  await expect(
    page.getByRole('application', { name: 'Encuadre de la foto' })
  ).toBeVisible();
  await page.getByRole('button', { name: 'Usar esta foto' }).click();
  await expect(page.locator('ol img')).toHaveCount(1);
  await page.getByLabel('Texto alternativo en español').fill('Tenis de frente');
  await page.getByRole('button', { name: 'Guardar galería' }).click();
  await checkAndClose(
    page,
    'success',
    /^Listo\. La galería de .+ quedó guardada \(fotos: 1\)\.$/
  );
});

test('the prices: a coupon saved, by its code (FC 100 F1 · prices)', async ({
  page,
}) => {
  await mockAccountApi(page, { signedIn: 'owner' });
  await openArea(page, '/cuenta/promociones/');
  const main = page.getByRole('main');
  await main.getByRole('tab', { name: 'Cupones' }).click();
  await main.getByRole('button', { name: 'Nuevo cupón' }).click();
  await main.getByLabel('Código del cupón').fill('bienvenida10');
  await main.getByLabel('Valor del descuento').fill('10');
  await main
    .getByLabel('Inicio de vigencia (hora de México)')
    .fill('2026-12-05T00:00');
  await main
    .getByLabel('Fin de vigencia (hora de México)')
    .fill('2026-12-31T23:59');
  await main.getByRole('button', { name: 'Guardar' }).click();
  await checkAndClose(
    page,
    'success',
    'Listo. El cupón BIENVENIDA10 quedó guardado.'
  );
});

test('the counter: the till opened and a sale charged, by amount and folio (FC 100 F1 · counter)', async ({
  page,
}) => {
  await mockAccountApi(page, { signedIn: 'owner' });
  await openArea(page, '/cuenta/pos/');
  const open = page.getByRole('form', { name: 'Abrir la caja' });
  await open.getByLabel('Fondo inicial (MXN)').fill('500');
  await open.getByRole('button', { name: 'Abrir turno' }).click();
  await checkAndClose(
    page,
    'success',
    /^Listo\. El turno quedó abierto con .+ en caja\.$/
  );
  await page
    .getByRole('form', { name: 'Buscar producto' })
    .getByRole('button', { name: 'Buscar' })
    .click();
  await page.getByRole('button', { name: 'Agregar: E2E-0001' }).click();
  const charge = page.getByRole('form', { name: 'Cobrar' });
  await charge.getByLabel('Recibido (MXN)').fill('1200');
  await charge.getByRole('button', { name: 'Registrar venta' }).click();
  await checkAndClose(
    page,
    'success',
    /La venta YEK-2026-E2E00001 quedó registrada/
  );
});

test('the campaigns: a draft saved, by its name (FC 100 F2 · campaigns)', async ({
  page,
}) => {
  await mockAccountApi(page, { signedIn: 'owner' });
  await openArea(page, '/cuenta/campanas/');
  const main = page.getByRole('main');
  await main.getByLabel('Nombre interno').fill('Temporada de montaña');
  await main.getByLabel('Asunto (español)').fill('Nuevas mochilas');
  await main
    .getByLabel('Mensaje (español)')
    .fill('Ya llegó la nueva colección de mochilas ligeras.');
  await main.getByLabel('Asunto (inglés)').fill('New backpacks');
  await main
    .getByLabel('Mensaje (inglés)')
    .fill('Our new lightweight daypack collection is here.');
  await main.getByRole('button', { name: 'Guardar borrador' }).click();
  await checkAndClose(
    page,
    'success',
    'Listo. El borrador Temporada de montaña quedó guardado.'
  );
});

test('the privacy: the copy of the data, by its file (FC 100 F2 · privacy)', async ({
  page,
}) => {
  await mockAccountApi(page, { signedIn: 'buyer' });
  await openArea(page, '/cuenta/privacidad/');
  const waiting = page.waitForEvent('download');
  await page
    .getByRole('button', { name: 'Descargar mis datos personales' })
    .click();
  await waiting;
  await checkAndClose(
    page,
    'success',
    'Listo. Tus datos personales se descargaron en yekora-datos-personales.json.'
  );
});
