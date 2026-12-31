import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { test } from './support/test';
import { mockAccountApi, openAccountPath } from './support/accountApi';

/** Opens the till with $500 from «Punto de venta». */
async function openTill(page: Page) {
  await page.goto('/cuenta/');
  await openAccountPath(page, '/cuenta/pos/');
  const open = page.getByRole('form', { name: 'La caja está cerrada' });
  await open.getByLabel('¿Con cuánto efectivo abres? (MXN)').fill('500');
  await open.getByRole('button', { name: 'Abrir turno' }).click();
  await expect(page.getByText(/Caja abierta · desde/)).toBeVisible();
}

/**
 * FC 076 F4 · The point of sale in a real browser, against the emulated account API
 * (e2e/support/accountApi.ts): the owner opens the till, finds a product, charges it in cash with
 * its change, prints the receipt, and closes with a blind count that needs a note when it differs.
 */
test('the owner opens the till, sells for cash, sees the receipt and closes with a blind count (FC 076)', async ({
  page,
}) => {
  await mockAccountApi(page, { signedIn: 'owner' });
  await openTill(page);

  const search = page.getByRole('form', { name: 'Buscar producto' });
  await search.getByRole('button', { name: 'Buscar' }).click();
  await page.getByRole('button', { name: 'Agregar: E2E-0001' }).click();
  const charge = page.getByRole('form', { name: 'Cobrar' });
  await charge.getByLabel('Recibido (MXN)').fill('1200');
  await expect(charge.getByText(/Cambio: \$40\.00 MXN/)).toBeVisible();
  await charge.getByRole('button', { name: 'Registrar venta' }).click();
  await expect(
    page.getByText(/La venta YEK-2026-E2E00001 quedó registrada/)
  ).toBeVisible();
  await page.getByRole('button', { name: 'Ver comprobante' }).click();
  await expect(page.getByText('No es comprobante fiscal')).toBeVisible();

  await page.getByRole('button', { name: 'Nueva venta' }).click();
  await expect(search.getByRole('textbox')).toBeFocused();

  await page.getByRole('tab', { name: 'Cerrar caja' }).click();
  const close = page.getByRole('form', { name: 'Cerrar el turno' });
  await close.getByLabel('Efectivo contado (MXN)').fill('1650');
  await close.getByRole('button', { name: 'Cerrar turno' }).click();
  await expect(
    close.getByText(/nota de al menos 10 letras/).last()
  ).toBeVisible();
  await close
    .getByLabel('Nota de la diferencia (si la hay)')
    .fill('Faltó cambio de una venta');
  await close.getByRole('button', { name: 'Cerrar turno' }).click();
  await expect(page.getByText(/El turno quedó cerrado/)).toBeVisible();
  await expect(
    page.getByRole('form', { name: 'La caja está cerrada' })
  ).toBeVisible();
});

test('the three parts fit a phone, work with the keyboard and meet WCAG 2.1 AA (FC 146 T2.4)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await mockAccountApi(page, { signedIn: 'owner', pendingCashReturns: 2 });
  await openTill(page);
  const sound = async () => {
    const { violations } = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(
      violations.map((found) => ({
        rule: found.id,
        targets: found.nodes.slice(0, 3).map((node) => node.target.join(' ')),
      }))
    ).toEqual([]);
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth
      )
    ).toBeLessThanOrEqual(0);
  };
  const part = (name: string) => page.getByRole('tab', { name });
  for (const name of ['Vender', 'Efectivo', 'Cerrar caja']) {
    const box = await part(name).boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(44);
    expect(box?.height).toBeGreaterThanOrEqual(44);
  }

  // A half-made sale waits while the parts change.
  await page
    .getByRole('form', { name: 'Buscar producto' })
    .getByRole('button', { name: 'Buscar' })
    .click();
  await page.getByRole('button', { name: 'Agregar: E2E-0001' }).click();
  await sound();
  await part('Vender').press('ArrowRight');
  await expect(part('Efectivo')).toBeFocused();
  await expect(part('Efectivo')).toHaveAttribute('aria-selected', 'true');
  await sound();
  await part('Efectivo').press('End');
  await expect(part('Cerrar caja')).toBeFocused();

  // The closing says what is unfinished, and asks to accept it.
  const close = page.getByRole('form', { name: 'Cerrar el turno' });
  await expect(page.getByText(/Tienes una venta a medias/)).toBeVisible();
  await expect(
    page.getByText(/Hay 2 devoluciones en efectivo sin terminar/)
  ).toBeVisible();
  await sound();
  await close.getByLabel('Efectivo contado (MXN)').fill('500');
  await close.getByRole('button', { name: 'Cerrar turno' }).click();
  await expect(page.getByText(/Marca la casilla del aviso/)).toBeVisible();
  await part('Cerrar caja').press('Home');
  await expect(page.getByRole('form', { name: 'Cobrar' })).toBeVisible();
  await part('Vender').press('ArrowLeft');
  await expect(close.getByLabel('Efectivo contado (MXN)')).toHaveValue('500');
  await close.getByLabel(/Entiendo y quiero cerrar la caja/).check();
  await close.getByRole('button', { name: 'Cerrar turno' }).click();
  await expect(page.getByText(/El turno quedó cerrado/)).toBeVisible();
});
