/**
 * The order e-mail and its discount (FC 141 T1.1, T1.2, T2.3): the message reads the coupon from
 * the order and its totals add up in both bodies. The rest of the message is covered with the
 * dispatcher that sends it (`outboxDispatcher.test.ts`).
 */
import { describe, expect, it } from 'vitest';
import { encryptPii } from './checkoutCrypto';
import type { Db } from './db';
import { renderMail } from './mailRender';

const NUMBER = 'YEK-2026-AB12CD34';
const KEY = Buffer.alloc(32, 5);
const KEYS = {
  piiKey: KEY,
  totpKey: Buffer.alloc(32, 6),
  authSecret: Buffer.alloc(32, 7),
  siteUrl: 'https://yekora.mx',
  apiUrl: 'https://apiv1.yekora.mx',
};

/** What the coupon columns of the order hold. */
interface Coupon {
  discount_mxn_cents: number | string;
  coupon_code: string | null;
}

/** The message of a paid order of one $520.00 product, with what the coupon took off. */
async function mailOf(coupon: Coupon, locale: 'es-MX' | 'en') {
  const sql: string[] = [];
  const net = 52_000 - Number(coupon.discount_mxn_cents);
  const seal = (field: Parameters<typeof encryptPii>[2], value: string) =>
    encryptPii(KEY, NUMBER, field, value);
  const order = {
    order_number: NUMBER,
    order_locale: locale,
    account_locale: null,
    created_at: new Date('2026-12-28T18:00:00Z'),
    method_es: 'Tarjeta',
    method_en: 'Card',
    items_total_mxn_cents: String(net),
    ...coupon,
    shipping_total_mxn_cents: 15_000,
    items_tax_mxn_cents: 7159,
    shipping_tax_mxn_cents: 2069,
    total_mxn_cents: net + 15_000,
    carrier: null,
    tracking_number: null,
    tracking_url: null,
    customer_name_enc: seal('customer_name', 'Ana Flores'),
    customer_email_enc: seal('customer_email', 'ana@example.test'),
    shipping_address_enc: seal(
      'shipping_address',
      JSON.stringify({
        street: 'Av. Barones',
        exteriorNumber: '209',
        neighborhood: 'Centro',
        municipality: 'Guadalupe',
        stateCode: 'ZAC',
        postalCode: '98612',
      })
    ),
  };
  const line = {
    sku: 'MOSQ',
    quantity: 1,
    unit_price_mxn_cents: 52_000,
    line_total_mxn_cents: 52_000,
    name_es: 'Mosquetón',
    name_en: 'Carabiner',
  };
  const db = {
    async query(text: string) {
      sql.push(text);
      if (text.startsWith('SELECT o.order_number')) return [order];
      if (text.startsWith('SELECT i.sku')) return [line];
      return [{ name_es: 'Zacatecas', name_en: 'Zacatecas' }];
    },
  } as unknown as Db;
  const message = await renderMail(
    db,
    KEYS,
    { type: 'ORDER_CONFIRMED', orderId: 7 },
    new Date('2026-12-28T18:01:00Z')
  );
  return { sql, bodies: [message.text, message.html ?? ''], message };
}

describe('the discount in the order e-mail (FC 141 T2.3)', () => {
  it.each([
    ['es-MX', 'PRUE10', 'Descuento (PRUE10)'],
    ['en', 'PRUE10', 'Discount (PRUE10)'],
    ['es-MX', null, 'Descuento'],
    ['en', '', 'Discount'],
  ] as const)(
    'adds up in %s with the coupon %j: products, discount and total, in both bodies',
    async (locale, code, label) => {
      const { bodies, message, sql } = await mailOf(
        { discount_mxn_cents: '100', coupon_code: code },
        locale
      );
      expect(sql[0]).toContain('o.discount_mxn_cents, o.coupon_code');
      expect(message.text).toMatch(/: \$520\.00 MXN\n(?:Descuento|Discount)/);
      expect(message.text).toContain(`\n${label}: −$1.00 MXN\n`);
      for (const body of bodies) {
        expect(body).toContain(label);
        expect(body).toContain('−$1.00 MXN');
        expect(body).toContain('$669.00 MXN');
        // The net total of the products would not match the lines above it.
        expect(body).not.toContain('$519.00');
      }
    }
  );

  it('says nothing of a discount when there was none', async () => {
    const { bodies } = await mailOf(
      { discount_mxn_cents: '0', coupon_code: null },
      'es-MX'
    );
    for (const body of bodies) {
      expect(body).toContain('$520.00 MXN');
      expect(body).not.toContain('Descuento');
    }
  });
});
