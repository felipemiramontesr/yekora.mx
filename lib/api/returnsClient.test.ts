import { describe, expect, it, vi } from 'vitest';
import {
  confirmReturn,
  listBuyerReturns,
  listReturns,
  prepareReturn,
  readCounterReturnOrder,
  requestCounterReturn,
  requestReturn,
} from './returnsClient';

const RETURN = {
  id: 7,
  orderNumber: 'YEK-2026-AAAA0001',
  status: 'REQUESTED',
  reason: 'DEFECT',
  comment: null,
  items: [{ sku: 'E2E-0001', quantity: 1 }],
  refundMxnCents: null,
  restock: null,
  createdAt: '2026-11-25T18:00:00.000Z',
  preparedAt: null,
  confirmedAt: null,
  counter: false,
};

/** A fetch that answers once with `status` and `body`. */
const answering = (status: number, body: unknown) =>
  vi.fn<typeof fetch>(
    async () =>
      new Response(body === undefined ? null : JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      })
  );

/** The Idempotency-Key a call carried, or undefined. */
const keyOf = (init: RequestInit | undefined) =>
  (init?.headers as Record<string, string>)['Idempotency-Key'];

describe('client of the returns screens (FC 073 F0)', () => {
  it('asks for a return with the cookie and a fresh Idempotency-Key (T2.2)', async () => {
    const fetchImpl = answering(201, RETURN);
    const input = {
      items: [{ sku: 'E2E-0001', quantity: 1 }],
      reason: 'DEFECT' as const,
    };
    await expect(
      requestReturn('YEK-2026-AAAA0001', input, fetchImpl)
    ).resolves.toEqual({ ok: true, data: RETURN });
    await requestReturn('YEK-2026-AAAA0001', input, fetchImpl);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(
      'https://apiv1.yekora.mx/v1/account/orders/YEK-2026-AAAA0001/returns'
    );
    expect(init?.method).toBe('POST');
    expect(init?.credentials).toBe('include');
    expect(JSON.parse(init?.body as string)).toEqual(input);
    expect(keyOf(init)).toMatch(/^[0-9a-f-]{36}$/);
    expect(keyOf(fetchImpl.mock.calls[1][1])).not.toBe(keyOf(init));
  });

  it('lists the board with no filter, or with one stage and a cursor, and no key', async () => {
    const page = {
      items: [RETURN],
      nextCursor: null,
      hasMore: false,
      limit: 50,
    };
    const fetchImpl = answering(200, page);
    await expect(listReturns({}, fetchImpl)).resolves.toEqual({
      ok: true,
      data: page,
    });
    await listReturns(
      { status: 'PREPARED', channel: 'pos', cursor: 'abc' },
      fetchImpl
    );
    expect(fetchImpl.mock.calls[0][0]).toBe(
      'https://apiv1.yekora.mx/v1/admin/returns'
    );
    expect(fetchImpl.mock.calls[1][0]).toBe(
      'https://apiv1.yekora.mx/v1/admin/returns?status=PREPARED&channel=pos&cursor=abc'
    );
    // FC 131: one store, at either end of the return.
    const ofStore = answering(200, page);
    await listReturns({ locationId: 7, q: 'ana' }, ofStore);
    expect(ofStore.mock.calls[0][0]).toBe(
      'https://apiv1.yekora.mx/v1/admin/returns?locationId=7&q=ana'
    );
    // FC 105 F2: the language goes only with words to look for.
    await listReturns({ q: 'ana ruiz', lang: 'es-MX' }, fetchImpl);
    await listReturns({ q: '', lang: 'es-MX' }, fetchImpl);
    await listReturns({ q: 'ana' }, fetchImpl);
    expect(fetchImpl.mock.calls.slice(2).map((call) => call[0])).toEqual([
      'https://apiv1.yekora.mx/v1/admin/returns?q=ana+ruiz&lang=es-MX',
      'https://apiv1.yekora.mx/v1/admin/returns',
      'https://apiv1.yekora.mx/v1/admin/returns?q=ana',
    ]);
    const [, init] = fetchImpl.mock.calls[0];
    expect(keyOf(init)).toBeUndefined();
    expect(init?.body).toBeUndefined();
  });

  it('looks an order up for the counter, without a key (FC 145)', async () => {
    const order = {
      orderNumber: 'YEK-2026-AAAA0001',
      channel: 'pos',
      delivered: true,
      deliveredAt: '2026-12-01T18:00:00.000Z',
      withinWindow: true,
      withinRevocation: false,
      fullOrderOnly: false,
      expectedRefundMethod: 'CASH',
      orderLocationId: 4,
      lines: [],
      openRequests: [],
    };
    const fetchImpl = answering(200, order);
    await expect(
      readCounterReturnOrder('YEK-2026-AAAA0001', fetchImpl)
    ).resolves.toEqual({ ok: true, data: order });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(
      'https://apiv1.yekora.mx/v1/admin/returns/pos/orders/YEK-2026-AAAA0001'
    );
    expect(init?.method).toBe('GET');
    expect(keyOf(init)).toBeUndefined();
    // Anything of the buyer in the answer is outside the contract.
    await expect(
      readCounterReturnOrder(
        'YEK-2026-AAAA0001',
        answering(200, { ...order, customerName: 'x' })
      )
    ).resolves.toEqual({ ok: false, reason: 'invalid' });
    await expect(
      readCounterReturnOrder(
        'YEK-2026-AAAA0001',
        answering(404, { detail: 'ORDER_NOT_FOUND' })
      )
    ).resolves.toEqual({ ok: false, reason: 'ORDER_NOT_FOUND' });
  });

  it('reads the buyer’s own returns by cursor, and refuses an answer with a field of the staff (FC 134)', async () => {
    const mine = {
      id: 7,
      orderNumber: 'YEK-2026-AAAA0001',
      status: 'REFUNDED',
      reason: 'LATE_PAYMENT',
      comment: null,
      items: [],
      refundMxnCents: 48500,
      createdAt: '2026-12-01T18:00:00.000Z',
      confirmedAt: '2026-12-02T18:00:00.000Z',
    };
    const page = (item: object) => ({
      items: [item],
      nextCursor: null,
      hasMore: false,
      limit: 20,
    });
    const fetchImpl = answering(200, page(mine));
    await expect(listBuyerReturns(undefined, fetchImpl)).resolves.toEqual({
      ok: true,
      data: page(mine),
    });
    await listBuyerReturns('a+b', fetchImpl);
    expect(fetchImpl.mock.calls.map((call) => call[0])).toEqual([
      'https://apiv1.yekora.mx/v1/account/returns',
      'https://apiv1.yekora.mx/v1/account/returns?cursor=a%2Bb',
    ]);
    expect(keyOf(fetchImpl.mock.calls[0][1])).toBeUndefined();
    await expect(
      listBuyerReturns(
        undefined,
        answering(200, page({ ...mine, preparedAt: null }))
      )
    ).resolves.toEqual({ ok: false, reason: 'invalid' });
  });

  it('prepares with a fresh Idempotency-Key (T2.2)', async () => {
    const fetchImpl = answering(200, { ...RETURN, status: 'PREPARED' });
    await expect(
      prepareReturn(7, { refundMxnCents: 48500, restock: true }, fetchImpl)
    ).resolves.toMatchObject({ ok: true });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://apiv1.yekora.mx/v1/admin/returns/7/prepare');
    expect(keyOf(init)).toMatch(/^[0-9a-f-]{36}$/);
    expect(JSON.parse(init?.body as string)).toEqual({
      refundMxnCents: 48500,
      restock: true,
    });
  });

  it('confirms with no Idempotency-Key: the stage machine makes it safe to repeat', async () => {
    const fetchImpl = answering(200, { ...RETURN, status: 'REFUNDED' });
    await expect(
      confirmReturn(7, { manualReference: 'MP-123' }, fetchImpl)
    ).resolves.toMatchObject({ ok: true });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://apiv1.yekora.mx/v1/admin/returns/7/confirm');
    expect(keyOf(init)).toBeUndefined();
    expect(JSON.parse(init?.body as string)).toEqual({
      manualReference: 'MP-123',
    });
  });

  it.each([
    [400, 'RETURN_PAYLOAD_INVALID'],
    [400, 'IDEMP_KEY_MISSING'],
    [403, 'DUAL_CONTROL_VIOLATION_REJECT'],
    [403, 'PERMISSION_DENIED'],
    [404, 'RETURN_NOT_FOUND'],
    [409, 'WINDOW_EXPIRED_REJECT'],
    [409, 'RETURN_NOT_PREPARED_REJECT'],
    [502, 'REFUND_PROCESSOR_ERROR'],
    [502, 'REFUND_PROCESSOR_PERMISSION_DENIED'],
    [503, 'REFUND_PROCESSOR_UNAVAILABLE'],
  ])('names the refusal %i %s by its machine code', async (status, code) => {
    const fetchImpl = answering(status, { detail: code });
    await expect(confirmReturn(7, {}, fetchImpl)).resolves.toEqual({
      ok: false,
      reason: { code, processorError: null },
    });
  });

  it('keeps an unknown code as unknown and a 429 as rate_limited', async () => {
    const reasonOf = (code: string) => ({
      ok: false,
      reason: { code, processorError: null },
    });
    await expect(
      confirmReturn(7, {}, answering(500, { detail: 'SOMETHING_NEW' }))
    ).resolves.toEqual(reasonOf('unknown'));
    await expect(
      confirmReturn(7, {}, answering(500, undefined))
    ).resolves.toEqual(reasonOf('unknown'));
    await expect(
      confirmReturn(7, {}, answering(429, undefined))
    ).resolves.toEqual(reasonOf('rate_limited'));
  });

  it('keeps what the processor said when a refund step fails (FC 109 T2.2)', async () => {
    const processorError = {
      httpStatus: 403,
      type: 'invalid_request_error',
      code: null,
      param: null,
      step: 'create_refund',
    };
    const said = {
      detail: 'REFUND_PROCESSOR_PERMISSION_DENIED',
      processorError,
    };
    const expected = {
      ok: false,
      reason: { code: 'REFUND_PROCESSOR_PERMISSION_DENIED', processorError },
    };
    await expect(confirmReturn(7, {}, answering(502, said))).resolves.toEqual(
      expected
    );
    await expect(
      prepareReturn(
        7,
        { refundMxnCents: 1, restock: false },
        answering(502, said)
      )
    ).resolves.toEqual(expected);
  });

  it('drops what the processor said when it is outside the contract', async () => {
    const said = {
      detail: 'REFUND_PROCESSOR_ERROR',
      processorError: { httpStatus: 402, message: 'rk_live_x' },
    };
    await expect(confirmReturn(7, {}, answering(502, said))).resolves.toEqual({
      ok: false,
      reason: { code: 'REFUND_PROCESSOR_ERROR', processorError: null },
    });
  });

  it('leaves a transport failure of a refund step as a plain reason', async () => {
    const down = vi.fn<typeof fetch>(async () => {
      throw new TypeError('network');
    });
    await expect(confirmReturn(7, {}, down)).resolves.toEqual({
      ok: false,
      reason: 'offline',
    });
  });

  it('calls an answer outside the contract invalid, and being offline offline', async () => {
    await expect(
      listReturns({}, answering(200, { items: 'no' }))
    ).resolves.toEqual({ ok: false, reason: 'invalid' });
    const down = vi.fn<typeof fetch>(async () => {
      throw new TypeError('network');
    });
    await expect(listReturns({}, down)).resolves.toEqual({
      ok: false,
      reason: 'offline',
    });
  });
});

describe('client of the counter return (FC 076)', () => {
  it('posts the order and its lines with a fresh Idempotency-Key', async () => {
    const fetchImpl = answering(201, { ...RETURN, counter: true });
    await expect(
      requestCounterReturn(
        {
          orderNumber: 'YEK-2026-AAAA0001',
          items: [{ sku: 'E2E-0001', quantity: 1 }],
          reason: 'DEFECT',
        },
        fetchImpl
      )
    ).resolves.toMatchObject({ ok: true });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://apiv1.yekora.mx/v1/admin/returns/pos');
    expect(keyOf(init)).toMatch(/^[0-9a-f-]{36}$/);
  });
});
