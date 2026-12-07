// @vitest-environment jsdom
/**
 * FC 093 F2 evidence of «Volver a comprar» (T2.5): each line is judged by the live quote, never by
 * the old price; what can be bought is added (capped to the stock), the rest is told, nothing is
 * added when nothing can be, and a quote that fails says so and adds nothing.
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@/app/i18n';
import type { OrderDetail } from '@/lib/account/orderTypes';
import * as quotes from '@/lib/api/cartClient';
import type { CartQuote } from '@/lib/cart/cartTypes';
import { getCartStore } from '@/lib/cart/cartStore';
import { OrderReorder } from './OrderReorder';

vi.mock('@/lib/api/cartClient');

const api = vi.mocked(quotes);
const t = getMessages('es-MX').account.orders.reorder;

const ORDER = {
  orderNumber: 'YEK-2026-AB12CD34',
  lines: [
    { sku: 'A', quantity: 3, unitPriceMxnCents: 1 },
    { sku: 'B', quantity: 5, unitPriceMxnCents: 1 },
    { sku: 'C', quantity: 1, unitPriceMxnCents: 1 },
    { sku: 'D', quantity: 2, unitPriceMxnCents: 1 },
  ],
} as unknown as OrderDetail;

const live = (sku: string, stockStatus: string, availableQuantity: number) => ({
  sku,
  name: sku,
  stockStatus,
  availableQuantity,
});

const answer = (items: ReturnType<typeof live>[]) =>
  ({ ok: true, quote: { items } as unknown as CartQuote }) as const;

beforeEach(() => getCartStore().clearCart());
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const press = () =>
  fireEvent.click(screen.getByRole('button', { name: t.button }));
const show = () =>
  render(<OrderReorder order={ORDER} texts={t} locale="es-MX" />);

describe('«Volver a comprar»', () => {
  it('adds what can be bought, caps what is short, and tells what was left out', async () => {
    api.fetchCartQuote.mockResolvedValue(
      answer([
        live('A', 'available', 10),
        live('B', 'low_stock', 2),
        live('C', 'out_of_stock', 0),
      ])
    );
    show();
    press();
    expect(await screen.findByText(/Agregamos 2 producto/)).toBeTruthy();
    expect(
      screen.getByText(/1 producto\(s\) se agregaron en menor cantidad/)
    ).toBeTruthy();
    expect(screen.getByText(/2 producto\(s\) no se agregaron/)).toBeTruthy();
    expect(getCartStore().getSnapshot()).toEqual([
      { sku: 'A', quantity: 3 },
      { sku: 'B', quantity: 2 },
    ]);
    expect(api.fetchCartQuote).toHaveBeenCalledWith(
      [
        { sku: 'A', quantity: 3 },
        { sku: 'B', quantity: 5 },
        { sku: 'C', quantity: 1 },
        { sku: 'D', quantity: 2 },
      ],
      'es-MX'
    );
  });

  it('says when every line was added in full, with no talk of what was left out', async () => {
    api.fetchCartQuote.mockResolvedValue(
      answer(['A', 'B', 'C', 'D'].map((sku) => live(sku, 'available', 99)))
    );
    show();
    press();
    expect(await screen.findByText(/Agregamos 4 producto/)).toBeTruthy();
    expect(screen.queryByText(/no se agregaron/)).toBeNull();
    expect(screen.queryByText(/menor cantidad/)).toBeNull();
  });

  it('adds nothing when nothing can be bought, and says so', async () => {
    api.fetchCartQuote.mockResolvedValue(answer([]));
    show();
    press();
    expect(await screen.findByText(t.none)).toBeTruthy();
    expect(getCartStore().getSnapshot()).toEqual([]);
  });

  it('says so when the live quote cannot be had, and adds nothing', async () => {
    api.fetchCartQuote.mockResolvedValue({ ok: false, reason: 'offline' });
    show();
    press();
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(getCartStore().getSnapshot()).toEqual([]);
  });

  it('shows it is working while the quote is out', async () => {
    let finish: (
      value: Awaited<ReturnType<typeof quotes.fetchCartQuote>>
    ) => void = () => {};
    api.fetchCartQuote.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    show();
    press();
    const busy = await screen.findByRole('button', { name: t.working });
    expect(busy.getAttribute('aria-busy')).toBe('true');
    finish(answer([]));
    await waitFor(() => screen.getByText(t.none));
  });
});
