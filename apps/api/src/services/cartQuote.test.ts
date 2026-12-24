import { describe, expect, it, vi } from 'vitest';
import { quoteCart, quoteCartToDestination } from './cartQuote';
import type { Db } from './db';
import type { ShipmentRequest, ShippingRateProvider } from './shippingPort';

const FIX = { series: 'SF43718', date: '2026-10-19', rate: '18.5000' };

interface Row {
  sku: string;
  slug: string;
  name_es: string;
  name_en: string;
  price_mxn_cents: number;
  stock: number;
  weight_grams: number;
  length_mm: number;
  width_mm: number;
  height_mm: number;
  shipping_class_id: number;
}

function product(sku: string, price: number, stock: number): Row {
  return {
    sku,
    slug: sku.toLowerCase(),
    name_es: `Producto ${sku}`,
    name_en: `Product ${sku}`,
    price_mxn_cents: price,
    stock,
    weight_grams: 1000,
    length_mm: 100,
    width_mm: 200,
    height_mm: 300,
    shipping_class_id: 2,
  };
}

/** Db port answering the quote query from a fixed product list, like MariaDB's IN (?). */
function catalog(rows: Row[]) {
  const query = vi.fn(async (_sql: string, params: readonly unknown[] = []) => {
    const skus = new Set(params[0] as string[]);
    return rows.filter((row) => skus.has(row.sku));
  });
  return {
    db: { query, ping: vi.fn(), close: vi.fn() } as unknown as Db,
    query,
  };
}

const quote = (
  lines: { sku: string; quantity: number }[],
  rows: Row[],
  rate: typeof FIX | null = FIX,
  lang: 'es-MX' | 'en' = 'es-MX'
) => quoteCart(catalog(rows).db, lines, rate, lang);

describe('VAT breakdown (T1.3 · 16 % inside the net price)', () => {
  it('matches the canonical rows of 073_AN', async () => {
    const result = await quote(
      [
        { sku: 'A', quantity: 3 },
        { sku: 'B', quantity: 1 },
      ],
      [product('A', 1160, 10), product('B', 35, 10)]
    );
    expect(
      result.items.map((i) => [
        i.lineTotalMxnCents,
        i.lineBaseMxnCents,
        i.lineTaxMxnCents,
      ])
    ).toEqual([
      [3480, 3000, 480], // 1 160 × 3
      [35, 30, 5], // rounding row
    ]);
  });

  it('adds up exactly for every net amount from 1 to 20 000 cents, VAT within one cent of 16 %', async () => {
    const rows = Array.from({ length: 20_000 }, (_, i) =>
      product(`P${i + 1}`, i + 1, 1)
    );
    const result = await quote(
      rows.map((row) => ({ sku: row.sku, quantity: 1 })),
      rows
    );
    const broken = result.items.filter((i) => {
      const base = i.lineBaseMxnCents ?? NaN;
      const tax = i.lineTaxMxnCents ?? NaN;
      return (
        base + tax !== i.lineTotalMxnCents || Math.abs(tax - base * 0.16) > 1
      );
    });
    expect(broken).toEqual([]);
    expect(result.summary.subtotalMxnCents + result.summary.taxMxnCents).toBe(
      result.summary.totalMxnCents
    );
  });
});

describe('quoteCart', () => {
  it('multiplies the net unit price exactly and totals the line', async () => {
    const result = await quote(
      [{ sku: 'TENT', quantity: 3 }],
      [product('TENT', 1160, 10)]
    );
    expect(result.items[0]).toEqual({
      sku: 'TENT',
      slug: 'tent',
      name: 'Producto TENT',
      quantity: 3,
      unitPriceMxnCents: 1160,
      lineTotalMxnCents: 3480,
      lineBaseMxnCents: 3000,
      lineTaxMxnCents: 480,
      stockStatus: 'available',
      availableQuantity: 3,
      purchasable: true,
    });
    expect(result.summary).toMatchObject({
      subtotalMxnCents: 3000,
      taxMxnCents: 480,
      totalMxnCents: 3480,
      totalItems: 3,
    });
    expect(result.warnings).toEqual([]);
  });

  it('derives the USD reference from the net total with the FC 008 formula', async () => {
    const result = await quote(
      [{ sku: 'HARNESS', quantity: 1 }],
      [product('HARNESS', 485000, 5)],
      FIX,
      'en'
    );
    expect(result.summary.referenceUsdCents).toBe(26216);
    expect(result.summary.exchangeRate).toEqual(FIX);
    expect(result.items[0].name).toBe('Product HARNESS');
  });

  it('shows pesos only without a FIX', async () => {
    const result = await quote(
      [{ sku: 'A', quantity: 1 }],
      [product('A', 1000, 9)],
      null
    );
    expect(result.summary.referenceUsdCents).toBeNull();
    expect(result.summary.exchangeRate).toBeNull();
  });

  it('classifies stock in disjoint states (T1.2)', async () => {
    const result = await quote(
      [
        { sku: 'PLENTY', quantity: 1 },
        { sku: 'FEW', quantity: 4 },
        { sku: 'NONE', quantity: 1 },
        { sku: 'SHORT', quantity: 3 },
      ],
      [
        product('PLENTY', 100, 5),
        product('FEW', 100, 4),
        product('NONE', 100, 0),
        product('SHORT', 100, 2),
      ]
    );
    expect(
      result.items.map((i) => [
        i.stockStatus,
        i.purchasable,
        i.availableQuantity,
      ])
    ).toEqual([
      ['available', true, 1],
      ['low_stock', true, 4],
      ['out_of_stock', false, 0],
      ['low_stock', false, 2],
    ]);
    expect(result.warnings).toEqual([
      { sku: 'NONE', code: 'out_of_stock' },
      { sku: 'SHORT', code: 'insufficient_stock' },
    ]);
  });

  it('only counts lines that can be bought now toward the totals', async () => {
    const result = await quote(
      [
        { sku: 'OK', quantity: 2 },
        { sku: 'SHORT', quantity: 3 },
        { sku: 'GONE', quantity: 1 },
      ],
      [product('OK', 1160, 10), product('SHORT', 9999, 1)]
    );
    expect(result.summary).toMatchObject({
      totalMxnCents: 2320,
      subtotalMxnCents: 2000,
      taxMxnCents: 320,
      totalItems: 2,
    });
  });

  it('returns unknown or inactive SKUs as unavailable, without amounts (T1.1 · HTTP 200)', async () => {
    const result = await quote([{ sku: 'GHOST', quantity: 2 }], [], FIX, 'en');
    expect(result.items[0]).toEqual({
      sku: 'GHOST',
      slug: null,
      name: null,
      quantity: 2,
      unitPriceMxnCents: null,
      lineTotalMxnCents: null,
      lineBaseMxnCents: null,
      lineTaxMxnCents: null,
      stockStatus: 'unavailable',
      availableQuantity: 0,
      purchasable: false,
    });
    expect(result.warnings).toEqual([{ sku: 'GHOST', code: 'unavailable' }]);
    expect(result.summary.totalMxnCents).toBe(0);
    expect(result.summary.referenceUsdCents).toBeNull();
  });

  it('never tells more units than were asked for, nor below 0 (FC 128 T2.1)', async () => {
    const result = await quote(
      [
        { sku: 'BULK', quantity: 1 },
        { sku: 'NEG', quantity: 1 },
      ],
      [product('BULK', 100, 500), product('NEG', 100, -3)],
      null
    );
    expect(result.items.map((i) => i.availableQuantity)).toEqual([1, 0]);
    expect(result.items[1].stockStatus).toBe('out_of_stock');
  });

  it('reads every SKU in one static, parameterized query', async () => {
    const { db, query } = catalog([product('A', 1160, 9)]);
    const result = await quoteCart(
      db,
      [
        { sku: 'A', quantity: 1 },
        { sku: "B' OR 1=1 --", quantity: 1 },
      ],
      FIX,
      'es-MX'
    );
    expect(query).toHaveBeenCalledOnce();
    const [sql, params] = query.mock.calls[0] as unknown as [string, unknown[]];
    expect(sql).toContain('WHERE p.sku IN (?)');
    expect(sql).toContain('p.is_active = 1 AND c.is_active = 1');
    expect(sql).not.toContain('experience_levels');
    expect(sql).not.toContain('OR 1=1');
    expect(params).toEqual([['A', "B' OR 1=1 --"]]);
    expect(result.items[1].stockStatus).toBe('unavailable');
  });

  it('does not touch the database for an empty cart', async () => {
    const { db, query } = catalog([]);
    await expect(quoteCart(db, [], FIX, 'en')).resolves.toEqual({
      items: [],
      summary: {
        itemsBaseMxnCents: 0,
        itemsTaxMxnCents: 0,
        itemsTotalMxnCents: 0,
        shippingCode: null,
        shippingBaseMxnCents: null,
        shippingTaxMxnCents: null,
        shippingTotalMxnCents: null,
        serviceable: true,
        freeShippingRemainingMxnCents: null,
        subtotalMxnCents: 0,
        taxMxnCents: 0,
        totalMxnCents: 0,
        totalItems: 0,
        referenceUsdCents: null,
        exchangeRate: FIX,
      },
      warnings: [],
    });
    expect(query).not.toHaveBeenCalled();
  });
});

describe('quoteCartToDestination (FC 011 · T1.1 in order V → D → R)', () => {
  /** Provider double: records each request and answers what the test sets. */
  function provider(
    answer: Awaited<ReturnType<ShippingRateProvider['quote']>>
  ) {
    const requests: ShipmentRequest[] = [];
    return {
      requests,
      shipping: {
        quote: async (request: ShipmentRequest) => {
          requests.push(request);
          return answer;
        },
      } satisfies ShippingRateProvider,
    };
  }
  const standard = {
    serviceable: true as const,
    code: 'STANDARD_RATE' as const,
    strategy: 'FLAT_RATE',
    ruleId: 1,
    totalMxnCents: 15000,
    baseMxnCents: 12931,
    taxMxnCents: 2069,
    freeShippingRemainingMxnCents: null,
  };
  const toZac = (
    lines: { sku: string; quantity: number }[],
    rows: Row[],
    shipping: ShippingRateProvider
  ) =>
    quoteCartToDestination(
      catalog(rows).db,
      lines,
      FIX,
      'es-MX',
      { stateCode: 'ZAC' },
      shipping
    );

  it('V ⊥: empty, unknown, inactive or short-stocked carts are refused without asking for a rate', async () => {
    const { shipping, requests } = provider(standard);
    const carts: Array<[{ sku: string; quantity: number }[], Row[]]> = [
      [[], []],
      [[{ sku: 'X', quantity: 1 }], []],
      [[{ sku: 'A', quantity: 3 }], [product('A', 1160, 2)]],
      [
        [
          { sku: 'A', quantity: 1 },
          { sku: 'B', quantity: 1 },
        ],
        [product('A', 1160, 5), product('B', 1160, 0)],
      ],
    ];
    for (const [lines, rows] of carts) {
      await expect(toZac(lines, rows, shipping)).resolves.toEqual({
        ok: false,
        code: 'EMPTY_OR_UNAVAILABLE_CART',
      });
    }
    expect(requests).toEqual([]);
  });

  it('V ⊤ D ⊥: the provider does not know the state → INVALID_DESTINATION', async () => {
    const { shipping } = provider({
      serviceable: false,
      code: 'INVALID_DESTINATION',
    });
    await expect(
      toZac([{ sku: 'A', quantity: 1 }], [product('A', 1160, 5)], shipping)
    ).resolves.toEqual({ ok: false, code: 'INVALID_DESTINATION' });
  });

  it('asks once for the whole purchase: state, items total with VAT and every line physical data', async () => {
    const { shipping, requests } = provider(standard);
    await toZac(
      [
        { sku: 'B', quantity: 2 },
        { sku: 'A', quantity: 1 },
      ],
      [product('A', 1160, 5), product('B', 35, 5)],
      shipping
    );
    expect(requests).toEqual([
      {
        stateCode: 'ZAC',
        itemsTotalMxnCents: 1230, // 2 × 35 + 1160
        lines: [
          {
            quantity: 2,
            weightGrams: 1000,
            lengthMm: 100,
            widthMm: 200,
            heightMm: 300,
            classId: 2,
          },
          {
            quantity: 1,
            weightGrams: 1000,
            lengthMm: 100,
            widthMm: 200,
            heightMm: 300,
            classId: 2,
          },
        ],
      },
    ]);
  });

  it('R ⊥: not covered → serviceable false, a zero shipping line, totals = items', async () => {
    const { shipping } = provider({
      serviceable: false,
      code: 'UNSERVICEABLE_DESTINATION',
    });
    const result = await toZac(
      [{ sku: 'A', quantity: 1 }],
      [product('A', 1160, 5)],
      shipping
    );
    expect(result.ok && result.quote.summary).toMatchObject({
      itemsTotalMxnCents: 1160,
      shippingCode: 'UNSERVICEABLE_DESTINATION',
      shippingTotalMxnCents: 0,
      serviceable: false,
      subtotalMxnCents: 1000,
      taxMxnCents: 160,
      totalMxnCents: 1160,
    });
  });

  it('R ⊤: grand totals add the shipping line, and still add up', async () => {
    const { shipping } = provider(standard);
    const result = await toZac(
      [{ sku: 'A', quantity: 3 }],
      [product('A', 1160, 5)],
      shipping
    );
    expect(result.ok && result.quote.summary).toMatchObject({
      itemsBaseMxnCents: 3000,
      itemsTaxMxnCents: 480,
      itemsTotalMxnCents: 3480,
      shippingCode: 'STANDARD_RATE',
      shippingBaseMxnCents: 12931,
      shippingTaxMxnCents: 2069,
      shippingTotalMxnCents: 15000,
      serviceable: true,
      freeShippingRemainingMxnCents: null,
      subtotalMxnCents: 15931,
      taxMxnCents: 2549,
      totalMxnCents: 18480,
      referenceUsdCents: 999, // round(18 480 / 18.5)
    });
  });

  it('free shipping keeps the code and a zero line', async () => {
    const { shipping } = provider({
      ...standard,
      code: 'FREE_SHIPPING',
      totalMxnCents: 0,
      baseMxnCents: 0,
      taxMxnCents: 0,
    });
    const result = await toZac(
      [{ sku: 'A', quantity: 1 }],
      [product('A', 1160, 5)],
      shipping
    );
    expect(result.ok && result.quote.summary).toMatchObject({
      shippingCode: 'FREE_SHIPPING',
      shippingTotalMxnCents: 0,
      totalMxnCents: 1160,
    });
  });

  it('reads physical data in the same static query as the price', async () => {
    const { db, query } = catalog([product('A', 1160, 5)]);
    await quoteCartToDestination(
      db,
      [{ sku: 'A', quantity: 1 }],
      FIX,
      'es-MX',
      { stateCode: 'ZAC' },
      provider(standard).shipping
    );
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][0]).toContain(
      'p.weight_grams, p.length_mm, p.width_mm, p.height_mm, p.shipping_class_id'
    );
  });
});

describe('offers and coupons in the quote (FC 085)', () => {
  /** A catalog whose products may be on offer, and one coupon behind its code. */
  function withPricing(
    rows: (Row & {
      regular_price_mxn_cents?: number;
      product_id?: number;
    })[],
    scope: number | null = null,
    discipline: { scope: number; linked: number[] } | null = null
  ) {
    const query = vi.fn(
      async (sql: string, params: readonly unknown[] = []) => {
        if (sql.startsWith('SELECT product_id FROM product_categories')) {
          return discipline?.linked.map((id) => ({ product_id: id }));
        }
        if (sql.startsWith('SELECT id, code')) {
          return params[0] === 'VERANO10'
            ? [
                {
                  id: 5,
                  code: 'VERANO10',
                  discount_type: 'PERCENT',
                  discount_value: 10,
                  min_subtotal_mxn_cents: 0,
                  max_discount_mxn_cents: null,
                  max_uses: null,
                  max_uses_per_customer: 1,
                  used_count: 0,
                  is_active: 1,
                  in_window: 1,
                  scope_product_id: scope,
                  scope_category_id: discipline?.scope ?? null,
                },
              ]
            : [];
        }
        const skus = new Set(params[0] as string[]);
        return rows.filter((row) => skus.has(row.sku));
      }
    );
    return {
      db: { query, ping: vi.fn(), close: vi.fn() } as unknown as Db,
      query,
    };
  }

  it('prices a line at its offer and says which regular price it lowers; no offer, no field', async () => {
    const { db, query } = withPricing([
      { ...product('A', 149000, 5), regular_price_mxn_cents: 185000 },
      { ...product('B', 1160, 5), regular_price_mxn_cents: 1160 },
    ]);
    const result = await quoteCart(
      db,
      [
        { sku: 'A', quantity: 1 },
        { sku: 'B', quantity: 1 },
      ],
      null,
      'es-MX'
    );
    expect(result.items[0]).toMatchObject({
      unitPriceMxnCents: 149000,
      regularUnitPriceMxnCents: 185000,
    });
    expect(result.items[1]).not.toHaveProperty('regularUnitPriceMxnCents');
    expect(result.summary).not.toHaveProperty('coupon');
    // T2.2: the offer in force is read in the same statement as the product, in UTC.
    expect(query.mock.calls[0][0]).toContain(
      'pp.starts_at <= UTC_TIMESTAMP() AND pp.ends_at > UTC_TIMESTAMP()'
    );
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('takes a coupon off the items and splits the VAT again: base + tax still equal the total (T2.1)', async () => {
    const { db } = withPricing([product('A', 50000, 5)]);
    const result = await quoteCart(
      db,
      [{ sku: 'A', quantity: 1 }],
      null,
      'es-MX',
      ' verano10 '
    );
    expect(result.summary).toMatchObject({
      itemsTotalMxnCents: 45000,
      itemsBaseMxnCents: 38793,
      itemsTaxMxnCents: 6207,
      totalMxnCents: 45000,
      discountMxnCents: 5000,
      coupon: {
        code: 'VERANO10',
        refusal: null,
        discountMxnCents: 5000,
        clippedToFloor: false,
      },
    });
  });

  it('answers a coupon that does not apply with its reason and the full price (200, never a silent drop)', async () => {
    const { db, query } = withPricing([product('A', 50000, 5)]);
    const unknown = await quoteCart(
      db,
      [{ sku: 'A', quantity: 1 }],
      null,
      'es-MX',
      'OTRO'
    );
    expect(unknown.summary).toMatchObject({
      itemsTotalMxnCents: 50000,
      discountMxnCents: 0,
      coupon: { code: 'OTRO', refusal: 'COUPON_NOT_FOUND' },
    });
    // A code that cannot exist is not even looked up.
    const before = query.mock.calls.length;
    const odd = await quoteCart(
      db,
      [{ sku: 'A', quantity: 1 }],
      null,
      'es-MX',
      'a b'
    );
    expect(odd.summary.coupon?.refusal).toBe('COUPON_NOT_FOUND');
    expect(query.mock.calls.length - before).toBe(1);
  });

  it('discounts only the product of the coupon, and says when the cart does not have it (FC 113 T1.3)', async () => {
    const rows = [
      { ...product('A', 100000, 5), product_id: 7 },
      { ...product('B', 100000, 5), product_id: 8 },
    ];
    const lines = [
      { sku: 'A', quantity: 1 },
      { sku: 'B', quantity: 1 },
    ];
    const { db, query } = withPricing(rows, 7);
    const covered = await quoteCart(db, lines, null, 'es-MX', 'VERANO10');
    expect(covered.summary).toMatchObject({
      discountMxnCents: 10000,
      itemsTotalMxnCents: 190000,
    });
    expect(covered.summary.coupon).not.toHaveProperty('scopeMismatch');
    expect(query.mock.calls[0][0]).toContain(
      'p.id AS product_id, p.category_id'
    );
    const other = await quoteCart(
      db,
      [{ sku: 'B', quantity: 1 }],
      null,
      'es-MX',
      'VERANO10'
    );
    expect(other.summary).toMatchObject({
      itemsTotalMxnCents: 100000,
      coupon: {
        refusal: 'COUPON_MIN_SUBTOTAL_NOT_MET',
        discountMxnCents: 0,
        scopeMismatch: true,
      },
    });
  });

  it('discounts every product of the discipline of the coupon, its main one or not, with or without its row (FC 114 T2.3)', async () => {
    const rows = [
      { ...product('A', 100000, 5), product_id: 7, category_id: 2 },
      { ...product('B', 100000, 5), product_id: 8, category_id: 3 },
      { ...product('C', 100000, 5), product_id: 9, category_id: 3 },
    ];
    // A has no row yet, B is linked as a second discipline, C does not belong to it.
    const { db, query } = withPricing(rows, null, { scope: 2, linked: [8] });
    const result = await quoteCart(
      db,
      ['A', 'B', 'C'].map((sku) => ({ sku, quantity: 1 })),
      null,
      'es-MX',
      'VERANO10'
    );
    expect(result.summary).toMatchObject({
      discountMxnCents: 20000,
      itemsTotalMxnCents: 280000,
    });
    expect(query.mock.calls.at(-1)?.[1]).toEqual([2, [7, 8, 9]]);
  });

  it('judges free shipping on the items after the coupon', async () => {
    const { db } = withPricing([product('A', 50000, 5)]);
    const requests: ShipmentRequest[] = [];
    const result = await quoteCartToDestination(
      db,
      [{ sku: 'A', quantity: 1 }],
      null,
      'es-MX',
      { stateCode: 'ZAC' },
      {
        quote: async (request) => {
          requests.push(request);
          return {
            serviceable: true,
            code: 'STANDARD_RATE',
            strategy: 'FLAT_RATE',
            ruleId: 1,
            totalMxnCents: 15000,
            baseMxnCents: 12931,
            taxMxnCents: 2069,
            freeShippingRemainingMxnCents: null,
          };
        },
      },
      'VERANO10'
    );
    expect(requests[0].itemsTotalMxnCents).toBe(45000);
    expect(result.ok && result.quote.summary.totalMxnCents).toBe(60000);
  });
});
