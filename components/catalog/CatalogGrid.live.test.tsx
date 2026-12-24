// @vitest-environment jsdom
/**
 * FC 085 T2.10 and FC 128 evidence of the grid: once it loads, every card shows the price in
 * force, the availability and the stars of now, and the filter and the order by stars follow
 * them; without an answer, the build stays.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@/app/i18n';
import { fetchLiveCatalog, type LiveView } from '@/lib/catalog/livePrice';
import type { GridItem } from '@/lib/catalog/gridItem';
import { CatalogGrid } from './CatalogGrid';

vi.mock('@/lib/catalog/livePrice', () => ({ fetchLiveCatalog: vi.fn() }));

type LiveEntry = NonNullable<ReturnType<LiveView['entries']['get']>>;
const live = vi.mocked(fetchLiveCatalog);
const messages = getMessages('es-MX').catalog;

const item = (slug: string, price: number): GridItem => ({
  slug,
  href: `/catalogo/${slug}/`,
  name: slug,
  discipline: 'escalada',
  disciplineName: 'Escalada',
  brandName: null,
  properties: [],
  priceMxnCents: price,
  shown: {
    priceMxnCents: price,
    priceUsdCents: null,
    regularPriceMxnCents: null,
  },
  availability: 'ok',
  image: null,
});
const view = (
  entries: Record<string, LiveEntry>,
  complete = true
): LiveView => ({
  complete,
  entries: new Map(Object.entries(entries)),
});
const OFFER: LiveEntry = {
  shown: {
    priceMxnCents: 80000,
    priceUsdCents: null,
    regularPriceMxnCents: 100000,
  },
  availability: 'low',
  rating: { average: 4.3, count: 3 },
};

const show = () =>
  render(
    <CatalogGrid
      locale="es-MX"
      items={[item('arnes', 100000), item('cuerda', 200000)]}
      messages={messages}
      disciplineNames={getMessages('es-MX').disciplines}
    />
  );

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe('the grid shows what is true now (FC 085 T2.10, FC 128)', () => {
  it('replaces price, availability and stars, and opens the filter by stars', async () => {
    live.mockResolvedValue(view({ arnes: OFFER }, false));
    show();
    expect(screen.queryByLabelText(messages.filters.rating)).toBeNull();
    expect(await screen.findByText(messages.offer.badge)).toBeTruthy();
    expect(screen.getByText('Precio regular $1,000.00 MXN')).toBeTruthy();
    expect(screen.getByText('Quedan pocas unidades')).toBeTruthy();
    expect(screen.getByText('★ 4.3 (3)')).toBeTruthy();
    expect(screen.getByLabelText(messages.filters.rating)).toBeTruthy();
    // The other one did not fit in the answer: it stays as it was (T1.5).
    expect(screen.getByText(/\$2,000\.00 MXN/)).toBeTruthy();
    expect(screen.getByText(messages.product.inStock)).toBeTruthy();
    expect(live).toHaveBeenCalledOnce();
  });

  it('shows as sold out a product the whole catalog no longer has (T1.5)', async () => {
    live.mockResolvedValue(view({ arnes: OFFER }));
    show();
    expect(await screen.findByText(messages.product.outOfStock)).toBeTruthy();
    expect(screen.queryByText(messages.product.inStock)).toBeNull();
  });

  it('keeps the build when the API cannot answer', async () => {
    live.mockResolvedValue(null);
    show();
    await waitFor(() => expect(live).toHaveBeenCalled());
    expect(screen.queryByText(messages.offer.badge)).toBeNull();
    expect(screen.getByText(/\$1,000\.00 MXN/)).toBeTruthy();
    expect(screen.getAllByText(messages.product.inStock)).toHaveLength(2);
  });

  it('ignores an answer that arrives after the grid is gone', async () => {
    const pending = Promise.withResolvers<LiveView | null>();
    live.mockReturnValue(pending.promise);
    const { unmount } = show();
    unmount();
    pending.resolve(view({}));
    await pending.promise;
    expect(live).toHaveBeenCalledOnce();
  });
});
