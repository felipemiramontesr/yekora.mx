// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getMessages, type Locale } from '@/app/i18n';
import { AccountAdminHub } from './AccountAdminHub';

afterEach(cleanup);

const none = { roles: ['customer'], permissions: ['account:self'] };
const show = (
  user: { roles: string[]; permissions: string[] },
  locale: Locale = 'es-MX',
  onNavigate = vi.fn(),
  onPreload = vi.fn()
) => {
  render(
    <AccountAdminHub
      user={user}
      area={locale === 'en' ? '/en/account/' : '/cuenta/'}
      texts={getMessages(locale).account.adminHub}
      onNavigate={onNavigate}
      onPreload={onPreload}
    />
  );
  return onNavigate;
};
const texts = getMessages('es-MX').account.adminHub;
const names = () =>
  screen.queryAllByRole('link').map((link) => link.textContent ?? '');

describe('administration hub (FC 052 T1.1, T2.4)', () => {
  it('shows a card for each console the account may open, with what it is for', () => {
    show({
      roles: ['owner'],
      permissions: [
        'account:self',
        'orders:read',
        'catalog:write',
        'shipping:manage',
        'returns:view',
        'sellers:manage',
        'pos:sell',
        'invoices:read',
        'inventory:read',
        'pricing:read',
        'crm:read',
        'campaigns:read',
        'reviews:moderate',
        'orders:retention',
        'mail:templates',
        'users:manage',
        'locations:manage',
      ],
    });
    expect(screen.getByRole('heading', { name: texts.title })).toBeTruthy();
    expect(screen.getByText(texts.intro)).toBeTruthy();
    for (const card of Object.values(texts.cards)) {
      expect(screen.getByText(card.name)).toBeTruthy();
      expect(screen.getByText(card.description)).toBeTruthy();
    }
    expect(screen.getAllByText(texts.open)).toHaveLength(16);
  });

  it.each([
    ['nothing', none, []],
    ['orders:read', { ...none, permissions: ['orders:read'] }, ['Pedidos']],
    [
      'catalog:write',
      { ...none, permissions: ['catalog:write'] },
      ['Productos'],
    ],
    [
      'shipping:manage',
      { ...none, permissions: ['shipping:manage'] },
      ['Envíos'],
    ],
    [
      'inventory:read',
      { ...none, permissions: ['inventory:read'] },
      ['Inventario y Kardex'],
    ],
    [
      'pricing:read',
      { ...none, permissions: ['pricing:read'] },
      ['Precios y promociones'],
    ],
    ['crm:read', { ...none, permissions: ['crm:read'] }, ['Clientes (CRM)']],
    [
      'campaigns:read',
      { ...none, permissions: ['campaigns:read'] },
      ['Campañas de correo'],
    ],
    [
      'reviews:moderate',
      { ...none, permissions: ['reviews:moderate'] },
      ['Reseñas'],
    ],
    [
      'orders:retention',
      { ...none, permissions: ['orders:retention'] },
      ['Retención de pedidos'],
    ],
    [
      'mail:templates',
      { ...none, permissions: ['mail:templates'] },
      ['Correos de la tienda'],
    ],
    [
      'users:manage',
      { ...none, permissions: ['users:manage'] },
      ['Operación de la tienda'],
    ],
    [
      'locations:manage',
      { ...none, permissions: ['locations:manage'] },
      ['Tiendas'],
    ],
    ['pos:sell', { ...none, permissions: ['pos:sell'] }, ['Punto de venta']],
    ['pos:shift', { ...none, permissions: ['pos:shift'] }, ['Punto de venta']],
    [
      'returns:view',
      { ...none, permissions: ['returns:view'] },
      ['Devoluciones'],
    ],
    [
      'invoices:read',
      { ...none, permissions: ['invoices:read'] },
      ['Facturación'],
    ],
    [
      'sellers:manage',
      { roles: ['admin'], permissions: ['sellers:manage'] },
      ['Usuarios, roles y permisos'],
    ],
  ])(
    'shows, for %s, only the cards that privilege grants',
    (_case, user, shown) => {
      show(user);
      const found = names();
      expect(found).toHaveLength(shown.length);
      shown.forEach((name, index) => expect(found[index]).toContain(name));
      for (const absent of [
        'Pedidos',
        'Productos',
        'Envíos',
        'Devoluciones',
        'Punto de venta',
        'Facturación',
        'Usuarios, roles y permisos',
      ]) {
        if (!shown.includes(absent)) {
          expect(found.some((text) => text.startsWith(absent))).toBe(false);
        }
      }
    }
  );

  it('opens a console by its own address in the area, without reloading, and in English too', () => {
    const open = show(
      {
        roles: ['owner'],
        permissions: [
          'orders:read',
          'catalog:write',
          'shipping:manage',
          'returns:view',
          'sellers:manage',
        ],
      },
      'en'
    );
    const links = screen.getAllByRole('link');
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/en/account/panel/',
      '/en/account/catalogo/',
      '/en/account/envios/',
      '/en/account/devoluciones/',
      '/en/account/usuarios/',
    ]);
    // Each click is a navigation of the area, never a reload of the page.
    expect(fireEvent.click(links[1])).toBe(false);
    expect(open).toHaveBeenCalledWith({
      tab: 'catalog',
      orderNumber: null,
      section: null,
    });
    fireEvent.click(links[2]);
    expect(open).toHaveBeenLastCalledWith({
      tab: 'shipping',
      orderNumber: null,
      section: null,
    });
    fireEvent.click(links[3]);
    expect(open).toHaveBeenLastCalledWith({
      tab: 'returns',
      orderNumber: null,
      section: null,
    });
    fireEvent.click(links[4]);
    expect(open).toHaveBeenLastCalledWith({
      tab: 'users',
      orderNumber: null,
      section: null,
    });
  });

  it('asks for the chunk of a console when the pointer or the focus reaches its card (FC 103 T2.2)', () => {
    const preload = vi.fn();
    show(
      { roles: ['admin'], permissions: ['catalog:write', 'returns:view'] },
      'es-MX',
      vi.fn(),
      preload
    );
    const [products, returns] = screen.getAllByRole('link');
    fireEvent.mouseEnter(products);
    expect(preload).toHaveBeenLastCalledWith('catalog');
    fireEvent.focus(returns);
    expect(preload).toHaveBeenLastCalledWith('returns');
    expect(preload).toHaveBeenCalledTimes(2);
  });
});
