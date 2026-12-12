import { expect, type Page } from '@playwright/test';
import { test } from './support/test';
import { mockAccountApi } from './support/accountApi';

/**
 * FC 089 F1 · An administrator shapes the roles of support below it, in a real browser (T2.5):
 * it creates a role from a template made of permissions it holds, always assignable by
 * administrators, edits only the columns of the matrix within its reach and the rows it may give,
 * and gives the new role to a person of the staff. The owner, the administrators and the roles
 * only the owner gives stay out of its reach, and a refusal of the API reads in plain words. The
 * English console reads its own words.
 */

/** Opens the panel of users and roles as the administrator, the way the area routes without reloading. */
async function openPanel(page: Page, home: string, address: string) {
  await mockAccountApi(page, { signedIn: 'admin' });
  await page.goto(home);
  await expect(
    page.getByRole('main').getByText(/^(Hola|Hello), /)
  ).toBeVisible();
  await page.evaluate((target) => {
    globalThis.history.pushState(null, '', target);
    globalThis.dispatchEvent(new PopStateEvent('popstate'));
  }, address);
}

test('an administrator creates a role of support, edits its permissions and gives it to a person (FC 089 T1.1–T1.3, T2.5)', async ({
  page,
}) => {
  const writes: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith('/v1/admin/') && request.method() !== 'GET') {
      const key = request.headers()['idempotency-key'] ? 'key' : 'no key';
      writes.push(`${request.method()} ${path} ${key}`);
    }
  });
  await openPanel(page, '/cuenta/', '/cuenta/usuarios/');
  const main = page.getByRole('main');
  await main.getByRole('tab', { name: 'Roles' }).click();
  await expect(
    main.getByText(/^Como administrador puedes crear y editar roles de apoyo/)
  ).toBeVisible();
  await expect(
    main.getByText('Siempre asignable por administradores')
  ).toBeVisible();
  const roles = main.getByRole('table', { name: 'Roles de la tienda' });
  /**
   * The row of a role, by its identifier. By its text, not by the name of the cell: on a phone the
   * row is a card whose cells are also named by their column (FC 103 F1).
   */
  const row = (id: string) =>
    roles.getByRole('row').filter({ has: page.getByText(id, { exact: true }) });
  await expect(row('admin').getByRole('cell').last()).toHaveText(
    'Solo el dueño'
  );
  await expect(row('owner')).toContainText('Del sistema: no se edita');
  await expect(
    main.getByRole('button', { name: 'Atención al cliente' })
  ).toHaveCount(0);

  await main.getByRole('button', { name: 'Bodeguero' }).click();
  await main.getByRole('button', { name: 'Crear rol' }).click();
  await expect(
    main.getByText('Listo. Creamos el rol Bodeguero.')
  ).toBeVisible();
  await expect(row('warehouse')).toContainText(
    'El dueño y los administradores'
  );

  await main.getByRole('tab', { name: 'Permisos' }).click();
  await expect(
    main.getByText(/^Solo puedes editar columnas de roles de apoyo asignables/)
  ).toBeVisible();
  const cell = (permission: string, role: string) =>
    main.getByRole('checkbox', { name: `${permission}: ${role}` });
  await expect(
    cell('Preparar, enviar y entregar pedidos', 'Administrador')
  ).toBeDisabled();
  await expect(
    cell('Invitar y gestionar al personal', 'Bodeguero')
  ).toBeDisabled();
  const operate = cell('Preparar, enviar y entregar pedidos', 'Bodeguero');
  await expect(operate).toBeChecked();
  await operate.uncheck();
  await main.getByRole('button', { name: 'Guardar cambios' }).click();
  await main.getByRole('button', { name: 'Confirmar y guardar' }).click();
  await expect(main.getByText('Matriz guardada.')).toBeVisible();
  await expect(operate).not.toBeChecked();

  await main.getByRole('tab', { name: 'Personal' }).click();
  await main.getByLabel('Nombre', { exact: true }).fill('Leo Bodega');
  await main.getByLabel('Correo', { exact: true }).fill('leo@example.test');
  const invite = main.locator('form').filter({ hasText: 'Enviar invitación' });
  await expect(invite.getByLabel('Administrador')).toHaveCount(0);
  await invite.getByLabel('Bodeguero').check();
  await main
    .getByRole('button', { name: 'Enviar invitación', exact: true })
    .click();
  await expect(
    main.getByText(
      'Listo. Invitamos a Leo Bodega (leo@example.test) con los roles: Bodeguero. El enlace dura 24 horas.'
    )
  ).toBeVisible();
  expect(writes).toEqual([
    'POST /v1/admin/roles key',
    'PATCH /v1/admin/roles/warehouse key',
    'POST /v1/admin/users key',
  ]);
});

test('a refusal of the API reads in plain words (FC 089 T2.5)', async ({
  page,
}) => {
  await openPanel(page, '/cuenta/', '/cuenta/usuarios/');
  // The owner took the Vendedor out of the administrators' reach meanwhile.
  await page.route('**/v1/admin/roles/staff_orders', (route) =>
    route.request().method() === 'PATCH'
      ? route.fulfill({
          status: 403,
          contentType: 'application/problem+json',
          headers: {
            'access-control-allow-origin': 'http://localhost:3100',
            'access-control-allow-credentials': 'true',
          },
          body: JSON.stringify({
            status: 403,
            detail: 'ADMIN_SCOPE_FORBIDDEN',
          }),
        })
      : route.fallback()
  );
  const main = page.getByRole('main');
  await main.getByRole('tab', { name: 'Roles' }).click();
  await main.getByRole('button', { name: 'Desactivar: Vendedor' }).click();
  await expect(
    main.getByText(
      'Como administrador solo puedes gestionar roles de apoyo asignables; no puedes tocar el rol de Dueño, Administrador ni roles reservados.'
    )
  ).toBeVisible();
});

test('the English console reads its own words (FC 089 T2.5)', async ({
  page,
}) => {
  await openPanel(page, '/en/account/', '/en/account/usuarios/');
  const main = page.getByRole('main');
  await main.getByRole('tab', { name: 'Roles' }).click();
  await expect(
    main.getByText(/^As an administrator you can create and edit support roles/)
  ).toBeVisible();
  await expect(
    main.getByText('Always assignable by administrators')
  ).toBeVisible();
});
