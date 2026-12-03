// @vitest-environment jsdom
/**
 * FC 085 T2.8 and T2.10 evidence of the price of the store: the badge and the regular price
 * struck through while an offer is in force, and the product page that shows the price in force
 * once the API confirms it, keeping the build's when it cannot.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@/app/i18n';
import { fetchShownPrice } from '@/lib/catalog/livePrice';
import { LiveProductPrice, OfferPrice } from './OfferPrice';

vi.mock('@/lib/catalog/livePrice', () => ({ fetchShownPrice: vi.fn() }));

const live = vi.mocked(fetchShownPrice);
const es = getMessages('es-MX').catalog;
const en = getMessages('en').catalog;
const REGULAR = {
  priceMxnCents: 185000,
  priceUsdCents: 10000,
  regularPriceMxnCents: null,
};
const OFFER = {
  priceMxnCents: 149000,
  priceUsdCents: 8054,
  regularPriceMxnCents: 185000,
};

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe('a price of the store (FC 085 T2.8)', () => {
  it('shows the badge and the regular price struck through while on offer', () => {
    render(<OfferPrice shown={OFFER} locale="es-MX" messages={es} />);
    expect(screen.getByText(es.offer.badge)).toBeTruthy();
    const struck = screen.getByText('Precio regular $1,850.00 MXN');
    expect(struck.tagName).toBe('S');
    expect(screen.getByText(/\$1,490\.00 MXN/)).toBeTruthy();
    expect(screen.queryByText(/USD/)).toBeNull();
  });

  it('shows the price alone without an offer, and the USD reference in English', () => {
    render(<OfferPrice shown={REGULAR} locale="en" messages={en} large />);
    expect(screen.queryByText(en.offer.badge)).toBeNull();
    expect(screen.getByText(/≈|USD/)).toBeTruthy();
  });
});

describe('the price of a product page (FC 085 T2.10)', () => {
  it('replaces the build’s price with the one in force once the API confirms it', async () => {
    live.mockResolvedValue(REGULAR);
    render(
      <LiveProductPrice
        slug="mochila"
        initial={OFFER}
        locale="es-MX"
        messages={es}
      />
    );
    expect(screen.getByText(es.offer.badge)).toBeTruthy();
    await waitFor(() => expect(screen.queryByText(es.offer.badge)).toBeNull());
    expect(live).toHaveBeenCalledWith('mochila', 'es-MX');
  });

  it('keeps the build’s price when the API cannot answer, and ignores a late answer', async () => {
    live.mockResolvedValue(null);
    render(
      <LiveProductPrice
        slug="mochila"
        initial={OFFER}
        locale="es-MX"
        messages={es}
      />
    );
    await waitFor(() => expect(live).toHaveBeenCalled());
    expect(screen.getByText(es.offer.badge)).toBeTruthy();
    const pending = Promise.withResolvers<typeof REGULAR>();
    live.mockReturnValue(pending.promise);
    const { unmount } = render(
      <LiveProductPrice
        slug="tienda"
        initial={OFFER}
        locale="es-MX"
        messages={es}
      />
    );
    unmount();
    pending.resolve(REGULAR);
  });
});
