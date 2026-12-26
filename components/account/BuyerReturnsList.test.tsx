// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getMessages, type Locale } from '@/app/i18n';
import type { BuyerReturnView } from '@/lib/account/returnTypes';
import { listBuyerReturns } from '@/lib/api/returnsClient';
import { BuyerReturnsList } from './BuyerReturnsList';

vi.mock('@/lib/api/returnsClient', () => ({ listBuyerReturns: vi.fn() }));
const list = vi.mocked(listBuyerReturns);

const row = (over: Partial<BuyerReturnView>): BuyerReturnView => ({
  id: 1,
  orderNumber: 'YEK-2026-AAAA0001',
  status: 'REQUESTED',
  reason: 'DEFECT',
  comment: null,
  items: [{ sku: 'PACK-30', quantity: 2 }],
  refundMxnCents: null,
  createdAt: '2026-12-01T18:00:00.000Z',
  confirmedAt: null,
  ...over,
});
const page = (items: BuyerReturnView[], nextCursor: string | null = null) =>
  ({
    ok: true,
    data: { items, nextCursor, hasMore: nextCursor !== null, limit: 20 },
  }) as const;

const show = (locale: Locale = 'es-MX', onOpen = vi.fn()) => {
  render(
    <BuyerReturnsList
      locale={locale}
      account={getMessages(locale).account}
      hrefOf={(orderNumber) => `/cuenta/${orderNumber}/`}
      onOpen={onOpen}
    />
  );
  return onOpen;
};

/** The words of the row that holds an order. */
const rowOf = async (orderNumber: string) =>
  (await screen.findByText(orderNumber)).closest('tr') as HTMLElement;

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('the buyer’s own returns (FC 134 F1)', () => {
  it('reads «En revisión» and «Por definir» until the refund is confirmed, prepared or not', async () => {
    list.mockResolvedValue(
      page([
        row({ id: 1, orderNumber: 'YEK-2026-AAAA0001', comment: 'No cierra' }),
        row({ id: 2, orderNumber: 'YEK-2026-AAAA0002', status: 'PREPARED' }),
        row({
          id: 3,
          orderNumber: 'YEK-2026-AAAA0003',
          status: 'REFUNDING',
          refundMxnCents: 48500,
        }),
      ])
    );
    show();
    expect(screen.getByText('Cargando tus devoluciones…')).toBeTruthy();
    const asked = await rowOf('YEK-2026-AAAA0001');
    expect(asked.textContent).toContain('En revisión');
    expect(asked.textContent).toContain('Por definir');
    expect(asked.textContent).toContain('PACK-30 × 2');
    expect(asked.textContent).toContain('Tu comentario: No cierra');
    const prepared = await rowOf('YEK-2026-AAAA0002');
    expect(prepared.textContent).toContain('En revisión');
    expect(prepared.textContent).toContain('Por definir');
    expect(prepared.textContent).not.toContain('Tu comentario');
    const paying = await rowOf('YEK-2026-AAAA0003');
    expect(paying.textContent).toContain('Reembolso en proceso');
    expect(paying.textContent).toContain('$485.00');
    // One page: no pager.
    expect(screen.queryByText('Página 1')).toBeNull();
  });

  it('says that the refund of a late payment gives back only money', async () => {
    list.mockResolvedValue(
      page([
        row({
          reason: 'LATE_PAYMENT',
          status: 'REFUNDED',
          items: [],
          refundMxnCents: 200000,
        }),
      ])
    );
    show('en');
    const late = await rowOf('YEK-2026-AAAA0001');
    expect(late.textContent).toContain(
      'Payment received after the order closed (refund)'
    );
    expect(late.textContent).toContain('there are no products to return');
    expect(late.textContent).toContain('Refunded');
  });

  it('opens the order inside the area', async () => {
    list.mockResolvedValue(page([row({})]));
    const onOpen = show();
    const link = within(await rowOf('YEK-2026-AAAA0001')).getByRole('link');
    expect(link.getAttribute('href')).toBe('/cuenta/YEK-2026-AAAA0001/');
    expect(fireEvent.click(link)).toBe(false);
    expect(onOpen).toHaveBeenCalledWith('YEK-2026-AAAA0001');
  });

  it('turns the page by cursor and keeps the open one while the next arrives', async () => {
    list.mockResolvedValueOnce(page([row({})], 'next'));
    show();
    await rowOf('YEK-2026-AAAA0001');
    list.mockResolvedValueOnce(
      page([row({ id: 2, orderNumber: 'YEK-2026-AAAA0002' })])
    );
    fireEvent.click(screen.getByRole('button', { name: 'Siguiente' }));
    expect(screen.getByText('YEK-2026-AAAA0001')).toBeTruthy();
    await rowOf('YEK-2026-AAAA0002');
    expect(list.mock.calls).toEqual([[undefined], ['next']]);
    expect(screen.getByText('Página 2')).toBeTruthy();
  });

  it('explains how to ask for the first one when there are none', async () => {
    list.mockResolvedValue(page([]));
    show();
    expect(
      await screen.findByText(/Aún no has pedido ninguna devolución/)
    ).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it.each([
    ['offline', getMessages('es-MX').account.errors.offline],
    ['RETURN_NOT_FOUND', getMessages('es-MX').account.errors.server],
  ])('announces a list that could not be read: %s', async (reason, text) => {
    list.mockResolvedValue({ ok: false, reason } as never);
    show();
    expect((await screen.findByRole('alert')).textContent).toBe(text);
    expect(screen.queryByText('Cargando tus devoluciones…')).toBeNull();
  });

  it('ignores an answer that arrives after the list is closed', async () => {
    let answer!: (value: ReturnType<typeof page>) => void;
    list.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      })
    );
    show();
    cleanup();
    answer(page([row({})]));
    await waitFor(() => expect(list).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('YEK-2026-AAAA0001')).toBeNull();
  });
});
