import { describe, expect, it } from 'vitest';
import { adminCardsOf, canOpen, isOwner, sectionsOf } from './sections';

describe('sections of the account area (FC 044 T1.4, FC 047)', () => {
  it('offers a buyer their orders and their data', () => {
    expect(
      sectionsOf({ roles: ['customer'], permissions: ['account:self'] })
    ).toEqual(['orders', 'wishlist', 'profile', 'payment-methods']);
  });

  it('adds the panel and the catalog by permission, in order', () => {
    expect(
      sectionsOf({
        roles: ['staff_orders'],
        permissions: ['catalog:write', 'orders:read'],
      })
    ).toEqual(['orders', 'wishlist', 'profile', 'payment-methods', 'admin']);
  });

  it('offers the panel of users to whoever holds sellers:manage, never by role alone (FC 072)', () => {
    expect(
      sectionsOf({ roles: ['owner'], permissions: ['sellers:manage'] })
    ).toEqual(['orders', 'wishlist', 'profile', 'payment-methods', 'admin']);
    expect(sectionsOf({ roles: ['owner'], permissions: [] })).toEqual([
      'orders',
      'wishlist',
      'profile',
      'payment-methods',
    ]);
    expect(
      sectionsOf({ roles: ['admin'], permissions: ['admins:write'] })
    ).toEqual(['orders', 'wishlist', 'profile', 'payment-methods']);
    expect(isOwner({ roles: ['owner'] })).toBe(true);
    expect(isOwner({ roles: ['admin'] })).toBe(false);
  });

  it('opens a console by its own privilege, whether or not the menu lists it (FC 052)', () => {
    const staff = { roles: ['staff_orders'], permissions: ['orders:read'] };
    expect(canOpen(staff, 'panel')).toBe(true);
    expect(canOpen(staff, 'catalog')).toBe(false);
    expect(canOpen(staff, 'users')).toBe(false);
    expect(canOpen(staff, 'admin')).toBe(true);
    const buyer = { roles: ['customer'], permissions: ['account:self'] };
    for (const section of [
      'panel',
      'catalog',
      'shipping',
      'returns',
      'users',
      'admin',
    ] as const) {
      expect(canOpen(buyer, section)).toBe(false);
    }
    expect(canOpen(buyer, 'orders')).toBe(true);
    expect(canOpen(buyer, 'profile')).toBe(true);
    expect(canOpen(buyer, 'payment-methods')).toBe(true);
    expect(canOpen(buyer, 'wishlist')).toBe(true);
    expect(canOpen(buyer, 'reviews')).toBe(true);
    expect(canOpen(buyer, 'moderation')).toBe(false);
    const moderator = { roles: ['admin'], permissions: ['reviews:moderate'] };
    expect(canOpen(moderator, 'moderation')).toBe(true);
    expect(canOpen(moderator, 'admin')).toBe(true);
    // FC 095: the retention console opens with `orders:retention` and with nothing else.
    expect(canOpen(buyer, 'retention')).toBe(false);
    expect(canOpen(moderator, 'retention')).toBe(false);
    const owner = { roles: ['owner'], permissions: ['orders:retention'] };
    expect(canOpen(owner, 'retention')).toBe(true);
    expect(canOpen(owner, 'admin')).toBe(true);
    // FC 099: the operations console opens with `users:manage` (the owner and the administrators).
    expect(canOpen(buyer, 'operations')).toBe(false);
    expect(canOpen(moderator, 'operations')).toBe(false);
    const operator = { roles: ['admin'], permissions: ['users:manage'] };
    expect(canOpen(operator, 'operations')).toBe(true);
    expect(canOpen(operator, 'admin')).toBe(true);
    // FC 131: the stores open with `locations:manage` and with nothing else.
    expect(canOpen(buyer, 'locations')).toBe(false);
    expect(canOpen(operator, 'locations')).toBe(false);
    const keeper = { roles: ['admin'], permissions: ['locations:manage'] };
    expect(canOpen(keeper, 'locations')).toBe(true);
    expect(canOpen(keeper, 'admin')).toBe(true);
    // FC 102: the mail panel opens with `mail:templates` (the owner and the administrators).
    expect(canOpen(buyer, 'mail-templates')).toBe(false);
    expect(canOpen(operator, 'mail-templates')).toBe(false);
    const mailer = { roles: ['admin'], permissions: ['mail:templates'] };
    expect(canOpen(mailer, 'mail-templates')).toBe(true);
    expect(canOpen(mailer, 'admin')).toBe(true);
  });

  it('gives each card of the administration hub to whoever holds its privilege and to no one else (T2.4)', () => {
    const keys = (user: Parameters<typeof adminCardsOf>[0]) =>
      adminCardsOf(user).map((card) => card.key);
    expect(keys({ roles: [], permissions: [] })).toEqual([]);
    expect(keys({ roles: [], permissions: ['orders:read'] })).toEqual([
      'orders',
    ]);
    expect(keys({ roles: [], permissions: ['catalog:write'] })).toEqual([
      'products',
    ]);
    expect(keys({ roles: [], permissions: ['shipping:manage'] })).toEqual([
      'shipping',
    ]);
    expect(keys({ roles: [], permissions: ['returns:view'] })).toEqual([
      'returns',
    ]);
    expect(keys({ roles: [], permissions: ['sellers:manage'] })).toEqual([
      'users',
    ]);
    expect(keys({ roles: [], permissions: ['users:manage'] })).toEqual([
      'operations',
    ]);
    expect(keys({ roles: [], permissions: ['locations:manage'] })).toEqual([
      'locations',
    ]);
    expect(keys({ roles: ['owner'], permissions: [] })).toEqual([]);
    expect(
      keys({
        roles: ['owner'],
        permissions: [
          'orders:read',
          'catalog:write',
          'shipping:manage',
          'returns:view',
          'sellers:manage',
        ],
      })
    ).toEqual(['orders', 'products', 'shipping', 'returns', 'users']);
    // Each card names the console and the tab it opens.
    expect(
      adminCardsOf({
        roles: ['owner'],
        permissions: [
          'orders:read',
          'catalog:write',
          'shipping:manage',
          'returns:view',
          'sellers:manage',
        ],
      })
    ).toEqual([
      { key: 'orders', tab: 'panel', section: null },
      { key: 'products', tab: 'catalog', section: null },
      { key: 'shipping', tab: 'shipping', section: null },
      { key: 'returns', tab: 'returns', section: null },
      { key: 'users', tab: 'users', section: null },
    ]);
  });
});

describe('the sections of invoicing (FC 077)', () => {
  const buyer = { roles: ['customer'], permissions: ['account:self'] };

  it('opens «Datos para factura» to everyone and the queue only with invoices:read', () => {
    expect(canOpen(buyer, 'fiscal')).toBe(true);
    expect(canOpen(buyer, 'security')).toBe(true);
    expect(canOpen(buyer, 'privacy')).toBe(true);
    expect(canOpen(buyer, 'invoicing')).toBe(false);
    const staff = { roles: ['staff_orders'], permissions: ['invoices:read'] };
    expect(canOpen(staff, 'invoicing')).toBe(true);
    expect(canOpen(staff, 'admin')).toBe(true);
  });
});
