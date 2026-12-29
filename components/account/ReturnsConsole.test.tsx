// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fill } from '@/lib/catalog/format';
import { getMessages, type Locale } from '@/app/i18n';
import type { ReturnView } from '@/lib/account/returnTypes';
import {
  confirmReturn,
  listReturns,
  prepareReturn,
  requestCounterReturn,
} from '@/lib/api/returnsClient';
import {
  listLocationDirectory,
  listLocations,
} from '@/lib/api/locationsClient';
import { ReturnsConsole } from './ReturnsConsole';

vi.mock('@/lib/api/locationsClient', () => ({
  listLocations: vi.fn(),
  listLocationDirectory: vi.fn(),
}));

vi.mock('@/lib/api/returnsClient', () => ({
  listReturns: vi.fn(),
  prepareReturn: vi.fn(),
  confirmReturn: vi.fn(),
  requestCounterReturn: vi.fn(),
}));

const api = {
  list: vi.mocked(listReturns),
  prepare: vi.mocked(prepareReturn),
  confirm: vi.mocked(confirmReturn),
  counter: vi.mocked(requestCounterReturn),
};

const t = getMessages('es-MX').account.returns;

const request = (overrides: Partial<ReturnView> = {}): ReturnView => ({
  id: 7,
  orderNumber: 'YEK-2026-AAAA0001',
  status: 'REQUESTED',
  reason: 'DEFECT',
  comment: null,
  items: [{ sku: 'E2E-0001', quantity: 2 }],
  refundMxnCents: null,
  restock: null,
  createdAt: '2026-11-25T18:00:00.000Z',
  preparedAt: null,
  confirmedAt: null,
  counter: false,
  ...overrides,
});

const ok = (data: ReturnView) => ({ ok: true as const, data });
const no = (reason: unknown) => ({ ok: false as const, reason }) as never;
const page = (items: ReturnView[], nextCursor: string | null = null) => ({
  ok: true as const,
  data: { items, nextCursor, hasMore: nextCursor !== null, limit: 50 },
});

const PAGER = getMessages('es-MX').account.cursorPager;
const PICKER = getMessages('es-MX').account.locations.picker;

/** Two stores of the business: the warehouse, which sells online, and another one. */
const STORES = [
  {
    id: 4,
    code: 'BODEGA',
    name: 'Bodega',
    isWebFulfillment: true,
    isActive: true,
  },
  {
    id: 7,
    code: 'NORTE',
    name: 'Norte',
    isWebFulfillment: false,
    isActive: true,
  },
];

/** The session works in these stores; the directory names both. */
function worksIn(items: typeof STORES) {
  vi.mocked(listLocations).mockResolvedValue({ ok: true, data: { items } });
  vi.mocked(listLocationDirectory).mockResolvedValue({
    ok: true,
    data: { items: STORES.map(({ id, code, name }) => ({ id, code, name })) },
  });
}

const BOTH = { canPrepare: true, canConfirm: true };

const open = async (
  items: ReturnView[],
  grants = BOTH,
  locale: Locale = 'es-MX'
) => {
  api.list.mockResolvedValue(page(items));
  render(
    <ReturnsConsole
      texts={getMessages(locale).account.returns}
      storeTexts={PICKER}
      pager={getMessages(locale).account.cursorPager}
      locale={locale}
      {...grants}
    />
  );
  if (items.length === 0) {
    await screen.findByText(getMessages(locale).account.returns.empty);
  } else {
    await screen.findAllByRole('listitem');
  }
};

beforeEach(() => {
  api.list.mockReset();
  api.prepare.mockReset();
  api.confirm.mockReset();
  api.counter.mockReset();
  // A role without `inventory:read` learns neither its stores nor their names.
  vi.mocked(listLocations).mockResolvedValue(no('PERMISSION_DENIED'));
  vi.mocked(listLocationDirectory).mockResolvedValue(no('PERMISSION_DENIED'));
});
afterEach(cleanup);

describe('board of returns (FC 073 F1)', () => {
  it('lists the requests with their order, reason, lines and stage', async () => {
    await open([
      request({ comment: 'Llegó roto' }),
      request({
        id: 8,
        orderNumber: 'YEK-2026-BBBB0002',
        reason: 'CHANGED_MIND',
        status: 'REFUNDED',
        refundMxnCents: 48500,
        restock: true,
      }),
    ]);
    expect(
      screen.getByRole('heading', { name: 'Pedido YEK-2026-AAAA0001' })
    ).toBeTruthy();
    expect(screen.getByText(t.reasons.DEFECT)).toBeTruthy();
    expect(screen.getByText('Llegó roto')).toBeTruthy();
    expect(screen.getAllByText('E2E-0001 × 2')).toHaveLength(2);
    expect(
      screen.getByText(t.stages.REQUESTED, { selector: 'span' })
    ).toBeTruthy();
    expect(screen.getByText(/Reembolso preparado: \$485\.00 MXN/)).toBeTruthy();
    expect(screen.getByText(/Las piezas vuelven al inventario/)).toBeTruthy();
  });

  it('names the refund of a late payment prepared from a review (FC 086 F2)', async () => {
    await open([
      request({
        reason: 'LATE_PAYMENT',
        status: 'PREPARED',
        items: [],
        refundMxnCents: 20000,
        restock: false,
      }),
    ]);
    expect(screen.getByText(t.reasons.LATE_PAYMENT)).toBeTruthy();
    expect(screen.getByText(/Reembolso preparado: \$200\.00 MXN/)).toBeTruthy();
  });

  it('suggests the net paid of a request from an order with a coupon (FC 085 T2.8)', async () => {
    api.list.mockResolvedValue(
      page([request({ suggestedNetMxnCents: 166500 }), request({ id: 8 })])
    );
    render(
      <ReturnsConsole
        texts={t}
        storeTexts={PICKER}
        pager={PAGER}
        locale="es-MX"
        {...BOTH}
      />
    );
    expect(
      await screen.findByText(
        'Neto pagado sugerido (con descuento prorrateado): $1,665.00 MXN'
      )
    ).toBeTruthy();
    expect(screen.getAllByText(/Neto pagado sugerido/)).toHaveLength(1);
  });

  it('says so when there are no requests, and why when the board cannot load', async () => {
    api.list.mockResolvedValue(page([]));
    render(
      <ReturnsConsole
        texts={t}
        storeTexts={PICKER}
        pager={PAGER}
        locale="es-MX"
        {...BOTH}
      />
    );
    expect(await screen.findByText(t.empty)).toBeTruthy();
    cleanup();
    api.list.mockResolvedValue(no('PERMISSION_DENIED'));
    render(
      <ReturnsConsole
        texts={t}
        storeTexts={PICKER}
        pager={PAGER}
        locale="es-MX"
        {...BOTH}
      />
    );
    expect(await screen.findByText(t.errors.PERMISSION_DENIED)).toBeTruthy();
    cleanup();
    api.list.mockResolvedValue(no('SOMETHING_NEW'));
    render(
      <ReturnsConsole
        texts={t}
        storeTexts={PICKER}
        pager={PAGER}
        locale="es-MX"
        {...BOTH}
      />
    );
    expect(await screen.findByText(t.errors.unknown)).toBeTruthy();
  });

  it('asks the API for one stage when the filter changes, and for all again', async () => {
    await open([request()]);
    expect(api.list).toHaveBeenLastCalledWith({
      status: undefined,
      q: '',
      lang: 'es-MX',
      cursor: undefined,
    });
    api.list.mockResolvedValue(page([]));
    fireEvent.change(screen.getByLabelText(t.filterLabel), {
      target: { value: 'PREPARED' },
    });
    await screen.findByText(t.empty);
    expect(api.list).toHaveBeenLastCalledWith({
      status: 'PREPARED',
      q: '',
      lang: 'es-MX',
      cursor: undefined,
    });
    api.list.mockResolvedValue(page([request()]));
    fireEvent.change(screen.getByLabelText(t.filterLabel), {
      target: { value: '' },
    });
    await screen.findByText('Pedido YEK-2026-AAAA0001');
    expect(api.list).toHaveBeenLastCalledWith({
      status: undefined,
      q: '',
      lang: 'es-MX',
      cursor: undefined,
    });
  });

  it('shows the channel of each request and asks the API for one channel when its filter changes (FC 105 F3b)', async () => {
    await open([request(), request({ id: 8, counter: true })]);
    const shown = (channel: 'online' | 'pos') =>
      screen.getByText(
        (_, node) =>
          node?.tagName === 'P' &&
          node.textContent === `${t.channelLabel}: ${t.channels[channel]}`
      );
    expect(shown('online').textContent).toContain(t.channels.online);
    expect(shown('pos').textContent).toContain(t.channels.pos);
    api.list.mockResolvedValue(page([request({ id: 8, counter: true })]));
    fireEvent.change(screen.getByLabelText(t.channelLabel), {
      target: { value: 'pos' },
    });
    await waitFor(() =>
      expect(api.list).toHaveBeenLastCalledWith({
        status: undefined,
        channel: 'pos',
        q: '',
        lang: 'es-MX',
        cursor: undefined,
      })
    );
    fireEvent.change(screen.getByLabelText(t.channelLabel), {
      target: { value: '' },
    });
    await waitFor(() =>
      expect(api.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ channel: undefined })
      )
    );
  });

  it('searches the board on the server, says when nothing holds the words, and offers to keep searching past the cap (FC 105 F2, T2.3)', async () => {
    await open([request()]);
    api.list.mockResolvedValue({
      ok: true as const,
      data: {
        items: [],
        nextCursor: 'more',
        hasMore: true,
        limit: 50,
        truncated: true,
      },
    });
    fireEvent.change(screen.getByLabelText(t.search.label), {
      target: { value: ' Ana Ruiz ' },
    });
    expect(await screen.findByText(t.search.noMatches)).toBeTruthy();
    expect(api.list).toHaveBeenLastCalledWith({
      status: undefined,
      q: 'Ana Ruiz',
      lang: 'es-MX',
      cursor: undefined,
    });
    expect(screen.queryByText(t.empty)).toBeNull();
    expect(screen.getByText(PAGER.partial)).toBeTruthy();
    expect(
      screen.getByRole('button', { name: PAGER.keepSearching })
    ).toBeTruthy();
  });

  it('offers a step only to whoever holds its permission, by stage (T1.2a, T1.2b)', async () => {
    await open(
      [
        request(),
        request({ id: 8, status: 'PREPARED', refundMxnCents: 100 }),
        request({ id: 9, status: 'REFUNDING', refundMxnCents: 100 }),
        request({ id: 10, status: 'REFUNDED', refundMxnCents: 100 }),
      ],
      BOTH
    );
    expect(screen.getAllByRole('button', { name: t.prepare })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: t.confirm })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: t.retry })).toHaveLength(1);
    cleanup();
    await open(
      [request(), request({ id: 8, status: 'PREPARED', refundMxnCents: 100 })],
      { canPrepare: false, canConfirm: false }
    );
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it.each(['es-MX', 'en'] as const)(
    'never offers the stock of a final sale back, says why and what to do, in %s (FC 142 T1.2)',
    async (locale) => {
      const texts = getMessages(locale).account.returns;
      await open([request({ restockForbidden: true })], BOTH, locale);
      fireEvent.click(screen.getByRole('button', { name: texts.prepare }));
      const box = screen.getByLabelText<HTMLInputElement>(texts.restock);
      expect(box.checked).toBe(false);
      expect(box.disabled).toBe(true);
      const note = document.getElementById(
        box.getAttribute('aria-describedby') as string
      );
      expect(note?.textContent).toBe(texts.restockForbidden);
      api.prepare.mockResolvedValue(no('FINAL_SALE_RESTOCK_FORBIDDEN'));
      fireEvent.change(screen.getByLabelText(texts.amount), {
        target: { value: '485.00' },
      });
      fireEvent.submit(box.closest('form') as HTMLFormElement);
      await screen.findByText(texts.errors.FINAL_SALE_RESTOCK_FORBIDDEN);
      expect(api.prepare).toHaveBeenCalledWith(7, {
        refundMxnCents: 48500,
        restock: false,
      });
    }
  );

  it('prepares a refund: the amount in pesos travels as cents, with the restock choice', async () => {
    await open([
      request(),
      request({
        id: 8,
        orderNumber: 'YEK-2026-BBBB0002',
        status: 'REFUNDED',
        refundMxnCents: 100,
        restock: true,
      }),
    ]);
    api.prepare.mockResolvedValue(
      ok(request({ status: 'PREPARED', refundMxnCents: 48550, restock: false }))
    );
    fireEvent.click(screen.getByRole('button', { name: t.prepare }));
    fireEvent.change(screen.getByLabelText(t.amount), {
      target: { value: '485.50' },
    });
    fireEvent.click(screen.getByLabelText(t.restock));
    fireEvent.click(
      within(
        screen.getByRole('form', {
          name: 'Preparar el reembolso del pedido YEK-2026-AAAA0001',
        })
      ).getByRole('button', { name: t.prepare })
    );
    await screen.findByText(
      'Listo. El reembolso de $485.50 MXN del pedido YEK-2026-AAAA0001 quedó preparado; otra persona debe confirmarlo.'
    );
    expect(api.prepare).toHaveBeenCalledWith(7, {
      refundMxnCents: 48550,
      restock: false,
    });
    expect(screen.getByText(/Reembolso preparado: \$485\.50 MXN/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: t.dismiss }));
    expect(screen.queryByText(/quedó preparado; otra persona/)).toBeNull();
    expect(
      screen.getByText(/Las piezas no vuelven al inventario/)
    ).toBeTruthy();
    expect(
      screen.getByText(t.stages.PREPARED, { selector: 'span' })
    ).toBeTruthy();
  });

  it.each(['', 'abc', '0', '0.00', '12.345', '1000000.01'])(
    'refuses the amount "%s" before asking the API',
    async (typed) => {
      await open([request()]);
      fireEvent.click(screen.getByRole('button', { name: t.prepare }));
      fireEvent.change(screen.getByLabelText(t.amount), {
        target: { value: typed },
      });
      fireEvent.submit(screen.getByRole('form'));
      expect(await screen.findByText(t.invalidAmount)).toBeTruthy();
      expect(api.prepare).not.toHaveBeenCalled();
    }
  );

  it('explains a refusal of the preparation and keeps the form to correct it', async () => {
    await open([request()]);
    api.prepare.mockResolvedValue(no('INVALID_REFUND_AMOUNT_REJECT'));
    fireEvent.click(screen.getByRole('button', { name: t.prepare }));
    fireEvent.change(screen.getByLabelText(t.amount), {
      target: { value: '999' },
    });
    fireEvent.submit(screen.getByRole('form'));
    expect(
      await screen.findByText(t.errors.INVALID_REFUND_AMOUNT_REJECT)
    ).toBeTruthy();
    expect(screen.getByRole('form')).toBeTruthy();
  });

  it('closes the form with Cancel, in both steps', async () => {
    await open([
      request(),
      request({ id: 8, status: 'PREPARED', refundMxnCents: 100 }),
    ]);
    fireEvent.click(screen.getByRole('button', { name: t.prepare }));
    fireEvent.click(screen.getByRole('button', { name: t.cancel }));
    expect(screen.queryByRole('form')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: t.confirm }));
    expect(screen.getByRole('form')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: t.cancel }));
    expect(screen.queryByRole('form')).toBeNull();
  });

  it('confirms a prepared refund with no reference for Stripe', async () => {
    await open([
      request({ status: 'PREPARED', refundMxnCents: 48500, restock: true }),
    ]);
    api.confirm.mockResolvedValue(
      ok(request({ status: 'REFUNDED', refundMxnCents: 48500, restock: true }))
    );
    fireEvent.click(screen.getByRole('button', { name: t.confirm }));
    expect(screen.getByText(/Se reembolsarán \$485\.00 MXN/)).toBeTruthy();
    expect(screen.queryByText(t.retryNote)).toBeNull();
    fireEvent.submit(screen.getByRole('form'));
    await screen.findByText(
      'Listo. El pedido YEK-2026-AAAA0001 quedó reembolsado por $485.00 MXN.'
    );
    expect(api.confirm).toHaveBeenCalledWith(7, {});
    expect(screen.queryByRole('button', { name: t.confirm })).toBeNull();
  });

  it('sends the reference of a refund made by hand at Mercado Pago, trimmed (T2.3)', async () => {
    await open([
      request({
        status: 'PREPARED',
        refundMxnCents: 48500,
        restock: true,
        processor: 'MERCADO_PAGO',
      }),
    ]);
    api.confirm.mockResolvedValue(
      ok(request({ status: 'REFUNDED', refundMxnCents: 48500, restock: true }))
    );
    fireEvent.click(screen.getByRole('button', { name: t.confirm }));
    fireEvent.change(screen.getByLabelText(t.manualReference), {
      target: { value: '  MP-123456789 ' },
    });
    fireEvent.submit(screen.getByRole('form'));
    await waitFor(() =>
      expect(api.confirm).toHaveBeenCalledWith(7, {
        manualReference: 'MP-123456789',
      })
    );
  });

  it.each([
    'DUAL_CONTROL_VIOLATION_REJECT',
    'MANUAL_REFERENCE_REQUIRED',
    'REFUND_PROCESSOR_ERROR',
  ] as const)(
    'names the refusal %s of the confirmation without breaking the board (T2.1, T2.3)',
    async (code) => {
      await open([
        request({ status: 'PREPARED', refundMxnCents: 48500, restock: true }),
      ]);
      api.confirm.mockResolvedValue(no(code));
      fireEvent.click(screen.getByRole('button', { name: t.confirm }));
      fireEvent.submit(screen.getByRole('form'));
      expect(await screen.findByText(t.errors[code])).toBeTruthy();
      expect(screen.getByRole('form')).toBeTruthy();
    }
  );

  it('hides the manual reference of an order paid with Stripe, and never sends one (FC 109 T1.2)', async () => {
    await open([
      request({
        status: 'PREPARED',
        refundMxnCents: 48500,
        restock: true,
        processor: 'STRIPE',
      }),
    ]);
    api.confirm.mockResolvedValue(
      ok(request({ status: 'REFUNDED', refundMxnCents: 48500, restock: true }))
    );
    fireEvent.click(screen.getByRole('button', { name: t.confirm }));
    expect(screen.queryByLabelText(t.manualReference)).toBeNull();
    expect(screen.queryByText(t.manualNote)).toBeNull();
    fireEvent.submit(screen.getByRole('form'));
    await waitFor(() => expect(api.confirm).toHaveBeenCalledWith(7, {}));
  });

  it.each([
    [
      'REFUND_PROCESSOR_PERMISSION_DENIED',
      { httpStatus: 403, type: 'invalid_request_error', code: null },
      'create_refund',
      'HTTP 403 · tipo invalid_request_error · código — · al crear el reembolso',
    ],
    [
      'REFUND_PROCESSOR_UNAVAILABLE',
      { httpStatus: null, type: null, code: null },
      'fetch_refunded_total',
      'sin respuesta · tipo — · código — · al leer lo ya reembolsado',
    ],
    [
      'REFUND_PROCESSOR_ERROR',
      {
        httpStatus: 400,
        type: 'invalid_request_error',
        code: 'charge_already_refunded',
      },
      'create_refund',
      'HTTP 400 · tipo invalid_request_error · código charge_already_refunded · al crear el reembolso',
    ],
  ] as const)(
    'says %s with what the processor said (FC 109 T2.2)',
    async (code, said, step, line) => {
      await open([
        request({ status: 'REFUNDING', refundMxnCents: 48500, restock: true }),
      ]);
      api.confirm.mockResolvedValue(
        no({ code, processorError: { ...said, param: null, step } } as never)
      );
      fireEvent.click(screen.getByRole('button', { name: t.retry }));
      fireEvent.submit(screen.getByRole('form'));
      const note = await screen.findByText(t.errors[code], { exact: false });
      expect(note.textContent).toContain(line);
    }
  );

  it('says the refusal of a refund step alone when the processor said nothing', async () => {
    await open([
      request({ status: 'REFUNDING', refundMxnCents: 48500, restock: true }),
    ]);
    api.confirm.mockResolvedValue(
      no({ code: 'RETURN_NOT_FOUND', processorError: null } as never)
    );
    fireEvent.click(screen.getByRole('button', { name: t.retry }));
    fireEvent.submit(screen.getByRole('form'));
    expect(await screen.findByText(t.errors.RETURN_NOT_FOUND)).toBeTruthy();
  });

  it('offers a retry on a refund the processor did not confirm, and says it is safe', async () => {
    await open([
      request({ status: 'REFUNDING', refundMxnCents: 48500, restock: true }),
    ]);
    fireEvent.click(screen.getByRole('button', { name: t.retry }));
    expect(screen.getByText(t.retryNote)).toBeTruthy();
  });

  it('speaks English with the amounts and dates of the page', async () => {
    const en = getMessages('en').account.returns;
    await open(
      [request({ status: 'PREPARED', refundMxnCents: 48500, restock: true })],
      BOTH,
      'en'
    );
    expect(
      screen.getByRole('heading', { name: 'Order YEK-2026-AAAA0001' })
    ).toBeTruthy();
    expect(screen.getByText(en.reasons.DEFECT)).toBeTruthy();
    expect(screen.getByText(/Requested on Nov 25, 2026/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: en.confirm }));
    expect(screen.getByText(/\$485\.00 MXN will be refunded/)).toBeTruthy();
  });

  it('walks the board by cursor and starts again from its first page when the stage changes (FC 084 T2.6)', async () => {
    api.list.mockResolvedValue(page([request()], 'second'));
    render(
      <ReturnsConsole
        texts={t}
        storeTexts={PICKER}
        pager={PAGER}
        locale="es-MX"
        {...BOTH}
      />
    );
    await screen.findByText(fill(PAGER.pageNumber, { page: 1 }));
    expect(
      (
        screen.getByRole('button', {
          name: PAGER.previous,
        }) as HTMLButtonElement
      ).disabled
    ).toBe(true);
    api.list.mockResolvedValue(page([request({ id: 8 })]));
    fireEvent.click(screen.getByRole('button', { name: PAGER.next }));
    await screen.findByText(fill(PAGER.pageNumber, { page: 2 }));
    expect(api.list).toHaveBeenLastCalledWith({
      status: undefined,
      q: '',
      lang: 'es-MX',
      cursor: 'second',
    });
    expect(screen.queryByText(/Solicitudes en esta vista/)).toBeNull();
    api.list.mockResolvedValue(page([request()], 'second'));
    fireEvent.change(screen.getByLabelText(t.filterLabel), {
      target: { value: 'REQUESTED' },
    });
    await screen.findByText(fill(PAGER.pageNumber, { page: 1 }));
    expect(api.list).toHaveBeenLastCalledWith({
      status: 'REQUESTED',
      q: '',
      lang: 'es-MX',
      cursor: undefined,
    });
  });

  it('ignores the answer of a filter that is no longer the open one', async () => {
    let late: (value: ReturnType<typeof page>) => void = vi.fn();
    api.list.mockReturnValueOnce(
      new Promise((resolve) => {
        late = resolve;
      })
    );
    const { unmount } = render(
      <ReturnsConsole
        texts={t}
        storeTexts={PICKER}
        pager={PAGER}
        locale="es-MX"
        {...BOTH}
      />
    );
    unmount();
    late(page([request()]));
    await Promise.resolve();
    expect(screen.queryByText('Pedido YEK-2026-AAAA0001')).toBeNull();
  });
});

describe('returns of the counter on the board (FC 076 F4)', () => {
  /** The board with no requests yet. */
  const openEmpty = async (grants = BOTH) => {
    api.list.mockResolvedValue(page([]));
    render(
      <ReturnsConsole
        texts={t}
        storeTexts={PICKER}
        pager={PAGER}
        locale="es-MX"
        {...grants}
      />
    );
    await screen.findByText(t.empty);
  };

  const counter = request({
    status: 'PREPARED',
    refundMxnCents: 48500,
    restock: false,
    counter: true,
    processor: 'LOCAL',
    expectedRefundMethod: 'TERMINAL',
    fullOrderOnly: true,
    orderTotalMxnCents: 48500,
  });

  it('shows the way the sale was paid, with nothing to choose, and sends it with the terminal folio (FC 126 T2.1)', async () => {
    await open([counter]);
    api.confirm.mockResolvedValue(ok({ ...counter, status: 'REFUNDED' }));
    fireEvent.click(screen.getByRole('button', { name: t.confirm }));
    const form = screen.getByRole('form');
    expect(within(form).queryByRole('combobox')).toBeNull();
    expect(within(form).getByText(t.refundTerminal)).toBeTruthy();
    expect(within(form).queryByText(t.manualNote)).toBeNull();
    expect(within(form).queryByText(t.exception.toggle)).toBeNull();
    fireEvent.change(screen.getByLabelText(t.terminalReference), {
      target: { value: 'REV-9' },
    });
    fireEvent.submit(form);
    await waitFor(() =>
      expect(api.confirm).toHaveBeenCalledWith(7, {
        manualReference: 'REV-9',
        refundMethod: 'TERMINAL',
      })
    );
  });

  it('pays a cash sale back in cash, by product, with no reference to type (FC 126 T1.1)', async () => {
    const cash = {
      ...counter,
      expectedRefundMethod: 'CASH' as const,
      fullOrderOnly: false,
      restock: true,
    };
    await open([cash]);
    api.confirm.mockResolvedValue(ok({ ...cash, status: 'REFUNDED' }));
    fireEvent.click(screen.getByRole('button', { name: t.confirm }));
    expect(screen.getByText(t.refundCash)).toBeTruthy();
    expect(screen.queryByLabelText(t.terminalReference)).toBeNull();
    expect(screen.queryByText(t.writeOffReminder)).toBeNull();
    fireEvent.submit(screen.getByRole('form'));
    await waitFor(() =>
      expect(api.confirm).toHaveBeenCalledWith(7, { refundMethod: 'CASH' })
    );
  });

  it('prepares a terminal sale for its whole amount and reminds the write-off of the defective piece (FC 126 T2.2, P1)', async () => {
    const asked = {
      ...counter,
      status: 'REQUESTED' as const,
      refundMxnCents: null,
      restock: null,
    };
    await open([asked]);
    fireEvent.click(screen.getByRole('button', { name: t.prepare }));
    expect(screen.queryByLabelText(t.amount)).toBeNull();
    expect(
      screen.getByText(fill(t.wholeAmount, { amount: '$485.00 MXN' }))
    ).toBeTruthy();
    expect(screen.getByText(t.writeOffReminder)).toBeTruthy();
    fireEvent.click(screen.getByLabelText(t.restock));
    expect(screen.queryByText(t.writeOffReminder)).toBeNull();
    fireEvent.click(screen.getByLabelText(t.restock));
    api.prepare.mockResolvedValue(ok({ ...counter, restock: true }));
    fireEvent.submit(screen.getByRole('form'));
    await waitFor(() =>
      expect(api.prepare).toHaveBeenCalledWith(7, {
        refundMxnCents: 48500,
        restock: true,
      })
    );
    // Whoever confirms reads the reminder too: that is when the pieces go back.
    fireEvent.click(await screen.findByRole('button', { name: t.confirm }));
    expect(screen.getByText(t.writeOffReminder)).toBeTruthy();
  });

  it('reminds nothing when the client changed their mind: every piece is good', async () => {
    await open([{ ...counter, reason: 'CHANGED_MIND', restock: true }]);
    fireEvent.click(screen.getByRole('button', { name: t.confirm }));
    expect(screen.queryByText(t.writeOffReminder)).toBeNull();
  });

  it('once the API allows it, pays a cancelled card back in cash with its proof and a receipt to sign (FC 126 T1.3)', async () => {
    const print = vi.fn();
    vi.stubGlobal('print', print);
    const x = t.exception;
    await open([{ ...counter, cancelledCardExceptionAllowed: true }]);
    api.confirm.mockResolvedValue(ok({ ...counter, status: 'REFUNDED' }));
    fireEvent.click(screen.getByRole('button', { name: t.confirm }));
    expect(screen.queryByRole('region', { name: x.receiptTitle })).toBeNull();
    fireEvent.click(screen.getByLabelText(x.toggle));
    // The way is cash now, and the terminal gives no folio to copy.
    expect(screen.getByText(t.refundCash)).toBeTruthy();
    expect(screen.queryByLabelText(t.terminalReference)).toBeNull();
    const printer = screen.getByRole('button', { name: x.print });
    expect((printer as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(x.rejection), {
      target: { value: ' RECHAZO-51 ' },
    });
    fireEvent.submit(screen.getByRole('form'));
    expect(
      await screen.findByText(t.errors.EXCEPTION_PROOF_REQUIRED)
    ).toBeTruthy();
    expect(api.confirm).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(x.reason), {
      target: { value: 'La tarjeta fue cancelada' },
    });
    const receipt = screen.getByRole('region', { name: x.receiptTitle });
    expect(within(receipt).getByText('EXCEP-YEK-2026-AAAA0001-7')).toBeTruthy();
    expect(within(receipt).getByText('RECHAZO-51')).toBeTruthy();
    expect(within(receipt).getByText('$485.00 MXN')).toBeTruthy();
    fireEvent.click(printer);
    expect(print).toHaveBeenCalledOnce();
    fireEvent.submit(screen.getByRole('form'));
    await waitFor(() =>
      expect(api.confirm).toHaveBeenCalledWith(7, {
        refundMethod: 'CASH',
        cancelledCardException: true,
        terminalRejectionRef: 'RECHAZO-51',
        exceptionReason: 'La tarjeta fue cancelada',
        signedReceiptFolio: 'EXCEP-YEK-2026-AAAA0001-7',
      })
    );
    vi.unstubAllGlobals();
  });

  it('takes every product of a receipt, since a terminal sale only goes back whole (FC 126 T2.2)', async () => {
    await openEmpty();
    fireEvent.click(screen.getByRole('button', { name: t.counterTitle }));
    const add = screen.getByRole('button', { name: t.counterAdd });
    fireEvent.click(add);
    fireEvent.click(add);
    fireEvent.change(screen.getByLabelText(t.counterOrder), {
      target: { value: 'YEK-2026-AAAA0001' },
    });
    fireEvent.change(screen.getByLabelText(t.counterSku), {
      target: { value: 'PACK' },
    });
    fireEvent.change(screen.getByLabelText(`${t.counterSku} (3)`), {
      target: { value: 'LAMP' },
    });
    fireEvent.change(screen.getByLabelText(`${t.counterUnits} (3)`), {
      target: { value: '2' },
    });
    fireEvent.click(
      screen.getByRole('button', { name: fill(t.counterRemove, { number: 2 }) })
    );
    fireEvent.change(screen.getByLabelText(t.reasonLabel), {
      target: { value: 'DEFECT' },
    });
    api.counter.mockResolvedValue(no('TERMINAL_PARTIAL_RETURN_FORBIDDEN'));
    fireEvent.submit(screen.getByRole('form', { name: t.counterTitle }));
    expect(
      await screen.findByText(t.errors.TERMINAL_PARTIAL_RETURN_FORBIDDEN)
    ).toBeTruthy();
    expect(api.counter).toHaveBeenLastCalledWith({
      orderNumber: 'YEK-2026-AAAA0001',
      items: [
        { sku: 'PACK', quantity: 1 },
        { sku: 'LAMP', quantity: 2 },
      ],
      reason: 'DEFECT',
    });
  });

  it('creates the request of a counter sale and reads the board again', async () => {
    await openEmpty();
    fireEvent.click(screen.getByRole('button', { name: t.counterTitle }));
    const form = screen.getByRole('form', { name: t.counterTitle });
    fireEvent.submit(form);
    expect(screen.getByText(t.counterInvalid)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(t.counterOrder), {
      target: { value: ' YEK-2026-AAAA0001 ' },
    });
    fireEvent.change(screen.getByLabelText(t.counterSku), {
      target: { value: 'PACK ' },
    });
    fireEvent.change(screen.getByLabelText(t.reasonLabel), {
      target: { value: 'DEFECT' },
    });
    api.counter.mockResolvedValueOnce(no('ORDER_NOT_FOUND'));
    fireEvent.submit(form);
    await screen.findByText(t.errors.unknown);
    api.counter.mockResolvedValue(ok(counter));
    api.list.mockResolvedValue(page([counter]));
    fireEvent.submit(form);
    expect(
      await screen.findByText(
        fill(t.counterDone, { number: 'YEK-2026-AAAA0001' })
      )
    ).toBeTruthy();
    // Data the staff acts on: it stays until it is closed.
    fireEvent.click(screen.getByRole('button', { name: t.dismiss }));
    expect(
      screen.queryByText(fill(t.counterDone, { number: 'YEK-2026-AAAA0001' }))
    ).toBeNull();
    expect(api.counter).toHaveBeenLastCalledWith({
      orderNumber: 'YEK-2026-AAAA0001',
      items: [{ sku: 'PACK', quantity: 1 }],
      reason: 'DEFECT',
    });
    await waitFor(() => expect(api.list.mock.calls.length).toBeGreaterThan(1));
  });

  it('refuses units that are not a whole number, and closes with Cancel', async () => {
    await openEmpty();
    fireEvent.click(screen.getByRole('button', { name: t.counterTitle }));
    fireEvent.change(screen.getByLabelText(t.reasonLabel), {
      target: { value: 'DEFECT' },
    });
    for (const units of ['0', '1.5']) {
      fireEvent.change(screen.getByLabelText(t.counterUnits), {
        target: { value: units },
      });
      fireEvent.submit(screen.getByRole('form', { name: t.counterTitle }));
      expect(screen.getByText(t.counterInvalid)).toBeTruthy();
    }
    fireEvent.click(screen.getByRole('button', { name: t.cancel }));
    expect(screen.queryByRole('form', { name: t.counterTitle })).toBeNull();
    expect(api.counter).not.toHaveBeenCalled();
  });

  it('offers no counter return to who cannot prepare', async () => {
    await openEmpty({ canPrepare: false, canConfirm: true });
    expect(screen.queryByRole('button', { name: t.counterTitle })).toBeNull();
  });
});

describe('returns between stores (FC 131)', () => {
  const crossed = (overrides: Partial<ReturnView> = {}) =>
    request({
      counter: true,
      processor: 'LOCAL',
      locationId: 7,
      orderLocationId: 4,
      ...overrides,
    });
  const prepared = { status: 'PREPARED', refundMxnCents: 100 } as const;
  const wait = (text: string, store: string) => fill(text, { store });

  it('says which store received the return and which one sold it, and lists one store when chosen', async () => {
    worksIn(STORES);
    await open([crossed()]);
    expect(
      (await screen.findByText(`${t.receivedBy}:`)).parentElement?.textContent
    ).toBe(`${t.receivedBy}: Norte`);
    expect(screen.getByText(`${t.soldBy}:`).parentElement?.textContent).toBe(
      `${t.soldBy}: Bodega`
    );
    fireEvent.change(screen.getByLabelText(PICKER.label), {
      target: { value: '7' },
    });
    await waitFor(() =>
      expect(api.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ locationId: 7 })
      )
    );
  });

  it('works without the names of the stores for a role that may not read them', async () => {
    await open([crossed(), request({ id: 8, locationId: 7 })]);
    expect(screen.queryByText(`${t.receivedBy}:`)).toBeNull();
    expect(screen.getAllByRole('button', { name: t.prepare })).toHaveLength(2);
  });

  it('offers a refund on the terminal only to whoever works in the store that charged it (T1.4)', async () => {
    const terminal = crossed({ ...prepared, expectedRefundMethod: 'TERMINAL' });
    worksIn(STORES.slice(1));
    await open([terminal]);
    expect(
      await screen.findByText(wait(t.waitTerminal, 'Bodega'))
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: t.confirm })).toBeNull();
    cleanup();
    worksIn(STORES.slice(0, 1));
    await open([terminal]);
    await screen.findByText(fill(PICKER.only, { name: 'Bodega' }));
    expect(screen.getByRole('button', { name: t.confirm })).toBeTruthy();
    // While the cash for a cancelled card is allowed, the receiving store may take the step.
    cleanup();
    worksIn(STORES.slice(1));
    await open([{ ...terminal, cancelledCardExceptionAllowed: true }]);
    await screen.findByText(fill(PICKER.only, { name: 'Norte' }));
    expect(screen.getByRole('button', { name: t.confirm })).toBeTruthy();
  });

  it('leaves the preparation and the cash to the store that received it', async () => {
    worksIn(STORES.slice(0, 1));
    await open([
      crossed(),
      crossed({ ...prepared, id: 8, expectedRefundMethod: 'CASH' }),
      crossed({ id: 9, locationId: 11 }),
      crossed({ id: 10, status: 'REFUNDED', refundMxnCents: 100 }),
    ]);
    expect(
      await screen.findAllByText(wait(t.waitReceiver, 'Norte'))
    ).toHaveLength(2);
    // A store switched off since has no name in the directory.
    expect(screen.getByText(wait(t.waitReceiver, t.otherStore))).toBeTruthy();
    expect(screen.queryByRole('button', { name: t.prepare })).toBeNull();
    expect(screen.queryByRole('button', { name: t.confirm })).toBeNull();
  });

  it('receives a return in the store chosen, and asks for it when it is missing', async () => {
    worksIn(STORES);
    await open([]);
    await screen.findByLabelText(PICKER.label);
    fireEvent.click(screen.getByRole('button', { name: t.counterTitle }));
    const type = (label: string, value: string) =>
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    type(t.counterOrder, 'YEK-2026-AAAA0001');
    type(t.counterSku, 'E2E-0001');
    type(t.reasonLabel, 'DEFECT');
    const send = () =>
      fireEvent.submit(screen.getByRole('form', { name: t.counterTitle }));
    send();
    expect(screen.getByText(t.receivingRequired)).toBeTruthy();
    expect(api.counter).not.toHaveBeenCalled();
    type(t.receivingStore, '7');
    api.counter.mockResolvedValue(ok(crossed()));
    send();
    await waitFor(() =>
      expect(api.counter).toHaveBeenCalledWith(
        expect.objectContaining({ locationId: 7 })
      )
    );
  });

  it('receives in the only store without asking', async () => {
    worksIn(STORES.slice(1));
    await open([]);
    await screen.findByText(fill(PICKER.only, { name: 'Norte' }));
    fireEvent.click(screen.getByRole('button', { name: t.counterTitle }));
    fireEvent.change(screen.getByLabelText(t.reasonLabel), {
      target: { value: 'DEFECT' },
    });
    api.counter.mockResolvedValue(no('LOCATION_NOT_FOUND'));
    fireEvent.submit(screen.getByRole('form', { name: t.counterTitle }));
    expect(await screen.findByText(t.errors.LOCATION_NOT_FOUND)).toBeTruthy();
    expect(api.counter).toHaveBeenCalledWith(
      expect.objectContaining({ locationId: 7 })
    );
  });
});
