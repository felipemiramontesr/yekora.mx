// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@/app/i18n';
import { signOutFromHeader } from '@/lib/account/headerSession';
import { ACCOUNT_NAVIGATION_EVENT } from '@/lib/account/scrollManager';
import { forgetDevice } from '@/lib/api/accountClient';
import { AccountMenu } from './AccountMenu';
import { HeaderOrdersLink } from './HeaderOrdersLink';
import { useHeaderAccount } from './useHeaderAccount';

let pathname: string | null = '/cuenta/';
vi.mock('next/navigation', () => ({ usePathname: () => pathname }));
// The router of the site is not here: a link is an anchor, and what matters is who takes its click.
vi.mock('next/link', () => ({
  default: ({
    prefetch,
    ...rest
  }: ComponentProps<'a'> & { prefetch?: boolean }) => (
    <a data-prefetch={prefetch} {...rest} />
  ),
}));
vi.mock('./useHeaderAccount', () => ({ useHeaderAccount: vi.fn() }));
vi.mock('@/lib/account/headerSession', () => ({ signOutFromHeader: vi.fn() }));
vi.mock('@/lib/api/accountClient', () => ({ forgetDevice: vi.fn() }));

const account = vi.mocked(useHeaderAccount);
const leave = vi.mocked(signOutFromHeader);
const forget = vi.mocked(forgetDevice);
const messages = getMessages('es-MX');
const BUYER = {
  id: 'b0000000-0000-4000-8000-000000000001',
  email: 'ana@example.test',
  fullName: 'Ana Flores Baca',
  roles: ['customer'],
  permissions: ['account:self'],
  postalCode: '98000',
};

const renderMenu = () =>
  render(
    <AccountMenu
      locale="es-MX"
      area="/cuenta/"
      messages={messages.header}
      dashboard={messages.account.dashboard}
      languageMessages={messages.languageSwitcher}
    />
  );

beforeEach(() => {
  pathname = '/cuenta/';
  leave.mockResolvedValue(undefined);
  forget.mockResolvedValue({ ok: true, data: null } as never);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('account menu of the header (FC 047 T1.1, T2.4)', () => {
  it('offers a visitor «Entrar», «Crear cuenta» and the language, and no session actions', () => {
    account.mockReturnValue({ firstName: null, user: null });
    renderMenu();
    // The name of the trigger is its own text: «Entrar» and «Mi cuenta».
    expect(document.querySelector('summary')?.textContent).toBe(
      'EntrarMi cuenta'
    );
    // «Entrar» is a visitor's word: the stylesheet hides it for whoever holds a session hint (FC 053).
    expect(document.querySelector('summary [data-visitor]')?.textContent).toBe(
      'Entrar'
    );
    expect(
      screen.getByRole('link', { name: 'Entrar' }).getAttribute('href')
    ).toBe('/cuenta/');
    expect(
      screen.getByRole('link', { name: 'Crear cuenta' }).getAttribute('href')
    ).toBe('/cuenta/?action=register');
    expect(screen.getByRole('link', { name: 'ES, Español' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Salir' })).toBeNull();
    // FC 134 T1.3: the orders and returns come first, only while the bar does not show them.
    const [first] = screen.getAllByRole('link');
    expect(first.textContent).toBe('Devoluciones y pedidos');
    expect(first.getAttribute('href')).toBe('/cuenta/');
    expect(first.getAttribute('aria-current')).toBeNull();
    expect(first.parentElement?.className).toBe('lg:hidden');
  });

  it('greets by first name and, until the API confirms the account, offers only the orders', () => {
    account.mockReturnValue({ firstName: 'Ana', user: null });
    renderMenu();
    expect(document.querySelector('summary')?.textContent).toBe(
      'Hola, AnaMi cuenta'
    );
    const nav = screen.getByRole('navigation', { name: 'Mi cuenta' });
    expect(
      within(nav)
        .getAllByRole('link')
        .map((link) => link.textContent)
    ).toEqual(['Devoluciones y pedidos']);
    expect(screen.getByText('Ana')).toBeTruthy();
  });

  it('offers a buyer their orders, marks the page they are on, and never shows the e-mail', () => {
    account.mockReturnValue({ firstName: 'Ana', user: BUYER });
    renderMenu();
    const orders = screen.getByRole('link', { name: 'Devoluciones y pedidos' });
    expect(orders.getAttribute('aria-current')).toBe('page');
    expect(orders.parentElement?.className).toBe('lg:hidden');
    expect(screen.getByText('Ana Flores Baca')).toBeTruthy();
    expect(screen.queryByText(/example\.test/)).toBeNull();
    expect(screen.queryByText('Owner')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Catálogo' })).toBeNull();
  });

  it('marks the open section, and no longer the orders', () => {
    account.mockReturnValue({ firstName: 'Ana', user: BUYER });
    renderMenu();
    pathname = screen
      .getByRole('link', { name: 'Métodos de pago' })
      .getAttribute('href');
    cleanup();
    renderMenu();
    const marked = screen
      .getAllByRole('link')
      .filter((link) => link.getAttribute('aria-current') === 'page');
    expect(marked.map((link) => link.textContent)).toContain('Métodos de pago');
    expect(marked.map((link) => link.textContent)).not.toContain(
      'Devoluciones y pedidos'
    );
  });

  it('offers the sections of an owner by permission and role, with the badge', () => {
    pathname = null;
    account.mockReturnValue({
      firstName: 'Ana',
      user: {
        ...BUYER,
        roles: ['owner'],
        permissions: ['orders:read', 'catalog:write'],
      },
    });
    renderMenu();
    const nav = screen.getByRole('navigation', { name: 'Mi cuenta' });
    expect(
      within(nav)
        .getAllByRole('link')
        .map((link) => link.textContent)
    ).toEqual([
      'Devoluciones y pedidos',
      'Lista de deseos',
      'Mi información',
      'Métodos de pago',
      'Administración',
    ]);
    expect(
      within(nav)
        .getByRole('link', { name: 'Administración' })
        .getAttribute('href')
    ).toBe('/cuenta/administracion/');
    expect(screen.getByText('Owner')).toBeTruthy();
    expect(
      screen
        .getByRole('link', { name: 'Devoluciones y pedidos' })
        .getAttribute('aria-current')
    ).toBeNull();
  });

  it('signs out through the header session, with its busy state', async () => {
    account.mockReturnValue({ firstName: 'Ana', user: BUYER });
    let finish!: () => void;
    leave.mockReturnValueOnce(
      new Promise<void>((resolve) => (finish = resolve))
    );
    renderMenu();
    fireEvent.click(screen.getByRole('button', { name: 'Salir' }));
    const busy = screen.getByRole('button', {
      name: messages.account.dashboard.signingOut,
    });
    expect((busy as HTMLButtonElement).disabled).toBe(true);
    expect(
      (
        screen.getByRole('button', {
          name: messages.account.dashboard.forgetDevice,
        }) as HTMLButtonElement
      ).disabled
    ).toBe(true);
    await act(async () => finish());
    expect(leave).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Salir' })).toBeTruthy();
  });

  it('draws both actions like the other rows, readable on petroleo, and leaves the language to the strip from xl up (FC 133, FC 134 T1.5)', () => {
    account.mockReturnValue({ firstName: 'Ana', user: BUYER });
    renderMenu();
    for (const name of [messages.account.dashboard.forgetDevice, 'Salir']) {
      const button = screen.getByRole('button', { name });
      expect(button.className).toContain('text-marfil hover:bg-marfil/10');
      expect(button.className).toContain('text-sm');
      expect(button.className).toContain('!justify-start text-left');
      expect(button.className).not.toContain('truncate');
      expect(button.querySelector('svg.shrink-0')).toBeTruthy();
    }
    expect(
      screen.getByRole('navigation', { name: 'Idioma' }).parentElement
        ?.className
    ).toContain('xl:hidden');
    expect(screen.getByText('Hola, Ana').className).toContain(
      'xl:max-w-[8rem]'
    );
  });

  it('forgets this device and says so, or says it could not', async () => {
    account.mockReturnValue({ firstName: 'Ana', user: BUYER });
    renderMenu();
    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', {
          name: messages.account.dashboard.forgetDevice,
        })
      );
    });
    expect(screen.getByRole('status').textContent).toBe(
      messages.account.dashboard.deviceForgotten
    );
    forget.mockResolvedValueOnce({ ok: false, reason: 'offline' } as never);
    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', {
          name: messages.account.dashboard.forgetDevice,
        })
      );
    });
    expect(screen.getByRole('status').textContent).toBe(
      messages.header.accountMenu.deviceFailed
    );
  });

  it('changes the view inside the area without reloading it: it pushes the address and tells the area, never by a synthetic popstate (FC 103 T1.1)', () => {
    account.mockReturnValue({
      firstName: 'Ana',
      user: { ...BUYER, permissions: ['orders:read'] },
    });
    const told = vi.fn();
    const back = vi.fn();
    globalThis.addEventListener(ACCOUNT_NAVIGATION_EVENT, told);
    globalThis.addEventListener('popstate', back);
    const push = vi.spyOn(globalThis.history, 'pushState');
    renderMenu();
    const panel = screen.getByRole('link', { name: 'Administración' });
    expect(fireEvent.click(panel)).toBe(false);
    expect(push).toHaveBeenCalledWith(null, '', '/cuenta/administracion/');
    expect(told).toHaveBeenCalledTimes(1);
    expect(back).not.toHaveBeenCalled();
    globalThis.removeEventListener(ACCOUNT_NAVIGATION_EVENT, told);
    globalThis.removeEventListener('popstate', back);
    push.mockRestore();
  });

  it('is an ordinary navigation outside the area, and with a modifier key or another button', () => {
    account.mockReturnValue({
      firstName: 'Ana',
      user: { ...BUYER, permissions: ['orders:read'] },
    });
    const push = vi.spyOn(globalThis.history, 'pushState');
    pathname = '/catalogo/';
    renderMenu();
    expect(
      fireEvent.click(screen.getByRole('link', { name: 'Administración' }))
    ).toBe(true);
    cleanup();
    pathname = '/cuenta/';
    renderMenu();
    const panel = screen.getByRole('link', { name: 'Administración' });
    expect(fireEvent.click(panel, { ctrlKey: true })).toBe(true);
    expect(fireEvent.click(panel, { shiftKey: true })).toBe(true);
    expect(fireEvent.click(panel, { button: 1 })).toBe(true);
    expect(push).not.toHaveBeenCalled();
    push.mockRestore();
  });

  it.each([
    [[], [], false],
    [['orders:read'], [], true],
    [['catalog:write'], [], true],
    [[], ['owner'], false],
    [['sellers:manage'], ['admin'], true],
    [['orders:read', 'catalog:write'], [], true],
    [['orders:read'], ['owner'], true],
    [['catalog:write'], ['owner'], true],
    [['orders:read', 'catalog:write'], ['owner'], true],
  ])(
    'offers «Administración» only to whoever may open a console: orders %j, roles %j → %s (FC 052 T1.1)',
    (permissions, roles, offered) => {
      account.mockReturnValue({
        firstName: 'Ana',
        user: {
          ...BUYER,
          roles: ['customer', ...roles],
          permissions: ['account:self', ...permissions],
        },
      });
      renderMenu();
      const nav = screen.getByRole('navigation', { name: 'Mi cuenta' });
      const names = within(nav)
        .getAllByRole('link')
        .map((link) => link.textContent);
      expect(names).toEqual(
        offered
          ? [
              'Devoluciones y pedidos',
              'Lista de deseos',
              'Mi información',
              'Métodos de pago',
              'Administración',
            ]
          : [
              'Devoluciones y pedidos',
              'Lista de deseos',
              'Mi información',
              'Métodos de pago',
            ]
      );
      // The consoles are no longer entries of the menu (FC 052 T1.1).
      for (const gone of [
        'Panel: pedidos',
        'Catálogo',
        'Usuarios, roles y permisos',
      ]) {
        expect(within(nav).queryByRole('link', { name: gone })).toBeNull();
      }
    }
  );

  it('opens the sign-up form and the orders from inside the area too', () => {
    account.mockReturnValue({ firstName: null, user: null });
    const push = vi.spyOn(globalThis.history, 'pushState');
    renderMenu();
    expect(
      fireEvent.click(screen.getByRole('link', { name: 'Crear cuenta' }))
    ).toBe(false);
    expect(push).toHaveBeenCalledWith(null, '', '/cuenta/?action=register');
    expect(fireEvent.click(screen.getByRole('link', { name: 'Entrar' }))).toBe(
      false
    );
    expect(push).toHaveBeenLastCalledWith(null, '', '/cuenta/');
    const orders = screen.getByRole('link', { name: 'Devoluciones y pedidos' });
    expect(fireEvent.click(orders)).toBe(false);
    expect(push).toHaveBeenCalledTimes(3);
    push.mockRestore();
  });
});

describe('«Devoluciones y pedidos» of the bar (FC 134 T1.2)', () => {
  const link = () => {
    render(
      <HeaderOrdersLink area="/cuenta/" messages={messages.header.ordersLink} />
    );
    return screen.getByRole('link', { name: 'Devoluciones y pedidos' });
  };

  it('is drawn only from lg up and changes the view when the person is already in the area', () => {
    pathname = '/cuenta/seguridad/';
    const push = vi.spyOn(globalThis.history, 'pushState');
    const orders = link();
    expect(orders.className).toContain('hidden');
    expect(orders.className).toContain('lg:inline-flex');
    expect(fireEvent.click(orders)).toBe(false);
    expect(push).toHaveBeenCalledWith(null, '', '/cuenta/');
    push.mockRestore();
  });

  it('is an ordinary link from any other page', () => {
    pathname = '/catalogo/';
    const push = vi.spyOn(globalThis.history, 'pushState');
    const orders = link();
    expect(orders.getAttribute('href')).toBe('/cuenta/');
    expect(fireEvent.click(orders)).toBe(true);
    expect(push).not.toHaveBeenCalled();
    push.mockRestore();
  });
});
