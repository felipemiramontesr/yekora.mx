/**
 * Real-SQL proof of the sandbox purge (FC 097 T2.2, T2.3): a complete rehearsal — an online order
 * with a refunded return, an invoice and a coupon, and a counter sale — is erased with every
 * foreign key honoured, and a batch that mixes in a real order deletes nothing. Only the Database
 * (SQL) job runs it (vitest.db.config.ts), on the `yekora_ci` service.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { purgeSandboxOrders } from '../../../scripts/lib/sandboxPurge';
import { createDb } from './services/db';

// Refuse any other database: this suite writes orders, returns and invoices.
const DB_NAME = process.env.DB_NAME;
if (DB_NAME !== 'yekora_ci') {
  throw new Error(
    `sandboxPurge.db.test.ts runs only on yekora_ci, not ${DB_NAME}`
  );
}

const db = createDb({
  host: process.env.DB_HOST ?? '127.0.0.1',
  port: Number(process.env.DB_PORT ?? 3306),
  user: process.env.DB_USER ?? 'root',
  password: process.env.DB_PASSWORD ?? '',
  database: DB_NAME,
});

const CLERK = 'f0970000-0000-4000-8000-0000000000c1';
const CHECKER = 'f0970000-0000-4000-8000-0000000000c2';
const PREFIX = 'YEK-2026-SBX0';
const ONLINE = `${PREFIX}0001`;
const COUNTER = `${PREFIX}0002`;
const REAL = `${PREFIX}0003`;
const ids: Record<string, number> = {};
let productId = 0;
let couponId = 0;

/** One order of the suite: a status, a channel and whether it is a test order. */
async function order(
  number: string,
  status: string,
  channel: 'online' | 'pos',
  isTest: 0 | 1
): Promise<number> {
  const delivered = status === 'DELIVERED';
  const result = await db.query(
    "INSERT INTO orders (location_id, order_number, status_id, is_test, payment_method_id, shipping_zone_id, items_base_mxn_cents, items_tax_mxn_cents, items_total_mxn_cents, shipping_base_mxn_cents, shipping_tax_mxn_cents, shipping_total_mxn_cents, total_mxn_cents, customer_name_enc, customer_email_enc, customer_phone_enc, shipping_address_enc, customer_email_hmac, access_token_hash, privacy_consent_at, expires_at, paid_at, payment_resource_id, carrier, tracking_number, shipped_at, delivered_at, channel) SELECT (SELECT id FROM store_locations WHERE is_web_fulfillment = 1), ?, (SELECT id FROM order_statuses WHERE code = ?), ?, (SELECT MIN(id) FROM payment_methods), (SELECT MIN(id) FROM shipping_zones), 1000, 0, 1000, 0, 0, 0, 1000, UNHEX('00'), UNHEX('00'), UNHEX('00'), UNHEX('00'), UNHEX(SHA2(CONCAT(?, '-mail'), 256)), UNHEX(SHA2(CONCAT(?, '-token'), 256)), UTC_TIMESTAMP(), DATE_ADD(UTC_TIMESTAMP(), INTERVAL 1 DAY), UTC_TIMESTAMP(), CONCAT('sbx97-', ?), IF(?, 'dhl', NULL), IF(?, 'TRK97', NULL), IF(?, UTC_TIMESTAMP(), NULL), IF(?, UTC_TIMESTAMP(), NULL), ?",
    [
      number,
      status,
      isTest,
      number,
      number,
      number,
      delivered,
      delivered,
      delivered,
      delivered,
      channel,
    ]
  );
  const id = (result as unknown as { insertId: number }).insertId;
  ids[number] = id;
  await db.query(
    "INSERT INTO order_items (order_id, product_id, sku, quantity, unit_price_mxn_cents, line_base_mxn_cents, line_tax_mxn_cents, line_total_mxn_cents) VALUES (?, ?, 'SBX97-PACK', 2, 500, 1000, 0, 1000)",
    [id, productId]
  );
  return id;
}

/** How many rows of each table still hold one of the orders of the suite. */
async function leftovers() {
  const [row] = await db.query<Record<string, number | string>>(
    "SELECT (SELECT COUNT(*) FROM orders WHERE order_number LIKE ?) AS orders, (SELECT COUNT(*) FROM order_items i JOIN orders o ON o.id = i.order_id WHERE o.order_number LIKE ?) AS items, (SELECT COUNT(*) FROM order_returns r JOIN orders o ON o.id = r.order_id WHERE o.order_number LIKE ?) AS returns, (SELECT COUNT(*) FROM invoice_requests r JOIN orders o ON o.id = r.order_id WHERE o.order_number LIKE ?) AS invoice_requests, (SELECT COUNT(*) FROM order_invoices i JOIN orders o ON o.id = i.order_id WHERE o.order_number LIKE ?) AS invoices, (SELECT COUNT(*) FROM outbox_events WHERE JSON_VALUE(payload, '$.orderId') = ?) AS mails",
    [
      `${PREFIX}%`,
      `${PREFIX}%`,
      `${PREFIX}%`,
      `${PREFIX}%`,
      `${PREFIX}%`,
      String(ids[ONLINE]),
    ]
  );
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => [key, Number(value)])
  );
}

beforeAll(async () => {
  await db.query(
    "INSERT INTO users (id, email, password_hash, full_name) VALUES (?, 'clerk97@example.test', '$argon2id$x', 'Prueba Purga')",
    [CLERK]
  );
  await db.query(
    "INSERT INTO users (id, email, password_hash, full_name) VALUES (?, 'checker97@example.test', '$argon2id$x', 'Prueba Purga')",
    [CHECKER]
  );
  await db.query(
    "INSERT INTO products (sku, slug, category_id, name_es, name_en, description_es, description_en, price_mxn_cents, weight_grams, length_mm, width_mm, height_mm, shipping_class_id) SELECT 'SBX97-PACK', 'sbx97-pack', c.id, 'Mochila de prueba', 'Test backpack', 'Producto de la purga.', 'Purge product.', 500, 1200, 500, 300, 200, k.id FROM categories c JOIN shipping_classes k ON k.slug = 'estandar' WHERE c.slug = 'senderismo'"
  );
  [{ id: productId }] = await db.query<{ id: number }>(
    "SELECT id FROM products WHERE sku = 'SBX97-PACK'"
  );
  const coupon = await db.query(
    "INSERT INTO coupons (code, discount_type, discount_value, used_count, starts_at, ends_at) VALUES ('SBX97', 'PERCENT', 10, 3, '2026-01-01', '2027-01-01')"
  );
  couponId = (coupon as unknown as { insertId: number }).insertId;
});

afterAll(async () => {
  await db.query(
    "DELETE i FROM order_return_items i JOIN order_returns r ON r.id = i.return_id JOIN orders o ON o.id = r.order_id WHERE o.order_number LIKE 'YEK-2026-SBX0%'"
  );
  await db.query(
    "DELETE r FROM order_returns r JOIN orders o ON o.id = r.order_id WHERE o.order_number LIKE 'YEK-2026-SBX0%'"
  );
  await db.query(
    "DELETE i FROM order_invoices i JOIN orders o ON o.id = i.order_id WHERE o.order_number LIKE 'YEK-2026-SBX0%'"
  );
  await db.query(
    "DELETE r FROM invoice_requests r JOIN orders o ON o.id = r.order_id WHERE o.order_number LIKE 'YEK-2026-SBX0%'"
  );
  await db.query(
    "DELETE e FROM payment_events e JOIN orders o ON o.id = e.order_id WHERE o.order_number LIKE 'YEK-2026-SBX0%'"
  );
  await db.query(
    "DELETE i FROM order_items i JOIN orders o ON o.id = i.order_id WHERE o.order_number LIKE 'YEK-2026-SBX0%'"
  );
  await db.query("DELETE FROM orders WHERE order_number LIKE 'YEK-2026-SBX0%'");
  await db.query("DELETE FROM outbox_events WHERE event_type = 'SBX97_MAIL'");
  await db.query(
    "DELETE FROM payments_mode_tickets WHERE challenge_id = 'sbx98-live'"
  );
  await db.query('DELETE FROM coupons WHERE id = ?', [couponId]);
  await db.query('DELETE FROM users WHERE id IN (?, ?)', [CLERK, CHECKER]);
  await db.query('DELETE FROM inventory_movements WHERE product_id = ?', [
    productId,
  ]);
  await db.query('DELETE FROM products WHERE id = ?', [productId]);
  await db.close();
});

describe('the sandbox purge on real SQL (FC 097 F0)', () => {
  it('refuses a batch that mixes in a real order and deletes nothing at all', async () => {
    await order(ONLINE, 'PAID', 'online', 1);
    await order(REAL, 'DELIVERED', 'pos', 0);
    const outcome = await db.transaction((tx) =>
      purgeSandboxOrders(
        { transaction: (work) => work(tx) },
        { kind: 'orders', orderNumbers: [ONLINE, REAL] },
        { dryRun: false }
      )
    );
    expect(outcome).toEqual({
      ok: false,
      dryRun: false,
      code: 'LIVE_ORDER_IN_BATCH',
      orderNumbers: [REAL],
    });
    expect((await leftovers()).orders).toBe(2);
  });

  it('erases a whole rehearsal: return, invoice, coupon use, queued mail and a counter sale', async () => {
    const online = ids[ONLINE];
    await order(COUNTER, 'DELIVERED', 'pos', 1);
    await db.query('UPDATE orders SET coupon_id = ? WHERE id = ?', [
      couponId,
      online,
    ]);
    await db.query(
      "INSERT INTO coupon_redemptions (coupon_id, order_id, customer_email_hmac, discount_mxn_cents, status) VALUES (?, ?, REPEAT('a', 64), 100, 'COMMITTED')",
      [couponId, online]
    );
    await db.query(
      "INSERT INTO payment_events (processor_id, event_id, event_type, order_id, processor_status, amount_mxn_cents, currency, is_alert, is_test) VALUES ((SELECT MIN(id) FROM payment_processors), 'evt-sbx97', 'charge.succeeded', ?, 'succeeded', 1000, 'MXN', 0, 1)",
      [online]
    );
    const [line] = await db.query<{ id: number }>(
      'SELECT id FROM order_items WHERE order_id = ?',
      [online]
    );
    const returned = await db.query(
      "INSERT INTO order_returns (location_id, order_id, status, reason, refund_mxn_cents, restock, prepared_by, confirmed_by, prepared_at, confirmed_at) VALUES ((SELECT id FROM store_locations WHERE is_web_fulfillment = 1), ?, 'REFUNDED', 'DEFECT', 500, 1, ?, ?, NOW(), NOW())",
      [online, CLERK, CHECKER]
    );
    await db.query(
      'INSERT INTO order_return_items (return_id, order_item_id, quantity) VALUES (?, ?, 1)',
      [(returned as unknown as { insertId: number }).insertId, line.id]
    );
    const requested = await db.query(
      "INSERT INTO invoice_requests (order_id, rfc, legal_name_enc, tax_system, postal_code_enc, cfdi_use, email_for_invoice_enc, email_for_invoice_hmac, status) VALUES (?, 'XAXX010101000', UNHEX('00'), '616', UNHEX('00'), 'G03', UNHEX('00'), SHA2('sbx97', 256), 'COMPLETED')",
      [online]
    );
    await db.query(
      "INSERT INTO order_invoices (invoice_request_id, order_id, uuid, rfc_issuer, rfc_receiver, total_cents, stamped_at, xml_filename, xml_data, xml_sha256, pdf_filename, pdf_data, pdf_sha256, uploaded_by_user_id) VALUES (?, ?, '97979797-2222-3333-4444-555555555555', 'XAXX010101000', 'XAXX010101000', 1000, NOW(), 'g.xml', 'x', SHA2('x', 256), 'g.pdf', 'p', SHA2('p', 256), ?)",
      [(requested as unknown as { insertId: number }).insertId, online, CLERK]
    );
    await db.query(
      "INSERT INTO outbox_events (event_type, payload, status) VALUES ('SBX97_MAIL', ?, 'PENDING'), ('SBX97_MAIL', ?, 'SENT')",
      [JSON.stringify({ orderId: online }), JSON.stringify({ orderId: online })]
    );
    // The real order of the first test stays out of the batch: it is named, not swept.
    await db.query('DELETE i FROM order_items i WHERE i.order_id = ?', [
      ids[REAL],
    ]);
    await db.query('DELETE FROM orders WHERE id = ?', [ids[REAL]]);

    const port = { transaction: db.transaction.bind(db) };
    const dry = await purgeSandboxOrders(
      port,
      { kind: 'orders', orderNumbers: [ONLINE, COUNTER] },
      { dryRun: true }
    );
    expect(dry).toEqual({
      ok: true,
      dryRun: true,
      orders: 2,
      items: 2,
      events: 1,
      returnItems: 1,
      returns: 1,
      invoiceRequests: 1,
      invoices: 1,
      outboxEvents: 1,
      // 2 + 2 units sold, one put back by the refunded return with restock.
      restockedUnits: 1,
      soldUnits: 3,
      fingerprint: expect.stringMatching(/^[0-9a-f]{12}$/) as unknown,
    });
    expect((await leftovers()).orders).toBe(2);
    if (!dry.ok) throw new Error(dry.code);

    // FC 098 T2.1: the dispatcher sending a queued mail does not change the batch; a state does.
    const preview = () =>
      purgeSandboxOrders(
        port,
        { kind: 'orders', orderNumbers: [ONLINE, COUNTER] },
        { dryRun: true }
      );
    await db.query(
      "UPDATE outbox_events SET status = 'SENT' WHERE event_type = 'SBX97_MAIL'"
    );
    expect(await preview()).toMatchObject({
      outboxEvents: 0,
      fingerprint: dry.fingerprint,
    });
    await db.query(
      "UPDATE outbox_events SET status = 'PENDING' WHERE event_type = 'SBX97_MAIL' ORDER BY id LIMIT 1"
    );
    const stale = () =>
      purgeSandboxOrders(
        port,
        { kind: 'orders', orderNumbers: [ONLINE, COUNTER] },
        { dryRun: false, expectedFingerprint: dry.fingerprint }
      );
    await db.query(
      "UPDATE orders SET status_id = (SELECT id FROM order_statuses WHERE code = 'PREPARING') WHERE id = ?",
      [online]
    );
    expect(await stale()).toMatchObject({
      ok: false,
      code: 'BATCH_CHANGED_SINCE_PREVIEW',
    });
    await db.query(
      "UPDATE orders SET status_id = (SELECT id FROM order_statuses WHERE code = 'PAID') WHERE id = ?",
      [online]
    );
    const extra = `${PREFIX}0004`;
    await order(extra, 'DELIVERED', 'pos', 1);
    expect(
      await purgeSandboxOrders(
        port,
        { kind: 'orders', orderNumbers: [ONLINE, COUNTER, extra] },
        { dryRun: false, expectedFingerprint: dry.fingerprint }
      )
    ).toMatchObject({ ok: false, code: 'BATCH_CHANGED_SINCE_PREVIEW' });
    expect((await leftovers()).orders).toBe(3);
    await db.query('DELETE FROM order_items WHERE order_id = ?', [ids[extra]]);
    await db.query('DELETE FROM orders WHERE id = ?', [ids[extra]]);

    // FC 098 T2.1: a consumed approval for live closes the door, whatever the orders say.
    await db.query(
      "INSERT INTO payments_mode_tickets (challenge_id, target_mode, requested_by, reason, expires_at, consumed_at, confirmed_by, approval_expires_at, status) VALUES ('sbx98-live', 'live', ?, 'FC 098', UTC_TIMESTAMP(), '2099-01-01', ?, '2099-01-02', 'CONSUMED')",
      [CLERK, CHECKER]
    );
    expect(await stale()).toMatchObject({ ok: false, code: 'STORE_IS_LIVE' });
    expect((await leftovers()).orders).toBe(2);
    await db.query(
      "DELETE FROM payments_mode_tickets WHERE challenge_id = 'sbx98-live'"
    );

    const done = await purgeSandboxOrders(
      port,
      { kind: 'orders', orderNumbers: [ONLINE, COUNTER] },
      { dryRun: false, expectedFingerprint: dry.fingerprint }
    );
    expect(done).toMatchObject({ ok: true, dryRun: false, orders: 2 });
    expect(await leftovers()).toEqual({
      orders: 0,
      items: 0,
      returns: 0,
      invoice_requests: 0,
      invoices: 0,
      mails: 1,
    });
    // The coupon gets its use back, and only the PENDING mail went with the order.
    const [coupon] = await db.query<{ used_count: number }>(
      'SELECT used_count FROM coupons WHERE id = ?',
      [couponId]
    );
    expect(Number(coupon.used_count)).toBe(2);
  });
});
