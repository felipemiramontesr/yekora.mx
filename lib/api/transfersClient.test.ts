/**
 * FC 131 F1 evidence of the transfers client: only the filters given reach the address, every step
 * goes to its own route under its key, and each refusal is named by its code.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  listTransfers,
  receiveTransfer,
  requestTransfer,
  stepTransfer,
} from './transfersClient';

const API = 'https://apiv1.yekora.mx/v1/admin/inventory/transfers';
const TRANSFER = {
  id: 3,
  fromLocationId: 4,
  fromLocationName: 'Bodega',
  toLocationId: 7,
  toLocationName: 'Norte',
  status: 'REQUESTED',
  reason: 'Surtir la tienda',
  discrepancyNote: null,
  createdAt: '2026-12-25T18:00:00.000Z',
  dispatchedAt: null,
  receivedAt: null,
  cancelledAt: null,
  dispatchedByYou: false,
  items: [
    {
      productId: 1,
      sku: 'YEK-1',
      nameEs: 'Mochila',
      nameEn: 'Backpack',
      quantityRequested: 2,
      quantityReceived: null,
    },
  ],
};

const answering = (status: number, body: unknown) =>
  vi.fn<typeof fetch>(
    async () => new Response(JSON.stringify(body), { status })
  );

describe('the transfers client', () => {
  it('lists with only the filters given', async () => {
    const page = {
      items: [TRANSFER],
      nextCursor: null,
      hasMore: false,
      limit: 50,
    };
    const f = answering(200, page);
    await expect(listTransfers({}, f)).resolves.toEqual({
      ok: true,
      data: page,
    });
    await listTransfers(
      { status: 'IN_TRANSIT', locationId: 7, cursor: 'c' },
      f
    );
    expect(f.mock.calls.map(([url]) => url)).toEqual([
      API,
      `${API}?status=IN_TRANSIT&locationId=7&cursor=c`,
    ]);
  });

  it('sends each step to its route, under its key', async () => {
    const f = answering(200, TRANSFER);
    const asked = {
      fromLocationId: 4,
      toLocationId: 7,
      reason: 'Surtir la tienda',
      items: [{ productId: 1, quantity: 2 }],
    };
    const counted = {
      items: [{ productId: 1, quantityReceived: 1 }],
      discrepancyNote: 'Llegó una sola',
    };
    await requestTransfer(asked, 'k-1', f);
    await stepTransfer(3, 'dispatch', 'k-2', f);
    await stepTransfer(3, 'cancel', 'k-3', f);
    await receiveTransfer(3, counted, 'k-4', f);
    expect(
      f.mock.calls.map(([url, init]) => [
        url,
        init?.method,
        init?.body,
        (init?.headers as Record<string, string>)['Idempotency-Key'],
      ])
    ).toEqual([
      [API, 'POST', JSON.stringify(asked), 'k-1'],
      [`${API}/3/dispatch`, 'POST', '{}', 'k-2'],
      [`${API}/3/cancel`, 'POST', '{}', 'k-3'],
      [`${API}/3/receive`, 'POST', JSON.stringify(counted), 'k-4'],
    ]);
  });

  it('names a refusal by its code', async () => {
    await expect(
      stepTransfer(
        3,
        'dispatch',
        'k',
        answering(409, { detail: 'TRANSFER_STOCK_INSUFFICIENT' })
      )
    ).resolves.toEqual({ ok: false, reason: 'TRANSFER_STOCK_INSUFFICIENT' });
  });
});
