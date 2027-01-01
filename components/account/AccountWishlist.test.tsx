// @vitest-environment jsdom
/**
 * FC 093 F2 evidence of «Lista de deseos» (T2.4, T2.5): the tab reads both lists and shows each
 * product as the catalog has it today (price in force, availability, or no longer for sale); adds
 * to the pack, removes, and says when a list cannot be read or a change fails; and the area, once a
 * visitor signs in with `?next` and `action`, saves what they asked for and returns them to the
 * product, refusing a `next` that is not the page of a product.
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@/app/i18n';
import { resetEngagement } from '@/lib/account/engagementStore';
import { listOrders, me } from '@/lib/api/accountClient';
import * as engagement from '@/lib/api/engagementClient';
import { getCartStore } from '@/lib/cart/cartStore';
import * as live from '@/lib/catalog/livePrice';
import { AccountApp } from './AccountApp';
import { AccountWishlist } from './AccountWishlist';

vi.mock('@/lib/api/accountClient', () => ({
  me: vi.fn(),
  listOrders: vi.fn(),
}));
vi.mock('@/lib/api/engagementClient');
vi.mock('@/lib/catalog/livePrice', async (original) => ({
  ...(await original<typeof import('@/lib/catalog/livePrice')>()),
  fetchLiveProduct: vi.fn(),
}));

const api = vi.mocked(engagement);
const catalog = vi.mocked(live);
const { account, checkout } = getMessages('es-MX');
const t = account.wishlist;
const page = (...slugs: string[]) => ({
  ok: true as const,
  data: {
    items: slugs.map((slug) => ({ slug, addedAt: '2026-12-07T10:00:00Z' })),
  },
});
const product = (slug: string, inStock: boolean, price = 80000) => ({
  sku: slug.toUpperCase(),
  slug,
  name: `Producto ${slug}`,
  inStock,
  shown: {
    priceMxnCents: price,
    priceUsdCents: null,
    regularPriceMxnCents: null,
  },
});

const BUYER = {
  id: 'b0000000-0000-4000-8000-000000000001',
  email: 'ana@example.test',
  fullName: 'Ana Flores',
  roles: ['customer'],
  permissions: ['account:self'],
};

beforeEach(() => {
  resetEngagement();
  vi.mocked(listOrders).mockResolvedValue({
    ok: true,
    data: { items: [], nextCursor: null, hasMore: false, limit: 20 },
  } as never);
  getCartStore().clearCart();
  catalog.fetchLiveProduct.mockImplementation(async (slug) =>
    slug === 'gone' ? null : product(slug, slug !== 'agotado')
  );
});

afterEach(() => {
  cleanup();
  globalThis.sessionStorage.clear();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

const show = () => render(<AccountWishlist texts={t} locale="es-MX" />);

describe('the wishlist tab', () => {
  it('shows each saved product at today’s price and availability, and each alert', async () => {
    api.listEngagement.mockImplementation(async (list) =>
      list === 'wishlist' ? page('tienda', 'agotado', 'gone') : page('lampara')
    );
    show();
    const saved = await screen.findByRole('region', { name: t.savedTitle });
    const rows = within(saved).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    expect(rows[0].textContent).toContain('Producto tienda');
    expect(rows[0].textContent).toContain('$800.00 MXN');
    expect(rows[0].textContent).toContain(t.vatIncluded);
    expect(rows[0].textContent).toContain(t.inStock);
    expect(rows[1].textContent).toContain(t.outOfStock);
    expect(
      within(rows[1]).queryByRole('button', { name: t.addToBag })
    ).toBeNull();
    expect(rows[2].textContent).toContain(t.unavailable);
    const alerts = screen.getByRole('region', { name: t.alertsTitle });
    expect(within(alerts).getByText('Producto lampara')).toBeTruthy();
    expect(
      within(alerts).queryByRole('button', { name: t.addToBag })
    ).toBeNull();
  });

  it('puts the variants of a family together, each opening it with that one chosen (FC 148)', async () => {
    const boot = (slug: string, variant: string) => ({
      ...product(slug, true),
      family: { slug: 'bota', name: 'Bota alpina', variant },
    });
    catalog.fetchLiveProduct.mockImplementation(async (slug) => {
      if (slug === 'bota-26') return boot(slug, 'Negro, 26');
      if (slug === 'bota-27') return boot(slug, 'Negro, 27');
      return product(slug, true);
    });
    api.listEngagement.mockImplementation(async (list) =>
      list === 'wishlist' ? page('bota-26', 'tienda', 'bota-27') : page()
    );
    show();
    const family = (
      await screen.findByRole('heading', { name: 'Bota alpina' })
    ).closest('li') as HTMLElement;
    expect(
      within(family)
        .getAllByRole('link')
        .map((link) => [link.textContent, link.getAttribute('href')])
    ).toEqual([
      ['Negro, 26', '/catalogo/bota/?sku=BOTA-26'],
      ['Negro, 27', '/catalogo/bota/?sku=BOTA-27'],
    ]);
    expect(
      screen.getByRole('link', { name: 'Producto tienda' }).getAttribute('href')
    ).toBe('/catalogo/tienda/');
  });

  it('says so when both lists are empty', async () => {
    api.listEngagement.mockResolvedValue(page());
    show();
    expect(await screen.findByText(t.emptySaved)).toBeTruthy();
    expect(screen.getByText(t.emptyAlerts)).toBeTruthy();
  });

  it('adds a product to the pack by its SKU and says so', async () => {
    api.listEngagement.mockImplementation(async (list) =>
      list === 'wishlist' ? page('tienda') : page()
    );
    show();
    fireEvent.click(await screen.findByRole('button', { name: t.addToBag }));
    expect(await screen.findByText(t.addedToBag)).toBeTruthy();
    expect(getCartStore().getSnapshot()).toEqual([
      { sku: 'TIENDA', quantity: 1 },
    ]);
  });

  it('removes an entry from its list, and says when the change fails', async () => {
    api.listEngagement.mockImplementation(async (list) =>
      list === 'wishlist' ? page('tienda') : page('lampara')
    );
    api.removeEngagement.mockResolvedValueOnce({
      ok: false,
      reason: 'offline',
    });
    show();
    fireEvent.click(await screen.findByRole('button', { name: t.remove }));
    expect(await screen.findByText(t.actionError)).toBeTruthy();
    api.removeEngagement.mockResolvedValue({ ok: true, data: undefined });
    fireEvent.click(screen.getByRole('button', { name: t.remove }));
    await waitFor(() =>
      expect(screen.queryByText('Producto tienda')).toBeNull()
    );
    fireEvent.click(screen.getByRole('button', { name: t.removeAlert }));
    await waitFor(() =>
      expect(screen.queryByText('Producto lampara')).toBeNull()
    );
    expect(api.removeEngagement).toHaveBeenLastCalledWith(
      'stock-alerts',
      'lampara'
    );
  });

  it('says when a list cannot be read, and reads again on request', async () => {
    api.listEngagement.mockResolvedValue({ ok: false, reason: 'offline' });
    show();
    expect(await screen.findByText(t.error)).toBeTruthy();
    api.listEngagement.mockResolvedValue(page());
    fireEvent.click(screen.getByRole('button', { name: t.retry }));
    expect(await screen.findByText(t.emptySaved)).toBeTruthy();
  });
});

describe('the area after signing in with a product in the address (T2.4)', () => {
  const assign = vi.fn();
  const open = (search: string) => {
    globalThis.history.replaceState(null, '', `/cuenta/${search}`);
    // The address is read after the stub: keep its parts and watch where the page is sent.
    const { pathname, search: query } = globalThis.location;
    vi.stubGlobal('location', {
      ...globalThis.location,
      pathname,
      search: query,
      assign,
    });
    return render(
      <AccountApp
        locale="es-MX"
        messages={account}
        methods={checkout.method.options}
      />
    );
  };

  it.each([
    ['wishlist', 'wishlist'],
    ['stock-alert', 'stock-alerts'],
  ] as const)(
    'saves the %s and returns to the product',
    async (action, list) => {
      vi.mocked(me).mockResolvedValue({ ok: true, data: BUYER } as never);
      api.addEngagement.mockResolvedValue({ ok: true, data: { saved: true } });
      open(`?next=%2Fcatalogo%2Ftienda%2F&action=${action}`);
      await waitFor(() =>
        expect(assign).toHaveBeenCalledWith('/catalogo/tienda/')
      );
      expect(api.addEngagement).toHaveBeenCalledWith(list, 'tienda');
      expect(
        globalThis.sessionStorage.getItem('yekora_alert_confirmation')
      ).toBe(action === 'stock-alert' ? '1' : null);
      globalThis.sessionStorage.clear();
    }
  );

  describe('with the variant chosen in a family (FC 148)', () => {
    const PAGE = '/catalogo/bota/?sku=BOTA-26';
    const back = (named: string) =>
      `?next=${encodeURIComponent(PAGE)}&action=stock-alert&product=${named}`;
    const sold = (sku: string, family?: string) => ({
      ...product('bota-26', false),
      sku,
      ...(family === undefined
        ? {}
        : { family: { slug: family, name: 'Bota', variant: '26' } }),
    });

    beforeEach(() => {
      vi.mocked(me).mockResolvedValue({ ok: true, data: BUYER } as never);
      api.addEngagement.mockResolvedValue({ ok: true, data: { saved: true } });
    });

    it('saves it once the catalog says it is that SKU of that family', async () => {
      catalog.fetchLiveProduct.mockResolvedValue(sold('BOTA-26', 'bota'));
      open(back('bota-26'));
      await waitFor(() => expect(assign).toHaveBeenCalledWith(PAGE));
      expect(catalog.fetchLiveProduct).toHaveBeenCalledWith('bota-26', 'es-MX');
      expect(api.addEngagement).toHaveBeenCalledExactlyOnceWith(
        'stock-alerts',
        'bota-26'
      );
    });

    it.each([
      ['another variant of the family', sold('BOTA-27', 'bota')],
      ['a variant of another family', sold('BOTA-26', 'otra')],
      ['a loose product', sold('BOTA-26')],
      ['what the catalog cannot answer for', null],
    ])('saves nothing with %s, and goes back', async (_case, answer) => {
      catalog.fetchLiveProduct.mockResolvedValue(answer);
      open(back('bota-26'));
      await waitFor(() => expect(assign).toHaveBeenCalledWith(PAGE));
      expect(api.addEngagement).not.toHaveBeenCalled();
    });

    it('saves nothing with the family itself, without asking for it', async () => {
      open(back('bota'));
      await waitFor(() => expect(assign).toHaveBeenCalledWith(PAGE));
      expect(catalog.fetchLiveProduct).not.toHaveBeenCalled();
      expect(api.addEngagement).not.toHaveBeenCalled();
    });
  });

  it('returns even when the save was refused (the product came back in stock)', async () => {
    vi.mocked(me).mockResolvedValue({ ok: true, data: BUYER } as never);
    api.addEngagement.mockResolvedValue({
      ok: false,
      reason: 'ENGAGEMENT_PRODUCT_INELIGIBLE',
    });
    open('?next=%2Fen%2Fcatalog%2Ftienda%2F&action=stock-alert');
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith('/en/catalog/tienda/')
    );
    expect(
      globalThis.sessionStorage.getItem('yekora_alert_confirmation')
    ).toBeNull();
  });

  it.each([
    '?next=https%3A%2F%2Fevil.example%2Fcatalogo%2Fa%2F&action=wishlist',
    '?next=%2F%2Fevil.example&action=wishlist',
    '?next=%2Fcuenta%2F&action=wishlist',
    '?next=%2Fcatalogo%2Fa%2F',
  ])('does nothing with %s', async (search) => {
    vi.mocked(me).mockResolvedValue({ ok: true, data: BUYER } as never);
    open(search);
    await screen.findByText('Hola, Ana Flores');
    expect(api.addEngagement).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
  });

  it('opens the tab by its address, under its breadcrumb', async () => {
    vi.mocked(me).mockResolvedValue({ ok: true, data: BUYER } as never);
    api.listEngagement.mockResolvedValue(page());
    globalThis.history.replaceState(null, '', '/cuenta/deseos/');
    render(
      <AccountApp
        locale="es-MX"
        messages={account}
        methods={checkout.method.options}
      />
    );
    expect(await screen.findByText(t.emptySaved)).toBeTruthy();
    const crumbs = screen.getByRole('navigation', {
      name: account.dashboard.breadcrumb,
    });
    expect(within(crumbs).getByText(account.dashboard.wishlist)).toBeTruthy();
  });
});
