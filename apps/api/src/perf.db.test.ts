/**
 * Performance budget of the six keyset lists (FC 084 T2.7, ISO 25010 Q02): over a seeded MariaDB,
 * the first page and a deep page of each list answer in under 100 ms at the 95th percentile,
 * without `OFFSET`, and the two lists with the most rows walk a composite index.
 *
 * The seed is the volume the panel is expected to hold for a long while: 200 products, 2,000
 * ledger movements, 500 orders, 300 returns and 300 invoice requests. Everything it writes carries
 * a mark (`PERF-` products, `YEK-2026-ZZ` orders with no real customer data) and is removed at the end, so the real-SQL suite that shares the database never
 * sees it. Only the Database (SQL) job runs this file (vitest.db.config.ts), one file at a time,
 * so the clock measures a quiet database.
 */
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { encryptPii } from './services/checkoutCrypto';
import { createDb, type Db } from './services/db';
import { listMovements, listStock } from './services/inventoryLedger';
import { listAdminProducts } from './services/catalogProducts';
import { listInvoiceRequests } from './services/invoiceRequests';
import { webWarehouseId } from './services/locations';
import { listOrders } from './services/orderReads';
import { listCampaigns } from './services/campaigns';
import { listCustomers, listTags } from './services/crm';
import { listLiveCatalog } from './services/catalog';
import { listCoupons, listPromotions } from './services/pricing';
import { listReturns } from './services/returnsService';

// Refuse any other database: this suite writes products, orders and invoices (and removes them).
const DB_NAME = process.env.DB_NAME;
if (DB_NAME !== 'yekora_ci') {
  throw new Error(`perf.db.test.ts runs only on yekora_ci, not ${DB_NAME}`);
}

const db = createDb({
  host: process.env.DB_HOST ?? '127.0.0.1',
  port: Number(process.env.DB_PORT ?? 3306),
  user: process.env.DB_USER ?? 'root',
  password: process.env.DB_PASSWORD ?? '',
  database: DB_NAME,
});

/** The budget: strictly under this many milliseconds at the 95th percentile. */
const BUDGET_MS = 100;
const WARMUPS = 5;
const ITERATIONS = 50;
const LIMIT = 50;
/** The web warehouse, where the volume is. */
let WEB = 0;
const PII_KEY = Buffer.alloc(32, 9);

const PRODUCTS = 200;
const MOVEMENTS_PER_PRODUCT = 10;
const ORDERS = 500;
const RETURNS = 300;
const INVOICES = 300;
const CUSTOMERS = 300;
const TAGS = 120;
const CAMPAIGNS = 300;

/** What every keyset list answers with, whatever its rows. */
interface Page {
  items: unknown[];
  nextCursor: string | null;
}

/** One statement the service ran, as it reached the pool. */
interface Statement {
  sql: string;
  params: readonly unknown[];
}

/** A database that remembers every statement it runs, to count them and to look at their text. */
function recording(): { probe: Db; log: Statement[] } {
  const log: Statement[] = [];
  const probe: Db = {
    async query<Row>(sql: string, params: readonly unknown[] = []) {
      log.push({ sql, params });
      return db.query<Row>(sql, params);
    },
    ping: () => db.ping(),
    close: () => db.close(),
  };
  return { probe, log };
}

/** The 95th percentile (nearest rank) of the measurements. */
function p95Of(samples: number[]): number {
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.ceil(0.95 * sorted.length) - 1];
}

/** Runs `run` five times unmeasured, then fifty times measured; returns the p95 in ms. */
async function measure(run: () => Promise<unknown>): Promise<number> {
  for (let i = 0; i < WARMUPS; i += 1) await run();
  const samples: number[] = [];
  for (let i = 0; i < ITERATIONS; i += 1) {
    const started = performance.now();
    await run();
    samples.push(performance.now() - started);
  }
  return p95Of(samples);
}

/** The cursor a page handed out, opened. */
function open<Key>(cursor: string): Key {
  return JSON.parse(Buffer.from(cursor, 'base64url').toString()) as Key;
}

/** Follows `hops` cursors from the first page and returns the one that opens the deep page. */
async function deepCursor<Key>(
  page: (cursor: Key | null) => Promise<Page>,
  hops: number
): Promise<Key> {
  let cursor: Key | null = null;
  for (let hop = 0; hop < hops; hop += 1) {
    const answer: Page = await page(cursor);
    if (answer.nextCursor === null) throw new Error('the seed is too short');
    cursor = open<Key>(answer.nextCursor);
  }
  if (cursor === null) throw new Error('a deep page needs at least one hop');
  return cursor;
}

type Cursor = { t: string; i: number };
type NameCursor = { k: string; i: number };
type CustomerCursor = { t: string; u: string };

/** What one list gives the budget: how to ask for a page, and how deep the deep page is. */
interface Route {
  name: string;
  hops: number;
  /** The statements one page costs, whatever its size (T2.6: never one more per row). */
  perPage: number;
  page: (probe: Db, cursor: unknown) => Promise<Page>;
}

/** A list of the budget, with its cursor typed where it is written and opened here only once. */
function route<Key>(
  name: string,
  hops: number,
  page: (probe: Db, cursor: Key | null) => Promise<Page>,
  perPage = 3
): Route {
  return {
    name,
    hops,
    perPage,
    page: (probe, cursor) => page(probe, cursor as Key | null),
  };
}

/** Removes everything this suite wrote, children first. Safe to run on an empty database. */
async function purge(): Promise<void> {
  await db.query(
    "DELETE r FROM invoice_requests r JOIN orders o ON o.id = r.order_id WHERE o.order_number LIKE 'YEK-2026-ZZ%' AND o.customer_name_enc = UNHEX('00')"
  );
  await db.query(
    "DELETE r FROM order_returns r JOIN orders o ON o.id = r.order_id WHERE o.order_number LIKE 'YEK-2026-ZZ%' AND o.customer_name_enc = UNHEX('00')"
  );
  await db.query(
    "DELETE m FROM inventory_movements m JOIN products p ON p.id = m.product_id WHERE p.sku LIKE 'PERF-%'"
  );
  await db.query(
    "DELETE pp FROM product_promotions pp JOIN products p ON p.id = pp.product_id WHERE p.sku LIKE 'PERF-%'"
  );
  await db.query("DELETE FROM coupons WHERE code LIKE 'PERFC%'");
  await db.query(
    "DELETE FROM orders WHERE order_number LIKE 'YEK-2026-ZZ%' AND customer_name_enc = UNHEX('00')"
  );
  await db.query(
    "DELETE ls FROM location_stock ls JOIN products p ON p.id = ls.product_id WHERE p.sku LIKE 'PERF-%'"
  );
  await db.query("DELETE FROM products WHERE sku LIKE 'PERF-%'");
  // FC 088: the campaigns first, their author is RESTRICT.
  await db.query("DELETE FROM email_campaigns WHERE name LIKE 'PERF-CAMP-%'");
  // FC 087: the links, then the tags (their author is RESTRICT), then the customers.
  await db.query(
    "DELETE l FROM customer_tag_links l JOIN crm_tags t ON t.id = l.tag_id WHERE t.slug LIKE 'perf-tag-%'"
  );
  await db.query("DELETE FROM crm_tags WHERE slug LIKE 'perf-tag-%'");
  await db.query("DELETE FROM users WHERE email LIKE 'perf-crm-%'");
}

/** Writes the volume of the budget with set-based statements (and one insert per invoice). */
async function seed(): Promise<void> {
  await db.query(
    "INSERT INTO products (sku, slug, category_id, name_es, name_en, description_es, description_en, price_mxn_cents, weight_grams, length_mm, width_mm, height_mm, shipping_class_id) SELECT CONCAT('PERF-', s.seq), CONCAT('perf-', s.seq), c.id, CONCAT('Producto de rendimiento ', LPAD(s.seq, 4, '0')), CONCAT('Performance product ', LPAD(s.seq, 4, '0')), 'Producto del presupuesto de rendimiento.', 'Performance budget product.', 185000, 1200, 500, 300, 200, k.id FROM seq_1_to_200 s JOIN categories c ON c.slug = 'senderismo' JOIN shipping_classes k ON k.slug = 'estandar'"
  );
  await db.query(
    "INSERT INTO location_stock (location_id, product_id, stock) SELECT ?, id, ? FROM products WHERE sku LIKE 'PERF-%'",
    [WEB, MOVEMENTS_PER_PRODUCT]
  );
  // Ten adjustments of +1 each: the ledger of every product closes at its stock.
  await db.query(
    "INSERT INTO inventory_movements (location_id, product_id, movement_type, quantity_delta, stock_before, stock_after, reason, created_at) SELECT (SELECT id FROM store_locations WHERE is_web_fulfillment = 1), p.id, 'MANUAL_ADJUSTMENT', 1, s.seq - 1, s.seq, 'Presupuesto de rendimiento', DATE_SUB(UTC_TIMESTAMP(), INTERVAL (p.id * 10 + s.seq) SECOND) FROM products p JOIN seq_1_to_10 s WHERE p.sku LIKE 'PERF-%'"
  );
  await db.query(
    "INSERT INTO orders (location_id, order_number, status_id, payment_method_id, shipping_zone_id, items_base_mxn_cents, items_tax_mxn_cents, items_total_mxn_cents, shipping_base_mxn_cents, shipping_tax_mxn_cents, shipping_total_mxn_cents, total_mxn_cents, customer_name_enc, customer_email_enc, customer_phone_enc, shipping_address_enc, customer_email_hmac, access_token_hash, privacy_consent_at, expires_at, created_at) SELECT (SELECT id FROM store_locations WHERE is_web_fulfillment = 1), CONCAT('YEK-2026-ZZ', LPAD(s.seq, 6, '0')), (SELECT MIN(id) FROM order_statuses), (SELECT MIN(id) FROM payment_methods), (SELECT MIN(id) FROM shipping_zones), 1000, 160, 1160, 0, 0, 0, 1160, UNHEX('00'), UNHEX('00'), UNHEX('00'), UNHEX('00'), UNHEX(SHA2(CONCAT('perf-mail-', s.seq), 256)), UNHEX(SHA2(CONCAT('perf-token-', s.seq), 256)), UTC_TIMESTAMP(), DATE_ADD(UTC_TIMESTAMP(), INTERVAL 1 DAY), DATE_SUB(UTC_TIMESTAMP(), INTERVAL s.seq MINUTE) FROM seq_1_to_500 s"
  );
  await db.query(
    "INSERT INTO order_returns (location_id, order_id, status, reason, created_at) SELECT (SELECT id FROM store_locations WHERE is_web_fulfillment = 1), o.id, 'REQUESTED', 'DEFECT', DATE_SUB(UTC_TIMESTAMP(), INTERVAL CAST(SUBSTRING(o.order_number, 12) AS UNSIGNED) MINUTE) FROM orders o WHERE o.order_number LIKE 'YEK-2026-ZZ%' AND o.customer_name_enc = UNHEX('00') AND CAST(SUBSTRING(o.order_number, 12) AS UNSIGNED) <= ?",
    [RETURNS]
  );
  // The fiscal data is ciphertext bound to the order number, so each request is sealed in turn.
  const numbers = Array.from({ length: INVOICES }, (_, i) => i + 1);
  await Promise.all(
    numbers.map((n) => {
      const orderNumber = `YEK-2026-ZZ${String(n).padStart(6, '0')}`;
      return db.query(
        "INSERT INTO invoice_requests (order_id, rfc, legal_name_enc, tax_system, postal_code_enc, cfdi_use, email_for_invoice_enc, email_for_invoice_hmac, status, requested_at) SELECT o.id, 'XAXX010101000', ?, '616', ?, 'G03', ?, ?, 'PENDING', DATE_SUB(UTC_TIMESTAMP(), INTERVAL ? MINUTE) FROM orders o WHERE o.order_number = ?",
        [
          encryptPii(PII_KEY, orderNumber, 'fiscal_legal_name', 'Perf SA'),
          encryptPii(PII_KEY, orderNumber, 'fiscal_postal_code', '98612'),
          encryptPii(PII_KEY, orderNumber, 'invoice_email', 'perf@example.com'),
          createHash('sha256').update(orderNumber).digest('hex'),
          n,
          orderNumber,
        ]
      );
    })
  );
  // FC 085 T2.5: an offer for each product and 300 coupons, for the two lists of the pricing console.
  await db.query(
    "INSERT INTO product_promotions (product_id, promo_price_mxn_cents, starts_at, ends_at, created_at) SELECT p.id, 149000, '2000-01-01 00:00:00', '2100-01-01 00:00:00', DATE_SUB(UTC_TIMESTAMP(), INTERVAL p.id SECOND) FROM products p WHERE p.sku LIKE 'PERF-%'"
  );
  await db.query(
    "INSERT INTO coupons (code, discount_type, discount_value, starts_at, ends_at, created_at) SELECT CONCAT('PERFC', LPAD(s.seq, 6, '0')), 'PERCENT', 10, '2000-01-01 00:00:00', '2100-01-01 00:00:00', DATE_SUB(UTC_TIMESTAMP(), INTERVAL s.seq SECOND) FROM seq_1_to_300 s"
  );
  // Fresh statistics, so the optimizer plans as it would on tables that have been in use.
  await db.query(
    'ANALYZE TABLE products, location_stock, inventory_movements, orders, order_returns, invoice_requests, product_promotions, coupons'
  );
}

/**
 * FC 087 T2.5: 300 customers who placed the seeded orders, 120 tags and one tag on every other
 * customer. Seeded only once the other lists were measured: giving the orders a buyer moves the
 * statistics the plan of the orders list is checked on (EXPLAIN, FC 084).
 */
async function seedCrm(): Promise<void> {
  await db.query(
    "INSERT INTO users (id, email, password_hash, full_name, created_at) SELECT UUID(), CONCAT('perf-crm-', LPAD(s.seq, 4, '0'), '@example.test'), '$argon2id$perf', CONCAT('Cliente ', LPAD(s.seq, 4, '0')), DATE_SUB(UTC_TIMESTAMP(), INTERVAL s.seq MINUTE) FROM seq_1_to_300 s"
  );
  await db.query(
    "INSERT INTO user_roles (user_id, role_id) SELECT id, 'customer' FROM users WHERE email LIKE 'perf-crm-%'"
  );
  await db.query(
    "UPDATE orders o JOIN users u ON u.email = CONCAT('perf-crm-', LPAD(1 + CAST(SUBSTRING(o.order_number, 12) AS UNSIGNED) % ?, 4, '0'), '@example.test') SET o.user_id = u.id WHERE o.order_number LIKE 'YEK-2026-ZZ%' AND o.customer_name_enc = UNHEX('00')",
    [CUSTOMERS]
  );
  await db.query(
    "INSERT INTO crm_tags (slug, name, created_by) SELECT CONCAT('perf-tag-', LPAD(s.seq, 3, '0')), CONCAT('Perf tag ', LPAD(s.seq, 3, '0')), (SELECT id FROM users WHERE email = 'perf-crm-0001@example.test') FROM seq_1_to_120 s"
  );
  await db.query(
    "INSERT INTO customer_tag_links (user_id, tag_id, assigned_by) SELECT u.id, t.id, u.id FROM users u JOIN crm_tags t ON t.slug = 'perf-tag-001' WHERE u.email LIKE 'perf-crm-%' AND MOD(CAST(SUBSTRING(u.email, 10, 4) AS UNSIGNED), 2) = 0"
  );
  await db.query(
    'ANALYZE TABLE orders, users, user_roles, crm_tags, customer_tag_links'
  );
}

const ROUTES: Route[] = [
  route(
    'GET /v1/admin/inventory/movements',
    30,
    (probe, cursor: Cursor | null) =>
      listMovements(probe, { locationIds: [WEB], limit: LIMIT, cursor })
  ),
  route(
    'GET /v1/admin/inventory/summary',
    3,
    (probe, cursor: (NameCursor & { l: number }) | null) =>
      listStock(probe, {
        locationIds: [WEB],
        lowStockOnly: false,
        limit: LIMIT,
        cursor,
      })
  ),
  route('GET /v1/admin/orders', 8, (probe, cursor: Cursor | null) =>
    listOrders(
      probe,
      { locationIds: [WEB], status: null, includeBlocked: false },
      { limit: LIMIT, cursor }
    )
  ),
  route(
    'GET /v1/admin/catalog/products',
    3,
    (probe, cursor: NameCursor | null) =>
      listAdminProducts(probe, { limit: LIMIT, cursor }),
    4
  ),
  route('GET /v1/admin/returns', 5, (probe, cursor: Cursor | null) =>
    listReturns(probe, {
      locationIds: [WEB],
      status: null,
      includeBlocked: false,
      channel: null,
      limit: LIMIT,
      cursor,
    })
  ),
  route('GET /v1/admin/invoices/requests', 5, (probe, cursor: Cursor | null) =>
    listInvoiceRequests(probe, PII_KEY, {
      includeBlocked: false,
      limit: LIMIT,
      cursor,
    })
  ),
  // FC 085 T2.5: the offers and the coupons of the pricing console.
  route('GET /v1/admin/pricing/promotions', 3, (probe, cursor: Cursor | null) =>
    listPromotions(probe, { activeOnly: false, limit: LIMIT, cursor })
  ),
  route('GET /v1/admin/pricing/coupons', 5, (probe, cursor: Cursor | null) =>
    listCoupons(probe, { activeOnly: false, limit: LIMIT, cursor })
  ),
];

const CRM_ROUTES: Route[] = [
  // FC 087 T2.5: the directory without a search and filtered by a tag, and the tags. A page of
  // the directory costs four statements: the accounts, then the orders, the refunds and the tags
  // of the whole page at once.
  route(
    'GET /v1/admin/crm/customers',
    3,
    (probe, cursor: CustomerCursor | null) =>
      listCustomers(probe, { limit: LIMIT, cursor }),
    4
  ),
  route(
    'GET /v1/admin/crm/customers?tagSlug',
    1,
    (probe, cursor: CustomerCursor | null) =>
      listCustomers(probe, { tagSlug: 'perf-tag-001', limit: LIMIT, cursor }),
    4
  ),
  route('GET /v1/admin/crm/tags', 1, (probe, cursor: NameCursor | null) =>
    listTags(probe, { activeOnly: false, limit: LIMIT, cursor })
  ),
];

beforeAll(async () => {
  WEB = await webWarehouseId(db);
  await purge();
  await seed();
}, 120_000);

afterAll(async () => {
  await purge();
  await db.close();
}, 120_000);

/** For each list: the first and a deep page under the budget, without OFFSET, at a fixed cost. */
function keepTheBudget(routes: Route[]): void {
  describe.each(routes.map((route) => [route.name, route] as const))(
    '%s',
    (_name, route) => {
      const ask = (probe: Db, cursor: unknown) => route.page(probe, cursor);

      it('answers the first page and a deep page in under 100 ms at the 95th percentile', async () => {
        const deep = await deepCursor((cursor) => ask(db, cursor), route.hops);
        const first = await measure(() => ask(db, null));
        const far = await measure(() => ask(db, deep));
        console.info(
          `[Q02] ${route.name} p95 first=${first.toFixed(1)} ms deep=${far.toFixed(1)} ms`
        );
        expect(first).toBeLessThan(BUDGET_MS);
        expect(far).toBeLessThan(BUDGET_MS);
        expect((await ask(db, deep)).items.length).toBeGreaterThan(0);
      });

      it('never skips rows with OFFSET and asks little of the database', async () => {
        const deep = await deepCursor((cursor) => ask(db, cursor), route.hops);
        const { probe, log } = recording();
        await ask(probe, null);
        await ask(probe, deep);
        for (const { sql } of log) {
          expect(sql).not.toMatch(/\bOFFSET\b/i);
          expect(sql).not.toMatch(/\bLIMIT\s+\?\s*,/i);
        }
        // A fixed number of statements a page (T2.6): for a product, the page, its
        // disciplines (FC 114), its facets and its photos.
        expect(log.length).toBeLessThanOrEqual(2 * route.perPage);
      });
    }
  );
}

describe('the six keyset lists keep their budget (FC 084 T2.7, Q02)', () => {
  it('holds the volume the budget is measured on', async () => {
    const [counts] = await db.query<Record<string, number | string>>(
      "SELECT (SELECT COUNT(*) FROM products WHERE sku LIKE 'PERF-%') AS products, (SELECT COUNT(*) FROM inventory_movements m JOIN products p ON p.id = m.product_id WHERE p.sku LIKE 'PERF-%') AS movements, (SELECT COUNT(*) FROM orders WHERE order_number LIKE 'YEK-2026-ZZ%' AND customer_name_enc = UNHEX('00')) AS orders, (SELECT COUNT(*) FROM order_returns r JOIN orders o ON o.id = r.order_id WHERE o.order_number LIKE 'YEK-2026-ZZ%' AND o.customer_name_enc = UNHEX('00')) AS returns, (SELECT COUNT(*) FROM invoice_requests r JOIN orders o ON o.id = r.order_id WHERE o.order_number LIKE 'YEK-2026-ZZ%' AND o.customer_name_enc = UNHEX('00')) AS invoices"
    );
    expect(Object.values(counts).map(Number)).toEqual([
      PRODUCTS,
      PRODUCTS * MOVEMENTS_PER_PRODUCT,
      ORDERS,
      RETURNS,
      INVOICES,
    ]);
  });

  keepTheBudget(ROUTES);

  it('reads the live catalog in one statement within the budget (FC 128)', async () => {
    const { probe, log } = recording();
    const asOf = new Date();
    const { rows } = await listLiveCatalog(probe, asOf);
    expect(rows.length).toBeGreaterThanOrEqual(PRODUCTS);
    expect(log).toHaveLength(1);
    expect(await measure(() => listLiveCatalog(db, asOf))).toBeLessThan(
      BUDGET_MS
    );
  });

  it('reads a product page in four statements, not three for each product (T2.6, FC 114)', async () => {
    const { probe, log } = recording();
    await listAdminProducts(probe, { limit: LIMIT, cursor: null });
    expect(log.length).toBeLessThanOrEqual(4);
  });

  it.each([
    [
      'orders',
      'ix_orders_created_id',
      (probe: Db, cursor: Cursor) =>
        listOrders(
          probe,
          { locationIds: [WEB], status: null, includeBlocked: false },
          { limit: LIMIT, cursor }
        ),
      8,
    ],
    [
      'inventory_movements',
      'ix_inventory_movements_created_id',
      (probe: Db, cursor: Cursor) =>
        listMovements(probe, { locationIds: [WEB], limit: LIMIT, cursor }),
      30,
    ],
  ] as const)(
    'walks the composite index of %s (EXPLAIN)',
    async (_table, index, page, hops) => {
      const deep = await deepCursor<Cursor>(
        (cursor) => page(db, cursor as Cursor),
        hops
      );
      const { probe, log } = recording();
      await page(probe, deep);
      const listing = log[0];
      const plan = await db.query<{ key: string | null }>(
        `EXPLAIN ${listing.sql}`,
        listing.params
      );
      expect(plan.map((step) => step.key)).toContain(index);
    }
  );
});

/** FC 088 T2.5: 300 campaigns written by one of the seeded customers, one a minute back. */
async function seedCampaigns(): Promise<void> {
  await db.query(
    "INSERT INTO email_campaigns (name, subject_es, body_es, subject_en, body_en, created_by, created_at) SELECT CONCAT('PERF-CAMP-', LPAD(s.seq, 4, '0')), 'Asunto', 'Cuerpo de la campaña', 'Subject', 'Body of the campaign', (SELECT id FROM users WHERE email = 'perf-crm-0001@example.test'), DATE_SUB(UTC_TIMESTAMP(), INTERVAL s.seq MINUTE) FROM seq_1_to_300 s"
  );
  await db.query('ANALYZE TABLE email_campaigns');
}

const CAMPAIGN_ROUTES: Route[] = [
  route('GET /v1/admin/campaigns', 3, (probe, cursor: Cursor | null) =>
    listCampaigns(probe, { limit: LIMIT, cursor })
  ),
];

describe('the lists of the CRM keep their budget (FC 087 T2.5, Q02)', () => {
  beforeAll(seedCrm, 120_000);

  it('holds the customers and the tags the budget is measured on', async () => {
    const [counts] = await db.query<Record<string, number | string>>(
      "SELECT (SELECT COUNT(*) FROM users WHERE email LIKE 'perf-crm-%') AS customers, (SELECT COUNT(*) FROM crm_tags WHERE slug LIKE 'perf-tag-%') AS tags, (SELECT COUNT(*) FROM orders o JOIN users u ON u.id = o.user_id WHERE u.email LIKE 'perf-crm-%') AS orders"
    );
    expect(Object.values(counts).map(Number)).toEqual([
      CUSTOMERS,
      TAGS,
      ORDERS,
    ]);
  });

  keepTheBudget(CRM_ROUTES);
});

describe('the list of the campaigns keeps its budget (FC 088 T2.5, Q02)', () => {
  beforeAll(seedCampaigns, 120_000);

  it('holds the campaigns the budget is measured on', async () => {
    const [counts] = await db.query<{ n: number }>(
      "SELECT COUNT(*) AS n FROM email_campaigns WHERE name LIKE 'PERF-CAMP-%'"
    );
    expect(Number(counts.n)).toBe(CAMPAIGNS);
  });

  keepTheBudget(CAMPAIGN_ROUTES);
});
