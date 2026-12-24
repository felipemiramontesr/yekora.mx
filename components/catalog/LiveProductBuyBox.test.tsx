// @vitest-environment jsdom
/**
 * FC 128 evidence of the price box of a product page: the build first, then the price in force and
 * the availability of now; a retired product sold out and without the alert (T1.5), and the build
 * kept when the API cannot answer (T1.3).
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@/app/i18n';
import type { Availability } from '@/lib/catalog/liveCatalog';
import { fetchLiveCatalogItem, type LiveView } from '@/lib/catalog/livePrice';
import { LiveProductBuyBox } from './LiveProductBuyBox';

vi.mock('@/lib/catalog/livePrice', () => ({ fetchLiveCatalogItem: vi.fn() }));

type LiveEntry = NonNullable<ReturnType<LiveView['entries']['get']>>;
const live = vi.mocked(fetchLiveCatalogItem);
const es = getMessages('es-MX').catalog;
const REGULAR = {
  priceMxnCents: 185000,
  priceUsdCents: null,
  regularPriceMxnCents: null,
};
const OFFER = {
  priceMxnCents: 149000,
  priceUsdCents: null,
  regularPriceMxnCents: 185000,
};

const box = (availability: Availability) => (
  <LiveProductBuyBox
    product={{ slug: 'mochila', sku: 'M-1', allowsReturn: true }}
    built={{ shown: REGULAR, availability }}
    productPath="/catalogo/mochila/"
    note="Precios en pesos"
    locale="es-MX"
    messages={es}
  />
);
const view = (entry: LiveEntry | null, complete = true): LiveView => ({
  complete,
  entries: new Map(entry === null ? [] : [['mochila', entry]]),
});
const mark = () =>
  document
    .querySelector('[data-availability]')
    ?.getAttribute('data-availability');

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe('the price box of a product page (FC 128)', () => {
  it.each([
    ['ok', 'InStock', es.product.inStock],
    ['low', 'InStock', es.product.lowStock],
    ['none', 'OutOfStock', es.product.outOfStock],
  ] as const)(
    'carries the build in the static page (%s)',
    (availability, schema, text) => {
      const html = renderToStaticMarkup(box(availability));
      expect(html).toContain(`data-availability="${schema}">${text}<`);
      expect(html).toContain('data-return-policy="returnable"');
      expect(html).toContain('$1,850.00 MXN');
    }
  );

  it('shows the offer and the availability of now, without the number of units', async () => {
    live.mockResolvedValue(view({ shown: OFFER, availability: 'low' }));
    render(box('ok'));
    expect(await screen.findByText('Quedan pocas unidades')).toBeTruthy();
    expect(screen.getByText(es.offer.badge)).toBeTruthy();
    expect(screen.getByText(/\$1,490\.00 MXN/)).toBeTruthy();
    expect(mark()).toBe('InStock');
    expect(live).toHaveBeenCalledExactlyOnceWith('mochila');
  });

  it('closes the purchase of what sold out and offers the alert', async () => {
    live.mockResolvedValue(view({ shown: REGULAR, availability: 'none' }));
    render(box('ok'));
    await waitFor(() => expect(mark()).toBe('OutOfStock'));
    expect(
      screen.getByRole('button', { name: es.product.outOfStock })
    ).toHaveProperty('disabled', true);
    expect(screen.getByText(es.product.alertAsk)).toBeTruthy();
  });

  it('shows a retired product as sold out, without an alert that would never come', async () => {
    live.mockResolvedValue(view(null));
    render(box('ok'));
    await waitFor(() => expect(mark()).toBe('OutOfStock'));
    expect(screen.queryByText(es.product.alertAsk)).toBeNull();
  });

  it.each([
    ['the API cannot answer', null],
    ['a catalog cut short does not have it', view(null, false)],
  ])('keeps the build when %s', async (_case, answer) => {
    live.mockResolvedValue(answer);
    render(box('ok'));
    await waitFor(() => expect(live).toHaveBeenCalled());
    await live.mock.results[0].value;
    expect(mark()).toBe('InStock');
    expect(screen.getByText(/\$1,850\.00 MXN/)).toBeTruthy();
  });
});
