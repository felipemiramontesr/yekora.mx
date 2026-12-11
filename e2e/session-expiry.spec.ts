import AxeBuilder from '@axe-core/playwright';
import { expect } from '@playwright/test';
import { test } from './support/test';
import { expireE2eSession, mockAccountApi } from './support/accountApi';

/**
 * FC 101 F1 · A session that ends inside the panel, in a real browser (T2.3): the console goes
 * away at once, the address leaves the inside of the area, the header forgets the person, a
 * notice says what happened, and neither Back nor the address of a console brings it again.
 */

test('a session that ends inside a console puts the person out, and no address brings the console back (FC 101 T1.2, T2.3)', async ({
  page,
}) => {
  await mockAccountApi(page, { signedIn: 'owner' });
  await page.goto('/cuenta/');
  const main = page.getByRole('main');
  await expect(main.getByText('Hola, GrayMan')).toBeVisible();
  const header = page.getByRole('banner');
  await header.locator('summary').click();
  await header.getByRole('link', { name: 'Administración' }).click();
  await main.getByRole('link', { name: /^Usuarios, roles y permisos/ }).click();
  await expect(page).toHaveURL(/\/cuenta\/usuarios\/$/);
  await expect(
    main.getByRole('button', { name: 'Desactivar: Zoe E2E' })
  ).toBeVisible();

  await expireE2eSession(page);
  await main.getByRole('button', { name: 'Desactivar: Zoe E2E' }).click();

  await expect(main.getByRole('alert')).toHaveText(
    'Tu sesión terminó. Vuelve a entrar y repite el último cambio si estabas editando.'
  );
  await expect(page).toHaveURL(/\/cuenta\/$/);
  await expect(main.getByRole('heading', { name: 'Entrar' })).toBeVisible();
  await expect(main.getByText('Personal de la tienda')).toHaveCount(0);
  await expect(header).not.toContainText('GrayMan');
  expect(
    await page.evaluate(() =>
      localStorage.getItem('yekora_session_first_name_v1')
    )
  ).toBeNull();
  expect(
    (
      await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze()
    ).violations.map((found) => found.id)
  ).toEqual([]);

  // Back leaves the inside page at once, and a new visit opens the sign-in form quietly. (The
  // address of a console opened directly needs Apache's fallback, absent here: account.test.tsx.)
  await page.goBack();
  await expect(page).toHaveURL(/\/cuenta\/$/);
  await expect(main.getByRole('heading', { name: 'Entrar' })).toBeVisible();
  await expect(main.getByText('Personal de la tienda')).toHaveCount(0);
  await page.goto('/cuenta/');
  await expect(main.getByRole('heading', { name: 'Entrar' })).toBeVisible();
  await expect(main.getByRole('alert')).toHaveCount(0);
});
