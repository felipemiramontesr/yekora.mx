import { expect, type Page } from '@playwright/test';
import { test } from './support/test';
import { E2E_ORDER, mockAccountApi } from './support/accountApi';

/**
 * FC 086 · The exits of an order in a real browser, against the emulated account API
 * (e2e/support/accountApi.ts, which admits each exit in the status the API does): the buyer
 * cancels an order waiting for its payment after confirming inline, and the owner settles an
 * order in review, approving it as paid or preparing its refund for a second operator.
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

test('the buyer cancels an order waiting for its payment, after confirming inline (FC 086 T2.5)', async ({
  page,
}) => {
  await mockAccountApi(page, {
    signedIn: 'buyer',
    orderStatus: 'PENDING_PAYMENT',
  });
  await goTo(page, `/cuenta/${E2E_ORDER}/`);
  const region = page.getByRole('region', { name: 'Cancelar este pedido' });
  await region.getByRole('button', { name: 'Cancelar pedido' }).click();
  await expect(
    region.getByText(`¿Seguro que deseas cancelar el pedido ${E2E_ORDER}?`, {
      exact: false,
    })
  ).toBeVisible();
  await region.getByRole('button', { name: 'Mantener pedido' }).click();
  await region.getByRole('button', { name: 'Cancelar pedido' }).click();
  await region.getByRole('button', { name: 'Sí, cancelar pedido' }).click();
  await expect(
    region.getByText(`El pedido ${E2E_ORDER} quedó cancelado`, { exact: false })
  ).toBeVisible();
  // Only the notice's own close button is left.
  await expect(region.getByRole('button')).toHaveCount(1);
  await expect(
    region.getByRole('button', { name: 'Cerrar aviso' })
  ).toBeVisible();
});

test('a paid order offers the buyer no cancellation (FC 086 T2.5)', async ({
  page,
}) => {
  await mockAccountApi(page, { signedIn: 'buyer' });
  await goTo(page, `/cuenta/${E2E_ORDER}/`);
  await expect(page.getByText(`Pedido ${E2E_ORDER}`)).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'Cancelar este pedido' })
  ).toHaveCount(0);
});

test('the owner approves an order in review as paid (FC 086 T2.6)', async ({
  page,
}) => {
  await mockAccountApi(page, {
    signedIn: 'owner',
    orderStatus: 'NEEDS_REVIEW',
  });
  await goTo(page, `/cuenta/panel/${E2E_ORDER}/`);
  const region = page.getByRole('region', { name: 'Resolver revisión' });
  const approve = region.getByRole('button', { name: 'Aprobar como pagado' });
  await expect(approve).toBeDisabled();
  await region
    .getByLabel('Nota operativa')
    .fill('Pago confirmado en Stripe y existencia verificada');
  await approve.click();
  await expect(
    region.getByText(`El pedido ${E2E_ORDER} quedó «Pagado»`, { exact: false })
  ).toBeVisible();
  // Only the notice's own close button is left.
  await expect(region.getByRole('button')).toHaveCount(1);
  await expect(
    region.getByRole('button', { name: 'Cerrar aviso' })
  ).toBeVisible();
  // Paid now, the fulfillment offers its first step.
  await expect(
    page.getByRole('button', { name: 'Empezar a preparar' })
  ).toBeVisible();
});

test('the owner prepares the refund of an order in review once (FC 086 T2.6)', async ({
  page,
}) => {
  await mockAccountApi(page, {
    signedIn: 'owner',
    orderStatus: 'NEEDS_REVIEW',
  });
  await goTo(page, `/cuenta/panel/${E2E_ORDER}/`);
  const region = page.getByRole('region', { name: 'Resolver revisión' });
  await region.getByLabel('Nota operativa').fill('El cliente pidió su dinero');
  await region.getByRole('button', { name: 'Preparar reembolso' }).click();
  await expect(
    region.getByText(/preparado en Devoluciones \(#9\)/)
  ).toBeVisible();
  await region.getByRole('button', { name: 'Preparar reembolso' }).click();
  await expect(
    region.getByText(/ya tiene un reembolso preparado/)
  ).toBeVisible();
});

test('staff who only read orders see no resolution of a review (FC 086 T2.6)', async ({
  page,
}) => {
  await mockAccountApi(page, {
    signedIn: 'staff',
    orderStatus: 'NEEDS_REVIEW',
  });
  await goTo(page, `/cuenta/panel/${E2E_ORDER}/`);
  await expect(page.getByText(`Pedido ${E2E_ORDER}`)).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'Resolver revisión' })
  ).toHaveCount(0);
});
