import { beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app';
import { loadConfig } from './config';
import { ROUTE_CONTRACTS } from './contract';
import { buyerReturnListSchema } from '../../../lib/account/returnTypes';
import { problemSchema } from './lib/problem';
import type { Db, Transactional } from './services/db';

const config = loadConfig({
  DB_HOST: '127.0.0.1',
  DB_USER: 'root',
  DB_NAME: 'yekora_dev',
});

const product = {
  sku: 'DEV-0001',
  slug: 'mochila-ligera',
  name_es: 'Mochila ligera',
  name_en: 'Light backpack',
  description_es: 'Treinta litros.',
  description_en: 'Thirty liters.',
  price_mxn_cents: 185000,
  effective_price_mxn_cents: 185000,
  promo_ends_at: null,
  stock: 3,
  discipline: 'senderismo',
  created_at: new Date('2026-12-01T15:30:00Z'),
  discipline_name_es: 'Senderismo',
  discipline_name_en: 'Hiking',
  brand: null,
  brand_name: null,
};

/** One product with one image in its gallery, behind the Db port. */
const db: Db & Transactional = {
  async query<Row>(sql: string) {
    // FC 094: the product exists and has no review yet.
    if (sql.startsWith('SELECT id FROM products WHERE slug'))
      return [{ id: 1 }] as Row[];
    if (
      sql.startsWith('SELECT rating, COUNT') ||
      sql.startsWith('SELECT id, rating, title')
    )
      return [] as Row[];
    if (sql.startsWith('SELECT COUNT')) return [{ total: 1 }] as Row[];
    if (sql.startsWith('SELECT m.media_sha256')) {
      return [
        {
          sha256: 'a'.repeat(64),
          thumb_sha256: 'b'.repeat(64),
          zoom_sha256: null,
          alt_text_es: 'Mochila',
          alt_text_en: 'Pack',
        },
      ] as Row[];
    }
    if (sql.includes('FROM products p JOIN product_categories')) {
      return [
        {
          slug: 'montana',
          name_es: 'Montaña',
          name_en: 'Mountaineering',
          is_featured: 1,
          featured_until: '2099-12-31',
        },
      ] as Row[];
    }
    if (sql.includes('FROM products p JOIN product_facet_links')) {
      return [
        {
          group_code: 'material',
          group_name_es: 'Material',
          group_name_en: 'Material',
          is_filterable: 1,
          value_code: 'nylon',
          value_es: 'Nailon',
          value_en: 'Nylon',
        },
      ] as Row[];
    }
    return [product] as Row[];
  },
  ping: async () => undefined,
  transaction(work) {
    return work(this);
  },
  close: async () => undefined,
};
const FIX = { series: 'SF43718', date: '2026-10-16', rate: '18.5000' };

// Pay Fastify's cold start once, with its own budget, as app.test.ts does: under the full
// parallel suite the first build can take longer than a test's 5 s.
beforeAll(async () => {
  const app = await buildApp({
    config,
    db,
    rate: async () => FIX,
    logger: false,
  });
  await app.inject('/health');
  await app.close();
}, 30_000);

/**
 * FC 028: the account needs account:self and the panel orders:read; a write on an order path
 * is a public 405 refusal; everything else stays public.
 */
/**
 * The invoice requests (FC 077: reading the queue, or asking for a buyer without an account) and
 * the board of returns (FC 071: it lists, one operator prepares and another confirms).
 */
function deskPermission(route: { path: string; method: string }) {
  if (route.path.startsWith('/v1/admin/invoices/')) {
    if (route.method === 'GET') return 'invoices:read';
    return route.path.endsWith('/requests')
      ? 'invoices:request'
      : 'invoices:upload';
  }
  if (route.path === '/v1/admin/returns') return 'returns:view';
  return route.path.endsWith('/confirm')
    ? 'returns:confirm'
    : 'returns:prepare';
}

/** The permission of a route of the point of sale: the till or the sale (FC 076). */
const posPermission = (path: string) =>
  path.startsWith('/v1/admin/pos/shifts') ? 'pos:shift' : 'pos:sell';

/**
 * Shipping is one permission; the inventory (FC 084), the offers and coupons (FC 085), the CRM
 * (FC 087) and the campaigns (FC 088) read with one and write with another. Estimating the
 * audience of a campaign is a POST that only reads.
 */
function warehousePermission(route: { path: string; method: string }) {
  if (route.path.startsWith('/v1/admin/shipping')) return 'shipping:manage';
  // FC 127: every role of the staff reads its stores; the owner and the administrators edit them.
  if (route.path.startsWith('/v1/admin/locations'))
    return route.method === 'GET' ? 'inventory:read' : 'locations:manage';
  const area =
    /^\/v1\/admin\/(pricing|crm|campaigns)\b/.exec(route.path)?.[1] ??
    'inventory';
  const reads =
    route.method === 'GET' || route.path.endsWith('/audience-preview');
  return reads ? `${area}:read` : `${area}:write`;
}

function expectedPermission(route: (typeof ROUTE_CONTRACTS)[number]): string {
  if (Object.keys(route.responses).join() === '405') return 'public';
  if (route.path.startsWith('/v1/account/')) return 'account:self';
  if (route.path.startsWith('/v1/admin/catalog')) return 'catalog:write';
  // FC 095: the legal retention of orders, for the owner alone.
  if (route.path.startsWith('/v1/admin/retention')) return 'orders:retention';
  // FC 094: the moderation queue of the reviews.
  if (route.path.startsWith('/v1/admin/reviews')) return 'reviews:moderate';
  // FC 102: the mail panel, for the owner and the administrators.
  if (route.path.startsWith('/v1/admin/mail/')) return 'mail:templates';
  // FC 061, FC 084, FC 085, FC 087, FC 088: the shipping console, the inventory, the offers and
  // coupons, the CRM and the e-mail campaigns.
  if (
    /^\/v1\/admin\/(shipping|locations|inventory|pricing|crm|campaigns)\b/.test(
      route.path
    )
  )
    return warehousePermission(route);
  // FC 068: the three steps of the fulfillment of an order; FC 086: the resolution of a review.
  if (
    /^\/v1\/admin\/orders\/:order_number\/(prepare|ship|deliver|resolve-review)$/.test(
      route.path
    )
  )
    return 'orders:manage';
  // FC 072, FC 089: the staff and the roles; the owner and the administrators reach them, and the
  // service keeps each one in its place in the hierarchy.
  // FC 079: only the owner turns off the second factor of a customer.
  if (route.path === '/v1/admin/users/recover-2fa') return 'roles:manage';
  if (/^\/v1\/admin\/(users|roles)/.test(route.path)) return 'sellers:manage';
  // FC 076: the till of the point of sale and the sale.
  if (route.path.startsWith('/v1/admin/pos/')) return posPermission(route.path);
  // FC 077, FC 071: the invoice requests and the board of returns, by their own rule.
  if (/^\/v1\/admin\/(invoices|returns)\b/.test(route.path))
    return deskPermission(route);
  // FC 075: the payments mode switch (owner and administrators; the owner alone confirms).
  // FC 099: the maintenance window, under the same hands.
  if (/^\/v1\/admin\/(payments\/mode|maintenance)/.test(route.path))
    return 'users:manage';
  if (route.path.startsWith('/v1/admin/')) return 'orders:read';
  return 'public';
}

// The 1:1 mapping between this registry and the routes Fastify serves is proved by
// scripts/lib/contractValidation.test.ts (ADR 0014); here, that the answers match their schemas.
describe('API contract answers (FC 027 Q03, T2.2)', () => {
  it('declares each route once, with a permission and at least one answer', () => {
    const keys = ROUTE_CONTRACTS.map(({ method, path }) => `${method} ${path}`);
    expect(new Set(keys).size).toBe(keys.length);
    for (const route of ROUTE_CONTRACTS) {
      expect(route.permission).toBe(expectedPermission(route));
      expect(Object.keys(route.responses).length).toBeGreaterThan(0);
    }
  });

  it.each([
    ['/health', 200],
    ['/v1/catalog', 200],
    ['/v1/catalog?page=0', 400],
    ['/v1/catalog/live', 200],
    ['/v1/catalog/live?slug=NOT-VALID', 400],
    ['/v1/catalog/mochila-ligera?lang=en', 200],
    ['/v1/catalog/NOT_A_SLUG', 400],
    ['/v1/exchange-rate', 200],
  ])('GET %s answers %i with the declared schema', async (url, status) => {
    const app = await buildApp({
      config,
      db,
      rate: async () => FIX,
      logger: false,
    });
    const res = await app.inject(url);
    await app.close();
    const path = url
      .split('?')[0]
      .replace('mochila-ligera', ':slug')
      .replace('NOT_A_SLUG', ':slug');
    const route = ROUTE_CONTRACTS.find(
      (r) => r.method === 'GET' && r.path === path
    );
    expect(res.statusCode).toBe(status);
    expect(route?.responses[status].safeParse(res.json()).success).toBe(true);
  });

  it('shows the buyer nine fields of a return, none of the staff (FC 134 T1.1)', () => {
    expect(
      Object.keys(buyerReturnListSchema.shape.items.element.shape)
    ).toEqual([
      'id',
      'orderNumber',
      'status',
      'reason',
      'comment',
      'items',
      'refundMxnCents',
      'createdAt',
      'confirmedAt',
    ]);
  });

  it('describes a missing FIX as the declared problem', async () => {
    const app = await buildApp({
      config,
      db,
      rate: async () => null,
      logger: false,
    });
    const res = await app.inject('/v1/exchange-rate');
    await app.close();
    expect(res.statusCode).toBe(503);
    expect(problemSchema.safeParse(res.json()).success).toBe(true);
  });
});
