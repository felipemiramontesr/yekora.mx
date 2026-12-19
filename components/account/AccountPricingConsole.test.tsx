// @vitest-environment jsdom
/**
 * FC 085 F1 evidence of the console of `/cuenta/promociones/` (T2.7, T2.11): the offers and the
 * coupons by cursor, the writes only with `pricing:write`, every window typed in Mexico City's
 * time and sent in UTC, the key of idempotency of a retry and of a new request, and the refusals
 * by name.
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMessages, type Locale } from '@/app/i18n';
import * as inventory from '@/lib/api/inventoryClient';
import * as client from '@/lib/api/pricingClient';
import type { Coupon, Promotion } from '@/lib/account/pricingTypes';
import { couponTermsOf, pesosToCents } from '@/lib/account/pricingForm';
import { AccountPricingConsole } from './AccountPricingConsole';

vi.mock('@/lib/api/pricingClient');
vi.mock('@/lib/api/inventoryClient');

const api = vi.mocked(client);
const stock = vi.mocked(inventory);
const t = getMessages('es-MX').account.pricing;

const offer = (patch: Partial<Promotion> = {}): Promotion => ({
  id: 3,
  productId: 7,
  sku: 'YEK-MOCH-01',
  nameEs: 'Mochila ligera',
  nameEn: 'Light backpack',
  regularPriceMxnCents: 185000,
  promoPriceMxnCents: 149000,
  startsAt: '2026-12-05T06:00:00.000Z',
  endsAt: '2027-01-01T05:59:00.000Z',
  isActive: true,
  createdAt: '2026-12-02T18:00:00.000Z',
  ...patch,
});
const coupon = (patch: Partial<Coupon> = {}): Coupon => ({
  id: 5,
  code: 'VERANO10',
  discountType: 'PERCENT',
  discountValue: 10,
  minSubtotalMxnCents: 50000,
  maxDiscountMxnCents: null,
  maxUses: 100,
  maxUsesPerCustomer: null,
  usedCount: 4,
  startsAt: '2026-12-05T06:00:00.000Z',
  endsAt: '2027-01-01T05:59:00.000Z',
  isActive: true,
  createdAt: '2026-12-02T18:00:00.000Z',
  scopeProductId: null,
  scopeProductSku: null,
  scopeDiscipline: null,
  ...patch,
});
const page = <T,>(items: T[], nextCursor: string | null = null) => ({
  ok: true as const,
  data: { items, nextCursor, hasMore: nextCursor !== null, limit: 50 },
});
const no = (reason: client.PricingFailure) => ({ ok: false as const, reason });

function show(canWrite = true, locale: Locale = 'es-MX') {
  const words = getMessages(locale).account;
  return render(
    <AccountPricingConsole
      texts={words.pricing}
      pager={words.cursorPager}
      exampleLabel={words.catalog.exampleLabel}
      loading={words.catalog.loading}
      locale={locale}
      disciplines={words.catalog.products.disciplineNames}
      canWrite={canWrite}
    />
  );
}

const press = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const window = (startsAt: string, endsAt: string) => {
  type(t.startsAtLabel, startsAt);
  type(t.endsAtLabel, endsAt);
};

beforeEach(() => {
  // The state of a coupon depends on the clock: it stands inside the window of the fixtures.
  vi.useFakeTimers({
    toFake: ['Date'],
    now: Date.parse('2026-12-10T18:00:00Z'),
  });
  api.listPromotions.mockResolvedValue(page([offer()]));
  api.listCoupons.mockResolvedValue(page([coupon()]));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.resetAllMocks();
});

describe('the offers (T2.7)', () => {
  it('lists each offer with its price, the regular price and its window in Mexico City time', async () => {
    show();
    expect(
      await screen.findByText(/YEK-MOCH-01 · Mochila ligera/)
    ).toBeTruthy();
    expect(screen.getByText('Precio regular $1,850.00 MXN')).toBeTruthy();
    expect(screen.getByText('2026-12-05 00:00')).toBeTruthy();
    expect(screen.getByText('2026-12-31 23:59')).toBeTruthy();
    expect(screen.getByRole('button', { name: t.retire })).toBeTruthy();
  });

  it('names the product in English on the English page', async () => {
    show(true, 'en');
    expect(
      await screen.findByText(/YEK-MOCH-01 · Light backpack/)
    ).toBeTruthy();
  });

  it('offers no writes without pricing:write', async () => {
    show(false);
    await screen.findByText(/YEK-MOCH-01/);
    for (const name of [t.newPromo, t.edit, t.retire]) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
  });

  it('asks again from the first page with only the active ones', async () => {
    show();
    await screen.findByText(/YEK-MOCH-01/);
    fireEvent.click(screen.getByLabelText(t.activeOnly));
    await waitFor(() =>
      expect(api.listPromotions).toHaveBeenLastCalledWith({
        activeOnly: true,
        q: '',
        lang: 'es-MX',
        cursor: undefined,
      })
    );
  });

  it('searches the offers on the server, says when none hold the words, and shows each state (FC 105 F2)', async () => {
    show();
    await screen.findByText(/YEK-MOCH-01/);
    expect(screen.getByText(t.states.promotion['1'])).toBeTruthy();
    api.listPromotions.mockResolvedValue(page([]));
    fireEvent.change(screen.getByLabelText(t.searchPromotions.label), {
      target: { value: ' retirada ' },
    });
    await waitFor(() =>
      expect(api.listPromotions).toHaveBeenLastCalledWith({
        activeOnly: false,
        q: 'retirada',
        lang: 'es-MX',
        cursor: undefined,
      })
    );
    expect(await screen.findByText(t.searchPromotions.noMatches)).toBeTruthy();
    expect(screen.queryByText(t.emptyPromos)).toBeNull();
  });

  it('creates an offer for the product of an exact SKU, its window sent in UTC (T2.11)', async () => {
    stock.listStock.mockResolvedValue({
      ok: true,
      data: {
        items: [
          {
            productId: 9,
            sku: 'YEK-MOCH-010',
            nameEs: 'x',
            nameEn: 'x',
            stock: 1,
            reservedStock: 0,
            isActive: true,
          },
          {
            productId: 7,
            sku: 'YEK-MOCH-01',
            nameEs: 'x',
            nameEn: 'x',
            stock: 1,
            reservedStock: 0,
            isActive: true,
          },
        ],
        nextCursor: null,
        hasMore: false,
        limit: 50,
      },
    });
    api.createPromotion.mockResolvedValue({ ok: true, data: offer() });
    show();
    await screen.findByText(/YEK-MOCH-01/);
    press(t.newPromo);
    const save = screen.getByRole('button', { name: t.save });
    expect(save.hasAttribute('disabled')).toBe(true);
    type(t.skuLabel, ' YEK-MOCH-01 ');
    type(t.promoPriceLabel, '1490');
    window('2026-12-05T00:00', '2026-12-31T23:59');
    press(t.save);
    await screen.findByText(
      'Listo. La oferta de YEK-MOCH-01 a $1,490.00 MXN quedó guardada.'
    );
    expect(stock.listStock).toHaveBeenCalledWith({ q: 'YEK-MOCH-01' });
    expect(api.createPromotion).toHaveBeenCalledWith(
      {
        productId: 7,
        promoPriceMxnCents: 149000,
        startsAt: '2026-12-05T06:00:00.000Z',
        endsAt: '2027-01-01T05:59:00.000Z',
      },
      expect.stringMatching(/^[0-9a-f-]{36}$/)
    );
  });

  it('says so when no product has that SKU, or the stock cannot be read, and creates nothing', async () => {
    stock.listStock
      .mockResolvedValueOnce(page([]))
      .mockResolvedValueOnce({ ok: false, reason: 'timeout' });
    show();
    await screen.findByText(/YEK-MOCH-01/);
    press(t.newPromo);
    type(t.skuLabel, 'YEK-NADA');
    type(t.promoPriceLabel, '1490');
    window('2026-12-05T00:00', '2026-12-31T23:59');
    press(t.save);
    expect(await screen.findByText(t.errors.PRODUCT_NOT_FOUND)).toBeTruthy();
    press(t.save);
    await waitFor(() => expect(stock.listStock).toHaveBeenCalledTimes(2));
    expect(api.createPromotion).not.toHaveBeenCalled();
  });

  it('repeats a write that got no answer under the same key, and a refused one under a new key', async () => {
    api.patchPromotion
      .mockResolvedValueOnce(no('timeout'))
      .mockResolvedValueOnce(no('PROMO_OVERLAP_REJECT'))
      .mockResolvedValueOnce({ ok: true, data: offer() });
    show();
    await screen.findByText(/YEK-MOCH-01/);
    press(t.edit);
    expect(screen.getByLabelText(t.skuLabel).hasAttribute('readonly')).toBe(
      true
    );
    expect(
      (screen.getByLabelText(t.startsAtLabel) as HTMLInputElement).value
    ).toBe('2026-12-05T00:00');
    press(t.save);
    expect(await screen.findByText(t.errors.NETWORK)).toBeTruthy();
    press(t.save);
    expect(await screen.findByText(t.errors.PROMO_OVERLAP_REJECT)).toBeTruthy();
    press(t.save);
    await screen.findByText(
      'Listo. La oferta de YEK-MOCH-01 a $1,490.00 MXN quedó guardada.'
    );
    const keys = api.patchPromotion.mock.calls.map((call) => call[2]);
    expect(keys[0]).toBe(keys[1]);
    expect(keys[2]).not.toBe(keys[1]);
    expect(api.patchPromotion.mock.calls[0].slice(0, 2)).toEqual([
      3,
      {
        promoPriceMxnCents: 149000,
        startsAt: '2026-12-05T06:00:00.000Z',
        endsAt: '2027-01-01T05:59:00.000Z',
      },
    ]);
  });

  it('starts a new request after an edit, and goes back without saving', async () => {
    api.patchPromotion
      .mockResolvedValueOnce(no('offline'))
      .mockResolvedValueOnce(no('PERMISSION_DENIED'));
    show();
    await screen.findByText(/YEK-MOCH-01/);
    press(t.edit);
    press(t.save);
    await screen.findByText(t.errors.NETWORK);
    type(t.promoPriceLabel, '1390');
    press(t.save);
    expect(await screen.findByText(t.errors.PRICING_FORBIDDEN)).toBeTruthy();
    const keys = api.patchPromotion.mock.calls.map((call) => call[2]);
    expect(keys[1]).not.toBe(keys[0]);
    press(t.cancel);
    expect(
      await screen.findByRole('button', { name: t.newPromo })
    ).toBeTruthy();
  });

  it('retires an active offer and reactivates a retired one, showing a failure', async () => {
    api.listPromotions.mockResolvedValue(
      page([offer(), offer({ id: 4, isActive: false })])
    );
    api.patchPromotion
      .mockResolvedValueOnce({ ok: true, data: offer() })
      .mockResolvedValueOnce(no('unknown'));
    show();
    await screen.findAllByText(/YEK-MOCH-01/);
    press(t.retire);
    await screen.findByText('Listo. La oferta de YEK-MOCH-01 quedó retirada.');
    expect(api.patchPromotion).toHaveBeenCalledWith(
      3,
      { isActive: false },
      expect.any(String)
    );
    press(t.reactivate);
    expect(await screen.findByText(t.errors.GENERIC)).toBeTruthy();
    expect(api.patchPromotion).toHaveBeenLastCalledWith(
      4,
      { isActive: true },
      expect.any(String)
    );
  });

  it('marks the button busy while a write waits', async () => {
    const pending =
      Promise.withResolvers<
        Awaited<ReturnType<typeof client.patchPromotion>>
      >();
    api.patchPromotion.mockReturnValue(pending.promise);
    show();
    await screen.findByText(/YEK-MOCH-01/);
    press(t.edit);
    press(t.save);
    const busy = await screen.findByRole('button', { name: t.saving });
    expect(busy.getAttribute('aria-busy')).toBe('true');
    pending.resolve({ ok: true, data: offer() });
    expect(
      screen.getByText('Guardando la oferta de YEK-MOCH-01…')
    ).toBeTruthy();
    await screen.findByText(
      'Listo. La oferta de YEK-MOCH-01 a $1,490.00 MXN quedó guardada.'
    );
  });

  it('goes back to the first page with a notice when the cursor is no longer valid', async () => {
    api.listPromotions.mockResolvedValue(no('INVALID_CURSOR'));
    show();
    expect(await screen.findByText(t.errors.INVALID_CURSOR)).toBeTruthy();
  });
});

describe('the coupons', () => {
  const open = async () => {
    show();
    await screen.findByText(/YEK-MOCH-01/);
    fireEvent.click(screen.getByRole('tab', { name: t.tabs.coupons }));
    await screen.findByText('VERANO10');
  };

  it('lists each coupon with its terms, its uses and its window', async () => {
    api.listCoupons.mockResolvedValue(
      page([
        coupon(),
        coupon({
          id: 6,
          code: 'FIJO300',
          discountType: 'FIXED_MXN',
          discountValue: 30000,
          maxDiscountMxnCents: 30000,
          maxUses: null,
          maxUsesPerCustomer: 1,
          isActive: false,
        }),
      ])
    );
    await open();
    expect(screen.getByText(`10 % · ${t.typePercent}`)).toBeTruthy();
    expect(screen.getByText(`$300.00 MXN · ${t.typeFixed}`)).toBeTruthy();
    expect(screen.getByText('4 / 100')).toBeTruthy();
    expect(screen.getByText('4 / ∞')).toBeTruthy();
    expect(screen.getByText('—')).toBeTruthy();
    expect(screen.getByRole('button', { name: t.reactivate })).toBeTruthy();
  });

  it('creates a coupon with its code normalized and its amounts in cents', async () => {
    api.createCoupon.mockResolvedValue({
      ok: true,
      data: coupon({ code: 'BIENVENIDA10' }),
    });
    await open();
    press(t.newCoupon);
    type(t.codeLabel, ' bienvenida10 ');
    fireEvent.change(screen.getByLabelText(t.typeLabel), {
      target: { value: 'FIXED_MXN' },
    });
    type(t.valueLabel, '150');
    type(t.minSubtotalLabel, '500');
    type(t.maxUsesLabel, '100');
    window('2026-12-05T00:00', '2026-12-31T23:59');
    press(t.save);
    await screen.findByText('Listo. El cupón BIENVENIDA10 quedó guardado.');
    expect(api.createCoupon).toHaveBeenCalledWith(
      {
        code: 'BIENVENIDA10',
        discountType: 'FIXED_MXN',
        discountValue: 15000,
        minSubtotalMxnCents: 50000,
        maxDiscountMxnCents: null,
        maxUses: 100,
        maxUsesPerCustomer: null,
        startsAt: '2026-12-05T06:00:00.000Z',
        endsAt: '2027-01-01T05:59:00.000Z',
        scopeProductId: null,
        scopeDiscipline: null,
      },
      expect.any(String)
    );
  });

  it('keeps «save» off while a term does not fit, and changes a coupon without its code', async () => {
    api.patchCoupon.mockResolvedValue(no('COUPON_CODE_EXISTS'));
    await open();
    press(t.edit);
    expect(screen.getByLabelText(t.codeLabel).hasAttribute('readonly')).toBe(
      true
    );
    const save = screen.getByRole('button', { name: t.save });
    type(t.valueLabel, '95');
    expect(save.hasAttribute('disabled')).toBe(true);
    type(t.valueLabel, '15');
    type(t.maxUsesPerCustomerLabel, '0');
    expect(save.hasAttribute('disabled')).toBe(true);
    type(t.maxUsesPerCustomerLabel, '2');
    press(t.save);
    expect(await screen.findByText(t.errors.COUPON_CODE_EXISTS)).toBeTruthy();
    expect(api.patchCoupon).toHaveBeenCalledWith(
      5,
      expect.objectContaining({
        discountValue: 15,
        maxUsesPerCustomer: 2,
        minSubtotalMxnCents: 50000,
      }),
      expect.any(String)
    );
  });

  it('retires a coupon', async () => {
    api.patchCoupon.mockResolvedValue({
      ok: true,
      data: coupon({ isActive: false }),
    });
    await open();
    press(t.retire);
    await screen.findByText('Listo. El cupón VERANO10 quedó retirado.');
    fireEvent.click(screen.getByRole('button', { name: t.dismiss }));
    expect(
      screen.queryByText('Listo. El cupón VERANO10 quedó retirado.')
    ).toBeNull();
    expect(api.patchCoupon).toHaveBeenCalledWith(
      5,
      { isActive: false },
      expect.any(String)
    );
  });
});

describe('the state and the scope of a coupon (FC 113)', () => {
  const open = async (...rows: Coupon[]) => {
    api.listCoupons.mockResolvedValue(page(rows));
    show();
    await screen.findByText(/YEK-MOCH-01/);
    fireEvent.click(screen.getByRole('tab', { name: t.tabs.coupons }));
    await screen.findByText(rows[0].code);
  };
  const fillTerms = () => {
    type(t.codeLabel, 'CAMPO10');
    type(t.valueLabel, '10');
    window('2026-12-05T00:00', '2026-12-31T23:59');
  };
  const stockRow = {
    productId: 7,
    sku: 'YEK-MOCH-01',
    nameEs: 'x',
    nameEn: 'x',
    stock: 1,
    reservedStock: 0,
    isActive: true,
  };

  it('never shows as active a coupon that has not started, ended or was retired (A2, T1.2)', async () => {
    await open(
      coupon({ id: 1, code: 'VIGENTE' }),
      coupon({
        id: 2,
        code: 'FUTURO',
        startsAt: '2026-12-20T06:00:00.000Z',
      }),
      coupon({ id: 3, code: 'PASADO', endsAt: '2026-12-06T06:00:00.000Z' }),
      coupon({ id: 4, code: 'FUERA', isActive: false })
    );
    expect(screen.getAllByText('Activo')).toHaveLength(1);
    expect(
      screen.getByText('Programado (empieza el 2026-12-20 00:00)')
    ).toBeTruthy();
    expect(screen.getByText('Vencido')).toBeTruthy();
    expect(screen.getByText('Retirado')).toBeTruthy();
  });

  it('says on each card what the coupon covers', async () => {
    await open(
      coupon({ id: 1, code: 'TODO' }),
      coupon({
        id: 2,
        code: 'UNO',
        scopeProductId: 7,
        scopeProductSku: 'YEK-TIENDA-02',
      }),
      coupon({ id: 3, code: 'CAMPO', scopeDiscipline: 'campismo' }),
      coupon({ id: 4, code: 'NUEVA', scopeDiscipline: 'kayak' })
    );
    expect(screen.getByText(t.scopeOrder)).toBeTruthy();
    expect(screen.getByText('SKU YEK-TIENDA-02')).toBeTruthy();
    expect(screen.getByText('Campismo')).toBeTruthy();
    // A discipline this build does not know yet is named by its slug, never left blank.
    expect(screen.getByText('kayak')).toBeTruthy();
  });

  it('creates a coupon for one product by its SKU, and warns that it has not started', async () => {
    stock.listStock
      .mockResolvedValueOnce(page([]))
      .mockResolvedValueOnce(page([stockRow]));
    api.createCoupon.mockResolvedValue({
      ok: true,
      data: coupon({ code: 'CAMPO10', startsAt: '2026-12-20T06:00:00.000Z' }),
    });
    await open(coupon());
    press(t.newCoupon);
    fillTerms();
    type(t.scopeLabel, 'PRODUCT');
    const save = screen.getByRole('button', { name: t.save });
    expect(save.hasAttribute('disabled')).toBe(true);
    type(t.scopeSkuLabel, ' YEK-MOCH-01 ');
    press(t.save);
    expect(await screen.findByText(t.errors.PRODUCT_NOT_FOUND)).toBeTruthy();
    expect(api.createCoupon).not.toHaveBeenCalled();
    press(t.save);
    expect(
      await screen.findByText(
        'Listo. El cupón CAMPO10 quedó guardado, pero aún no se puede usar: empieza el 2026-12-20 00:00 (hora de México).'
      )
    ).toBeTruthy();
    expect(api.createCoupon.mock.calls[0][0]).toMatchObject({
      scopeProductId: 7,
      scopeDiscipline: null,
    });
  });

  it('moves a coupon from one product to one discipline, clearing the product', async () => {
    api.patchCoupon.mockResolvedValue({ ok: true, data: coupon() });
    await open(coupon({ scopeProductId: 7, scopeProductSku: 'YEK-MOCH-01' }));
    press(t.edit);
    type(t.scopeLabel, 'DISCIPLINE');
    expect(screen.queryByLabelText(t.scopeSkuLabel)).toBeNull();
    type(t.scopeDisciplineLabel, 'campismo');
    press(t.save);
    await screen.findByText('Listo. El cupón VERANO10 quedó guardado.');
    expect(api.patchCoupon.mock.calls[0][1]).toMatchObject({
      scopeProductId: null,
      scopeDiscipline: 'campismo',
    });
  });

  it('keeps the product of a coupon without looking it up again, so a retired one can still change', async () => {
    api.patchCoupon.mockResolvedValue({ ok: true, data: coupon() });
    await open(coupon({ scopeProductId: 7, scopeProductSku: 'YEK-MOCH-01' }));
    press(t.edit);
    press(t.save);
    await screen.findByText('Listo. El cupón VERANO10 quedó guardado.');
    expect(stock.listStock).not.toHaveBeenCalled();
    expect(api.patchCoupon.mock.calls[0][1]).toMatchObject({
      scopeProductId: 7,
      scopeDiscipline: null,
    });
  });

  it('opens a coupon of one discipline with it chosen', async () => {
    await open(coupon({ scopeDiscipline: 'campismo' }));
    press(t.edit);
    expect(
      (screen.getByLabelText(t.scopeDisciplineLabel) as HTMLSelectElement).value
    ).toBe('campismo');
  });
});

describe('a refusal and a fixed coupon', () => {
  it('keeps the form open with the reason when the API refuses a new offer', async () => {
    stock.listStock.mockResolvedValue(
      page([
        {
          productId: 7,
          sku: 'YEK-MOCH-01',
          nameEs: 'x',
          nameEn: 'x',
          stock: 1,
          reservedStock: 0,
          isActive: true,
        },
      ])
    );
    api.createPromotion.mockResolvedValue(no('PROMO_PRICE_NOT_LOWER'));
    show();
    await screen.findByText(/YEK-MOCH-01/);
    press(t.newPromo);
    type(t.skuLabel, 'YEK-MOCH-01');
    type(t.promoPriceLabel, '1900');
    window('2026-12-05T00:00', '2026-12-31T23:59');
    press(t.save);
    expect(
      await screen.findByText(t.errors.PROMO_PRICE_NOT_LOWER)
    ).toBeTruthy();
    expect(screen.getByRole('form', { name: t.newPromo })).toBeTruthy();
  });

  it('opens a fixed coupon with its amounts in pesos and its empty limits', async () => {
    api.listCoupons.mockResolvedValue(
      page([
        coupon({
          discountType: 'FIXED_MXN',
          discountValue: 30000,
          maxDiscountMxnCents: 25000,
          maxUses: null,
          maxUsesPerCustomer: 1,
        }),
      ])
    );
    show();
    await screen.findByText(/YEK-MOCH-01/);
    fireEvent.click(screen.getByRole('tab', { name: t.tabs.coupons }));
    await screen.findByText('VERANO10');
    press(t.edit);
    const value = (label: string) =>
      (screen.getByLabelText(label) as HTMLInputElement).value;
    expect(
      [
        t.valueLabel,
        t.minSubtotalLabel,
        t.maxDiscountLabel,
        t.maxUsesLabel,
        t.maxUsesPerCustomerLabel,
      ].map(value)
    ).toEqual(['300', '500', '250', '', '1']);
  });
});

describe('what the forms take', () => {
  it('reads pesos as cents, with up to two decimals', () => {
    expect(['1490', '1490.5', '1490.50', ' 12 '].map(pesosToCents)).toEqual([
      149000, 149050, 149050, 1200,
    ]);
    expect(['', 'abc', '1.234', '-5'].map(pesosToCents)).toEqual([
      null,
      null,
      null,
      null,
    ]);
  });

  it('turns a draft into terms only when every term fits', () => {
    const draft = {
      code: 'X',
      discountType: 'PERCENT' as const,
      value: '10',
      minSubtotal: '0',
      maxDiscount: '',
      maxUses: '',
      maxUsesPerCustomer: '1',
      scope: 'ORDER' as const,
      scopeSku: '',
      scopeDiscipline: '',
    };
    expect(couponTermsOf(draft)).toEqual({
      discountType: 'PERCENT',
      discountValue: 10,
      minSubtotalMxnCents: 0,
      maxDiscountMxnCents: null,
      maxUses: null,
      maxUsesPerCustomer: 1,
    });
    for (const patch of [
      { value: 'x' },
      { minSubtotal: '' },
      { maxDiscount: 'x' },
      { maxUses: 'x' },
      { maxUses: '0' },
      { scope: 'PRODUCT' as const, scopeSku: ' ' },
      { scope: 'DISCIPLINE' as const },
    ]) {
      expect(couponTermsOf({ ...draft, ...patch })).toBeNull();
    }
    expect(
      couponTermsOf({ ...draft, maxDiscount: '300' })?.maxDiscountMxnCents
    ).toBe(30000);
  });
});
