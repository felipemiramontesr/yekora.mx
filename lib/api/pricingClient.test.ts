/**
 * FC 085 evidence of the pricing client: only the filters given reach the address, the key of
 * idempotency travels with every write to its path, and each refusal is named by its code.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  createCoupon,
  createPromotion,
  listCoupons,
  listPromotions,
  patchCoupon,
  patchPromotion,
} from './pricingClient';

const answering = (status: number, body: unknown) =>
  vi.fn<typeof fetch>(
    async () => new Response(JSON.stringify(body), { status })
  );

const empty = { items: [], nextCursor: null, hasMore: false, limit: 50 };
const PROMOTION = {
  id: 3,
  productId: 7,
  sku: 'YEK-MOCH-01',
  nameEs: 'Mochila',
  nameEn: 'Backpack',
  regularPriceMxnCents: 185000,
  promoPriceMxnCents: 149000,
  startsAt: '2026-12-05T06:00:00.000Z',
  endsAt: '2026-12-31T06:00:00.000Z',
  isActive: true,
  createdAt: '2026-12-02T18:00:00.000Z',
};
const COUPON = {
  id: 5,
  code: 'VERANO10',
  discountType: 'PERCENT',
  discountValue: 10,
  minSubtotalMxnCents: 0,
  maxDiscountMxnCents: null,
  maxUses: null,
  maxUsesPerCustomer: 1,
  usedCount: 0,
  startsAt: '2026-12-05T06:00:00.000Z',
  endsAt: '2026-12-31T06:00:00.000Z',
  isActive: true,
  createdAt: '2026-12-02T18:00:00.000Z',
  scopeProductId: null,
  scopeProductSku: null,
  scopeDiscipline: null,
};
const addressOf = (fetchImpl: ReturnType<typeof answering>) =>
  String(fetchImpl.mock.calls[0][0]).replace(/^https?:\/\/[^/]+/, '');
const initOf = (fetchImpl: ReturnType<typeof answering>) =>
  fetchImpl.mock.calls[0][1] as RequestInit & {
    headers: Record<string, string>;
  };

describe('the lists', () => {
  it('asks for offers and coupons with only the filters given', async () => {
    const active = answering(200, empty);
    await listPromotions({ activeOnly: true }, active);
    expect(addressOf(active)).toBe(
      '/v1/admin/pricing/promotions?activeOnly=true'
    );
    const bare = answering(200, empty);
    await expect(listPromotions({}, bare)).resolves.toEqual({
      ok: true,
      data: empty,
    });
    expect(addressOf(bare)).toBe('/v1/admin/pricing/promotions');
    const full = answering(200, empty);
    await listCoupons({ activeOnly: true, cursor: 'abc' }, full);
    expect(addressOf(full)).toBe(
      '/v1/admin/pricing/coupons?activeOnly=true&cursor=abc'
    );
    const none = answering(200, empty);
    await listCoupons({ activeOnly: false }, none);
    expect(addressOf(none)).toBe('/v1/admin/pricing/coupons');
    // The language goes only with words to look for (FC 105 F2).
    const searched = answering(200, empty);
    await listPromotions({ q: 'moch', lang: 'es-MX' }, searched);
    expect(addressOf(searched)).toBe(
      '/v1/admin/pricing/promotions?q=moch&lang=es-MX'
    );
    const blank = answering(200, empty);
    await listCoupons({ q: '', lang: 'es-MX' }, blank);
    expect(addressOf(blank)).toBe('/v1/admin/pricing/coupons');
    const coupons = answering(200, empty);
    await listCoupons({ q: 'verano', lang: 'en' }, coupons);
    expect(addressOf(coupons)).toBe(
      '/v1/admin/pricing/coupons?q=verano&lang=en'
    );
  });

  it('names a refusal by its code, and the limit by itself', async () => {
    await expect(
      listPromotions({}, answering(400, { detail: 'INVALID_CURSOR' }))
    ).resolves.toEqual({ ok: false, reason: 'INVALID_CURSOR' });
    await expect(listPromotions({}, answering(429, {}))).resolves.toEqual({
      ok: false,
      reason: 'rate_limited',
    });
    await expect(
      listPromotions({}, answering(500, { detail: 'SOMETHING' }))
    ).resolves.toEqual({ ok: false, reason: 'unknown' });
  });
});

describe('the writes', () => {
  it('creates and changes an offer with its key, at its path', async () => {
    const created = answering(201, PROMOTION);
    await expect(
      createPromotion(
        {
          productId: 7,
          promoPriceMxnCents: 149000,
          startsAt: PROMOTION.startsAt,
          endsAt: PROMOTION.endsAt,
        },
        'key-1',
        created
      )
    ).resolves.toEqual({ ok: true, data: PROMOTION });
    expect(addressOf(created)).toBe('/v1/admin/pricing/promotions');
    expect(initOf(created).method).toBe('POST');
    expect(initOf(created).headers['Idempotency-Key']).toBe('key-1');
    const changed = answering(200, PROMOTION);
    await patchPromotion(3, { isActive: false }, 'key-2', changed);
    expect(addressOf(changed)).toBe('/v1/admin/pricing/promotions/3');
    expect(initOf(changed).method).toBe('PATCH');
  });

  it('creates and changes a coupon with a new UUIDv4 when no key is given', async () => {
    const created = answering(409, { detail: 'COUPON_CODE_EXISTS' });
    await expect(
      createCoupon(
        {
          code: 'VERANO10',
          discountType: 'PERCENT',
          discountValue: 10,
          minSubtotalMxnCents: 0,
          maxDiscountMxnCents: null,
          maxUses: null,
          maxUsesPerCustomer: 1,
          startsAt: COUPON.startsAt,
          endsAt: COUPON.endsAt,
        },
        undefined,
        created
      )
    ).resolves.toEqual({ ok: false, reason: 'COUPON_CODE_EXISTS' });
    expect(initOf(created).headers['Idempotency-Key']).toMatch(
      /^[0-9a-f-]{36}$/
    );
    const changed = answering(200, COUPON);
    await expect(
      patchCoupon(5, { maxUses: 50 }, undefined, changed)
    ).resolves.toEqual({
      ok: true,
      data: COUPON,
    });
    expect(addressOf(changed)).toBe('/v1/admin/pricing/coupons/5');
  });

  it.each([
    [400, 'COUPON_SCOPE_CONFLICT'],
    [422, 'COUPON_SCOPE_TARGET_INVALID'],
  ] as const)(
    'names why a scope was refused: %i %s (FC 113)',
    async (status, reason) => {
      await expect(
        patchCoupon(
          5,
          { scopeProductId: 7 },
          undefined,
          answering(status, { detail: reason })
        )
      ).resolves.toEqual({ ok: false, reason });
    }
  );
});
