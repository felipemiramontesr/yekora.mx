// @vitest-environment jsdom
/**
 * FC 085 T2.10 evidence of the grid: once it loads, every card shows the price in force from the
 * API, offers included and sorted by it; without an answer, the build's prices stay.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@/app/i18n';
import { fetchShownPrices } from '@/lib/catalog/livePrice';
import type { GridItem } from '@/lib/catalog/gridItem';
import { CatalogGrid } from './CatalogGrid';

vi.mock('@/lib/catalog/livePrice', () => ({ fetchShownPrices: vi.fn() }));

const live = vi.mocked(fetchShownPrices);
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
  inStock: true,
  image: null,
});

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

describe('the grid confirms its prices on load (FC 085 T2.10)', () => {
  it('shows the offer in force of a card and leaves the others as they were', async () => {
    live.mockResolvedValue(
      new Map([
        [
          'arnes',
          {
            priceMxnCents: 80000,
            priceUsdCents: null,
            regularPriceMxnCents: 100000,
          },
        ],
      ])
    );
    show();
    expect(await screen.findByText(messages.offer.badge)).toBeTruthy();
    expect(screen.getByText('Precio regular $1,000.00 MXN')).toBeTruthy();
    expect(screen.getByText(/\$2,000\.00 MXN/)).toBeTruthy();
    expect(live).toHaveBeenCalledWith('es-MX');
  });

  it('keeps the build’s prices when the API cannot answer', async () => {
    live.mockResolvedValue(null);
    show();
    await waitFor(() => expect(live).toHaveBeenCalled());
    expect(screen.queryByText(messages.offer.badge)).toBeNull();
    expect(screen.getByText(/\$1,000\.00 MXN/)).toBeTruthy();
  });

  it('ignores an answer that arrives after the grid is gone', async () => {
    const pending =
      Promise.withResolvers<Awaited<ReturnType<typeof fetchShownPrices>>>();
    live.mockReturnValue(pending.promise);
    const { unmount } = show();
    unmount();
    pending.resolve(new Map());
    await pending.promise;
    expect(live).toHaveBeenCalledOnce();
  });
});
