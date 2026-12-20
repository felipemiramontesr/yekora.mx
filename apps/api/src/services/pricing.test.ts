/**
 * FC 085 evidence of the pricing engine: T1.2 and T1.3 row by row (judgeCoupon), the clipping
 * to the $10.00 floor, the reservation, release and confirmation of a coupon (T2.3), and the
 * console's writes in the order of T1.1 with their audit (T2.2, T2.4).
 */
import { describe, expect, it } from 'vitest';
import type { Db, TxQuery } from './db';
import {
  commitCoupon,
  type CouponRow,
  createCoupon,
  createPromotion,
  judgeCoupon,
  linkedToScope,
  listCoupons,
  listPromotions,
  lockCoupon,
  patchCoupon,
  patchPromotion,
  readCoupon,
  recommitCoupon,
  releaseCoupons,
  reserveCoupon,
} from './pricing';

const coupon = (over: Partial<CouponRow> = {}): CouponRow => ({
  id: 5,
  code: 'VERANO10',
  discount_type: 'PERCENT',
  discount_value: 10,
  min_subtotal_mxn_cents: 0,
  max_discount_mxn_cents: null,
  max_uses: null,
  max_uses_per_customer: null,
  used_count: 0,
  is_active: 1,
  in_window: 1,
  scope_product_id: null,
  scope_category_id: null,
  ...over,
});

/** One line of the cart: product 7 of discipline 2, unless a case says otherwise. */
const line = (totalMxnCents: number, productId = 7, categoryId = 2) => ({
  productId,
  categoryId,
  totalMxnCents,
});

/** A transaction that answers each statement by its opening words and records what it got. */
function scripted(
  answers: [string, (params: readonly unknown[]) => unknown][]
) {
  const sql: { text: string; params: readonly unknown[] }[] = [];
  const tx: TxQuery & Db = {
    async query<Row>(text: string, params: readonly unknown[] = []) {
      sql.push({ text, params });
      const answer = answers.find(([opening]) => text.startsWith(opening));
      return (answer ? answer[1](params) : []) as Row[];
    },
    ping: async () => undefined,
    close: async () => undefined,
  };
  return {
    tx,
    sql,
    audits: () =>
      sql.filter(({ text }) => text.startsWith('INSERT INTO audit_log')),
  };
}

describe('T1.2 · CouponEligibilityGate(E, A, W, M), in order', () => {
  it.each([
    ['E ⊥', undefined, 'COUPON_NOT_FOUND'],
    ['A ⊥', coupon({ is_active: 0, in_window: 0 }), 'COUPON_INACTIVE'],
    [
      'W ⊥',
      coupon({ in_window: 0, min_subtotal_mxn_cents: 999_999 }),
      'COUPON_EXPIRED_OR_NOT_STARTED',
    ],
    [
      'M ⊥',
      coupon({ min_subtotal_mxn_cents: 50_001 }),
      'COUPON_MIN_SUBTOTAL_NOT_MET',
    ],
  ] as const)('%s refuses with %s', (_row, row, refusal) => {
    expect(judgeCoupon(row, [line(50_000)], 0)).toEqual({ ok: false, refusal });
  });
});

describe('T1.3 · CouponCapacityAndFloorGate(G, C, F), in order', () => {
  it('G ⊥: the global limit is spent', () => {
    expect(
      judgeCoupon(
        coupon({ max_uses: 3, used_count: 3, max_uses_per_customer: 1 }),
        [line(50_000)],
        1
      )
    ).toEqual({ ok: false, refusal: 'COUPON_USAGE_LIMIT_REACHED' });
  });

  it('C ⊥: this buyer spent theirs, and C is not judged while the buyer is unknown (the cart)', () => {
    const limited = coupon({ max_uses_per_customer: 1 });
    expect(judgeCoupon(limited, [line(50_000)], 1)).toEqual({
      ok: false,
      refusal: 'COUPON_CUSTOMER_LIMIT_REACHED',
    });
    expect(judgeCoupon(limited, [line(50_000)], null)).toMatchObject({
      ok: true,
    });
  });

  it('F ⊥: the items are already at the floor, so the clipped discount is zero', () => {
    expect(judgeCoupon(coupon(), [line(1000)], 0)).toEqual({
      ok: false,
      refusal: 'COUPON_MIN_CHARGE_REJECT',
    });
  });

  it('G ∧ C ∧ F: a percentage of the items, rounded to the cent', () => {
    expect(
      judgeCoupon(coupon({ discount_value: 15 }), [line(33_333)], 0)
    ).toEqual({
      ok: true,
      couponId: 5,
      code: 'VERANO10',
      discountMxnCents: 5000,
      clippedToFloor: false,
      lineDiscountsMxnCents: [5000],
    });
  });

  it('caps a discount at its ceiling, and a fixed amount is the amount', () => {
    expect(
      judgeCoupon(
        coupon({ discount_value: 50, max_discount_mxn_cents: 3000 }),
        [line(50_000)],
        0
      )
    ).toMatchObject({ discountMxnCents: 3000, clippedToFloor: false });
    expect(
      judgeCoupon(
        coupon({ discount_type: 'FIXED_MXN', discount_value: 20_000 }),
        [line(50_000)],
        0
      )
    ).toMatchObject({ discountMxnCents: 20_000, clippedToFloor: false });
  });

  it('clips a discount so the items keep $10.00, and says so (783_AN: 90 % of $15.00)', () => {
    expect(
      judgeCoupon(coupon({ discount_value: 90 }), [line(1500)], 0)
    ).toEqual({
      ok: true,
      couponId: 5,
      code: 'VERANO10',
      discountMxnCents: 500,
      clippedToFloor: true,
      lineDiscountsMxnCents: [500],
    });
  });
});

describe('a coupon that covers one product or one discipline (FC 113 T1.3, T2.2)', () => {
  const TENT = line(100_000, 7, 2);
  const LAMP = line(100_000, 8, 3);

  it('discounts only its product, and only its discipline', () => {
    for (const scope of [{ scope_product_id: 7 }, { scope_category_id: 2 }]) {
      expect(
        judgeCoupon(coupon({ discount_value: 20, ...scope }), [LAMP, TENT], 0)
      ).toMatchObject({
        discountMxnCents: 20_000,
        lineDiscountsMxnCents: [0, 20_000],
      });
    }
  });

  it('covers a product linked to its discipline that has another as the main one (FC 114 T2.3)', () => {
    expect(
      judgeCoupon(
        coupon({ discount_value: 20, scope_category_id: 2 }),
        [
          { ...LAMP, linkedToScope: true },
          { ...line(100_000, 9, 4), linkedToScope: false },
        ],
        0
      )
    ).toMatchObject({
      discountMxnCents: 20_000,
      lineDiscountsMxnCents: [20_000, 0],
    });
  });

  it('asks which products are linked only for a coupon by discipline and a cart with something (FC 114 T2.3)', async () => {
    const { tx, sql } = scripted([
      [
        'SELECT product_id FROM product_categories',
        () => [{ product_id: '8' }],
      ],
    ]);
    const byDiscipline = coupon({ scope_category_id: 2 });
    expect(await linkedToScope(tx, undefined, [7])).toEqual(new Set());
    expect(await linkedToScope(tx, coupon({}), [7])).toEqual(new Set());
    expect(await linkedToScope(tx, byDiscipline, [])).toEqual(new Set());
    expect(sql).toEqual([]);
    expect(await linkedToScope(tx, byDiscipline, [7, 8])).toEqual(new Set([8]));
    expect(sql[0].params).toEqual([2, [7, 8]]);
  });

  it('never takes a fixed amount above what it covers, nor the order below $10.00', () => {
    const fixed = coupon({
      discount_type: 'FIXED_MXN',
      discount_value: 150_000,
      scope_product_id: 7,
    });
    expect(judgeCoupon(fixed, [TENT, LAMP], 0)).toMatchObject({
      discountMxnCents: 100_000,
      clippedToFloor: false,
    });
    expect(judgeCoupon(fixed, [TENT], 0)).toMatchObject({
      discountMxnCents: 99_000,
      clippedToFloor: true,
    });
  });

  it('measures its minimum on what it covers, not on the order', () => {
    expect(
      judgeCoupon(
        coupon({ min_subtotal_mxn_cents: 150_000, scope_product_id: 7 }),
        [TENT, LAMP],
        0
      )
    ).toEqual({ ok: false, refusal: 'COUPON_MIN_SUBTOTAL_NOT_MET' });
  });

  it('says the cart has nothing it covers, before any limit of use (G ⊥)', () => {
    expect(
      judgeCoupon(
        coupon({ scope_product_id: 9, max_uses: 1, used_count: 1 }),
        [TENT],
        0
      )
    ).toEqual({
      ok: false,
      refusal: 'COUPON_MIN_SUBTOTAL_NOT_MET',
      scopeMismatch: true,
    });
  });

  it('a coupon for the whole order with nothing to buy answers as before 113 (T0.1)', () => {
    expect(judgeCoupon(coupon(), [], 0)).toEqual({
      ok: false,
      refusal: 'COUPON_MIN_CHARGE_REJECT',
    });
  });
});

describe('a coupon in the cart and in the checkout (T2.3)', () => {
  it('reads a coupon with its window judged by the database clock', async () => {
    const { tx, sql } = scripted([['SELECT id, code', () => [coupon()]]]);
    expect(await readCoupon(tx, 'VERANO10')).toEqual(coupon());
    expect(sql[0].text).toContain(
      'starts_at <= UTC_TIMESTAMP() AND ends_at > UTC_TIMESTAMP()'
    );
    expect(sql[0].params).toEqual(['VERANO10']);
  });

  it('locks a coupon and counts the uses of the buyer that are not released', async () => {
    const { tx, sql } = scripted([
      ['SELECT id, code', () => [coupon()]],
      ['SELECT COUNT(*) AS n', () => [{ n: '2' }]],
    ]);
    expect(await lockCoupon(tx, 'VERANO10', 'ab')).toEqual({
      row: coupon(),
      customerUses: 2,
    });
    expect(sql[0].text).toMatch(/WHERE code = \? FOR UPDATE$/);
    expect(sql[1].text).toContain("status IN ('RESERVED', 'COMMITTED')");
    expect(sql[1].params).toEqual([5, 'ab']);
  });

  it('locks nothing more when the code does not exist', async () => {
    const { tx, sql } = scripted([]);
    expect(await lockCoupon(tx, 'NADA', 'ab')).toBeUndefined();
    expect(sql).toHaveLength(1);
  });

  it('reserves a use, gives back the reserved ones and spends one when paid', async () => {
    const { tx, sql } = scripted([]);
    await reserveCoupon(tx, {
      couponId: 5,
      orderId: 9,
      emailHmacHex: 'ab',
      discountMxnCents: 500,
    });
    await releaseCoupons(tx, [9, 10]);
    await commitCoupon(tx, 11);
    expect(sql.map(({ params }) => params)).toEqual([
      [5],
      [5, 9, 'ab', 500],
      [[9, 10]],
      [[9, 10]],
      [11],
    ]);
    expect(sql[1].text).toContain("'RESERVED')");
    expect(sql[2].text).toContain('SET c.used_count = c.used_count - r.n');
    expect(sql[3].text).toContain("SET status = 'RELEASED'");
    expect(sql[4].text).toContain("SET status = 'COMMITTED'");
  });
});

describe('a late payment approved by an operator spends its coupon (FC 086 T2.2)', () => {
  const recommit = (use: unknown[], room: unknown[]) => {
    const { tx, sql } = scripted([
      ['SELECT id, coupon_id, status', () => use],
      ['SELECT max_uses, used_count', () => room],
    ]);
    return { sql, done: recommitCoupon(tx, 9) };
  };

  it('an order without a coupon changes nothing', async () => {
    const { sql, done } = recommit([], []);
    expect(await done).toEqual({
      couponRecommitted: false,
      couponCountIncremented: false,
    });
    expect(sql).toHaveLength(1);
    expect(sql[0].text).toMatch(/WHERE order_id = \? FOR UPDATE$/);
  });

  it('a released use is committed and counted back while the coupon has room', async () => {
    for (const room of [
      { max_uses: null, used_count: 40 },
      { max_uses: 10, used_count: '9' },
    ]) {
      const { sql, done } = recommit(
        [{ id: 3, coupon_id: 5, status: 'RELEASED' }],
        [room]
      );
      expect(await done).toEqual({
        couponRecommitted: true,
        couponCountIncremented: true,
      });
      expect(sql[1].text).toMatch(/WHERE id = \? FOR UPDATE$/);
      expect(sql[2].text).toBe(
        'UPDATE coupons SET used_count = used_count + 1 WHERE id = ?'
      );
      expect(sql[3].params).toEqual([3]);
      expect(sql[3].text).toContain("SET status = 'COMMITTED'");
    }
  });

  it('a coupon already used up keeps its count (ck_coupons_used), and the use is still committed', async () => {
    const { sql, done } = recommit(
      [{ id: 3, coupon_id: 5, status: 'RELEASED' }],
      [{ max_uses: 10, used_count: 10 }]
    );
    expect(await done).toEqual({
      couponRecommitted: true,
      couponCountIncremented: false,
    });
    expect(sql.map(({ text }) => text)).not.toContain(
      'UPDATE coupons SET used_count = used_count + 1 WHERE id = ?'
    );
    expect(sql.at(-1)?.text).toContain("SET status = 'COMMITTED'");
  });

  it('a use still reserved was counted already: committed, not counted twice', async () => {
    const { sql, done } = recommit(
      [{ id: 3, coupon_id: 5, status: 'RESERVED' }],
      [{ max_uses: null, used_count: 1 }]
    );
    expect((await done).couponCountIncremented).toBe(false);
    expect(sql).toHaveLength(3);
  });
});

const CREATED = new Date('2026-12-02T18:00:00Z');
const promotionRow = (over: Record<string, unknown> = {}) => ({
  id: 3,
  product_id: 7,
  sku: 'YEK-MOCH-01',
  name_es: 'Mochila',
  name_en: 'Backpack',
  price_mxn_cents: '185000',
  promo_price_mxn_cents: '149000',
  starts_at: new Date('2026-12-05T06:00:00Z'),
  ends_at: new Date('2026-12-31T06:00:00Z'),
  is_active: 1,
  created_at: CREATED,
  ...over,
});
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
const ACTOR = { userId: 'staff', ip: '203.0.113.7' };
const OFFER = {
  productId: 7,
  promoPriceMxnCents: 149000,
  startsAt: '2026-12-05T00:00:00-06:00',
  endsAt: '2026-12-31T00:00:00-06:00',
};

describe('the lists of the console go by cursor (T2.5)', () => {
  it('lists offers with their filters, newest first, and hands the next cursor', async () => {
    const { tx, sql } = scripted([
      ['SELECT pp.id', () => [promotionRow(), promotionRow({ id: 2 })]],
    ]);
    const page = await listPromotions(tx, {
      productId: 7,
      activeOnly: true,
      limit: 1,
      cursor: { t: '2026-12-03T00:00:00.000Z', i: 9 },
    });
    expect(page.items).toEqual([PROMOTION]);
    expect(page.hasMore).toBe(true);
    expect(sql[0].text).not.toMatch(/OFFSET/);
    expect(sql[0].params).toEqual([
      7,
      7,
      1,
      null,
      null,
      null,
      null,
      [''],
      new Date('2026-12-03T00:00:00.000Z'),
      new Date('2026-12-03T00:00:00.000Z'),
      new Date('2026-12-03T00:00:00.000Z'),
      9,
      2,
    ]);
  });

  it('starts the offers and the coupons at the top without a cursor or filters', async () => {
    const { tx, sql } = scripted([]);
    await listPromotions(tx, { activeOnly: false, limit: 50, cursor: null });
    await listCoupons(tx, { activeOnly: false, limit: 50, cursor: null });
    expect(sql[0].params).toEqual([
      null,
      null,
      0,
      null,
      null,
      null,
      null,
      [''],
      null,
      null,
      null,
      null,
      51,
    ]);
    expect(sql[1].params).toEqual([
      0,
      null,
      null,
      [''],
      [''],
      null,
      null,
      null,
      null,
      51,
    ]);
  });

  it('searches an offer by its SKU, its names and the state its card shows (FC 105 F2)', async () => {
    const { tx, sql } = scripted([]);
    await listPromotions(tx, {
      activeOnly: false,
      q: ' retirada ',
      lang: 'es-MX',
      limit: 50,
      cursor: null,
    });
    expect(sql[0].text).toMatch(/p\.sku LIKE \? ESCAPE/);
    expect(sql[0].params.slice(3, 8)).toEqual([
      '%retirada%',
      '%retirada%',
      '%retirada%',
      '%retirada%',
      ['0'],
    ]);
  });

  it('searches a coupon by its code, its type and its state, in the language asked or in both (FC 105 F2)', async () => {
    const { tx, sql } = scripted([]);
    await listCoupons(tx, {
      activeOnly: false,
      q: 'porcentaje',
      lang: 'es-MX',
      limit: 50,
      cursor: null,
    });
    await listCoupons(tx, {
      activeOnly: false,
      q: 'Retired',
      limit: 50,
      cursor: null,
    });
    expect(sql[0].params.slice(1, 5)).toEqual([
      '%porcentaje%',
      '%porcentaje%',
      ['PERCENT'],
      [''],
    ]);
    expect(sql[1].params.slice(3, 5)).toEqual([[''], ['COUPON_STATE_RETIRED']]);
    // FC 113 T2.3: the four states of the card, judged by the clock of the database.
    expect(sql[1].text).toContain(
      "WHEN starts_at > UTC_TIMESTAMP() THEN 'COUPON_STATE_SCHEDULED'"
    );
  });
});

describe('T1.1 · ProductPromotionAdmissionGate(P, W, L, O), in order', () => {
  const product = (price: string | null) =>
    [
      'SELECT price_mxn_cents FROM products',
      () => (price === null ? [] : [{ price_mxn_cents: price }]),
    ] as [string, () => unknown];

  it('P ⊥: an offer for a product that does not exist', async () => {
    const { tx } = scripted([product(null)]);
    expect(await createPromotion(tx, OFFER, ACTOR)).toBe('PRODUCT_NOT_FOUND');
  });

  it('W ⊥: a window that ends before it starts', async () => {
    const { tx } = scripted([product('185000')]);
    expect(
      await createPromotion(tx, { ...OFFER, endsAt: OFFER.startsAt }, ACTOR)
    ).toBe('INVALID_WINDOW');
  });

  it('L ⊥: an offer that is not below the regular price', async () => {
    const { tx } = scripted([product('149000')]);
    expect(await createPromotion(tx, OFFER, ACTOR)).toBe(
      'PROMO_PRICE_NOT_LOWER'
    );
  });

  it('O ⊥: an offer that overlaps another active one of the product, checked under lock', async () => {
    const { tx, sql } = scripted([
      product('185000'),
      ['SELECT id FROM product_promotions', () => [{ id: 2 }]],
    ]);
    expect(await createPromotion(tx, OFFER, ACTOR)).toBe(
      'PROMO_OVERLAP_REJECT'
    );
    expect(sql[0].text).toMatch(/WHERE id = \? FOR UPDATE$/);
    expect(sql[1].text).toContain('starts_at < ? AND ends_at > ? FOR UPDATE');
    expect(sql[1].params).toEqual([
      7,
      0,
      new Date('2026-12-31T06:00:00Z'),
      new Date('2026-12-05T06:00:00Z'),
    ]);
  });

  it('P ∧ W ∧ L ∧ O: the offer is stored in UTC and audited, without who buys', async () => {
    const { tx, sql, audits } = scripted([
      product('185000'),
      ['INSERT INTO product_promotions', () => ({ insertId: 3 })],
      ['SELECT pp.id', () => [promotionRow()]],
    ]);
    expect(await createPromotion(tx, OFFER, ACTOR)).toEqual(PROMOTION);
    const insert = sql.find(({ text }) =>
      text.startsWith('INSERT INTO product_promotions')
    );
    expect(insert?.params).toEqual([
      7,
      149000,
      new Date('2026-12-05T06:00:00Z'),
      new Date('2026-12-31T06:00:00Z'),
      'staff',
    ]);
    expect(audits()[0].params.slice(1, 4)).toEqual([
      'PROMOTION_COMMITTED',
      'pricing',
      'promotion:3',
    ]);
  });
});

describe('changing an offer', () => {
  const owned = [
    'SELECT product_id FROM product_promotions',
    () => [{ product_id: 7 }],
  ] as [string, () => unknown];
  const product = [
    'SELECT price_mxn_cents FROM products',
    () => [{ price_mxn_cents: '185000' }],
  ] as [string, () => unknown];
  const read = (over: Record<string, unknown> = {}) =>
    ['SELECT pp.id', () => [promotionRow(over)]] as [string, () => unknown];

  it('refuses an offer that does not exist', async () => {
    const { tx } = scripted([]);
    expect(await patchPromotion(tx, 3, { isActive: false }, ACTOR)).toBe(
      'PROMOTION_NOT_FOUND'
    );
  });

  it('judges an active offer again against the others, leaving itself out', async () => {
    const { tx, sql } = scripted([
      owned,
      product,
      read(),
      ['SELECT id FROM product_promotions', () => [{ id: 2 }]],
    ]);
    expect(
      await patchPromotion(tx, 3, { promoPriceMxnCents: 139000 }, ACTOR)
    ).toBe('PROMO_OVERLAP_REJECT');
    expect(sql[3].params.slice(0, 2)).toEqual([7, 3]);
  });

  it('retires an offer without judging the others, and audits it as retired', async () => {
    const { tx, sql, audits } = scripted([owned, product, read()]);
    expect(await patchPromotion(tx, 3, { isActive: false }, ACTOR)).toEqual(
      PROMOTION
    );
    expect(
      sql.some(({ text }) =>
        text.startsWith('SELECT id FROM product_promotions')
      )
    ).toBe(false);
    expect(
      sql.find(({ text }) => text.startsWith('UPDATE product_promotions'))
        ?.params
    ).toEqual([
      149000,
      new Date('2026-12-05T06:00:00Z'),
      new Date('2026-12-31T06:00:00Z'),
      0,
      3,
    ]);
    expect(audits()[0].params[1]).toBe('PROMOTION_RETIRED');
  });

  it('refuses a retired offer whose window ends before it starts', async () => {
    const { tx } = scripted([owned, product, read()]);
    expect(
      await patchPromotion(
        tx,
        3,
        { isActive: false, endsAt: '2026-12-01T00:00:00Z' },
        ACTOR
      )
    ).toBe('INVALID_WINDOW');
  });

  it('changes an active offer that still fits', async () => {
    const { tx, audits } = scripted([owned, product, read()]);
    expect(
      await patchPromotion(tx, 3, { endsAt: '2027-01-15T00:00:00Z' }, ACTOR)
    ).toEqual(PROMOTION);
    expect(audits()[0].params[1]).toBe('PROMOTION_COMMITTED');
  });
});

const couponStored = (over: Record<string, unknown> = {}) => ({
  id: 5,
  code: 'VERANO10',
  discount_type: 'PERCENT',
  discount_value: '10',
  min_subtotal_mxn_cents: '0',
  max_discount_mxn_cents: null,
  max_uses: '100',
  max_uses_per_customer: '1',
  used_count: '4',
  starts_at: new Date('2026-12-05T06:00:00Z'),
  ends_at: new Date('2026-12-31T06:00:00Z'),
  is_active: 1,
  created_at: CREATED,
  scope_product_id: null,
  scope_product_sku: null,
  scope_discipline: null,
  ...over,
});
const COUPON = {
  id: 5,
  code: 'VERANO10',
  discountType: 'PERCENT',
  discountValue: 10,
  minSubtotalMxnCents: 0,
  maxDiscountMxnCents: null,
  maxUses: 100,
  maxUsesPerCustomer: 1,
  usedCount: 4,
  startsAt: '2026-12-05T06:00:00.000Z',
  endsAt: '2026-12-31T06:00:00.000Z',
  isActive: true,
  createdAt: '2026-12-02T18:00:00.000Z',
  scopeProductId: null,
  scopeProductSku: null,
  scopeDiscipline: null,
};
const NEW_COUPON = {
  code: 'VERANO10',
  discountType: 'PERCENT' as const,
  discountValue: 10,
  minSubtotalMxnCents: 0,
  maxDiscountMxnCents: 30000,
  maxUses: 100,
  maxUsesPerCustomer: 1,
  startsAt: '2026-12-05T00:00:00-06:00',
  endsAt: '2026-12-31T00:00:00-06:00',
};

describe('the coupons of the console', () => {
  it('lists coupons by cursor', async () => {
    const { tx, sql } = scripted([
      ['SELECT id, code', () => [couponStored(), couponStored({ id: 4 })]],
    ]);
    const page = await listCoupons(tx, {
      activeOnly: true,
      limit: 1,
      cursor: { t: '2026-12-03T00:00:00.000Z', i: 9 },
    });
    expect(page.items).toEqual([COUPON]);
    expect(page.hasMore).toBe(true);
    expect(sql[0].params[0]).toBe(1);
  });

  it('refuses a coupon whose window ends before it starts, or whose code is taken', async () => {
    expect(
      await createCoupon(
        scripted([]).tx,
        { ...NEW_COUPON, endsAt: NEW_COUPON.startsAt },
        ACTOR
      )
    ).toBe('INVALID_WINDOW');
    const { tx, sql } = scripted([
      ['SELECT id FROM coupons', () => [{ id: 1 }]],
    ]);
    expect(await createCoupon(tx, NEW_COUPON, ACTOR)).toBe(
      'COUPON_CODE_EXISTS'
    );
    expect(sql[0].text).toMatch(/FOR UPDATE$/);
  });

  it('creates a coupon in UTC, audited with its terms', async () => {
    const { tx, sql, audits } = scripted([
      ['INSERT INTO coupons', () => ({ insertId: 5 })],
      ['SELECT id, code', () => [couponStored()]],
    ]);
    expect(await createCoupon(tx, NEW_COUPON, ACTOR)).toEqual(COUPON);
    expect(
      sql.find(({ text }) => text.startsWith('INSERT INTO coupons'))?.params
    ).toEqual([
      'VERANO10',
      'PERCENT',
      10,
      0,
      30000,
      100,
      1,
      new Date('2026-12-05T06:00:00Z'),
      new Date('2026-12-31T06:00:00Z'),
      'staff',
      null,
      null,
    ]);
    expect(audits()[0].params.slice(1, 4)).toEqual([
      'COUPON_CREATED',
      'pricing',
      'coupon:5',
    ]);
  });

  it('refuses a change of a coupon that does not exist, that breaks its window, its value or its uses', async () => {
    const stored = ['SELECT id, code', () => [couponStored()]] as [
      string,
      () => unknown,
    ];
    expect(
      await patchCoupon(scripted([]).tx, 5, { isActive: false }, ACTOR)
    ).toBe('COUPON_NOT_FOUND');
    expect(
      await patchCoupon(
        scripted([stored]).tx,
        5,
        { endsAt: '2026-12-01T00:00:00Z' },
        ACTOR
      )
    ).toBe('INVALID_WINDOW');
    expect(
      await patchCoupon(scripted([stored]).tx, 5, { discountValue: 95 }, ACTOR)
    ).toBe('PRICING_VALIDATION_ERROR');
    expect(
      await patchCoupon(scripted([stored]).tx, 5, { maxUses: 3 }, ACTOR)
    ).toBe('PRICING_VALIDATION_ERROR');
  });

  it('changes a coupon, and audits retiring it as retired', async () => {
    const changed = scripted([['SELECT id, code', () => [couponStored()]]]);
    expect(await patchCoupon(changed.tx, 5, { maxUses: null }, ACTOR)).toEqual(
      COUPON
    );
    expect(changed.audits()[0].params[1]).toBe('COUPON_UPDATED');
    const retired = scripted([
      ['SELECT id, code', () => [couponStored({ is_active: 0 })]],
    ]);
    await patchCoupon(retired.tx, 5, { isActive: false }, ACTOR);
    expect(retired.audits()[0].params[1]).toBe('COUPON_RETIRED');
    expect(
      retired.sql
        .find(({ text }) => text.startsWith('UPDATE coupons'))
        ?.params.at(-4)
    ).toBe(0);
  });
});

describe('the scope of a coupon is judged when it is written (FC 113 T1.1, T2.1)', () => {
  const stored = (over: Record<string, unknown> = {}) =>
    ['SELECT id, code', () => [couponStored(over)]] as [string, () => unknown];
  const product = (isActive: number | null) =>
    [
      'SELECT is_active FROM products',
      () => (isActive === null ? [] : [{ is_active: isActive }]),
    ] as [string, () => unknown];
  const discipline = (isActive: number | null) =>
    [
      'SELECT is_active FROM categories',
      () => (isActive === null ? [] : [{ is_active: isActive }]),
    ] as [string, () => unknown];
  const saved = ['INSERT INTO coupons', () => ({ insertId: 5 })] as [
    string,
    () => unknown,
  ];

  it('creates a coupon for one active product, locked before the coupon, and audits it', async () => {
    const scope = { scope_product_id: '7', scope_product_sku: 'YEK-MOCH-01' };
    const { tx, sql, audits } = scripted([product(1), saved, stored(scope)]);
    expect(
      await createCoupon(tx, { ...NEW_COUPON, scopeProductId: 7 }, ACTOR)
    ).toEqual({ ...COUPON, scopeProductId: 7, scopeProductSku: 'YEK-MOCH-01' });
    expect(sql[0].text).toBe(
      'SELECT is_active FROM products WHERE id = ? FOR UPDATE'
    );
    expect(sql[1].text).toContain('FROM coupons WHERE code = ? FOR UPDATE');
    expect(sql[2].params.slice(-2)).toEqual([7, null]);
    expect(JSON.stringify(audits()[0].params)).toContain('YEK-MOCH-01');
  });

  it('creates a coupon for one active discipline, stored by its id', async () => {
    const { tx, sql } = scripted([
      discipline(1),
      saved,
      stored({ scope_discipline: 'campismo' }),
    ]);
    expect(
      await createCoupon(
        tx,
        { ...NEW_COUPON, scopeDiscipline: 'campismo' },
        ACTOR
      )
    ).toEqual({ ...COUPON, scopeDiscipline: 'campismo' });
    expect(sql[2].text).toContain(
      '(SELECT c.id FROM categories c WHERE c.slug = ?)'
    );
    expect(sql[2].params.slice(-2)).toEqual([null, 'campismo']);
  });

  it('refuses both at once, and what does not exist or is retired, writing nothing', async () => {
    const attempt = async (
      scope: { scopeProductId?: number; scopeDiscipline?: string },
      answers: [string, () => unknown][]
    ) => {
      const { tx, sql } = scripted(answers);
      const outcome = await createCoupon(
        tx,
        { ...NEW_COUPON, ...scope },
        ACTOR
      );
      expect(sql.some(({ text }) => text.startsWith('INSERT'))).toBe(false);
      return outcome;
    };
    expect(
      await attempt({ scopeProductId: 7, scopeDiscipline: 'campismo' }, [
        product(1),
        discipline(1),
      ])
    ).toBe('COUPON_SCOPE_CONFLICT');
    const missing = [0, null].flatMap((state) => [
      attempt({ scopeProductId: 7 }, [product(state)]),
      attempt({ scopeDiscipline: 'campismo' }, [discipline(state)]),
    ]);
    expect(new Set(await Promise.all(missing))).toEqual(
      new Set(['COUPON_SCOPE_TARGET_INVALID'])
    );
  });

  it('changes the scope after judging it, and refuses one that is not valid', async () => {
    const changed = scripted([product(1), stored()]);
    await patchCoupon(changed.tx, 5, { scopeProductId: 7 }, ACTOR);
    expect(
      changed.sql
        .find(({ text }) => text.startsWith('UPDATE coupons'))
        ?.params.slice(-3)
    ).toEqual([7, null, 5]);
    const before = { scope_product_id: 7, scope_product_sku: 'YEK-MOCH-01' };
    expect(
      await patchCoupon(
        scripted([discipline(1), stored(before)]).tx,
        5,
        { scopeDiscipline: 'campismo' },
        ACTOR
      )
    ).toBe('COUPON_SCOPE_CONFLICT');
  });

  it('retires or moves the dates of a coupon whose product was retired, without judging its scope', async () => {
    const before = { scope_product_id: 7, scope_product_sku: 'YEK-MOCH-01' };
    const retired = scripted([product(0), stored(before)]);
    expect(
      await patchCoupon(
        retired.tx,
        5,
        { isActive: false, scopeProductId: 7, scopeDiscipline: null },
        ACTOR
      )
    ).toMatchObject({ scopeProductId: 7 });
  });
});
