/**
 * FC 084 evidence of the inventory client: only the filters that were given reach the address,
 * the key of idempotency travels with a movement, and each refusal is named by its code.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  listMovements,
  listStock,
  receiveBatch,
  recordMovement,
} from './inventoryClient';

const answering = (status: number, body: unknown) =>
  vi.fn<typeof fetch>(
    async () => new Response(JSON.stringify(body), { status })
  );

const empty = { items: [], nextCursor: null, hasMore: false, limit: 50 };
const movement = {
  productId: 1,
  movementType: 'STOCK_IN' as const,
  quantityDelta: 5,
  reason: 'Recepción F-104',
};
const recorded = {
  id: 9,
  productId: 1,
  movementType: 'STOCK_IN',
  quantityDelta: 5,
  stockBefore: 1,
  stockAfter: 6,
};

const addressOf = (fetchImpl: ReturnType<typeof answering>) =>
  String(fetchImpl.mock.calls[0][0]).replace(/^https?:\/\/[^/]+/, '');

describe('the lists', () => {
  it('asks for the stock with only the filters given', async () => {
    const bare = answering(200, empty);
    await expect(
      listStock({ q: '', lowStockOnly: false }, bare)
    ).resolves.toEqual({ ok: true, data: empty });
    expect(addressOf(bare)).toBe('/v1/admin/inventory/summary?limit=100');

    const full = answering(200, empty);
    await listStock({ q: 'moch', lowStockOnly: true, cursor: 'abc' }, full);
    expect(addressOf(full)).toBe(
      '/v1/admin/inventory/summary?q=moch&lowStockOnly=true&limit=100&cursor=abc'
    );
  });

  it('asks for the ledger with only the filters given', async () => {
    const full = answering(200, empty);
    await listMovements(
      { sku: 'YEK-1', movementType: 'POS_SALE', cursor: 'abc' },
      full
    );
    expect(addressOf(full)).toBe(
      '/v1/admin/inventory/movements?sku=YEK-1&movementType=POS_SALE&cursor=abc'
    );

    const searched = answering(200, empty);
    await listMovements({ q: 'merma', lang: 'es-MX' }, searched);
    expect(addressOf(searched)).toBe(
      '/v1/admin/inventory/movements?q=merma&lang=es-MX'
    );
  });
});

describe('the transfer of a movement (FC 139)', () => {
  const movement = {
    id: 1,
    createdAt: '2026-12-28T18:00:00.000Z',
    productId: 1,
    sku: 'YEK-1',
    nameEs: 'Mochila',
    nameEn: 'Pack',
    movementType: 'TRANSFER_OUT',
    quantityDelta: -2,
    stockBefore: 5,
    stockAfter: 3,
    reason: 'Traspaso #12',
    orderNumber: null,
    returnId: null,
  };

  it.each([
    ['its number', { transferId: 12 }],
    ['no transfer', { transferId: null }],
    ['an API from before, which does not send it', {}],
  ])('reads the ledger with %s', async (_case, sent) => {
    const items = [{ ...movement, ...sent }];
    await expect(
      listMovements({}, answering(200, { ...empty, items }))
    ).resolves.toMatchObject({ ok: true, data: { items } });
  });
});

describe('one store (FC 131)', () => {
  it('names it in both lists, and not when it was not chosen', async () => {
    const asked = answering(200, empty);
    await listStock({ locationId: 7 }, asked);
    expect(addressOf(asked)).toBe(
      '/v1/admin/inventory/summary?locationId=7&limit=100'
    );
    const ledger = answering(200, empty);
    await listMovements({ locationId: 7 }, ledger);
    expect(addressOf(ledger)).toBe(
      '/v1/admin/inventory/movements?locationId=7'
    );
  });
});

describe('recording a movement', () => {
  it('sends the movement with the key given, or a new UUIDv4', async () => {
    const given = answering(201, recorded);
    await expect(recordMovement(movement, 'the-key', given)).resolves.toEqual({
      ok: true,
      data: recorded,
    });
    const init = given.mock.calls[0][1] as RequestInit;
    expect(init).toMatchObject({
      method: 'POST',
      credentials: 'include',
      body: JSON.stringify(movement),
    });
    expect(init.headers).toMatchObject({ 'Idempotency-Key': 'the-key' });

    const fresh = answering(201, recorded);
    await recordMovement(movement, undefined, fresh);
    expect(
      (fresh.mock.calls[0][1] as RequestInit).headers as Record<string, string>
    ).toHaveProperty(
      'Idempotency-Key',
      expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4/)
    );
  });

  it.each([
    [409, { detail: 'INV_STOCK_NEGATIVE_REJECT' }, 'INV_STOCK_NEGATIVE_REJECT'],
    [403, { detail: 'PERMISSION_DENIED' }, 'PERMISSION_DENIED'],
    [429, { detail: 'anything' }, 'rate_limited'],
    [500, { detail: 'SOMETHING_ELSE' }, 'unknown'],
    [502, 'not an object', 'unknown'],
  ])('names a %i %j as %s', async (status, body, reason) => {
    await expect(
      recordMovement(movement, 'k', answering(status, body))
    ).resolves.toEqual({ ok: false, reason });
  });
});

describe('receiving a whole grid (FC 148 F4)', () => {
  const batch = {
    items: [{ productId: 1, quantityDelta: 5 }],
    reason: 'Factura F-104',
    locationId: 7,
  };

  it('sends every row under one key and reads what each one left', async () => {
    const data = {
      items: [
        { productId: 1, quantityDelta: 5, stockBefore: 1, stockAfter: 6 },
      ],
    };
    const sent = answering(201, data);
    await expect(receiveBatch(batch, 'the-key', sent)).resolves.toEqual({
      ok: true,
      data,
    });
    expect(addressOf(sent)).toBe('/v1/admin/inventory/adjustments/batch');
    expect(sent.mock.calls[0][1]).toMatchObject({
      method: 'POST',
      body: JSON.stringify(batch),
      headers: { 'Idempotency-Key': 'the-key' },
    });
  });

  it('names why none of it entered', async () => {
    await expect(
      receiveBatch(
        batch,
        'k',
        answering(400, { detail: 'INV_STOCK_CAP_EXCEEDED' })
      )
    ).resolves.toEqual({ ok: false, reason: 'INV_STOCK_CAP_EXCEEDED' });
  });
});
